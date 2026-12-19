import crypto from 'node:crypto';
import type { KnowledgeChunk } from '../db/types.js';

const EMBEDDING_DIM = 64;

const STOPWORDS = new Set([
  'de', 'da', 'do', 'das', 'dos', 'a', 'o', 'as', 'os', 'e', 'em', 'no', 'na', 'nos', 'nas',
  'um', 'uma', 'para', 'por', 'com', 'sem', 'que', 'qual', 'quais', 'como', 'onde', 'quando',
  'eu', 'voce', 'voces', 'meu', 'minha', 'seu', 'sua', 'isso', 'este', 'esta', 'se', 'ao', 'ou',
  'tem', 'sao', 'ser', 'esta', 'estao', 'sobre', 'mais', 'muito', 'favor', 'ola', 'oi',
]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !STOPWORDS.has(tok));
}

/**
 * Deterministic 64-dimensional hashed embedding vector (unit-normalized)
 * so pgvector works 100% offline/mock without paid embedding APIs.
 */
export function computeDeterministicEmbedding(text: string): number[] {
  const vec = new Array<number>(EMBEDDING_DIM).fill(0);
  const tokens = tokenize(text);
  for (const tok of tokens) {
    const hash = crypto.createHash('sha256').update(tok).digest();
    const idx = hash[0] % EMBEDDING_DIM;
    const sign = (hash[1] & 1) === 0 ? 1 : -1;
    vec[idx] += sign;
  }
  const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0));
  if (norm === 0) return vec;
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
  }
  return dot;
}

export function chunkKnowledgeDocs(
  preset: string,
  docs: Array<{ sourceFile: string; content: string }>,
): KnowledgeChunk[] {
  const chunks: KnowledgeChunk[] = [];
  for (const doc of docs) {
    const sections = doc.content.split(/^##\s+/m);
    for (let i = 0; i < sections.length; i += 1) {
      const raw = sections[i].trim();
      if (!raw) continue;
      const lines = raw.split('\n');
      const heading = i === 0 ? lines[0].replace(/^#\s*/, '').trim() : lines[0].trim();
      const body = i === 0 ? lines.slice(1).join('\n').trim() : lines.slice(1).join('\n').trim();
      if (!body) continue;

      chunks.push({
        id: `${preset}:${doc.sourceFile}:${i}`,
        preset,
        sourceFile: doc.sourceFile,
        heading,
        content: body,
        embedding: computeDeterministicEmbedding(`${heading} ${body}`),
      });
    }
  }
  return chunks;
}

export interface RetrievedChunk {
  chunk: KnowledgeChunk;
  score: number;
}

export function retrieveKnowledge(
  query: string,
  chunks: KnowledgeChunk[],
  topK = 2,
  minScore = 0.22,
): RetrievedChunk[] {
  const queryTokens = new Set(tokenize(query));
  if (queryTokens.size === 0 || chunks.length === 0) return [];

  const queryVec = computeDeterministicEmbedding(query);

  const scored = chunks.map((chunk) => {
    const chunkTokens = new Set(tokenize(`${chunk.heading} ${chunk.content}`));
    let overlap = 0;
    for (const qt of queryTokens) {
      if (chunkTokens.has(qt)) overlap += 1;
    }
    const lexicalScore = overlap / Math.max(1, queryTokens.size);
    const vectorScore = Math.max(0, cosineSimilarity(queryVec, chunk.embedding));
    const score = Number((lexicalScore * 0.65 + vectorScore * 0.35).toFixed(4));
    return { chunk, score };
  });

  return scored
    .filter((item) => item.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

/**
 * Rule 8 guard: detects questions about prices, deadlines, or policies
 * that MUST have a verified knowledge-base source.
 */
export function requiresKnowledgeSource(query: string): boolean {
  const t = query
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return /\b(preco|valor|quanto custa|mensalidade|desconto|parcelamento|prazo|entrega|frete|politica|reembolso|cancelamento|troca|devolucao|garantia|horario|bolsa|taxa|multa)\b/.test(
    t,
  );
}
