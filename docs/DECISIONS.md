# Registro de Decisões Arquiteturais (ADR) — Aegis Relay

Este documento explica, em português simples, as decisões técnicas e de produto tomadas durante a construção do **Aegis Relay**.

---

## ADR-001: Nome do projeto (`aegis-relay`) e Licença (`Apache-2.0`)
- **Contexto**: O projeto precisava de um nome original e memorável para portfólio e de uma licença open-source robusta.
- **Decisão**: Nome **`aegis-relay`** (Égide = escudo de proteção/resiliência; Relay = retransmissão confiável de mensagens entre canais, IA e humanos) sob **Apache License 2.0**.
- **Por quê**: A licença Apache-2.0 é amplamente respeitada em projetos profissionais de engenharia porque, além de permitir uso comercial e estudo, inclui concessão explícita de patentes e proteção clara contra uso indevido de marca.

## ADR-002: Driver de banco e fila dual (`postgres` + `memory`)
- **Contexto**: A stack oficial usa PostgreSQL + `pgvector` + `pg-boss` (via Docker Compose e no CI do GitHub Actions). Porém, ambientes de desenvolvimento Windows sem Docker instalado precisam conseguir rodar testes unitários, `eval` e `chaos` rapidamente.
- **Decisão**: Criar interfaces limpas (`InboxRepository` e `QueueAdapter`) com duas implementações:
  1. `postgres` (padrão em `docker-compose.yml` e CI): usa `pg`, extensão `pgvector` e `pg-boss` com processamento serial por `conversation_id`.
  2. `memory`: implementa exatamente o mesmo contrato (idempotência por `channel_message_id`, fila serial por `conversation_id`, DLQ e histórico) em memória.
- **Por quê**: Mantém 100% da stack real no Docker/CI sem sacrificar velocidade nos testes unitários ou bloquear execução local sem Docker.

## ADR-003: Processamento serial por `conversation_id`
- **Contexto**: Se um cliente envia 3 mensagens seguidas em 2 segundos, processá-las em paralelo pode gerar respostas fora de ordem ou condições de corrida no contador de tentativas.
- **Decisão**: Enfileirar jobs usando `singletonKey` / fila particionada por `conversation_id` (com lock por conversa no worker), garantindo que mensagens de conversas *diferentes* rodem em paralelo, mas mensagens da *mesma* conversa sejam processadas uma por vez, na ordem de chegada.
- **Por quê**: Preserva consistência do histórico e das regras determinísticas de handoff (como "2 tentativas sem resolver").

## ADR-004: Handoff 100% determinístico fora do LLM
- **Contexto**: Prompts de LLM podem sofrer variações probabilísticas ou ataques de *prompt injection*.
- **Decisão**: O LLM apenas classifica e gera rascunho de resposta; a decisão final de escalar para humano é tomada por código puro em `src/handoff/router.ts`, lendo regras estruturadas de `presets/*/handoff.yaml`.
- **Por quê**: Garante previsibilidade auditável para regras críticas (pedido de humano, baixa confiança, temas sensíveis, sentimento negativo, lead de alto valor e proteção contra injection).

## ADR-005: Mascaramento de PII antes do LLM e dos logs
- **Contexto**: A LGPD exige minimização de dados pessoais e proteção contra vazamento em provedores terceiros e logs técnicos.
- **Decisão**: Aplicar `maskPii()` (`src/security/pii.ts`) para mascarar CPF, cartão de crédito, e-mail e telefone antes de enviar qualquer texto ao `LLMProvider` e nos hooks/serializers do `pino`.
- **Por quê**: Mesmo que um provedor externo de LLM seja ativado (`LLM_PROVIDER=real`), dados sensíveis não saem em texto claro.

## ADR-006: RAG leve com busca vetorial (`pgvector`) e fallback lexical
- **Contexto**: A regra 8 proíbe responder preço, prazo ou política sem fonte na base de conhecimento do preset.
- **Decisão**: Indexar os documentos Markdown de `presets/<nome>/knowledge/` em chunks com embeddings determinísticos locais (compatíveis com `pgvector` em Postgres) e pontuação híbrida (cosseno + overlap lexical BM25 simplificado). Quando o score fica abaixo do limiar de grounding e a pergunta envolve preço/prazo/política, o sistema recusa inventar e admite desconhecimento ou escala.
- **Por quê**: Funciona 100% offline/mock sem depender de API de embeddings paga, mantendo grounding rigoroso.

## ADR-007: Geração de Manual em PDF via Markdown -> HTML -> Edge Headless / PDF
- **Contexto**: O manual precisa ser entregue em PDF legível (`docs/manual/Manual-de-Uso.pdf`) a partir da fonte `docs/manual/manual.md` via `make manual`.
- **Decisão**: Script `scripts/build-manual.ts` converte `docs/manual/manual.md` para HTML estilizado com `marked` e gera o PDF usando navegador headless disponível (Microsoft Edge/Chromium `--print-to-pdf`, com detecção automática de `pandoc`/`weasyprint` se presentes).
- **Por quê**: Garante tipografia profissional, tabelas formatadas, blocos de código limpos e funcionamento nativo no Windows e Linux sem dependências pesadas.
