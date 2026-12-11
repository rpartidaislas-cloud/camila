// Atajo «Evidencia» del ícono de la PWA + mejoras de «Agregar evidencia» (nombre del paciente, Tomar foto en radiografía,
// pieza prellenada desde la Consulta, imágenes de la zona que se refrescan al guardar).
// Ejecuta el código REAL en jsdom (SMYL_JSDOM_DIR = carpeta con node_modules/jsdom; sin él se omiten las pruebas de pantalla).
// SMYL_MUTATE=<nombre> rompe el código en memoria; la prueba debe caer.
// Mutaciones: atajo_url | app_sin_herramienta | herramienta_sin_abrir | herramienta_sin_permiso | nombre_innerhtml | sin_capture_radiografia |
//             pieza_ignorada | sin_filtro_paciente | sin_quitar_listener | sin_eventos | pasa_pieza_host | integracion_sin_nombre
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
let JSDOM = null;
try { ({ JSDOM } = require(require.resolve('jsdom', { paths: [...(process.env.SMYL_JSDOM_DIR ? [resolve(process.env.SMYL_JSDOM_DIR)] : []), resolve('.')] }))); } catch { /* sin jsdom */ }
const skip = JSDOM ? false : 'Define SMYL_JSDOM_DIR (carpeta con node_modules/jsdom) para ejecutar la pantalla.';
const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };

const MUTATE = process.env.SMYL_MUTATE || '';
const MUTATIONS = {
  atajo_url: ['manifest-app.json', 'app.html?ir=evidencia', 'app.html?ir=evidenciax'],
  app_sin_herramienta: ['app.html', "{ tool: 'evidence' }", "{ tool: 'procedure' }"],
  herramienta_sin_abrir: ['smyl-clinical-tools.js', 'tool.id === \'evidence\'\n          ? await openEvidence(s,person)', 'tool.id === \'evidence\'\n          ? true'],
  herramienta_sin_permiso: ['smyl-clinical-tools.js', "!access.perms.includes('clinical.write'))) throw new Error('Tu cuenta necesita permiso de edición clínica para agregar evidencia.')", "false)) throw new Error('x')"],
  nombre_innerhtml: ['smyl-evidence-center.js', "title.append(who); }", "who.innerHTML = `Paciente: ${this.draft.patientName}`; title.append(who); }"],
  sin_capture_radiografia: ['smyl-evidence-center.js', "modality === 'photograph' || isRadiograph", "modality === 'photograph'"],
  pieza_ignorada: ['smyl-evidence-center.js', "tooth: toothOk ? tooth : ''", "tooth: ''"],
  sin_filtro_paciente: ['smyl-protocol-checklist.js', 'if (d.patient && String(d.patient) !== String(c.patient)) return;', ''],
  sin_quitar_listener: ['smyl-protocol-checklist.js', 'window.removeEventListener(n, onImgEvent)', 'void 0'],
  sin_eventos: ['smyl-protocol-checklist.js', "'smyl:clinical-photo-indexed', ", ''],
  pasa_pieza_host: ['smyl-patient-360.js', "tooth:(o&&o.teeth&&o.teeth[0])||''", "tooth:''"],
  sin_recomprobar_paciente: ['smyl-clinical-tools.js', '      ensureCurrent(s);\n      ensureSelected(s,person);\n', '      ensureCurrent(s);\n'],
  integracion_sin_nombre: ['smyl-evidence-center-integration.js', 'center.openAdd(modality || undefined, { patientName,', 'center.openAdd(modality || undefined, { patientName: "",']
};
if (MUTATE) assert.ok(MUTATIONS[MUTATE], 'mutación desconocida: ' + MUTATE);
const read = (f) => {
  let s = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  const m = MUTATE && MUTATIONS[MUTATE];
  if (m && m[0] === f) { assert.ok(s.includes(m[1]), 'mutación no aplicable: ' + MUTATE); s = s.replace(m[1], m[2]); }
  return s;
};

function dom(html = '<!doctype html><body></body>') {
  const d = new JSDOM(html, { url: 'https://example.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  d.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  d.window.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new d.window.Event('close')); };
  return d;
}

test('el manifiesto tiene el atajo «Evidencia» y Consultorio sigue en el índice 0', () => {
  const m = JSON.parse(read('manifest-app.json'));
  assert.equal(m.shortcuts[0].url, 'app.html?ir=consultorio');
  const e = m.shortcuts.find((x) => x.short_name === 'Evidencia');
  assert.ok(e, 'falta el atajo');
  assert.equal(e.name, 'Evidencia');
  assert.equal(e.url, 'app.html?ir=evidencia');
  assert.equal(e.description, 'Tomar o subir radiografías y fotos de un paciente');
  assert.deepEqual(e.icons, m.shortcuts[0].icons);
  assert.match(read('app.html'), /<link rel="manifest" href="manifest-app\.json">/);
});

test('app.html trata «evidencia» como herramienta, no como panel: abre el Consultorio, limpia la URL y espera a la herramienta', () => {
  const app = read('app.html');
  const branch = app.slice(app.indexOf("if (rutaDirecta === 'evidencia')"), app.indexOf("if (rutaDirecta !== 'conexiones')"));
  assert.match(branch, /ir\('consultorio'\)/);
  assert.match(branch, /history\.replaceState\(null, '', location\.pathname\)/);
  assert.match(branch, /smylAbrirAtajoEvidencia\(\)/);
  assert.doesNotMatch(branch, /ir\(rutaDirecta\)[\s\S]*smylAbrirAtajoEvidencia/, 'no debe pasar «evidencia» por ir()');
  assert.match(app, /SmylClinicalTools\.open\(\{ tool: 'evidence' \}\)/);
});

test('smylAbrirAtajoEvidencia reintenta hasta que la herramienta existe', { skip }, async (t) => {
  const app = read('app.html');
  const a = app.indexOf('function smylAbrirAtajoEvidencia'), b = app.indexOf('function mostrarAvisoSuscripcionVencida');
  const d = dom(); const w = d.window; t.after(() => w.close());
  const opened = [];
  w.eval(app.slice(a, b));
  w.smylAbrirAtajoEvidencia();
  assert.deepEqual(opened, []);
  w.SmylClinicalTools = { open: (o) => opened.push(JSON.parse(JSON.stringify(o))) };
  await new Promise((r) => setTimeout(r, 400));
  assert.deepEqual(opened, [{ tool: 'evidence' }]);
});

// ---------- herramienta «Agregar evidencia» ----------
async function herramienta(t, { perms = ['clinical.read', 'clinical.write'], owner = false, ready = 0, noDate = false } = {}) {
  const d = dom('<!doctype html><body><div id="p-paciente-detalle" class="activa"></div></body>'); const w = d.window; t.after(() => w.close());
  const log = [];
  w.tenantId = 't1'; w.miUsuario = { id: 'u1' };
  const row = { id: 'p1', tenant_id: 't1', nombre: 'Paciente', apellido: 'Sintético' };
  const chain = () => { const r = { select: () => r, eq: () => r, maybeSingle: () => r, then: (ok) => Promise.resolve({ data: row }).then(ok) }; return r; };
  w.sb = { from: () => chain(), rpc: async () => ({ data: [] }) };
  w.SmylConsultorio = { accessFor: async () => ({ owner, perms }) };
  w.verPaciente = async (id) => { log.push('verPaciente:' + id); w.pacienteActual = { id }; return true; };
  let tries = 0;
  w.SmylEvidenceCenterIntegration = { openAdd: () => { log.push('openAdd'); return ++tries > ready; } };
  w.eval(read('smyl-clinical-tools.js'));
  if (noDate) { let n = 0; w.Date = { now: () => (n += 1000) }; w.setTimeout = (f) => { f(); return 0; }; }
  return { w, log, status: () => w.document.querySelector('.ct-status').textContent };
}

test('la herramienta «Agregar evidencia» abre la ficha del paciente y luego el cuadro de evidencia', { skip }, async (t) => {
  const { w, log } = await herramienta(t);
  w.SmylClinicalTools.open({ tool: 'evidence', patientId: 'p1', patientName: 'Paciente Sintético' });
  await settle();
  assert.deepEqual(log, ['verPaciente:p1', 'openAdd']);
  assert.equal(w.document.getElementById('smyl-clinical-tool-dialog'), null, 'la ventana de herramientas se cierra');
});

test('la herramienta espera a que la ficha monte el centro de evidencia (reintentos)', { skip }, async (t) => {
  const { w, log } = await herramienta(t, { ready: 2 });
  w.SmylClinicalTools.open({ tool: 'evidence', patientId: 'p1' });
  await new Promise((r) => setTimeout(r, 900));
  assert.deepEqual(log, ['verPaciente:p1', 'openAdd', 'openAdd', 'openAdd']);
});

test('si el paciente abierto cambia durante los reintentos, no abre la carga de evidencia de otro paciente', { skip }, async (t) => {
  const { w, log, status } = await herramienta(t, { ready: 2 });
  w.SmylEvidenceCenterIntegration.openAdd = () => { log.push('openAdd'); w.pacienteActual = { id: 'p2' }; return false; };
  w.SmylClinicalTools.open({ tool: 'evidence', patientId: 'p1' });
  await new Promise((r) => setTimeout(r, 900));
  assert.deepEqual(log, ['verPaciente:p1', 'openAdd'], 'tras el cambio ya no se vuelve a intentar');
  assert.match(status(), /El paciente activo cambió/);
});

test('si no se logra abrir, dice qué hacer a mano', { skip }, async (t) => {
  const { w, log, status } = await herramienta(t, { ready: 1e9, noDate: true });
  w.SmylClinicalTools.open({ tool: 'evidence', patientId: 'p1' });
  await settle();
  assert.ok(log.filter((x) => x === 'openAdd').length > 3);
  assert.equal(status(), 'Abre la ficha del paciente y usa Agregar evidencia.');
});

test('sin edición clínica no se abre la ficha ni el cuadro (el servidor valida igual)', { skip }, async (t) => {
  const { w, log, status } = await herramienta(t, { perms: ['clinical.read'] });
  w.SmylClinicalTools.open({ tool: 'evidence', patientId: 'p1' });
  await settle();
  assert.deepEqual(log, []);
  assert.match(status(), /permiso de edición clínica para agregar evidencia/);
});

test('sin paciente elegido, busca con smyl_search_patients y la tarjeta existe en Consultorio', { skip }, async (t) => {
  const { w } = await herramienta(t);
  const calls = [];
  w.sb.rpc = async (name, args) => { calls.push([name, JSON.parse(JSON.stringify(args))]); return { data: [{ id: 'p1', nombre: 'Paciente', apellido: 'Sintético' }] }; };
  w.SmylClinicalTools.open({ tool: 'evidence' });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(calls[0][0], 'smyl_search_patients');
  assert.equal(w.document.querySelectorAll('.ct-patient').length, 1);
  const host = w.document.createElement('div'); w.SmylClinicalTools.mountTools(host);
  assert.equal(host.querySelector('[data-tool="evidence"] strong').textContent, 'Agregar evidencia');
});

// ---------- ventana «Agregar evidencia» ----------
function centro(t, opts = {}) {
  const d = dom(); const w = d.window; t.after(() => w.close());
  w.eval(read('smyl-evidence-center.js'));
  const root = w.document.createElement('div'); w.document.body.append(root);
  const c = w.SmylEvidenceCenter.mount(root, { ...opts });
  return { w, c, q: (s) => c.dialog.querySelector(s) };
}

test('la cabecera nombra al paciente y lo muestra como texto', { skip }, (t) => {
  const { w, c, q } = centro(t);
  c.openAdd('photograph', { patientName: 'Paciente <img src=x onerror="window.__xss=1"> Sintético' });
  assert.equal(q('.sec-dialog-patient').textContent, 'Paciente: Paciente <img src=x onerror="window.__xss=1"> Sintético');
  assert.equal(c.dialog.querySelectorAll('img').length, 0);
  assert.equal(w.__xss, undefined);
  assert.equal(q('#sec-dialog-title').textContent, 'Agregar evidencia');
  c.openAdd('photograph', {});
  assert.equal(q('.sec-dialog-patient'), null, 'sin nombre no hay línea');
});

test('«Tomar foto» también está en Radiografía y pone capture; «Elegir archivo» lo quita', { skip }, (t) => {
  const { c, q } = centro(t);
  c.openAdd('radiograph_2d');
  const cam = q('.sec-drop-camera'), input = q('input[type=file]'), pick = q('.sec-drop-pick');
  assert.equal(cam.textContent, 'Tomar foto');
  assert.equal(pick.textContent, 'Elegir archivo');
  assert.equal(input.getAttribute('accept'), 'image/jpeg,image/png');
  assert.equal(input.hasAttribute('capture'), false);
  cam.click();
  assert.equal(input.getAttribute('capture'), 'environment');
  pick.click();
  assert.equal(input.hasAttribute('capture'), false);
});

test('la fecha de una radiografía sigue opcional y vacía (contrato clínico vigente)', { skip }, (t) => {
  const { c, q } = centro(t);
  c.openAdd('radiograph_2d');
  assert.equal(q('input[name=date]').value, '');
  assert.equal(q('input[name=date]').required, false);
});

test('openAdd con pieza válida la prellena en Fotografías y abre «Más datos»; una pieza inválida se ignora', { skip }, (t) => {
  const { c, q } = centro(t);
  c.openAdd('photograph', { tooth: '16' });
  assert.equal(q('input[name=tooth]').value, '16');
  assert.equal(q('select[name=regionPreset]').value, 'tooth');
  assert.equal(q('.sec-tooth-field').hidden, false);
  assert.equal(q('.sec-quick-more').open, true);
  c.openAdd('document', { tooth: '55' });
  assert.equal(q('input[name=tooth]').value, '55');
  c.openAdd('photograph', { tooth: '99' });
  assert.equal(q('input[name=tooth]').value, '');
  assert.equal(q('.sec-quick-more').open, false);
  c.openAdd('photograph');
  assert.equal(q('input[name=tooth]').value, '');
  c.openAdd('radiograph_2d', { tooth: '16' });
  assert.equal(q('input[name=tooth]'), null, 'en Radiografía no hay campo de pieza');
});

test('la integración y el host pasan nombre y pieza hasta el cuadro (fuente)', () => {
  const integ = read('smyl-evidence-center-integration.js');
  assert.match(integ, /openAdd\(modality, opts\) \{[\s\S]*?patient\?\.nombre, patient\?\.apellido[\s\S]*?center\.openAdd\(modality \|\| undefined, \{ patientName, tooth: opts\?\.tooth \|\| '' \}\)/);
  assert.match(integ, /center\.openAdd = \(modality, opts\) =>[\s\S]*?return originalOpenAdd\(modality, opts\);/);
  const p360 = read('smyl-patient-360.js');
  assert.match(p360, /onAddEvidence:function\(o\)\{[^}]*ev\.openAdd\(undefined,\{tooth:\(o&&o\.teeth&&o\.teeth\[0\]\)\|\|''\}\)===true\)return;\}catch\(e\)\{\}openFile\(s\);/);
});

// ---------- imágenes de la zona ----------
async function zona(t) {
  const d = dom('<!doctype html><body><div id="host"></div></body>'); const w = d.window; t.after(() => w.close());
  const added = [], removed = [], add0 = w.addEventListener.bind(w), rem0 = w.removeEventListener.bind(w);
  w.addEventListener = (n, f, o) => { added.push(n); return add0(n, f, o); };
  w.removeEventListener = (n, f, o) => { removed.push(n); return rem0(n, f, o); };
  for (const f of ['smyl-procedure-safety.js', 'smyl-tooth-map.js', 'smyl-consulta-plantillas.js']) w.eval(read(f));
  w.eval(read('smyl-protocol-checklist.js'));
  const calls = [];
  const chain = () => { const r = { select: () => r, eq: () => r, order: () => r, limit: () => r, then: (ok) => Promise.resolve({ data: [], error: null }).then(ok) }; return r; };
  w.sb = { rpc: (name, args) => { calls.push(name); return Promise.resolve({ data: name === 'smyl_consulta_tooth_evidence' ? { teeth: ['36'], truncated: false, studies: [], findings: [] } : null, error: null }); }, from: () => chain(), auth: { getSession: () => Promise.resolve({ data: { session: null } }) } };
  const C = w.SmylProtocolChecklist, st = C.blank();
  st.service = { items: [{ id: 's1', name: 'Resina' }], seeded: true, proposed: false, kit: {} };
  st.site.tooth = '36';
  const api = C.mount(w.document.getElementById('host'), { patient: 'p-demo', tenant: 't-demo', state: st, onAddEvidence: () => {}, patientLine: () => ({ name: 'Paciente de prueba', birth: '1990-01-15', when: '10:30 a. m.' }) });
  await settle();
  const lecturas = () => calls.filter((n) => n === 'smyl_consulta_tooth_evidence').length;
  const emit = async (name, detail) => { w.dispatchEvent(new w.CustomEvent(name, { detail })); await settle(); };
  return { w, api, lecturas, emit, added, removed };
}

test('«Imágenes de esta zona» se recarga sola al guardar evidencia del mismo paciente', { skip }, async (t) => {
  const { lecturas, emit } = await zona(t);
  assert.equal(lecturas(), 1);
  await emit('smyl:patient-file-created', { tenant: 't-demo', patient: 'p-demo', fileId: 'f1' });
  assert.equal(lecturas(), 2);
  await emit('smyl:clinical-photo-indexed', { tenant: 't-demo', patient: 'p-demo', studyId: 's1' });
  assert.equal(lecturas(), 3);
  await emit('smyl:dental-context-updated', { tenant: 't-demo', patient: 'p-demo', reason: 'evidence' });
  assert.equal(lecturas(), 4);
});

test('no se recarga con eventos de otro paciente, de otra clínica ni con borradores del mapa', { skip }, async (t) => {
  const { lecturas, emit } = await zona(t);
  await emit('smyl:patient-file-created', { tenant: 't-demo', patient: 'otro' });
  await emit('smyl:clinical-photo-indexed', { tenant: 't-demo', patient: 'otro' });
  await emit('smyl:dental-context-updated', { tenant: 't-demo', patient: 'otro', reason: 'saved' });
  await emit('smyl:patient-file-created', { tenant: 'otra-clinica', patient: 'p-demo' });
  await emit('smyl:dental-context-updated', { tenant: 't-demo', patient: 'p-demo', reason: 'draft' });
  assert.equal(lecturas(), 1);
});

test('al desmontar el bloque deja de escuchar', { skip }, async (t) => {
  const { api, lecturas, emit, added, removed } = await zona(t);
  const nombres = ['smyl:dental-context-updated', 'smyl:clinical-photo-indexed', 'smyl:patient-file-created'];
  for (const n of nombres) assert.ok(added.includes(n), 'escucha ' + n);
  api.dispose();
  for (const n of nombres) assert.ok(removed.includes(n), 'quita ' + n);
  await emit('smyl:patient-file-created', { tenant: 't-demo', patient: 'p-demo' });
  assert.equal(lecturas(), 1);
});
