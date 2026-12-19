import type { Logger } from 'pino';
import type { OperationalMode } from '../db/types.js';

export interface AlertEvent {
  code: 'QUEUE_DEPTH_HIGH' | 'LLM_ERROR_RATE_HIGH' | 'DLQ_NON_EMPTY' | 'SPEND_CAP_REACHED';
  message: string;
  value: number;
  threshold: number;
  timestamp: string;
}

export interface AlertConfig {
  queueDepthThreshold: number;
  llmErrorRateThreshold: number;
  webhookUrl?: string;
}

export interface ConversationCostRecord {
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
}

export class MetricsRegistry {
  private latenciesMs: number[] = [];
  private llmCallsTotal = 0;
  private llmErrorsTotal = 0;
  private handoffsTotal = 0;
  private messagesReceivedTotal = 0;
  private messagesDeduplicatedTotal = 0;
  private dailySpendUsd = 0;
  private costByConversation = new Map<string, ConversationCostRecord>();
  private alerts: AlertEvent[] = [];

  constructor(
    private readonly logger: Logger,
    private readonly alertConfig: AlertConfig,
  ) {}

  recordMessageReceived(duplicate: boolean): void {
    this.messagesReceivedTotal += 1;
    if (duplicate) this.messagesDeduplicatedTotal += 1;
  }

  recordLatency(ms: number): void {
    this.latenciesMs.push(ms);
    if (this.latenciesMs.length > 5000) {
      this.latenciesMs.shift();
    }
  }

  recordLlmCall(params: {
    conversationId: string;
    success: boolean;
    promptTokens?: number;
    completionTokens?: number;
    costUsd?: number;
  }): void {
    this.llmCallsTotal += 1;
    if (!params.success) {
      this.llmErrorsTotal += 1;
    }
    const cost = params.costUsd ?? 0;
    const pt = params.promptTokens ?? 0;
    const ct = params.completionTokens ?? 0;
    this.dailySpendUsd += cost;

    const current = this.costByConversation.get(params.conversationId) ?? {
      promptTokens: 0,
      completionTokens: 0,
      costUsd: 0,
    };
    current.promptTokens += pt;
    current.completionTokens += ct;
    current.costUsd += cost;
    this.costByConversation.set(params.conversationId, current);
  }

  recordHandoff(): void {
    this.handoffsTotal += 1;
  }

  getDailySpendUsd(): number {
    return Number(this.dailySpendUsd.toFixed(6));
  }

  getLlmErrorRate(): number {
    if (this.llmCallsTotal === 0) return 0;
    return Number((this.llmErrorsTotal / this.llmCallsTotal).toFixed(4));
  }

  getPercentile(p: number): number {
    if (this.latenciesMs.length === 0) return 0;
    const sorted = [...this.latenciesMs].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return Number(sorted[idx].toFixed(2));
  }

  getAlerts(): AlertEvent[] {
    return [...this.alerts];
  }

  async evaluateAlerts(params: {
    queueDepth: number;
    dlqCount: number;
    dailySpendCapUsd: number;
  }): Promise<AlertEvent[]> {
    const triggered: AlertEvent[] = [];
    const now = new Date().toISOString();

    if (params.queueDepth >= this.alertConfig.queueDepthThreshold) {
      triggered.push({
        code: 'QUEUE_DEPTH_HIGH',
        message: `Queue depth (${params.queueDepth}) reached threshold (${this.alertConfig.queueDepthThreshold})`,
        value: params.queueDepth,
        threshold: this.alertConfig.queueDepthThreshold,
        timestamp: now,
      });
    }

    const errRate = this.getLlmErrorRate();
    if (this.llmCallsTotal >= 3 && errRate >= this.alertConfig.llmErrorRateThreshold) {
      triggered.push({
        code: 'LLM_ERROR_RATE_HIGH',
        message: `LLM error rate (${(errRate * 100).toFixed(1)}%) exceeded threshold (${(this.alertConfig.llmErrorRateThreshold * 100).toFixed(1)}%)`,
        value: errRate,
        threshold: this.alertConfig.llmErrorRateThreshold,
        timestamp: now,
      });
    }

    if (params.dlqCount > 0) {
      triggered.push({
        code: 'DLQ_NON_EMPTY',
        message: `Dead-letter queue has ${params.dlqCount} message(s)`,
        value: params.dlqCount,
        threshold: 0,
        timestamp: now,
      });
    }

    if (params.dailySpendCapUsd > 0 && this.dailySpendUsd >= params.dailySpendCapUsd) {
      triggered.push({
        code: 'SPEND_CAP_REACHED',
        message: `Daily spend ($${this.dailySpendUsd.toFixed(4)}) reached cap ($${params.dailySpendCapUsd.toFixed(2)})`,
        value: this.dailySpendUsd,
        threshold: params.dailySpendCapUsd,
        timestamp: now,
      });
    }

    for (const alert of triggered) {
      this.alerts.push(alert);
      this.logger.warn({ alert }, `[ALERT] ${alert.code}: ${alert.message}`);
      if (this.alertConfig.webhookUrl) {
        try {
          await fetch(this.alertConfig.webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(alert),
          });
        } catch (err) {
          this.logger.error({ err }, 'Failed to dispatch technical alert webhook');
        }
      }
    }

    return triggered;
  }

  snapshot(params: {
    queueDepth: number;
    dlqCount: number;
    operationalMode: OperationalMode;
    dailySpendCapUsd: number;
    circuitBreakerState: string;
  }) {
    const convCosts: Record<string, ConversationCostRecord> = {};
    for (const [k, v] of this.costByConversation.entries()) {
      convCosts[k] = {
        promptTokens: v.promptTokens,
        completionTokens: v.completionTokens,
        costUsd: Number(v.costUsd.toFixed(6)),
      };
    }

    return {
      operationalMode: params.operationalMode,
      circuitBreakerState: params.circuitBreakerState,
      queue: {
        depth: params.queueDepth,
        dlqCount: params.dlqCount,
      },
      messages: {
        receivedTotal: this.messagesReceivedTotal,
        deduplicatedTotal: this.messagesDeduplicatedTotal,
      },
      latencyMs: {
        p50: this.getPercentile(50),
        p95: this.getPercentile(95),
        samples: this.latenciesMs.length,
      },
      llm: {
        callsTotal: this.llmCallsTotal,
        errorsTotal: this.llmErrorsTotal,
        errorRate: this.getLlmErrorRate(),
      },
      handoffsTotal: this.handoffsTotal,
      spend: {
        dailySpendUsd: this.getDailySpendUsd(),
        dailySpendCapUsd: params.dailySpendCapUsd,
        capReached: params.dailySpendCapUsd > 0 && this.dailySpendUsd >= params.dailySpendCapUsd,
        byConversation: convCosts,
      },
      recentAlerts: this.alerts.slice(-10),
    };
  }
}
