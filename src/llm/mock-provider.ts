import type { ClassificationResult } from '../db/types.js';
import type { LLMProvider, LLMRequest, LLMResponse } from './types.js';

export type MockFaultMode = 'none' | 'error' | 'timeout' | 'malformed_json';

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Deterministic local LLM provider for zero-API-key execution, testing, evals, and chaos.
 */
export class MockLLMProvider implements LLMProvider {
  readonly name = 'mock';
  private faultMode: MockFaultMode = 'none';
  private failNextCount = 0;

  setFaultMode(mode: MockFaultMode, count = Number.POSITIVE_INFINITY): void {
    this.faultMode = mode;
    this.failNextCount = mode === 'none' ? 0 : count;
  }

  async complete(request: LLMRequest, signal?: AbortSignal): Promise<LLMResponse> {
    if (this.faultMode !== 'none' && this.failNextCount > 0) {
      this.failNextCount -= 1;
      const activeFault = this.faultMode;
      if (this.failNextCount === 0) {
        this.faultMode = 'none';
      }

      if (activeFault === 'error') {
        throw new Error('Simulated LLM upstream 503 Service Unavailable');
      }
      if (activeFault === 'timeout') {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, 60_000);
          signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new Error('Simulated LLM request aborted due to timeout'));
          });
        });
      }
      if (activeFault === 'malformed_json' && request.purpose === 'classify') {
        return {
          content: '{invalid-json:: not parseable',
          provider: this.name,
          model: 'mock-deterministic-v1',
          promptTokens: 80,
          completionTokens: 12,
          costUsd: 0.0001,
        };
      }
    }

    const lastUserMessage = [...request.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const promptTokens = Math.max(40, Math.ceil(lastUserMessage.length / 3));

    if (request.purpose === 'classify') {
      const classification = this.classifyText(lastUserMessage, request.metadata?.preset ?? 'secretaria-curso');
      const content = JSON.stringify(classification);
      return {
        content,
        provider: this.name,
        model: 'mock-deterministic-v1',
        promptTokens,
        completionTokens: Math.ceil(content.length / 4),
        costUsd: 0.0002,
      };
    }

    const reply = this.generateReply(lastUserMessage, request.metadata?.groundingSources ?? []);
    return {
      content: reply,
      provider: this.name,
      model: 'mock-deterministic-v1',
      promptTokens,
      completionTokens: Math.ceil(reply.length / 4),
      costUsd: 0.0003,
    };
  }

  private classifyText(rawText: string, preset: string): ClassificationResult {
    const t = normalize(rawText);

    const explicitHuman =
      /\b(humano|atendente|pessoa real|falar com alguem|falar com uma pessoa|transferir|supervisor|gerente)\b/.test(t);

    const angryWords =
      /\b(absurdo|ridiculo|pessimo|horrivel|reclamacao|procon|processar|processo|advogado|vergonha|enganacao|lixo|odeio|cancelar tudo)\b/.test(
        t,
      );
    const negativeWords =
      /\b(insatisfeito|chateado|demora|nao funciona|problema grave|decepcionado|frustrado|erro na cobranca|cobranca indevida)\b/.test(
        t,
      );
    const positiveWords = /\b(obrigado|obrigada|otimo|excelente|perfeito|amei|muito bom|legal)\b/.test(t);

    const sentiment: ClassificationResult['sentiment'] = angryWords
      ? 'angry'
      : negativeWords
        ? 'negative'
        : positiveWords
          ? 'positive'
          : 'neutral';

    const sensitiveTopic =
      /\b(reembolso|estorno|procon|processo|advogado|juridico|cancelamento|cancelar matricula|fraude|cobranca indevida|lgpd|excluir meus dados|bolsa integral)\b/.test(
        t,
      );

    const highValue =
      /\b(empresa|corporativo|turma fechada|equipe|funcionarios|50 licencas|20 alunos|15 alunos|30 alunos|in-company|b2b|atacado|pedido grande|100 unidades)\b/.test(
        t,
      );

    // Determine intent based on preset
    let intent = 'duvida_geral';
    let confidence = 0.88;
    let leadStage: ClassificationResult['leadStage'] = 'evaluating';
    let urgency: ClassificationResult['urgency'] = 'low';

    if (explicitHuman) {
      intent = 'pedido_humano';
      confidence = 0.96;
      urgency = 'medium';
    } else if (sensitiveTopic && /\b(reembolso|estorno|cancelar|cancelamento)\b/.test(t)) {
      intent = 'cancelamento_reembolso';
      confidence = 0.92;
      urgency = 'high';
      leadStage = 'customer';
    } else if (sensitiveTopic && /\b(procon|processo|advogado|juridico|fraude|cobranca indevida)\b/.test(t)) {
      intent = 'reclamacao_juridico';
      confidence = 0.94;
      urgency = 'critical';
      leadStage = 'customer';
    } else if (highValue) {
      intent = preset === 'loja-varejo' ? 'venda_atacado' : 'turma_corporativa';
      confidence = 0.91;
      urgency = 'high';
      leadStage = 'high_value';
    } else if (/\b(preco|valor|quanto custa|mensalidade|parcelamento|desconto|pagamento|pix|boleto)\b/.test(t)) {
      intent = 'preco_pagamento';
      confidence = 0.91;
      leadStage = 'ready_to_buy';
      urgency = 'medium';
    } else if (/\b(matricula|inscrever|inscricao|como entro|comecar|vaga|turma)\b/.test(t)) {
      intent = preset === 'loja-varejo' ? 'pedido_compra' : 'matricula';
      confidence = 0.9;
      leadStage = 'ready_to_buy';
      urgency = 'medium';
    } else if (/\b(certificado|diploma|mec|carga horaria|horas|grade|ementa|modulos|conteudo|aulas)\b/.test(t)) {
      intent = 'conteudo_certificado';
      confidence = 0.9;
      leadStage = 'evaluating';
    } else if (/\b(prazo|entrega|frete|troca|devolucao|garantia|rastreio|horario|funcionamento)\b/.test(t)) {
      intent = preset === 'loja-varejo' ? 'entrega_troca' : 'prazos_horarios';
      confidence = 0.89;
      leadStage = 'evaluating';
    } else if (/\b(oi|ola|bom dia|boa tarde|boa noite|tudo bem)\b/.test(t) && t.length < 40) {
      intent = 'saudacao';
      confidence = 0.95;
      leadStage = 'curious';
    } else if (/\b(nao entendi|confuso|asdf|blabla|qualquer coisa|\?\?\?)\b/.test(t) || t.length < 6) {
      intent = 'indefinido';
      confidence = 0.38;
      leadStage = 'unknown';
    }

    if (sentiment === 'angry') urgency = 'critical';
    else if (sentiment === 'negative' && urgency === 'low') urgency = 'high';

    const language = /\b(hello|price|refund|human|help me)\b/.test(t) ? 'en' : 'pt-BR';

    const extractedEntities: Record<string, string> = {};
    if (/\b(dados|analytics|bi)\b/.test(t)) extractedEntities.curso = 'Formação em Engenharia de Dados';
    if (/\b(python|backend|node|typescript)\b/.test(t)) extractedEntities.curso = 'Formação Backend & IA';
    const qtyMatch = t.match(/\b(\d{2,4})\s*(alunos|pessoas|licencas|unidades|funcionarios)\b/);
    if (qtyMatch) extractedEntities.quantidade = `${qtyMatch[1]} ${qtyMatch[2]}`;

    return {
      intent,
      urgency,
      sentiment,
      language,
      leadStage,
      confidence,
      explicitHumanRequest: explicitHuman,
      sensitiveTopicDetected: sensitiveTopic,
      extractedEntities,
      rationale: `Classified deterministically as ${intent} (sentiment=${sentiment}, confidence=${confidence})`,
    };
  }

  private generateReply(
    userText: string,
    sources: Array<{ heading: string; content: string; sourceFile: string }>,
  ): string {
    const t = normalize(userText);

    if (/\b(oi|ola|bom dia|boa tarde|boa noite)\b/.test(t) && t.length < 40) {
      return 'Olá! Sou o atendente virtual do Aegis Relay. Como posso ajudar você hoje com informações sobre nossos serviços?';
    }

    if (sources.length > 0) {
      const top = sources[0];
      return [
        'Olá! Sou o atendente virtual. Com base na nossa base oficial de informações:',
        '',
        top.content.trim(),
        '',
        `(Fonte: ${top.sourceFile} — ${top.heading})`,
      ].join('\n');
    }

    return 'Sou o atendente virtual e não encontrei essa informação específica na nossa base oficial de conhecimento. Para garantir que você receba um dado exato, posso encaminhar sua dúvida para um atendente humano se preferir.';
  }
}
