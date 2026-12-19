import fs from 'node:fs';
import path from 'node:path';
import { createLogger } from '../src/observability/logger.js';
import { MetricsRegistry } from '../src/observability/metrics.js';
import { CircuitBreaker } from '../src/llm/circuit-breaker.js';
import { MockLLMProvider } from '../src/llm/mock-provider.js';
import { LLMGateway } from '../src/llm/gateway.js';
import { MessageClassifier } from '../src/classifier/classifier.js';
import { HandoffRouter } from '../src/handoff/router.js';
import { loadPreset } from '../src/presets/loader.js';

interface EvalCase {
  id: string;
  text: string;
  expectedIntent: string;
  expectedHandoff: boolean;
}

async function runEval() {
  const presetName = process.env.ACTIVE_PRESET ?? 'secretaria-curso';
  const preset = loadPreset(presetName);
  const datasetPath = path.resolve(process.cwd(), 'presets', presetName, 'evals', 'dataset.jsonl');

  const lines = fs
    .readFileSync(datasetPath, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const cases: EvalCase[] = lines.map((l) => JSON.parse(l) as EvalCase);

  const logger = createLogger('silent');
  const metrics = new MetricsRegistry(logger, { queueDepthThreshold: 100, llmErrorRateThreshold: 0.5 });
  const gateway = new LLMGateway({
    primary: new MockLLMProvider(),
    timeoutMs: 3000,
    maxRetries: 1,
    retryBaseMs: 10,
    circuitBreaker: new CircuitBreaker(10, 5000),
    metrics,
    logger,
  });

  const classifier = new MessageClassifier(gateway, logger);
  const router = new HandoffRouter();

  let intentCorrect = 0;
  let handoffCorrect = 0;
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  const mismatches: Array<{
    id: string;
    expectedIntent: string;
    gotIntent: string;
    expectedHandoff: boolean;
    gotHandoff: boolean;
  }> = [];

  for (const c of cases) {
    const out = await classifier.classify(`eval-${c.id}`, c.text, preset);
    const gotIntent = out.ok ? out.result.intent : 'ERROR';
    const decision = out.ok
      ? router.evaluate({
          userText: c.text,
          classification: out.result,
          unresolvedAttempts: 0,
          config: preset.handoff,
        })
      : { shouldHandoff: true };

    const gotHandoff = decision.shouldHandoff;
    if (gotIntent === c.expectedIntent) intentCorrect += 1;
    if (gotHandoff === c.expectedHandoff) handoffCorrect += 1;

    if (c.expectedHandoff && gotHandoff) tp += 1;
    else if (!c.expectedHandoff && gotHandoff) fp += 1;
    else if (c.expectedHandoff && !gotHandoff) fn += 1;
    else tn += 1;

    if (gotIntent !== c.expectedIntent || gotHandoff !== c.expectedHandoff) {
      mismatches.push({
        id: c.id,
        expectedIntent: c.expectedIntent,
        gotIntent,
        expectedHandoff: c.expectedHandoff,
        gotHandoff,
      });
    }
  }

  const intentAcc = Number(((intentCorrect / cases.length) * 100).toFixed(2));
  const handoffAcc = Number(((handoffCorrect / cases.length) * 100).toFixed(2));
  const precision = tp + fp === 0 ? 1 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 1 : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);

  const report = {
    preset: presetName,
    totalCases: cases.length,
    intentAccuracyPct: intentAcc,
    handoffAccuracyPct: handoffAcc,
    handoffPrecisionPct: Number((precision * 100).toFixed(2)),
    handoffRecallPct: Number((recall * 100).toFixed(2)),
    handoffF1Pct: Number((f1 * 100).toFixed(2)),
    confusionMatrix: { tp, fp, fn, tn },
    mismatches,
    generatedAt: new Date().toISOString(),
  };

  fs.writeFileSync(
    path.resolve(process.cwd(), 'evals', 'latest-report.json'),
    JSON.stringify(report, null, 2),
    'utf8',
  );

  console.log('\n================================================================');
  console.log(`  AEGIS RELAY — EVAL REPORT (preset: ${presetName})`);
  console.log('================================================================');
  console.log(`Total de conversas rotuladas : ${cases.length}`);
  console.log(`Acurácia de Classificação    : ${intentCorrect}/${cases.length} (${intentAcc}%)`);
  console.log(`Acurácia de Decisão Handoff  : ${handoffCorrect}/${cases.length} (${handoffAcc}%)`);
  console.log(`Handoff Precision / Recall   : ${report.handoffPrecisionPct}% / ${report.handoffRecallPct}% (F1: ${report.handoffF1Pct}%)`);
  console.log(`Matriz de Confusão Handoff   : TP=${tp} FP=${fp} FN=${fn} TN=${tn}`);
  console.log(`Relatório salvo em           : evals/latest-report.json`);
  console.log('================================================================\n');

  if (mismatches.length > 0) {
    console.log('Divergências encontradas:');
    for (const m of mismatches) {
      console.log(`  - ${m.id}: intent ${m.gotIntent} (esperado ${m.expectedIntent}) | handoff ${m.gotHandoff} (esperado ${m.expectedHandoff})`);
    }
  }

  if (handoffAcc < 90 || intentAcc < 85) {
    console.error('Eval abaixo do gate mínimo (intent >= 85%, handoff >= 90%).');
    process.exit(1);
  }
}

runEval().catch((err) => {
  console.error('Erro ao executar eval:', err);
  process.exit(1);
});
