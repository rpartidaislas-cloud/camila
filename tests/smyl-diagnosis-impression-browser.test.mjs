import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const require = createRequire(import.meta.url);
let chromium = null;
try { ({ chromium } = require('playwright')); } catch { chromium = null; }
const skip = chromium ? false : 'Playwright/Chromium no disponible';
const root = fileURLToPath(new URL('../', import.meta.url));
const workspace = readFileSync(root + 'smyl-case-workspace.js', 'utf8');
const glue = workspace.slice(workspace.indexOf('// <impression-glue>'), workspace.indexOf('// </impression-glue>'));
const module_ = readFileSync(root + 'smyl-diagnosis-impression.js', 'utf8');
const css = readFileSync(root + 'smyl-case-workspace.css', 'utf8');

test('el código de la impresión se puede aislar del resto del flujo', () => {
  assert.ok(glue.includes('function buildImpression(ctx)') && glue.includes('function dictateImpression(ctx)'));
});

// Entorno mínimo: el campo «Valoración del profesional» del plan, su botón de guardar y los ayudantes del flujo.
const harness = `
<style>${css}</style>
<fieldset id="clinic-form"><textarea id="clinic-assessment"></textarea></fieldset><button id="clinic-save">Guardar borrador</button>
<div id="host"></div>
<script>${module_}</script>
<script>
  window.inputsOnPlan = 0; window.saves = 0; window.confirms = [];
  document.getElementById('clinic-assessment').addEventListener('input', () => window.inputsOnPlan++);
  document.getElementById('clinic-save').addEventListener('click', () => window.saves++);
  window.confirm = (m) => { window.confirms.push(m); return window.__answer !== false; };
  const n=(tag,cls,text)=>{const e=document.createElement(tag);e.className=cls||'';if(text!=null)e.textContent=text;return e;};
  const btn=(text,fn,primary=false)=>{const e=n('button',primary?'pc-primary':'pc-secondary',text);e.type='button';e.onclick=fn;return e;};
  const copy=(el,text)=>{if(el&&el.textContent!==text)el.textContent=text;};
  const showEvaluationTask=()=>true;
  ${glue}
  window.H = { ctx: {}, buildImpression, renderImpression, impressionState, prepareImpression, saveImpression, dictateImpression, focusImpression };
  document.getElementById('host').append(H.buildImpression(H.ctx));
</script>`;
const snapshot = { teeth: { 16: { findingLabels: ['Caries oclusal'], radiograph: 1, photo: 0, periodontalSites: 0 }, 26: { findingLabels: [], radiograph: 0, photo: 0, periodontalSites: 0 } } };

async function open(browser, width = 1100) {
  const page = await browser.newPage({ viewport: { width, height: 800 } });
  await page.setContent(harness);
  return page;
}
const refresh = (page, clinical, snap = snapshot) => page.evaluate(({ clinical, snap }) => {
  const imp = H.impressionState(H.ctx, clinical); H.renderImpression(H.ctx, snap, imp); return imp;
}, { clinical, snap });

test('lo que se escribe en la tarjeta es el campo del plan, se avisa si no está guardado y se guarda con el botón del plan', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await open(browser);
    let imp = await refresh(page, { available: true, dirty: false, saving: false, ready: false });
    assert.equal(imp.written, false); assert.equal(imp.done, false);
    assert.equal(await page.locator('.cw-impression-status').textContent(), 'Aún sin escribir');
    assert.equal(await page.locator('.cw-impression-actions button', { hasText: 'Guardar impresión' }).isDisabled(), true);

    await page.locator('.cw-impression-field').fill('Caries en 16, plan de restauración.');
    assert.equal(await page.inputValue('#clinic-assessment'), 'Caries en 16, plan de restauración.', 'es el mismo dato del plan');
    assert.ok(await page.evaluate(() => window.inputsOnPlan) >= 1, 'el plan se entera (marca el borrador como modificado)');

    imp = await refresh(page, { available: true, dirty: true, saving: false, ready: false });
    assert.equal(imp.written, true); assert.equal(imp.dirty, true); assert.equal(imp.done, true);
    assert.equal(await page.locator('.cw-impression-status').textContent(), 'Sin guardar');
    const save = page.locator('.cw-impression-actions button', { hasText: 'Guardar impresión' });
    assert.equal(await save.isDisabled(), false);
    await save.click();
    assert.equal(await page.evaluate(() => window.saves), 1, 'usa el guardado del plan, no uno propio');

    // plan aprobado: el aviso dice la consecuencia
    imp = await refresh(page, { available: true, dirty: true, saving: false, ready: true });
    assert.match(await page.locator('.cw-impression-status').textContent(), /plan aprobado vuelve a borrador/);

    // guardado: queda registrada como línea base
    imp = await refresh(page, { available: true, dirty: false, saving: false, ready: true });
    assert.equal(imp.dirty, false); assert.equal(await page.locator('.cw-impression-status').textContent(), 'Guardada con el plan');

    // cambios del plan que no tocan la impresión no la marcan como «sin guardar»
    imp = await refresh(page, { available: true, dirty: true, saving: false, ready: true });
    assert.equal(imp.dirty, false, 'solo cuenta cuando cambió el texto de la impresión');
  } finally { await browser.close(); }
});

test('«Preparar con hallazgos confirmados» arma el texto, nunca borra lo escrito y pide confirmación si ya había texto', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await open(browser);
    await refresh(page, { available: true, dirty: false, saving: false, ready: false });
    const prepare = page.locator('.cw-impression-actions button', { hasText: 'Preparar con hallazgos' });
    assert.equal(await prepare.isDisabled(), false);
    await prepare.click();
    assert.equal(await page.inputValue('#clinic-assessment'), 'Hallazgos confirmados:\n• Pieza 16: Caries oclusal.\nRadiografías: hallazgos confirmados en la pieza 16.');
    assert.deepEqual(await page.evaluate(() => window.confirms), [], 'con el campo vacío no pregunta');

    await page.locator('.cw-impression-field').fill('Paciente con dolor al frío.');
    await refresh(page, { available: true, dirty: true, saving: false, ready: false });
    await prepare.click();
    assert.equal((await page.evaluate(() => window.confirms)).length, 1, 'con texto previo pregunta');
    assert.equal(await page.inputValue('#clinic-assessment'), 'Paciente con dolor al frío.\n\nHallazgos confirmados:\n• Pieza 16: Caries oclusal.\nRadiografías: hallazgos confirmados en la pieza 16.');

    // si responde que no, queda como estaba
    await page.evaluate(() => { window.__answer = false; document.getElementById('clinic-assessment').value = 'Solo mi texto'; });
    await refresh(page, { available: true, dirty: true, saving: false, ready: false });
    await prepare.click();
    assert.equal(await page.inputValue('#clinic-assessment'), 'Solo mi texto');

    // sin hallazgos confirmados no hay borrador que preparar
    await refresh(page, { available: true, dirty: false, saving: false, ready: false }, { teeth: {} });
    assert.equal(await prepare.isDisabled(), true);
  } finally { await browser.close(); }
});

test('sin el plan montado la tarjeta se oculta y no exige nada; sin permiso de edición queda de solo lectura', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await open(browser);
    const imp = await refresh(page, { available: false });
    assert.equal(imp.done, true, 'no se exige una impresión que no se puede escribir');
    assert.equal(await page.locator('.cw-impression').isHidden(), true);

    await page.evaluate(() => { document.getElementById('clinic-form').disabled = true; });
    const ro = await refresh(page, { available: true, dirty: false, saving: false, ready: false });
    assert.equal(ro.editable, false);
    assert.equal(await page.locator('.cw-impression-field').getAttribute('readonly'), '');
    assert.equal(await page.locator('.cw-impression-actions button', { hasText: 'Preparar con hallazgos' }).isDisabled(), true);
  } finally { await browser.close(); }
});

test('dictar agrega lo escuchado al final y avisa de la privacidad; Detener corta', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await open(browser);
    await page.evaluate(() => {
      window.__rec = null;
      window.SpeechRecognition = class { constructor() { window.__rec = this; } start() { this.started = true; } stop() { this.onend && this.onend(); } };
      window.SmylDentalDictation = { supported: () => true };
    });
    await refresh(page, { available: true, dirty: false, saving: false, ready: false });
    await page.locator('.cw-impression-field').fill('Dolor al frío.');
    const dictate = page.locator('.cw-impression-actions button').nth(1);
    assert.equal(await dictate.isHidden(), false);
    assert.equal(await page.locator('.cw-impression-privacy').isHidden(), true);
    await dictate.click();
    assert.equal(await dictate.textContent(), 'Detener');
    assert.equal(await page.locator('.cw-impression-privacy').isHidden(), false);
    await page.evaluate(() => window.__rec.onresult({ results: [[{ transcript: ' caries   en pieza 16 ' }]] }));
    assert.equal(await page.inputValue('#clinic-assessment'), 'Dolor al frío. caries en pieza 16');
    assert.equal(await page.inputValue('.cw-impression-field'), 'Dolor al frío. caries en pieza 16');
    await dictate.click();
    assert.equal(await dictate.textContent(), 'Dictar');
  } finally { await browser.close(); }
});

test('en celular los botones ocupan el ancho y no hay desbordamiento', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await open(browser, 390);
    await refresh(page, { available: true, dirty: true, saving: false, ready: false });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true);
    const heights = await page.locator('.cw-impression-actions button:visible').evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().height));
    assert.ok(heights.length >= 2 && Math.min(...heights) >= 44, 'objetivos táctiles de 44 px');
  } finally { await browser.close(); }
});
