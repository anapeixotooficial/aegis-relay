import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  ACTIVE_PRESET: z.string().default('secretaria-curso'),

  DB_DRIVER: z.enum(['postgres', 'memory']).default('memory'),
  DATABASE_URL: z.string().default('postgres://aegis:aegis_dev_only@localhost:5432/aegis_relay'),

  LLM_PROVIDER: z.enum(['mock', 'real']).default('mock'),
  LLM_API_URL: z.string().default('https://api.openai.com/v1/chat/completions'),
  LLM_API_KEY: z.string().default(''),
  LLM_MODEL: z.string().default('gpt-4o-mini'),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(8000),
  LLM_MAX_RETRIES: z.coerce.number().int().min(0).default(2),
  LLM_RETRY_BASE_MS: z.coerce.number().int().positive().default(250),

  LLM_FALLBACK_PROVIDER: z.enum(['none', 'mock', 'real']).default('none'),
  LLM_FALLBACK_API_URL: z.string().default(''),
  LLM_FALLBACK_API_KEY: z.string().default(''),
  LLM_FALLBACK_MODEL: z.string().default(''),

  CB_FAILURE_THRESHOLD: z.coerce.number().int().positive().default(3),
  CB_RESET_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),

  DAILY_SPEND_CAP_USD: z.coerce.number().nonnegative().default(5.0),
  FORCE_OPERATIONAL_MODE: z.enum(['AUTO', 'NORMAL', 'DEGRADED', 'AFTER_HOURS']).default('AUTO'),

  ALERT_QUEUE_DEPTH_THRESHOLD: z.coerce.number().int().positive().default(25),
  ALERT_LLM_ERROR_RATE_THRESHOLD: z.coerce.number().min(0).max(1).default(0.25),
  ALERT_WEBHOOK_URL: z.string().default(''),

  TELEGRAM_ENABLED: z
    .union([z.boolean(), z.string()])
    .transform((v) => v === true || v === 'true')
    .default(false),
  TELEGRAM_BOT_TOKEN: z.string().default(''),
  TELEGRAM_HANDOFF_CHAT_ID: z.string().default(''),
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return envSchema.parse(env);
}
