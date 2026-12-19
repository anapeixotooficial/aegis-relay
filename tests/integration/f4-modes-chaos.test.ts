import { describe, expect, it } from 'vitest';
import { createAegisRuntime } from '../../src/app.js';

describe('F4 Gate: Operational Modes (NORMAL, DEGRADED, AFTER_HOURS) and Chaos Resilience', () => {
  it('switches to AFTER_HOURS outside business hours, opens ticket, and never promises immediate return', async () => {
    // Sunday 22:00 UTC (19:00 BRT) -> outside Mon-Fri 08-18
    const sundayNight = new Date('2026-12-20T22:00:00.000Z');
    const runtime = await createAegisRuntime({
      env: {
        ...process.env,
        DB_DRIVER: 'memory',
        LLM_PROVIDER: 'mock',
        ACTIVE_PRESET: 'secretaria-curso',
        FORCE_OPERATIONAL_MODE: 'AUTO',
        LOG_LEVEL: 'silent',
      },
      nowFn: () => sundayNight,
    });

    expect(runtime.engine.getOperationalMode()).toBe('AFTER_HOURS');

    await runtime.server.inject({
      method: 'POST',
      url: '/api/v1/messages',
      payload: {
        channel: 'webchat',
        channelMessageId: 'ah-1',
        conversationId: 'conv-after-hours',
        userId: 'usr-ah',
        text: 'Oi, quero saber sobre a próxima turma',
      },
    });
    await runtime.queue.drain();

    const handoffs = await runtime.repo.listHandoffs('OPEN');
    expect(handoffs).toHaveLength(1);
    expect(handoffs[0].triggerCode).toBe('AFTER_HOURS_TICKET');

    const msgs = await runtime.repo.getConversationMessages('conv-after-hours');
    const botReply = msgs.find((m) => m.sender === 'bot')?.text ?? '';
    expect(botReply).toContain('1 dia útil');
    expect(botReply.toLowerCase()).not.toContain('retorno imediato');

    await runtime.close();
  });

  it('forces DEGRADED mode when daily spend cap is reached', async () => {
    const wednesdayNoon = new Date('2026-12-16T15:00:00.000Z');
    const runtime = await createAegisRuntime({
      env: {
        ...process.env,
        DB_DRIVER: 'memory',
        LLM_PROVIDER: 'mock',
        ACTIVE_PRESET: 'secretaria-curso',
        FORCE_OPERATIONAL_MODE: 'AUTO',
        DAILY_SPEND_CAP_USD: '0.0004',
        LOG_LEVEL: 'silent',
      },
      nowFn: () => wednesdayNoon,
    });

    expect(runtime.engine.getOperationalMode()).toBe('NORMAL');

    // First message consumes ~0.0005 USD (classify 0.0002 + respond 0.0003) -> exceeds 0.0004 cap
    await runtime.server.inject({
      method: 'POST',
      url: '/api/v1/messages',
      payload: {
        channel: 'webchat',
        channelMessageId: 'cap-1',
        conversationId: 'conv-cap',
        userId: 'usr-cap',
        text: 'Qual o valor do curso?',
      },
    });
    await runtime.queue.drain();

    expect(runtime.engine.getOperationalMode()).toBe('DEGRADED');

    // Second message must be handled in DEGRADED mode with zero loss
    await runtime.server.inject({
      method: 'POST',
      url: '/api/v1/messages',
      payload: {
        channel: 'webchat',
        channelMessageId: 'cap-2',
        conversationId: 'conv-cap-2',
        userId: 'usr-cap2',
        text: 'Como faço matrícula?',
      },
    });
    await runtime.queue.drain();

    const handoffs = await runtime.repo.listHandoffs('OPEN');
    expect(handoffs.some((h) => h.triggerCode === 'DEGRADED_MODE')).toBe(true);

    await runtime.close();
  });

  it('preserves all messages and triggers handoff when LLM fails mid-conversation (Rule 3)', async () => {
    const wednesdayNoon = new Date('2026-12-16T15:00:00.000Z');
    const runtime = await createAegisRuntime({
      env: {
        ...process.env,
        DB_DRIVER: 'memory',
        LLM_PROVIDER: 'mock',
        FORCE_OPERATIONAL_MODE: 'AUTO',
        CB_FAILURE_THRESHOLD: '2',
        LLM_MAX_RETRIES: '0',
        LOG_LEVEL: 'silent',
      },
      nowFn: () => wednesdayNoon,
    });

    // Kill LLM
    runtime.mockProvider!.setFaultMode('error', 10);

    for (let i = 1; i <= 3; i += 1) {
      const res = await runtime.server.inject({
        method: 'POST',
        url: '/api/v1/messages',
        payload: {
          channel: 'webchat',
          channelMessageId: `outage-${i}`,
          conversationId: `conv-outage-${i}`,
          userId: `usr-${i}`,
          text: 'Preciso de informações sobre o curso',
        },
      });
      expect(res.statusCode).toBe(202);
    }

    await runtime.queue.drain();

    const inbox = await runtime.repo.listInboxMessages();
    expect(inbox).toHaveLength(3);

    const handoffs = await runtime.repo.listHandoffs('OPEN');
    expect(handoffs).toHaveLength(3);
    expect(runtime.gateway.getCircuitState()).toBe('OPEN');
    expect(runtime.engine.getOperationalMode()).toBe('DEGRADED');

    await runtime.close();
  });
});
