import test from 'node:test';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const E = require('../smyl-encounters.js');
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const memory = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

test('la clave de la atención se conserva por paciente y cita, y se olvida al cerrar', () => {
  const s = memory();
  const a = E.keyFor('p1', 'a1', s);
  assert.ok(a.length >= 8 && a.length <= 80, 'cumple el largo que exige el servidor');
  assert.equal(E.keyFor('p1', 'a1', s), a, 'recargar no abre otra atención');
  assert.notEqual(E.keyFor('p1', null, s), a, 'sin cita es otra clave');
  assert.notEqual(E.keyFor('p2', 'a1', s), a);
  E.forgetKey('p1', 'a1', s);
  assert.notEqual(E.keyFor('p1', 'a1', s), a);
});

test('la atención nunca rompe la pantalla: sin RPC, con error o sin permiso devuelve null', async () => {
  assert.equal(await E.open({ patientId: 'p1' }, null), null);
  assert.equal(await E.open({}, { rpc: async () => ({ data: { id: 'x' } }) }), null, 'sin paciente no llama');
  assert.equal(await E.open({ patientId: 'p1' }, { rpc: async () => ({ error: { message: 'function does not exist' } }) }), null);
  assert.equal(await E.open({ patientId: 'p1' }, { rpc: async () => { throw new Error('red'); } }), null);
  const calls = [];
  const sb = { rpc: async (name, args) => { calls.push([name, args]); return { data: { id: 'enc1', patient_id: 'p1', appointment_id: 'a1' } }; } };
  const enc = await E.open({ patientId: 'p1', appointmentId: 'a1', source: 'consulta' }, sb);
  assert.equal(enc.id, 'enc1');
  assert.equal(calls[0][0], 'smyl_open_encounter');
  assert.deepEqual(Object.keys(calls[0][1]).sort(), ['p_appointment_id', 'p_branch_id', 'p_idempotency_key', 'p_patient_id', 'p_source']);
  assert.equal(await E.link('n1', null, sb), null);
  await E.link('n1', 'enc1', sb);
  assert.equal(calls[1][0], 'smyl_link_note_to_encounter');
  await E.close(enc, sb);
  assert.equal(calls[2][0], 'smyl_close_encounter');
});

test('la atención se abre al empezar la visita, se cierra al terminarla y se publica en web, móvil y PWA', () => {
  const js = read('smyl-consultorio.js');
  // Fase B: abrir la visita en Consultorio (admisión) ya NO crea ni cierra consultas; la consulta nace con el primer registro clínico en el servidor.
  assert.doesNotMatch(js, /openEncounter\(|SmylEncounters\.open\(|SmylEncounters\.close\(/);
  assert.match(js, /function endVisit\(\) \{ forget\(\);/);
  assert.match(read('smyl-procedure-safety.js'), /window\.SmylEncounters\.link\(noteId, o\.encounterId\)/);
  for (const file of ['app.html', 'sw.js']) {
    assert.match(read(file), /smyl-encounters\.js\?v=4/);
    assertAssetVersionAtLeast(read(file), 'smyl-consultorio.js', 20);
  }
  assert.ok(read('app.html').indexOf('smyl-encounters.js') < read('app.html').indexOf('smyl-consultorio.js'));
  assert.match(read('sw.js'), /-atencion-v1(?:-|')/);
  for (const file of ['smyl-encounters.js', 'smyl-consultorio.js', 'smyl-procedure-safety.js', 'app.html', 'sw.js']) {
    assert.equal(read(`mobile/www/${file}`), read(file), `mobile/www/${file} difiere`);
  }
});
