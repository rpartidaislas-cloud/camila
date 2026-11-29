import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const workspace = read('smyl-case-workspace.js');
const center = read('smyl-evidence-center.js');
const integration = read('smyl-evidence-center-integration.js');
const patient360 = read('smyl-patient-360.js');
const dental = read('smyl-dental-record.js');

test('periodoncia: sin botón suelto en la evidencia; contexto sólo en su capa', () => {
  assert.doesNotMatch(workspace, /perioLink/);
  assert.match(workspace, /host\.hidden=filter!=='periodontal'\|\|!snapshot/);
  assert.match(workspace, /Sin control periodontal registrado/);
  assert.match(workspace, /exam\.clinician\|\|''/, 'el profesional sólo aparece si el historial lo trae');
  assert.match(dental, /periodontal=perioExam\?\{date:perioExam\.date,status:perioExam\.status/);
});

test('contadores con unidad explícita', () => {
  assert.match(workspace, /function layerUnit\(id,value\)/);
  assert.doesNotMatch(workspace, /' registros'\);/);
  assert.match(workspace, /' sugerencia por confirmar':' sugerencias por confirmar'/);
  assert.match(workspace, /' etapa por completar':' etapas por completar'/);
  assert.doesNotMatch(workspace, /de fotografías';/);
});

test('centro de evidencia: carga, error y sin resultados son estados distintos', () => {
  assert.match(center, /No pudimos cargar la evidencia/);
  assert.match(center, /Cargando evidencia clínica/);
  assert.match(center, /Ningún archivo coincide con los filtros/);
  assert.match(center, /setSourceState\(sourceState\)/);
  assert.match(integration, /state\.photoError = true/);
  assert.match(integration, /state\.center\.setItems\(items, sources\)/);
  assert.match(patient360, /error:s\.filesError===true\|\|\(s\.loadState==='error'&&s\.filesLoaded!==true\)/);
  assert.doesNotMatch(patient360, /return \{ready:true,total:s\.files/);
});

test('la fecha sugerida usa la zona horaria de la clínica, no UTC', () => {
  assert.doesNotMatch(center, /toISOString\(\)\.slice\(0, 10\)/);
  const start = center.indexOf('function clinicToday');
  const fn = new Function(center.slice(start, center.indexOf('\n  }\n', start) + 4) + 'return clinicToday;')();
  assert.match(fn('America/Mexico_City'), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(fn('Zona/Invalida').length, 10);
  assert.match(patient360, /select\('id,name,timezone,is_default'\)/);
});
