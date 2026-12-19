import Fastify, { type FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Logger } from 'pino';
import type { InboxRepository } from './db/repository.js';
import type { QueueAdapter } from './queue/types.js';
import type { ChannelAdapter } from './channels/types.js';
import type { MetricsRegistry } from './observability/metrics.js';
import type { OperationalMode } from './db/types.js';
import { renderWebchatHtml } from './channels/webchat.js';

const incomingMessageSchema = z.object({
  channel: z.string().min(1).default('webchat'),
  channelMessageId: z.string().min(1),
  conversationId: z.string().min(1),
  userId: z.string().min(1),
  userName: z.string().optional(),
  text: z.string().min(1).max(4000),
  timestamp: z.string().optional(),
  metadata: z.record(z.unknown()).optional(),
});

const claimHandoffSchema = z.object({
  agentName: z.string().min(1),
});

const replyHandoffSchema = z.object({
  agentName: z.string().min(1),
  text: z.string().min(1).max(4000),
});

export interface ServerDependencies {
  repo: InboxRepository;
  queue: QueueAdapter;
  channel: ChannelAdapter;
  metrics: MetricsRegistry;
  logger: Logger;
  presetName: string;
  dailySpendCapUsd: number;
  getOperationalMode: () => OperationalMode;
  getCircuitBreakerState: () => string;
}

export function buildServer(deps: ServerDependencies): FastifyInstance {
  const app = Fastify({
    logger: false,
  });

  app.get('/', async (_req, reply) => {
    reply.type('text/html; charset=utf-8').send(renderWebchatHtml(deps.presetName));
  });

  app.get('/health', async (_req, reply) => {
    const dbOk = await deps.repo.ping();
    const queueDepth = await deps.queue.getQueueDepth();
    const dlqCount = await deps.queue.getDlqCount();
    const status = dbOk ? 'ok' : 'degraded';
    return reply.code(dbOk ? 200 : 503).send({
      status,
      preset: deps.presetName,
      operationalMode: deps.getOperationalMode(),
      circuitBreaker: deps.getCircuitBreakerState(),
      db: dbOk ? 'up' : 'down',
      queueDepth,
      dlqCount,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/metrics', async () => {
    const queueDepth = await deps.queue.getQueueDepth();
    const dlqCount = await deps.queue.getDlqCount();
    return deps.metrics.snapshot({
      queueDepth,
      dlqCount,
      operationalMode: deps.getOperationalMode(),
      dailySpendCapUsd: deps.dailySpendCapUsd,
      circuitBreakerState: deps.getCircuitBreakerState(),
    });
  });

  /**
   * Rule 1 & Rule 2:
   * Webhook/channel ONLY validates, persists raw payload to durable inbox
   * (idempotent by channel + channelMessageId), enqueues to pg-boss, and returns 202 fast.
   * NEVER calls the LLM on the HTTP request path.
   */
  app.post('/api/v1/messages', async (req, reply) => {
    const parsed = incomingMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: 'Invalid payload',
        details: parsed.error.flatten(),
      });
    }

    const msg = parsed.data;
    const { record, duplicate } = await deps.repo.saveInboxMessage(msg);
    deps.metrics.recordMessageReceived(duplicate);

    if (duplicate) {
      deps.logger.info(
        { inboxMessageId: record.id, channelMessageId: msg.channelMessageId },
        'Duplicate channel message ignored idempotently',
      );
      return reply.code(200).send({
        status: 'duplicate',
        inboxMessageId: record.id,
        conversationId: msg.conversationId,
      });
    }

    await deps.queue.enqueue({
      inboxMessageId: record.id,
      conversationId: msg.conversationId,
    });

    return reply.code(202).send({
      status: 'accepted',
      inboxMessageId: record.id,
      conversationId: msg.conversationId,
    });
  });

  app.get<{ Params: { id: string } }>('/api/v1/conversations/:id/messages', async (req) => {
    const conversation = await deps.repo.getConversation(req.params.id);
    const messages = await deps.repo.getConversationMessages(req.params.id);
    return {
      conversation,
      messages,
    };
  });

  app.get<{ Querystring: { status?: 'OPEN' | 'CLAIMED' | 'RESOLVED' } }>(
    '/api/v1/handoffs',
    async (req) => {
      const handoffs = await deps.repo.listHandoffs(req.query.status);
      return { handoffs };
    },
  );

  app.post<{ Params: { id: string } }>('/api/v1/handoffs/:id/claim', async (req, reply) => {
    const parsed = claimHandoffSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid payload', details: parsed.error.flatten() });
    }
    const ticket = await deps.repo.claimHandoff(req.params.id, parsed.data.agentName);
    if (!ticket) return reply.code(404).send({ error: 'Handoff not found' });

    const notice = `Olá! Sou ${parsed.data.agentName}, atendente humano. Já recebi o resumo da sua conversa e vou continuar seu atendimento agora.`;
    await deps.repo.appendMessage({
      conversationId: ticket.conversationId,
      direction: 'outbound',
      sender: 'human_agent',
      text: notice,
      metadata: { handoffId: ticket.id, agentName: parsed.data.agentName },
    });
    await deps.channel.sendMessage({
      conversationId: ticket.conversationId,
      channel: 'simulated',
      sender: 'human_agent',
      text: notice,
    });

    return { ticket };
  });

  app.post<{ Params: { id: string } }>('/api/v1/handoffs/:id/reply', async (req, reply) => {
    const parsed = replyHandoffSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid payload', details: parsed.error.flatten() });
    }
    const all = await deps.repo.listHandoffs();
    const ticket = all.find((h) => h.id === req.params.id);
    if (!ticket) return reply.code(404).send({ error: 'Handoff not found' });

    const saved = await deps.repo.appendMessage({
      conversationId: ticket.conversationId,
      direction: 'outbound',
      sender: 'human_agent',
      text: parsed.data.text,
      metadata: { handoffId: ticket.id, agentName: parsed.data.agentName },
    });
    await deps.channel.sendMessage({
      conversationId: ticket.conversationId,
      channel: 'simulated',
      sender: 'human_agent',
      text: parsed.data.text,
    });

    return { message: saved };
  });

  app.post<{ Params: { id: string } }>('/api/v1/handoffs/:id/resolve', async (req, reply) => {
    const ticket = await deps.repo.resolveHandoff(req.params.id);
    if (!ticket) return reply.code(404).send({ error: 'Handoff not found' });
    return { ticket };
  });

  return app;
}
