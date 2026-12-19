import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import { z } from 'zod';

const intentDefSchema = z.object({
  id: z.string(),
  description: z.string(),
  examples: z.array(z.string()).default([]),
  sensitive: z.boolean().default(false),
});

const intentsFileSchema = z.object({
  intents: z.array(intentDefSchema),
});

const handoffFileSchema = z.object({
  minConfidence: z.number().min(0).max(1).default(0.65),
  maxUnresolvedAttempts: z.number().int().min(1).default(2),
  escalateOnSentiments: z.array(z.enum(['positive', 'neutral', 'negative', 'angry'])).default(['negative', 'angry']),
  escalateOnLeadStages: z.array(z.string()).default(['high_value']),
  explicitHumanKeywords: z.array(z.string()).default([]),
  sensitiveKeywords: z.array(z.string()).default([]),
  sensitiveIntents: z.array(z.string()).default([]),
  highValueKeywords: z.array(z.string()).default([]),
  waitingMessage: z.string(),
  degradedMessage: z.string(),
  afterHoursMessage: z.string(),
});

const hoursFileSchema = z.object({
  timezone: z.string().default('America/Sao_Paulo'),
  businessDays: z.array(z.number().int().min(0).max(6)).default([1, 2, 3, 4, 5]),
  startHour: z.number().int().min(0).max(23).default(8),
  endHour: z.number().int().min(1).max(24).default(18),
  slaDescription: z.string().default('em até 1 dia útil no próximo horário comercial'),
});

export type IntentsConfig = z.infer<typeof intentsFileSchema>;
export type HandoffConfig = z.infer<typeof handoffFileSchema>;
export type HoursConfig = z.infer<typeof hoursFileSchema>;

export interface LoadedPreset {
  name: string;
  intents: IntentsConfig;
  handoff: HandoffConfig;
  hours: HoursConfig;
  systemPrompt: string;
  knowledgeDocs: Array<{ sourceFile: string; content: string }>;
}

function readYamlIfExists(filePath: string): Record<string, unknown> {
  if (!fs.existsSync(filePath)) return {};
  const raw = fs.readFileSync(filePath, 'utf8');
  return (yaml.load(raw) as Record<string, unknown>) ?? {};
}

function mergeArraysUnique(base: string[] = [], override: string[] = []): string[] {
  return Array.from(new Set([...base, ...override]));
}

export function loadPreset(presetName: string, presetsRoot = path.resolve(process.cwd(), 'presets')): LoadedPreset {
  const baseDir = path.join(presetsRoot, '_base');
  const presetDir = path.join(presetsRoot, presetName);

  if (!fs.existsSync(presetDir)) {
    throw new Error(`Preset "${presetName}" not found at ${presetDir}`);
  }

  const baseIntents = readYamlIfExists(path.join(baseDir, 'intents.yaml'));
  const presetIntents = readYamlIfExists(path.join(presetDir, 'intents.yaml'));
  const mergedIntents = intentsFileSchema.parse({
    intents: [
      ...((baseIntents.intents as unknown[]) ?? []),
      ...((presetIntents.intents as unknown[]) ?? []),
    ],
  });

  const baseHandoff = readYamlIfExists(path.join(baseDir, 'handoff.yaml'));
  const presetHandoff = readYamlIfExists(path.join(presetDir, 'handoff.yaml'));
  const mergedHandoff = handoffFileSchema.parse({
    ...baseHandoff,
    ...presetHandoff,
    explicitHumanKeywords: mergeArraysUnique(
      baseHandoff.explicitHumanKeywords as string[] | undefined,
      presetHandoff.explicitHumanKeywords as string[] | undefined,
    ),
    sensitiveKeywords: mergeArraysUnique(
      baseHandoff.sensitiveKeywords as string[] | undefined,
      presetHandoff.sensitiveKeywords as string[] | undefined,
    ),
    sensitiveIntents: mergeArraysUnique(
      baseHandoff.sensitiveIntents as string[] | undefined,
      presetHandoff.sensitiveIntents as string[] | undefined,
    ),
    highValueKeywords: mergeArraysUnique(
      baseHandoff.highValueKeywords as string[] | undefined,
      presetHandoff.highValueKeywords as string[] | undefined,
    ),
  });

  const baseHours = readYamlIfExists(path.join(baseDir, 'hours.yaml'));
  const presetHours = readYamlIfExists(path.join(presetDir, 'hours.yaml'));
  const mergedHours = hoursFileSchema.parse({ ...baseHours, ...presetHours });

  const basePromptPath = path.join(baseDir, 'prompts', 'system.md');
  const presetPromptPath = path.join(presetDir, 'prompts', 'system.md');
  const basePrompt = fs.existsSync(basePromptPath) ? fs.readFileSync(basePromptPath, 'utf8') : '';
  const presetPrompt = fs.existsSync(presetPromptPath) ? fs.readFileSync(presetPromptPath, 'utf8') : '';
  const systemPrompt = [basePrompt, presetPrompt].filter(Boolean).join('\n\n');

  const knowledgeDir = path.join(presetDir, 'knowledge');
  const knowledgeDocs: Array<{ sourceFile: string; content: string }> = [];
  if (fs.existsSync(knowledgeDir)) {
    const files = fs.readdirSync(knowledgeDir).filter((f) => f.endsWith('.md')).sort();
    for (const file of files) {
      knowledgeDocs.push({
        sourceFile: file,
        content: fs.readFileSync(path.join(knowledgeDir, file), 'utf8'),
      });
    }
  }

  return {
    name: presetName,
    intents: mergedIntents,
    handoff: mergedHandoff,
    hours: mergedHours,
    systemPrompt,
    knowledgeDocs,
  };
}
