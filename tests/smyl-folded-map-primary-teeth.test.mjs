// El mapa plegado del expediente («Mapa dental y radiografías») dibuja la dentición del paciente con el mismo mapa compartido
// del expediente de caso (smyl-tooth-map.js): permanente, temporal o mixta, y «mixta» cuando hay evidencia en una pieza que el
// modo elegido ocultaría. Las pruebas con DOM usan jsdom: SMYL_JSDOM_DIR=/ruta/con/node_modules (si no, se omiten).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
let JSDOM;
try { ({ JSDOM } = require(require.resolve('jsdom', { paths: [...(process.env.SMYL_JSDOM_DIR ? [resolve(process.env.SMYL_JSDOM_DIR)] : []), resolve('.')] }))); } catch { /* sin jsdom */ }
const skipDom = JSDOM ? false : 'Define SMYL_JSDOM_DIR (carpeta con node_modules/jsdom) para ejecutar la sección real.';

const T = '11111111-1111-4111-8111-111111111111', P = '22222222-2222-4222-8222-222222222222';
const uid = n => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`;
const ev = (n, tooth) => ({ id: uid(n), tooth, surface: 'whole', conditionCode: 'caries', condition: 'Caries', state: 'active', capture: 'touch', supersedes: null, sourceRef: null });
const sha = 'b'.repeat(64);
const study = (n, marks) => ({ id: uid(n), type: 'panoramic', label: 'Panorámica', date: '2026-11-01', notes: '', marks: marks.map((tooth, i) => ({ id: uid(n * 100 + i + 1), x: 0.3, y: 0.3, note: 'Marca', tooth })), asset: { mime: 'image/png', bytes: 2048, sha256: sha, path: `${T}/${P}/${uid(n)}/${sha}.png` } });
const doc = ({ events = [], studies = [], dentition } = {}) => ({ schema: 1, teeth: {}, studies, findings: { schema: 2, events }, ...(dentition ? { dentition } : {}) });
const PRIMARY = ['51', '52', '53', '54', '55', '61', '62', '63', '64', '65', '71', '72', '73', '74', '75', '81', '82', '83', '84', '85'];

async function loadRecord(document0) {
  const dom = new JSDOM('<!doctype html><body><section id="p-paciente-detalle" class="activa"><div class="clinic-layout"></div></section></body>', { runScripts: 'outside-only', url: 'https://example.test/' });
  const w = dom.window;
  w.eval(read('smyl-dental-model.js'));
  w.eval(read('smyl-tooth-map.js'));
  w.SmylCaseModel = { uuid: v => w.SmylDentalModel.uuid(v), same: (a, b) => JSON.stringify(a) === JSON.stringify(b) };
  w.tenantId = T; w.miRolEquipo = 'dueño'; w.pacienteActual = { id: P };
  w.structuredClone = v => structuredClone(v);
  w.sbTimeout = p => Promise.resolve(p);
  const chain = (result) => { const c = new Proxy({}, { get: (_, k) => k === 'then' ? (ok, ko) => Promise.resolve(result).then(ok, ko) : () => c }); return c; };
  const rows = { smyl_dental_records: { data: { tenant_id: T, patient_id: P, revision: 3, document: document0, updated_at: '2026-12-01T10:00:00Z', updated_by: T }, error: null } };
  w.sb = {
    auth: { getUser: () => Promise.resolve({ data: { user: { id: T, is_anonymous: false } }, error: null }), onAuthStateChange: () => {} },
    from: table => chain(rows[table] || { data: [], error: null }),
    rpc: () => chain({ data: null, error: null }),
    storage: { from: () => ({}) }
  };
  w.eval(read('smyl-dental-record.js'));
  await new Promise(r => w.addEventListener('smyl:dental-record-loaded', r, { once: true }));
  await new Promise(r => setTimeout(r, 20));
  const map = w.document.querySelector('.dr-record .dr-map');
  if (!map) throw new Error('el expediente simulado no montó el mapa');
  return { w, map, teeth: () => [...map.querySelectorAll('.dr-tooth')].map(b => b.dataset.tooth), help: () => map.parentElement.querySelector('.dr-help').textContent };
}

test('permanente: 32 piezas, ninguna temporal, y lo dice el texto de ayuda', { skip: skipDom }, async () => {
  const { map, teeth, help } = await loadRecord(doc({ events: [ev(1, '16')] }));
  assert.equal(teeth().length, 32);
  assert.ok(!teeth().some(t => PRIMARY.includes(t)));
  assert.equal(map.dataset.dentition, 'permanent');
  assert.match(help(), /^Dentición permanente · numeración FDI/);
  const b16 = map.querySelector('[data-tooth="16"]');
  assert.ok(b16.classList.contains('dr-structured'), 'el hallazgo se sigue marcando');
  assert.equal(b16.querySelector('.dr-finding-count')?.textContent, '1');
  assert.match(b16.getAttribute('aria-label'), /^Diente 16 · /);
});

test('temporal: solo las 20 piezas temporales, con hallazgo y etiqueta accesible', { skip: skipDom }, async () => {
  const { w, map, teeth, help } = await loadRecord(doc({ dentition: 'primary', events: [ev(2, '75')] }));
  assert.deepEqual(teeth().sort(), [...PRIMARY].sort());
  assert.equal(map.dataset.dentition, 'primary');
  assert.match(help(), /^Dentición temporal/);
  const b75 = map.querySelector('[data-tooth="75"]');
  assert.ok(b75.classList.contains('dr-structured'));
  assert.equal(b75.querySelector('.dr-finding-count')?.textContent, '1');
  assert.match(b75.getAttribute('aria-label'), /^Diente 75 temporal · .*Caries/);
  b75.click();
  assert.ok(w.document.querySelector('dialog, .dr-dialog'), 'tocar la pieza abre su ficha');
});

test('mixta: las 52 piezas', { skip: skipDom }, async () => {
  const { map, teeth, help } = await loadRecord(doc({ dentition: 'mixed' }));
  assert.equal(teeth().length, 52);
  assert.equal(map.dataset.dentition, 'mixed');
  assert.match(help(), /^Dentición mixta/);
  assert.equal(map.querySelectorAll('.dr-tooth-primary').length, 20);
});

test('una marca de radiografía en una temporal dibuja «mixta» aunque el modo elegido sea permanente', { skip: skipDom }, async () => {
  const { map, teeth } = await loadRecord(doc({ studies: [study(3, ['75'])] }));
  assert.equal(map.dataset.dentition, 'mixed');
  assert.ok(teeth().includes('75'), 'la 75 con evidencia no se oculta');
  assert.equal(teeth().length, 52);
});

test('contratos: un solo dibujo, versión y copias', () => {
  const rec = read('smyl-dental-record.js');
  assert.match(rec, /window\.SmylToothMap\?\.render\?\.\(ctx\.map,\{dentition:mode/, 'usa el mapa compartido');
  assert.doesNotMatch(rec, /M\.upper|M\.lower/, 'no queda el dibujo antiguo solo de permanentes');
  assert.match(rec, /function drawnDentition\(ctx,caseId\)/);
  assert.match(rec, /const dentition=drawnDentition\(ctx,caseId\);/, 'el resumen y el mapa usan la misma regla');
  const app = read('app.html'), sw = read('sw.js');
  assert.ok(app.includes('smyl-dental-record.js?v=44') && sw.includes('smyl-dental-record.js?v=44'));
  assert.match(sw, /const CACHE_VERSION = '[^']*-mapa-plegado-temporales-v1(?:-[a-z0-9]+)*';/);
  for (const f of ['smyl-dental-record.js', 'app.html', 'sw.js']) assert.equal(read('mobile/www/' + f), read(f), `mobile/www/${f}`);
});
