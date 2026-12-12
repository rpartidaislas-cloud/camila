// Fase 2 · «la cita llega prellenada»: el servicio de la cita llega elegido, «lo de siempre» del servicio llena lo vacío de la nota
// y la próxima cita sale sugerida. Pantalla con datos sintéticos (tests/fixtures/smyl-consulta-procedimiento-preview.html).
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

async function abrir(browser, query, width = 1100) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 1 }); page.setDefaultTimeout(5000);
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(FIXTURE + '?' + query); await page.waitForSelector('.pc-wrap'); await page.waitForTimeout(200);
  return { page, errs };
}
const proc = (page) => page.evaluate(() => { const p = window.__api.state().proc; return { id: p.id, auto: p.auto, values: p.values, defaultsFrom: p.defaultsFrom, defaults: p.defaults }; });
const defLine = (page) => page.$eval('.nt-defaults', (e) => ({ hidden: e.hidden, text: e.textContent }));
const pick = async (page, blank, option) => { await page.click(`[data-blank="${blank}"]`); await page.click(`.nt-opt:text-is("${option}")`); };
// «Antes»: la casilla de seguridad (paciente, sitio y alergias).
const confirmarAntes = async (page) => { await page.click('[data-stage="1"]'); await page.check('.nt-safety input[type=checkbox]'); };
const con = (fn) => async () => { const browser = await chromium.launch(); try { await fn(browser); } finally { await browser.close(); } };

test('el servicio de la cita llega elegido: sin «Confirmar servicio», y al firmar queda por cobrar', { skip }, con(async (browser) => {
  const { page, errs } = await abrir(browser, 'auto=1&servicio=' + encodeURIComponent('Limpieza dental'));
  assert.equal(await page.locator('[data-step=services] .pc-accept:visible').count(), 0, 'no hay botón «Confirmar servicio»');
  assert.equal(await page.getAttribute('[data-step=services]', 'data-state'), 'done');
  assert.equal(await page.evaluate(() => window.__api.state().service.proposed), false);
  assert.doesNotMatch(await page.innerText('.pc-wrap'), /Confirmar servicio|Tomado de la cita/);
  assert.doesNotMatch(await page.textContent('.pc-missing'), /confirmar el servicio/);
  await page.click('[data-stage="2"]'); await pick(page, 'placa', 'Moderada');
  assert.match(await page.textContent('.pc-missing'), /^Falta 1: confirmar paciente, sitio y alergias$/);
  await confirmarAntes(page);
  assert.match(await page.textContent('.pc-missing'), /^✓ Listo para firmar/);
  await page.click('.pc-save'); await page.waitForSelector('.nt-sign:visible');
  assert.equal(await page.textContent('[data-pc-cuenta]'), 'Al firmar queda por cobrar: Limpieza dental');
  assert.match(await page.textContent('.nt-sign'), /Queda por cobrar: Limpieza dental/);
  assert.doesNotMatch(await page.textContent('.pc-msg'), /Confirma el servicio/);
  assert.deepEqual(errs, []);
}));

test('«lo de siempre»: llena solo lo vacío con opciones válidas, dice de qué servicio viene y cuenta como lleno', { skip }, con(async (browser) => {
  const { page, errs } = await abrir(browser, 'defaults=1&auto=1&servicio=' + encodeURIComponent('Limpieza dental'));
  const p = await proc(page);
  assert.deepEqual(p.values, { placa: 'Moderada', sarro: 'Supragingival', hizo: ['Ultrasonido', 'Pulido'] }, 'opciones inválidas, claves ajenas y observaciones se ignoran');
  assert.equal(p.defaultsFrom, 's1'); assert.deepEqual(Object.keys(p.defaults).sort(), ['hizo', 'placa', 'sarro']);
  assert.deepEqual(await defLine(page), { hidden: false, text: 'Con lo de siempre de Limpieza dental: revisa lo marcado' });
  assert.match(await page.textContent('.pc-missing'), /^Falta 1: confirmar paciente, sitio y alergias$/, 'lo prellenado cuenta como lleno: solo falta la seguridad');
  assert.equal(await page.evaluate(() => document.querySelector('.nt-live').dataset.view), '1', 'abre en «Antes»: la seguridad va primero');
  await confirmarAntes(page);
  assert.match(await page.textContent('.pc-missing'), /^✓ Listo para firmar/);
  // Cada dato prellenado queda marcado «por revisar» (como lo de MILA) y la hoja de firma lo nombra.
  assert.deepEqual(await page.$$eval('.nt-paper .nt-bl.is-proposed', (bs) => bs.map((b) => b.getAttribute('data-blank')).sort()), ['hizo', 'placa', 'sarro']);
  await page.click('.pc-save'); await page.waitForSelector('.nt-sign:visible');
  assert.equal(await page.textContent('.nt-sign .nt-check b'), 'Revisé lo que propuso MILA o lo de siempre');
  assert.match(await page.textContent('.nt-sign .nt-check small'), /lo de siempre prellenado \(marcado en la nota\)$/);
  // Sin marcar la revisión no se firma.
  await page.click('.pc-sign-go'); assert.match(await page.textContent('.nt-sign .pc-err'), /Revisé lo que propuso MILA o lo de siempre/);
  assert.equal(await page.evaluate(() => (window.__saves || []).length), 0);
  // Confirmar la casilla de revisión lo da por revisado.
  await page.check('.nt-sign input[type=checkbox]');
  assert.equal(await page.locator('.nt-paper .nt-bl.is-proposed').count(), 0);
  assert.deepEqual(await defLine(page), { hidden: false, text: 'Con lo de siempre de Limpieza dental' });
  // Desmarcarla devuelve lo prellenado a «por revisar» (no se puede firmar sin volver a marcarla).
  await page.uncheck('.nt-sign input[type=checkbox]');
  assert.equal(await page.locator('.nt-paper .nt-bl.is-proposed').count(), 3, 'desmarcar deshace la revisión');
  assert.equal(await page.isVisible('.nt-sign .nt-check'), true, 'y la casilla sigue a la vista');
  await page.click('.pc-sign-go'); assert.equal(await page.evaluate(() => (window.__saves || []).length), 0);
  await page.keyboard.press('Escape');
  const nota = await page.$eval('.nt-paper', (e) => e.innerText.replace(/\s+/g, ' '));
  assert.match(nota, /Placa moderada, sarro supragingival/); assert.match(nota, /ultrasonido y pulido/);
  // Anestesia, pieza/zona y observaciones no se tocan.
  const s = await page.evaluate(() => { const st = window.__api.state(); return { anes: st.anesthesia, tooth: st.site.tooth, obs: st.proc.values.observaciones }; });
  assert.deepEqual([s.anes.agent, s.anes.none, s.anes.carts, s.tooth, s.obs], ['', false, null, 'Boca completa', undefined]);
  assert.equal(await page.evaluate(() => window.__selects[0]), 'id,name,active,category,consulta_tipo,en_consulta,consulta_defaults,next_visit_days');
  // Una sola vez por servicio: lo que el doctor cambia después no se vuelve a pisar.
  await page.click('[data-stage="2"]'); await pick(page, 'placa', 'Abundante');
  assert.equal((await proc(page)).values.placa, 'Abundante');
  assert.equal(await page.locator('.nt-paper .nt-bl.is-proposed[data-blank="placa"]').count(), 0, 'lo que el doctor cambió ya no se marca');
  await page.evaluate(() => window.__api.receive('hecho'));
  assert.equal((await proc(page)).values.placa, 'Abundante');
  assert.deepEqual(errs, []);
}));

test('«lo de siempre» no pisa lo que ya había (doctor o MILA) y sin defaults no hay línea', { skip }, con(async (browser) => {
  let { page, errs } = await abrir(browser, 'defaults=1&valores=1&servicio=' + encodeURIComponent('Limpieza dental'));
  let p = await proc(page);
  assert.equal(p.values.placa, 'Escasa', 'lo que ya estaba puesto se queda'); assert.equal(p.values.sarro, 'Supragingival'); assert.deepEqual(Object.keys(p.defaults).sort(), ['hizo', 'sarro']);
  assert.equal((await defLine(page)).hidden, false); assert.deepEqual(errs, []);
  await page.close();
  ({ page, errs } = await abrir(browser, 'servicio=' + encodeURIComponent('Limpieza dental')));
  p = await proc(page);
  assert.deepEqual(p.values, {}); assert.equal(p.defaultsFrom, 's1'); assert.deepEqual(await defLine(page), { hidden: true, text: '' });
  assert.deepEqual(errs, []);
}));

test('cambiar de servicio: lo de siempre del anterior que no se tocó se quita, lo tocado pasa a Observaciones y se aplica lo del nuevo', { skip }, con(async (browser) => {
  const { page, errs } = await abrir(browser, 'defaults=1&servicio=' + encodeURIComponent('Limpieza dental'));
  await page.click('[data-stage="2"]'); await pick(page, 'placa', 'Abundante');   // el doctor tocó «Placa»
  await page.click('[data-stage="1"]'); await page.click('.pc-svc-chip'); await page.click('.nt-svc-change'); await page.click('.nt-svc-opt:has(.nt-opt-n:text-is("Resina clase II"))'); await page.waitForTimeout(150);
  const p = await proc(page);
  assert.equal(p.id, 'resina'); assert.equal(p.defaultsFrom, 's3');
  assert.equal(p.values.aislamiento, 'Absoluto'); assert.equal(p.values.color, 'A2');
  assert.match(p.values.observaciones, /Placa: Abundante/, 'lo que tocó el doctor no se pierde');
  assert.doesNotMatch(p.values.observaciones, /Sarro|Moderada|Ultrasonido/, 'lo de siempre que nadie tocó no pasa a Observaciones');
  assert.match((await defLine(page)).text, /^Con lo de siempre de Resina clase II/);
  assert.deepEqual(errs, []);
}));

test('sin las columnas nuevas el catálogo se lee como antes: sin «lo de siempre», sin sugerencia y sin errores', { skip }, con(async (browser) => {
  const { page, errs } = await abrir(browser, 'sincolumnas=1&defaults=1&proxima=30&servicio=' + encodeURIComponent('Resina clase II'));
  const sel = await page.evaluate(() => window.__selects);
  assert.deepEqual(sel, ['id,name,active,category,consulta_tipo,en_consulta,consulta_defaults,next_visit_days', 'id,name,active,category,consulta_tipo,en_consulta'], 'degrada a la lectura anterior');
  assert.equal((await proc(page)).id, 'resina', 'el catálogo sí cargó: el formato sigue al servicio');
  assert.deepEqual((await proc(page)).values, {}); assert.equal((await defLine(page)).hidden, true);
  assert.equal(await page.textContent('[data-step=next] .pc-dat'), 'Sin cita próxima');
  assert.deepEqual(errs, []);
}));

test('próxima cita sugerida: fecha larga y cada cuánto; «Agendar» manda preferredStart (hoy + N días a la hora de la cita) y el servicio', { skip }, con(async (browser) => {
  let { page, errs } = await abrir(browser, 'proxima=30&hora=14:30&servicio=' + encodeURIComponent('Limpieza dental'));
  const esperado = await page.evaluate(() => { const n = new Date(), d = new Date(n.getFullYear(), n.getMonth(), n.getDate() + 30, 14, 30, 0, 0); return { iso: d.toISOString(), largo: d.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) }; });
  assert.equal(await page.textContent('[data-step=next] .pc-dat'), 'Sugerida: ' + esperado.largo + ' · en 1 mes');
  assert.equal(await page.getAttribute('[data-step=next]', 'data-state'), 'todo', 'sugerir no cuenta como cita agendada');
  await page.click('[data-stage="3"]'); await page.click('[data-step=next] button');
  const sched = await page.evaluate(() => window.__sched);
  assert.deepEqual(sched, [{ preferredStart: esperado.iso, serviceId: 's1' }]);
  assert.deepEqual(errs, []);
  await page.close();
  ({ page, errs } = await abrir(browser, 'proxima=45&servicio=' + encodeURIComponent('Limpieza dental')));
  assert.match(await page.textContent('[data-step=next] .pc-dat'), / · en 45 días$/);
  const diez = await page.evaluate(() => { document.querySelector('[data-step=next] button').click(); const o = window.__sched[0], d = new Date(o.preferredStart); return [d.getHours(), d.getMinutes()]; });
  assert.deepEqual(diez, [10, 30], 'la hora de la cita de hoy (10:30 por omisión en el fixture)');
  await page.close();
  for (const [dias, txt] of [[7, '1 semana'], [14, '2 semanas'], [90, '3 meses'], [180, '6 meses'], [365, '1 año']]) {
    ({ page } = await abrir(browser, 'proxima=' + dias)); assert.match(await page.textContent('[data-step=next] .pc-dat'), new RegExp(' · en ' + txt + '$')); await page.close();
  }
}));

test('sin next_visit_days, con otra cita próxima o con «No aplica» no hay sugerencia y «Agendar» sale como siempre', { skip }, con(async (browser) => {
  let { page } = await abrir(browser, 'servicio=' + encodeURIComponent('Limpieza dental'));
  assert.equal(await page.textContent('[data-step=next] .pc-dat'), 'Sin cita próxima');
  await page.click('[data-stage="3"]'); await page.click('[data-step=next] button'); assert.deepEqual(await page.evaluate(() => window.__sched), [null], 'onSchedule() sin datos');
  await page.close();
  ({ page } = await abrir(browser, 'proxima=30&haycita=1'));
  assert.equal(await page.textContent('[data-step=next] .pc-dat'), 'jueves 24 de diciembre');
  await page.click('[data-stage="3"]'); await page.click('[data-step=next] button'); assert.deepEqual(await page.evaluate(() => window.__sched), [null]);
  await page.close();
  ({ page } = await abrir(browser, 'proxima=800'));
  assert.equal(await page.textContent('[data-step=next] .pc-dat'), 'Sin cita próxima', 'fuera de 1–730 se ignora');
  await page.close();
}));

test('los anfitriones reenvían fecha y servicio sin romper a los demás llamadores; los archivos de mobile/www son idénticos', () => {
  const sch = read('smyl-schedule.js'), v3 = read('smyl-professional-v3.js'), p360 = read('smyl-patient-360.js'), cons = read('smyl-consultorio.js');
  assert.match(sch, /forPatient:function\(patientId,preferredStart,opts\)/); assert.match(sch, /openNew\(null,patientId,preferredStart,null,opts\)/);
  assert.match(v3, /function openTask\(type,patientId,preferredStart,opts\)\{if\(type&&patientId\)return runTask\(type,patientId,preferredStart,opts\)/);
  assert.match(v3, /SmylSchedule\.forPatient\(patientId,preferredStart,opts\)/);
  assert.match(p360, /goSchedule=function\(o\)\{/); assert.match(p360, /open\('appointment',s\.patient,o\.preferredStart,\{serviceId:o\.serviceId\|\|'',followUp:true\}\)/); assert.match(p360, /else window\.SmylCareTasks\.open\('appointment',s\.patient\)/);
  assert.match(cons, /S\.forPatient\(patient, o\.preferredStart, \{ serviceId: o\.serviceId \|\| '', followUp: true \}\)/); assert.match(cons, /window\.ir\('agenda'\)/);
  for (const f of ['smyl-protocol-checklist.js', 'smyl-schedule.js', 'smyl-professional-v3.js', 'smyl-patient-360.js', 'smyl-consultorio.js']) assert.equal(read('mobile/www/' + f), read(f), f);
});

test('la próxima cita sugerida abre «Próxima cita» (no «Primera cita del tratamiento»), con fuente manual y el servicio de hoy si sigue activo', () => {
  const sch = readFileSync(new URL('../smyl-schedule.js', import.meta.url), 'utf8');
  assert.match(sch, /followUp=Boolean\(opts&&opts\.followUp&&patientId\)/);
  assert.match(sch, /p_source:patientId&&!followUp&&!proc\?'accepted_proposal':'manual'/);
  assert.match(sch, /request\?'Solicitud de cita':proc\?'Agendar: '\+esc\(proc\.label\):follow\?'Próxima cita':patientId\?'Primera cita del tratamiento':'Nueva cita'/);
  assert.match(sch, /\(follow&&state\.services\.some\(function\(x\)\{return x\.active&&x\.id===follow\.serviceId;\}\)\?follow\.serviceId:''\)/);
  assert.match(readFileSync(new URL('../smyl-consultorio.js', import.meta.url), 'utf8'), /followUp: true \}\)/);
  assert.match(readFileSync(new URL('../smyl-patient-360.js', import.meta.url), 'utf8'), /\{serviceId:o\.serviceId\|\|'',followUp:true\}/);
});
