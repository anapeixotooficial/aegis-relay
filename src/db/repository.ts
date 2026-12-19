import crypto from 'node:crypto';
import { Pool } from 'pg';
import { POSTGRES_SCHEMA_SQL } from './migrations.js';
import type {
  ConversationMessage,
  ConversationRecord,
  ConversationStatus,
  HandoffTicket,
  InboxMessageRecord,
  IncomingChannelMessage,
  KnowledgeChunk,
} from './types.js';

export interface SaveInboxResult {
  record: InboxMessageRecord;
  duplicate: boolean;
}

export interface InboxRepository {
  init(): Promise<void>;
  close(): Promise<void>;
  ping(): Promise<boolean>;

  saveInboxMessage(msg: IncomingChannelMessage): Promise<SaveInboxResult>;
  getInboxMessage(id: string): Promise<InboxMessageRecord | null>;
  markInboxStatus(id: string, status: InboxMessageRecord['status']): Promise<void>;
  listInboxMessages(): Promise<InboxMessageRecord[]>;

  getOrCreateConversation(params: {
    conversationId: string;
    channel: string;
    userId: string;
    userName?: string;
  }): Promise<ConversationRecord>;
  getConversation(conversationId: string): Promise<ConversationRecord | null>;
  updateConversation(
    conversationId: string,
    patch: Partial<Pick<ConversationRecord, 'status' | 'unresolvedAttempts' | 'collectedData' | 'assignedAgent'>>,
  ): Promise<ConversationRecord>;

  appendMessage(msg: Omit<ConversationMessage, 'id' | 'createdAt'>): Promise<ConversationMessage>;
  getConversationMessages(conversationId: string): Promise<ConversationMessage[]>;

  createHandoff(ticket: Omit<HandoffTicket, 'id' | 'createdAt' | 'updatedAt'>): Promise<HandoffTicket>;
  listHandoffs(status?: HandoffTicket['status']): Promise<HandoffTicket[]>;
  claimHandoff(handoffId: string, agentName: string): Promise<HandoffTicket | null>;
  resolveHandoff(handoffId: string): Promise<HandoffTicket | null>;

  upsertKnowledgeChunks(preset: string, chunks: KnowledgeChunk[]): Promise<void>;
  getKnowledgeChunks(preset: string): Promise<KnowledgeChunk[]>;
}

/**
 * In-memory repository with identical durability and idempotency semantics
 * for unit tests and zero-Docker local demos.
 */
export class MemoryRepository implements InboxRepository {
  private inboxById = new Map<string, InboxMessageRecord>();
  private inboxIdByKey = new Map<string, string>();
  private conversations = new Map<string, ConversationRecord>();
  private messagesByConv = new Map<string, ConversationMessage[]>();
  private handoffs = new Map<string, HandoffTicket>();
  private knowledgeByPreset = new Map<string, KnowledgeChunk[]>();

  async init(): Promise<void> {
    // No-op for memory driver
  }

  async close(): Promise<void> {
    // No-op
  }

  async ping(): Promise<boolean> {
    return true;
  }

  async saveInboxMessage(msg: IncomingChannelMessage): Promise<SaveInboxResult> {
    const key = `${msg.channel}::${msg.channelMessageId}`;
    const existingId = this.inboxIdByKey.get(key);
    if (existingId) {
      const existing = this.inboxById.get(existingId)!;
      return { record: existing, duplicate: true };
    }

    const record: InboxMessageRecord = {
      id: crypto.randomUUID(),
      channel: msg.channel,
      channelMessageId: msg.channelMessageId,
      conversationId: msg.conversationId,
      userId: msg.userId,
      rawPayload: msg as unknown as Record<string, unknown>,
      text: msg.text,
      status: 'RECEIVED',
      receivedAt: new Date().toISOString(),
    };
    this.inboxById.set(record.id, record);
    this.inboxIdByKey.set(key, record.id);
    return { record, duplicate: false };
  }

  async getInboxMessage(id: string): Promise<InboxMessageRecord | null> {
    return this.inboxById.get(id) ?? null;
  }

  async markInboxStatus(id: string, status: InboxMessageRecord['status']): Promise<void> {
    const rec = this.inboxById.get(id);
    if (rec) {
      rec.status = status;
      rec.processedAt = new Date().toISOString();
    }
  }

  async listInboxMessages(): Promise<InboxMessageRecord[]> {
    return Array.from(this.inboxById.values());
  }

  async getOrCreateConversation(params: {
    conversationId: string;
    channel: string;
    userId: string;
    userName?: string;
  }): Promise<ConversationRecord> {
    const existing = this.conversations.get(params.conversationId);
    if (existing) return existing;

    const now = new Date().toISOString();
    const conv: ConversationRecord = {
      id: params.conversationId,
      channel: params.channel,
      userId: params.userId,
      userName: params.userName,
      status: 'BOT_ACTIVE',
      unresolvedAttempts: 0,
      collectedData: {},
      createdAt: now,
      updatedAt: now,
    };
    this.conversations.set(conv.id, conv);
    return conv;
  }

  async getConversation(conversationId: string): Promise<ConversationRecord | null> {
    return this.conversations.get(conversationId) ?? null;
  }

  async updateConversation(
    conversationId: string,
    patch: Partial<Pick<ConversationRecord, 'status' | 'unresolvedAttempts' | 'collectedData' | 'assignedAgent'>>,
  ): Promise<ConversationRecord> {
    const conv = this.conversations.get(conversationId);
    if (!conv) {
      throw new Error(`Conversation ${conversationId} not found`);
    }
    const updated: ConversationRecord = {
      ...conv,
      ...patch,
      collectedData: patch.collectedData ? { ...conv.collectedData, ...patch.collectedData } : conv.collectedData,
      updatedAt: new Date().toISOString(),
    };
    this.conversations.set(conversationId, updated);
    return updated;
  }

  async appendMessage(msg: Omit<ConversationMessage, 'id' | 'createdAt'>): Promise<ConversationMessage> {
    const full: ConversationMessage = {
      ...msg,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
    };
    const list = this.messagesByConv.get(msg.conversationId) ?? [];
    list.push(full);
    this.messagesByConv.set(msg.conversationId, list);
    return full;
  }

  async getConversationMessages(conversationId: string): Promise<ConversationMessage[]> {
    return [...(this.messagesByConv.get(conversationId) ?? [])];
  }

  async createHandoff(ticket: Omit<HandoffTicket, 'id' | 'createdAt' | 'updatedAt'>): Promise<HandoffTicket> {
    const now = new Date().toISOString();
    const full: HandoffTicket = {
      ...ticket,
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
    };
    this.handoffs.set(full.id, full);
    return full;
  }

  async listHandoffs(status?: HandoffTicket['status']): Promise<HandoffTicket[]> {
    const all = Array.from(this.handoffs.values());
    return status ? all.filter((h) => h.status === status) : all;
  }

  async claimHandoff(handoffId: string, agentName: string): Promise<HandoffTicket | null> {
    const h = this.handoffs.get(handoffId);
    if (!h) return null;
    h.status = 'CLAIMED';
    h.claimedBy = agentName;
    h.updatedAt = new Date().toISOString();
    const conv = this.conversations.get(h.conversationId);
    if (conv) {
      conv.status = 'HUMAN_ACTIVE';
      conv.assignedAgent = agentName;
      conv.updatedAt = new Date().toISOString();
    }
    return h;
  }

  async resolveHandoff(handoffId: string): Promise<HandoffTicket | null> {
    const h = this.handoffs.get(handoffId);
    if (!h) return null;
    h.status = 'RESOLVED';
    h.updatedAt = new Date().toISOString();
    const conv = this.conversations.get(h.conversationId);
    if (conv) {
      conv.status = 'CLOSED';
      conv.updatedAt = new Date().toISOString();
    }
    return h;
  }

  async upsertKnowledgeChunks(preset: string, chunks: KnowledgeChunk[]): Promise<void> {
    this.knowledgeByPreset.set(preset, [...chunks]);
  }

  async getKnowledgeChunks(preset: string): Promise<KnowledgeChunk[]> {
    return [...(this.knowledgeByPreset.get(preset) ?? [])];
  }
}

/**
 * Production repository backed by PostgreSQL + pgvector.
 */
export class PostgresRepository implements InboxRepository {
  private pool: Pool;

  constructor(databaseUrl: string) {
    this.pool = new Pool({ connectionString: databaseUrl });
  }

  async init(): Promise<void> {
    await this.pool.query(POSTGRES_SCHEMA_SQL);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async ping(): Promise<boolean> {
    try {
      await this.pool.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  async saveInboxMessage(msg: IncomingChannelMessage): Promise<SaveInboxResult> {
    const id = crypto.randomUUID();
    const insertRes = await this.pool.query(
      `INSERT INTO inbox_messages (id, channel, channel_message_id, conversation_id, user_id, raw_payload, text, status)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, 'RECEIVED')
       ON CONFLICT (channel, channel_message_id) DO NOTHING
       RETURNING id, channel, channel_message_id, conversation_id, user_id, raw_payload, text, status, received_at, processed_at`,
      [id, msg.channel, msg.channelMessageId, msg.conversationId, msg.userId, JSON.stringify(msg), msg.text],
    );

    if (insertRes.rows.length > 0) {
      return { record: this.mapInboxRow(insertRes.rows[0]), duplicate: false };
    }

    const existing = await this.pool.query(
      `SELECT id, channel, channel_message_id, conversation_id, user_id, raw_payload, text, status, received_at, processed_at
       FROM inbox_messages WHERE channel = $1 AND channel_message_id = $2`,
      [msg.channel, msg.channelMessageId],
    );
    return { record: this.mapInboxRow(existing.rows[0]), duplicate: true };
  }

  async getInboxMessage(id: string): Promise<InboxMessageRecord | null> {
    const res = await this.pool.query(
      `SELECT id, channel, channel_message_id, conversation_id, user_id, raw_payload, text, status, received_at, processed_at
       FROM inbox_messages WHERE id = $1`,
      [id],
    );
    return res.rows[0] ? this.mapInboxRow(res.rows[0]) : null;
  }

  async markInboxStatus(id: string, status: InboxMessageRecord['status']): Promise<void> {
    await this.pool.query(
      `UPDATE inbox_messages SET status = $2, processed_at = NOW() WHERE id = $1`,
      [id, status],
    );
  }

  async listInboxMessages(): Promise<InboxMessageRecord[]> {
    const res = await this.pool.query(
      `SELECT id, channel, channel_message_id, conversation_id, user_id, raw_payload, text, status, received_at, processed_at
       FROM inbox_messages ORDER BY received_at ASC`,
    );
    return res.rows.map((r) => this.mapInboxRow(r));
  }

  async getOrCreateConversation(params: {
    conversationId: string;
    channel: string;
    userId: string;
    userName?: string;
  }): Promise<ConversationRecord> {
    await this.pool.query(
      `INSERT INTO conversations (id, channel, user_id, user_name, status)
       VALUES ($1, $2, $3, $4, 'BOT_ACTIVE')
       ON CONFLICT (id) DO NOTHING`,
      [params.conversationId, params.channel, params.userId, params.userName ?? null],
    );
    const conv = await this.getConversation(params.conversationId);
    if (!conv) throw new Error(`Failed to create conversation ${params.conversationId}`);
    return conv;
  }

  async getConversation(conversationId: string): Promise<ConversationRecord | null> {
    const res = await this.pool.query(`SELECT * FROM conversations WHERE id = $1`, [conversationId]);
    return res.rows[0] ? this.mapConversationRow(res.rows[0]) : null;
  }

  async updateConversation(
    conversationId: string,
    patch: Partial<Pick<ConversationRecord, 'status' | 'unresolvedAttempts' | 'collectedData' | 'assignedAgent'>>,
  ): Promise<ConversationRecord> {
    const existing = await this.getConversation(conversationId);
    if (!existing) throw new Error(`Conversation ${conversationId} not found`);

    const nextStatus: ConversationStatus = patch.status ?? existing.status;
    const nextAttempts = patch.unresolvedAttempts ?? existing.unresolvedAttempts;
    const nextCollected = patch.collectedData
      ? { ...existing.collectedData, ...patch.collectedData }
      : existing.collectedData;
    const nextAgent = patch.assignedAgent ?? existing.assignedAgent ?? null;

    const res = await this.pool.query(
      `UPDATE conversations
       SET status = $2, unresolved_attempts = $3, collected_data = $4::jsonb, assigned_agent = $5, updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [conversationId, nextStatus, nextAttempts, JSON.stringify(nextCollected), nextAgent],
    );
    return this.mapConversationRow(res.rows[0]);
  }

  async appendMessage(msg: Omit<ConversationMessage, 'id' | 'createdAt'>): Promise<ConversationMessage> {
    const id = crypto.randomUUID();
    const res = await this.pool.query(
      `INSERT INTO conversation_messages (id, conversation_id, direction, sender, text, masked_text, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
       RETURNING *`,
      [
        id,
        msg.conversationId,
        msg.direction,
        msg.sender,
        msg.text,
        msg.maskedText ?? null,
        JSON.stringify(msg.metadata ?? {}),
      ],
    );
    return this.mapMessageRow(res.rows[0]);
  }

  async getConversationMessages(conversationId: string): Promise<ConversationMessage[]> {
    const res = await this.pool.query(
      `SELECT * FROM conversation_messages WHERE conversation_id = $1 ORDER BY created_at ASC`,
      [conversationId],
    );
    return res.rows.map((r) => this.mapMessageRow(r));
  }

  async createHandoff(ticket: Omit<HandoffTicket, 'id' | 'createdAt' | 'updatedAt'>): Promise<HandoffTicket> {
    const id = crypto.randomUUID();
    const res = await this.pool.query(
      `INSERT INTO handoffs (id, conversation_id, preset, trigger_code, reason, summary, collected_data, history, status, claimed_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10)
       RETURNING *`,
      [
        id,
        ticket.conversationId,
        ticket.preset,
        ticket.triggerCode,
        ticket.reason,
        ticket.summary,
        JSON.stringify(ticket.collectedData),
        JSON.stringify(ticket.history),
        ticket.status,
        ticket.claimedBy ?? null,
      ],
    );
    return this.mapHandoffRow(res.rows[0]);
  }

  async listHandoffs(status?: HandoffTicket['status']): Promise<HandoffTicket[]> {
    const res = status
      ? await this.pool.query(`SELECT * FROM handoffs WHERE status = $1 ORDER BY created_at DESC`, [status])
      : await this.pool.query(`SELECT * FROM handoffs ORDER BY created_at DESC`);
    return res.rows.map((r) => this.mapHandoffRow(r));
  }

  async claimHandoff(handoffId: string, agentName: string): Promise<HandoffTicket | null> {
    const res = await this.pool.query(
      `UPDATE handoffs SET status = 'CLAIMED', claimed_by = $2, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [handoffId, agentName],
    );
    if (!res.rows[0]) return null;
    const h = this.mapHandoffRow(res.rows[0]);
    await this.updateConversation(h.conversationId, { status: 'HUMAN_ACTIVE', assignedAgent: agentName });
    return h;
  }

  async resolveHandoff(handoffId: string): Promise<HandoffTicket | null> {
    const res = await this.pool.query(
      `UPDATE handoffs SET status = 'RESOLVED', updated_at = NOW() WHERE id = $1 RETURNING *`,
      [handoffId],
    );
    if (!res.rows[0]) return null;
    const h = this.mapHandoffRow(res.rows[0]);
    await this.updateConversation(h.conversationId, { status: 'CLOSED' });
    return h;
  }

  async upsertKnowledgeChunks(preset: string, chunks: KnowledgeChunk[]): Promise<void> {
    await this.pool.query(`DELETE FROM knowledge_chunks WHERE preset = $1`, [preset]);
    for (const c of chunks) {
      const vec = `[${c.embedding.join(',')}]`;
      await this.pool.query(
        `INSERT INTO knowledge_chunks (id, preset, source_file, heading, content, embedding)
         VALUES ($1, $2, $3, $4, $5, $6::vector)`,
        [c.id, c.preset, c.sourceFile, c.heading, c.content, vec],
      );
    }
  }

  async getKnowledgeChunks(preset: string): Promise<KnowledgeChunk[]> {
    const res = await this.pool.query(
      `SELECT id, preset, source_file, heading, content, embedding::text AS embedding_text
       FROM knowledge_chunks WHERE preset = $1`,
      [preset],
    );
    return res.rows.map((r) => ({
      id: r.id,
      preset: r.preset,
      sourceFile: r.source_file,
      heading: r.heading,
      content: r.content,
      embedding: typeof r.embedding_text === 'string'
        ? r.embedding_text.replace(/^\[|\]$/g, '').split(',').map(Number)
        : [],
    }));
  }

  private mapInboxRow(row: Record<string, unknown>): InboxMessageRecord {
    return {
      id: String(row.id),
      channel: String(row.channel),
      channelMessageId: String(row.channel_message_id),
      conversationId: String(row.conversation_id),
      userId: String(row.user_id),
      rawPayload: (row.raw_payload as Record<string, unknown>) ?? {},
      text: String(row.text),
      status: row.status as InboxMessageRecord['status'],
      receivedAt: new Date(String(row.received_at)).toISOString(),
      processedAt: row.processed_at ? new Date(String(row.processed_at)).toISOString() : undefined,
    };
  }

  private mapConversationRow(row: Record<string, unknown>): ConversationRecord {
    return {
      id: String(row.id),
      channel: String(row.channel),
      userId: String(row.user_id),
      userName: row.user_name ? String(row.user_name) : undefined,
      status: row.status as ConversationStatus,
      unresolvedAttempts: Number(row.unresolved_attempts ?? 0),
      collectedData: (row.collected_data as Record<string, string>) ?? {},
      assignedAgent: row.assigned_agent ? String(row.assigned_agent) : undefined,
      createdAt: new Date(String(row.created_at)).toISOString(),
      updatedAt: new Date(String(row.updated_at)).toISOString(),
    };
  }

  private mapMessageRow(row: Record<string, unknown>): ConversationMessage {
    return {
      id: String(row.id),
      conversationId: String(row.conversation_id),
      direction: row.direction as ConversationMessage['direction'],
      sender: row.sender as ConversationMessage['sender'],
      text: String(row.text),
      maskedText: row.masked_text ? String(row.masked_text) : undefined,
      metadata: (row.metadata as Record<string, unknown>) ?? {},
      createdAt: new Date(String(row.created_at)).toISOString(),
    };
  }

  private mapHandoffRow(row: Record<string, unknown>): HandoffTicket {
    return {
      id: String(row.id),
      conversationId: String(row.conversation_id),
      preset: String(row.preset),
      triggerCode: row.trigger_code as HandoffTicket['triggerCode'],
      reason: String(row.reason),
      summary: String(row.summary),
      collectedData: (row.collected_data as Record<string, string>) ?? {},
      history: (row.history as ConversationMessage[]) ?? [],
      status: row.status as HandoffTicket['status'],
      claimedBy: row.claimed_by ? String(row.claimed_by) : undefined,
      createdAt: new Date(String(row.created_at)).toISOString(),
      updatedAt: new Date(String(row.updated_at)).toISOString(),
    };
  }
}
