// Dentición temporal en el odontograma (Fase 3a): modelo, mapa, borrador del documento, plan y contratos de versión.
// Las pruebas con DOM usan jsdom: SMYL_JSDOM_DIR=/ruta/con/node_modules (si no, se omiten).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
const M = require('../smyl-dental-model.js');
const X = require('../smyl-oral-exploration.js');
let JSDOM;
try { ({ JSDOM } = require(require.resolve('jsdom', { paths: [...(process.env.SMYL_JSDOM_DIR ? [resolve(process.env.SMYL_JSDOM_DIR)] : []), resolve('.')] }))); } catch { /* sin jsdom */ }
const skipDom = JSDOM ? false : 'Define SMYL_JSDOM_DIR (carpeta con node_modules/jsdom) para ejecutar la sección real.';

const T = '11111111-1111-4111-8111-111111111111', P = '22222222-2222-4222-8222-222222222222';
const uid = n => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`;
const ev = (n, tooth, surface = 'whole', extra = {}) => ({ id: uid(n), tooth, surface, conditionCode: 'caries', condition: 'Caries', state: 'active', capture: 'touch', supersedes: null, sourceRef: null, ...extra });
const doc = (events = [], extra = {}, teeth = {}) => ({ schema: 1, teeth, studies: [], findings: { schema: 2, events }, ...extra });

test('modelo: 32 permanentes, 20 temporales y 52 en total; el periodontograma sigue con permanentes', () => {
  assert.equal(M.teeth.length, 32);
  assert.deepEqual(M.primaryTeeth, ['55', '54', '53', '52', '51', '61', '62', '63', '64', '65', '85', '84', '83', '82', '81', '71', '72', '73', '74', '75']);
  assert.equal(M.allTeeth.length, 52);
  assert.equal(M.isPrimary('55'), true);
  assert.equal(M.isPrimary('16'), false);
  assert.equal(M.validate(doc([], { dentition: 'mixed', periodontogram: { id: uid(9), date: '2026-12-01', status: 'draft', teeth: { 55: { MB: { depth: 3, margin: 0, bleeding: false } } }, summary: '' } }), T, P), false);
  assert.equal(M.validate(doc([], { periodontogram: { id: uid(9), date: '2026-12-01', status: 'draft', teeth: { 16: { MB: { depth: 3, margin: 0, bleeding: false } } }, summary: '' } }), T, P), true);
});

test('modelo: valida piezas y dentition igual que el servidor', () => {
  assert.equal(M.validate(doc([ev(1, '55', 'O'), ev(2, '75', 'O'), ev(3, '51', 'I'), ev(4, '16', 'O')], { dentition: 'mixed' }), T, P), true);
  assert.equal(M.validate(doc([ev(1, '85', 'M')], {}, { 65: { observation: '', action: '', status: 'pending' } }), T, P), true, 'sin dentition = permanente, sigue siendo válido');
  for (const tooth of ['56', '19', '59', '90', '50', '86', '10', '155', '']) {
    assert.equal(M.validate(doc([ev(1, tooth)], { dentition: 'mixed' }), T, P), false, `hallazgo ${tooth}`);
    assert.equal(M.validate(doc([], {}, { [tooth]: { observation: '', action: '', status: 'pending' } }), T, P), false, `nota ${tooth}`);
  }
  for (const value of ['Mixed', 'adult', '', null, 1, ['mixed']]) assert.equal(M.validate(doc([], { dentition: value }), T, P), false, JSON.stringify(value));
  for (const value of ['permanent', 'mixed', 'primary']) assert.equal(M.validate(doc([], { dentition: value }), T, P), true, value);
  // Superficies: incisivos y canino temporales usan I; molares temporales usan O.
  assert.equal(M.surfaceAllowed('52', 'I'), true);
  assert.equal(M.surfaceAllowed('53', 'I'), true);
  assert.equal(M.surfaceAllowed('52', 'O'), false);
  assert.equal(M.surfaceAllowed('54', 'O'), true);
  assert.equal(M.surfaceAllowed('85', 'I'), false);
  assert.equal(M.surfaceLabel('L', '55'), 'Palatina');
  assert.equal(M.surfaceLabel('L', '75'), 'Lingual');
});

test('modelo: cambiar de modo nunca borra hallazgos y no oculta piezas con registros vigentes', () => {
  const d = doc([ev(1, '55', 'O'), ev(2, '16', 'O'), ev(3, '75', 'O', { state: 'resolved' })], { dentition: 'mixed' });
  const before = JSON.stringify(d.findings);
  assert.deepEqual(M.setDentition(d, 'permanent'), { ok: false, reason: 'hidden', teeth: ['55'] }, '55 tiene un hallazgo vigente');
  assert.deepEqual(M.setDentition(d, 'primary'), { ok: false, reason: 'hidden', teeth: ['16'] });
  assert.equal(d.dentition, 'mixed');
  assert.deepEqual(M.setDentition(d, 'nope'), { ok: false, reason: 'invalid' });
  assert.equal(JSON.stringify(d.findings), before);
  // Resolver el hallazgo (evento nuevo que reemplaza al anterior) libera el cambio, y los eventos se conservan.
  d.findings.events.push(ev(4, '55', 'O', { state: 'resolved', supersedes: uid(1) }));
  assert.deepEqual(M.setDentition(d, 'permanent'), { ok: true });
  assert.equal('dentition' in d, false, 'permanente = clave ausente');
  assert.equal(d.findings.events.length, 4);
  assert.equal(M.validate(d, T, P), true);
  // Una nota escrita en una pieza temporal también la protege.
  const n = doc([], { dentition: 'mixed' }, { 54: { observation: 'Caries oclusal', action: '', status: 'pending' } });
  assert.equal(M.setDentition(n, 'permanent').ok, false);
});

test('modelo: el dibujo nunca oculta piezas con registros (modo efectivo)', () => {
  assert.equal(M.effectiveDentition(doc()), 'permanent');
  assert.equal(M.effectiveDentition(doc([], { dentition: 'primary' })), 'primary');
  assert.equal(M.effectiveDentition(doc([ev(1, '55')])), 'mixed', 'permanente con un temporal vigente se dibuja como mixta');
  assert.equal(M.effectiveDentition(doc([ev(1, '16')], { dentition: 'primary' })), 'mixed');
  assert.equal(M.effectiveDentition(doc([ev(1, '55', 'O', { state: 'resolved' })])), 'permanent');
});

test('exploración bucal: cuenta temporales y muestra la dentición solo si no es permanente', () => {
  const mixed = X.odontogram(doc([ev(1, '55'), ev(2, '16'), ev(3, '75')], { dentition: 'mixed' }));
  assert.equal(mixed.teethWithFindings, 3);
  assert.equal(mixed.dentition, 'mixed');
  assert.match(mixed.meta, /^Dentición mixta · 3 hallazgos vigentes$/);
  const primary = X.odontogram(doc([ev(1, '85')], { dentition: 'primary' }));
  assert.match(primary.meta, /^Dentición temporal · 1 hallazgo vigente$/);
  const permanent = X.odontogram(doc([ev(1, '16')]));
  assert.equal(permanent.meta, '1 hallazgo vigente');
  assert.equal(permanent.dentition, 'permanent');
  assert.equal(X.odontogram(doc([], { dentition: 'mixed' })).meta, 'Dentición mixta', 'la dentición se muestra aunque aún no haya hallazgos');
  assert.equal(X.odontogram(doc([])).meta, '');
});

function mapWindow() {
  const dom = new JSDOM('<!doctype html><body><div id="m"></div></body>', { runScripts: 'outside-only' });
  dom.window.eval(read('smyl-tooth-map.js'));
  return dom.window;
}

test('mapa: 32 permanentes, 20 temporales y 52 en mixta; sin opción = permanente', { skip: skipDom }, () => {
  const w = mapWindow(), host = w.document.getElementById('m');
  const count = (mode) => { w.SmylToothMap.render(host, { dentition: mode }); return host.querySelectorAll('.dr-tooth').length; };
  assert.equal(count(undefined), 32);
  assert.equal(count('permanent'), 32);
  assert.equal(count('primary'), 20);
  assert.equal(count('mixed'), 52);
  assert.equal(count('inventado'), 32, 'un modo desconocido se dibuja como permanente');
  w.SmylToothMap.render(host, { dentition: 'primary' });
  assert.deepEqual([...host.querySelectorAll('.dr-tooth')].map(b => b.dataset.tooth).sort(), [...w.SmylToothMap.primaryTeeth].sort());
  w.SmylToothMap.render(host, { dentition: 'mixed' });
  const small = [...host.querySelectorAll('.dr-tooth-primary')].map(b => b.dataset.tooth);
  assert.equal(small.length, 20, 'en mixta los temporales van en filas ligeras');
  assert.equal(host.dataset.dentition, 'mixed');
  assert.ok(host.querySelector('.dr-primary-label'));
  // Orden por cuadrante: 55-51 | 61-65 arriba y 85-81 | 71-75 abajo.
  const row = (ids) => ids.map(id => host.querySelector(`[data-tooth="${id}"]`).style.left).map(parseFloat);
  const sorted = a => [...a].sort((x, y) => x - y);
  assert.deepEqual(row(['55', '54', '53', '52', '51', '61', '62', '63', '64', '65']), sorted(row(['55', '54', '53', '52', '51', '61', '62', '63', '64', '65'])));
  assert.deepEqual(row(['85', '84', '83', '82', '81', '71', '72', '73', '74', '75']), sorted(row(['85', '84', '83', '82', '81', '71', '72', '73', '74', '75'])));
  // Seleccionar una pieza temporal y el estado por pieza llegan a quien monta el mapa.
  const picked = [];
  w.SmylToothMap.render(host, { dentition: 'primary', onSelect: t => picked.push(t), state: t => ({ label: t === '55' ? 'Caries' : '', className: t === '55' ? 'cw-map-manual' : '' }) });
  host.querySelector('[data-tooth="55"]').click();
  assert.deepEqual(picked, ['55']);
  assert.match(host.querySelector('[data-tooth="55"]').getAttribute('aria-label'), /Diente 55 temporal · Caries/);
  assert.ok(host.querySelector('[data-tooth="55"]').classList.contains('cw-map-manual'));
});

test('selector de dentición: tres opciones accesibles y avisa solo si cambia', { skip: skipDom }, () => {
  const w = mapWindow(), calls = [];
  const box = w.SmylToothMap.dentitionControl({ value: 'mixed', onChange: v => calls.push(v) });
  const buttons = [...box.querySelectorAll('button')];
  assert.deepEqual(buttons.map(b => b.textContent), ['Permanente', 'Mixta', 'Temporal']);
  assert.deepEqual(buttons.map(b => b.getAttribute('aria-pressed')), ['false', 'true', 'false']);
  assert.equal(box.getAttribute('role'), 'group');
  assert.match(box.textContent, /^Dentición:/);
  buttons[1].click(); buttons[2].click();
  assert.deepEqual(calls, ['primary']);
  const off = w.SmylToothMap.dentitionControl({ disabled: true });
  assert.ok([...off.querySelectorAll('button')].every(b => b.disabled));
});

// SmylDentalProgress real (smyl-dental-record.js) con un servicio simulado: lo que alimenta el plan nunca incluye temporales.
async function loadRecord(document0) {
  const dom = new JSDOM('<!doctype html><body><section id="p-paciente-detalle" class="activa"><div class="clinic-layout"></div></section></body>', { runScripts: 'outside-only', url: 'https://example.test/' });
  const w = dom.window;
  w.eval(read('smyl-dental-model.js'));
  w.SmylCaseModel = { uuid: v => M.uuid(v), same: (a, b) => JSON.stringify(a) === JSON.stringify(b) };
  w.tenantId = T; w.miRolEquipo = 'dueño'; w.pacienteActual = { id: P };
  w.structuredClone = v => structuredClone(v);
  w.sbTimeout = p => Promise.resolve(p);
  const chain = (result) => { const c = new Proxy({}, { get: (_, k) => k === 'then' ? (ok, ko) => Promise.resolve(result).then(ok, ko) : () => c }); return c; };
  w.sb = {
    auth: { getUser: () => Promise.resolve({ data: { user: { id: T, is_anonymous: false } }, error: null }), onAuthStateChange: () => {} },
    from: table => chain(table === 'smyl_dental_records' ? { data: { tenant_id: T, patient_id: P, revision: 3, document: document0, updated_at: '2026-12-01T10:00:00Z', updated_by: T }, error: null } : { data: [], error: null }),
    rpc: () => chain({ data: null, error: null }),
    storage: { from: () => ({}) }
  };
  w.eval(read('smyl-dental-record.js'));
  await new Promise(r => w.addEventListener('smyl:dental-record-loaded', r, { once: true }));
  if (!w.SmylDentalProgress.findings(T, P)) throw new Error('el registro simulado no cargó: ' + JSON.stringify(w.SmylDentalProgress.access(T, P)) + ' ' + w.document.querySelector('.dr-status')?.textContent);
  return w;
}

test('plan (Fase 3b): los hallazgos temporales llegan a las sugerencias y al borrador de plan igual que los permanentes', { skip: skipDom }, async () => {
  const w = await loadRecord(doc([ev(1, '16', 'O'), ev(2, '55', 'O'), ev(3, '75', 'O')], { dentition: 'mixed' }, { 64: { observation: 'Caries distal', action: 'Controlar', status: 'pending' }, 26: { observation: 'Nota permanente', action: '', status: 'pending' } }));
  const P_ = w.SmylDentalProgress;
  const found = P_.findings(T, P);
  assert.deepEqual(Array.from(found, f => f.tooth).sort(), ['16', '55', '75'], 'permanentes y temporales alimentan las sugerencias del plan');
  assert.equal(P_.primaryFindings, undefined, 'ya no hay aviso de «aún no se pueden presupuestar»');
  const context = P_.planContext(T, P, uid(900));
  assert.deepEqual(Array.from(context.evidence).filter(e => e.source === 'professional_finding').map(e => e.tooth).sort(), ['16', '55', '75']);
  assert.deepEqual(Array.from(context.evidence).filter(e => e.source === 'manual_map').map(e => e.tooth).sort(), ['26', '64'], 'la nota de la 64 también es evidencia del plan');
  // El resumen del mapa sigue separando las temporales (`teeth` = solo permanentes para periodontograma y conteos).
  const map = P_.map(T, P, null);
  assert.equal(map.dentition, 'mixed');
  assert.deepEqual(Object.keys(map.teeth).sort(), [...M.teeth].sort());
  assert.deepEqual(Object.keys(map.primaryTeeth).sort(), [...M.primaryTeeth].sort());
  assert.equal(map.primaryTeeth['55'].findings, 1);
  assert.equal(map.teeth['16'].findings, 1);
  // Piezas temporales consultables para el editor de hallazgos.
  assert.equal(P_.findingsForTooth(T, P, '55').findings.length, 1);
  assert.equal(P_.findingsForTooth(T, P, '56'), null);
});

test('borrador: cambiar de dentición no borra hallazgos y protege piezas con registros', { skip: skipDom }, async () => {
  const w = await loadRecord(doc([ev(1, '16', 'O'), ev(2, '55', 'O')], { dentition: 'mixed' }));
  const P_ = w.SmylDentalProgress, updates = [];
  w.addEventListener('smyl:dental-context-updated', e => updates.push(e.detail.reason));
  const blocked = P_.setDentition(T, P, 'permanent');
  assert.equal(JSON.stringify(blocked), JSON.stringify({ ok: false, reason: 'hidden', teeth: ['55'] }));
  assert.equal(P_.map(T, P, null).dentition, 'mixed');
  assert.deepEqual(updates, [], 'un cambio rechazado no ensucia el borrador');
  assert.equal(P_.setDentition(T, P, 'mixed').ok, true);
  // Un nuevo hallazgo temporal queda en el borrador y se valida con el modelo.
  P_.addFinding(T, P, { tooth: '84', surface: 'O', conditionCode: 'caries', condition: 'Caries' });
  assert.throws(() => P_.addFinding(T, P, { tooth: '56', surface: 'O', conditionCode: 'caries', condition: 'Caries' }));
  assert.throws(() => P_.addFinding(T, P, { tooth: '52', surface: 'O', conditionCode: 'caries', condition: 'Caries' }), /válido|Completa/);
  assert.equal(P_.map(T, P, null).primaryTeeth['84'].findings, 1);
  assert.equal(P_.findings(T, P).length, 3, 'el borrador temporal también entra a las sugerencias');
});

test('borrador: sin dentición (documento antiguo) se comporta como permanente y cambia a temporal sin borrar', { skip: skipDom }, async () => {
  const w = await loadRecord(doc([ev(1, '16', 'O')]));
  const P_ = w.SmylDentalProgress;
  assert.equal(P_.map(T, P, null).dentition, 'permanent');
  assert.equal(P_.setDentition(T, P, 'primary').ok, false, 'la 16 tiene un hallazgo vigente');
  assert.equal(P_.setDentition(T, P, 'mixed').ok, true);
  assert.equal(P_.map(T, P, null).dentition, 'mixed');
  assert.equal(P_.map(T, P, null).chosenDentition, 'mixed');
  assert.equal(P_.setDentition(T, P, 'permanent').ok, true);
  assert.equal(P_.map(T, P, null).chosenDentition, 'permanent');
});

test('contratos de fuente: selector, plan con temporales, versiones y copias en mobile/www', () => {
  const ws = read('smyl-case-workspace.js');
  assert.doesNotMatch(ws, /aún no se pueden presupuestar|primaryFindings|primaryNotice/, 'el aviso de la Fase 3a ya no existe');
  assert.match(ws, /dentition:filter==='periodontal'\?'permanent'/, 'el periodontograma solo dibuja permanentes');
  assert.match(ws, /Nada se borra/);
  const rec = read('smyl-dental-record.js');
  assert.doesNotMatch(rec, /filter\(f=>!M\.isPrimary\(f\.tooth\)\)|filter\(item=>!M\.isPrimary/, 'findings() y planContext ya no excluyen temporales');
  assert.doesNotMatch(rec, /if\(M\.isPrimary\(tooth\)\)continue/);
  const app = read('app.html'), sw = read('sw.js');
  for (const tag of ['smyl-dental-model.js?v=7', 'smyl-tooth-map.js?v=4', 'smyl-dental-record.js?v=44', 'smyl-dental-record.css?v=7', 'smyl-case-workspace.js?v=71', 'smyl-case-workspace.css?v=48', 'smyl-oral-exploration.js?v=3', 'smyl-dental-finding-editor.js?v=3']) {
    assert.ok(app.includes(tag), `app.html: ${tag}`);
    assert.ok(sw.includes(tag), `sw.js: ${tag}`);
  }
  for (const f of ['my-smyl.html', 'my-smyl-private.html']) assert.ok(read(f).includes('smyl-tooth-map.js?v=4'), f);
  assert.match(sw, /const CACHE_VERSION = '[^']*-denticion-temporal-v1(?:-[a-z0-9]+)*';/);
  for (const f of ['smyl-dental-model.js', 'smyl-tooth-map.js', 'smyl-dental-record.js', 'smyl-dental-record.css', 'smyl-case-workspace.js', 'smyl-case-workspace.css', 'smyl-oral-exploration.js', 'smyl-dental-finding-editor.js', 'app.html', 'sw.js', 'my-smyl.html', 'my-smyl-private.html']) {
    assert.equal(read('mobile/www/' + f), read(f), `mobile/www/${f} idéntico`);
  }
});
