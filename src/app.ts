import type { FastifyInstance } from 'fastify';
import type { Logger } from 'pino';
import { loadConfig, type AppConfig } from './config.js';
import { createLogger } from './observability/logger.js';
import { MetricsRegistry } from './observability/metrics.js';
import { MemoryRepository, PostgresRepository, type InboxRepository } from './db/repository.js';
import { MemoryQueueAdapter } from './queue/memory-queue.js';
import { PgBossQueueAdapter } from './queue/pg-boss-queue.js';
import type { QueueAdapter } from './queue/types.js';
import { SimulatedChannelAdapter, TelegramChannelPlugin, type HandoffNotifier } from './channels/types.js';
import { CircuitBreaker } from './llm/circuit-breaker.js';
import { MockLLMProvider } from './llm/mock-provider.js';
import { OpenAILLMProvider } from './llm/openai-provider.js';
import type { LLMProvider } from './llm/types.js';
import { LLMGateway } from './llm/gateway.js';
import { MessageClassifier } from './classifier/classifier.js';
import { HandoffRouter } from './handoff/router.js';
import { loadPreset, type LoadedPreset } from './presets/loader.js';
import { chunkKnowledgeDocs } from './rag/retriever.js';
import { AegisEngine } from './engine.js';
import { buildServer } from './server.js';

export interface AegisRuntime {
  config: AppConfig;
  logger: Logger;
  repo: InboxRepository;
  queue: QueueAdapter;
  channel: SimulatedChannelAdapter;
  mockProvider?: MockLLMProvider;
  circuitBreaker: CircuitBreaker;
  gateway: LLMGateway;
  engine: AegisEngine;
  metrics: MetricsRegistry;
  preset: LoadedPreset;
  server: FastifyInstance;
  close(): Promise<void>;
}

export interface CreateRuntimeOptions {
  env?: NodeJS.ProcessEnv;
  nowFn?: () => Date;
}

export async function createAegisRuntime(opts: CreateRuntimeOptions = {}): Promise<AegisRuntime> {
  const config = loadConfig(opts.env ?? process.env);
  const logger = createLogger(config.LOG_LEVEL);
  const preset = loadPreset(config.ACTIVE_PRESET);

  const repo: InboxRepository =
    config.DB_DRIVER === 'postgres'
      ? new PostgresRepository(config.DATABASE_URL)
      : new MemoryRepository();

  const queue: QueueAdapter =
    config.DB_DRIVER === 'postgres'
      ? new PgBossQueueAdapter(config.DATABASE_URL)
      : new MemoryQueueAdapter();

  await repo.init();
  await queue.start();

  // Index preset knowledge base into repository (pgvector or memory)
  const chunks = chunkKnowledgeDocs(preset.name, preset.knowledgeDocs);
  await repo.upsertKnowledgeChunks(preset.name, chunks);

  const metrics = new MetricsRegistry(logger, {
    queueDepthThreshold: config.ALERT_QUEUE_DEPTH_THRESHOLD,
    llmErrorRateThreshold: config.ALERT_LLM_ERROR_RATE_THRESHOLD,
    webhookUrl: config.ALERT_WEBHOOK_URL || undefined,
  });

  let mockProvider: MockLLMProvider | undefined;
  let primary: LLMProvider;
  if (config.LLM_PROVIDER === 'real') {
    primary = new OpenAILLMProvider(config.LLM_API_URL, config.LLM_API_KEY, config.LLM_MODEL);
  } else {
    mockProvider = new MockLLMProvider();
    primary = mockProvider;
  }

  let fallback: LLMProvider | undefined;
  if (config.LLM_FALLBACK_PROVIDER === 'real' && config.LLM_FALLBACK_API_KEY) {
    fallback = new OpenAILLMProvider(
      config.LLM_FALLBACK_API_URL || config.LLM_API_URL,
      config.LLM_FALLBACK_API_KEY,
      config.LLM_FALLBACK_MODEL || config.LLM_MODEL,
    );
  } else if (config.LLM_FALLBACK_PROVIDER === 'mock') {
    fallback = new MockLLMProvider();
  }

  const circuitBreaker = new CircuitBreaker(config.CB_FAILURE_THRESHOLD, config.CB_RESET_TIMEOUT_MS);
  const gateway = new LLMGateway({
    primary,
    fallback,
    timeoutMs: config.LLM_TIMEOUT_MS,
    maxRetries: config.LLM_MAX_RETRIES,
    retryBaseMs: config.LLM_RETRY_BASE_MS,
    circuitBreaker,
    metrics,
    logger,
  });

  const classifier = new MessageClassifier(gateway, logger);
  const handoffRouter = new HandoffRouter();
  const channel = new SimulatedChannelAdapter();
  const notifiers: HandoffNotifier[] = [];

  if (config.TELEGRAM_ENABLED) {
    notifiers.push(
      new TelegramChannelPlugin(
        config.TELEGRAM_BOT_TOKEN,
        config.TELEGRAM_HANDOFF_CHAT_ID,
        config.TELEGRAM_ENABLED,
      ),
    );
  }

  const engine = new AegisEngine({
    config,
    repo,
    queue,
    channel,
    notifiers,
    gateway,
    classifier,
    handoffRouter,
    preset,
    metrics,
    logger,
    nowFn: opts.nowFn,
  });

  await queue.registerWorker(async (job) => {
    await engine.processJob(job);
  });

  const server = buildServer({
    repo,
    queue,
    channel,
    metrics,
    logger,
    presetName: preset.name,
    dailySpendCapUsd: config.DAILY_SPEND_CAP_USD,
    getOperationalMode: () => engine.getOperationalMode(),
    getCircuitBreakerState: () => gateway.getCircuitState(),
  });

  return {
    config,
    logger,
    repo,
    queue,
    channel,
    mockProvider,
    circuitBreaker,
    gateway,
    engine,
    metrics,
    preset,
    server,
    async close() {
      await server.close();
      await queue.stop();
      await repo.close();
    },
  };
}
