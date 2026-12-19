import { describe, expect, it } from 'vitest';
import { createAegisRuntime } from '../../src/app.js';

describe('F6 Gate: Observability (/health, /metrics), Spend Cap, and Technical Alerts', () => {
  it('exposes /health and /metrics with latency, queue depth, tokens/cost, and alerts', async () => {
    const runtime = await createAegisRuntime({
      env: {
        ...process.env,
        DB_DRIVER: 'memory',
        LLM_PROVIDER: 'mock',
        FORCE_OPERATIONAL_MODE: 'NORMAL',
        ALERT_QUEUE_DEPTH_THRESHOLD: '5',
        ALERT_LLM_ERROR_RATE_THRESHOLD: '0.25',
        LOG_LEVEL: 'silent',
      },
    });

    const healthRes = await runtime.server.inject({ method: 'GET', url: '/health' });
    expect(healthRes.statusCode).toBe(200);
    expect(healthRes.json().status).toBe('ok');

    await runtime.server.inject({
      method: 'POST',
      url: '/api/v1/messages',
      payload: {
        channel: 'webchat',
        channelMessageId: 'obs-1',
        conversationId: 'conv-obs',
        userId: 'usr-obs',
        text: 'Qual o valor do curso?',
      },
    });
    await runtime.queue.drain();

    const metricsRes = await runtime.server.inject({ method: 'GET', url: '/metrics' });
    expect(metricsRes.statusCode).toBe(200);
    const body = metricsRes.json();
    expect(body.messages.receivedTotal).toBe(1);
    expect(body.llm.callsTotal).toBeGreaterThanOrEqual(2);
    expect(body.spend.dailySpendUsd).toBeGreaterThan(0);
    expect(body.spend.byConversation['conv-obs']).toBeDefined();

    // Trigger technical alerts directly to verify evaluator
    const alerts = await runtime.metrics.evaluateAlerts({
      queueDepth: 10,
      dlqCount: 1,
      dailySpendCapUsd: 0.0001,
    });
    const codes = alerts.map((a) => a.code);
    expect(codes).toContain('QUEUE_DEPTH_HIGH');
    expect(codes).toContain('DLQ_NON_EMPTY');
    expect(codes).toContain('SPEND_CAP_REACHED');

    await runtime.close();
  });
});
