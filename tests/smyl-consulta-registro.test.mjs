// Fase C de la tarjeta «Consulta»: registro opcional (inicio/fin/asistente, instrumental estéril y ciclo), lote previsto y atajo al plan.
// Todo es opcional y no bloquea la firma. Pantalla real (fixture sintético). SMYL_MUTATE=<nombre> rompe el código; la prueba debe caer.
// Mutaciones: fin_manual | sin_asistente | nota_inventada | no_congela | sin_lote_previsto | plan_siempre | resumen_sin_registro | ahora_visible | fin_sin_marca | fin_congelado | lote_sin_permiso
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
  // «Firmar nota» ya no pone la hora de fin.
  fin_manual: () => mutate('if (st.reg.start && (!st.reg.end || st.reg.endAuto)) {', 'if (false) {'),
  // La hoja no avisa que el fin lo puso el equipo.
  fin_sin_marca: () => mutate("+ (st.reg.endAuto && st.reg.end ? ' (fin: hora de este equipo al abrir la firma; cámbiala en «Durante» si no es)' : '')", ''),
  // El fin automático de una apertura anterior ya no se actualiza al volver a abrir la firma.
  fin_congelado: () => mutate('if (st.reg.start && (!st.reg.end || st.reg.endAuto)) {', 'if (st.reg.start && !st.reg.end) {'),
  // El lote previsto se pide aunque el usuario no tenga inventario.
  lote_sin_permiso: () => mutate('show = canInv && !m.na', 'show = !m.na'),
  // El asistente no llega al texto de la nota.
  sin_asistente: () => mutate("parts.push('Asistió: '", "parts.push('Asistio: '"),
  // Con la nota base vacía se inventa una nota solo con el registro.
  nota_inventada: () => mutate("if (!base.trim()) return '';", ''),
  // Con la nota guardada el registro sigue editable.
  no_congela: () => mutate('els.regStart.disabled = lk;', 'els.regStart.disabled = false;'),
  // No se muestra el lote previsto.
  sin_lote_previsto: () => mutate('var rows = show && lots ? lotPreview(m.items, lots, todayKey()) : [];', 'var rows = [];'),
  // El botón del plan aparece aunque el anfitrión no sepa abrirlo.
  plan_siempre: () => mutate("if (typeof c.onOpenPlan === 'function') rows.append(planRow());", 'rows.append(planRow());'),
  // El resumen de la firma no muestra el registro.
  resumen_sin_registro: () => mutate("els.sumReg.textContent = (regText(st) || '—')", "els.sumReg.textContent = ('—')"),
  // «Empezar ahora» sigue visible con el inicio ya puesto.
  ahora_visible: () => mutate('els.regNow.hidden = !!r.start;', 'els.regNow.hidden = false;')
};
if (MUTATE) { assert.ok(MUTATIONS[MUTATE], 'mutación desconocida: ' + MUTATE); MUTATIONS[MUTATE](); }

const BASE = 'confirmado=1&auto=1&valores=1&servicio=' + encodeURIComponent('Limpieza dental');
async function abrir(browser, query = '', width = 1100) {
  const page = await browser.newPage({ viewport: { width, height: 900 } }); page.setDefaultTimeout(5000);
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  if (MUTATE) await page.route('**/smyl-protocol-checklist.js', (r) => r.fulfill({ contentType: 'application/javascript', body: source }));
  await page.goto(FIXTURE + '?' + (query || BASE)); await page.waitForSelector('.pc-wrap'); await page.waitForTimeout(100);
  return { page, errs };
}
const etapa = (page, n) => page.click(`[data-stage="${n}"]`);
const reg = (page) => page.evaluate(() => window.__api.state().reg);
const didText = (page) => page.evaluate(() => window.__api.state().did.text);
const HORA = /^\d\d:\d\d$/;
// Seguridad confirmada en «Antes» y «Firmar nota».
const abrirFirma = async (page) => { await etapa(page, 1); await page.check('.nt-safety input[type=checkbox]'); await page.click('.pc-save'); await page.waitForSelector('.nt-sign:visible'); };

test('si el fixture carga la fuente real (sin mutación) las mutaciones son aplicables', () => { assert.ok(source.includes('nt-sterile') && source.includes('sumReg')); });

test('regText y estado viejo: la frase omite lo vacío y un estado sin `reg` no truena', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, BASE + '&sinreg=1');
    const r = await page.evaluate(() => {
      const C = window.SmylProtocolChecklist, mk = (o) => Object.assign({ start: '', end: '', assistant: '', sterile: false, cycle: '' }, o), t = (o) => C.regText({ reg: mk(o) });
      return { vacio: t({}), todo: t({ start: '10:32', end: '11:05', assistant: 'Ana López', sterile: true, cycle: '12' }), solo: t({ sterile: true }), noEster: t({ cycle: '12' }), inicio: t({ start: '10:32' }), asist: t({ assistant: ' Ana ' }), sinReg: C.regText({}), reg: window.__api.state().reg };
    });
    assert.equal(r.vacio, ''); assert.equal(r.sinReg, '');
    assert.equal(r.todo, 'Registro: inicio 10:32, fin 11:05. Asistió: Ana López. Instrumental estéril (ciclo 12).');
    assert.equal(r.solo, 'Instrumental estéril.');
    assert.equal(r.noEster, '', 'con «estéril» apagado no se menciona el instrumental ni el ciclo');
    assert.equal(r.inicio, 'Registro: inicio 10:32.'); assert.equal(r.asist, 'Asistió: Ana.');
    assert.deepEqual(r.reg, { start: '', startAuto: false, end: '', endAuto: false, assistant: '', sterile: false, cycle: '' }, 'el estado viejo se completa con `reg` vacío');
    assert.equal(await page.locator('.nt-reg').count(), 1);
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('Antes: «Instrumental estéril» y ciclo cambian el estado y la nota; no cambian la casilla de seguridad', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser);
    await etapa(page, 1);
    assert.equal(await page.locator('.nt-safety input[type=checkbox]').count(), 1, 'la seguridad sigue con una sola casilla');
    assert.equal(await page.textContent('label.nt-check.nt-sterile'), 'Instrumental estéril');
    assert.equal(await page.getAttribute('.nt-cycle', 'placeholder'), 'Ciclo o paquete (opcional)'); assert.equal(await page.getAttribute('.nt-cycle', 'maxlength'), '40');
    assert.deepEqual(await reg(page), { start: '', startAuto: false, end: '', endAuto: false, assistant: '', sterile: false, cycle: '' });
    await page.check('label.nt-sterile input'); await page.fill('.nt-cycle', '12');
    const r = await reg(page); assert.equal(r.sterile, true); assert.equal(r.cycle, '12');
    assert.match(await didText(page), /Instrumental estéril \(ciclo 12\)\.$/);
    await page.uncheck('label.nt-sterile input');
    assert.doesNotMatch(await didText(page), /estéril|ciclo/i, 'apagada la casilla no se menciona nada');
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('Durante: «Empezar ahora» pone la hora y se oculta; el inicio nunca se llena solo; asistente y fin se anotan', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser);
    await etapa(page, 2);
    assert.equal((await reg(page)).start, '', 'el inicio no se llena solo');
    assert.equal(await page.locator('.nt-reg-now:visible').count(), 1);
    assert.equal(await page.getAttribute('.nt-asst', 'maxlength'), '60'); assert.equal(await page.getAttribute('.nt-asst', 'placeholder'), 'Nombre (opcional)');
    await page.click('.nt-reg-now');
    assert.match((await reg(page)).start, HORA);
    assert.equal(await page.locator('.nt-reg-now:visible').count(), 0, 'con inicio ya no se ofrece «Empezar ahora»');
    assert.equal(await page.inputValue('.nt-reg input[type=time]'), (await reg(page)).start);
    await page.fill('.nt-asst', 'Ana López'); await page.locator('.nt-reg input[type=time]').nth(1).fill('11:05');
    const r = await reg(page); assert.equal(r.assistant, 'Ana López'); assert.equal(r.end, '11:05');
    assert.match(await didText(page), new RegExp('Registro: inicio ' + r.start + ', fin 11:05\\. Asistió: Ana López\\.$'));
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('Firmar nota: con inicio y sin fin se pone la hora de fin antes de la hoja; con fin escrito se respeta; sin inicio no se inventa nada', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    let { page, errs } = await abrir(browser);
    // Inicio 00:00: «ahora» nunca queda antes del inicio, sea la hora que sea.
    await etapa(page, 2); await page.locator('.nt-reg input[type=time]').first().fill('00:00');
    assert.equal((await reg(page)).end, '');
    await abrirFirma(page);
    const r = await reg(page); assert.match(r.end, HORA, 'el fin se puso al abrir la firma'); assert.equal(r.endAuto, true);
    const hoja = await page.$eval('.nt-sum', (e) => e.innerText.replace(/\s+/g, ' '));
    assert.match(hoja, new RegExp('Registro Registro: inicio 00:00, fin ' + r.end));
    assert.match(hoja, /fin: hora de este equipo al abrir la firma; cámbiala en «Durante» si no es/, 'la hoja avisa que el fin lo puso el equipo');
    // «Volver» y abrir de nuevo: un fin automático se recalcula (no se queda en la primera apertura).
    await page.evaluate(() => { window.__api.state().reg.end = '00:00'; });
    await page.click('.nt-sign-foot button:text-is("Volver")'); await page.waitForSelector('.nt-sign', { state: 'hidden' });
    await page.click('.pc-save'); await page.waitForSelector('.nt-sign:visible');
    assert.notEqual((await reg(page)).end, '00:00', 'se recalcula al reabrir');
    // Si la persona escribe el fin, ya no es automático: se respeta y la hoja no lo marca.
    await page.click('.nt-sign-foot button:text-is("Volver")'); await page.waitForSelector('.nt-sign', { state: 'hidden' });
    await etapa(page, 2); await page.locator('.nt-reg input[type=time]').nth(1).fill('00:01');
    assert.equal((await reg(page)).endAuto, false);
    await page.click('.pc-save'); await page.waitForSelector('.nt-sign:visible');
    assert.equal((await reg(page)).end, '00:01');
    assert.doesNotMatch(await page.$eval('.nt-sum', (e) => e.innerText), /hora de este equipo/);
    assert.deepEqual(errs, []); await page.close();
    ({ page, errs } = await abrir(browser));
    await etapa(page, 2); await page.locator('.nt-reg input[type=time]').first().fill('10:32'); await page.locator('.nt-reg input[type=time]').nth(1).fill('10:50');
    await abrirFirma(page); assert.equal((await reg(page)).end, '10:50'); await page.close();
    ({ page, errs } = await abrir(browser));
    // Fase 1: al confirmar la seguridad la hora de inicio se pone sola (startAuto) y al abrir la firma se propone el fin; lo demás sigue vacío.
    await abrirFirma(page); const auto = await reg(page);
    assert.match(auto.start, HORA); assert.equal(auto.startAuto, true); assert.match(auto.end, HORA); assert.equal(auto.endAuto, true);
    assert.deepEqual([auto.assistant, auto.sterile, auto.cycle], ['', false, '']);
    assert.match(await page.$eval('.nt-sum', (e) => e.innerText), /Registro: inicio \d\d:\d\d, fin \d\d:\d\d/, 'con la hora automática el resumen la muestra');
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('la frase de registro llega al texto guardado y al resumen de la firma; sin registro el texto es el de siempre', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    let { page, errs } = await abrir(browser);
    await etapa(page, 1); await page.check('label.nt-sterile input'); await page.fill('.nt-cycle', '12');
    await etapa(page, 2); await page.locator('.nt-reg input[type=time]').first().fill('10:32'); await page.locator('.nt-reg input[type=time]').nth(1).fill('11:05'); await page.fill('.nt-asst', 'Ana López');
    await abrirFirma(page);
    const FRASE = 'Registro: inicio 10:32, fin 11:05. Asistió: Ana López. Instrumental estéril (ciclo 12).';
    assert.match(await page.$eval('.nt-sum', (e) => e.innerText.replace(/\s+/g, ' ')), /Registro Registro: inicio 10:32, fin 11:05\. Asistió: Ana López\. Instrumental estéril \(ciclo 12\)\./);
    await page.click('.pc-sign-go'); await page.waitForFunction(() => window.__saves.length === 1);
    const g = await page.evaluate(() => window.__saves[0].values);
    assert.ok(g.plan.includes(FRASE), 'la frase está en el texto guardado: ' + g.plan);
    assert.match(g.plan, /^Profilaxis · boca completa\. Placa escasa\. Registro: inicio/);
    assert.ok(g.did.includes(FRASE));
    assert.deepEqual(errs, []); await page.close();
    // Sin datos de registro: el texto guardado es exactamente el de antes (sin frase ni espacio de más).
    ({ page, errs } = await abrir(browser));
    await abrirFirma(page);
    // La hora automática de la Fase 1 sí viaja en la frase; para comprobar el texto «de siempre» se vacía el registro.
    await page.evaluate(() => { const r = window.__api.state().reg; r.start = ''; r.end = ''; r.startAuto = false; r.endAuto = false; });
    await page.click('.pc-sign-go'); await page.waitForFunction(() => window.__saves.length === 1);
    const h = await page.evaluate(() => window.__saves[0].values);
    assert.equal(h.did, 'Profilaxis · boca completa. Placa escasa.\nServicios: Limpieza dental');
    assert.equal(h.plan, h.did);
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('sin nota base no se inventa una nota solo con el registro', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, 'confirmado=1&auto=1&servicio=' + encodeURIComponent('Limpieza dental'));
    assert.equal(await didText(page), '');
    await etapa(page, 2); await page.click('.nt-reg-now'); await page.fill('.nt-asst', 'Ana');
    await etapa(page, 1); await page.check('label.nt-sterile input');
    assert.equal(await didText(page), '', 'nota base vacía: nada que guardar');
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('con la nota ya guardada todo el registro queda deshabilitado', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, BASE + '&guardada=1');
    // Con la nota guardada las etapas se bloquean: se revisan los controles en el DOM aunque no sean visibles.
    const r = await page.evaluate(() => ({ reg: document.querySelectorAll('.nt-reg input, .nt-reg button').length, regOn: document.querySelectorAll('.nt-reg input:not([disabled]), .nt-reg button:not([disabled])').length, ant: document.querySelectorAll('label.nt-sterile input, .nt-cycle').length, antOn: document.querySelectorAll('label.nt-sterile input:not([disabled]), .nt-cycle:not([disabled])').length }));
    assert.ok(r.reg >= 4 && r.ant === 2, JSON.stringify(r)); assert.equal(r.regOn, 0); assert.equal(r.antOn, 0);
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('Antes: lote previsto en solo lectura con el mismo reparto del descuento; sin inventario no se muestra', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    let { page, errs } = await abrir(browser, BASE + '&lotes=1'); await etapa(page, 1);
    await page.waitForSelector('.nt-lot:visible');
    assert.equal(await page.textContent('.nt-lot'), 'Lote previsto: Anestésico · lote L1 · cad. 01/2099 + lote L2 · cad. 06/2099', 'caduca primero L1 (2) y el resto sale de L2');
    assert.equal(await page.locator('.nt-lots input, .nt-lots button').count(), 0, 'solo lectura');
    const r = await page.evaluate(() => { const C = window.SmylProtocolChecklist; return { sin: C.lotPreview([{ item_id: 'x', name: 'Guantes', qty: 1, track_lot: false }], [], '2026-12-10'), pocas: C.lotPreview([{ item_id: 'i1', name: 'A', qty: 99, track_lot: true }], [{ item_id: 'i1', lot_id: 'a', lot_code: 'L1', on_hand: 1, expires_on: null }], '2026-12-10') }; });
    assert.deepEqual(r.sin, []); assert.deepEqual(r.pocas, [], 'si no alcanza no se muestra nada');
    assert.deepEqual(errs, []); await page.close();
    ({ page, errs } = await abrir(browser)); await etapa(page, 1);
    assert.equal(await page.locator('.nt-lot').count(), 0);
    assert.deepEqual(errs, []); await page.close();
    // Material con lotes pero sin permiso de inventario: ni se pide el stock por lote ni se muestra.
    ({ page, errs } = await abrir(browser, BASE + '&lotes=1&sininv=1')); await etapa(page, 1); await page.waitForTimeout(150);
    assert.equal(await page.locator('.nt-lot').count(), 0);
    assert.equal(await page.evaluate(() => window.__signs.filter((x) => x[0] === 'smyl_inventory_lot_stock').length), 0, 'sin permiso no se lee el inventario');
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('Después: «Abrir plan de tratamiento» llama al anfitrión; sin callback no hay botón', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    let { page, errs } = await abrir(browser, BASE + '&plan=1'); await etapa(page, 3);
    assert.equal(await page.textContent('.nt-plan h4'), 'Plan de tratamiento');
    assert.equal(await page.textContent('.nt-plan .pc-dat'), '¿Encontraste algo nuevo? Anótalo en el plan.');
    assert.equal(await page.textContent('.nt-plan-open'), 'Abrir plan de tratamiento');
    await page.click('.nt-plan-open'); assert.deepEqual(await page.evaluate(() => window.__plan), ['open']);
    assert.deepEqual(errs, []); await page.close();
    ({ page, errs } = await abrir(browser)); await etapa(page, 3);
    assert.equal(await page.locator('.nt-plan, .nt-plan-open').count(), 0);
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('móvil 390 px: el registro no desborda', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, BASE, 390); await etapa(page, 2);
    const o = await page.evaluate(() => { const b = document.querySelector('.nt-reg').getBoundingClientRect(); return { r: b.right, w: document.documentElement.clientWidth, sw: document.documentElement.scrollWidth }; });
    assert.ok(o.r <= o.w && o.sw <= o.w, JSON.stringify(o));
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('anfitriones: la ficha y el consultorio pasan onOpenPlan; versiones y copias de móvil al día', () => {
  assert.match(read('smyl-patient-360.js'), /onOpenPlan:function\(\)\{showSection\(s,'treatment'\);\}/);
  assert.match(read('smyl-consultorio.js'), /onOpenPlan: function \(\) \{ openFichaTab\(patient, 'treatment'\); \}/);
  // Solo abre la pestaña en la ficha de ESE paciente (no en la que estaba abierta).
  assert.match(read('smyl-consultorio.js'), /if \(typeof P\.context === 'function' && !P\.context\(window\.tenantId, patientId\)\) \{[^}]*setTimeout\(go, 150\); return; \}\s*var ok = false; try \{ ok = P\.open\(tab\);/);
  for (const f of ['smyl-protocol-checklist.js', 'smyl-protocol-checklist.css', 'smyl-patient-360.js', 'smyl-consultorio.js', 'app.html', 'sw.js']) assert.equal(read('mobile/www/' + f), read(f), f);
  const app = read('app.html'), sw = read('sw.js');
  for (const a of ['smyl-protocol-checklist.js?v=33', 'smyl-protocol-checklist.css?v=22', 'smyl-patient-360.js?v=87', 'smyl-consultorio.js?v=29']) { assert.ok(app.includes(a), a); assert.ok(sw.includes(a), a); }
  assert.match(sw.split('\n')[2], /-resena-cotizar-v1(-[a-z0-9-]+)?';$/);
});
