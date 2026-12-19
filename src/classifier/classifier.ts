import { z } from 'zod';
import type { Logger } from 'pino';
import type { ClassificationResult } from '../db/types.js';
import type { LLMGateway } from '../llm/gateway.js';
import type { LoadedPreset } from '../presets/loader.js';

export const classificationSchema = z.object({
  intent: z.string().min(1),
  urgency: z.enum(['low', 'medium', 'high', 'critical']),
  sentiment: z.enum(['positive', 'neutral', 'negative', 'angry']),
  language: z.string().min(2).default('pt-BR'),
  leadStage: z.enum(['unknown', 'curious', 'evaluating', 'ready_to_buy', 'high_value', 'customer']),
  confidence: z.number().min(0).max(1),
  explicitHumanRequest: z.boolean().default(false),
  sensitiveTopicDetected: z.boolean().default(false),
  extractedEntities: z.record(z.string()).default({}),
  rationale: z.string().default(''),
});

export type ClassifyOutcome =
  | { ok: true; result: ClassificationResult }
  | { ok: false; failureType: 'LLM_FAILURE' | 'PARSE_FAILURE'; error: string };

/**
 * Classifies an incoming customer message into strict Zod-validated JSON.
 * On parse failure, retries once with a JSON repair instruction;
 * if it still fails, returns PARSE_FAILURE so the engine escalates to handoff.
 */
export class MessageClassifier {
  constructor(
    private readonly gateway: LLMGateway,
    private readonly logger: Logger,
  ) {}

  async classify(
    conversationId: string,
    userText: string,
    preset: LoadedPreset,
  ): Promise<ClassifyOutcome> {
    const intentList = preset.intents.intents.map((i) => `${i.id}: ${i.description}`).join('\n');
    const systemPrompt = [
      'You are a strict JSON message classifier for customer support.',
      'Return ONLY a valid JSON object matching keys:',
      'intent, urgency (low|medium|high|critical), sentiment (positive|neutral|negative|angry),',
      'language, leadStage (unknown|curious|evaluating|ready_to_buy|high_value|customer),',
      'confidence (0..1), explicitHumanRequest (boolean), sensitiveTopicDetected (boolean),',
      'extractedEntities (object of string->string), rationale (string).',
      'Available intents:',
      intentList,
    ].join('\n');

    for (let parseAttempt = 0; parseAttempt < 2; parseAttempt += 1) {
      let rawContent: string;
      try {
        const res = await this.gateway.complete({
          conversationId,
          purpose: 'classify',
          jsonMode: true,
          temperature: 0,
          messages: [
            {
              role: 'system',
              content:
                parseAttempt === 0
                  ? systemPrompt
                  : `${systemPrompt}\nCRITICAL: Your previous output was not valid JSON. Output ONLY strict JSON.`,
            },
            { role: 'user', content: userText },
          ],
          metadata: {
            preset: preset.name,
            availableIntents: preset.intents.intents.map((i) => i.id),
            sensitiveTopics: preset.handoff.sensitiveKeywords,
          },
        });
        rawContent = res.content;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.error({ conversationId, err: msg }, 'Classifier LLM call failed');
        return { ok: false, failureType: 'LLM_FAILURE', error: msg };
      }

      try {
        const cleaned = rawContent.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
        const parsedJson: unknown = JSON.parse(cleaned);
        const validated = classificationSchema.parse(parsedJson);
        return { ok: true, result: validated };
      } catch (parseErr) {
        this.logger.warn(
          {
            conversationId,
            parseAttempt: parseAttempt + 1,
            error: parseErr instanceof Error ? parseErr.message : String(parseErr),
          },
          'Classification JSON validation failed',
        );
      }
    }

    return {
      ok: false,
      failureType: 'PARSE_FAILURE',
      error: 'Classification output failed JSON schema validation after retry',
    };
  }
}
