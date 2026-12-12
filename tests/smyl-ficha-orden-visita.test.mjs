import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const js = read('smyl-patient-360.js');

// Saca una función del archivo por su nombre (cuerpo de una sola línea, como en el resto del módulo).
function extract(name) {
  const m = new RegExp(`  function ${name}\\(s\\)\\{.*\\}\\n`).exec(js);
  assert.ok(m, `falta function ${name}`);
  return m[0];
}
const arrivedToday = new Function(`${extract('clinicTimezone')}${extract('arrivedToday')}return arrivedToday;`)();

test('pestañas en el orden de la visita: Resumen, Consulta, Historia clínica, Tratamiento', () => {
  const tabs = [...js.matchAll(/data-p360-tab="([a-z]+)"[^>]*>([^<]+)</g)].map((m) => m[1]);
  assert.deepEqual(tabs, ['overview', 'visits', 'history', 'treatment']);
});

test('cada pestaña muestra su pregunta con textContent', () => {
  assert.match(js, /<div class="p360-tab-head" data-p360-clinical><p class="p360-tab-question" data-p360-tab-question><\/p>/);
  for (const q of ['Antes de atender', '¿Qué tiene el paciente?', '¿Qué le vamos a hacer?']) assert.ok(js.includes(q), q);
  assert.doesNotMatch(js, /¿Qué hago hoy con el paciente\?/, 'Consulta ya no lleva pregunta');
  assert.match(js, /question\.textContent=TAB_QUESTIONS\[key\]\|\|'';if\(question\)question\.hidden=!question\.textContent;/);
});

test('la ficha abre en Consulta solo si el paciente ya llegó hoy', () => {
  const tz = 'America/Mexico_City';
  const s = (appointments) => ({ branches: [{ timezone: tz, is_default: true }], appointments });
  const now = new Date().toISOString();
  const yesterday = new Date(Date.now() - 36 * 3600000).toISOString();
  assert.equal(arrivedToday(s([{ status: 'arrived', starts_at: now }])), true);
  assert.equal(arrivedToday(s([{ status: 'in_progress', starts_at: now }])), true);
  assert.equal(arrivedToday(s([{ status: 'confirmed', starts_at: now }])), false, 'confirmada pero sin llegar: Resumen');
  assert.equal(arrivedToday(s([{ status: 'arrived', starts_at: yesterday }])), false, 'llegó otro día: Resumen');
  assert.equal(arrivedToday(s([])), false);
  assert.equal(arrivedToday({ appointments: null }), false);
});

test('no pisa la pestaña que otro acceso ya abrió mientras cargaba', () => {
  // Se reaplica la pestaña actual (la carga quita `hidden` a todos los paneles); solo desde «Resumen» se decide entre Resumen y Consulta.
  assert.match(js, /showSection\(s,s\.tab==='overview'\?\(arrivedToday\(s\)\?'visits':'overview'\):s\.tab\);/);
});

test('«Abrir odontograma» de Historia lleva al odontograma visible (Tratamiento → Diagnóstico → hallazgos), no a un bloque oculto', () => {
  assert.match(js, /if\(button\.dataset\.recordLink==='p360-dental'\)\{openExploration\(s,'findings'\);return;\}/);
});
