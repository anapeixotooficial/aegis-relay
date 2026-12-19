export function renderWebchatHtml(presetName: string): string {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Aegis Relay — Webchat Simulado (${presetName})</title>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, Segoe UI, sans-serif; }
    body { margin: 0; background: #0f172a; color: #e2e8f0; display: flex; justify-content: center; padding: 24px; }
    .app { width: 100%; max-width: 760px; background: #1e293b; border-radius: 14px; overflow: hidden; box-shadow: 0 20px 50px rgba(0,0,0,0.4); border: 1px solid #334155; }
    header { padding: 16px 20px; background: #0b1220; border-bottom: 1px solid #334155; display: flex; justify-content: space-between; align-items: center; }
    header h1 { margin: 0; font-size: 18px; color: #38bdf8; }
    .badge { font-size: 12px; background: #1d4ed8; color: #fff; padding: 4px 10px; border-radius: 999px; }
    .messages { height: 430px; overflow-y: auto; padding: 18px; display: flex; flex-direction: column; gap: 12px; }
    .msg { max-width: 82%; padding: 10px 14px; border-radius: 12px; line-height: 1.45; white-space: pre-wrap; font-size: 14px; }
    .msg.user { align-self: flex-end; background: #2563eb; color: #fff; }
    .msg.bot { align-self: flex-start; background: #334155; color: #f8fafc; }
    .msg.human_agent { align-self: flex-start; background: #065f46; color: #ecfdf5; border: 1px solid #10b981; }
    .msg.system { align-self: center; background: #451a03; color: #fde68a; font-size: 12px; }
    .meta { font-size: 11px; opacity: 0.75; margin-bottom: 4px; }
    form { display: flex; gap: 10px; padding: 14px; background: #0b1220; border-top: 1px solid #334155; }
    input { flex: 1; padding: 12px 14px; border-radius: 8px; border: 1px solid #475569; background: #1e293b; color: #f8fafc; font-size: 14px; }
    button { padding: 12px 18px; border: none; border-radius: 8px; background: #0284c7; color: #fff; font-weight: 600; cursor: pointer; }
    button:hover { background: #0369a1; }
    .toolbar { padding: 8px 20px; background: #162032; font-size: 12px; color: #94a3b8; display: flex; justify-content: space-between; }
    a { color: #38bdf8; text-decoration: none; }
  </style>
</head>
<body>
  <div class="app">
    <header>
      <h1>Aegis Relay — Atendente Virtual</h1>
      <span class="badge">Preset: ${presetName}</span>
    </header>
    <div class="toolbar">
      <span>Conversa: <strong id="convId"></strong></span>
      <span><a href="/health" target="_blank">/health</a> · <a href="/metrics" target="_blank">/metrics</a> · <a href="/api/v1/handoffs" target="_blank">/handoffs</a></span>
    </div>
    <div id="messages" class="messages"></div>
    <form id="chatForm">
      <input id="input" type="text" placeholder="Digite sua mensagem (ex: Qual o valor do curso? ou Quero falar com humano)..." autocomplete="off" required />
      <button type="submit">Enviar</button>
    </form>
  </div>
  <script>
    const convId = 'web-' + Math.random().toString(36).slice(2, 10);
    document.getElementById('convId').textContent = convId;
    const messagesEl = document.getElementById('messages');
    let lastCount = 0;

    async function poll() {
      try {
        const res = await fetch('/api/v1/conversations/' + convId + '/messages');
        if (!res.ok) return;
        const data = await res.json();
        if (data.messages.length !== lastCount) {
          lastCount = data.messages.length;
          messagesEl.innerHTML = '';
          for (const m of data.messages) {
            const div = document.createElement('div');
            div.className = 'msg ' + m.sender;
            const meta = document.createElement('div');
            meta.className = 'meta';
            meta.textContent = m.sender === 'user' ? 'Você' : (m.sender === 'human_agent' ? 'Atendente Humano' : 'Atendente Virtual');
            const body = document.createElement('div');
            body.textContent = m.text;
            div.appendChild(meta);
            div.appendChild(body);
            messagesEl.appendChild(div);
          }
          messagesEl.scrollTop = messagesEl.scrollHeight;
        }
      } catch {}
    }

    document.getElementById('chatForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = document.getElementById('input');
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      await fetch('/api/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: 'webchat',
          channelMessageId: 'msg-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
          conversationId: convId,
          userId: 'user-' + convId,
          text
        })
      });
      setTimeout(poll, 250);
    });

    setInterval(poll, 1000);
  </script>
</body>
</html>`;
}
