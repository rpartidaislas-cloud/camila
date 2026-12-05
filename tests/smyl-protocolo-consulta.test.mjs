import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';

const require = createRequire(import.meta.url);
const C = require('../smyl-protocol-checklist.js');
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('parseDictation: presión en cada formato', () => {
  for (const t of ['la presión arterial de 120 80', 'presión 120/80', 'tensión arterial 120 sobre 80', 'TA 120 y 80']) {
    const r = C.parseDictation(t);
    assert.equal(r.systolic, 120, t); assert.equal(r.diastolic, 80, t);
  }
  for (const t of ['120/80', 'pieza 46/36 resina']) assert.equal(C.parseDictation(t).systolic, undefined, 'sin «presión» no se toma como presión: ' + t);
  const bad = C.parseDictation('presión 80 120');
  assert.equal(bad.systolic, undefined, 'cifras invertidas no se proponen');
});

test('parseDictation: piezas válidas, inválidas y varias', () => {
  assert.equal(C.parseDictation('pieza 36').tooth, '36');
  assert.equal(C.parseDictation('órgano dentario 46').tooth, '46');
  assert.equal(C.parseDictation('OD 11').tooth, '11');
  assert.equal(C.parseDictation('pieza 55').tooth, '55');
  assert.equal(C.parseDictation('pieza 19').tooth, undefined);
  assert.equal(C.parseDictation('diente 99').tooth, undefined);
  assert.equal(C.parseDictation('dientes 37 y 36').tooth, '36, 37');
  assert.equal(C.parseDictation('pieza 36, 19 y 37').tooth, '36, 37');
});

test('parseDictation: anestésicos con y sin acento, mayúsculas y cartuchos', () => {
  assert.equal(C.parseDictation('lidocaína').agent, 'lidocaine');
  assert.equal(C.parseDictation('LIDOCAINA').agent, 'lidocaine');
  assert.equal(C.parseDictation('articaína').agent, 'articaine');
  assert.equal(C.parseDictation('articaina').agent, 'articaine');
  assert.equal(C.parseDictation('Mepivacaína').agent, 'mepivacaine');
  assert.equal(C.parseDictation('MEPIVACAINA').agent, 'mepivacaine');
  assert.equal(C.parseDictation('2 cartuchos').cartridges, 2);
  assert.equal(C.parseDictation('dos cartuchos').cartridges, 2);
  assert.equal(C.parseDictation('un cartucho').cartridges, 1);
  assert.equal(C.parseDictation('doce cartuchos').cartridges, 12);
  assert.equal(C.parseDictation('medio cartucho').cartridges, undefined);
  assert.equal(C.parseDictation('13 cartuchos').cartridges, undefined);
  const none = C.parseDictation('Sin anestesia');
  assert.equal(none.noAnesthesia, true); assert.equal(none.agent, undefined);
});

test('parseDictation: texto sin nada útil solo devuelve did; vacío no devuelve nada', () => {
  assert.deepEqual(C.parseDictation('Se hizo una limpieza.'), { did: 'Se hizo una limpieza.' });
  assert.deepEqual(C.parseDictation('   '), {});
  assert.equal(C.parseDictation('x'.repeat(2000)).did.length, 1000);
  const full = C.parseDictation('Presión 130/85, pieza 36, articaína dos cartuchos, apertura cameral');
  assert.deepEqual([full.systolic, full.diastolic, full.tooth, full.agent, full.cartridges], [130, 85, '36', 'articaine', 2]);
});

test('applyDictation: todo queda propuesto, nunca marca alergias ni sitio, y no pisa al doctor', () => {
  const r = C.applyDictation(C.blank(), C.parseDictation('Presión 120/80 pieza 36 lidocaína 2 cartuchos hice una resina'));
  const s = r.state;
  assert.equal(s.allergies.done, false); assert.equal(s.site.confirmed, false); assert.equal(s.site.at, null);
  for (const k of ['bp', 'site', 'anesthesia', 'did']) assert.equal(C.stepStatus(s, k), 'proposed', k);
  assert.deepEqual(r.applied.map((x) => x.key), ['bp', 'site', 'anesthesia', 'did']);
  // El doctor escribe su propia pieza y presión: MILA no las pisa.
  const mine = C.blank(); mine.bp.sys = '110'; mine.bp.dia = '70'; mine.site.tooth = '16'; mine.did.text = 'Mi texto';
  const r2 = C.applyDictation(mine, C.parseDictation('Presión 140/90 pieza 36 hice una endodoncia'));
  assert.equal(r2.state.bp.sys, '110'); assert.equal(r2.state.site.tooth, '16'); assert.equal(r2.state.did.text, 'Mi texto');
  assert.deepEqual(r2.skipped.map((x) => x.key).sort(), ['bp', 'did', 'site']);
  assert.match(r2.skipped.find((x) => x.key === 'bp').text, /^No cambié la presión: ya lo habías escrito/);
  assert.equal(C.stepStatus(r2.state, 'bp'), 'done');
  // El original no se modifica y varios dictados concatenan «did».
  assert.equal(mine.site.tooth, '16');
  const a = C.applyDictation(C.blank(), { did: 'Primero.' }).state, b = C.applyDictation(a, { did: 'Segundo.' }).state;
  assert.equal(b.did.text, 'Primero. Segundo.');
});

test('progress: propuesto no cuenta, «No aplica» sí, y el botón final no es un paso', () => {
  const b = C.blank();
  assert.deepEqual(C.progress(b), { done: 0, total: 8 });
  const p = C.applyDictation(b, C.parseDictation('presión 120/80 pieza 36 lidocaína 2 cartuchos hice una resina')).state;
  assert.equal(C.progress(p).done, 0);
  p.bp.proposed = false;
  assert.equal(C.progress(p).done, 1);
  p.materials.na = true; p.instructions.na = true; p.next.na = true;
  assert.equal(C.progress(p).done, 4);
  p.allergies.done = true;
  assert.equal(C.progress(p).done, 5);
  // Sitio: necesita pieza válida y confirmación del doctor.
  p.site.proposed = false; assert.equal(C.stepStatus(p, 'site'), 'todo');
  p.site.confirmed = true; assert.equal(C.stepStatus(p, 'site'), 'done');
  p.site.tooth = '19'; assert.equal(C.stepStatus(p, 'site'), 'todo');
  // Anestesia: «sin anestesia» o agente con cartuchos.
  const n = C.blank(); n.anesthesia.none = true; assert.equal(C.stepStatus(n, 'anesthesia'), 'done');
  const m = C.blank(); m.anesthesia.agent = 'lidocaine'; assert.equal(C.stepStatus(m, 'anesthesia'), 'todo');
  m.anesthesia.carts = 2; assert.equal(C.stepStatus(m, 'anesthesia'), 'done');
  const x = C.blank(); x.bp.sys = '70'; x.bp.dia = '90'; assert.equal(C.stepStatus(x, 'bp'), 'todo');
});

test('prefill: arma «did» con materiales e indicaciones y usa type none sin anestesia', () => {
  const s = C.blank();
  s.allergies.done = true; s.site.tooth = '36'; s.site.confirmed = true; s.site.at = '2026-12-05T10:00:00.000Z';
  s.bp.sys = '120'; s.bp.dia = '80';
  s.anesthesia.agent = 'articaine'; s.anesthesia.carts = 2; s.anesthesia.at = '2026-12-05T10:01:00.000Z';
  s.did.text = 'Apertura cameral'; s.materials.text = 'Resina A2'; s.instructions.text = 'No comer 2 horas';
  assert.deepEqual(C.prefill(s), { type: 'anesthesia', tooth: '36', siteConfirmed: true, siteAt: '2026-12-05T10:00:00.000Z', allergiesReviewed: true,
    systolic: '120', diastolic: '80', agent: 'articaine', cartridges: 2, anesthesiaAt: '2026-12-05T10:01:00.000Z',
    did: 'Apertura cameral\nMateriales: Resina A2\nIndicaciones: No comer 2 horas' });
  s.anesthesia = { agent: '', carts: null, none: true, at: 'x', proposed: false };
  const p = C.prefill(s);
  assert.equal(p.type, 'none'); assert.equal(p.agent, undefined); assert.equal(p.cartridges, undefined);
  // Sin confirmar el sitio, no se manda como confirmado.
  s.site.confirmed = false; s.allergies.done = false;
  const q = C.prefill(s); assert.equal(q.siteConfirmed, false); assert.equal(q.siteAt, undefined); assert.equal(q.allergiesReviewed, false);
});

test('revisión estática: sin innerHTML, copias idénticas, versiones y prefill ignorado con nota', () => {
  const js = read('smyl-protocol-checklist.js');
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|outerHTML/);
  assert.doesNotMatch(js, /localStorage|sessionStorage/);
  assert.doesNotMatch(read('smyl-protocol-checklist.css'), /font-size\s*:\s*(?:[0-9]|1[01])(?:\.\d+)?px/, 'sin microtexto');
  for (const f of ['smyl-protocol-checklist.js', 'smyl-protocol-checklist.css', 'smyl-procedure-safety.js', 'smyl-patient-360.js', 'app.html', 'sw.js']) assert.equal(read(f), read('mobile/www/' + f), f);
  const ps = read('smyl-procedure-safety.js');
  assert.match(ps, /var pf = !o\.note && o\.prefill && typeof o\.prefill === 'object' \? o\.prefill : null;/);
  for (const f of ['app.html', 'sw.js']) {
    const t = read(f);
    assertAssetVersionAtLeast(t, 'smyl-protocol-checklist.js', 1, f); assertAssetVersionAtLeast(t, 'smyl-protocol-checklist.css', 1, f);
    assertAssetVersionAtLeast(t, 'smyl-procedure-safety.js', 10, f); assertAssetVersionAtLeast(t, 'smyl-patient-360.js', 63, f);
  }
  assert.match(read('sw.js'), /-protocolo-consulta-v1-entrevista-urgencia-v1-entrevista-etapas-v1';/);
  const p360 = read('smyl-patient-360.js');
  assert.match(p360, /data-p360-protocol/); assert.match(p360, /SmylProtocolChecklist\.mount/); assert.match(p360, /s\.protocol/);
});

const chromium = (() => { try { return require('playwright').chromium; } catch { return null; } })();

test('en pantalla: tocar pasos avanza, MILA propone y «Revisar y guardar» abre el registro prellenado', { skip: !chromium && 'Playwright no está instalado' }, async () => {
  const browser = await chromium.launch(); const page = await browser.newPage({ viewport: { width: 390, height: 800 } }); page.setDefaultTimeout(5000);
  try {
    await page.setContent('<div id="host"></div>');
    await page.addScriptTag({ content: read('smyl-procedure-safety.js') });
    await page.addScriptTag({ content: read('smyl-protocol-checklist.js') });
    await page.addStyleTag({ content: read('smyl-protocol-checklist.css') });
    const out = await page.evaluate(async () => {
      const calls = []; let saved = null, appt = null, scheduled = 0;
      const host = document.getElementById('host');
      const api = window.SmylProtocolChecklist.mount(host, { patient: 'p1', tenant: 't1', safety: () => ({ allergyText: 'Sin alergias referidas' }),
        openProcedure: (prefill, done) => { calls.push(prefill); saved = done; }, onSchedule: () => { scheduled++; appt = 'mar 9 dic'; },
        nextAppointment: () => appt, state: undefined, onChange: () => {} });
      const q = (s) => host.querySelector(s), row = (k) => q('[data-step="' + k + '"]');
      const count = () => q('.pc-count').textContent, fire = (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); };
      const r = { start: count(), allergyText: row('allergies').textContent.includes('Sin alergias referidas') };
      row('allergies').querySelector('button.pc-step-btn').click(); r.afterAllergy = count();
      const nums = row('bp').querySelectorAll('input'); fire(nums[0], '80'); fire(nums[1], '120');
      r.bpError = row('bp').querySelector('.pc-err').textContent; fire(nums[0], '120'); fire(nums[1], '80'); r.afterBp = count();
      fire(row('site').querySelector('input'), '19'); r.siteError = row('site').querySelector('.pc-err').textContent;
      fire(row('site').querySelector('input'), '36'); row('site').querySelector('button.pc-step-btn').click(); r.afterSite = count();
      row('anesthesia').querySelectorAll('.pc-chip')[1].click(); row('anesthesia').querySelector('[aria-label="Más cartuchos"]').click();
      r.carts = q('[data-pc-carts]').textContent; r.afterAnesthesia = count();
      fire(row('did').querySelector('textarea'), 'Apertura cameral');
      fire(row('materials').querySelector('input'), 'Resina A2');
      row('instructions').querySelector('.pc-na').click(); r.afterNa = count();
      row('next').querySelector('button.pc-step-btn').click(); r.scheduled = scheduled; r.afterNext = count();
      r.nextShown = row('next').textContent.includes('mar 9 dic');
      r.noHScroll = document.documentElement.scrollWidth <= 390;
      r.minButton = Math.min(...[...host.querySelectorAll('button')].filter((b) => b.offsetParent).map((b) => b.getBoundingClientRect().height));
      row('save').querySelector('.pc-save').click(); r.prefill = calls[0];
      // MILA: dictado en una lista nueva
      host.replaceChildren(); const api2 = window.SmylProtocolChecklist.mount(host, { patient: 'p1', onChange: () => {} });
      api2.receive('presión 130/85 pieza 46 lidocaína dos cartuchos');
      r.proposed = [...host.querySelectorAll('.pc-row[data-state=proposed]')].map((e) => e.dataset.step);
      r.milaCount = host.querySelector('.pc-count').textContent; r.said = host.querySelector('.pc-mila').textContent.includes('Tú dijiste') && host.querySelector('.pc-mila').textContent.includes('Lo que anoté');
      host.querySelector('[data-step="bp"] .pc-box').click(); r.afterConfirm = host.querySelector('.pc-count').textContent;
      r.allergyTouched = host.querySelector('[data-step="allergies"]').dataset.state;
      saved && saved(); r.afterSave = host.textContent.includes('Guardado. Revisa y firma la nota en «Por terminar».');
      return r;
    });
    assert.equal(out.start, '0 de 8 pasos'); assert.ok(out.allergyText);
    assert.equal(out.afterAllergy, '1 de 8 pasos');
    assert.match(out.bpError, /la sistólica debe ser mayor/); assert.equal(out.afterBp, '2 de 8 pasos');
    assert.match(out.siteError, /piezas válidas/); assert.equal(out.afterSite, '3 de 8 pasos');
    assert.equal(out.carts, '2'); assert.equal(out.afterAnesthesia, '4 de 8 pasos');
    assert.equal(out.afterNa, '7 de 8 pasos');
    assert.equal(out.scheduled, 1); assert.equal(out.afterNext, '8 de 8 pasos'); assert.ok(out.nextShown);
    assert.ok(out.noHScroll, 'sin scroll horizontal a 390 px'); assert.ok(out.minButton >= 44, 'botones de 44 px: ' + out.minButton);
    assert.equal(out.prefill.type, 'anesthesia'); assert.equal(out.prefill.tooth, '36'); assert.equal(out.prefill.siteConfirmed, true);
    assert.equal(out.prefill.agent, 'articaine'); assert.equal(out.prefill.cartridges, 2); assert.equal(out.prefill.systolic, '120');
    assert.equal(out.prefill.did, 'Apertura cameral\nMateriales: Resina A2'); assert.equal(out.prefill.allergiesReviewed, true);
    assert.deepEqual(out.proposed, ['bp', 'site', 'anesthesia', 'did']); assert.equal(out.milaCount, '0 de 8 pasos'); assert.ok(out.said);
    assert.equal(out.afterConfirm, '1 de 8 pasos'); assert.equal(out.allergyTouched, 'todo'); assert.ok(out.afterSave);
  } finally { await browser.close(); }
});

test('el diálogo existente aplica el prellenado y lo ignora si se retoma una nota', { skip: !chromium && 'Playwright no está instalado' }, async () => {
  const browser = await chromium.launch(); const page = await browser.newPage(); page.setDefaultTimeout(5000);
  try {
    await page.setContent('<div id="host"></div>');
    await page.addScriptTag({ content: read('smyl-procedure-safety.js') });
    const out = await page.evaluate(() => {
      window.sb = { from: () => { const q = { select: () => q, eq: () => q, order: () => q, limit: () => q, maybeSingle: async () => ({ data: null }), then: (f) => f({ data: [] }) }; return q; }, rpc: async () => ({ data: null, error: null }), auth: { getUser: async () => ({ data: {} }) } };
      const pre = { type: 'none', tooth: '36', siteConfirmed: true, siteAt: '2026-12-05T10:00:00.000Z', allergiesReviewed: true, systolic: 120, diastolic: 80, did: 'Texto\nMateriales: x' };
      window.SmylProcedureSafety.open({ tenant: 't', patient: 'p', patientName: 'Paciente de prueba', prefill: pre });
      const d = document.querySelector('dialog.ps-dialog'), g = (n) => d.querySelector('[data-ps="' + n + '"]');
      const a = { tooth: g('tooth').value, site: g('site').checked, allergy: g('allergy').checked, sys: g('sys').value, dia: g('dia').value, did: g('did').value, none: d.querySelector('[data-ps-type="none"]').getAttribute('aria-pressed') };
      d.close();
      window.SmylProcedureSafety.open({ tenant: 't', patient: 'p', prefill: pre, note: { id: 'n1', revision: 1, document: { plan: 'plan previo', procedure: { type: 'anesthesia', site: { tooth: '16' }, checks: {} } } } });
      const d2 = [...document.querySelectorAll('dialog.ps-dialog')].pop(), g2 = (n) => d2.querySelector('[data-ps="' + n + '"]');
      const b = { tooth: g2('tooth').value, site: g2('site').checked, did: g2('did').value };
      d2.close(); return { a, b };
    });
    assert.deepEqual(out.a, { tooth: '36', site: true, allergy: true, sys: '120', dia: '80', did: 'Texto\nMateriales: x', none: 'true' });
    assert.deepEqual(out.b, { tooth: '16', site: false, did: 'plan previo' });
  } finally { await browser.close(); }
});
