// Fase 7: al firmar desde la tarjeta «Consulta» se ofrece «Preparar indicaciones y seguimiento» (diálogo ya existente de posconsulta).
// Pantalla real (fixture sintético) con doble de window.SmylAftercare. SMYL_MUTATE=<nombre> rompe el código; la prueba debe caer.
// Mutaciones: boton_con_borrador | sin_id | sin_guardia_aftercare
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const read = (f) => readFileSync(root + f, 'utf8');
const chromium = (() => { try { return require('playwright').chromium; } catch { return null; } })();
const skip = !chromium && 'Playwright no está instalado';
const FIXTURE = pathToFileURL(root + 'tests/fixtures/smyl-consulta-procedimiento-preview.html').href;

const MUTATE = process.env.SMYL_MUTATE || '';
let source = read('smyl-protocol-checklist.js');
const mutate = (from, to) => { assert.ok(source.includes(from), 'mutación no aplicable: ' + from); source = source.replace(from, to); };
const MUTATIONS = {
  // El botón aparece aunque la nota solo sea borrador.
  boton_con_borrador: () => { mutate("els.acare.hidden = !(aftercareId && (st.note.signed || st.message));", "els.acare.hidden = !aftercareId;"); mutate("if (!complete) { st.note.draftAt = nowIso(); persist(); paint(); }", "if (!complete) { st.note.draftAt = nowIso(); if (typeof c.offerAftercare === 'function' && root.SmylAftercare && st.note.id) aftercareId = String(st.note.id); persist(); paint(); }"); },
  // El botón no lleva el id de la nota firmada.
  sin_id: () => mutate("c.offerAftercare(aftercareId);", "c.offerAftercare('');"),
  // Se ofrece aunque SmylAftercare no exista.
  sin_guardia_aftercare: () => mutate("typeof c.offerAftercare === 'function' && root.SmylAftercare && st.note.id) aftercareId = String(st.note.id); persist(); afterSaved();", "typeof c.offerAftercare === 'function' && st.note.id) aftercareId = String(st.note.id); persist(); afterSaved();")
};
if (MUTATE) { assert.ok(MUTATIONS[MUTATE], 'mutación desconocida: ' + MUTATE); MUTATIONS[MUTATE](); }

async function abrir(browser, query) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } }); page.setDefaultTimeout(5000);
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  if (MUTATE) await page.route('**/smyl-protocol-checklist.js', (r) => r.fulfill({ contentType: 'application/javascript', body: source }));
  await page.goto(FIXTURE + '?' + query); await page.waitForSelector('.pc-wrap'); await page.waitForTimeout(150);
  return { page, errs };
}
const listo = async (browser, extra, conAftercare = true) => {
  const r = await abrir(browser, 'confirmado=1&auto=1&servicio=' + encodeURIComponent('Limpieza dental') + extra);
  await r.page.evaluate((on) => {
    window.__reauth = []; window.SmylAuthGuard = { reauthenticate: () => Promise.resolve(true) };
    if (on) window.SmylAftercare = { openNote: () => {} };
  }, conAftercare);
  await r.page.click('[data-stage="2"]'); await r.page.click('[data-blank="placa"]'); await r.page.click('.nt-opt:text-is("Moderada")');
  return r;
};
// La seguridad se confirma en «Antes»; luego «Firmar nota» y «Firmar».
const firmar = async (page) => { await page.click('[data-stage="1"]'); await page.check('.nt-safety input[type=checkbox]'); await page.click('.pc-save'); await page.waitForSelector('.nt-sign:visible'); await page.click('.pc-sign-go'); await page.waitForFunction(() => /Nota firmada/.test(document.querySelector('.pc-wrap').textContent)); };

test('si el fixture carga la fuente real (sin mutación) la mutación es aplicable', () => { assert.ok(source.includes('pc-aftercare')); });

test('firmar con éxito: aparece «Preparar indicaciones y seguimiento» y al pulsarlo se entrega el id de la nota firmada; material y cuenta corren igual', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await listo(browser, '&acare=1');
    assert.equal(await page.locator('.pc-aftercare:visible').count(), 0, 'antes de firmar no se ofrece');
    await firmar(page);
    const b = page.locator('.pc-aftercare:visible'); assert.equal(await b.count(), 1);
    assert.equal(await b.textContent(), 'Preparar indicaciones y seguimiento');
    assert.match(await page.textContent('.pc-wrap'), /Nota firmada · Cuenta lista \(1 servicio\)\./, 'la cuenta corre igual');
    const g = await page.evaluate(() => window.__saves[0]);
    await b.click();
    assert.deepEqual(await page.evaluate(() => window.__acare), [g.flags.noteId]);
    // Editar algo (otra consulta) retira el botón.
    await page.evaluate(() => window.__api.setFormat('resina'));
    assert.equal(await page.locator('.pc-aftercare:visible').count(), 0, 'al empezar otra consulta desaparece');
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('solo borrador: el botón NO aparece', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await listo(browser, '&acare=1');
    await page.click('.pc-draft');
    await page.waitForFunction(() => !document.querySelector('.pc-draft-saved').hidden);
    assert.equal(await page.locator('.pc-aftercare:visible').count(), 0);
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('sin c.offerAftercare o sin window.SmylAftercare el botón no aparece (la firma sigue igual)', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    for (const caso of [{ q: '', on: true }, { q: '&acare=1', on: false }]) {
      const { page, errs } = await listo(browser, caso.q, caso.on);
      await firmar(page);
      assert.equal(await page.locator('.pc-aftercare:visible').count(), 0, JSON.stringify(caso));
      assert.match(await page.textContent('.pc-wrap'), /Cuenta lista/);
      assert.deepEqual(errs, []);
    }
  } finally { await browser.close(); }
});

test('anfitriones: la ficha y Consultorio pasan offerAftercare y abren SmylAftercare.openNote', () => {
  const p360 = read('smyl-patient-360.js'), co = read('smyl-consultorio.js');
  assert.match(p360, /SmylProtocolChecklist\.mount\(ph,\{[^\n]*offerAftercare:function\(id\)\{[^\n]*refreshClinical\(s\)[^\n]*openAftercare\(s,id\)/);
  assert.match(p360, /SmylAftercare\.openNote\(\{db:window\.sb/);
  assert.match(co, /offerAftercare: function \(noteId\)/);
  assert.match(co, /from\('smyl_clinical_notes'\)\.select\('id,tenant_id,patient_id,appointment_id,status,revision,signed_at'\)[^\n]*\.eq\('id', noteId\)\.maybeSingle\(\)/);
  assert.match(co, /note\.status !== 'signed'/);
  assert.match(co, /A\.openNote\(\{ db: window\.sb, clinic: tenant, patient: patient, note: note,/);
  for (const f of ['smyl-protocol-checklist.js', 'smyl-patient-360.js', 'smyl-consultorio.js']) assert.equal(read('mobile/www/' + f), read(f), f + ' idéntico en mobile/www');
});
