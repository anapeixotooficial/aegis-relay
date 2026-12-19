import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { marked } from 'marked';

const MANUAL_MD = path.resolve(process.cwd(), 'docs', 'manual', 'manual.md');
const MANUAL_HTML = path.resolve(process.cwd(), 'docs', 'manual', 'manual.html');
const MANUAL_PDF = path.resolve(process.cwd(), 'docs', 'manual', 'Manual-de-Uso.pdf');

function findBrowserExecutable(): string | null {
  const candidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

async function buildManual() {
  if (!fs.existsSync(MANUAL_MD)) {
    throw new Error(`Fonte do manual não encontrada: ${MANUAL_MD}`);
  }

  const mdContent = fs.readFileSync(MANUAL_MD, 'utf8');
  const htmlBody = await marked.parse(mdContent);

  const fullHtml = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>Manual de Uso — Aegis Relay</title>
  <style>
    @page { size: A4; margin: 20mm 18mm 20mm 18mm; }
    body {
      font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
      color: #1e293b;
      line-height: 1.55;
      font-size: 11pt;
      max-width: 100%;
    }
    h1 {
      color: #0f172a;
      font-size: 22pt;
      border-bottom: 3px solid #0284c7;
      padding-bottom: 8px;
      margin-top: 0;
    }
    h2 {
      color: #0369a1;
      font-size: 14.5pt;
      margin-top: 22px;
      border-bottom: 1px solid #cbd5e1;
      padding-bottom: 4px;
      page-break-after: avoid;
    }
    h3 { color: #0f172a; font-size: 12pt; margin-top: 14px; page-break-after: avoid; }
    p { margin: 8px 0; }
    ul, ol { margin: 8px 0 12px 20px; }
    li { margin: 4px 0; }
    code {
      font-family: Consolas, "Courier New", monospace;
      background: #f1f5f9;
      padding: 1px 5px;
      border-radius: 4px;
      font-size: 9.5pt;
      color: #0f172a;
    }
    pre {
      background: #0f172a;
      color: #e2e8f0;
      padding: 12px 14px;
      border-radius: 6px;
      white-space: pre-wrap;
      word-break: break-word;
      font-size: 9pt;
      line-height: 1.45;
      page-break-inside: avoid;
    }
    pre code { background: transparent; color: #e2e8f0; padding: 0; }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 12px 0;
      font-size: 9.5pt;
      page-break-inside: avoid;
    }
    th, td {
      border: 1px solid #cbd5e1;
      padding: 7px 9px;
      text-align: left;
    }
    th { background: #e0f2fe; color: #0c4a6e; font-weight: 600; }
    blockquote {
      border-left: 4px solid #0284c7;
      background: #f0f9ff;
      margin: 12px 0;
      padding: 8px 14px;
      color: #0c4a6e;
    }
  </style>
</head>
<body>
${htmlBody}
</body>
</html>`;

  fs.writeFileSync(MANUAL_HTML, fullHtml, 'utf8');

  const browser = findBrowserExecutable();
  if (!browser) {
    throw new Error(
      'Nenhum navegador headless (Edge/Chrome/Chromium) encontrado para gerar o PDF.',
    );
  }

  const fileUrl = pathToFileURL(MANUAL_HTML).href;
  const res = spawnSync(
    browser,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      `--print-to-pdf=${MANUAL_PDF}`,
      '--print-to-pdf-no-header',
      fileUrl,
    ],
    { encoding: 'utf8' },
  );

  // Clean up temporary HTML artifact
  if (fs.existsSync(MANUAL_HTML)) {
    fs.unlinkSync(MANUAL_HTML);
  }

  if (res.status !== 0 || !fs.existsSync(MANUAL_PDF)) {
    throw new Error(`Falha ao gerar PDF: ${res.stderr || res.stdout}`);
  }

  const pdfBytes = fs.readFileSync(MANUAL_PDF);
  const header = pdfBytes.subarray(0, 5).toString('ascii');
  if (header !== '%PDF-') {
    throw new Error('Arquivo gerado não possui cabeçalho PDF válido (%PDF-).');
  }

  const pdfText = pdfBytes.toString('latin1');
  const pageMatches = pdfText.match(/\/Type\s*\/Page\b/g);
  const pageCount = pageMatches ? pageMatches.length : 0;

  console.log(`Manual PDF gerado com sucesso: ${MANUAL_PDF}`);
  console.log(`Tamanho: ${(pdfBytes.length / 1024).toFixed(1)} KB | Páginas estimadas: ${pageCount}`);

  if (pageCount < 2) {
    throw new Error(`PDF gerado com páginas insuficientes (${pageCount}).`);
  }
}

buildManual().catch((err) => {
  console.error('Erro ao gerar manual PDF:', err);
  process.exit(1);
});
