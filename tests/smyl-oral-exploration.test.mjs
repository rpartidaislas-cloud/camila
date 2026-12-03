// Historia clínica → «Exploración bucal» (solo lectura): resumen, tarjetas idénticas, sin acceso, aviso no bloqueante y versiones.
// Las pruebas con DOM usan jsdom si está disponible: SMYL_JSDOM_DIR=/ruta/con/node_modules (si no, se omiten).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
const X = require('../smyl-oral-exploration.js');
const src = read('smyl-oral-exploration.js');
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

function build({ data, canRead = true, files = [], actors } = {}) {
  const dom = new JSDOM('<!doctype html><body><div id="host"><nav class="p360-hc-index"><button data-hc-goto="background">5 · Antecedentes</button><div class="p360-hc-progress"></div></nav><div class="p360-hc-main"><section class="p360-hc-band" id="p360-hc-background"></section><footer class="p360-hc-footer"></footer></div></div></body>', { runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  w.SmylDentalProgress = { exploration: () => data };
  w.eval(src);
  const calls = [];
  const host = w.document.getElementById('host');
  return w.SmylOralExploration.mount({ host, tenant: T, patient: P, canRead, actor: 'me', studyFiles: () => files, actors, go: (t) => calls.push(t), isCurrent: () => true })
    .then((ok) => ({ w, host, calls, ok, band: w.document.getElementById('p360-hc-exploration') }));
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
  assert.match(ws, /if\(id==='plan'\)syncExplorationNotice\(ctx\)/);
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
    for (const tag of ['smyl-oral-exploration.js?v=1', 'smyl-patient-360.js?v=53', 'smyl-patient-360.css?v=31', 'smyl-dental-record.js?v=39', 'smyl-case-workspace.js?v=68']) assert.ok(t.includes(tag), `${f}: ${tag}`);
  }
  assert.match(read('sw.js'), /const CACHE_VERSION = '[^']*-exploracion-bucal-v1(?:-[a-z0-9]+)*';/);
  const app = read('app.html');
  assert.ok(app.indexOf('smyl-oral-exploration.js') < app.indexOf('smyl-patient-360.js'));
  for (const f of ['smyl-oral-exploration.js', 'smyl-patient-360.js', 'smyl-patient-360.css', 'smyl-dental-record.js', 'smyl-case-workspace.js']) assert.equal(read(f), read('mobile/www/' + f), `copia ${f}`);
  assert.match(read('mobile/scripts/sync-web.js'), /smyl-oral-exploration\.js/);
  const css = read('smyl-patient-360.css'), block = css.slice(css.indexOf('Exploración bucal (solo lectura)'));
  assert.ok(block.includes('.p360-ex-card'));
  assert.doesNotMatch(block, /font(-size)?:[^;}]*\b(1[01]|[0-9])px/);
});
