// Pendientes de la Fase 3c (dentición temporal): «Mixta» forzada por evidencia, con explicación al cambiar de modo, y
// verificación de lado/arcada en panorámica también para temporales.
// Las pruebas con DOM usan jsdom: SMYL_JSDOM_DIR=/ruta/con/node_modules (si no, se omiten).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
const M = require('../smyl-dental-model.js');
let JSDOM;
try { ({ JSDOM } = require(require.resolve('jsdom', { paths: [...(process.env.SMYL_JSDOM_DIR ? [resolve(process.env.SMYL_JSDOM_DIR)] : []), resolve('.')] }))); } catch { /* sin jsdom */ }
const skipDom = JSDOM ? false : 'Define SMYL_JSDOM_DIR (carpeta con node_modules/jsdom) para ejecutar la sección real.';

const T = '11111111-1111-4111-8111-111111111111', P = '22222222-2222-4222-8222-222222222222';
const uid = n => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`;
const ev = (n, tooth, surface = 'whole') => ({ id: uid(n), tooth, surface, conditionCode: 'caries', condition: 'Caries', state: 'active', capture: 'touch', supersedes: null, sourceRef: null });
const sha = 'a'.repeat(64);
const study = (n, marks) => ({ id: uid(n), type: 'panoramic', label: 'Panorámica', date: '2026-11-01', notes: '', marks: marks.map((tooth, i) => ({ id: uid(n * 100 + i + 1), x: 0.3, y: 0.3, note: 'Marca', tooth })), asset: { mime: 'image/png', bytes: 2048, sha256: sha, path: `${T}/${P}/${uid(n)}/${sha}.png` } });
const doc = ({ events = [], studies = [], dentition } = {}) => ({ schema: 1, teeth: {}, studies, findings: { schema: 2, events }, ...(dentition ? { dentition } : {}) });

// ── Panorámica: lado y arcada también para temporales ──
test('panorámica: una pieza temporal del lado o arcada equivocados se avisa igual que su permanente', () => {
  globalThis.window = globalThis.window || globalThis;
  globalThis.SmylDentalModel = M;
  const RX = require('../smyl-radiograph-review-model.js');
  // 55 (superior derecha del paciente = izquierda de la imagen) y 85 (inferior derecha) se comportan como 15 y 45; 61/71 como 21/31.
  const pairs = [['55', '15'], ['51', '11'], ['61', '21'], ['65', '25'], ['71', '31'], ['75', '35'], ['81', '41'], ['85', '45']];
  for (const [primary, permanent] of pairs) {
    for (const [x, y] of [[0.2, 0.3], [0.8, 0.3], [0.2, 0.75], [0.8, 0.75], [0.5, 0.5]]) {
      assert.equal(RX.positionIssue('panoramic', primary, x, y), RX.positionIssue('panoramic', permanent, x, y), `${primary} en (${x},${y}) = ${permanent}`);
    }
  }
  assert.equal(RX.positionIssue('panoramic', '55', 0.9, 0.3), 'side', '55 a la derecha de la imagen está del lado equivocado');
  assert.equal(RX.positionIssue('panoramic', '55', 0.2, 0.85), 'arch', '55 abajo está en la arcada equivocada');
  assert.equal(RX.positionIssue('panoramic', '55', 0.2, 0.3), '', 'bien ubicada no avisa');
  assert.equal(RX.positionIssue('periapical', '55', 0.9, 0.9), '', 'fuera de panorámica no aplica');
  for (const bad of ['56', '59', '50', '90']) assert.equal(RX.positionIssue('panoramic', bad, 0.9, 0.9), '', `${bad} no es pieza válida`);
  // Ubicación automática: a una temporal solo se le aplica lado y arcada (la distancia a la línea media está calibrada para permanentes).
  assert.equal(RX.automaticPositionIssue('panoramic', '55', 0.9, 0.3), 'side');
  assert.equal(RX.automaticPositionIssue('panoramic', '85', 0.2, 0.2), 'arch');
  assert.equal(RX.automaticPositionIssue('panoramic', '51', 0.2, 0.3), '', 'sin chequeo de distancia para temporales: no se inventa anatomía infantil');
  assert.equal(RX.automaticPositionIssue('panoramic', '11', 0.2, 0.3), 'tooth', 'la permanente sí conserva el chequeo de distancia');
});

// ── Registro dental real con servicio simulado ──
async function loadRecord(document0, { evidence = [], archived = [] } = {}) {
  const dom = new JSDOM('<!doctype html><body><section id="p-paciente-detalle" class="activa"><div class="clinic-layout"></div></section></body>', { runScripts: 'outside-only', url: 'https://example.test/' });
  const w = dom.window;
  w.eval(read('smyl-dental-model.js'));
  w.SmylCaseModel = { uuid: v => M.uuid(v), same: (a, b) => JSON.stringify(a) === JSON.stringify(b) };
  w.tenantId = T; w.miRolEquipo = 'dueño'; w.pacienteActual = { id: P };
  w.structuredClone = v => structuredClone(v);
  w.sbTimeout = p => Promise.resolve(p);
  // Centro de evidencia: hallazgos confirmados con pieza.
  w.SmylClinicalPhotoService = { list: async () => ({ studies: [{ id: uid(700), display_name: 'Foto', modality: 'photograph', findings: evidence.map((tooth, i) => ({ id: uid(800 + i), label: 'Lesión', anatomy: { fdi: tooth }, latestDecision: { state: 'confirmed' } })) }] }) };
  const chain = (result) => { const c = new Proxy({}, { get: (_, k) => k === 'then' ? (ok, ko) => Promise.resolve(result).then(ok, ko) : () => c }); return c; };
  const rows = {
    smyl_dental_records: { data: { tenant_id: T, patient_id: P, revision: 3, document: document0, updated_at: '2026-12-01T10:00:00Z', updated_by: T }, error: null },
    smyl_dental_study_archives: { data: archived.map(id => ({ study_id: id, status: 'archived', reason: 'duplicate', note: '', archived_at: '2026-12-01T10:00:00Z', archived_by: T, restored_at: null })), error: null }
  };
  w.sb = {
    auth: { getUser: () => Promise.resolve({ data: { user: { id: T, is_anonymous: false } }, error: null }), onAuthStateChange: () => {} },
    from: table => chain(rows[table] || { data: [], error: null }),
    rpc: () => chain({ data: null, error: null }),
    storage: { from: () => ({}) }
  };
  const evidenceLoaded = new Promise(r => w.addEventListener('smyl:dental-context-updated', e => { if (e.detail?.reason === 'evidence') r(); }));
  w.eval(read('smyl-dental-record.js'));
  await new Promise(r => w.addEventListener('smyl:dental-record-loaded', r, { once: true }));
  await evidenceLoaded;
  await new Promise(r => setTimeout(r, 20));
  if (!w.SmylDentalProgress.findings(T, P)) throw new Error('el registro simulado no cargó');
  return w;
}

test('una marca de radiografía en una temporal fuerza «Mixta» y el cambio a permanente se explica', { skip: skipDom }, async () => {
  const w = await loadRecord(doc({ events: [ev(1, '16')], studies: [study(1, ['75', ''])] }));
  const P_ = w.SmylDentalProgress;
  const map = P_.map(T, P, null);
  assert.equal(map.chosenDentition, 'permanent');
  assert.equal(map.dentition, 'mixed', 'la 75 marcada en la radiografía no se esconde');
  assert.equal(JSON.stringify(P_.setDentition(T, P, 'permanent')), JSON.stringify({ ok: false, reason: 'evidence', teeth: ['75'] }));
  assert.equal(JSON.stringify(P_.setDentition(T, P, 'primary')), JSON.stringify({ ok: false, reason: 'hidden', teeth: ['16'] }), 'los registros vigentes se informan primero');
  assert.equal(P_.setDentition(T, P, 'mixed').ok, true, 'mixta siempre se puede');
  assert.equal(P_.map(T, P, null).chosenDentition, 'mixed');
});

test('una marca en un estudio archivado no fuerza «Mixta»', { skip: skipDom }, async () => {
  const w = await loadRecord(doc({ studies: [study(2, ['75'])] }), { archived: [uid(2)] });
  const P_ = w.SmylDentalProgress;
  assert.equal(P_.map(T, P, null).dentition, 'permanent');
  assert.equal(P_.setDentition(T, P, 'primary').ok, true);
  assert.equal(P_.setDentition(T, P, 'permanent').ok, true);
});

test('un hallazgo confirmado del centro de evidencia fuerza «Mixta» en ambos sentidos', { skip: skipDom }, async () => {
  const w = await loadRecord(doc({ dentition: 'primary' }), { evidence: ['26'] });
  const P_ = w.SmylDentalProgress;
  assert.equal(P_.map(T, P, null).dentition, 'mixed', 'la 26 (permanente) con evidencia no se oculta en modo temporal');
  assert.equal(JSON.stringify(P_.setDentition(T, P, 'primary')), JSON.stringify({ ok: false, reason: 'evidence', teeth: ['26'] }));
  assert.equal(P_.setDentition(T, P, 'permanent').ok, true, 'permanente no oculta la 26');
  assert.equal(P_.map(T, P, null).dentition, 'permanent');
});

test('contratos: mensaje del expediente, caso enviado, versiones y copias', () => {
  const ws = read('smyl-case-workspace.js');
  assert.match(ws, /setDentition\?\.\(ctx\.tenant,ctx\.patient,next,ctx\.selected\?\.row\?\.id\|\|null\)/, 'el expediente envía el caso para contar sus fotos');
  assert.match(ws, /result\?\.reason==='evidence'/);
  assert.match(ws, /Se mantiene Dentición mixta: hay observaciones de fotografía, radiografía o evidencia clínica/);
  assert.match(ws, /note\.textContent=/, 'el aviso se pinta con textContent');
  const rec = read('smyl-dental-record.js');
  assert.match(rec, /function evidenceTeeth\(ctx,caseId\)/);
  assert.match(rec, /for\(const study of activeStudies\(ctx\)\)for\(const mark of study\.marks\|\|\[\]\)/, 'solo cuentan estudios activos');
  assert.match(rec, /ctx\.evidenceSources\|\|\[\]/);
  const app = read('app.html'), sw = read('sw.js');
  for (const tag of ['smyl-dental-record.js?v=44', 'smyl-case-workspace.js?v=71', 'smyl-radiograph-review-model.js?v=11']) {
    assert.ok(app.includes(tag), `app.html: ${tag}`);
    assert.ok(sw.includes(tag), `sw.js: ${tag}`);
  }
  assert.match(sw, /const CACHE_VERSION = '[^']*-denticion-avisos-v1(?:-[a-z0-9]+)*';/);
  for (const f of ['smyl-dental-record.js', 'smyl-case-workspace.js', 'smyl-radiograph-review-model.js', 'app.html', 'sw.js']) assert.equal(read('mobile/www/' + f), read(f), `mobile/www/${f}`);
});
