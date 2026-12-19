# LGPD por Design — Aegis Relay

> **Aviso importante**: Este documento descreve medidas **técnicas e arquiteturais** adotadas no design do software para apoiar boas práticas de privacidade alinhadas à Lei Geral de Proteção de Dados (Lei nº 13.709/2018). **Não constitui aconselhamento jurídico.** Para uso em produção com dados reais, consulte um Encarregado de Dados (DPO) ou assessoria jurídica especializada.

## Como o Design Atende aos Princípios da LGPD

1. **Minimização e Prevenção de Vazamento (Mascaramento de PII)**
   - Antes de qualquer mensagem ser enviada ao `LLMProvider` (especialmente em `LLM_PROVIDER=real`, onde há transferência para API externa), o módulo `src/security/pii.ts` mascara automaticamente:
     - **CPF** -> `[CPF_MASKED]`
     - **Cartão de crédito** -> `[CARD_MASKED]`
     - **E-mail** -> `[EMAIL_MASKED]`
     - **Telefone** -> `[PHONE_MASKED]`
   - O mesmo mascaramento é aplicado nos hooks do logger estruturado (`pino`), evitando que dados pessoais sejam gravados em texto claro nos arquivos de log.

2. **Transparência com o Titular (Regra 9)**
   - Todas as mensagens automáticas deixam explícito que o atendimento está sendo conduzido por um **atendente virtual**.

3. **Revisão Humana e Direitos do Titular (Art. 18 e Art. 20)**
   - Qualquer pedido contendo termos como `"LGPD"` ou `"excluir meus dados"` aciona automaticamente o gatilho determinístico `SENSITIVE_TOPIC`, encaminhando a solicitação diretamente para um atendente humano.
   - O cliente também pode solicitar atendimento humano a qualquer momento (Regra 5), garantindo revisão humana imediata.

4. **Segurança e Prevenção de Ações Indevidas (Regra 7)**
   - O sistema bloqueia tentativas de *prompt injection* em código determinístico e impede que o agente de IA execute alterações cadastrais ou financeiras por conta própria.

5. **Zero Dados Reais no Repositório (Regra 11)**
   - Todos os presets (`Instituto Horizonte Digital`, `Loja Aurora Casa`), testes automatizados e o conjunto de 45 conversas de avaliação utilizam **100% dados fictícios**.
