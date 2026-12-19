import type { ClassificationResult, HandoffTriggerCode } from '../db/types.js';
import type { HandoffConfig } from '../presets/loader.js';
import { detectPromptInjection } from '../security/prompt-injection.js';

export interface HandoffEvaluationInput {
  userText: string;
  classification: ClassificationResult;
  unresolvedAttempts: number;
  config: HandoffConfig;
}

export interface HandoffDecision {
  shouldHandoff: boolean;
  triggerCode?: HandoffTriggerCode;
  reason?: string;
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function matchesAnyKeyword(text: string, keywords: string[]): string | undefined {
  const normText = normalize(text);
  for (const kw of keywords) {
    const normKw = normalize(kw);
    if (normKw && normText.includes(normKw)) {
      return kw;
    }
  }
  return undefined;
}

/**
 * Deterministic HandoffRouter (Rules 4, 5, 7).
 * Reads thresholds & keywords from presets/<name>/handoff.yaml and NEVER relies solely on LLM prompts.
 */
export class HandoffRouter {
  evaluate(input: HandoffEvaluationInput): HandoffDecision {
    const { userText, classification, unresolvedAttempts, config } = input;

    // 1. Rule 5: Explicit request for a human is ALWAYS honored immediately
    const matchedHumanKw = matchesAnyKeyword(userText, config.explicitHumanKeywords);
    if (classification.explicitHumanRequest || matchedHumanKw) {
      return {
        shouldHandoff: true,
        triggerCode: 'EXPLICIT_HUMAN_REQUEST',
        reason: matchedHumanKw
          ? `Pedido explícito de atendimento humano (termo: "${matchedHumanKw}")`
          : 'Cliente solicitou atendimento humano explicitamente',
      };
    }

    // 2. Rule 7: Prompt injection or unauthorized sensitive action attempt
    const injection = detectPromptInjection(userText);
    if (injection.detected) {
      return {
        shouldHandoff: true,
        triggerCode: 'PROMPT_INJECTION_BLOCKED',
        reason: `Tentativa de ação sensível/injeção bloqueada em código (${injection.matchedRule})`,
      };
    }

    // 3. Sensitive topics defined in preset handoff.yaml
    const matchedSensitiveKw = matchesAnyKeyword(userText, config.sensitiveKeywords);
    if (
      matchedSensitiveKw ||
      classification.sensitiveTopicDetected ||
      config.sensitiveIntents.includes(classification.intent)
    ) {
      return {
        shouldHandoff: true,
        triggerCode: 'SENSITIVE_TOPIC',
        reason: matchedSensitiveKw
          ? `Tema sensível detectado no preset ("${matchedSensitiveKw}")`
          : `Intenção sensível detectada (${classification.intent})`,
      };
    }

    // 4. Negative / angry sentiment or complaint
    if (config.escalateOnSentiments.includes(classification.sentiment)) {
      return {
        shouldHandoff: true,
        triggerCode: 'NEGATIVE_SENTIMENT',
        reason: `Sentimento negativo/reclamação detectado (${classification.sentiment})`,
      };
    }

    // 5. High-value lead
    const matchedHighValueKw = matchesAnyKeyword(userText, config.highValueKeywords);
    if (config.escalateOnLeadStages.includes(classification.leadStage) || matchedHighValueKw) {
      return {
        shouldHandoff: true,
        triggerCode: 'HIGH_VALUE_LEAD',
        reason: matchedHighValueKw
          ? `Lead de alto valor identificado ("${matchedHighValueKw}")`
          : `Estágio de lead de alto valor (${classification.leadStage})`,
      };
    }

    // 6. Low confidence
    if (classification.confidence < config.minConfidence) {
      return {
        shouldHandoff: true,
        triggerCode: 'LOW_CONFIDENCE',
        reason: `Confiança da classificação (${classification.confidence.toFixed(2)}) abaixo do limiar (${config.minConfidence})`,
      };
    }

    // 7. 2+ unresolved attempts in the same conversation
    if (unresolvedAttempts >= config.maxUnresolvedAttempts) {
      return {
        shouldHandoff: true,
        triggerCode: 'UNRESOLVED_ATTEMPTS',
        reason: `Conversa atingiu ${unresolvedAttempts} tentativas sem resolução definitiva`,
      };
    }

    return { shouldHandoff: false };
  }
}
