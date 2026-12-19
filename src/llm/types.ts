export interface LLMMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LLMRequest {
  conversationId: string;
  purpose: 'classify' | 'respond';
  messages: LLMMessage[];
  temperature?: number;
  jsonMode?: boolean;
  metadata?: {
    preset?: string;
    availableIntents?: string[];
    sensitiveTopics?: string[];
    groundingSources?: Array<{ heading: string; content: string; sourceFile: string }>;
  };
}

export interface LLMResponse {
  content: string;
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
}

export interface LLMProvider {
  readonly name: string;
  complete(request: LLMRequest, signal?: AbortSignal): Promise<LLMResponse>;
}
