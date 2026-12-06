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
  s.did.text = 'Apertura cameral'; s.materials.text = 'Resina A2'; s.instructions.text = 'No comer 2 horas';
  assert.deepEqual(C.prefill(s), { type: 'anesthesia', tooth: '36', siteConfirmed: true, siteAt: '2026-12-05T10:00:00.000Z', allergiesReviewed: true,
    systolic: '120', diastolic: '80', agent: 'articaine', cartridges: 2, anesthesiaAt: '2026-12-05T10:01:00.000Z',
    did: 'Apertura cameral\nMateriales: Resina A2\nIndicaciones: No comer 2 horas' });
  // Material elegido del inventario viaja como texto en la nota, junto a lo anotado; «Sin material» no escribe nada.
  s.materials.items = [{ item_id: 'i1', name: 'Resina A2', qty: 1, cap: 5 }, { item_id: 'i2', name: 'Ionómero', qty: 2, cap: 5 }];
  assert.equal(C.prefill(s).did, 'Apertura cameral\nMateriales: Resina A2 ×1, Ionómero ×2, Resina A2\nIndicaciones: No comer 2 horas');
  s.materials.na = true; assert.equal(C.prefill(s).did, 'Apertura cameral\nIndicaciones: No comer 2 horas'); s.materials.na = false; s.materials.items = [];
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

test('en pantalla: tocar opciones llena la nota, MILA propone y «Revisar y guardar» abre el registro prellenado', { skip: !chromium && 'Playwright no está instalado' }, async () => {
  const browser = await chromium.launch(); const page = await browser.newPage({ viewport: { width: 390, height: 800 } }); page.setDefaultTimeout(5000);
  try {
    await page.setContent('<div id="host"></div>');
    await page.addScriptTag({ content: read('smyl-procedure-safety.js') });
    await page.addScriptTag({ content: read('smyl-consulta-plantillas.js') });
    await page.addScriptTag({ content: read('smyl-protocol-checklist.js') });
    await page.addStyleTag({ content: read('smyl-protocol-checklist.css') });
    const out = await page.evaluate(async () => {
      const calls = []; let saved = null, appt = null, scheduled = 0;
      const host = document.getElementById('host');
      const api = window.SmylProtocolChecklist.mount(host, { patient: 'p1', tenant: 't1', safety: () => ({ allergyText: 'Sin alergias referidas', tone: 'clear' }),
        openProcedure: (prefill, done) => { calls.push(prefill); saved = done; }, onSchedule: () => { scheduled++; appt = 'mar 9 dic'; },
        nextAppointment: () => appt, state: Object.assign(window.SmylProtocolChecklist.blank(), { service: { items: [{ id: 's1', name: 'Resina' }], seeded: true, proposed: false, kit: {} } }), onChange: () => {} });
      const q = (s) => host.querySelector(s), row = (k) => q('[data-step="' + k + '"]');
      const fire = (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); };
      const opt = (label) => [...host.querySelectorAll('.pc-opt')].find((b) => b.textContent === label);
      const r = { proc: [...host.querySelectorAll('.pc-segbtn')].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent), allergyText: row('allergies').textContent.includes('Sin alergias referidas'),
        noCounter: !/de 6 pasos/.test(host.textContent) && !host.querySelector('.pc-bar, .pc-count, .pc-box'), mapShown: !!host.querySelector('.pc-map') };
      r.missing0 = q('.pc-missing').textContent;
      row('allergies').querySelector('button.pc-step-btn').click(); r.allergyBtn = row('allergies').querySelector('button.pc-step-btn').textContent;
      const nums = row('bp').querySelectorAll('input'); fire(nums[0], '80'); fire(nums[1], '120');
      r.bpError = row('bp').querySelector('.pc-err').textContent; fire(nums[0], '120'); fire(nums[1], '80'); r.bpSummary = row('bp').querySelector('.pc-dat').textContent;
      fire(row('site').querySelector('input'), '19'); r.siteError = row('site').querySelector('.pc-err').textContent;
      fire(row('site').querySelector('input'), '36'); row('site').querySelector('button.pc-step-btn[aria-pressed]').click(); r.siteDat = row('site').querySelector('.pc-dat').textContent;
      [...host.querySelectorAll('.pc-surf-b')].filter((b) => ['O', 'D'].includes(b.textContent)).forEach((b) => b.click());
      row('anesthesia').querySelectorAll('.pc-chip')[1].click(); row('anesthesia').querySelector('[aria-label="Más cartuchos"]').click();
      r.carts = q('[data-pc-carts]').textContent; r.anesSummary = row('anesthesia').querySelector('.pc-dat').textContent;
      opt('Absoluto').click(); opt('A2').click(); r.pressed = opt('A2').getAttribute('aria-pressed');
      fire(row('did').querySelector('textarea'), 'Sin molestias');
      const paperText = () => [...q('.pc-paper').children].map((e) => e.textContent).join(' '); r.paper = paperText();
      fire(row('materials').querySelector('input'), 'Resina A2'); r.matNotice = row('materials').textContent.includes('Sin acceso a inventario: el material se anota pero no se descuenta');
      q('.pc-more-btn').click(); row('instructions').querySelector('.pc-na').click();
      row('next').querySelector('button.pc-step-btn').click(); r.scheduled = scheduled; r.nextShown = row('next').textContent.includes('mar 9 dic');
      r.missing1 = q('.pc-missing').textContent;
      r.noHScroll = document.documentElement.scrollWidth <= 390;
      r.minButton = Math.min(...[...host.querySelectorAll('button')].filter((b) => b.offsetParent).map((b) => b.getBoundingClientRect().height));
      q('.pc-save').click(); r.prefill = calls[0];
      // nota editada a mano y vuelta al texto automático
      q('.pc-edit-note').click(); fire(q('.pc-note-ta'), 'Texto del doctor'); r.edited = q('.pc-paper').hidden; q('.pc-edit-note').click(); r.editedPaper = paperText();
      q('.pc-save').click(); r.prefillEdited = calls[1].did;
      q('.pc-auto-note').click(); q('.pc-save').click(); r.prefillAuto = calls[2].did;
      // MILA: dictado en una consulta nueva
      host.replaceChildren(); window.SmylProtocolChecklist.mount(host, { patient: 'p1', onChange: () => {} }).receive('presión 130/85 pieza 46 lidocaína dos cartuchos');
      r.proposed = [...host.querySelectorAll('[data-step][data-state=proposed]')].map((e) => e.dataset.step);
      r.moreOpenForProposed = !host.querySelector('.pc-more').hidden; r.said = host.querySelector('.pc-mila').textContent.includes('Tú dijiste') && host.querySelector('.pc-mila').textContent.includes('Lo que anoté');
      host.querySelector('[data-step="bp"] .pc-accept').click(); r.bpAccepted = host.querySelector('[data-step="bp"]').dataset.state;
      r.allergyTouched = host.querySelector('[data-step="allergies"]').dataset.state;
      saved && saved(); await new Promise((ok) => setTimeout(ok, 20)); r.afterSave = host.textContent.includes('Nota guardada') && host.textContent.includes('Revisa y firma la nota en «Por terminar»');
      return r;
    });
    assert.deepEqual(out.proc, ['Resina']); assert.ok(out.allergyText); assert.ok(out.noCounter, 'sin barra, círculos ni «N de 6 pasos»'); assert.ok(out.mapShown, 'una resina muestra el odontograma');
    assert.match(out.missing0, /^Para guardar falta: la pieza, .*la anestesia \(o «Sin anestesia»\), revisar las alergias\.$/);
    assert.equal(out.allergyBtn, '✓ Revisadas hoy');
    assert.match(out.bpError, /la sistólica debe ser mayor/); assert.equal(out.bpSummary, '120/80');
    assert.match(out.siteError, /piezas válidas/); assert.equal(out.siteDat, 'Pieza 36 · confirmada');
    assert.equal(out.carts, '2'); assert.equal(out.anesSummary, 'Articaína 4% ×2'); assert.equal(out.pressed, 'true');
    assert.equal(out.paper, 'Restauración con resina, pieza 36, caras O-D. Anestesia: Articaína 4%, 2 cartuchos. Aislamiento absoluto. Resina color A2. Observaciones: Sin molestias.');
    assert.ok(out.matNotice, 'sin inventario: aviso y campo de texto');
    assert.equal(out.scheduled, 1); assert.ok(out.nextShown);
    assert.equal(out.missing1, 'Todo listo para revisar y guardar.');
    assert.ok(out.noHScroll, 'sin scroll horizontal a 390 px'); assert.ok(out.minButton >= 44, 'botones de 44 px: ' + out.minButton);
    assert.equal(out.prefill.type, 'anesthesia'); assert.equal(out.prefill.tooth, '36'); assert.equal(out.prefill.siteConfirmed, true);
    assert.equal(out.prefill.agent, 'articaine'); assert.equal(out.prefill.cartridges, 2); assert.equal(out.prefill.systolic, '120');
    assert.equal(out.prefill.did, 'Restauración con resina, pieza 36, caras O-D. Anestesia: Articaína 4%, 2 cartuchos. Aislamiento absoluto. Resina color A2. Observaciones: Sin molestias.\nServicios: Resina\nMateriales: Resina A2'); assert.equal(out.prefill.allergiesReviewed, true);
    assert.ok(out.edited); assert.equal(out.editedPaper, 'Texto del doctor'); assert.match(out.prefillEdited, /^Texto del doctor\nServicios: Resina/);
    assert.match(out.prefillAuto, /^Restauración con resina, pieza 36/);
    assert.deepEqual([...out.proposed].sort(), ['anesthesia', 'bp', 'did', 'site']);
    assert.ok(out.moreOpenForProposed, 'lo propuesto en «Más» se muestra abierto'); assert.ok(out.said);
    assert.equal(out.bpAccepted, 'done'); assert.equal(out.allergyTouched, 'todo'); assert.ok(out.afterSave);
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
