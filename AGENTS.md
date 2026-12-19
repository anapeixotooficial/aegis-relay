# AGENTS.md — Guia para Agentes de IA neste Repositório

Este arquivo define as regras operacionais para qualquer agente de IA ou contribuidor atuando no **Aegis Relay**.

## Regras Invioláveis de Arquitetura
1. **Webhook/Canal burro e rápido**: o endpoint de entrada (`POST /api/v1/messages`) apenas valida com Zod, grava o payload bruto na tabela durável de inbox (idempotente por `channel_message_id`), enfileira no `pg-boss` e responde `202 Accepted`. **Nunca** invoca o LLM no caminho síncrono da requisição.
2. **Durabilidade antes do processamento**: toda mensagem recebida é persistida **antes** de qualquer classificação, chamada de LLM ou roteamento.
3. **Resiliência sem perda**: falhas do LLM (timeout, erro HTTP, circuit breaker aberto, falha de parse após retry) **sempre** encaminham a conversa para handoff humano com mensagem de espera. Nenhuma mensagem é descartada.
4. **Handoff determinístico**: gatilhos de transbordo vivem em código (`src/handoff/router.ts`) e leem regras de `presets/*/handoff.yaml`. Nunca dependa exclusivamente do prompt do LLM.
5. **Pedido explícito de humano**: sempre atendido imediatamente, sem insistência.
6. **Proteção de PII**: CPF, cartão, e-mail e telefone são mascarados (`src/security/pii.ts`) **antes** de saírem para o LLM e **antes** de irem para os logs do Pino.
7. **Defesa contra prompt injection**: nenhuma ação sensível é executada sem validação determinística em código.
8. **Respostas ancoradas (RAG)**: nunca responder preço, prazo ou política sem fonte na base de conhecimento do preset ativo. Sem fonte => admitir limitação ou escalar.
9. **Transparência**: o sistema sempre se identifica como atendente virtual.
10. **Modo mock de primeira classe**: `LLM_PROVIDER=mock` funciona sem nenhuma chave de API.
11. **Dados 100% fictícios**: jamais usar dados pessoais reais, nem em testes ou evals.
12. **Zero segredos versionados**: `.env` fica fora do Git; `.env.example` documenta todas as variáveis; CI roda secret scan.
13. **Zero APIs não oficiais do WhatsApp**.

## Convenções
- **Código e commits**: inglês, seguindo Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).
- **Documentação e mensagens ao usuário final**: português do Brasil (pt-BR).
- **Decisões arquiteturais**: registre o porquê em `docs/DECISIONS.md`.
- **Progresso**: atualize `docs/PROGRESS.md` ao concluir cada fase.
