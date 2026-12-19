import pino, { type Logger } from 'pino';
import { maskPii, maskPiiObject } from '../security/pii.js';

export function createLogger(level: string = 'info'): Logger {
  return pino({
    level,
    redact: {
      paths: [
        'req.headers.authorization',
        '*.apiKey',
        '*.LLM_API_KEY',
        '*.TELEGRAM_BOT_TOKEN',
        '*.password',
      ],
      censor: '[SECRET_REDACTED]',
    },
    hooks: {
      logMethod(inputArgs, method) {
        const sanitized = inputArgs.map((arg) => {
          if (typeof arg === 'string') return maskPii(arg);
          if (arg && typeof arg === 'object') return maskPiiObject(arg);
          return arg;
        });
        return method.apply(this, sanitized as Parameters<typeof method>);
      },
    },
  });
}
