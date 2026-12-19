import PgBoss from 'pg-boss';
import type { QueueAdapter, QueueJobHandler, QueueJobPayload } from './types.js';

const MAIN_QUEUE = 'aegis-inbox-messages';
const DLQ_QUEUE = 'aegis-inbox-dlq';

/**
 * Production queue backed by pg-boss on PostgreSQL.
 * Enforces serial processing per conversation_id using an in-process per-conversation
 * chain combined with pg-boss durable storage and dead-letter queue.
 */
export class PgBossQueueAdapter implements QueueAdapter {
  private boss: PgBoss;
  private conversationLocks = new Map<string, Promise<void>>();
  private inFlight = 0;

  constructor(databaseUrl: string) {
    this.boss = new PgBoss({
      connectionString: databaseUrl,
      retryLimit: 2,
      retryDelay: 1,
    });
  }

  async start(): Promise<void> {
    await this.boss.start();
    await this.boss.createQueue(DLQ_QUEUE);
    await this.boss.createQueue(MAIN_QUEUE, {
      name: MAIN_QUEUE,
      deadLetter: DLQ_QUEUE,
      retryLimit: 2,
      retryDelay: 1,
    });
  }

  async stop(): Promise<void> {
    await this.boss.stop({ graceful: true, timeout: 5000 });
  }

  async enqueue(payload: QueueJobPayload): Promise<string> {
    const jobId = await this.boss.send(MAIN_QUEUE, payload, {
      deadLetter: DLQ_QUEUE,
      retryLimit: 2,
    });
    if (!jobId) {
      throw new Error(`pg-boss failed to enqueue message ${payload.inboxMessageId}`);
    }
    return jobId;
  }

  async registerWorker(handler: QueueJobHandler): Promise<void> {
    await this.boss.work<QueueJobPayload>(MAIN_QUEUE, { batchSize: 4 }, async (jobs) => {
      for (const job of jobs) {
        const { conversationId } = job.data;
        const previous = this.conversationLocks.get(conversationId) ?? Promise.resolve();
        const next = previous
          .catch(() => undefined)
          .then(async () => {
            this.inFlight += 1;
            try {
              await handler(job.data);
            } finally {
              this.inFlight -= 1;
            }
          });
        this.conversationLocks.set(conversationId, next);
        await next;
      }
    });
  }

  async getQueueDepth(): Promise<number> {
    const size = await this.boss.getQueueSize(MAIN_QUEUE);
    return size + this.inFlight;
  }

  async getDlqCount(): Promise<number> {
    return this.boss.getQueueSize(DLQ_QUEUE);
  }

  async drain(): Promise<void> {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const depth = await this.getQueueDepth();
      if (depth === 0) return;
      await new Promise((r) => setTimeout(r, 150));
    }
  }
}
