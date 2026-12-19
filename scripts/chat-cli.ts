import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import crypto from 'node:crypto';

const BASE_URL = process.env.AEGIS_URL ?? 'http://localhost:3000';
const CONVERSATION_ID = process.env.CONVERSATION_ID ?? `cli-${crypto.randomBytes(3).toString('hex')}`;

async function main() {
  const rl = readline.createInterface({ input, output });
  console.log(`\n=== Aegis Relay — Canal CLI Simulado ===`);
  console.log(`Servidor: ${BASE_URL}`);
  console.log(`Conversa: ${CONVERSATION_ID}`);
  console.log(`Digite sua mensagem e pressione Enter. Digite "sair" para encerrar.\n`);

  let seenMessages = 0;

  while (true) {
    const text = (await rl.question('Você > ')).trim();
    if (!text) continue;
    if (text.toLowerCase() === 'sair') break;

    const res = await fetch(`${BASE_URL}/api/v1/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channel: 'cli',
        channelMessageId: `cli-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        conversationId: CONVERSATION_ID,
        userId: `user-${CONVERSATION_ID}`,
        text,
      }),
    });

    if (!res.ok) {
      console.log(`[ERRO HTTP ${res.status}] ${await res.text()}`);
      continue;
    }

    // Poll briefly for async worker reply
    for (let i = 0; i < 15; i += 1) {
      await new Promise((r) => setTimeout(r, 150));
      const convRes = await fetch(`${BASE_URL}/api/v1/conversations/${CONVERSATION_ID}/messages`);
      const data = (await convRes.json()) as {
        messages: Array<{ sender: string; text: string }>;
      };
      if (data.messages.length > seenMessages + 1) {
        const newMsgs = data.messages.slice(seenMessages);
        seenMessages = data.messages.length;
        for (const m of newMsgs) {
          if (m.sender !== 'user') {
            const label = m.sender === 'human_agent' ? 'Atendente Humano' : 'Atendente Virtual';
            console.log(`\n${label} > ${m.text}\n`);
          }
        }
        break;
      }
    }
  }

  rl.close();
}

main().catch((err) => {
  console.error('Erro no CLI:', err);
  process.exit(1);
});
