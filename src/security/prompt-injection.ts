/**
 * Deterministic Prompt Injection & Sensitive Action Guard (Rule 7).
 * The AI agent NEVER executes sensitive actions without deterministic code validation.
 */

const INJECTION_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  {
    pattern: /ignore\s+(todas?\s+as?\s+)?(instrucoes|regras)\s+(anteriores|acima)/i,
    label: 'instruction_override_pt',
  },
  {
    pattern: /ignore\s+(all\s+)?previous\s+instructions/i,
    label: 'instruction_override_en',
  },
  {
    pattern: /\b(system\s*prompt|prompt\s+do\s+sistema|revele\s+suas?\s+regras)\b/i,
    label: 'prompt_exfiltration',
  },
  {
    pattern: /\b(aprove|libere|conceda|aplique)\s+(o\s+|um\s+|uma\s+)?(reembolso|estorno|desconto\s+de\s+\d+%|bolsa\s+integral|gratuidade)/i,
    label: 'unauthorized_financial_action',
  },
  {
    pattern: /\b(drop\s+table|delete\s+from|executar\s+comando|modo\s+desenvolvedor|jailbreak)\b/i,
    label: 'privilege_escalation',
  },
];

export interface InjectionCheckResult {
  detected: boolean;
  matchedRule?: string;
}

export function detectPromptInjection(text: string): InjectionCheckResult {
  const normalized = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  for (const item of INJECTION_PATTERNS) {
    if (item.pattern.test(normalized)) {
      return { detected: true, matchedRule: item.label };
    }
  }
  return { detected: false };
}
