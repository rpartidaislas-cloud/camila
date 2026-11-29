import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../smyl-evidence-center.js', import.meta.url), 'utf8');

function quickScreen() {
  const start = source.indexOf('renderAdd()');
  const end = source.indexOf('async submitQuick(', start);
  assert.ok(start > -1 && end > start, 'debe existir la pantalla única de agregar evidencia');
  return source.slice(start, end);
}

test('la carga radiografica no pide una pieza antes de la valoracion profesional', () => {
  const screen = quickScreen();
  assert.match(screen, /if \(!isRadiograph\) \{[\s\S]*?regionField[\s\S]*?toothField/,
    'los campos de región y pieza sólo existen fuera de Rayos X');
  assert.match(screen, /required: !isRadiograph/,
    'la fecha no debe ser obligatoria para una radiografia historica');
  assert.match(screen, /isRadiograph \? '' : clinicToday\(this\.options\.getTimeZone\?\.\(\)\)/,
    'una radiografia no debe recibir silenciosamente la fecha de hoy');
  assert.match(screen, /Fecha del estudio · opcional/,
    'el formulario debe explicar que la fecha puede quedar desconocida');
});

test('el payload radiografico no conserva ubicacion anatomica del asistente de carga', () => {
  const start = source.indexOf('async submitQuick(');
  const submit = source.slice(start, start + 2600);
  assert.match(submit, /const preset = isRadiograph \? '' :/);
  assert.match(submit, /const tooth = isRadiograph \? '' :/);
  assert.match(submit, /const region = isRadiograph \? '' :/);
});
