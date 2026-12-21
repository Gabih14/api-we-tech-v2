import fs from 'node:fs';
import { getDocument } from './node_modules/pdfjs-dist/legacy/build/pdf.mjs';

const data = new Uint8Array(
  fs.readFileSync('D:/Descargas/IntegracioIn_viIa_API__ANave_-_v4.0.1_1_.pdf'),
);
const pdf = await getDocument({ data, disableWorker: true }).promise;
const from = Number(process.argv[2] ?? 1);
const to = Number(process.argv[3] ?? pdf.numPages);
const clean = (value) =>
  value
    .replace(/https?:\/\/\S+\?\S+/g, '<URL_CONSULTA_REDACTADA>')
    .replace(
      /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
      '<EMAIL_REDACTADO>',
    )
    .replace(/"[^"\r\n]{21,}"/g, '"<VALOR_REDACTADO>"')
    .replace(/\b[A-Za-z0-9_\-+/=]{32,}\b/g, '<VALOR_REDACTADO>')
    .replace(/\b\d{8,}\b/g, '<NUMERO_REDACTADO>')
    .replace(/\s+/g, ' ')
    .trim();

for (let number = from; number <= to; number += 1) {
  const page = await pdf.getPage(number);
  const content = await page.getTextContent();
  const text = clean(content.items.map((item) => item.str).join(' '));
  console.log(`\n=== PAGINA ${number} ===\n${text}`);
}
