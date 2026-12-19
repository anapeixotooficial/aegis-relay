# Aegis Relay

> **Motor de atendimento com IA resiliente, configurável por presets, com caixa de entrada durável, handoff determinístico e prova de engenharia de caos.**

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Node.js 22 LTS](https://img.shields.io/badge/Node.js-22_LTS-339933.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6.svg)](https://www.typescriptlang.org/)

---

## O que é

O **Aegis Relay** é um projeto de portfólio de engenharia de software que demonstra como construir um sistema de atendimento ao cliente com IA pronto para falhas reais:

- **Webhook burro e rápido (Regra 1 & 2)**: `POST /api/v1/messages` apenas valida com Zod, grava o payload bruto na inbox durável (idempotente por `channel_message_id`), enfileira no `pg-boss` (processamento serial por `conversation_id`) e responde `202 Accepted` sem jamais chamar o LLM na requisição HTTP.
- **Zero perda de mensagens (Regra 3)**: se o LLM sofrer timeout, retornar erro HTTP, gerar JSON inválido após retry ou abrir o circuit breaker, a conversa vai automaticamente para handoff com mensagem de espera.
- **Handoff 100% determinístico (Regras 4, 5 & 7)**: gatilhos configurados em `presets/*/handoff.yaml` e avaliados em código puro (pedido de humano, sentimento negativo, temas sensíveis, baixa confiança, 2 tentativas sem resolução, lead de alto valor e defesa contra prompt injection).
- **Privacidade por design (Regra 6)**: mascaramento automático de CPF, cartão, e-mail e telefone antes do LLM e dos logs estruturados (`pino`).
- **RAG ancorado (Regra 8)**: nunca inventa preço, prazo ou política sem fonte na base de conhecimento do preset.
- **100% demonstrável offline (Regra 10)**: funciona de ponta a ponta em modo `LLM_PROVIDER=mock`, sem nenhuma chave de API.

---

## Arquitetura

```mermaid
flowchart LR
    U["Webchat / CLI / Telegram"] -->|"POST /api/v1/messages"| API["Fastify + Zod"]
    API -->|"Grava payload bruto (Idempotente)"| DB[("PostgreSQL + pgvector")]
    API -->|"Enfileira serial por conversation_id"| Q["pg-boss + DLQ"]
    Q --> W["Aegis Engine Worker"]
    W --> PII["PII Masker"]
    W --> MODE{"Modo: NORMAL / DEGRADED / AFTER_HOURS"}
    MODE -->|"NORMAL"| CLF["Classificador JSON (Zod + Retry)"]
    CLF --> HR["HandoffRouter (handoff.yaml)"]
    HR -->|"Escalar"| HO["Handoff + Atendente Simulado"]
    HR -->|"Responder"| RAG["RAG Grounded (pgvector)"]
    RAG --> LLM["LLM Gateway (Timeout + Retry + CB + Fallback)"]
    LLM -->|"Falha"| HO
    LLM -->|"Sucesso"| OUT["ChannelAdapter"]
    MODE -->|"DEGRADED / AFTER_HOURS"| HO
```

Veja detalhes completos em [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) e o guia passo a passo para iniciantes em [`docs/manual/Manual-de-Uso.pdf`](docs/manual/Manual-de-Uso.pdf).

---

## Quick Start (3 comandos, sem chave de API)

### Com Docker Compose (PostgreSQL + pgvector + pg-boss)
```bash
git clone https://github.com/anapeixotooficial/aegis-relay.git
cd aegis-relay
cp .env.example .env && docker compose up --build
```
Acesse o webchat em **http://localhost:3000**, saúde em **/health** e métricas em **/metrics**.

### Sem Docker (Node.js 22+ em modo memória)
```bash
npm install
DB_DRIVER=memory LLM_PROVIDER=mock FORCE_OPERATIONAL_MODE=NORMAL npm run dev
```

---

## Demonstração Real de Terminal

### 1. Prova de Caos (`npm run chaos` / `make chaos`)
Derruba o LLM no meio de conversas ativas e prova **0% de perda** + abertura automática do circuit breaker + handoff para todas as conversas afetadas:

```text
================================================================
  AEGIS RELAY — CHAOS ENGINEERING PROOF (LLM OUTAGE MID-CHAT)
================================================================

[FASE 1] Enviando 3 mensagens com LLM saudável (modo NORMAL)...
  -> Modo operacional: NORMAL | Circuit Breaker: CLOSED

[FASE 2] DERRUBANDO LLM NO MEIO DAS CONVERSAS (503 Service Unavailable)...

--------------------- RELATÓRIO DO CHAOS -----------------------
Mensagens enviadas          : 9
Mensagens gravadas no Inbox : 9 (0% PERDA)
Mensagens na DLQ            : 0
Circuit Breaker pós-falha   : OPEN
Modo operacional pós-falha  : DEGRADED
Handoffs abertos com espera : 6
Conversas afetadas cobertas : 6/6
----------------------------------------------------------------

RESULTADO: PASSOU — Nenhuma mensagem foi perdida e todas as conversas afetadas foram protegidas por handoff.
```

### 2. Avaliação com 45 Conversas Rotuladas (`npm run eval` / `make eval`)
```text
================================================================
  AEGIS RELAY — EVAL REPORT (preset: secretaria-curso)
================================================================
Total de conversas rotuladas : 45
Acurácia de Classificação    : 44/45 (97.78%)
Acurácia de Decisão Handoff  : 45/45 (100%)
Handoff Precision / Recall   : 100% / 100% (F1: 100%)
Matriz de Confusão Handoff   : TP=23 FP=0 FN=0 TN=22
Relatório salvo em           : evals/latest-report.json
================================================================
```

### 3. Teste de Carga (`npm run load` / `make load` e `scripts/load/k6-load.js`)
```text
--------------------- RELATÓRIO DE CARGA -----------------------
Requisições enviadas        : 200 (20 VUs x 10 msgs)
Taxa de erro HTTP           : 0/200 (0.00%)
Throughput de ingestão      : 520.8 req/s
Latência HTTP (webhook)     : p50=25.56ms | p95=92.06ms | p99=94.36ms
Latência Worker (async)     : p50=1ms | p95=1ms
Mensagens gravadas no Inbox : 200/200 (0% perda)
Mensagens na DLQ            : 0
Handoffs abertos            : 40
----------------------------------------------------------------
```

---

## Comandos Principais (`Makefile` / `npm`)

| Alvo | Comando | Descrição |
| :--- | :--- | :--- |
| `make up` | `docker compose up --build -d` | Sobe PostgreSQL (pgvector) + Aegis Relay |
| `make down` | `docker compose down -v` | Derruba os containers e volumes locais |
| `make lint` | `npm run lint && npm run typecheck` | ESLint + TypeScript strict check |
| `make test` | `npm run test` | Suíte Vitest (unitários + integração) |
| `make eval` | `npm run eval` | Roda avaliação nas 45 conversas rotuladas |
| `make chaos` | `npm run chaos` | Executa prova de queda do LLM sem perda |
| `make load` | `npm run load` | Executa teste de carga (k6 ou harness Node) |
| `make manual` | `npm run manual` | Gera `docs/manual/Manual-de-Uso.pdf` |
| — | `npm run chat` | Abre o canal CLI simulado |
| — | `npm run agent` | Abre o console do atendente humano simulado |

---

## Documentação

- [`docs/manual/Manual-de-Uso.pdf`](docs/manual/Manual-de-Uso.pdf) — Manual completo em PDF para iniciantes
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — Arquitetura e fluxos detalhados
- [`docs/HANDOFF_RULES.md`](docs/HANDOFF_RULES.md) — Gatilhos determinísticos e prioridades
- [`docs/LGPD.md`](docs/LGPD.md) — Privacidade por design (sem aconselhamento jurídico)
- [`docs/RUNBOOK.md`](docs/RUNBOOK.md) — Operação, alertas e resposta a incidentes
- [`docs/DECISIONS.md`](docs/DECISIONS.md) — ADRs explicando o porquê de cada escolha
- [`docs/PROGRESS.md`](docs/PROGRESS.md) — Histórico de execução fase a fase

---

## O que Ficou de Fora de Propósito

Para manter o foco em arquitetura resiliente e demonstrabilidade local, os seguintes itens foram mantidos fora do escopo do MVP:
- Multi-tenant (o sistema é single-tenant por design)
- Integração com WhatsApp oficial (e zero uso de APIs não oficiais)
- Chatwoot, painel web próprio para atendentes, Temporal, integração real com CRM e deploy em nuvem

## Limitações Conhecidas

- O `MockLLMProvider` utiliza heurísticas determinísticas em português para funcionar offline sem custo; em produção com `LLM_PROVIDER=real`, a qualidade semântica de perguntas abertas depende do modelo configurado.
- Os embeddings locais de 64 dimensões usados no RAG offline priorizam determinismo e zero custo; para bases de conhecimento extensas em produção, recomenda-se trocar o gerador de embeddings por um modelo neural dedicado mantendo o mesmo schema `pgvector`.
- Métricas em `/metrics` são mantidas em memória do processo atual (reiniciar o container zera os contadores em memória, enquanto mensagens e handoffs permanecem persistidos no PostgreSQL).

---

## Licença

Distribuído sob a licença **Apache 2.0**. Veja [`LICENSE`](LICENSE) para detalhes.
