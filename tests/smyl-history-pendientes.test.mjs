import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const R = require('../smyl-history-read.js');
const U = 'Aún no se ha confirmado con el paciente';
const pend = (label) => ({ label, text: U, state: 'pending', badge: 'Por confirmar' });
const model = (canWrite) => ({
  updated: '1 dic', revision: 2, canWrite, coverage: { done: 1, total: 6, pending: ['Condiciones', 'Medicamentos', 'Hábitos'] },
  sections: [
    { key: 'safety', step: 0, title: 'Seguridad clínica', copy: 'c', state: 'alert', rows: [
      { label: 'Alergias', lines: ['Penicilina', 'Látex'], state: 'alert', badge: '2 registros' }, { label: 'Alertas médicas', text: 'Ninguna confirmada', state: 'ok', badge: '' }] },
    { key: 'medical', step: 1, title: 'Salud médica', copy: 'c', state: 'pending', rows: [pend('Condiciones médicas'), pend('Medicamentos actuales'), { label: 'Cirugías', text: 'No, confirmado', state: 'ok', badge: 'Ninguno confirmado' }] },
    { key: 'habits', step: 3, title: 'Hábitos', copy: 'c', state: 'pending', rows: [pend('Hábitos relevantes')] },
  ],
});

test('varias filas sin confirmar se agrupan en una con botón que abre el editor de la sección', () => {
  const html = R.render(model(true));
  assert.equal((html.match(/Aún no se ha confirmado/g) || []).length, 1, 'solo la fila suelta de Hábitos conserva el texto');
  assert.match(html, /Por confirmar con el paciente/);
  assert.match(html, /Condiciones médicas, Medicamentos actuales/);
  assert.match(html, /<button type="button" class="p360-hc-edit p360-hc-confirm" data-hc-edit="medical" data-hc-step="1">Confirmar con el paciente<\/button>/);
  assert.match(html, /No, confirmado/, 'las filas ya confirmadas no se tocan');
});

test('sin permiso de escritura no hay botón de confirmar', () => {
  assert.doesNotMatch(R.render(model(false)), /p360-hc-confirm/);
});

test('la franja de resumen muestra alergias, alertas y pendientes con salto al primero', () => {
  const html = R.render(model(true));
  assert.match(html, /<aside class="p360-hc-summary"/);
  assert.match(html, /<span>Alergias<\/span><b>2<\/b>/);
  assert.match(html, /<span>Alertas médicas<\/span><b>Ninguna<\/b>/);
  assert.match(html, /3 por confirmar/);
  assert.match(html, /data-hc-jump="medical"/);
  const done = model(true); done.coverage = { done: 6, total: 6, pending: [] }; done.sections[1].state = 'ok'; done.sections[2].state = 'ok';
  assert.match(R.render(done), /Todo confirmado/);
  assert.doesNotMatch(R.render(done), /data-hc-jump/);
});

test('un texto del paciente se escapa en la franja y en las filas agrupadas', () => {
  const m = model(true); m.sections[1].rows[0].label = '<img src=x onerror=alert(1)>';
  assert.doesNotMatch(R.render(m), /<img src=x/);
});

test('arriba quedan «Entrevista con MILA» y «Editar historia»; el resto va en el menú «Más»', () => {
  const html = R.render(model(true));
  const head = html.slice(html.indexOf('<div class="p360-hc-actions">'), html.indexOf('</header>'));
  const menu = head.slice(head.indexOf('<details'));
  assert.ok(head.indexOf('data-history-edit') < head.indexOf('<details'), 'Editar historia queda a la vista');
  assert.ok(head.indexOf('data-hc-mila ') < head.indexOf('<details') || head.indexOf('data-hc-mila hidden') < head.indexOf('<details'));
  for (const hook of ['data-hc-versions', 'data-hc-add="allergy"', 'data-hc-add="medication"', 'data-hc-mila-previsit']) assert.ok(menu.includes(hook), hook + ' está en «Más»');
  const sinPermiso = R.render(model(false));
  assert.match(sinPermiso, /data-hc-versions/, 'el historial se ve aunque no pueda escribir');
  assert.doesNotMatch(sinPermiso, /data-hc-add|data-history-edit/);
});

test('la fila agrupada declara cuántos pendientes cubre', () => {
  assert.match(R.render(model(true)), /data-count="2"/);
});
