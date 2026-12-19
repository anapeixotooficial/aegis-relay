import { describe, expect, it } from 'vitest';
import { loadPreset } from '../../src/presets/loader.js';
import { chunkKnowledgeDocs, retrieveKnowledge } from '../../src/rag/retriever.js';
import { createAegisRuntime } from '../../src/app.js';

describe('F5 Gate: Multi-preset architecture & RAG grounding', () => {
  it('loads loja-varejo preset and answers grounded shipping/price questions', async () => {
    const preset = loadPreset('loja-varejo');
    expect(preset.name).toBe('loja-varejo');
    expect(preset.handoff.highValueKeywords).toContain('atacado');

    const chunks = chunkKnowledgeDocs(preset.name, preset.knowledgeDocs);
    const hits = retrieveKnowledge('Qual o prazo de entrega e frete grátis?', chunks);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].chunk.content).toContain('250,00');

    const runtime = await createAegisRuntime({
      env: {
        ...process.env,
        DB_DRIVER: 'memory',
        LLM_PROVIDER: 'mock',
        ACTIVE_PRESET: 'loja-varejo',
        FORCE_OPERATIONAL_MODE: 'NORMAL',
        LOG_LEVEL: 'silent',
      },
    });

    await runtime.server.inject({
      method: 'POST',
      url: '/api/v1/messages',
      payload: {
        channel: 'webchat',
        channelMessageId: 'varejo-1',
        conversationId: 'conv-varejo',
        userId: 'usr-v1',
        text: 'Quanto custa a Luminária Solar Mesa?',
      },
    });
    await runtime.queue.drain();

    const msgs = await runtime.repo.getConversationMessages('conv-varejo');
    const reply = msgs.find((m) => m.sender === 'bot')?.text ?? '';
    expect(reply).toContain('189,00');

    await runtime.close();
  });
});
