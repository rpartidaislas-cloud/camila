import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const p360 = read('smyl-patient-360.js'), panel = read('smyl-encounter-panel.js'), css = read('smyl-patient-360.css'), enc = read('smyl-encounter-panel.css');

test('cada pestaña muestra solo sus paneles: Consulta = hoy; Historia = historia + notas; Resumen = resumen con citas e imágenes dentro', () => {
  const m = /PANELS=(\{[^}]*\}\s*)(?=,panels)/.exec(p360) || /PANELS=(\{overview[^;]*?\}),panels/.exec(p360);
  assert.ok(m, 'falta PANELS');
  const PANELS = new Function('return ' + m[1].replace(/\},panels.*/, '}'))();
  assert.deepEqual(PANELS.visits, ['notes']);
  assert.deepEqual(PANELS.history, ['history', 'notelist']);
  assert.deepEqual(PANELS.overview, ['overview']);
  assert.deepEqual(PANELS.treatment, ['simulations']);
});

test('los accesos a notas, citas y archivos caen en la pestaña correcta', () => {
  assert.match(p360, /if\(key==='notes'\)key='history';else if\(key==='appointments'\|\|key==='files'\)key='overview';/);
  assert.match(p360, /data-p360-panel="notelist"/);
  assert.match(p360, /s\.noteListHost=root\.querySelector\('\[data-p360-panel="notelist"\]'\)/);
  // Quien va a escribir una nota abre Consulta, no la lista histórica.
  assert.match(p360, /showSection\(s,'visits'\);openNote\(s,null\)/);
});

test('la lista de notas vive en su propio panel y sus botones siguen cableados en ambos lugares', () => {
  assert.match(p360, /s\.noteListHost\.innerHTML='<article class="p360-card"><div class="p360-section-head"><div><span>REGISTRO LONGITUDINAL<\/span><h2>Notas clínicas<\/h2>/);
  assert.match(p360, /Las notas firmadas quedan inmutables\. Las correcciones posteriores se agregan como adendas\./);
  for (const a of ['data-aftercare-note', 'data-edit-note', 'data-resume-procedure', 'data-sign-note', 'data-addendum']) assert.ok(p360.includes(`eachInNotes(s,'[${a}]'`), a);
  assert.match(p360, /function noteHosts\(s\)\{return \[s\.notesHost,s\.noteListHost\]/);
});

test('Consultas anteriores queda plegado al final de Consulta, sin encabezado «HISTORIAL»', () => {
  assert.match(p360, /<details class="p360-card p360-enc-history" data-p360-hideable hidden><summary><strong data-p360-history-title>Consultas anteriores<\/strong>/);
  assert.doesNotMatch(p360, /Historial de consultas/);
  assert.doesNotMatch(p360, /<summary><span>HISTORIAL<\/span>/);
  assert.match(panel, /ctx\.onCount\(shown\.length \+ legacy\.length, hiddenEmpty \+ closedNoRecord\.length \+ without\.length\)/);
});

test('hoy sin consulta abierta no pinta línea ni botón; abierta, una línea discreta con «Terminar consulta»', () => {
  assert.doesNotMatch(panel, /Sin consulta abierta|Abrir consulta de hoy/);
  assert.match(panel, /'Consulta abierta · ' \+ when\(current\.opened_at\)/);
  assert.match(panel, /'Terminar consulta'/);
  assert.match(panel, /if \(!host\.firstChild\) \{ hideHost\(host\); return; \}/);
  assert.match(panel, /cambio propuesto/);
});

test('la franja de alergias se oculta en Consulta mientras la tarjeta esté montada (la tarjeta ya muestra alergias, alertas y confirmar) y renderSafety no la vuelve a mostrar ahí', () => {
  // Solo se oculta en Consulta, para quien escribe, con la tarjeta montada (muestra alergias, alertas y el enlace para confirmar).
  assert.match(p360, /function applySafetyVisibility\(s\)\{[^]*?toggle\('p360-safety-dup',s\.tab==='visits'&&!!s\.canWrite&&!!card\)/);
  assert.match(p360, /querySelector\('\.nt-live'\)/);
  assert.match(p360, /onChange:function\(st\)\{s\.protocol=st;\},showName:false,onConfirmAllergies:function\(\)\{showSection\(s,'history'\);\}\}\);applySafetyVisibility\(s\);/);
  assert.match(p360, /host\.hidden=false;applySafetyVisibility\(s\);\}/);
  assert.match(css, /\.p360-safety\.p360-safety-dup\{display:none!important\}/);
});

test('sin deuda tipográfica nueva: ninguna regla de este cambio baja de 12 px', () => {
  for (const f of [css, enc]) assert.doesNotMatch(f.slice(f.indexOf('.p360-enc-history{padding')).slice(0, 700), /font-size:\s*(?:[0-9]|1[01])(?:\.\d+)?px/);
});
