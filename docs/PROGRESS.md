# Progresso do Projeto — Aegis Relay

Acompanhamento fase a fase com gates de verificação.

## Status Atual
- **Fase atual**: F0 (Esqueleto) — em andamento
- **Última atualização**: 2026-12-19

## Fases
- [ ] **F0 — Esqueleto**: estrutura de pastas, `AGENTS.md`, `docker-compose.yml`, `Dockerfile`, CI com secret scan, `.env.example`, `.gitignore`, `LICENSE` (Apache-2.0), `Makefile`, `DECISIONS.md`.
- [ ] **F1 — Canal simulado -> inbox -> fila -> eco**: schema Postgres/memory, idempotência, `pg-boss` serial por `conversation_id`, Webchat + CLI, testes de idempotência e zero perda.
- [ ] **F2 — LLM Gateway**: mascaramento de PII, `LLMProvider` (mock/real + fallback), timeout, retry com backoff exponencial, circuit breaker.
- [ ] **F3 — Classificação + Handoff + Atendente Simulado**: classificador JSON validado com Zod (retry -> handoff), `HandoffRouter` determinístico, defesa contra prompt injection, atendente simulado e notificador Telegram opcional.
- [ ] **F4 — Modos de Operação + Chaos**: `NORMAL`, `DEGRADED`, `AFTER_HOURS` e `make chaos` com relatório de prova.
- [ ] **F5 — Presets + RAG + Eval**: `_base`, `secretaria-curso`, `loja-varejo`, RAG ancorado (Regra 8), 45 conversas rotuladas e `make eval`.
- [ ] **F6 — Observabilidade + Teto de Gasto + Load**: `/health`, `/metrics`, teto diário forçando `DEGRADED`, alertas técnicos, `make load` (k6 + runner).
- [ ] **F7 — Documentação Final + Manual PDF + Tag `v0.1.0`**: `README.md`, `ARCHITECTURE.md`, `HANDOFF_RULES.md`, `LGPD.md`, `RUNBOOK.md`, `docs/manual/Manual-de-Uso.pdf`.

## Pendências Conhecidas do Ambiente Local
- Docker e `k6` não estão instalados localmente nesta máquina Windows; `docker-compose.yml` e `scripts/load/k6-load.js` são fornecidos completos e validados via GitHub Actions CI (Postgres + pgvector + pg-boss).
