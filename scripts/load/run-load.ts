import { spawnSync } from 'node:child_process';
import { createAegisRuntime } from '../../src/app.js';

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

async function runLoad() {
  // Prefer native k6 if installed and target URL is provided
  const k6Check = spawnSync('k6', ['version'], { stdio: 'ignore' });
  if (k6Check.status === 0 && process.env.AEGIS_URL) {
    console.log(`k6 detectado! Executando scripts/load/k6-load.js contra ${process.env.AEGIS_URL}...`);
    const res = spawnSync('k6', ['run', 'scripts/load/k6-load.js'], { stdio: 'inherit' });
    process.exit(res.status ?? 1);
  }

  console.log('\n================================================================');
  console.log('  AEGIS RELAY — LOAD TEST (200 reqs / 20 VUs concorrentes)');
  console.log('================================================================');
  console.log('Nota: k6 não encontrado no PATH; executando harness HTTP equivalente em Node.js.');
  console.log('Script k6 oficial disponível em: scripts/load/k6-load.js\n');

  const runtime = await createAegisRuntime({
    env: {
      ...process.env,
      DB_DRIVER: 'memory',
      LLM_PROVIDER: 'mock',
      ACTIVE_PRESET: 'secretaria-curso',
      FORCE_OPERATIONAL_MODE: 'NORMAL',
      LOG_LEVEL: 'silent',
    },
  });

  const address = await runtime.server.listen({ port: 0, host: '127.0.0.1' });
  const totalVus = 20;
  const reqsPerVu = 10;
  const totalReqs = totalVus * reqsPerVu;
  const latencies: number[] = [];
  let errors = 0;

  const startedAt = Date.now();

  await Promise.all(
    Array.from({ length: totalVus }, async (_, vuIdx) => {
      for (let i = 0; i < reqsPerVu; i += 1) {
        const t0 = performance.now();
        try {
          const res = await fetch(`${address}/api/v1/messages`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              channel: 'webchat',
              channelMessageId: `load-vu${vuIdx}-iter${i}`,
              conversationId: `load-conv-${vuIdx}`,
              userId: `load-user-${vuIdx}`,
              text: i % 5 === 0
                ? 'Quero falar com um atendente humano'
                : 'Qual o valor do curso de Engenharia de Dados?',
            }),
          });
          if (res.status !== 202) errors += 1;
        } catch {
          errors += 1;
        } finally {
          latencies.push(performance.now() - t0);
        }
      }
    }),
  );

  const ingestDurationSec = (Date.now() - startedAt) / 1000;
  await runtime.queue.drain();

  const metricsRes = await fetch(`${address}/metrics`);
  const metrics = (await metricsRes.json()) as {
    queue: { dlqCount: number };
    handoffsTotal: number;
    latencyMs: { p50: number; p95: number };
  };
  const inboxCount = (await runtime.repo.listInboxMessages()).length;

  const p50 = percentile(latencies, 50);
  const p95 = percentile(latencies, 95);
  const p99 = percentile(latencies, 99);
  const rps = Number((totalReqs / Math.max(0.001, ingestDurationSec)).toFixed(1));

  console.log('--------------------- RELATÓRIO DE CARGA -----------------------');
  console.log(`Requisições enviadas        : ${totalReqs} (${totalVus} VUs x ${reqsPerVu} msgs)`);
  console.log(`Taxa de erro HTTP           : ${errors}/${totalReqs} (${((errors / totalReqs) * 100).toFixed(2)}%)`);
  console.log(`Throughput de ingestão      : ${rps} req/s`);
  console.log(`Latência HTTP (webhook)     : p50=${p50}ms | p95=${p95}ms | p99=${p99}ms`);
  console.log(`Latência Worker (async)     : p50=${metrics.latencyMs.p50}ms | p95=${metrics.latencyMs.p95}ms`);
  console.log(`Mensagens gravadas no Inbox : ${inboxCount}/${totalReqs} (0% perda)`);
  console.log(`Mensagens na DLQ            : ${metrics.queue.dlqCount}`);
  console.log(`Handoffs abertos            : ${metrics.handoffsTotal}`);
  console.log('----------------------------------------------------------------\n');

  await runtime.close();

  if (errors > 0 || inboxCount !== totalReqs || metrics.queue.dlqCount !== 0) {
    console.error('FALHA NO GATE DE CARGA!');
    process.exit(1);
  }
}

runLoad().catch((err) => {
  console.error('Erro no teste de carga:', err);
  process.exit(1);
});
