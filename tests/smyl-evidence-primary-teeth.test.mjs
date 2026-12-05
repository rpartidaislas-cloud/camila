// Piezas temporales (FDI 51-55, 61-65, 71-75, 81-85) en fotografías, radiografías, marcas y centro de evidencia (Fase 3c).
// Las pruebas con DOM usan jsdom: SMYL_JSDOM_DIR=/ruta/con/node_modules (si no, se omiten).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
const M = require('../smyl-dental-model.js');
const F = require('../smyl-photo-findings.js');
const PR = require('../smyl-photo-review-model.js');
const RX = require('../smyl-radiograph-review-model.js');
let JSDOM;
try { ({ JSDOM } = require(require.resolve('jsdom', { paths: [...(process.env.SMYL_JSDOM_DIR ? [resolve(process.env.SMYL_JSDOM_DIR)] : []), resolve('.')] }))); } catch { /* sin jsdom */ }
const skipDom = JSDOM ? false : 'Define SMYL_JSDOM_DIR (carpeta con node_modules/jsdom) para ejecutar la sección real.';

const T = '11111111-1111-4111-8111-111111111111', P = '22222222-2222-4222-8222-222222222222';
const uid = n => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`;
const SHA = 'a'.repeat(64), SHA2 = 'b'.repeat(64);
const PRIMARY = ['51', '52', '53', '54', '55', '61', '62', '63', '64', '65', '71', '72', '73', '74', '75', '81', '82', '83', '84', '85'];
const BAD = ['56', '59', '19', '90', '50', '86', '49', '10', '5', '555', '5a', ' 55'];

test('fotos: la pieza asignada por el profesional acepta temporales; lo demás se rechaza igual', () => {
  for (const ok of [...PRIMARY, '11', '16', '48']) assert.equal(F.tooth(ok), true, ok);
  for (const bad of [...BAD, '', null, 55, undefined]) assert.equal(F.tooth(bad), false, String(bad));
  // La nota que se agrega al odontograma por una observación confirmada en pieza temporal.
  const item = { confirmed: true, tooth: '55', text: 'Mancha oscura en molar temporal', origin: 'manual', photo: { view: 'frontal', sha256: SHA } };
  assert.match(F.recordNote(item, { caseId: '30000000-0000-4000-8000-000000000001' }), /Mancha oscura en molar temporal[\s\S]*Registro confirmado por el dentista · manual/);
  assert.throws(() => F.recordNote({ ...item, tooth: '56' }, { caseId: '30000000-0000-4000-8000-000000000001' }), /No se añadió nada/);
  // Si una salida de IA trajera una pieza temporal, no se rechaza todo el análisis: llega para revisión del profesional.
  const report = tooth => ({ schema: 1, images: [{ view: 'frontal', quality: 'usable', note: 'Imagen clara' }], findings: [{ id: 'f1', view: 'frontal', tooth, category: 'other', observation: 'Observación', evidence: 'Evidencia' }], limitations: [] });
  assert.equal(F.parse(report('75'), ['frontal']).findings[0].tooth, '75');
  assert.throws(() => F.parse(report('76'), ['frontal']), /No se añadió nada/);
});

test('revisión de fotos: un hallazgo en pieza temporal es válido; confirmarlo exige pieza y texto', () => {
  const doc = (tooth, state = 'pending') => ({ schema: 1, photos: [{ view: 'frontal', sha256: SHA }], analysis: null, items: [{ id: uid(1), sourceId: '', view: 'frontal', tooth, text: 'Nota', state }] });
  for (const tooth of [...PRIMARY, '16']) assert.equal(PR.validate(doc(tooth, 'confirmed')), true, tooth);
  assert.equal(PR.validate(doc('', 'pending')), true);
  assert.equal(PR.validate(doc('', 'confirmed')), false);
  for (const bad of BAD) assert.equal(PR.validate(doc(bad)), false, bad);
});

const study = { id: '11111111-1111-4111-8111-111111111111', type: 'panoramic', asset: { sha256: SHA2 } };
function rxDoc({ aiTooth = null, itemTooth = '', state = 'pending', x = .5 } = {}) {
  const report = { schema: 1, quality: 'usable', qualityNote: 'Calidad adecuada', observations: [{ id: 'r1', category: 'other', tooth: aiTooth, observation: 'Observación', evidence: 'Evidencia' }], limitations: [] };
  let d = RX.completed(RX.requested(RX.create(study)), { model: 'claude-opus-5-5', at: '2026-12-04T10:00:00.000Z', requestId: 'msg_prueba', report, locations: { r1: { x, y: .5 } } });
  d = structuredClone(d); d.items[0].tooth = itemTooth; d.items[0].state = state; if (state === 'confirmed') d.items[0].text = 'Conclusión del profesional';
  return d;
}

test('radiografías: el profesional puede asignar una pieza temporal; el validador no rechaza una salida de IA con temporal', () => {
  for (const tooth of [...PRIMARY, '16', '48']) assert.equal(RX.validate(rxDoc({ itemTooth: tooth, state: 'confirmed' }), study), true, tooth);
  assert.equal(RX.validate(rxDoc({ itemTooth: '' }), study), true);
  for (const bad of BAD) assert.equal(RX.validate(rxDoc({ itemTooth: bad }), study), false, bad);
  assert.equal(RX.validate(rxDoc({ aiTooth: '75' }), study), true, 'una observación de IA en 75 llega a revisión');
  assert.throws(() => rxDoc({ aiTooth: '76' }), /diente|FDI/i);
  // Posición en panorámica: lado y arcada también para temporales (5→1, 6→2, 7→3, 8→4); la distancia a la línea media solo para permanentes.
  assert.equal(RX.positionIssue('panoramic', '16', 0.9, 0.2), 'side', 'permanente: sigue avisando');
  for (const tooth of PRIMARY) { const q = String((Number(tooth[0]) - 5) + 1), twin = q + tooth[1]; assert.equal(RX.positionIssue('panoramic', tooth, 0.9, 0.2), RX.positionIssue('panoramic', twin, 0.9, 0.2), tooth); }
});

test('marcas de radiografía en el registro dental: el modelo acepta temporales y rechaza lo demás', () => {
  const doc = tooth => ({ schema: 1, teeth: {}, findings: { schema: 2, events: [] }, studies: [{ id: uid(2), type: 'panoramic', label: 'Panorámica', date: '2026-12-01', notes: '', asset: { path: `${T}/${P}/${uid(2)}/${SHA2}.png`, sha256: SHA2, mime: 'image/png', bytes: 1000 }, marks: [{ id: uid(3), x: .4, y: .4, tooth, note: 'Marca' }] }] });
  for (const ok of [...PRIMARY, '16', '']) assert.equal(M.validate(doc(ok), T, P), true, `marca ${ok || '(sin pieza)'}`);
  for (const bad of BAD) assert.equal(M.validate(doc(bad), T, P), false, `marca ${bad}`);
});

// SmylDentalProgress real (smyl-dental-record.js) con revisiones de foto y radiografía simuladas.
const CASE = uid(10);
async function loadRecord(document0, { photoItems = [], rxItems = [] } = {}) {
  const dom = new JSDOM('<!doctype html><body><section id="p-paciente-detalle" class="activa"><div class="clinic-layout"></div></section></body>', { runScripts: 'outside-only', url: 'https://example.test/' });
  const w = dom.window;
  for (const f of ['smyl-dental-model.js', 'smyl-photo-findings.js', 'smyl-analysis-workflow.js', 'smyl-photo-review-model.js', 'smyl-radiograph-review-model.js']) w.eval(read(f));
  w.SmylCaseModel = { uuid: v => M.uuid(v), same: (a, b) => JSON.stringify(a) === JSON.stringify(b) };
  w.tenantId = T; w.miRolEquipo = 'dueño'; w.pacienteActual = { id: P };
  w.structuredClone = v => structuredClone(v);
  w.sbTimeout = p => Promise.resolve(p);
  const chain = result => { const c = new Proxy({}, { get: (_, k) => k === 'then' ? (ok, ko) => Promise.resolve(result).then(ok, ko) : () => c }); return c; };
  const photoRow = { tenant_id: T, patient_id: P, case_id: CASE, revision: 1, updated_by: T, updated_at: '2026-12-02T10:00:00Z', document: { schema: 1, photos: [{ view: 'frontal', sha256: SHA }], analysis: null, items: photoItems } };
  const studyRow = document0.studies[0];
  const rxRow = studyRow && { tenant_id: T, patient_id: P, study_id: studyRow.id, revision: 1, updated_by: T, updated_at: '2026-12-02T10:00:00Z', document: Object.assign(rxDoc({ itemTooth: '' }), { study: { id: studyRow.id, type: studyRow.type, sha256: studyRow.asset.sha256 } }) };
  if (rxRow) rxRow.document.items = rxItems.map((i, k) => ({ ...rxRow.document.items[0], id: uid(40 + k), ...i }));
  const rows = { smyl_dental_records: { data: { tenant_id: T, patient_id: P, revision: 3, document: document0, updated_at: '2026-12-01T10:00:00Z', updated_by: T }, error: null }, smyl_photo_reviews: { data: photoItems.length ? [photoRow] : [], error: null }, smyl_radiograph_reviews: { data: rxItems.length ? [rxRow] : [], error: null } };
  w.sb = {
    auth: { getUser: () => Promise.resolve({ data: { user: { id: T, is_anonymous: false } }, error: null }), onAuthStateChange: () => {} },
    from: table => chain(rows[table] || { data: [], error: null }),
    rpc: () => chain({ data: null, error: null }),
    storage: { from: () => ({}) }
  };
  w.eval(read('smyl-dental-record.js'));
  await new Promise(r => w.addEventListener('smyl:dental-record-loaded', r, { once: true }));
  await new Promise(r => setTimeout(r, 50));
  return w;
}
const baseDoc = (extra = {}) => ({ schema: 1, teeth: {}, studies: [{ id: study.id, type: 'panoramic', label: 'Panorámica', date: '2026-12-01', notes: '', asset: { path: `${T}/${P}/${study.id}/${SHA2}.png`, sha256: SHA2, mime: 'image/png', bytes: 1000 }, marks: [] }], findings: { schema: 2, events: [] }, ...extra });
const photoItem = (n, tooth, state) => ({ id: uid(n), sourceId: '', view: 'frontal', tooth, text: 'Observación ' + tooth, state });

test('odontograma: fotos y radiografías confirmadas en piezas temporales llegan a la fila temporal, sin cambiar el modo guardado', { skip: skipDom }, async () => {
  const w = await loadRecord(baseDoc(), { photoItems: [photoItem(20, '55', 'confirmed'), photoItem(21, '16', 'confirmed'), photoItem(22, '62', 'pending')], rxItems: [{ tooth: '75', state: 'confirmed', text: 'Conclusión', x: .5, y: .5 }] });
  const map = w.SmylDentalProgress.map(T, P, CASE);
  assert.ok(map, 'el resumen está listo');
  assert.equal(map.primaryTeeth['55'].photo, 1);
  assert.equal(map.primaryTeeth['62'].photoPending, 1);
  assert.equal(map.primaryTeeth['62'].pending, 1);
  assert.equal(map.primaryTeeth['75'].radiograph, 1);
  assert.equal(map.teeth['16'].photo, 1, 'las permanentes siguen igual');
  assert.equal(map.teeth['55'], undefined, 'las temporales no se mezclan con `teeth` (periodontograma/conteos)');
  assert.equal(map.chosenDentition, 'permanent', 'el modo guardado no cambia');
  assert.equal(map.dentition, 'mixed', 'pero el dibujo no oculta las piezas con observaciones');
  assert.deepEqual(Object.keys(w.SmylDentalProgress.toothRadiographContext(T, P, '75') || {}).sort(), ['studies', 'tooth']);
  assert.equal(w.SmylDentalProgress.toothRadiographContext(T, P, '75').studies.length, 1);
});

test('odontograma: sin observaciones temporales (o descartadas) se dibuja como antes', { skip: skipDom }, async () => {
  const w = await loadRecord(baseDoc(), { photoItems: [photoItem(20, '16', 'confirmed'), photoItem(21, '55', 'rejected')] });
  const map = w.SmylDentalProgress.map(T, P, CASE);
  assert.equal(map.dentition, 'permanent');
  const w2 = await loadRecord(baseDoc({ dentition: 'primary' }), { photoItems: [photoItem(20, '16', 'confirmed')] });
  assert.equal(w2.SmylDentalProgress.map(T, P, CASE).dentition, 'mixed', 'dentición temporal con una observación en permanente: mixta');
});

test('contratos de fuente: selectores con grupo «Dientes temporales», rutas posicionales solo permanentes y versiones', () => {
  // Selectores donde el profesional elige pieza.
  assert.match(read('smyl-photo-review.js'), /group\.label='Dientes temporales';SmylToothMap\.primaryTeeth\.forEach/);
  assert.match(read('smyl-photo-review.js'), /dentition:mixed\?'mixed':'permanent'/);
  assert.match(read('smyl-clinical-photo-review.js'), /addTeethOptions\(tooth\)/);
  assert.match(read('smyl-clinical-photo-review.js'), /group\.label = 'Dientes temporales'/);
  assert.match(read('smyl-radiograph-review.js'), /¿Es un diente temporal\?/);
  assert.match(read('smyl-radiograph-review-v2.js'), /group\.label='Dientes temporales'/);
  assert.match(read('smyl-radiograph-validation.js'), /group\.label='Dientes temporales'/);
  assert.match(read('smyl-dental-record.js'), /group\.label='Dientes temporales';M\.primaryTeeth\.forEach\(t=>group\.append\(new Option\('Diente '\+t\+' \(temporal\)',t\)\)\);tooth\.append\(group\)/);
  // Validadores de pieza.
  const NEW = '[5-8][1-5]';
  for (const f of ['smyl-photo-findings.js', 'smyl-evidence-center.js', 'smyl-evidence-center-integration.js']) assert.ok(read(f).includes(NEW), f);
  assert.match(read('smyl-radiograph-review-model.js'), /D\?\.allTeeth\|\|D\?\.teeth/);
  assert.match(read('smyl-dental-model.js'), /allTeeth\.includes\(m\.tooth\)/);
  // Distancia a la línea media (ubicación automática) y salidas de IA: siguen solo con permanentes, a propósito.
  const rxModel = read('smyl-radiograph-review-model.js');
  assert.equal((rxModel.match(/\^\[1-4\]\[1-8\]\$/g) || []).length, 1, 'solo automaticPositionIssue (distancia) queda en permanentes');
  assert.match(read('smyl-radiograph-analysis-client.js'), /\^\[1-4\]\[1-8\]\$/);
  const edge = read('supabase/functions/claude/index.ts');
  assert.equal((edge.match(/pattern: "\^\[1-4\]\[1-8\]\$"/g) || []).length, 2, 'esquemas de la IA de fotos sin cambios');
  assert.ok(edge.includes('/^[1-4][1-8]$/.test(finding.tooth)'), 'validador de salida de IA de fotos sin cambios');
  // Versiones y copias.
  const app = read('app.html'), sw = read('sw.js');
  for (const tag of ['smyl-dental-model.js?v=7', 'smyl-photo-findings.js?v=2', 'smyl-radiograph-review-model.js?v=11', 'smyl-photo-review.js?v=6', 'smyl-clinical-photo-review.js?v=6',
    'smyl-evidence-center.js?v=19', 'smyl-evidence-center-integration.js?v=21', 'smyl-radiograph-review.js?v=35', 'smyl-radiograph-review-v2.js?v=7',
    'smyl-radiograph-validation.js?v=4', 'smyl-dental-record.js?v=43', 'smyl-radiograph-workbench.css?v=27']) {
    assert.ok(app.includes(tag), `app.html: ${tag}`);
    assert.ok(sw.includes(tag), `sw.js: ${tag}`);
  }
  assert.match(sw, /const CACHE_VERSION = '[^']*-evidencia-temporales-v1(?:-[a-z0-9]+)*';/);
  for (const f of ['smyl-dental-model.js', 'smyl-photo-findings.js', 'smyl-radiograph-review-model.js', 'smyl-photo-review.js', 'smyl-clinical-photo-review.js', 'smyl-evidence-center.js',
    'smyl-evidence-center-integration.js', 'smyl-radiograph-review.js', 'smyl-radiograph-review-v2.js', 'smyl-radiograph-validation.js', 'smyl-dental-record.js', 'smyl-radiograph-workbench.css', 'app.html', 'sw.js']) {
    assert.equal(read('mobile/www/' + f), read(f), `mobile/www/${f} idéntico`);
  }
});
