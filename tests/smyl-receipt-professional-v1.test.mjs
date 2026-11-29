import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const js = read('smyl-finance.js');
const css = read('smyl-finance.css');
const detail = js.slice(js.indexOf('function openReceiptDetails('), js.indexOf('async function printReceipt('));

test('el recibo prioriza pago, total, conceptos y seguimiento fiscal', () => {
  for (const copy of ['Pago confirmado', 'Total pagado', 'CONCEPTOS', 'Servicios cobrados', 'FACTURACIÓN', 'Compartir comprobante', 'Comprobante interno de pago. No sustituye un CFDI.']) {
    assert.match(detail, new RegExp(copy));
  }
  assert.match(detail, /<details class="finance-receipt-meta">/);
  assert.match(detail, /DATOS DEL PAGO/);
  assert.match(detail, /Descargar o imprimir/);
  assert.match(detail, /Enviar recibo/);
  assert.match(detail, /finance-receipt-fiscal/);
  assert.equal((detail.match(/data-close/g) || []).length, 1, 'el recibo debe tener un solo cierre visible');
});

test('un reembolso muestra el efecto real sobre el pago antes de facturar', () => {
  for (const copy of ['Pago original', 'Reembolsado', 'Neto del pago', 'Revisión necesaria']) {
    assert.match(detail, new RegExp(copy));
  }
  assert.match(detail, /paymentSummary=refund\?/);
  assert.match(detail, /Math\.max\(0,Number\(payment&&payment\.amount\|\|0\)-refund\)/);
});

test('imprimir y compartir ofrecen confirmación visible sin cambiar la operación existente', () => {
  assert.match(js, /function receiptActionFeedback\(button,text,tone\)/);
  assert.match(js, /Recibo compartido correctamente/);
  assert.match(js, /Datos del recibo copiados/);
  assert.match(detail, /data-receipt-feedback aria-live="polite"/);
  assert.match(detail, /printReceipt\(receipt\)/);
  assert.match(detail, /shareReceipt\(payment,receipt,share\)/);
});

test('la ventana es compacta en escritorio y una hoja completa en PWA', () => {
  const block = css.slice(css.indexOf('.finance-receipt-dialog'));
  assert.match(block, /position:fixed;inset:50% auto auto 50%/);
  assert.match(block, /margin:0;transform:translate\(-50%,-50%\)/);
  assert.match(block, /width:min\(760px,calc\(100vw - 32px\)\)/);
  assert.match(block, /finance-receipt-detail-body\{display:grid;grid-template-columns:minmax\(0,1fr\) minmax\(220px,\.48fr\)/);
  assert.match(block, /finance-receipt-detail-body\{grid-template-columns:1fr;gap:14px/);
  assert.match(block, /finance-receipt-dialog\{inset:0;width:100%;max-width:none;height:100dvh/);
  assert.match(block, /transform:none;border:0;border-radius:0/);
  assert.match(block, /finance-receipt-detail\{height:100dvh;max-height:none\}/);
  const tiny = [...block.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].filter((match) => Number(match[1]) < 11);
  assert.equal(tiny.length, 0);
});

test('el estilo del recibo se aplica antes de abrirlo y no contamina otros diálogos', () => {
  assert.match(js, /function dialog\(html,modeClass\)/);
  assert.match(js, /d\.classList\.remove\('finance-receipt-dialog'\)/);
  assert.match(detail, /,'finance-receipt-dialog'\);/);
  assert.doesNotMatch(detail, /d\.classList\.add\('finance-receipt-dialog'\)/);
});

test('web y PWA entregan la misma versión del recibo', () => {
  for (const file of ['smyl-finance.js', 'smyl-finance.css', 'app.html', 'sw.js']) {
    assert.equal(read('mobile/www/' + file), read(file), file);
  }
  assert.match(read('app.html'), /smyl-finance\.js\?v=(?:9\d|\d{3})/);
  assert.match(read('app.html'), /smyl-finance\.css\?v=(?:6\d|[7-9]\d)/);
  assert.match(read('sw.js'), /\/camila\/smyl-finance\.js\?v=(?:9\d|\d{3})/);
  assert.match(read('sw.js'), /\/camila\/smyl-finance\.css\?v=(?:6\d|[7-9]\d)/);
});
