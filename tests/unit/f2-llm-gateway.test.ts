import { describe, expect, it } from 'vitest';
import { maskPii, maskPiiDetailed } from '../../src/security/pii.js';
import { CircuitBreaker, CircuitBreakerOpenError } from '../../src/llm/circuit-breaker.js';
import { MockLLMProvider } from '../../src/llm/mock-provider.js';
import { LLMGateway } from '../../src/llm/gateway.js';
import { MetricsRegistry } from '../../src/observability/metrics.js';
import { createLogger } from '../../src/observability/logger.js';
import type { LLMProvider, LLMRequest, LLMResponse } from '../../src/llm/types.js';

describe('F2 Gate: PII Redaction & Resilient LLM Gateway', () => {
  it('masks CPF, credit card, email, and phone before LLM or logs (Rule 6)', () => {
    const input =
      'Meu CPF é 123.456.789-00, cartão 4111-2222-3333-4444, email joao.ficticio@exemplo.com e tel (11) 99999-8888.';
    const res = maskPiiDetailed(input);

    expect(res.masked).not.toContain('123.456.789-00');
    expect(res.masked).not.toContain('4111-2222-3333-4444');
    expect(res.masked).not.toContain('joao.ficticio@exemplo.com');
    expect(res.masked).not.toContain('99999-8888');
    expect(res.redactions).toEqual({ cpf: 1, card: 1, email: 1, phone: 1 });
  });

  it('guarantees LLM provider only receives masked PII', async () => {
    let seenByProvider = '';
    const spyProvider: LLMProvider = {
      name: 'spy',
      async complete(req: LLMRequest): Promise<LLMResponse> {
        seenByProvider = req.messages.map((m) => m.content).join('\n');
        return {
          content: 'ok',
          provider: 'spy',
          model: 'spy',
          promptTokens: 10,
          completionTokens: 5,
          costUsd: 0,
        };
      },
    };

    const logger = createLogger('silent');
    const gateway = new LLMGateway({
      primary: spyProvider,
      timeoutMs: 1000,
      maxRetries: 0,
      retryBaseMs: 10,
      circuitBreaker: new CircuitBreaker(3, 5000),
      metrics: new MetricsRegistry(logger, { queueDepthThreshold: 10, llmErrorRateThreshold: 0.5 }),
      logger,
    });

    await gateway.complete({
      conversationId: 'conv-pii',
      purpose: 'respond',
      messages: [{ role: 'user', content: 'CPF 111.222.333-44 email teste@ficticio.org' }],
    });

    expect(seenByProvider).toBe(maskPii('CPF 111.222.333-44 email teste@ficticio.org'));
    expect(seenByProvider).toContain('[CPF_MASKED]');
    expect(seenByProvider).toContain('[EMAIL_MASKED]');
  });

  it('retries transient failures, trips circuit breaker, and supports timeout', async () => {
    const logger = createLogger('silent');
    const mock = new MockLLMProvider();
    const cb = new CircuitBreaker(2, 10000);
    const metrics = new MetricsRegistry(logger, { queueDepthThreshold: 10, llmErrorRateThreshold: 0.5 });

    const gateway = new LLMGateway({
      primary: mock,
      timeoutMs: 80,
      maxRetries: 1,
      retryBaseMs: 10,
      circuitBreaker: cb,
      metrics,
      logger,
    });

    // 1) Transient failure succeeds on retry
    mock.setFaultMode('error', 1);
    const okRes = await gateway.complete({
      conversationId: 'c1',
      purpose: 'respond',
      messages: [{ role: 'user', content: 'Oi' }],
    });
    expect(okRes.content).toContain('atendente virtual');

    // 2) Timeout triggers failure #1 on CB
    mock.setFaultMode('timeout', 2);
    await expect(
      gateway.complete({
        conversationId: 'c1',
        purpose: 'respond',
        messages: [{ role: 'user', content: 'Oi' }],
      }),
    ).rejects.toThrow();

    // 3) Hard error triggers failure #2 -> CB opens
    mock.setFaultMode('error', 5);
    await expect(
      gateway.complete({
        conversationId: 'c1',
        purpose: 'respond',
        messages: [{ role: 'user', content: 'Oi' }],
      }),
    ).rejects.toThrow();

    expect(cb.getState()).toBe('OPEN');

    // 4) Next call immediately fails with CircuitBreakerOpenError
    await expect(
      gateway.complete({
        conversationId: 'c1',
        purpose: 'respond',
        messages: [{ role: 'user', content: 'Oi' }],
      }),
    ).rejects.toBeInstanceOf(CircuitBreakerOpenError);
  });

  it('falls back to secondary provider when primary fails', async () => {
    const logger = createLogger('silent');
    const primary = new MockLLMProvider();
    const fallback = new MockLLMProvider();
    primary.setFaultMode('error', 10);

    const gateway = new LLMGateway({
      primary,
      fallback,
      timeoutMs: 200,
      maxRetries: 0,
      retryBaseMs: 10,
      circuitBreaker: new CircuitBreaker(2, 5000),
      metrics: new MetricsRegistry(logger, { queueDepthThreshold: 10, llmErrorRateThreshold: 0.5 }),
      logger,
    });

    const res = await gateway.complete({
      conversationId: 'c-fb',
      purpose: 'respond',
      messages: [{ role: 'user', content: 'Olá!' }],
    });
    expect(res.content).toContain('atendente virtual');
  });
});
