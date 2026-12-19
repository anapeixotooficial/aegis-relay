import { createAegisRuntime } from '../src/app.js';

async function runChaos() {
  const runtime = await createAegisRuntime({
    env: {
      ...process.env,
      DB_DRIVER: process.env.DB_DRIVER ?? 'memory',
      LLM_PROVIDER: 'mock',
      ACTIVE_PRESET: 'secretaria-curso',
      FORCE_OPERATIONAL_MODE: 'AUTO',
      CB_FAILURE_THRESHOLD: '2',
      CB_RESET_TIMEOUT_MS: '60000',
      LLM_MAX_RETRIES: '1',
      LLM_RETRY_BASE_MS: '15',
      LOG_LEVEL: 'silent',
    },
    // Fixed Wednesday 14:00 BRT (within business hours)
    nowFn: () => new Date('2026-12-16T17:00:00.000Z'),
  });

  const healthyMessages = [
    { conv: 'chaos-conv-1', id: 'ch-1', text: 'Qual o valor do curso de Engenharia de Dados?' },
    { conv: 'chaos-conv-2', id: 'ch-2', text: 'Como faço minha matrícula?' },
    { conv: 'chaos-conv-3', id: 'ch-3', text: 'O curso tem certificado?' },
  ];

  const chaosMessages = [
    { conv: 'chaos-conv-1', id: 'ch-4', text: 'Posso parcelar no boleto bancário?' },
    { conv: 'chaos-conv-2', id: 'ch-5', text: 'Quando começa a próxima turma?' },
    { conv: 'chaos-conv-3', id: 'ch-6', text: 'Qual a carga horária exata?' },
    { conv: 'chaos-conv-4', id: 'ch-7', text: 'Olá, quero informações sobre Backend e IA' },
    { conv: 'chaos-conv-5', id: 'ch-8', text: 'Qual o horário de atendimento da secretaria?' },
    { conv: 'chaos-conv-6', id: 'ch-9', text: 'Vocês aceitam PIX?' },
  ];

  console.log('\n================================================================');
  console.log('  AEGIS RELAY — CHAOS ENGINEERING PROOF (LLM OUTAGE MID-CHAT)');
  console.log('================================================================\n');

  console.log('[FASE 1] Enviando 3 mensagens com LLM saudável (modo NORMAL)...');
  for (const m of healthyMessages) {
    const res = await runtime.server.inject({
      method: 'POST',
      url: '/api/v1/messages',
      payload: {
        channel: 'webchat',
        channelMessageId: m.id,
        conversationId: m.conv,
        userId: `user-${m.conv}`,
        text: m.text,
      },
    });
    if (res.statusCode !== 202) throw new Error(`Expected 202, got ${res.statusCode}`);
  }
  await runtime.queue.drain();
  console.log(`  -> Modo operacional: ${runtime.engine.getOperationalMode()} | Circuit Breaker: ${runtime.gateway.getCircuitState()}`);

  console.log('\n[FASE 2] DERRUBANDO LLM NO MEIO DAS CONVERSAS (503 Service Unavailable)...');
  runtime.mockProvider!.setFaultMode('error', 100);

  for (const m of chaosMessages) {
    const res = await runtime.server.inject({
      method: 'POST',
      url: '/api/v1/messages',
      payload: {
        channel: 'webchat',
        channelMessageId: m.id,
        conversationId: m.conv,
        userId: `user-${m.conv}`,
        text: m.text,
      },
    });
    if (res.statusCode !== 202) throw new Error(`Expected 202 during outage, got ${res.statusCode}`);
  }
  await runtime.queue.drain();

  const totalSent = healthyMessages.length + chaosMessages.length;
  const inboxAll = await runtime.repo.listInboxMessages();
  const handoffs = await runtime.repo.listHandoffs('OPEN');
  const dlqCount = await runtime.queue.getDlqCount();
  const modeAfter = runtime.engine.getOperationalMode();
  const cbAfter = runtime.gateway.getCircuitState();

  const allConversationsSafe = new Set(handoffs.map((h) => h.conversationId));
  const expectedHandoffConvs = ['chaos-conv-1', 'chaos-conv-2', 'chaos-conv-3', 'chaos-conv-4', 'chaos-conv-5', 'chaos-conv-6'];
  const missingHandoffs = expectedHandoffConvs.filter((c) => !allConversationsSafe.has(c));

  console.log('\n--------------------- RELATÓRIO DO CHAOS -----------------------');
  console.log(`Mensagens enviadas          : ${totalSent}`);
  console.log(`Mensagens gravadas no Inbox : ${inboxAll.length} (${inboxAll.length === totalSent ? '0% PERDA' : 'PERDA DETECTADA!'})`);
  console.log(`Mensagens na DLQ            : ${dlqCount}`);
  console.log(`Circuit Breaker pós-falha   : ${cbAfter}`);
  console.log(`Modo operacional pós-falha  : ${modeAfter}`);
  console.log(`Handoffs abertos com espera : ${handoffs.length}`);
  console.log(`Conversas afetadas cobertas : ${expectedHandoffConvs.length - missingHandoffs.length}/${expectedHandoffConvs.length}`);
  console.log('----------------------------------------------------------------\n');

  await runtime.close();

  if (
    inboxAll.length !== totalSent ||
    dlqCount !== 0 ||
    cbAfter !== 'OPEN' ||
    modeAfter !== 'DEGRADED' ||
    missingHandoffs.length > 0
  ) {
    console.error('FALHA NO GATE DE CHAOS!');
    process.exit(1);
  }

  console.log('RESULTADO: PASSOU — Nenhuma mensagem foi perdida e todas as conversas afetadas foram protegidas por handoff.\n');
}

runChaos().catch((err) => {
  console.error('Erro inesperado no chaos:', err);
  process.exit(1);
});
