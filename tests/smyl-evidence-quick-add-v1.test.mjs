import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const center = read('smyl-evidence-center.js');
const centerCss = read('smyl-evidence-center.css');
const integration = read('smyl-evidence-center-integration.js');
const files360 = read('smyl-patient-360.js');

test('agregar evidencia es una sola pantalla: tipo, archivos, categoría, fecha y un guardar', () => {
  const start = center.indexOf('renderAdd()');
  const end = center.indexOf('async submitQuick(', start);
  const screen = center.slice(start, end);
  assert.ok(start > -1 && end > start);
  for (const marker of ['sec-seg-option', 'sec-quick-list', 'sec-quick-chip', "type: 'date'", 'sec-quick-save']) {
    assert.ok(screen.includes(marker), `falta ${marker}`);
  }
  assert.doesNotMatch(center, /this\.step/);
  assert.match(screen, /input\.multiple|multiple: !isRadiograph/);
});

test('el formulario no reutiliza la clase .sec-quick del botón de acceso rápido', () => {
  assert.match(center, /element\('form', 'sec-form sec-quickadd'\)/);
  assert.match(centerCss, /\.sec-quickadd\{/);
});

test('fotos y documentos se guardan directo y la radiografía se auto-guarda al preparar el estudio', () => {
  assert.match(files360, /saveFile:async function/);
  assert.match(integration, /SmylPatientFiles\?\.saveFile|SmylPatientFiles\.saveFile/);
  assert.match(integration, /intake\.autoSaved/);
  assert.match(integration, /assignMany\(/);
  assert.doesNotMatch(integration, /prefillPatientFile/);
});

test('la IA nunca corre sola al subir y el original no se modifica', () => {
  const submit = center.slice(center.indexOf('async submitQuick('), center.indexOf('async submitQuick(') + 5000);
  assert.doesNotMatch(submit, /analyz|analiz|runAi|SmylEvidenceAi/i);
  assert.doesNotMatch(submit, /status:\s*['"](?:confirmed|signed|reviewed)['"]/);
});

test('las categorías sugeridas se siembran sin forzarlas y se pueden ocultar', () => {
  assert.match(integration, /categorySeeded/);
  assert.match(integration, /onArchiveCategory/);
  assert.match(center, /sec-manage-hide/);
  assert.match(center, /'Ocultar'/);
});

test('web y móvil publican los mismos archivos con versiones nuevas', () => {
  for (const f of ['smyl-evidence-center.js', 'smyl-evidence-center.css', 'smyl-evidence-center-integration.js', 'smyl-patient-360.js', 'app.html', 'sw.js']) {
    assert.equal(read(f), read(`mobile/www/${f}`), `${f} debe ser idéntico en mobile/www`);
  }
  const app = read('app.html'), sw = read('sw.js');
  assert.match(app, /smyl-evidence-center\.js\?v=20/);
  assert.match(app, /smyl-evidence-center\.css\?v=14/);
  assert.match(sw, /smyl-evidence-center-integration\.js\?v=22/);
  assert.match(sw, /evidencia-agregar-una-pantalla-v1/);
});
