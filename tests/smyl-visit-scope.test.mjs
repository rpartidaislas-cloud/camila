import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const V = createRequire(import.meta.url)('../smyl-visit-scope.js');
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

const history = new Map([
  ['radiograph:r1', [{ encounterId: 'old1', openedAt: '2026-11-10T10:00:00Z' }]],
  ['photo:f1', [{ encounterId: 'old1', openedAt: '2026-11-10T10:00:00Z' }, { encounterId: 'old2', openedAt: '2026-10-01T10:00:00Z' }]],
]);
const openLinks = new Set(['photo:f9']);

test('un estudio pertenece a la consulta abierta o a una anterior según sus vínculos', () => {
  const base = { openId: 'today', openLinks, history };
  assert.equal(V.belongs({ ...base, encounterId: '', keys: ['x'] }), true, 'sin consulta elegida todo cuenta');
  assert.equal(V.belongs({ ...base, encounterId: 'today', keys: ['photo:f9'] }), true);
  assert.equal(V.belongs({ ...base, encounterId: 'today', keys: ['photo:f1'] }), false);
  assert.equal(V.belongs({ ...base, encounterId: 'old1', keys: ['radiograph:r1'] }), true);
  assert.equal(V.belongs({ ...base, encounterId: 'old2', keys: ['radiograph:r1'] }), false);
  assert.equal(V.belongs({ ...base, encounterId: 'old2', keys: ['radiograph:r1', 'photo:f1'] }), true, 'basta una fuente');
  assert.equal(V.belongs({ openId: '', openLinks: new Set(), history: null, encounterId: 'old1', keys: ['photo:f1'] }), false);
});

test('las consultas se ofrecen con la abierta primero y luego las anteriores, la más reciente primero', () => {
  const list = V.options({ open: { id: 'today', openedAt: '2026-11-29T10:00:00Z' }, history, label: (d) => 'Consulta ' + d.slice(0, 10), countOf: (id) => ({ today: 1, old1: 2, old2: 1 })[id] });
  assert.deepEqual(list.map((o) => [o.id, o.open, o.count]), [['today', true, 1], ['old1', false, 2], ['old2', false, 1]]);
  assert.equal(list[1].label, 'Consulta 2026-11-10');
  assert.deepEqual(V.options({ open: null, history: new Map(), label: () => '', countOf: () => 0 }), []);
});

test('el encabezado dice qué visita se evalúa y que lo anterior es solo para consultar', () => {
  assert.equal(V.describe(null, null).title, 'Sin consulta abierta');
  assert.match(V.describe(null, null).detail, /todo el archivo del paciente/);
  const today = V.describe({ label: 'Consulta del 29 nov', linked: 2 }, null);
  assert.equal(today.mode, 'today');
  assert.match(today.detail, /2 estudios ligados a esta consulta/);
  assert.match(V.describe({ label: 'Consulta del 29 nov', linked: 0 }, null).detail, /Aún no hay estudios ligados/);
  const past = V.describe({ label: 'x', linked: 1 }, { label: 'Consulta del 10 nov', count: 1 });
  assert.equal(past.mode, 'past');
  assert.match(past.kicker, /SOLO PARA CONSULTAR/);
  assert.match(past.detail, /sigue midiendo con la consulta de hoy/);
});

test('el Diagnóstico, la integración y Consulta están conectados al módulo', () => {
  const ws = read('smyl-case-workspace.js'), integration = read('smyl-evidence-center-integration.js'), p360 = read('smyl-patient-360.js'), app = read('app.html'), sw = read('sw.js');
  assert.match(ws, /renderVisitScope\(ctx\);/);
  assert.match(ws, /stripItems\?\.\(ctx\.tenant,ctx\.patient,\{encounterId:ctx\.visitView\|\|''\}\)/);
  assert.match(ws, /V\.render\(host,\{scope:/);
  assert.match(integration, /encounterOptions\(tenantValue, patientValue\)/);
  assert.match(integration, /const onlyEncounter = options && options\.encounterId/);
  assert.match(p360, /data-evaluate-visit>Evaluar el caso<\/button>/);
  assert.match(p360, /SmylCaseWorkspace\.open\('evaluation'\)/);
  assert.match(app, /smyl-visit-scope\.js\?v=1[\s\S]{0,80}smyl-case-workspace\.js\?v=71/);
  assert.match(sw, /smyl-visit-scope\.js\?v=1/);
  assert.match(sw, /evaluacion-por-visita-v1/);
  // El avance del Diagnóstico no depende del selector: sigue usando encounterScope (la consulta abierta).
  assert.match(ws, /const encounterScope=window\.SmylEvidenceCenterIntegration\?\.encounterScope\?\.\(ctx\.tenant,ctx\.patient\)/);
});
