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
  const mine = C.blank(); mine.bp.sys = '110'; mine.bp.dia = '70'; mine.site.tooth = '16'; mine.proc.id = 'otro'; mine.proc.auto = false; mine.proc.values.que = 'Mi texto';
  const r2 = C.applyDictation(mine, C.parseDictation('Presión 140/90 pieza 36 hice una endodoncia'));
  assert.equal(r2.state.bp.sys, '110'); assert.equal(r2.state.site.tooth, '16'); assert.equal(r2.state.proc.values.que, 'Mi texto', 'lo que escribió el doctor no se pisa'); assert.match(r2.state.did.text, /^Mi texto\./);
  assert.deepEqual(r2.skipped.map((x) => x.key).sort(), ['bp', 'did', 'site']);
  assert.match(r2.skipped.find((x) => x.key === 'bp').text, /^No cambié la presión: ya lo habías escrito/);
  assert.equal(C.stepStatus(r2.state, 'bp'), 'done');
  // El original no se modifica y varios dictados concatenan «did».
  assert.equal(mine.site.tooth, '16');
  const a = C.applyDictation(C.blank(), { did: 'Primero.' }).state, b = C.applyDictation(a, { did: 'Segundo.' }).state;
  assert.equal(b.did.text, 'Primero. Segundo.');
});

test('progress: cuentan los seis pasos a la vista; propuesto no cuenta, «Sin material» sí, y lo de «Más» no cuenta', () => {
  const b = C.blank();
  assert.deepEqual(C.progress(b), { done: 0, total: 6 });
  assert.deepEqual(C.STEPS.filter((x) => x.main).map((x) => x.key), ['services', 'allergies', 'site', 'anesthesia', 'did', 'materials']);
  const p = C.applyDictation(b, C.parseDictation('presión 120/80 pieza 36 lidocaína 2 cartuchos hice una resina')).state;
  assert.equal(C.progress(p).done, 0);
  p.bp.proposed = false;
  assert.equal(C.stepStatus(p, 'bp'), 'done');
  assert.equal(C.progress(p).done, 0, 'la presión es opcional y no suma');
  p.materials.na = true; p.instructions.na = true; p.next.na = true;
  assert.equal(C.progress(p).done, 1);
  p.allergies.done = true;
  assert.equal(C.progress(p).done, 2);
  // Material: elegido del inventario o anotado también cuenta.
  const mi = C.blank(); mi.materials.items = [{ item_id: 'i1', name: 'Resina A2', qty: 1, cap: 5 }]; assert.equal(C.stepStatus(mi, 'materials'), 'done');
  const mt = C.blank(); mt.materials.text = 'ionómero'; assert.equal(C.stepStatus(mt, 'materials'), 'done');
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
  s.proc.id = 'otro'; s.proc.auto = false; s.proc.values.que = 'Apertura cameral'; s.materials.text = 'Resina A2'; s.instructions.text = 'No comer 2 horas';
  assert.deepEqual(C.prefill(s), { type: 'anesthesia', tooth: '36', siteConfirmed: true, siteAt: '2026-12-05T10:00:00.000Z', allergiesReviewed: true,
    systolic: '120', diastolic: '80', agent: 'articaine', cartridges: 2, anesthesiaAt: '2026-12-05T10:01:00.000Z',
    did: 'Apertura cameral. Pieza o zona: 36. Anestesia articaína 4% × 2 cartuchos.\nMateriales: Resina A2\nIndicaciones: No comer 2 horas' });
  // Material elegido del inventario viaja como texto en la nota, junto a lo anotado; «Sin material» no escribe nada.
  s.materials.items = [{ item_id: 'i1', name: 'Resina A2', qty: 1, cap: 5 }, { item_id: 'i2', name: 'Ionómero', qty: 2, cap: 5 }];
  assert.equal(C.prefill(s).did, 'Apertura cameral. Pieza o zona: 36. Anestesia articaína 4% × 2 cartuchos.\nMateriales: Resina A2 ×1, Ionómero ×2, Resina A2\nIndicaciones: No comer 2 horas');
  s.materials.na = true; assert.equal(C.prefill(s).did, 'Apertura cameral. Pieza o zona: 36. Anestesia articaína 4% × 2 cartuchos.\nIndicaciones: No comer 2 horas'); s.materials.na = false; s.materials.items = [];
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
  for (const f of ['smyl-consulta-plantillas.js', 'smyl-protocol-checklist.js', 'smyl-protocol-checklist.css', 'smyl-procedure-safety.js', 'smyl-patient-360.js', 'app.html', 'sw.js']) assert.equal(read(f), read('mobile/www/' + f), f);
  const ps = read('smyl-procedure-safety.js');
  assert.match(ps, /var pf = !o\.note && o\.prefill && typeof o\.prefill === 'object' \? o\.prefill : null;/);
  for (const f of ['app.html', 'sw.js']) {
    const t = read(f);
    assertAssetVersionAtLeast(t, 'smyl-protocol-checklist.js', 4, f); assertAssetVersionAtLeast(t, 'smyl-protocol-checklist.css', 4, f); assertAssetVersionAtLeast(t, 'smyl-consulta-plantillas.js', 1, f);
    assertAssetVersionAtLeast(t, 'smyl-procedure-safety.js', 10, f); assertAssetVersionAtLeast(t, 'smyl-patient-360.js', 66, f);
  }
  assert.match(read('sw.js'), /-protocolo-consulta-v1/); assert.match(read('sw.js'), /-protocolo-compacto-v1-mi-consulta-hoy-v1-protocolo-servicio-cuenta-v1(?:-[a-z0-9]+)*';/);
  const p360 = read('smyl-patient-360.js');
  assert.match(p360, /data-p360-protocol/); assert.match(p360, /SmylProtocolChecklist\.mount/); assert.match(p360, /s\.protocol/);
});

const chromium = (() => { try { return require('playwright').chromium; } catch { return null; } })();

test('en pantalla: tocar los espacios llena la nota, MILA propone y «Guardar borrador» guarda sin ventana con lo mismo que se lee', { skip: !chromium && 'Playwright no está instalado' }, async () => {
  const browser = await chromium.launch(); const page = await browser.newPage({ viewport: { width: 390, height: 800 } }); page.setDefaultTimeout(5000);
  try {
    await page.setContent('<div id="host"></div>');
    await page.addScriptTag({ content: read('smyl-procedure-safety.js') });
    await page.addScriptTag({ content: read('smyl-tooth-map.js') });
    await page.addScriptTag({ content: read('smyl-consulta-plantillas.js') });
    await page.addScriptTag({ content: read('smyl-protocol-checklist.js') });
    await page.addStyleTag({ content: read('smyl-protocol-checklist.css') });
    await page.evaluate(() => {
      window.__saves = []; window.__sched = 0; window.__appt = null;
      window.SmylProtocolChecklist.mount(document.getElementById('host'), { patient: 'p1', tenant: 't1', safety: () => ({ allergyText: 'Sin alergias referidas', tone: 'clear' }),
        patientLine: () => ({ name: 'Paciente de prueba', birth: '1990-01-15', when: '10:30 a. m.' }),
        saveNote: (values, flags, opts) => { window.__saves.push({ values, flags, opts }); return Promise.resolve({ noteId: flags.noteId, revision: 1 }); },
        onSchedule: () => { window.__sched++; window.__appt = 'mar 9 dic'; }, nextAppointment: () => window.__appt,
        state: Object.assign(window.SmylProtocolChecklist.blank(), { service: { items: [{ id: 's1', name: 'Resina' }], seeded: true, proposed: false, kit: {} } }), onChange: () => {} });
    });
    const paper = () => page.$eval('.nt-paper', (e) => e.innerText.replace(/\s+/g, ' ').trim());
    const pick = async (blank, option) => { await page.click(`[data-blank="${blank}"]`); await page.click(`.nt-opt:text-is("${option}")`); };
    assert.match(await page.textContent('.nt-h'), /^Restauración con resina/, 'el servicio «Resina» da el formato de resina');
    assert.match(await page.textContent('.pc-allergy'), /Sin alergias referidas/);
    assert.equal(await page.locator('.pc-bar, .pc-count, .pc-box').count(), 0, 'sin barra, círculos ni «N de 6 pasos»');
    assert.match(await page.textContent('.pc-missing'), /^Falta: .*pieza/);
    // Pieza y caras en una ventana con odontograma.
    await page.click('[data-blank="teeth"]'); await page.click('.pc-map [data-tooth="36"]');
    await page.click('.pc-surf-b:text-is("O")'); await page.click('.pc-surf-b:text-is("D")'); await page.keyboard.press('Escape');
    // Anestesia: agente y cartuchos.
    await page.click('[data-blank="agent"]'); await page.click('.nt-opt:text-is("Articaína 4%")'); await page.click('[aria-label="Más cartuchos"]');
    assert.equal(await page.textContent('[data-pc-carts]'), '2'); await page.keyboard.press('Escape');
    await pick('technique', 'Infiltrativa');
    await pick('aislamiento', 'Absoluto'); await pick('color', 'A2');
    await page.click('.nt-opt-chip[data-add="Comentario"]'); await page.fill('.nt-pop textarea', 'Sin molestias'); await page.click('.nt-done');
    const texto = await paper();
    assert.match(texto, /^Restauración con resina · pieza 36 caras O-D\. Anestesia articaína 4% × 2 cartuchos, técnica infiltrativa\. Aislamiento absoluto\./);
    assert.match(texto, /Color A2\./); assert.match(texto, /Observaciones: Sin molestias\.$/);
    // Material sin inventario: aviso y campo de texto. Próxima cita: se agenda desde la tarjeta.
    assert.match(await page.textContent('.nt-close'), /Sin acceso a inventario: el material se anota pero no se descuenta/);
    await page.click('.pc-add-mat'); await page.fill('[data-step=materials] input.pc-input', 'Resina A2'); await page.click('.nt-sheet-done');
    await page.click('[data-step=next] button'); assert.equal(await page.evaluate(() => window.__sched), 1);
    await page.waitForFunction(() => document.querySelector('[data-step=next]').textContent.includes('mar 9 dic'));
    assert.equal(await page.textContent('.pc-missing'), 'Todo listo para firmar');
    const medidas = await page.evaluate(() => ({ sinScroll: document.documentElement.scrollWidth <= 390, minBtn: Math.min(...[...document.querySelectorAll('.pc-wrap button')].filter((b) => b.offsetParent).map((b) => b.getBoundingClientRect().height)) }));
    assert.ok(medidas.sinScroll, 'sin scroll horizontal a 390 px'); assert.ok(medidas.minBtn >= 44, 'botones de 44 px: ' + medidas.minBtn);
    // «Guardar borrador»: sin ventana, sin firmar, y lo que viaja es EXACTAMENTE lo que se lee.
    await page.click('.pc-draft');
    await page.waitForFunction(() => window.__saves.length === 1 && document.body.textContent.includes('Nota guardada'));
    const g = await page.evaluate(() => window.__saves[0]);
    assert.equal(g.flags.complete, false); assert.equal(g.flags.silent, true);
    assert.equal(g.values.type, 'anesthesia'); assert.equal(g.values.tooth, '36'); assert.equal(g.values.agent, 'articaine'); assert.equal(g.values.cartridges, 2);
    assert.equal(g.values.siteConfirmed, false, 'un borrador no confirma el sitio'); assert.equal(g.values.allergiesReviewed, false);
    assert.equal(g.values.did.split('\nServicios:')[0], 'Restauración con resina · pieza 36 caras O-D. Anestesia articaína 4% × 2 cartuchos, técnica infiltrativa. Aislamiento absoluto. Color A2. Observaciones: Sin molestias.', 'se guarda lo leído, sin los espacios opcionales que quedaron vacíos');
    assert.match(g.values.did, /\nServicios: Resina\nMateriales: Resina A2$/);
    assert.match(await page.textContent('.pc-wrap'), /Nota guardada.*Revisa y firma la nota en «Por terminar»/);
    // MILA: dictado en una consulta nueva (todo propuesto, nada confirmado).
    const out = await page.evaluate(() => {
      const host = document.getElementById('host'); host.replaceChildren();
      const api = window.SmylProtocolChecklist.mount(host, { patient: 'p1', onChange: () => {} }); api.receive('presión 130/85 pieza 46 lidocaína dos cartuchos');
      const s = api.state();
      return { said: host.querySelector('.pc-mila').textContent.includes('Tú dijiste') && host.querySelector('.pc-mila').textContent.includes('Lo que anoté'),
        site: s.site.tooth, confirmed: s.site.confirmed, allergies: s.allergies.done, prop: [s.site.proposed, s.anesthesia.proposed, s.bp.proposed],
        marked: host.querySelectorAll('.nt-bl.is-proposed').length };
    });
    assert.ok(out.said); assert.equal(out.site, '46'); assert.equal(out.confirmed, false); assert.equal(out.allergies, false); assert.deepEqual(out.prop, [true, true, true]);
    assert.ok(out.marked >= 1, 'lo propuesto por MILA se ve distinto hasta que el doctor lo toca o lo confirma al firmar');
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
