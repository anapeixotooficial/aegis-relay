# Regras de Handoff Determinístico — Aegis Relay

No **Aegis Relay**, a decisão de transferir uma conversa para um atendente humano **nunca depende apenas do prompt do LLM**. Toda regra vive em código (`src/handoff/router.ts`) e lê parâmetros configuráveis de `presets/_base/handoff.yaml` + `presets/<preset>/handoff.yaml`.

## Ordem de Prioridade dos Gatilhos

| Prioridade | Código (`triggerCode`) | Condição | Origem da Configuração |
| :---: | :--- | :--- | :--- |
| 1 | `EXPLICIT_HUMAN_REQUEST` | Cliente pede para falar com humano, atendente, supervisor ou gerente. | `explicitHumanKeywords` + flag do classificador (Regra 5) |
| 2 | `PROMPT_INJECTION_BLOCKED` | Tentativa de sobrescrever instruções do sistema ou forçar ação financeira sensível. | `src/security/prompt-injection.ts` (Regra 7) |
| 3 | `SENSITIVE_TOPIC` | Menção a reembolso, estorno, cancelamento, Procon, advogado, fraude ou LGPD. | `sensitiveKeywords` + `sensitiveIntents` |
| 4 | `NEGATIVE_SENTIMENT` | Sentimento classificado como `negative` ou `angry`. | `escalateOnSentiments` |
| 5 | `HIGH_VALUE_LEAD` | Interesse corporativo, turmas fechadas, atacado ou `leadStage=high_value`. | `highValueKeywords` + `escalateOnLeadStages` |
| 6 | `LOW_CONFIDENCE` | Score de confiança abaixo de `minConfidence` (padrão `0.65`). | `minConfidence` |
| 7 | `UNRESOLVED_ATTEMPTS` | Conversa atingiu `maxUnresolvedAttempts` (padrão `2`) sem resolução. | `maxUnresolvedAttempts` |

## Gatilhos Operacionais e de Contingência

Além dos gatilhos conversacionais acima, o motor (`src/engine.ts`) também abre handoff automaticamente em:
- `LLM_FAILURE`: timeout, erro HTTP ou circuit breaker aberto (Regra 3).
- `PARSE_FAILURE`: resposta do classificador inválida no schema Zod mesmo após retry.
- `DEGRADED_MODE`: sistema em contingência manual, circuit breaker aberto ou teto diário de gasto atingido.
- `AFTER_HOURS_TICKET`: mensagem recebida fora do horário comercial definido em `hours.yaml` (informa SLA realista; nunca promete retorno imediato).

## Contexto Entregue ao Atendente

Todo ticket de handoff salvo em `handoffs` contém:
- `conversationId` e `preset` ativo
- `triggerCode` e `reason` (explicação legível do motivo)
- `summary` (resumo estruturado com intenção, sentimento, urgência e contagem de mensagens)
- `collectedData` (entidades extraídas, como curso de interesse ou quantidade)
- `history` (histórico completo da conversa para que o cliente não precise repetir nada)
