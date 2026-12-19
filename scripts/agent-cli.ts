import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

const BASE_URL = process.env.AEGIS_URL ?? 'http://localhost:3000';
const AGENT_NAME = process.env.AGENT_NAME ?? 'Marina (Atendente Simulada)';

interface HandoffItem {
  id: string;
  conversationId: string;
  triggerCode: string;
  reason: string;
  summary: string;
  collectedData: Record<string, string>;
  status: string;
  history: Array<{ sender: string; text: string }>;
}

async function main() {
  const rl = readline.createInterface({ input, output });
  console.log(`\n=== Aegis Relay — Console do Atendente Humano Simulado ===`);
  console.log(`Agente: ${AGENT_NAME} | Servidor: ${BASE_URL}\n`);

  const res = await fetch(`${BASE_URL}/api/v1/handoffs?status=OPEN`);
  const data = (await res.json()) as { handoffs: HandoffItem[] };

  if (data.handoffs.length === 0) {
    console.log('Nenhum handoff aberto no momento. Envie uma mensagem que acione handoff primeiro.');
    rl.close();
    return;
  }

  console.log(`Handoffs abertos (${data.handoffs.length}):`);
  data.handoffs.forEach((h, idx) => {
    console.log(`  [${idx + 1}] ${h.conversationId} | Gatilho: ${h.triggerCode} | Motivo: ${h.reason}`);
  });

  const choiceStr = await rl.question('\nEscolha o número do atendimento para assumir (1): ');
  const idx = Math.max(0, (Number(choiceStr || '1') || 1) - 1);
  const ticket = data.handoffs[idx] ?? data.handoffs[0];

  console.log('\n--- CONTEXTO DO HANDOFF ---');
  console.log(`Resumo: ${ticket.summary}`);
  console.log(`Dados coletados: ${JSON.stringify(ticket.collectedData)}`);
  console.log('Histórico:');
  for (const m of ticket.history) {
    console.log(`  [${m.sender}]: ${m.text}`);
  }
  console.log('---------------------------\n');

  await fetch(`${BASE_URL}/api/v1/handoffs/${ticket.id}/claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ agentName: AGENT_NAME }),
  });
  console.log(`Atendimento ${ticket.conversationId} assumido! Digite sua resposta ou "/resolver" para encerrar.\n`);

  while (true) {
    const reply = (await rl.question(`${AGENT_NAME} > `)).trim();
    if (!reply) continue;
    if (reply === '/resolver') {
      await fetch(`${BASE_URL}/api/v1/handoffs/${ticket.id}/resolve`, { method: 'POST' });
      console.log('Handoff marcado como RESOLVED.');
      break;
    }

    await fetch(`${BASE_URL}/api/v1/handoffs/${ticket.id}/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentName: AGENT_NAME, text: reply }),
    });
    console.log('(mensagem enviada ao cliente)');
  }

  rl.close();
}

main().catch((err) => {
  console.error('Erro no atendente simulado:', err);
  process.exit(1);
});
