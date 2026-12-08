import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const p360 = readFileSync(new URL('../smyl-patient-360.js', import.meta.url), 'utf8');
const workspace = readFileSync(new URL('../smyl-case-workspace.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../smyl-patient-360.css', import.meta.url), 'utf8');

test('un borrador ya mostrado en «Por terminar» no se repite en «Notas clínicas»', () => {
  assert.match(p360, /shownAbove=s\.canWrite\?drafts\.slice\(0,3\):\[\]/);
  assert.match(p360, /ordered=drafts\.slice\(shownAbove\.length\)\.concat\(/);
  assert.match(p360, /Tus borradores recientes están en Consulta, en «Por terminar»\. Aún no hay notas firmadas\./);
  // Sin permiso de escritura no hay tarjeta de hoy: ahí los borradores sí se listan.
  assert.match(p360, /s\.canWrite\?drafts\.slice\(0,3\):\[\]/);
});

test('alergias sin confirmar llevan a la Historia clínica, que es donde se confirman (desde la franja de seguridad)', () => {
  assert.match(p360, /go\.textContent='Confirmar en Historia clínica';go\.onclick=function\(\)\{showSection\(s,'history'\);\}/);
  assert.match(css, /\.p360-safety-action\{/);
  assert.doesNotMatch(p360, /p360-today-allergy/, 'Consulta ya no repite la línea de alergias: la franja está arriba en las 4 pestañas');
});

test('cada texto dice dónde va la conclusión del caso y dónde la nota de la visita', () => {
  assert.match(p360, /La conclusión del caso \(impresión diagnóstica\) se escribe en Tratamiento → Diagnóstico\./);
  assert.match(workspace, /Es la conclusión de este caso, no la nota de la visita: la nota de cada consulta se escribe y se firma en Consulta\./);
});

test('agregar evidencia desde Consulta abre la misma pantalla de evidencia, sin fijar el tipo', () => {
  assert.match(p360, /data-upload>Agregar evidencia<\/button>/);
  assert.match(p360, /ev\.openAdd\(\)===true/);
  assert.doesNotMatch(p360, /ev\.openAdd\('document'\)/);
});
