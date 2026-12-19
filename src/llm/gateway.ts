import type { Logger } from 'pino';
import { maskPii } from '../security/pii.js';
import type { MetricsRegistry } from '../observability/metrics.js';
import { CircuitBreaker, CircuitBreakerOpenError } from './circuit-breaker.js';
import type { LLMProvider, LLMRequest, LLMResponse } from './types.js';

export interface LLMGatewayOptions {
  primary: LLMProvider;
  fallback?: LLMProvider;
  timeoutMs: number;
  maxRetries: number;
  retryBaseMs: number;
  circuitBreaker: CircuitBreaker;
  metrics: MetricsRegistry;
  logger: Logger;
}

/**
 * Resilient LLM Gateway:
 * - Always masks PII before any provider call (Rule 6)
 * - Enforces per-attempt timeout via AbortController
 * - Retries transient failures with exponential backoff
 * - Trips circuit breaker on sustained failures
 * - Supports optional fallback provider
 */
export class LLMGateway {
  constructor(private readonly opts: LLMGatewayOptions) {}

  getCircuitState(): string {
    return this.opts.circuitBreaker.getState();
  }

  async complete(request: LLMRequest): Promise<LLMResponse> {
    // Rule 6: Mask PII in all messages BEFORE leaving the application boundary
    const maskedRequest: LLMRequest = {
      ...request,
      messages: request.messages.map((m) => ({
        ...m,
        content: maskPii(m.content),
      })),
    };

    if (!this.opts.circuitBreaker.canExecute()) {
      this.opts.logger.warn(
        { conversationId: request.conversationId },
        'Circuit breaker OPEN: skipping primary LLM call',
      );
      if (this.opts.fallback) {
        return this.callProviderWithTimeout(this.opts.fallback, maskedRequest);
      }
      this.opts.metrics.recordLlmCall({ conversationId: request.conversationId, success: false });
      throw new CircuitBreakerOpenError();
    }

    let lastError: unknown;
    for (let attempt = 0; attempt <= this.opts.maxRetries; attempt += 1) {
      try {
        const response = await this.callProviderWithTimeout(this.opts.primary, maskedRequest);
        this.opts.circuitBreaker.recordSuccess();
        this.opts.metrics.recordLlmCall({
          conversationId: request.conversationId,
          success: true,
          promptTokens: response.promptTokens,
          completionTokens: response.completionTokens,
          costUsd: response.costUsd,
        });
        return response;
      } catch (err) {
        lastError = err;
        this.opts.metrics.recordLlmCall({ conversationId: request.conversationId, success: false });
        this.opts.logger.warn(
          {
            conversationId: request.conversationId,
            attempt: attempt + 1,
            maxAttempts: this.opts.maxRetries + 1,
            error: err instanceof Error ? err.message : String(err),
          },
          'LLM call attempt failed',
        );

        if (attempt < this.opts.maxRetries) {
          const delayMs = this.opts.retryBaseMs * Math.pow(2, attempt);
          await new Promise((r) => setTimeout(r, delayMs));
        }
      }
    }

    this.opts.circuitBreaker.recordFailure();

    if (this.opts.fallback) {
      try {
        this.opts.logger.info(
          { conversationId: request.conversationId, fallback: this.opts.fallback.name },
          'Invoking fallback LLM provider',
        );
        const fbRes = await this.callProviderWithTimeout(this.opts.fallback, maskedRequest);
        this.opts.metrics.recordLlmCall({
          conversationId: request.conversationId,
          success: true,
          promptTokens: fbRes.promptTokens,
          completionTokens: fbRes.completionTokens,
          costUsd: fbRes.costUsd,
        });
        return fbRes;
      } catch (fbErr) {
        this.opts.metrics.recordLlmCall({ conversationId: request.conversationId, success: false });
        throw fbErr;
      }
    }

    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  private async callProviderWithTimeout(
    provider: LLMProvider,
    request: LLMRequest,
  ): Promise<LLMResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.opts.timeoutMs);
    try {
      return await provider.complete(request, controller.signal);
    } finally {
      clearTimeout(timer);
    }
  }
}
