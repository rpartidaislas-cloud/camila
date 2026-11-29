import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const I = require('../smyl-diagnosis-impression.js');
const E = require('../smyl-encounters.js');
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

const label = (e) => `Pieza ${e.tooth} · Oclusal · ${e.condition}`;

test('el borrador de la consulta ordena por pieza y marca seguimiento, resuelto y correcciones', () => {
  const text = I.draftVisit([
    { id: 'e3', tooth: '36', condition: 'Caries', state: 'active', replaces: null },
    { id: 'e2', tooth: '16', condition: 'Restauración', state: 'resolved', replaces: { condition: 'Caries', state: 'active' } },
    { id: 'e4', tooth: '26', condition: 'Fractura', state: 'following', replaces: null },
  ], { label, since: '29 nov' });
  assert.match(text, /^Hallazgos registrados desde el 29 nov \(día en que se abrió esta consulta\):/);
  const lines = text.split('\n').slice(1);
  assert.deepEqual(lines, [
    '• Pieza 16 · Oclusal · Restauración (resuelto; corrige: Caries).',
    '• Pieza 26 · Oclusal · Fractura (en seguimiento).',
    '• Pieza 36 · Oclusal · Caries.',
  ]);
});

test('sin hallazgos no hay borrador y el texto nunca rebasa el límite', () => {
  assert.equal(I.draftVisit([], { label }), '');
  assert.equal(I.draftVisit(null, { label }), '');
  const many = Array.from({ length: 900 }, (_, i) => ({ id: 'x' + i, tooth: '11', condition: 'Caries de la pieza número ' + i, state: 'active' }));
  assert.ok(I.draftVisit(many, { label }).length <= I.MAX);
});

test('el borrador de la consulta se agrega al final una sola vez y no reemplaza lo escrito', () => {
  const drafted = I.draftVisit([{ id: 'e1', tooth: '16', condition: 'Caries', state: 'active' }], { label, since: '29 nov' });
  const once = I.merge('Mi valoración.', drafted);
  assert.ok(once.startsWith('Mi valoración.'));
  assert.equal(I.merge(once, drafted), once);
});

test('findingsSince llama a la función de solo lectura y normaliza la respuesta', async () => {
  const calls = [];
  const sb = { rpc: async (name, args) => { calls.push([name, args]); return { data: { baseline_revision: 1, end_revision: 3, events: [{ id: 'e1' }] }, error: null }; } };
  const result = await E.findingsSince('p1', '2026-11-29T06:00:00.000Z', null, sb);
  assert.deepEqual(calls, [['smyl_dental_findings_between', { p_patient_id: 'p1', p_from: '2026-11-29T06:00:00.000Z', p_to: null }]]);
  assert.deepEqual(result, { baselineRevision: 1, endRevision: 3, events: [{ id: 'e1' }] });
  const empty = await E.findingsSince('p1', 'x', null, { rpc: async () => ({ data: { baseline_revision: null, end_revision: null, events: [] }, error: null }) });
  assert.deepEqual(empty, { baselineRevision: null, endRevision: null, events: [] });
});

test('findingsSince avisa si la función no existe o falta un dato', async () => {
  await assert.rejects(() => E.findingsSince('p1', 'x', null, { rpc: async () => ({ data: null, error: { message: 'Could not find the function smyl_dental_findings_between' } }) }), /smyl_dental_findings_between/);
  await assert.rejects(() => E.findingsSince('', 'x', null, { rpc: async () => ({}) }), /no disponibles/);
  await assert.rejects(() => E.findingsSince('p1', '', null, { rpc: async () => ({}) }), /no disponibles/);
});

test('el Diagnóstico ofrece el botón solo con consulta abierta y usa el inicio del día de apertura', () => {
  const ws = read('smyl-case-workspace.js'), app = read('app.html'), sw = read('sw.js'), migration = read('supabase/migrations/20261212100000_smyl_dental_findings_window.sql');
  assert.match(ws, /Preparar con lo de esta consulta/);
  assert.match(ws, /ctx\.impressionVisit\.hidden=!imp\.editable\|\|!ctx\.impressionVisitOpenedAt\|\|typeof window\.SmylEncounters\?\.findingsSince!=='function'/);
  assert.match(ws, /new Date\(opened\.getFullYear\(\),opened\.getMonth\(\),opened\.getDate\(\)\)\.toISOString\(\)/);
  assert.match(ws, /findingsSince\(ctx\.patient,dayStart,null\)/);
  assert.match(ws, /window\.confirm\('Ya escribiste una impresión\. ¿Agregar al final lo registrado en esta consulta\?/);
  assert.match(app, /smyl-encounters\.js\?v=4/);
  assert.match(app, /smyl-diagnosis-impression\.js\?v=2/);
  assert.match(sw, /hallazgos-de-la-consulta-v1/);
  // La migración solo lee.
  assert.match(migration, /language plpgsql stable security definer/);
  assert.doesNotMatch(migration, /\b(insert into|update public|delete from)\b(?! public\.smyl_dental_versions select)/i);
  assert.match(migration, /smyl_has_permission\(v_tenant, 'clinical\.read'\)/);
});
