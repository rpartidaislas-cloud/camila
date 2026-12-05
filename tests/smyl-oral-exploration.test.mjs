// Historia clínica → «Exploración bucal» (solo lectura): resumen, tarjetas idénticas, sin acceso, aviso no bloqueante y versiones.
// Las pruebas con DOM usan jsdom si está disponible: SMYL_JSDOM_DIR=/ruta/con/node_modules (si no, se omiten).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
const X = require('../smyl-oral-exploration.js');
const src = read('smyl-oral-exploration.js');
const recSrc = read('smyl-oral-exam-records.js');
const R = require('../smyl-oral-exam-records.js');
let JSDOM;
try { ({ JSDOM } = require(require.resolve('jsdom', { paths: [...(process.env.SMYL_JSDOM_DIR ? [resolve(process.env.SMYL_JSDOM_DIR)] : []), resolve('.')] }))); } catch { /* sin jsdom */ }
const skipDom = JSDOM ? false : 'Define SMYL_JSDOM_DIR (carpeta con node_modules/jsdom) para ejecutar la sección real.';

const T = '11111111-1111-4111-8111-111111111111', P = '22222222-2222-4222-8222-222222222222';
const uid = (n) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`;
const finding = (n, tooth, extra = {}) => ({ id: uid(n), tooth, surface: 'whole', conditionCode: 'caries', condition: 'Caries', state: 'active', capture: 'touch', supersedes: null, sourceRef: null, ...extra });
const docWith = ({ events = [], perio } = {}) => ({ schema: 1, teeth: {}, studies: [], findings: { schema: 2, events }, ...(perio ? { periodontogram: perio } : {}) });
const exam = (status, teeth) => ({ id: uid(900), date: '2026-11-20', status, teeth, summary: '' });
const s = (depth, bleeding = null, margin = null) => ({ depth, margin, bleeding });
const closedExam = () => exam('closed', { 16: { MB: s(3, false), B: s(5, true), DB: s(4, true) } });

const chain = (result) => { const c = { select: () => c, eq: () => c, order: () => c, limit: () => c, maybeSingle: () => c, then: (ok, ko) => Promise.resolve(typeof result === 'function' ? result() : result).then(ok, ko) }; return c; };
function build({ data, canRead = true, files = [], actors, rows = [], canWrite = false, soft = { lips: 'Sin alteraciones' }, recError = null, rpc, isCurrent = () => true, noRecordsModule = false } = {}) {
  const dom = new JSDOM('<!doctype html><body><div id="host"><nav class="p360-hc-index"><button data-hc-goto="background">5 · Antecedentes</button><div class="p360-hc-progress"></div></nav><div class="p360-hc-main"><section class="p360-hc-band" id="p360-hc-background"></section><footer class="p360-hc-footer"></footer></div></div></body>', { runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  w.SmylDentalProgress = { exploration: () => data };
  const rpcCalls = [];
  w.sb = {
    from: (t) => t === 'smyl_oral_exam_records' ? chain(() => recError ? { data: null, error: recError } : { data: rows, error: null }) : chain({ data: soft === null ? null : { document: { soft_tissue: soft } }, error: null }),
    rpc: (name, args) => { rpcCalls.push({ name, args }); return Promise.resolve(rpc ? rpc(name, args) : { data: 'new', error: null }); }
  };
  if (!noRecordsModule) w.eval(recSrc);
  w.eval(src);
  const calls = [];
  const host = w.document.getElementById('host');
  return w.SmylOralExploration.mount({ host, tenant: T, patient: P, canRead, canWrite, actor: 'me', studyFiles: () => files, actors, go: (t) => calls.push(t), isCurrent })
    .then(async (ok) => { await new Promise((r) => setTimeout(r, 10)); return { w, host, calls, rpcCalls, ok, band: w.document.getElementById('p360-hc-exploration') }; });
}
const ready = (document, extra = {}) => ({ state: 'ready', document, revision: 3, updatedAt: '2026-12-01T16:30:00Z', updatedBy: 'me', studies: [], ...extra });
const text = (el) => el.textContent.replace(/\s+/g, ' ').trim();

test('sin datos: sin iniciar, ambas tarjetas con la misma frase y botón «Completar exploración»', { skip: skipDom }, async () => {
  const { band, host, calls } = await build({ data: ready(docWith()) });
  assert.match(text(band.querySelector('h3')), /^Exploración bucal · sin iniciar$/);
  const cards = band.querySelectorAll('.p360-ex-card');
  assert.equal(cards.length, 2);
  cards.forEach((c) => assert.equal(c.querySelector('.p360-ex-key').textContent, 'Sin anotaciones registradas'));
  assert.equal(text(band.querySelector('[data-ex-main]')), 'Completar exploración');
  band.querySelector('[data-ex-main]').click();
  assert.deepEqual(calls, ['odontogram']); // falta todo: se empieza por el odontograma
  assert.ok(host.querySelector('[data-hc-goto="exploration"]'), 'entrada en el índice');
  assert.equal(band.previousElementSibling.id, 'p360-hc-background', 'va después de los antecedentes');
});

test('solo odontograma: incompleta (falta el periodontograma) y «Completar» lleva al periodontograma', { skip: skipDom }, async () => {
  const { band, calls } = await build({ data: ready(docWith({ events: [finding(1, '16'), finding(2, '16', { surface: 'M' }), finding(3, '26')] })) });
  assert.match(text(band.querySelector('h3')), /incompleta \(falta el periodontograma\)$/);
  const [odo, perio] = band.querySelectorAll('.p360-ex-card');
  assert.equal(odo.querySelector('.p360-ex-badge').textContent, 'Registrado');
  assert.equal(odo.querySelector('.p360-ex-key').textContent, '2 piezas con hallazgos');
  assert.equal(perio.querySelector('.p360-ex-badge').textContent, 'Sin iniciar');
  assert.equal(perio.querySelector('.p360-ex-key').textContent, 'Sin anotaciones registradas');
  band.querySelector('[data-ex-main]').click();
  assert.deepEqual(calls, ['periodontal']);
});

test('ambos completos: «completa» y «Actualizar exploración»; «Ver» lleva a cada captura', { skip: skipDom }, async () => {
  const { band, calls } = await build({ data: ready(docWith({ events: [finding(1, '16')], perio: closedExam() })) });
  assert.match(text(band.querySelector('h3')), /^Exploración bucal · completa$/);
  assert.equal(text(band.querySelector('[data-ex-main]')), 'Actualizar exploración');
  const [odo, perio] = band.querySelectorAll('.p360-ex-card');
  assert.equal(perio.querySelector('.p360-ex-badge').textContent, 'Cerrado');
  assert.equal(odo.querySelector('.p360-ex-key').textContent, '1 pieza con hallazgos');
  odo.querySelector('button').click(); perio.querySelector('button').click();
  band.querySelector('[data-ex-studies-view]').click();
  assert.deepEqual(calls, ['odontogram', 'periodontal', 'studies']);
  assert.match(text(band.querySelector('.p360-ex-updated')), /^Última actualización: .*2026.* · Tú$/);
});

test('periodontograma en borrador: incompleta (falta cerrar el periodontograma) y estado «En borrador»', { skip: skipDom }, async () => {
  const { band } = await build({ data: ready(docWith({ events: [finding(1, '16')], perio: exam('draft', { 16: { MB: s(3) } }) })) });
  assert.match(text(band.querySelector('h3')), /incompleta \(falta cerrar el periodontograma\)$/);
  assert.equal(band.querySelectorAll('.p360-ex-badge')[1].textContent, 'En borrador');
});

test('sondaje y sangrado se cuentan sobre los sitios sondeados, nunca sobre 192', { skip: skipDom }, async () => {
  const p = exam('closed', { 16: { MB: s(3, true), B: s(5, false), DB: s(4, true), ML: s(null, true, 2) } });
  const m = X.periodontogram(p);
  assert.deepEqual([m.probed, m.deep, m.bleeding], [3, 2, 2]); // el sitio sin profundidad no entra
  const { band } = await build({ data: ready(docWith({ events: [finding(1, '16')], perio: p })) });
  const key = band.querySelectorAll('.p360-ex-key')[1].textContent;
  assert.equal(key, '2 sitios con sondaje ≥ 4 mm · sangrado en 2 de 3 sitios sondeados');
  assert.doesNotMatch(band.textContent, /192/);
  assert.equal(X.periodontogram(exam('draft', {})).key, 'Aún sin sondaje registrado');
  assert.match(X.periodontogram(exam('draft', { 11: { B: s(4, false) } })).key, /^1 sitio con sondaje ≥ 4 mm · sangrado en 0 de 1 sitio sondeado$/);
});

test('sin acceso: dice «Sin acceso», sin tarjetas, cifras ni botones (nunca vacío ni cero)', { skip: skipDom }, async () => {
  for (const args of [{ canRead: false, data: ready(docWith({ events: [finding(1, '16')] })) }, { data: { state: 'restricted' } }]) {
    const { band } = await build(args);
    assert.match(text(band.querySelector('h3')), /Sin acceso/);
    assert.equal(band.querySelectorAll('.p360-ex-card, button, .p360-ex-key').length, 0);
    assert.doesNotMatch(band.textContent, /\b0\b|pieza|sitio/);
  }
  const loading = await build({ data: { state: 'loading' } });
  assert.match(loading.band.textContent, /Cargando/);
  const err = await build({ data: { state: 'error' } });
  assert.match(err.band.textContent, /No se pudo cargar/);
  assert.equal(err.band.querySelectorAll('.p360-ex-card').length, 0);
});

test('eventos: de «Cargando» pasa a «Sin acceso» al llegar la carga; ignora otro paciente y los borradores', { skip: skipDom }, async () => {
  const b = await build({ data: { state: 'loading' } });
  const ev = (name, detail) => b.w.dispatchEvent(new b.w.CustomEvent(name, { detail }));
  b.w.SmylDentalProgress.exploration = () => ({ state: 'restricted' });
  ev('smyl:dental-record-loaded', { tenant: T, patient: uid(77) });
  assert.match(b.band.textContent, /Cargando/, 'evento de otro paciente: no repinta');
  ev('smyl:dental-record-loaded', { tenant: uid(78), patient: P });
  assert.match(b.band.textContent, /Cargando/, 'evento de otro tenant: no repinta');
  ev('smyl:dental-record-loaded', { tenant: T, patient: P });
  assert.match(text(b.band.querySelector('h3')), /Sin acceso/);
  b.w.SmylDentalProgress.exploration = () => ready(docWith({ events: [finding(1, '16')] }));
  ev('smyl:dental-context-updated', { tenant: T, patient: P, reason: 'draft' });
  assert.match(text(b.band.querySelector('h3')), /Sin acceso/, 'un borrador no repinta');
  ev('smyl:dental-context-updated', { tenant: T, patient: P });
  assert.equal(b.band.querySelector('.p360-ex-key').textContent, '1 pieza con hallazgos', 'cambios sin motivo (archivados) sí repintan');
});

test('las dos tarjetas tienen la misma estructura en cualquier estado', { skip: skipDom }, async () => {
  const shape = (c) => [...c.querySelectorAll('*')].map((e) => e.tagName + '.' + e.className).join('|');
  for (const d of [docWith(), docWith({ events: [finding(1, '16')] }), docWith({ events: [finding(1, '16')], perio: closedExam() }), docWith({ perio: exam('draft', {}) })]) {
    const { band } = await build({ data: ready(d) });
    const [a, b] = band.querySelectorAll('.p360-ex-card');
    assert.equal(shape(a), shape(b));
    assert.equal(a.className, b.className);
    assert.equal(a.querySelector('button').textContent, 'Ver'); assert.equal(b.querySelector('button').textContent, 'Ver');
  }
});

test('estudios de apoyo plegados: conteo de fotos y radiografías con fecha; «Ver estudios»', { skip: skipDom }, async () => {
  const files = [{ id: 'f1', category: 'clinical_photo', created_at: '2026-10-01T10:00:00Z' }, { id: 'f2', category: 'radiograph', created_at: '2026-11-05T10:00:00Z' }, { id: 'f3', category: 'consent', created_at: '2026-12-01T10:00:00Z' }];
  const { band } = await build({ data: ready(docWith(), { studies: [{ date: '2026-09-01', fileId: 'f2' }, { date: '2026-08-01', fileId: '' }] }), files });
  const d = band.querySelector('details[data-ex-studies]');
  assert.ok(d && !d.open, 'plegado');
  assert.match(text(d), /Estudios de apoyo · 3/);
  assert.match(text(d), /1 fotografía · 2 radiografías · última: /); // f2 ya está en el expediente: no se cuenta dos veces
  assert.equal(X.studies([], []).total, 0);
});

test('el nombre de quien actualizó se escribe con textContent', { skip: skipDom }, async () => {
  const { band, w } = await build({ data: ready(docWith(), { updatedBy: 'otro' }), actors: async () => ({ otro: '<img src=x onerror=alert(1)>Dra. Ana' }) });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(band.querySelectorAll('img').length, 0);
  assert.match(band.querySelector('.p360-ex-updated').textContent, /<img src=x onerror=alert\(1\)>Dra\. Ana/);
  assert.ok(w);
});

test('aviso informativo: texto exacto, solo cuando falta algo, sin bloquear', () => {
  assert.equal(X.summarize(docWith({ events: [finding(1, '16')] })).notice, 'La exploración está incompleta (falta el periodontograma). Puedes continuar.');
  assert.equal(X.summarize(docWith({ events: [finding(1, '16')], perio: closedExam() })).notice, '');
  assert.match(X.summarize(docWith()).notice, /falta el odontograma y el periodontograma/);
  globalThis.SmylDentalProgress = { exploration: () => ({ state: 'loading' }) };
  assert.equal(X.status(T, P), null, 'sin datos aún: no se avisa');
  globalThis.SmylDentalProgress = { exploration: () => ({ state: 'restricted' }) };
  assert.equal(X.status(T, P), null, 'sin acceso: no se avisa');
  delete globalThis.SmylDentalProgress;
  const ws = read('smyl-case-workspace.js');
  const fn = ws.slice(ws.indexOf('function syncExplorationNotice'), ws.indexOf('function open(id,focus=true)'));
  assert.match(fn, /el\.hidden=!status\?\.notice/);
  assert.doesNotMatch(fn, /disabled|preventDefault|throw|confirm\(/, 'no bloquea nada');
  assert.match(ws, /if\(id==='plan'\)\{syncExplorationNotice\(ctx\);\}/);
  assert.match(ws, /role'?,'status'/);
});

test('CPOD: no se calcula (los códigos no distinguen la causa de una pieza ausente)', () => {
  assert.doesNotMatch(src.replace(/\/\*[\s\S]*?\*\//, ''), /CPOD|cariados/i);
});

test('cableado: 360 monta la sección tras los antecedentes y Ver usa la captura actual; la captura no se mueve', () => {
  const p = read('smyl-patient-360.js');
  assert.match(p, /mountExploration\(s,bgMount\)/);
  assert.match(p, /openChairside\('periodontal'/);
  assert.match(p, /openDiagnosisTask\(s\.patient,'findings'\)/);
  assert.match(p, /showSection\(s,'files'\)/);
  const d = read('smyl-dental-record.js');
  assert.match(d, /exploration\(tenant,patient\)/);
  assert.match(d, /smyl:dental-record-loaded/);
  assert.match(d, /ctx\.updatedBy=row\.updated_by/);
  assert.doesNotMatch(src, /selectedTooth/, 'no toca la pieza seleccionada');
});

test('versiones, copias en mobile/www y texto mínimo de 12 px', () => {
  for (const f of ['app.html', 'sw.js', 'mobile/www/app.html', 'mobile/www/sw.js']) {
    const t = read(f);
    assertAssetVersionAtLeast(t, 'smyl-patient-360.js', 60, f);
    assertAssetVersionAtLeast(t, 'smyl-patient-360.css', 39, f);
    for (const tag of ['smyl-oral-exploration.js?v=3', 'smyl-oral-exam-records.js?v=1', 'smyl-dental-record.js?v=44', 'smyl-case-workspace.js?v=71']) assert.ok(t.includes(tag), `${f}: ${tag}`);
  }
  assert.match(read('sw.js'), /const CACHE_VERSION = '[^']*-exploracion-bucal-v1(?:-[a-z0-9]+)*';/);
  const app = read('app.html');
  assert.ok(app.indexOf('smyl-oral-exploration.js') < app.indexOf('smyl-patient-360.js'));
  for (const f of ['smyl-oral-exploration.js', 'smyl-oral-exam-records.js', 'smyl-patient-360.js', 'smyl-patient-360.css', 'smyl-dental-record.js', 'smyl-case-workspace.js']) assert.equal(read(f), read('mobile/www/' + f), `copia ${f}`);
  assert.match(read('mobile/scripts/sync-web.js'), /smyl-oral-exploration\.js/);
  const css = read('smyl-patient-360.css'), block = css.slice(css.indexOf('Exploración bucal (solo lectura)'));
  assert.ok(block.includes('.p360-ex-card'));
  assert.doesNotMatch(block, /font(-size)?:[^;}]*\b(1[01]|[0-9])px/);
});

/* ── Fase 2: registros complementarios ── */
const plaqueRow = (id, extra = {}) => ({ id, kind: 'plaque', exam_date: '2026-11-10', data: { examined: ['11', '12', '13', '14'], plaque: { 11: ['M', 'V'] } }, score: 12.5, notes: '', supersedes: null, correction_reason: '', created_at: '2026-11-10T10:00:00Z', ...extra });
const occRow = (id, extra = {}) => ({ id, kind: 'occlusion_tmj', exam_date: '2026-11-12', data: { molar_right: 'I', molar_left: 'II', overbite_mm: 2, overjet_mm: 3 }, score: null, notes: '', supersedes: null, correction_reason: '', created_at: '2026-11-12T10:00:00Z', ...extra });
const rt = (el) => [...el.children].map((c) => c.textContent).filter(Boolean).join(' ');
const plain = (v) => JSON.parse(JSON.stringify(v));
const rec = (band, key) => band.querySelector(`[data-ex-rec="${key}"]`);
const ready0 = () => ready(docWith({ events: [finding(1, '16')], perio: closedExam() }));

test('registros complementarios: una fila por registro debajo de las dos tarjetas, antes de «Estudios de apoyo»; las tarjetas no cambian', { skip: skipDom }, async () => {
  const { band } = await build({ data: ready0(), rows: [plaqueRow('a'), occRow('b')] });
  assert.equal(band.querySelectorAll('.p360-ex-card').length, 2, 'siguen siendo dos tarjetas');
  const sec = band.querySelector('[data-ex-records]');
  assert.ok(sec, 'sección de registros');
  assert.equal(sec.previousElementSibling.className, 'p360-ex-grid');
  assert.equal(sec.nextElementSibling.dataset.exStudies, '1');
  assert.deepEqual([...sec.querySelectorAll('[data-ex-rec]')].map((r) => r.dataset.exRec), ['plaque', 'occlusion_tmj', 'soft_tissue']);
  assert.equal(text(sec.querySelector('h4')), 'Registros complementarios');
  const p = rec(band, 'plaque');
  assert.match(rt(p), /^Índice de placa \(O'Leary\) 12.5 % de caras con placa 10 nov 2026 Ver historial$/);
  assert.match(rt(rec(band, 'occlusion_tmj')), /Oclusión y ATM Molar: der\. Clase I · izq\. Clase II · Sobremordida 2 mm · Resalte 3 mm 12 nov 2026 Ver historial/);
  assert.equal(band.querySelectorAll('.p360-ex-card button').length, 2, 'las tarjetas conservan solo su botón «Ver»');
});

test('sin registros: «Sin registro» con «Registrar» si puede escribir; sin permiso de escritura no hay botón', { skip: skipDom }, async () => {
  const w1 = await build({ data: ready0(), canWrite: true });
  assert.match(rt(rec(w1.band, 'plaque')), /Sin registro Registrar$/);
  assert.equal(rec(w1.band, 'plaque').querySelector('button').textContent, 'Registrar');
  const w0 = await build({ data: ready0(), canWrite: false });
  assert.equal(rec(w0.band, 'plaque').querySelector('button'), null);
  assert.match(rt(rec(w0.band, 'plaque')), /Sin registro/);
  assert.equal(rec(w0.band, 'occlusion_tmj').querySelector('button'), null);
});

test('sin acceso: la banda dice «Sin acceso» y no muestra ni consulta registros complementarios', { skip: skipDom }, async () => {
  for (const args of [{ canRead: false, data: ready0() }, { data: { state: 'restricted' } }]) {
    const { band } = await build({ ...args, rows: [plaqueRow('a')] });
    assert.match(text(band.querySelector('h3')), /Sin acceso/);
    assert.equal(band.querySelectorAll('[data-ex-records], [data-ex-rec]').length, 0);
    assert.doesNotMatch(band.textContent, /placa|Oclusión|Tejidos blandos/);
  }
});

test('muestra el último registro NO corregido; el corregido queda en el historial marcado «Corregido»', { skip: skipDom }, async () => {
  const rows = [
    plaqueRow('nuevo', { exam_date: '2026-11-10', score: 25, supersedes: 'viejo', correction_reason: 'Faltaba una cara', created_at: '2026-11-11T10:00:00Z' }),
    plaqueRow('viejo', { exam_date: '2026-11-10', score: 12.5 }),
    plaqueRow('antiguo', { exam_date: '2026-09-01', score: 40 })
  ];
  const { band, w } = await build({ data: ready0(), rows, canWrite: true });
  assert.match(rt(rec(band, 'plaque')), /25 % de caras con placa 10 nov 2026/);
  rec(band, 'plaque').querySelector('button').click();
  const dlg = w.document.querySelector('[data-ex-history="plaque"]');
  assert.ok(dlg);
  const items = [...dlg.querySelectorAll('[data-ex-id]')];
  assert.deepEqual(items.map((i) => i.dataset.exId), ['nuevo', 'viejo', 'antiguo']);
  assert.match(items[1].textContent, /Corregido/); assert.equal(items[1].dataset.corrected, '1');
  assert.equal(items[1].querySelector('[data-ex-fix]'), null, 'lo ya corregido no se vuelve a corregir');
  assert.match(items[0].textContent, /Corrección/); assert.match(items[0].textContent, /Motivo de la corrección: Faltaba una cara/);
  assert.ok(items[0].querySelector('[data-ex-fix]') && items[2].querySelector('[data-ex-fix]'));
  assert.ok(dlg.querySelector('[data-ex-new]'));
  assert.equal(R.organize(rows).latest.plaque.id, 'nuevo');
});

test('tejidos blandos: solo lectura, dice si hay datos en antecedentes y lleva a esa sección', { skip: skipDom }, async () => {
  const a = await build({ data: ready0(), soft: { lips: 'Sin alteraciones', tongue: 'Normal', palate: '  ' } });
  assert.match(rt(rec(a.band, 'soft_tissue')), /Tejidos blandos Con datos en antecedentes \(2 zonas\) Solo lectura Ver antecedentes/);
  rec(a.band, 'soft_tissue').querySelector('button').click();
  assert.deepEqual(a.calls, ['background']);
  const b = await build({ data: ready0(), soft: {} });
  assert.match(rt(rec(b.band, 'soft_tissue')), /Sin datos en antecedentes/);
  const c = await build({ data: ready0(), soft: null });
  assert.match(rt(rec(c.band, 'soft_tissue')), /Sin datos en antecedentes/);
  assert.equal(R.softTissue({ soft_tissue: { lips: 'x' } }).count, 1);
  assert.doesNotMatch(recSrc, /smyl_save_clinical_background/, 'no duplica la captura de antecedentes');
});

test('migración sin aplicar: solo queda «Tejidos blandos»; otro error lo dice sin inventar ceros', { skip: skipDom }, async () => {
  const a = await build({ data: ready0(), recError: { code: '42P01', message: 'relation "smyl_oral_exam_records" does not exist' } });
  assert.deepEqual([...a.band.querySelectorAll('[data-ex-rec]')].map((r) => r.dataset.exRec), ['soft_tissue']);
  const b = await build({ data: ready0(), recError: { code: 'XX000', message: 'falla' } });
  assert.match(text(b.band.querySelector('[data-ex-records]')), /No se pudieron cargar los registros de placa y oclusión/);
  assert.equal(b.band.querySelector('[data-ex-rec="plaque"]'), null);
});

test('carreras: si la ficha ya no es la vigente, el resultado tardío no se pinta', { skip: skipDom }, async () => {
  let current = true;
  const { band } = await build({ data: ready0(), rows: [plaqueRow('a')], isCurrent: () => current });
  assert.ok(rec(band, 'plaque'));
  const b2 = await build({ data: ready0(), rows: [plaqueRow('a')], isCurrent: () => false });
  assert.equal(b2.band.querySelector('[data-ex-rec]'), null, 'ficha ya cambiada: no se pinta');
  assert.ok(current);
});

test('textos del servidor (notas, motivo) se escriben con textContent', { skip: skipDom }, async () => {
  const evil = '<img src=x onerror=alert(1)>';
  const { band, w } = await build({ data: ready0(), canWrite: true, rows: [plaqueRow('b', { notes: evil, supersedes: 'a', correction_reason: evil }), plaqueRow('a')] });
  rec(band, 'plaque').querySelector('button').click();
  assert.equal(w.document.querySelectorAll('img').length, 0);
  assert.match(w.document.querySelector('[data-ex-history]').textContent, /Notas: <img src=x onerror=alert\(1\)>/);
  assert.doesNotMatch(recSrc.replace(/\/\*[\s\S]*?\*\//, ''), /innerHTML|insertAdjacentHTML|outerHTML/);
});

test('formulario de placa: todos examinados por defecto, vista previa en vivo, «ausente» excluye el diente', { skip: skipDom }, async () => {
  const { band, w } = await build({ data: ready0(), canWrite: true });
  rec(band, 'plaque').querySelector('button').click();
  const dlg = w.document.querySelector('[data-ex-form="plaque"]'), pv = dlg.querySelector('[data-ex-preview]');
  assert.equal(dlg.querySelectorAll('.p360-ex-tooth').length, 32);
  assert.equal(dlg.querySelectorAll('.p360-ex-face').length, 128);
  assert.match(pv.textContent, /0 % de las caras examinadas · 0 de 128 caras con placa · 32 dientes examinados/);
  const face = (t, f) => dlg.querySelector(`.p360-ex-face[data-tooth="${t}"][data-face="${f}"]`);
  ['M', 'V', 'D', 'L'].forEach((f) => face('11', f).click()); face('16', 'M').click();
  assert.match(pv.textContent, /3.91 % .* 5 de 128 caras con placa · 32 dientes/);
  assert.equal(face('11', 'M').getAttribute('aria-pressed'), 'true');
  dlg.querySelector('[data-absent="18"]').click(); dlg.querySelector('[data-absent="28"]').click();
  assert.match(pv.textContent, /5 de 120 caras con placa · 30 dientes examinados/);
  assert.equal(face('18', 'M').disabled, true);
  dlg.querySelector('[data-absent="11"]').click(); // ausente borra las caras marcadas y las saca del cálculo
  assert.match(pv.textContent, /1 de 116 caras con placa · 29 dientes/);
  assert.match(pv.textContent, /el valor guardado lo calcula el servidor/);
  assert.equal(R.plaqueScore(['11', '12'], { 11: ['M'], 13: ['M'] }).pct, 12.5, 'placa en un diente no examinado no cuenta');
});

test('guardar placa: envía solo dientes examinados y caras, llama al servidor y recarga; el valor mostrado es el del servidor', { skip: skipDom }, async () => {
  let stored = [];
  const { band, w, rpcCalls } = await build({ data: ready0(), canWrite: true, rows: stored });
  rec(band, 'plaque').querySelector('button').click();
  const dlg = w.document.querySelector('[data-ex-form="plaque"]');
  dlg.querySelector('.p360-ex-face[data-tooth="16"][data-face="V"]').click();
  dlg.querySelector('[data-absent="18"]').click();
  dlg.querySelector('input[name=exam_date]').value = '2026-12-02';
  dlg.querySelector('textarea[name=notes]').value = ' Control ';
  dlg.querySelector('form').dispatchEvent(new w.Event('submit', { cancelable: true }));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(rpcCalls.length, 1);
  const a = rpcCalls[0].args;
  assert.equal(rpcCalls[0].name, 'smyl_add_oral_exam_record');
  assert.equal(a.p_patient_id, P); assert.equal(a.p_kind, 'plaque'); assert.equal(a.p_exam_date, '2026-12-02'); assert.equal(a.p_notes, 'Control');
  assert.equal(a.p_data.examined.length, 31); assert.ok(!a.p_data.examined.includes('18'));
  assert.deepEqual(plain(a.p_data.plaque), { 16: ['V'] });
  assert.equal(a.p_supersedes, null); assert.equal(a.p_correction_reason, null);
  assert.ok(!('score' in a.p_data), 'el porcentaje no se envía: lo calcula el servidor');
  assert.equal(w.document.querySelector('[data-ex-form]'), null, 'el diálogo se cierra');
  // sin ningún diente examinado no se envía
  rec(band, 'plaque').querySelector('button').click();
  const d2 = w.document.querySelector('[data-ex-form="plaque"]');
  d2.querySelectorAll('[data-absent]').forEach((c) => c.click());
  d2.querySelector('form').dispatchEvent(new w.Event('submit', { cancelable: true }));
  assert.equal(rpcCalls.length, 1);
  assert.match(d2.querySelector('.p360-ex-feedback').textContent, /al menos un diente/);
});

test('errores del servidor en pantalla: 42501 sin permiso y 22023 con su mensaje; el botón se reactiva', { skip: skipDom }, async () => {
  for (const [code, message, re] of [['42501', 'x', /No tienes permiso para registrar la exploración/], ['22023', 'Solo se admiten dientes permanentes (11 a 48).', /Solo se admiten dientes permanentes/]]) {
    const { band, w } = await build({ data: ready0(), canWrite: true, rpc: () => ({ data: null, error: { code, message } }) });
    rec(band, 'plaque').querySelector('button').click();
    const dlg = w.document.querySelector('[data-ex-form="plaque"]');
    dlg.querySelector('form').dispatchEvent(new w.Event('submit', { cancelable: true }));
    await new Promise((r) => setTimeout(r, 10));
    assert.match(dlg.querySelector('.p360-ex-feedback').textContent, re);
    assert.equal(dlg.querySelector('button[type=submit]').disabled, false);
    assert.ok(w.document.querySelector('[data-ex-form]'), 'el diálogo sigue abierto');
  }
});

test('corregir: formulario precargado, exige motivo y envía p_supersedes', { skip: skipDom }, async () => {
  const { band, w, rpcCalls } = await build({ data: ready0(), canWrite: true, rows: [plaqueRow('orig', { data: { examined: ['11', '12'], plaque: { 11: ['M'] } } })] });
  rec(band, 'plaque').querySelector('button').click();
  w.document.querySelector('[data-ex-fix="orig"]').click();
  const dlg = w.document.querySelector('[data-ex-form="plaque"]');
  assert.ok(dlg && !w.document.querySelector('[data-ex-history]'), 'el historial se cierra y abre el formulario');
  assert.equal(dlg.querySelector('input[name=exam_date]').value, '2026-11-10');
  assert.equal(dlg.querySelector('.p360-ex-face[data-tooth="11"][data-face="M"]').getAttribute('aria-pressed'), 'true');
  assert.equal(dlg.querySelector('[data-absent="13"]').checked, true, 'lo no examinado vuelve como ausente');
  assert.equal(dlg.querySelector('textarea[name=reason]').required, true);
  dlg.querySelector('.p360-ex-face[data-tooth="12"][data-face="D"]').click();
  dlg.querySelector('textarea[name=reason]').value = '  Faltaba la cara distal del 12  ';
  dlg.querySelector('form').dispatchEvent(new w.Event('submit', { cancelable: true }));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(rpcCalls[0].args.p_supersedes, 'orig'); assert.equal(rpcCalls[0].args.p_correction_reason, 'Faltaba la cara distal del 12');
  assert.deepEqual(plain(rpcCalls[0].args.p_data), { examined: ['11', '12'], plaque: { 11: ['M'], 12: ['D'] } });
});

test('oclusión y ATM: arma solo los campos llenados, línea media en mm solo si está desviada, valida rangos', { skip: skipDom }, async () => {
  const { band, w, rpcCalls } = await build({ data: ready0(), canWrite: true });
  rec(band, 'occlusion_tmj').querySelector('button').click();
  const dlg = w.document.querySelector('[data-ex-form="occlusion_tmj"]'), sub = () => dlg.querySelector('form').dispatchEvent(new w.Event('submit', { cancelable: true }));
  const f = (name) => dlg.querySelector(`[name=${name}]`), fb = () => dlg.querySelector('.p360-ex-feedback').textContent;
  sub(); assert.match(fb(), /al menos un dato/); assert.equal(rpcCalls.length, 0);
  const labels = [...dlg.querySelectorAll('.p360-ex-field > span')].map((x) => x.textContent);
  for (const l of ['Clase molar derecha', 'Clase molar izquierda', 'Clase canina derecha', 'Sobremordida vertical (mm)', 'Resalte horizontal (mm)', 'Línea media', 'Mordida abierta', 'Ruidos ATM derecha', 'Ruidos ATM izquierda', 'Dolor a la palpación derecha', 'Apertura máxima (mm)', 'Desviación en apertura']) assert.ok(labels.includes(l), l);
  assert.equal(f('midline_mm').closest('label').hidden, true, 'los mm de línea media se ocultan si no está desviada');
  f('overbite_mm').value = '99'; sub(); assert.match(fb(), /Sobremordida: escribe un valor entre -10 y 15 mm/); assert.equal(rpcCalls.length, 0);
  f('overbite_mm').value = '2.5'; f('molar_right').value = 'I'; f('midline').value = 'desviada_izquierda'; f('midline').onchange(); f('midline_mm').value = '1';
  f('open_bite').value = 'no'; f('tmj_pain_right').value = 'si'; f('tmj_sounds_left').value = 'chasquido'; f('max_opening_mm').value = '42';
  dlg.querySelector('.p360-ex-checks input[value=anterior]').checked = true;
  assert.equal(f('midline_mm').closest('label').hidden, false);
  sub(); await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(plain(rpcCalls[0].args.p_data), { molar_right: 'I', midline: 'desviada_izquierda', overbite_mm: 2.5, midline_mm: 1, max_opening_mm: 42, tmj_sounds_left: 'chasquido', open_bite: false, tmj_pain_right: true, crossbite: ['anterior'] });
  assert.equal(rpcCalls[0].args.p_kind, 'occlusion_tmj');
});

test('placa: interpretación solo descriptiva (porcentaje), sin umbrales ni afirmaciones normativas', () => {
  const code = recSrc.replace(/\/\*[\s\S]*?\*\//, '');
  assert.doesNotMatch(code, /bueno|malo|aceptable|excelente|deficiente|NOM-|cumple|riesgo/i);
  assert.match(R.describe({ kind: 'plaque', score: 37.5, data: { examined: ['11', '12'], plaque: { 11: ['M', 'V', 'D'] } } }).value, /^37.5 % de caras con placa$/);
});

test('el módulo de registros va antes de la banda en app.html y no se carga sin necesidad: sin módulo la banda sigue funcionando', { skip: skipDom }, async () => {
  const { band } = await build({ data: ready0(), noRecordsModule: true });
  assert.equal(band.querySelectorAll('.p360-ex-card').length, 2);
  assert.equal(band.querySelector('[data-ex-records]'), null);
  const app = read('app.html');
  assert.ok(app.indexOf('smyl-oral-exam-records.js') < app.indexOf('smyl-oral-exploration.js'));
  assert.match(read('smyl-patient-360.js'), /target==='background'/);
});

test('oclusión: la fila resume los primeros datos y el historial los muestra completos', () => {
  const row = { kind: 'occlusion_tmj', data: { molar_right: 'I', canine_left: 'II', overbite_mm: 2, overjet_mm: 3, midline: 'desviada_derecha', midline_mm: 1.5, crossbite: ['anterior'], open_bite: false, tmj_sounds_right: 'chasquido', tmj_pain_left: true, max_opening_mm: 44, opening_deviation: 'derecha' } };
  const d = R.describe(row);
  assert.match(d.value, / · y 8 más$/); assert.equal(d.lines.length, 11);
  assert.ok(d.lines.includes('Línea media desviada a la derecha 1.5 mm')); assert.ok(d.lines.includes('Dolor a la palpación izq.'));
});
