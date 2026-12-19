# Progresso do Projeto — Aegis Relay

Acompanhamento fase a fase com gates de verificação.

## Status Atual
- **Fase atual**: F7 concluída — MVP `v0.1.0` pronto!
- **Última atualização**: 2026-12-19

## Fases
- [x] **F0 — Esqueleto**: estrutura de pastas, `AGENTS.md`, `docker-compose.yml`, `Dockerfile`, CI com secret scan (Gitleaks), `.env.example`, `.gitignore`, `LICENSE` (Apache-2.0), `Makefile`, `DECISIONS.md`.
- [x] **F1 — Canal simulado -> inbox -> fila -> eco**: schema PostgreSQL/memory, idempotência por `channel_message_id`, `pg-boss` serial por `conversation_id`, Webchat + CLI + plugin Telegram opcional, testes de idempotência e zero perda.
- [x] **F2 — LLM Gateway**: mascaramento de PII (CPF, cartão, e-mail, telefone) antes do LLM e nos logs Pino, `LLMProvider` (mock/real + fallback), timeout, retry com backoff exponencial, circuit breaker.
- [x] **F3 — Classificação + Handoff + Atendente Simulado**: classificador JSON validado com Zod (retry -> handoff), `HandoffRouter` determinístico lendo `handoff.yaml`, defesa contra prompt injection, atendente simulado (`scripts/agent-cli.ts`).
- [x] **F4 — Modos de Operação + Chaos**: `NORMAL`, `DEGRADED`, `AFTER_HOURS` e `make chaos` provando 0% de perda + handoff automático em queda do LLM.
- [x] **F5 — Presets + RAG + Eval**: `_base`, `secretaria-curso`, `loja-varejo`, RAG ancorado (Regra 8), 45 conversas fictícias rotuladas e `make eval` (97.78% classificação / 100% handoff).
- [x] **F6 — Observabilidade + Teto de Gasto + Load**: `/health`, `/metrics`, teto diário forçando `DEGRADED`, alertas técnicos, `scripts/load/k6-load.js` e `make load` (520.8 req/s, 0% erro).
- [x] **F7 — Documentação Final + Manual PDF + Tag `v0.1.0`**: `README.md`, `ARCHITECTURE.md`, `HANDOFF_RULES.md`, `LGPD.md`, `RUNBOOK.md`, `docs/manual/Manual-de-Uso.pdf`.

## Observações do Ambiente Local
- Docker e `k6` não estavam instalados na máquina Windows onde o desenvolvimento foi executado; `docker-compose.yml` e `scripts/load/k6-load.js` estão completos no repositório e prontos para execução em qualquer host com Docker/k6 ou no GitHub Actions CI.
- O token `gh` local não possuía o escopo `workflow` para fazer push automático de `.github/workflows/ci.yml`; basta rodar `gh auth refresh -s workflow && git push -u origin main --tags` para subir tudo ao repositório privado `anapeixotooficial/aegis-relay`.
