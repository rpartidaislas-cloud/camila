import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ACCIONES, sanearRespuesta, limpiarTexto, ESQUEMA } from '../supabase/functions/_shared/mila-intent-core.mjs';
const dock = readFileSync(new URL('../smyl-mila-core.js', import.meta.url), 'utf8');

test('solo pasan acciones de la lista cerrada', () => {
  assert.deepEqual(sanearRespuesta({ action: 'diagnosis', patient_query: 'Ana', reply: '' }), { action: 'diagnosis', patient_query: 'Ana', when: '', service_query: '', reply: '' });
  assert.equal(sanearRespuesta({ action: 'delete_patient', patient_query: 'Ana' }).action, 'none');
  assert.equal(sanearRespuesta({ action: 'none', patient_query: 'Ana', reply: '¿Qué abro?' }).patient_query, '');
  assert.equal(sanearRespuesta(null).action, 'none');
  assert.equal(sanearRespuesta('x').action, 'none');
});

test('cita por voz: la fecha solo pasa en formato exacto y solo para citas', () => {
  const r = sanearRespuesta({ action: 'appointment', patient_query: 'Ana', when: '2026-12-01T10:00', service_query: 'limpieza', reply: '' });
  assert.equal(r.when, '2026-12-01T10:00'); assert.equal(r.service_query, 'limpieza');
  assert.equal(sanearRespuesta({ action: 'appointment', when: 'mañana a las 10' }).when, '');
  assert.equal(sanearRespuesta({ action: 'appointment', when: '2026-13-45T99:99' }).when, '');
  assert.equal(sanearRespuesta({ action: 'billing', when: '2026-12-01T10:00', service_query: 'x' }).when, '');
});

test('limpia y recorta el texto', () => {
  assert.equal(limpiarTexto('  hola\n\n mundo\u0000 '), 'hola mundo');
  assert.equal(limpiarTexto('a'.repeat(500)).length, 300);
});

test('el esquema y el navegador conocen las mismas acciones', () => {
  assert.deepEqual(ESQUEMA.schema.properties.action.enum, [...ACCIONES, 'none']);
  for (const a of ACCIONES) assert.ok(dock.includes("id: '" + a + "'"), a);
});

test('la función no toca la base ni escribe', () => {
  const fn = readFileSync(new URL('../supabase/functions/mila-intent/index.ts', import.meta.url), 'utf8');
  assert.ok(!/\.from\(|\.rpc\(|createClient/.test(fn));
});
