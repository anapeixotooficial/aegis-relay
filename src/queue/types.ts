export interface QueueJobPayload {
  inboxMessageId: string;
  conversationId: string;
}

export type QueueJobHandler = (payload: QueueJobPayload) => Promise<void>;

export interface QueueAdapter {
  start(): Promise<void>;
  stop(): Promise<void>;
  enqueue(payload: QueueJobPayload): Promise<string>;
  registerWorker(handler: QueueJobHandler): Promise<void>;
  getQueueDepth(): Promise<number>;
  getDlqCount(): Promise<number>;
  drain(): Promise<void>;
}
