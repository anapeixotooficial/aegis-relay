import type { Logger } from 'pino';
import type { AppConfig } from './config.js';
import type { InboxRepository } from './db/repository.js';
import type {
  ClassificationResult,
  HandoffTicket,
  HandoffTriggerCode,
  OperationalMode,
} from './db/types.js';
import type { QueueAdapter, QueueJobPayload } from './queue/types.js';
import type { ChannelAdapter, HandoffNotifier } from './channels/types.js';
import type { LLMGateway } from './llm/gateway.js';
import type { MessageClassifier } from './classifier/classifier.js';
import type { HandoffRouter } from './handoff/router.js';
import type { LoadedPreset } from './presets/loader.js';
import type { MetricsRegistry } from './observability/metrics.js';
import { maskPii } from './security/pii.js';
import { requiresKnowledgeSource, retrieveKnowledge } from './rag/retriever.js';
import { resolveOperationalMode } from './modes/operational-mode.js';

export interface EngineDependencies {
  config: AppConfig;
  repo: InboxRepository;
  queue: QueueAdapter;
  channel: ChannelAdapter;
  notifiers: HandoffNotifier[];
  gateway: LLMGateway;
  classifier: MessageClassifier;
  handoffRouter: HandoffRouter;
  preset: LoadedPreset;
  metrics: MetricsRegistry;
  logger: Logger;
  nowFn?: () => Date;
}

/**
 * Ensures Rule 9: every automated response clearly identifies itself as a virtual assistant.
 */
function ensureVirtualAssistantDisclosure(text: string): string {
  const normalized = text.toLowerCase();
  if (normalized.includes('atendente virtual') || normalized.includes('assistente virtual')) {
    return text;
  }
  return `Sou o atendente virtual do Aegis Relay. ${text}`;
}

export class AegisEngine {
  private readonly nowFn: () => Date;

  constructor(private readonly deps: EngineDependencies) {
    this.nowFn = deps.nowFn ?? (() => new Date());
  }

  getOperationalMode(): OperationalMode {
    return resolveOperationalMode({
      forceMode: this.deps.config.FORCE_OPERATIONAL_MODE,
      circuitBreakerState: this.deps.gateway.getCircuitState(),
      dailySpendUsd: this.deps.metrics.getDailySpendUsd(),
      dailySpendCapUsd: this.deps.config.DAILY_SPEND_CAP_USD,
      hours: this.deps.preset.hours,
      now: this.nowFn(),
    });
  }

  async processJob(job: QueueJobPayload): Promise<void> {
    const startedAt = Date.now();
    const inbox = await this.deps.repo.getInboxMessage(job.inboxMessageId);
    if (!inbox) {
      this.deps.logger.warn({ job }, 'Inbox message not found for job');
      return;
    }

    const conversation = await this.deps.repo.getOrCreateConversation({
      conversationId: inbox.conversationId,
      channel: inbox.channel,
      userId: inbox.userId,
      userName: typeof inbox.rawPayload.userName === 'string' ? inbox.rawPayload.userName : undefined,
    });

    const maskedText = maskPii(inbox.text);

    // Always append the inbound user message to conversation history
    await this.deps.repo.appendMessage({
      conversationId: conversation.id,
      direction: 'inbound',
      sender: 'user',
      text: inbox.text,
      maskedText,
      metadata: { inboxMessageId: inbox.id, channelMessageId: inbox.channelMessageId },
    });

    // If a human agent has already taken over this conversation, do not let the bot interrupt
    if (conversation.status === 'HUMAN_ACTIVE') {
      await this.deps.repo.markInboxStatus(inbox.id, 'PROCESSED');
      this.deps.metrics.recordLatency(Date.now() - startedAt);
      return;
    }

    const mode = this.getOperationalMode();

    // Handle DEGRADED mode (LLM down, circuit breaker OPEN, or daily spend cap reached)
    if (mode === 'DEGRADED') {
      await this.triggerHandoff({
        conversationId: conversation.id,
        inboxMessageId: inbox.id,
        triggerCode: 'DEGRADED_MODE',
        reason: 'Sistema em modo DEGRADADO (contingência automática ou teto diário atingido)',
        replyText: this.deps.preset.handoff.degradedMessage,
        collectedData: { ultimaMensagem: maskedText },
      });
      this.deps.metrics.recordLatency(Date.now() - startedAt);
      await this.checkAlerts();
      return;
    }

    // Handle AFTER_HOURS mode: collect, open ticket, inform realistic SLA (never promise immediate return)
    if (mode === 'AFTER_HOURS') {
      await this.triggerHandoff({
        conversationId: conversation.id,
        inboxMessageId: inbox.id,
        triggerCode: 'AFTER_HOURS_TICKET',
        reason: `Mensagem recebida fora do horário comercial (${this.deps.preset.hours.slaDescription})`,
        replyText: this.deps.preset.handoff.afterHoursMessage,
        collectedData: { ultimaMensagem: maskedText, slaInformado: this.deps.preset.hours.slaDescription },
      });
      this.deps.metrics.recordLatency(Date.now() - startedAt);
      await this.checkAlerts();
      return;
    }

    // NORMAL mode: Step 1 — Classify message in strict Zod-validated JSON
    const classifyOutcome = await this.deps.classifier.classify(
      conversation.id,
      maskedText,
      this.deps.preset,
    );

    if (!classifyOutcome.ok) {
      // Rule 3: LLM failure or JSON parse failure after retry -> handoff with waiting message, ZERO loss
      await this.triggerHandoff({
        conversationId: conversation.id,
        inboxMessageId: inbox.id,
        triggerCode: classifyOutcome.failureType,
        reason: `Falha na etapa de classificação (${classifyOutcome.failureType}): ${classifyOutcome.error}`,
        replyText: this.deps.preset.handoff.waitingMessage,
        collectedData: { ultimaMensagem: maskedText },
        inboxStatus: 'FAILED_TO_HANDOFF',
      });
      this.deps.metrics.recordLatency(Date.now() - startedAt);
      await this.checkAlerts();
      return;
    }

    const classification = classifyOutcome.result;
    if (Object.keys(classification.extractedEntities).length > 0) {
      await this.deps.repo.updateConversation(conversation.id, {
        collectedData: classification.extractedEntities,
      });
    }

    // Step 2 — Deterministic HandoffRouter (Rules 4, 5, 7)
    const decision = this.deps.handoffRouter.evaluate({
      userText: inbox.text,
      classification,
      unresolvedAttempts: conversation.unresolvedAttempts,
      config: this.deps.preset.handoff,
    });

    if (decision.shouldHandoff && decision.triggerCode) {
      await this.triggerHandoff({
        conversationId: conversation.id,
        inboxMessageId: inbox.id,
        triggerCode: decision.triggerCode,
        reason: decision.reason ?? 'Handoff acionado por regra determinística',
        replyText: this.deps.preset.handoff.waitingMessage,
        classification,
        collectedData: classification.extractedEntities,
      });
      this.deps.metrics.recordLatency(Date.now() - startedAt);
      await this.checkAlerts();
      return;
    }

    // Step 3 — Grounded RAG retrieval (Rule 8)
    const chunks = await this.deps.repo.getKnowledgeChunks(this.deps.preset.name);
    const retrieved = retrieveKnowledge(maskedText, chunks, 2, 0.22);

    if (requiresKnowledgeSource(maskedText) && retrieved.length === 0) {
      // Rule 8: Never invent prices, deadlines, or policies without a KB source
      const nextAttempts = conversation.unresolvedAttempts + 1;
      await this.deps.repo.updateConversation(conversation.id, {
        unresolvedAttempts: nextAttempts,
      });

      if (nextAttempts >= this.deps.preset.handoff.maxUnresolvedAttempts) {
        await this.triggerHandoff({
          conversationId: conversation.id,
          inboxMessageId: inbox.id,
          triggerCode: 'UNRESOLVED_ATTEMPTS',
          reason: 'Sem fonte na base de conhecimento após tentativas sem resolução',
          replyText: this.deps.preset.handoff.waitingMessage,
          classification,
        });
      } else {
        const honestReply = ensureVirtualAssistantDisclosure(
          'Não encontrei essa informação específica de preço, prazo ou política na nossa base oficial de conhecimento. Para não informar nenhum dado incorreto, posso transferir você para um atendente humano se desejar.',
        );
        await this.deliverBotReply(conversation.id, inbox.channel, inbox.id, honestReply, {
          classification,
          grounded: false,
        });
      }
      this.deps.metrics.recordLatency(Date.now() - startedAt);
      await this.checkAlerts();
      return;
    }

    // Step 4 — Generate grounded response via LLM Gateway
    try {
      const kbContext = retrieved
        .map((r) => `[Fonte: ${r.chunk.sourceFile} | ${r.chunk.heading}]\n${r.chunk.content}`)
        .join('\n\n');

      const llmReply = await this.deps.gateway.complete({
        conversationId: conversation.id,
        purpose: 'respond',
        messages: [
          {
            role: 'system',
            content: [
              this.deps.preset.systemPrompt,
              kbContext ? `\nBASE DE CONHECIMENTO OFICIAL:\n${kbContext}` : '',
            ].join('\n'),
          },
          { role: 'user', content: maskedText },
        ],
        metadata: {
          preset: this.deps.preset.name,
          groundingSources: retrieved.map((r) => ({
            heading: r.chunk.heading,
            content: r.chunk.content,
            sourceFile: r.chunk.sourceFile,
          })),
        },
      });

      const finalText = ensureVirtualAssistantDisclosure(llmReply.content);

      // Track unresolved attempts when intent was generic/ungrounded
      if (classification.intent === 'duvida_geral' && retrieved.length === 0) {
        await this.deps.repo.updateConversation(conversation.id, {
          unresolvedAttempts: conversation.unresolvedAttempts + 1,
        });
      } else {
        await this.deps.repo.updateConversation(conversation.id, {
          unresolvedAttempts: 0,
        });
      }

      await this.deliverBotReply(conversation.id, inbox.channel, inbox.id, finalText, {
        classification,
        sources: retrieved.map((r) => `${r.chunk.sourceFile}#${r.chunk.heading}`),
      });
    } catch (err) {
      // Rule 3: Any LLM failure during response generation -> handoff with waiting message
      await this.triggerHandoff({
        conversationId: conversation.id,
        inboxMessageId: inbox.id,
        triggerCode: 'LLM_FAILURE',
        reason: `Falha do LLM na geração de resposta: ${err instanceof Error ? err.message : String(err)}`,
        replyText: this.deps.preset.handoff.waitingMessage,
        classification,
        inboxStatus: 'FAILED_TO_HANDOFF',
      });
    }

    this.deps.metrics.recordLatency(Date.now() - startedAt);
    await this.checkAlerts();
  }

  private async deliverBotReply(
    conversationId: string,
    channelName: string,
    inboxMessageId: string,
    text: string,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    await this.deps.repo.appendMessage({
      conversationId,
      direction: 'outbound',
      sender: 'bot',
      text,
      metadata,
    });
    await this.deps.channel.sendMessage({
      conversationId,
      channel: channelName,
      sender: 'bot',
      text,
      metadata,
    });
    await this.deps.repo.markInboxStatus(inboxMessageId, 'PROCESSED');
  }

  private async triggerHandoff(params: {
    conversationId: string;
    inboxMessageId: string;
    triggerCode: HandoffTriggerCode;
    reason: string;
    replyText: string;
    classification?: ClassificationResult;
    collectedData?: Record<string, string>;
    inboxStatus?: 'PROCESSED' | 'FAILED_TO_HANDOFF';
  }): Promise<HandoffTicket> {
    const conv = await this.deps.repo.updateConversation(params.conversationId, {
      status: 'WAITING_HUMAN',
      collectedData: params.collectedData,
    });
    const history = await this.deps.repo.getConversationMessages(params.conversationId);

    const summary = [
      `Preset: ${this.deps.preset.name}`,
      `Gatilho: ${params.triggerCode}`,
      params.classification
        ? `Intenção: ${params.classification.intent} | Sentimento: ${params.classification.sentiment} | Urgência: ${params.classification.urgency} | Confiança: ${params.classification.confidence.toFixed(2)}`
        : 'Classificação indisponível (contingência/fora do horário)',
      `Total de mensagens na conversa: ${history.length}`,
    ].join(' | ');

    const ticket = await this.deps.repo.createHandoff({
      conversationId: params.conversationId,
      preset: this.deps.preset.name,
      triggerCode: params.triggerCode,
      reason: params.reason,
      summary,
      collectedData: conv.collectedData,
      history,
      status: 'OPEN',
    });

    this.deps.metrics.recordHandoff();

    const waitingReply = ensureVirtualAssistantDisclosure(params.replyText);
    await this.deps.repo.appendMessage({
      conversationId: params.conversationId,
      direction: 'outbound',
      sender: 'bot',
      text: waitingReply,
      metadata: { handoffId: ticket.id, triggerCode: params.triggerCode },
    });
    await this.deps.channel.sendMessage({
      conversationId: params.conversationId,
      channel: conv.channel,
      sender: 'bot',
      text: waitingReply,
      metadata: { handoffId: ticket.id, triggerCode: params.triggerCode },
    });

    await this.deps.repo.markInboxStatus(
      params.inboxMessageId,
      params.inboxStatus ?? 'PROCESSED',
    );

    for (const notifier of this.deps.notifiers) {
      try {
        await notifier.notifyHandoff(ticket);
      } catch (err) {
        this.deps.logger.error({ notifier: notifier.name, err }, 'Handoff notifier failed');
      }
    }

    return ticket;
  }

  private async checkAlerts(): Promise<void> {
    const queueDepth = await this.deps.queue.getQueueDepth();
    const dlqCount = await this.deps.queue.getDlqCount();
    await this.deps.metrics.evaluateAlerts({
      queueDepth,
      dlqCount,
      dailySpendCapUsd: this.deps.config.DAILY_SPEND_CAP_USD,
    });
  }
}
