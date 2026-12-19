# Runbook Operacional — Aegis Relay

Guia prático para operar, monitorar e diagnosticar o **Aegis Relay**.

## 1. Verificação Rápida de Saúde
- **Healthcheck**: `GET /health`
  - `200 OK`: banco acessível; exibe `operationalMode`, `circuitBreaker`, `queueDepth` e `dlqCount`.
  - `503 Service Unavailable`: falha de conexão com o banco de dados.
- **Métricas**: `GET /metrics`
  - Profundidade da fila (`queue.depth`) e DLQ (`queue.dlqCount`)
  - Latência `p50` e `p95` do worker (`latencyMs`)
  - Taxa de erro do LLM (`llm.errorRate`)
  - Total de handoffs (`handoffsTotal`)
  - Gasto diário acumulado e tokens/custo por conversa (`spend`)
  - Últimos alertas técnicos disparados (`recentAlerts`)

## 2. Modos de Operação
| Modo | Quando Ativa | Comportamento |
| :--- | :--- | :--- |
| `NORMAL` | Dentro do horário comercial, CB fechado, gasto abaixo do teto | Classifica, consulta RAG, responde ou escala por regra determinística |
| `DEGRADED` | Circuit Breaker `OPEN`, teto diário atingido (`DAILY_SPEND_CAP_USD`) ou `FORCE_OPERATIONAL_MODE=DEGRADED` | Não chama o LLM; registra a mensagem com segurança, confirma recebimento e abre handoff |
| `AFTER_HOURS` | Fora da janela de `presets/<nome>/hours.yaml` ou `FORCE_OPERATIONAL_MODE=AFTER_HOURS` | Coleta a mensagem, abre ticket e informa prazo realista (`slaDescription`) |

## 3. Incidentes Comuns e Ação Recomendada

### Incidente A: Alerta `LLM_ERROR_RATE_HIGH` ou Circuit Breaker `OPEN`
1. Verifique `GET /health` — confirme que o modo mudou automaticamente para `DEGRADED` (nenhuma mensagem está sendo perdida).
2. Verifique logs do serviço e status do provedor externo (`LLM_API_URL`) ou saldo da `LLM_API_KEY`.
3. O Circuit Breaker tentará recuperação automática (`HALF_OPEN`) após `CB_RESET_TIMEOUT_MS` (padrão 15s).
4. Se necessário, configure um provedor secundário em `LLM_FALLBACK_PROVIDER` ou ative `LLM_PROVIDER=mock` em ambiente de homologação.

### Incidente B: Alerta `SPEND_CAP_REACHED`
1. O gasto diário atingiu `DAILY_SPEND_CAP_USD`, forçando o modo `DEGRADED`.
2. Inspecione `spend.byConversation` em `GET /metrics` para identificar conversas com alto volume de tokens.
3. Ajuste `DAILY_SPEND_CAP_USD` no `.env` e reinicie o serviço se desejar liberar o modo `NORMAL`.

### Incidente C: Alerta `DLQ_NON_EMPTY` ou `QUEUE_DEPTH_HIGH`
1. Verifique se o worker está ativo e se o PostgreSQL responde (`GET /health`).
2. Inspecione os logs do Pino filtrando por `error` para identificar exceções inesperadas no worker.
3. Mensagens na tabela `inbox_messages` permanecem íntegras para reprocessamento seguro (idempotente por `channel_message_id`).
