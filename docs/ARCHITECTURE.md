# Arquitetura — Aegis Relay

O **Aegis Relay** foi desenhado com foco em **resiliência operacional, zero perda de mensagens e previsibilidade determinística**. A principal decisão arquitetural é desacoplar completamente a recepção da mensagem do processamento por IA.

## Diagrama de Fluxo

```mermaid
flowchart LR
    U["Usuário (Webchat / CLI / Telegram)"] -->|"POST /api/v1/messages"| API["Fastify Webhook (Valida Zod)"]
    API -->|"1. Grava payload bruto (Idempotente)"| DB[("PostgreSQL + pgvector (inbox_messages)")]
    API -->|"2. Enfileira job"| Q["pg-boss (Fila Serial por conversation_id)"]
    API -->|"3. Retorna 202 Accepted rápido"| U

    Q --> W["Aegis Engine Worker"]
    W --> PII["Mascaramento PII (CPF/Cartão/Email/Tel)"]
    W --> MODE{"Modo Operacional?"}
    MODE -->|"DEGRADED / AFTER_HOURS"| HO["Handoff / Ticket com SLA"]
    MODE -->|"NORMAL"| CLF["Classificador JSON (Zod + Retry)"]
    CLF -->|"Erro LLM / Parse"| HO
    CLF --> HR["HandoffRouter Determinístico (handoff.yaml)"]
    HR -->|"Gatilho disparado"| HO
    HR -->|"OK para IA"| RAG["RAG Grounded (pgvector + Lexical)"]
    RAG -->|"Sem fonte (Regra 8)"| SAFE["Admite limite ou escala"]
    RAG -->|"Com fonte"| LLM["LLM Gateway (Timeout + Retry + CB + Fallback)"]
    LLM -->|"Falha"| HO
    LLM -->|"Sucesso"| OUT["ChannelAdapter (Webchat / CLI / Telegram)"]
    HO --> AGENT["Atendente Humano Simulado / Notificador"]
```

## Camadas Principais

1. **Ingestão Durável (`src/server.ts`, `src/db/repository.ts`)**
   - O endpoint `POST /api/v1/messages` **nunca** chama o LLM.
   - Valida o payload com `Zod`, persiste na tabela `inbox_messages` com restrição `UNIQUE(channel, channel_message_id)` e devolve `202 Accepted` em poucos milissegundos.
   - Retentativas de webhook com o mesmo `channelMessageId` retornam `200 OK (duplicate)` sem reprocessar.

2. **Fila Serial por Conversa (`src/queue/`)**
   - Em produção (`DB_DRIVER=postgres`), utiliza `pg-boss` sobre PostgreSQL com dead-letter queue (`aegis-inbox-dlq`) e encadeamento serial por `conversation_id`.
   - Conversas diferentes rodam em paralelo; mensagens da mesma conversa rodam estritamente em ordem.

3. **Proteção de Dados e Segurança (`src/security/`)**
   - `pii.ts`: mascara CPF, cartão de crédito, e-mail e telefone antes de qualquer chamada ao LLM e nos hooks do `pino`.
   - `prompt-injection.ts`: bloqueia tentativas de sobrescrita de prompt e ações financeiras não autorizadas em código determinístico.

4. **LLM Gateway Resiliente (`src/llm/`)**
   - Suporta `LLM_PROVIDER=mock` (determinístico, offline, zero custo) e `LLM_PROVIDER=real` (API compatível com OpenAI).
   - Inclui timeout via `AbortController`, retry com backoff exponencial, `CircuitBreaker` (`CLOSED` -> `OPEN` -> `HALF_OPEN`) e provedor de fallback opcional.

5. **Classificador + Handoff Determinístico (`src/classifier/`, `src/handoff/`)**
   - Classificação em JSON estrito validado por schema Zod; em caso de JSON inválido, faz 1 retry de reparo e, persistindo a falha, encaminha para handoff.
   - O `HandoffRouter` avalia 7 gatilhos objetivos lidos de `presets/<nome>/handoff.yaml`.

6. **RAG Ancorado e Multi-Preset (`src/presets/`, `src/rag/`)**
   - Cada preset herda de `presets/_base` e define `intents.yaml`, `handoff.yaml`, `hours.yaml`, `prompts/` e `knowledge/`.
   - Perguntas sobre preço, prazo ou política sem fonte na base de conhecimento são bloqueadas de inventar resposta (Regra 8).
