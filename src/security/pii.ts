/**
 * Deterministic PII masker applied before sending text to any LLM provider
 * and before writing any structured log entry.
 * Covers Brazilian CPF, credit cards, email addresses, and phone numbers.
 */

const CPF_REGEX = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g;
const CARD_REGEX = /\b(?:\d[ -]*?){13,19}\b/g;
const EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_REGEX = /(?:\+?55\s?)?(?:\(?\d{2}\)?\s?)(?:9?\d{4}[-.\s]?\d{4})\b/g;

export interface PiiMaskResult {
  masked: string;
  redactions: {
    cpf: number;
    card: number;
    email: number;
    phone: number;
  };
}

export function maskPiiDetailed(input: string): PiiMaskResult {
  const redactions = { cpf: 0, card: 0, email: 0, phone: 0 };

  let masked = input.replace(EMAIL_REGEX, () => {
    redactions.email += 1;
    return '[EMAIL_MASKED]';
  });

  masked = masked.replace(CPF_REGEX, () => {
    redactions.cpf += 1;
    return '[CPF_MASKED]';
  });

  // Mask credit cards (13-19 digits, optionally grouped by spaces or hyphens)
  masked = masked.replace(CARD_REGEX, (match) => {
    const digits = match.replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19) {
      redactions.card += 1;
      return '[CARD_MASKED]';
    }
    return match;
  });

  masked = masked.replace(PHONE_REGEX, () => {
    redactions.phone += 1;
    return '[PHONE_MASKED]';
  });

  return { masked, redactions };
}

export function maskPii(input: string): string {
  return maskPiiDetailed(input).masked;
}

/**
 * Recursively masks string values in arbitrary log objects so PII never leaks to logs.
 */
export function maskPiiObject<T>(value: T): T {
  if (typeof value === 'string') {
    return maskPii(value) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => maskPiiObject(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (['authorization', 'apiKey', 'api_key', 'token', 'password'].includes(k)) {
        out[k] = '[SECRET_REDACTED]';
      } else {
        out[k] = maskPiiObject(v);
      }
    }
    return out as T;
  }
  return value;
}
