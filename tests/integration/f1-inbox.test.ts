import { describe, expect, it } from 'vitest';
import { MemoryRepository } from '../../src/db/repository.js';
import { MemoryQueueAdapter } from '../../src/queue/memory-queue.js';
import { SimulatedChannelAdapter } from '../../src/channels/types.js';
import { MetricsRegistry } from '../../src/observability/metrics.js';
import { createLogger } from '../../src/observability/logger.js';
import { buildServer } from '../../src/server.js';

describe('F1 Gate: Channel -> Durable Inbox -> Serial Queue -> Echo', () => {
  it('enforces idempotency by channelMessageId and never loses messages', async () => {
    const logger = createLogger('silent');
    const repo = new MemoryRepository();
    const queue = new MemoryQueueAdapter();
    const channel = new SimulatedChannelAdapter();
    const metrics = new MetricsRegistry(logger, {
      queueDepthThreshold: 20,
      llmErrorRateThreshold: 0.3,
    });

    await repo.init();
    await queue.start();

    const processedOrder: string[] = [];

    await queue.registerWorker(async ({ inboxMessageId, conversationId }) => {
      const inbox = await repo.getInboxMessage(inboxMessageId);
      if (!inbox) return;
      await repo.getOrCreateConversation({
        conversationId,
        channel: inbox.channel,
        userId: inbox.userId,
      });
      await repo.appendMessage({
        conversationId,
        direction: 'inbound',
        sender: 'user',
        text: inbox.text,
      });
      // Echo worker for F1 gate
      const replyText = `Eco (Atendente Virtual): ${inbox.text}`;
      await repo.appendMessage({
        conversationId,
        direction: 'outbound',
        sender: 'bot',
        text: replyText,
      });
      await channel.sendMessage({
        conversationId,
        channel: inbox.channel,
        sender: 'bot',
        text: replyText,
      });
      await repo.markInboxStatus(inbox.id, 'PROCESSED');
      processedOrder.push(inbox.channelMessageId);
    });

    const app = buildServer({
      repo,
      queue,
      channel,
      metrics,
      logger,
      presetName: 'secretaria-curso',
      dailySpendCapUsd: 5,
      getOperationalMode: () => 'NORMAL',
      getCircuitBreakerState: () => 'CLOSED',
    });

    // Send message 1 twice (duplicate delivery from webhook retry)
    const r1 = await app.inject({
      method: 'POST',
      url: '/api/v1/messages',
      payload: {
        channel: 'webchat',
        channelMessageId: 'msg-1',
        conversationId: 'conv-f1',
        userId: 'usr-1',
        text: 'Primeira mensagem',
      },
    });
    expect(r1.statusCode).toBe(202);

    const r1Dup = await app.inject({
      method: 'POST',
      url: '/api/v1/messages',
      payload: {
        channel: 'webchat',
        channelMessageId: 'msg-1',
        conversationId: 'conv-f1',
        userId: 'usr-1',
        text: 'Primeira mensagem',
      },
    });
    expect(r1Dup.statusCode).toBe(200);
    expect(r1Dup.json().status).toBe('duplicate');

    // Send messages 2 and 3 in rapid succession on the same conversation
    for (const i of [2, 3]) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/messages',
        payload: {
          channel: 'webchat',
          channelMessageId: `msg-${i}`,
          conversationId: 'conv-f1',
          userId: 'usr-1',
          text: `Mensagem ${i}`,
        },
      });
      expect(res.statusCode).toBe(202);
    }

    await queue.drain();

    // Verify strict idempotency (only 3 unique inbox rows) and serial order
    const inboxAll = await repo.listInboxMessages();
    expect(inboxAll).toHaveLength(3);
    expect(inboxAll.every((m) => m.status === 'PROCESSED')).toBe(true);
    expect(processedOrder).toEqual(['msg-1', 'msg-2', 'msg-3']);
    expect(channel.delivered).toHaveLength(3);

    await app.close();
    await queue.stop();
  });
});
