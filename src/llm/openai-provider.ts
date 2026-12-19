import type { LLMProvider, LLMRequest, LLMResponse } from './types.js';

interface OpenAIChatCompletionResponse {
  choices?: Array<{ message?: { content?: string } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  model?: string;
}

/**
 * Real OpenAI-compatible HTTP provider (works with OpenAI, OpenRouter, Ollama, vLLM, etc.).
 */
export class OpenAILLMProvider implements LLMProvider {
  readonly name = 'real-openai';

  constructor(
    private readonly apiUrl: string,
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  async complete(request: LLMRequest, signal?: AbortSignal): Promise<LLMResponse> {
    if (!this.apiKey) {
      throw new Error('LLM_API_KEY is required when LLM_PROVIDER=real');
    }

    const body: Record<string, unknown> = {
      model: this.model,
      messages: request.messages,
      temperature: request.temperature ?? (request.purpose === 'classify' ? 0 : 0.2),
    };
    if (request.jsonMode) {
      body.response_format = { type: 'json_object' };
    }

    const res = await fetch(this.apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(body),
      signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`LLM HTTP ${res.status}: ${errText.slice(0, 200)}`);
    }

    const data = (await res.json()) as OpenAIChatCompletionResponse;
    const content = data.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error('LLM returned empty content');
    }

    const promptTokens = data.usage?.prompt_tokens ?? 0;
    const completionTokens = data.usage?.completion_tokens ?? 0;
    // Conservative estimate for gpt-4o-mini class pricing ($0.15/1M in, $0.60/1M out)
    const costUsd = (promptTokens * 0.00000015) + (completionTokens * 0.0000006);

    return {
      content,
      provider: this.name,
      model: data.model ?? this.model,
      promptTokens,
      completionTokens,
      costUsd,
    };
  }
}
