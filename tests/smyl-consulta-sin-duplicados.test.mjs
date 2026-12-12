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
  assert.match(p360, /ev\.openAdd\(undefined,\{tooth:/);
  assert.doesNotMatch(p360, /ev\.openAdd\('document'\)/);
});

test('Resumen: cada cita sale una sola vez y conserva «Material utilizado»; cada archivo, una sola vez con subir/abrir/archivar', () => {
  assert.doesNotMatch(p360, /function renderAppointments|function renderFiles/);
  assert.doesNotMatch(p360, /data-p360-panel="appointments"|data-p360-panel="files"/);
  assert.match(p360, /PANELS=\{overview:\['overview'\],/);
  assert.match(p360, /function visitRow\(s,a,past\)\{var canConsume=s\.canInventoryManage&&\['in_progress','completed'\]\.indexOf\(a\.status\)>=0;/);
  assert.match(p360, /data-materials="'\+esc\(a\.id\)\+'">Material utilizado<\/button>/);
  assert.match(p360, /data-open-agenda>Abrir agenda<\/button>/);
  assert.match(p360, /data-p360-studies/);
  assert.match(p360, /data-open-file="'\+esc\(f\.id\)/);
  assert.match(p360, /data-archive-file="'\+esc\(f\.id\)/);
  assert.match(p360, /Abrir imágenes y estudios<\/button>/);
  assert.match(p360, /serviceId:appointment\.service_id\|\|''/);
});

test('la tarjeta recibe showName:false y el mismo salto a Historia clínica que la franja; «Evaluar el caso»; historial oculto si no hay consultas', () => {
  assert.match(p360, /showName:false,onConfirmAllergies:function\(\)\{showSection\(s,'history'\);\}/);
  assert.match(p360, /data-evaluate-visit>Evaluar el caso<\/button>/);
  assert.match(p360, /onCount:function\(c,extra\)\{[^]*?d\.hidden=!c&&!extra/);
  assert.match(p360, /'Consultas anteriores \('\+c\+'\)'/);
});

test('el borrador de la tarjeta se firma en la tarjeta: Por terminar y la lista de notas no ofrecen Editar/Firmar para esa nota', () => {
  assert.match(p360, /function isCardDraft\(s,row\)\{return !!\(s\.protocol&&s\.protocol\.note&&s\.protocol\.note\.id&&s\.protocol\.note\.id===row\.id&&!s\.protocol\.note\.signed&&!\(s\.protocol\.materials&&s\.protocol\.materials\.noteSaved\)&&row\.status==='draft'\);\}/);
  assert.match(p360, /Se firma en la consulta de hoy/);
  assert.match(p360, /querySelector\('\.pc-save'\)/);
  assert.match(p360, /isCardDraft\(s,row\)&&s\.canWrite\?cardSignHint\(\)/);
  assert.match(p360, /data-sign-note/, 'otros borradores siguen firmándose desde la lista');
});

test('firmar desde la lista un borrador hecho en la tarjeta avisa (antes y después) que la cuenta y el material no se registran solos, sin ordenar registrarlos dos veces', () => {
  assert.match(p360, /function consultaDraft\(row\)\{return !!\(row&&row\.status==='draft'&&row\.note_type==='procedure'&&row\.document&&\/\(\^\|\\n\)\(Servicios\|Materiales\): \/\.test/);
  assert.match(p360, /CONSULTA_DRAFT_TEXT='Firmar desde aquí no registra la cuenta ni el material de la consulta: revisa en Cobros e Inventario si ya quedaron registrados y, si no, regístralos ahí\.'/);
  assert.match(p360, /window\.confirm\('Al firmar, esta nota quedará inmutable[^']*'\+\(fromCard\?'\\n\\n'\+CONSULTA_DRAFT_TEXT:''\)\)/);
  assert.match(p360, /\+\(fromCard\?' '\+CONSULTA_DRAFT_TEXT:''\),fromCard\?'warning':'success'\)/);
  assert.match(css, /\.p360-notice\[data-tone="warning"\]\{/);
});
