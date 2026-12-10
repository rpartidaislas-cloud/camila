// Radiografía ligada a piezas desde «Agregar evidencia» (cliente): campo «Piezas FDI (opcional)», payload con `teeth`, y la integración
// que llama smyl_set_dental_study_teeth con el id del estudio creado. Ejecuta el código REAL en jsdom (SMYL_JSDOM_DIR; sin él se omite).
// SMYL_MUTATE=<nombre> rompe el código en memoria; la prueba debe caer (la última prueba lo comprueba lanzando este mismo archivo).
// Mutaciones: pendiente_viejo_sobrevive | primer_estudio_nuevo | id_perdido_liga_otro | ambiguo_liga | finish_sin_limpiar | integracion_sin_modulo | integracion_con_rpc_directa | sin_campo | sin_validar | sin_payload | prefill_ignorado | foto_con_campo | sin_rpc | rpc_sin_id | sin_evento | sin_pendiente_por_piezas | sin_comprobar_paciente | rpc_aunque_sin_piezas | error_rompe | texto_innerhtml
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let JSDOM = null;
try { ({ JSDOM } = require(require.resolve('jsdom', { paths: [...(process.env.SMYL_JSDOM_DIR ? [resolve(process.env.SMYL_JSDOM_DIR)] : []), resolve('.')] }))); } catch { /* sin jsdom */ }
const skip = JSDOM ? false : 'Define SMYL_JSDOM_DIR (carpeta con node_modules/jsdom) para ejecutar la pantalla.';

const CENTER = 'smyl-evidence-center.js', INTEG = 'smyl-evidence-center-integration.js', DENTAL = 'smyl-dental-record.js';
const MUTATE = process.env.SMYL_MUTATE || '';
const MUTATIONS = {
  sin_campo: [CENTER, "if (isRadiograph) {\n        // Piezas a las que", "if (false) {\n        // Piezas a las que"],
  sin_validar: [CENTER, 'if (teethRead.error) {', 'if (false) {'],
  sin_payload: [CENTER, 'if (isRadiograph) payload.teeth = teethRead.teeth.slice();', ''],
  prefill_ignorado: [CENTER, "teeth: toothOk ? tooth : '', title:", "teeth: '', title:"],
  foto_con_campo: [CENTER, "if (isRadiograph) {\n        // Piezas a las que", "if (true) {\n        // Piezas a las que"],
  sin_rpc: [DENTAL, "window.sb.rpc('smyl_set_dental_study_teeth'", "window.sb.rpc('smyl_otra'"],
  rpc_sin_id: [DENTAL, 'p_study_id:String(studyId)', "p_study_id:'x'"],
  integracion_sin_modulo: [INTEG, 'await global.SmylDentalProgress.linkStudyTeeth(state.tenant, state.patient, studyId, teeth);', 'await 0;'],
  pendiente_viejo_sobrevive: [INTEG, "expiresAt: Date.now() + 15 * 60 * 1000\n    } : null;", "expiresAt: Date.now() + 15 * 60 * 1000\n    } : state.pendingRadiographCategory;"],
  primer_estudio_nuevo: [INTEG, "if (intakeId) created = !pending.before.has(intakeId) ?", "if (false) created = !pending.before.has(intakeId) ?"],
  id_perdido_liga_otro: [INTEG, "    else if (fresh.length === 1) created = fresh[0];", "    if (!created && fresh.length === 1) created = fresh[0];"],
  ambiguo_liga: [INTEG, "else if (fresh.length === 1) created = fresh[0];", "else if (fresh.length >= 1) created = fresh[0];"],
  finish_sin_limpiar: [INTEG, "    state.pendingRadiographIntake = null;\n    state.pendingRadiographCategory = null;", "    state.pendingRadiographIntake = null;"],
  integracion_con_rpc_directa: [INTEG, '// La escritura la hace el módulo', "global.sb.rpc('x'); // La escritura la hace el módulo"],
  sin_evento: [INTEG, "reason: 'teeth'", "reason: 'otro'"],
  sin_pendiente_por_piezas: [INTEG, 'if (payload.categoryIds?.length || teeth.length) {', 'if (payload.categoryIds?.length) {'],
  sin_comprobar_paciente: [INTEG, "if (!current(state)) return { ok: false, message: 'Radiografía guardada. La pieza no se pudo ligar todavía.' };", ''],
  rpc_aunque_sin_piezas: [INTEG, 'if (!pending.teeth?.length) {', 'if (false) {'],
  error_rompe: [INTEG, "if (code === '42501') return", "if (code === '42501') throw new Error('x'); if (false) return"],
  texto_innerhtml: [CENTER, "teethField.append(element('span', '', 'Piezas FDI (opcional)'), teethInput);", "teethField.innerHTML = '<span>Piezas FDI (opcional)</span>' + this.draft.teeth; teethField.append(teethInput);"]
};
if (MUTATE) assert.ok(MUTATIONS[MUTATE], 'mutación desconocida: ' + MUTATE);
const read = (f) => {
  let s = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  const m = MUTATE && MUTATIONS[MUTATE];
  if (m && m[0] === f) { assert.ok(s.includes(m[1]), 'mutación no aplicable: ' + MUTATE); s = s.replace(m[1], m[2]); }
  return s;
};
const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };

function dom() {
  const d = new JSDOM('<!doctype html><body></body>', { url: 'https://example.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  d.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  d.window.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new d.window.Event('close')); };
  return d;
}
function centro(t, opts = {}) {
  const d = dom(); const w = d.window; t.after(() => w.close());
  w.eval(read(CENTER));
  const root = w.document.createElement('div'); w.document.body.append(root);
  const created = [];
  const c = w.SmylEvidenceCenter.mount(root, { onCreate: async (payload) => { created.push(payload); }, ...opts });
  return { w, c, created, q: (s) => c.dialog.querySelector(s) };
}
const FILE = (w) => new w.File(['x'], 'rx.png', { type: 'image/png' });
async function guardar(w, c, q, teeth) {
  c.draft.files = [{ file: FILE(w), subtype: 'periapical', name: 'rx.png' }];
  c.renderAdd();
  if (teeth !== undefined && q('input[name=teeth]')) q('input[name=teeth]').value = teeth;
  q('form').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  await settle();
}

test('el campo «Piezas FDI (opcional)» aparece en Radiografía y no en Fotografía ni Documento', { skip }, (t) => {
  const { c, q } = centro(t);
  c.openAdd('radiograph_2d');
  assert.equal(q('input[name=teeth]').type, 'text');
  assert.ok([...c.dialog.querySelectorAll('.sec-teeth-field span')].some((s) => s.textContent === 'Piezas FDI (opcional)'));
  assert.equal(q('input[name=teeth]').required, false);
  assert.equal(q('input[name=teeth]').value, '');
  c.openAdd('photograph');
  assert.equal(q('input[name=teeth]'), null);
  c.openAdd('document');
  assert.equal(q('input[name=teeth]'), null);
});

test('openAdd con pieza válida prellena el campo en Radiografía y abre «Más datos»; una inválida se ignora', { skip }, (t) => {
  const { c, q } = centro(t);
  c.openAdd('radiograph_2d', { tooth: '36' });
  assert.equal(q('input[name=teeth]').value, '36');
  assert.equal(q('.sec-quick-more').open, true);
  c.openAdd('radiograph_2d', { tooth: '99' });
  assert.equal(q('input[name=teeth]').value, '');
  assert.equal(q('.sec-quick-more').open, false);
});

test('una pieza inválida o más de 8 bloquean el guardado con mensaje claro', { skip }, async (t) => {
  const { w, c, q, created } = centro(t);
  c.openAdd('radiograph_2d');
  await guardar(w, c, q, '36, 99');
  assert.equal(created.length, 0);
  assert.match(q('.sec-inline-error').textContent, /«99» no es una pieza FDI válida/);
  await guardar(w, c, q, '36, abc');
  assert.equal(created.length, 0);
  assert.match(q('.sec-inline-error').textContent, /«abc»/);
  await guardar(w, c, q, '11 12 13 14 15 16 17 18 21');
  assert.equal(created.length, 0);
  assert.match(q('.sec-inline-error').textContent, /máximo 8 piezas/);
});

test('el mensaje del campo se muestra como texto, no como HTML', { skip }, (t) => {
  const { w, c, q } = centro(t);
  c.openAdd('radiograph_2d');
  q('input[name=teeth]').value = '<img src=x onerror="window.__xss=1">';
  c.draft.teeth = q('input[name=teeth]').value;
  c.renderAdd();
  assert.equal(c.dialog.querySelectorAll('.sec-teeth-field img').length, 0);
  assert.equal(w.__xss, undefined);
});

test('el payload de una radiografía lleva teeth (limpias, distintas y ordenadas); sin piezas, lista vacía; fotos sin la clave', { skip }, async (t) => {
  const { w, c, q, created } = centro(t);
  c.openAdd('radiograph_2d');
  await guardar(w, c, q, ' 37, 36;36 ');
  assert.equal(created.length, 1);
  assert.deepEqual([...created[0].teeth], ['36', '37']);
  assert.equal(created[0].modality, 'radiograph_2d');
  c.openAdd('radiograph_2d');
  await guardar(w, c, q);
  assert.deepEqual([...created[1].teeth], []);
  c.openAdd('photograph');
  await guardar(w, c, q);
  assert.equal(created[2].modality, 'photograph');
  assert.equal('teeth' in created[2], false);
});

// ---------- integración ----------
function integracion(t, { rpcResult, items = [], categoryIds = [] } = {}) {
  const d = dom(); const w = d.window; t.after(() => w.close());
  let src = read(INTEG);
  const marker = '  global.SmylEvidenceCenterIntegration = Object.freeze({';
  assert.ok(src.includes(marker));
  src = src.replace(marker, '  global.__t = { routeRadiograph, completePendingRadiograph, finishRadiographIntake };\n' + marker);
  const rpcCalls = [], events = [];
  w.pacienteActual = { id: 'paciente-1', nombre: 'Sintético' };
  w.tenantId = 'clinica-1';
  w.sb = { rpc: async (name, args) => { rpcCalls.push([name, JSON.parse(JSON.stringify(args))]); const r = await (rpcResult ? rpcResult(name, args) : { data: { teeth: args.p_teeth, revision: 1 } }); if (r && r.throw) throw r.throw; return r; } };
  w.DataTransfer = function () { this.items = { add() {} }; this.files = []; };
  const editor = w.document.createElement('div');
  editor.innerHTML = '<div class="cw-advanced-editor"><div class="dr-record"><div class="dr-form"><button class="dr-primary">Guardar observaciones</button></div><div class="dr-study-type"><select><option value="other"></option><option value="periapical"></option></select></div><div class="dr-upload-fields"><input type="text"><input type="date"><input type="file"></div></div></div>';
  w.document.body.append(editor);
  // El sustituto de <input type=file> acepta .files (jsdom lo protege): se define en la instancia.
  const fileInput = editor.querySelector('input[type=file]');
  Object.defineProperty(fileInput, 'files', { configurable: true, writable: true, value: [] });
  w.SmylCaseWorkspace = { context: () => ({ caseId: 'caso-1' }), openRadiographIntake: () => editor };
  const studyItems = items.slice();
  w.sbTimeout = (p) => p;
  w.eval(readFileSync(new URL('../smyl-dental-model.js', import.meta.url), 'utf8'));
  w.eval(read(DENTAL));
  const realProgress = w.SmylDentalProgress;
  w.SmylDentalProgress = Object.assign({}, realProgress, { status: () => ({ studyItems }) });
  w.addEventListener('smyl:dental-context-updated', (e) => events.push(JSON.parse(JSON.stringify(e.detail))));
  w.eval(src);
  const root = w.document.createElement('div'); w.document.body.append(root);
  const feedback = w.document.createElement('p'); root.append(feedback);
  const state = { token: 1, root, feedback, tenant: 'clinica-1', patient: 'paciente-1', pendingRadiographCategory: null, pendingRadiographIntake: null, categorySnapshot: { assignments: [] } };
  const payload = (extra = {}) => ({ modality: 'radiograph_2d', subtype: 'periapical', title: '', date: '', categoryIds, file: new w.File(['x'], 'rx.png', { type: 'image/png' }), ...extra });
  return { w, state, rpcCalls, events, studyItems, payload, feedback };
}

test('integración: con piezas llama la RPC con el id del estudio creado, emite el evento y anuncia', { skip }, async (t) => {
  const { w, state, rpcCalls, events, studyItems, payload, feedback } = integracion(t);
  w.__t.routeRadiograph(state, payload({ teeth: ['37', '36', 'x', '36'] }));
  assert.ok(state.pendingRadiographCategory, 'el pendiente existe aunque no haya categorías');
  assert.deepEqual([...state.pendingRadiographCategory.teeth], ['36', '37']);
  await w.__t.completePendingRadiograph(state);
  assert.deepEqual(rpcCalls, [], 'sin estudio nuevo todavía no se llama');
  studyItems.push({ id: 'estudio-nuevo' });
  const outcome = await w.__t.completePendingRadiograph(state);
  assert.deepEqual(rpcCalls, [['smyl_set_dental_study_teeth', { p_patient_id: 'paciente-1', p_study_id: 'estudio-nuevo', p_teeth: ['36', '37'] }]]);
  assert.deepEqual(events, [{ tenant: 'clinica-1', patient: 'paciente-1', reason: 'teeth' }]);
  assert.equal(outcome.tone, 'neutral');
  assert.match(feedback.textContent, /Ligada a las piezas 36, 37\./);
  assert.equal(state.pendingRadiographCategory, null);
});

test('integración: PGRST202 y 42501 avisan sin romper y sin emitir el evento', { skip }, async (t) => {
  for (const [error, text] of [
    [{ code: 'PGRST202', message: 'Could not find the function' }, 'Radiografía guardada. La pieza no se pudo ligar todavía.'],
    [{ code: '42501', message: 'x' }, 'Radiografía guardada sin ligar la pieza: tu cuenta no tiene permiso.'],
    [{ code: 'XX000', message: 'boom' }, 'Radiografía guardada, pero no se pudo ligar la pieza. Intenta de nuevo más tarde.']
  ]) {
    for (const mode of ['respuesta', 'lanza']) {
      const { w, state, events, studyItems, payload, feedback } = integracion(t, { rpcResult: async () => (mode === 'lanza' ? { throw: error } : { error }) });
      w.__t.routeRadiograph(state, payload({ teeth: ['36'] }));
      studyItems.push({ id: 'estudio-nuevo' });
      const outcome = await w.__t.completePendingRadiograph(state);
      assert.equal(outcome.message, text);
      assert.equal(outcome.tone, 'attention');
      assert.equal(feedback.textContent, text);
      assert.deepEqual(events, []);
    }
  }
});

test('integración: sin piezas no llama la RPC; las categorías siguen igual', { skip }, async (t) => {
  const { w, state, rpcCalls, events, studyItems, payload } = integracion(t);
  w.__t.routeRadiograph(state, payload({ teeth: [] }));
  assert.equal(state.pendingRadiographCategory, null, 'sin piezas ni categorías no hay pendiente');
  const b = integracion(t, { categoryIds: ['cat-1'] });
  b.w.__t.routeRadiograph(b.state, b.payload({ teeth: [] }));
  assert.deepEqual([...b.state.pendingRadiographCategory.categoryIds], ['cat-1']);
  b.studyItems.push({ id: 'estudio-nuevo' });
  const outcome = await b.w.__t.completePendingRadiograph(b.state);
  assert.equal(outcome.message, 'Radiografía guardada y clasificada en el archivo clínico.');
  assert.deepEqual(b.rpcCalls, []);
  assert.deepEqual(b.events, []);
  assert.deepEqual([rpcCalls, events, studyItems.length], [[], [], 0]);
});

test('integración: con dos estudios nuevos liga solo al del ingreso; sin id del ingreso y ambiguo no llama la RPC', { skip }, async (t) => {
  const a = integracion(t);
  a.w.__t.routeRadiograph(a.state, a.payload({ teeth: ['36'] }));
  a.state.pendingRadiographIntake.studyId = 'estudio-del-ingreso';
  a.studyItems.push({ id: 'otro-estudio' }, { id: 'estudio-del-ingreso' });
  await a.w.__t.completePendingRadiograph(a.state);
  assert.deepEqual(a.rpcCalls.map((c) => c[1].p_study_id), ['estudio-del-ingreso']);
  const b = integracion(t);
  b.w.__t.routeRadiograph(b.state, b.payload({ teeth: ['36'] }));
  b.studyItems.push({ id: 'uno' }, { id: 'dos' });
  const outcome = await b.w.__t.completePendingRadiograph(b.state);
  assert.deepEqual(b.rpcCalls, []);
  assert.equal(outcome.tone, 'attention');
  assert.equal(outcome.message, 'Radiografía guardada. No se ligó la pieza: ábrela y márcala en el visor.');
  assert.equal(b.feedback.textContent, outcome.message);
  assert.equal(b.state.pendingRadiographCategory, null);
  // Un id del ingreso que no aparece entre los estudios: no se liga a ningún otro, ni siquiera al único estudio nuevo.
  const c = integracion(t);
  c.w.__t.routeRadiograph(c.state, c.payload({ teeth: ['36'] }));
  c.state.pendingRadiographIntake.studyId = 'no-esta';
  c.studyItems.push({ id: 'unico' });
  const outC = await c.w.__t.completePendingRadiograph(c.state);
  assert.deepEqual(c.rpcCalls, []);
  assert.equal(outC.tone, 'attention');
});

test('integración: un pendiente viejo no se liga a otra radiografía (ingreso sin piezas ni categorías; cierre del ingreso)', { skip }, async (t) => {
  const { w, state, rpcCalls, studyItems, payload } = integracion(t);
  w.__t.routeRadiograph(state, payload({ teeth: ['36'] }));
  assert.ok(state.pendingRadiographCategory);
  state.root.remove(); // sin pantalla montada, el cierre no intenta repintar el centro
  w.__t.finishRadiographIntake(state); // el ingreso se cierra sin estudio
  w.document.body.append(state.root);
  assert.equal(state.pendingRadiographCategory, null);
  w.__t.routeRadiograph(state, payload({ teeth: ['36'] }));
  w.__t.routeRadiograph(state, payload({ teeth: [] })); // ingreso nuevo sin nada: reemplaza al pendiente
  assert.equal(state.pendingRadiographCategory, null);
  studyItems.push({ id: 'estudio-nuevo' });
  assert.equal(await w.__t.completePendingRadiograph(state), undefined);
  assert.deepEqual(rpcCalls, []);
});

test('integración: si el paciente cambió, no llama la RPC', { skip }, async (t) => {
  const { w, state, rpcCalls, studyItems, payload } = integracion(t);
  w.__t.routeRadiograph(state, payload({ teeth: ['36'] }));
  studyItems.push({ id: 'estudio-nuevo' });
  w.pacienteActual = { id: 'otro-paciente' };
  const outcome = await w.__t.completePendingRadiograph(state);
  assert.deepEqual(rpcCalls, []);
  assert.equal(outcome.message, 'Radiografía guardada. La pieza no se pudo ligar todavía.', 'la integración lo corta antes de llamar al módulo');
});

test('la integración no consulta la base: la escritura va por SmylDentalProgress.linkStudyTeeth', () => {
  assert.doesNotMatch(read(INTEG), /\.from\(|\.rpc\(|storage\.from/);
  assert.match(read(INTEG), /SmylDentalProgress\.linkStudyTeeth\(/);
});

test('el anuncio final usa el resultado de la liga y la liga emite el evento que escucha la Consulta (fuente)', () => {
  const integ = read(INTEG);
  assert.match(integ, /completePendingRadiograph\(active\)\.then\(outcome => \{[\s\S]*announce\(active, outcome\?\.message/);
  assert.match(integ, /smyl:dental-context-updated', \{ detail: \{ tenant: state\.tenant, patient: state\.patient, reason: 'teeth' \}/);
});

test('mutaciones: cada rotura hace caer esta suite', { skip: MUTATE ? 'ya está bajo mutación' : skip }, () => {
  const file = fileURLToPath(import.meta.url);
  for (const name of Object.keys(MUTATIONS)) {
    const r = spawnSync(process.execPath, ['--test', file], { env: Object.fromEntries(Object.entries({ ...process.env, SMYL_MUTATE: name }).filter(([k]) => !k.startsWith('NODE_TEST'))), encoding: 'utf8' });
    assert.notEqual(r.status, 0, 'la mutación «' + name + '» no fue detectada');
  }
});
