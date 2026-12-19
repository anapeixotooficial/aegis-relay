export type OperationalMode = 'NORMAL' | 'DEGRADED' | 'AFTER_HOURS';

export type ConversationStatus = 'BOT_ACTIVE' | 'WAITING_HUMAN' | 'HUMAN_ACTIVE' | 'CLOSED';

export type MessageDirection = 'inbound' | 'outbound';

export type MessageSender = 'user' | 'bot' | 'human_agent' | 'system';

export interface IncomingChannelMessage {
  channel: string;
  channelMessageId: string;
  conversationId: string;
  userId: string;
  userName?: string;
  text: string;
  timestamp?: string;
  metadata?: Record<string, unknown>;
}

export interface InboxMessageRecord {
  id: string;
  channel: string;
  channelMessageId: string;
  conversationId: string;
  userId: string;
  rawPayload: Record<string, unknown>;
  text: string;
  status: 'RECEIVED' | 'PROCESSED' | 'FAILED_TO_HANDOFF' | 'DLQ';
  receivedAt: string;
  processedAt?: string;
}

export interface ConversationMessage {
  id: string;
  conversationId: string;
  direction: MessageDirection;
  sender: MessageSender;
  text: string;
  maskedText?: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface ConversationRecord {
  id: string;
  channel: string;
  userId: string;
  userName?: string;
  status: ConversationStatus;
  unresolvedAttempts: number;
  collectedData: Record<string, string>;
  assignedAgent?: string;
  createdAt: string;
  updatedAt: string;
}

export type UrgencyLevel = 'low' | 'medium' | 'high' | 'critical';
export type SentimentLevel = 'positive' | 'neutral' | 'negative' | 'angry';
export type LeadStage = 'unknown' | 'curious' | 'evaluating' | 'ready_to_buy' | 'high_value' | 'customer';

export interface ClassificationResult {
  intent: string;
  urgency: UrgencyLevel;
  sentiment: SentimentLevel;
  language: string;
  leadStage: LeadStage;
  confidence: number;
  explicitHumanRequest: boolean;
  sensitiveTopicDetected: boolean;
  extractedEntities: Record<string, string>;
  rationale: string;
}

export type HandoffTriggerCode =
  | 'EXPLICIT_HUMAN_REQUEST'
  | 'LOW_CONFIDENCE'
  | 'NEGATIVE_SENTIMENT'
  | 'UNRESOLVED_ATTEMPTS'
  | 'SENSITIVE_TOPIC'
  | 'HIGH_VALUE_LEAD'
  | 'PROMPT_INJECTION_BLOCKED'
  | 'LLM_FAILURE'
  | 'PARSE_FAILURE'
  | 'DEGRADED_MODE'
  | 'AFTER_HOURS_TICKET';

export interface HandoffTicket {
  id: string;
  conversationId: string;
  preset: string;
  triggerCode: HandoffTriggerCode;
  reason: string;
  summary: string;
  collectedData: Record<string, string>;
  history: ConversationMessage[];
  status: 'OPEN' | 'CLAIMED' | 'RESOLVED';
  claimedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeChunk {
  id: string;
  preset: string;
  sourceFile: string;
  heading: string;
  content: string;
  embedding: number[];
}
