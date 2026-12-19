import crypto from 'node:crypto';
import type { QueueAdapter, QueueJobHandler, QueueJobPayload } from './types.js';

interface InternalJob {
  id: string;
  payload: QueueJobPayload;
  attempts: number;
}

/**
 * In-memory queue that guarantees strict serial execution per conversation_id
 * while allowing different conversations to run concurrently.
 */
export class MemoryQueueAdapter implements QueueAdapter {
  private queuesByConversation = new Map<string, InternalJob[]>();
  private activeConversations = new Set<string>();
  private dlq: InternalJob[] = [];
  private handler: QueueJobHandler | null = null;
  private running = false;
  private idleResolvers: Array<() => void> = [];
  private readonly maxRetries: number;

  constructor(maxRetries = 1) {
    this.maxRetries = maxRetries;
  }

  async start(): Promise<void> {
    this.running = true;
  }

  async stop(): Promise<void> {
    this.running = false;
  }

  async enqueue(payload: QueueJobPayload): Promise<string> {
    const job: InternalJob = {
      id: crypto.randomUUID(),
      payload,
      attempts: 0,
    };
    const q = this.queuesByConversation.get(payload.conversationId) ?? [];
    q.push(job);
    this.queuesByConversation.set(payload.conversationId, q);
    this.scheduleConversation(payload.conversationId);
    return job.id;
  }

  async registerWorker(handler: QueueJobHandler): Promise<void> {
    this.handler = handler;
    for (const convId of this.queuesByConversation.keys()) {
      this.scheduleConversation(convId);
    }
  }

  async getQueueDepth(): Promise<number> {
    let total = 0;
    for (const q of this.queuesByConversation.values()) {
      total += q.length;
    }
    return total + this.activeConversations.size;
  }

  async getDlqCount(): Promise<number> {
    return this.dlq.length;
  }

  async drain(): Promise<void> {
    if ((await this.getQueueDepth()) === 0) return;
    await new Promise<void>((resolve) => {
      this.idleResolvers.push(resolve);
    });
  }

  private scheduleConversation(conversationId: string): void {
    if (!this.running || !this.handler) return;
    if (this.activeConversations.has(conversationId)) return;

    const q = this.queuesByConversation.get(conversationId);
    if (!q || q.length === 0) {
      this.checkIdle();
      return;
    }

    this.activeConversations.add(conversationId);
    const job = q.shift()!;

    void (async () => {
      try {
        await this.handler!(job.payload);
      } catch {
        job.attempts += 1;
        if (job.attempts <= this.maxRetries) {
          q.unshift(job);
        } else {
          this.dlq.push(job);
        }
      } finally {
        this.activeConversations.delete(conversationId);
        if (q.length === 0) {
          this.queuesByConversation.delete(conversationId);
        }
        this.scheduleConversation(conversationId);
        this.checkIdle();
      }
    })();
  }

  private checkIdle(): void {
    if (this.activeConversations.size > 0) return;
    for (const q of this.queuesByConversation.values()) {
      if (q.length > 0) return;
    }
    const resolvers = this.idleResolvers.splice(0, this.idleResolvers.length);
    for (const r of resolvers) r();
  }
}
