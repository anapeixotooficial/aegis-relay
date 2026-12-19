# Manual de Uso — Aegis Relay (v0.1.0)

> **Guia prático para iniciantes**: tudo o que você precisa para instalar, testar, simular atendimentos, assumir handoffs humanos, rodar provas de caos e adaptar o sistema para o seu cenário.

---

## 1. O que é o Aegis Relay?

O **Aegis Relay** é um sistema de atendimento ao cliente com Inteligência Artificial projetado para ser **resiliente, previsível e auditável**. Diferente de chatbots simples que quebram quando a API de IA cai ou inventam preços errados, o Aegis Relay aplica engenharia defensiva de ponta a ponta:

- **Nenhuma mensagem se perde**: toda mensagem recebida é gravada primeiro em uma caixa de entrada durável (PostgreSQL) e colocada em uma fila antes de qualquer chamada de IA.
- **Regras determinísticas de transbordo (Handoff)**: quando o cliente pede um humano, reclama, fala de reembolso/Procon ou a confiança da IA é baixa, o próprio código transfere para um atendente humano — sem depender apenas da "boa vontade" do prompt.
- **Proteção de dados (PII / LGPD)**: CPF, cartão de crédito, e-mail e telefone são mascarados automaticamente antes de ir para a IA ou para os logs.
- **Respostas com fonte (RAG)**: o sistema nunca inventa preço, prazo ou política sem encontrar a informação na base de conhecimento do preset.
- **Funciona 100% local sem chave de API**: o modo `LLM_PROVIDER=mock` permite demonstrar e testar cada recurso gratuitamente.

---

## 2. Requisitos

Escolha uma das duas formas de execução:

| Modo | Requisitos | Recomendado para |
| :--- | :--- | :--- |
| **Com Docker (Stack completa)** | Git + Docker + Docker Compose | Demonstração fiel com PostgreSQL, pgvector e pg-boss |
| **Local sem Docker (Node.js)** | Git + Node.js 22 LTS | Desenvolvimento rápido, testes, eval, chaos e máquinas sem Docker |

---

## 3. Instalação e Primeiro Uso

### Opção A — Subindo tudo com Docker (3 comandos)

```bash
git clone https://github.com/anapeixotooficial/aegis-relay.git
cd aegis-relay
cp .env.example .env && docker compose up --build
```

Após alguns segundos, o servidor estará disponível em `http://localhost:3000`.

### Opção B — Subindo localmente sem Docker (modo memória)

```bash
git clone https://github.com/anapeixotooficial/aegis-relay.git
cd aegis-relay
npm install
```

Em seguida, inicie o servidor em modo memória + mock:

```bash
# PowerShell (Windows)
$env:DB_DRIVER="memory"; $env:LLM_PROVIDER="mock"; $env:FORCE_OPERATIONAL_MODE="NORMAL"; npm run dev

# Bash (Linux / macOS)
DB_DRIVER=memory LLM_PROVIDER=mock FORCE_OPERATIONAL_MODE=NORMAL npm run dev
```

---

## 4. Como Simular uma Conversa

### 4.1 Pelo Webchat no Navegador
1. Com o servidor rodando, abra `http://localhost:3000`.
2. Digite perguntas para testar o preset `secretaria-curso` (Instituto Horizonte Digital — fictício):
   - `"Qual o valor do curso de Engenharia de Dados?"` -> responde com preço e fonte oficial.
   - `"O curso tem certificado?"` -> responde com carga horária e regra do QR Code.
   - `"Qual a taxa de estacionamento helicóptero?"` -> admite que não tem fonte na base (Regra 8).
   - `"Quero falar com um atendente humano"` -> aciona handoff imediato.

### 4.2 Pelo Terminal (Canal CLI)
Com o servidor ativo em outro terminal, execute:

```bash
npm run chat
```

Digite suas mensagens normalmente e digite `sair` para encerrar.

---

## 5. Como Funciona o Handoff e o Atendente Simulado

Quando uma regra determinística é disparada (por exemplo: pedido explícito de humano, reclamação/sentimento negativo, tema sensível como reembolso/Procon, lead corporativo, baixa confiança, 2 tentativas sem resolução ou queda do LLM):

1. O sistema altera a conversa para `WAITING_HUMAN`.
2. Cria um ticket em `handoffs` contendo **resumo**, **dados coletados**, **motivo**, **código do gatilho** e **histórico completo**.
3. Envia ao cliente uma mensagem transparente de espera, informando que é um atendente virtual e que a equipe humana assumirá.

### Como assumir a conversa como Atendente Humano Simulado
Com o servidor rodando e pelo menos um handoff aberto, execute em outro terminal:

```bash
npm run agent
```

O console do atendente simulado irá:
1. Listar todos os handoffs abertos (`status=OPEN`).
2. Mostrar o resumo, os dados coletados e o histórico completo da conversa escolhida.
3. Assumir o atendimento (`claim`), enviando uma saudação humana ao cliente.
4. Permitir conversar em tempo real com o cliente (o bot não interrompe enquanto `status=HUMAN_ACTIVE`).
5. Encerrar o chamado quando você digitar `/resolver`.

---

## 6. Como Ver Saúde e Métricas

Com o servidor no ar, acesse pelo navegador ou via `curl`:

- **Saúde do sistema**: `GET http://localhost:3000/health`
  - Mostra `status` (`ok` ou `degraded`), `preset`, `operationalMode` (`NORMAL`, `DEGRADED`, `AFTER_HOURS`), estado do `circuitBreaker`, profundidade da fila (`queueDepth`) e `dlqCount`.
- **Métricas operacionais**: `GET http://localhost:3000/metrics`
  - Exibe latência `p50` e `p95`, taxa de erro do LLM, total de handoffs, mensagens deduplicadas, gasto diário acumulado (`dailySpendUsd`), consumo de tokens por conversa e alertas técnicos recentes.

---

## 7. Como Rodar Testes, Eval, Chaos e Carga

Todos os comandos funcionam offline, sem chave de API:

| Objetivo | Comando `make` | Comando `npm` | O que verifica |
| :--- | :--- | :--- | :--- |
| Lint e tipagem | `make lint` | `npm run lint && npm run typecheck` | Qualidade estática e TypeScript strict |
| Testes automatizados | `make test` | `npm run test` | Idempotência, PII, LLM gateway, gatilhos, modos, RAG e métricas |
| Avaliação (45 casos) | `make eval` | `npm run eval` | Acurácia de classificação e precisão/recall do handoff |
| Engenharia de Caos | `make chaos` | `npm run chaos` | Derruba o LLM no meio das conversas e prova 0% de perda + handoff |
| Teste de carga | `make load` | `npm run load` | 200 requisições concorrentes (ou `k6` se instalado) com relatório de latência |
| Gerar este PDF | `make manual` | `npm run manual` | Compila `docs/manual/manual.md` em `docs/manual/Manual-de-Uso.pdf` |

---

## 8. Como Configurar e Criar um Novo Preset

Os presets ficam em `presets/` e herdam configurações comuns de `presets/_base/`. O repositório traz dois exemplos prontos:
- `presets/secretaria-curso` (completo, com 3 documentos de base de conhecimento e 45 casos de eval)
- `presets/loja-varejo` (exemplo de generalidade para varejo)

### Para trocar de preset
Altere no `.env`:

```env
ACTIVE_PRESET=loja-varejo
```

### Para criar um novo preset (ex.: `clinica-odonto`)
1. Crie a pasta `presets/clinica-odonto/` com subpastas `prompts/` e `knowledge/`.
2. Crie os arquivos:
   - `intents.yaml`: lista de intenções específicas do negócio.
   - `handoff.yaml`: limiar `minConfidence`, palavras-chave sensíveis (`sensitiveKeywords`), leads de alto valor (`highValueKeywords`) e mensagens de espera/fora-do-horário.
   - `hours.yaml`: fuso horário, dias úteis (`businessDays`), horário de abertura/fechamento e texto de SLA.
   - `prompts/system.md`: contexto específico do negócio.
   - `knowledge/*.md`: documentos oficiais com preços, prazos e políticas (use títulos `##` para dividir cada seção).
3. Defina `ACTIVE_PRESET=clinica-odonto` no `.env` e reinicie o servidor.

---

## 9. Como Trocar para o Provedor Real de LLM

Por padrão, o sistema roda em `LLM_PROVIDER=mock`. Para conectar uma API real compatível com OpenAI (OpenAI, OpenRouter, Ollama, vLLM):

1. Edite seu arquivo `.env` (nunca versione este arquivo no Git!):

```env
LLM_PROVIDER=real
LLM_API_URL=https://api.openai.com/v1/chat/completions
LLM_API_KEY=sk-sua-chave-aqui
LLM_MODEL=gpt-4o-mini
DAILY_SPEND_CAP_USD=5.00
```

2. Opcionalmente, configure um segundo provedor como fallback automático:

```env
LLM_FALLBACK_PROVIDER=mock
```

3. Reinicie o sistema. O mascaramento de PII e o teto diário de gasto continuam protegendo todas as chamadas automaticamente.

---

## 10. Solução de Problemas

- **Erro no Windows PowerShell: "a execução de scripts foi desabilitada" ao rodar `npm`**
  - Use `npm.cmd run test` em vez de `npm run test`, ou execute em um terminal Git Bash / CMD.
- **Sistema respondeu dizendo que está "fora do horário comercial" durante um teste à noite ou fim de semana**
  - Esse é o comportamento esperado do modo `AFTER_HOURS`! Para testar respostas normais fora do horário comercial, defina `FORCE_OPERATIONAL_MODE=NORMAL` no `.env`.
- **Sistema entrou em modo `DEGRADED` sozinho**
  - Verifique `GET /metrics`: provavelmente o `CircuitBreaker` abriu após falhas do LLM ou o gasto diário atingiu `DAILY_SPEND_CAP_USD`.
- **Porta 3000 já está em uso**
  - Altere `PORT=3001` no `.env` e reinicie.

---

## 11. Glossário

- **Circuit Breaker**: mecanismo que interrompe temporariamente chamadas a um serviço com falha contínua para evitar travamentos em cascata.
- **DLQ (Dead-Letter Queue)**: fila de quarentena onde caem tarefas que falharam após todas as retentativas, para inspeção posterior sem perda de dados.
- **Eval Set**: conjunto de conversas rotuladas usado para medir objetivamente a acurácia da classificação e das decisões de handoff.
- **Handoff**: transferência estruturada da conversa do atendente virtual para um atendente humano, levando resumo e histórico.
- **Idempotência**: garantia de que receber a mesma mensagem repetida (mesmo `channelMessageId`) não gera respostas duplicadas.
- **PII (Personally Identifiable Information)**: dados pessoais identificáveis como CPF, e-mail, telefone e cartão de crédito.
- **Preset**: pacote declarativo (YAML + Markdown) que adapta o Aegis Relay a um ramo de negócio sem alterar código.
- **RAG (Retrieval-Augmented Generation)**: técnica que busca trechos verificados na base de conhecimento antes de gerar a resposta, evitando invenções.
