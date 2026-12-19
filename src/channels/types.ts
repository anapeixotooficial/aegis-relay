import type { HandoffTicket } from '../db/types.js';

export interface OutboundMessage {
  conversationId: string;
  channel: string;
  text: string;
  sender: 'bot' | 'human_agent' | 'system';
  metadata?: Record<string, unknown>;
}

export interface ChannelAdapter {
  readonly name: string;
  sendMessage(msg: OutboundMessage): Promise<void>;
}

export interface HandoffNotifier {
  readonly name: string;
  notifyHandoff(ticket: HandoffTicket): Promise<void>;
}

/**
 * Default channel adapter for local CLI and Webchat demos.
 * Outbound messages are already persisted in conversation_messages; this adapter
 * also keeps an in-memory delivery log for testing and inspection.
 */
export class SimulatedChannelAdapter implements ChannelAdapter {
  readonly name = 'simulated';
  public delivered: OutboundMessage[] = [];

  async sendMessage(msg: OutboundMessage): Promise<void> {
    this.delivered.push(msg);
  }
}

/**
 * Optional Telegram plugin implementing both ChannelAdapter and HandoffNotifier.
 * Only activates when TELEGRAM_ENABLED=true and credentials are configured.
 */
export class TelegramChannelPlugin implements ChannelAdapter, HandoffNotifier {
  readonly name = 'telegram';

  constructor(
    private readonly botToken: string,
    private readonly handoffChatId: string,
    private readonly enabled: boolean,
  ) {}

  async sendMessage(msg: OutboundMessage): Promise<void> {
    if (!this.enabled || !this.botToken) return;
    const chatId = String(msg.metadata?.telegramChatId ?? this.handoffChatId);
    if (!chatId) return;
    await this.postTelegram(chatId, msg.text);
  }

  async notifyHandoff(ticket: HandoffTicket): Promise<void> {
    if (!this.enabled || !this.botToken || !this.handoffChatId) return;
    const body = [
      `[Aegis Relay] Novo Handoff (${ticket.triggerCode})`,
      `Conversa: ${ticket.conversationId}`,
      `Motivo: ${ticket.reason}`,
      `Resumo: ${ticket.summary}`,
    ].join('\n');
    await this.postTelegram(this.handoffChatId, body);
  }

  private async postTelegram(chatId: string, text: string): Promise<void> {
    const url = `https://api.telegram.org/bot${this.botToken}/sendMessage`;
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
  }
}
