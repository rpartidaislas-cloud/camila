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

import { readFileSync } from 'node:fs';
const panelSrc = readFileSync(new URL('../smyl-encounter-panel.js', import.meta.url), 'utf8');
const chromium = (() => { try { return createRequire(import.meta.url)('playwright').chromium; } catch { return null; } })();

test('el panel «Por confirmar»: oculto sin propuestas, aparece con ellas, el formulario solo al proponer', { skip: !chromium && 'Playwright no está instalado' }, async () => {
  const browser = await chromium.launch(); const page = await browser.newPage(); page.setDefaultTimeout(5000);
  try {
    await page.setContent('<section id="band" data-p360-proposals data-p360-hideable hidden></section>');
    await page.addScriptTag({ content: panelSrc });
    const out = await page.evaluate(async () => {
      let rows = [];
      const query = { select() { return query; }, eq() { return query; }, order() { return query; }, limit: async () => ({ data: rows, error: null }) };
      const sb = { rpc: async (name) => ({ data: name === 'smyl_patient_encounters' ? { encounters: [], legacy: [] } : { history_proposal_review: 'double_review', can_manage: true }, error: null }), from: () => query };
      const band = document.getElementById('band'), counts = [];
      const ctx = { mode: 'proposals', tenant: 't', patient: 'p', canWrite: true, canApprove: true, actor: 'u1', sb, onProposals: (n) => counts.push(n) };
      await window.SmylEncounterPanel.mount(band, ctx);
      const empty = { hidden: band.hidden, counts: counts.slice() };
      await window.SmylEncounterPanel.startProposing('t', 'p');
      const proposing = { hidden: band.hidden, hasForm: !!band.querySelector('.p360-enc-link'), title: band.querySelector('h3').textContent };
      rows = [{ id: 'a', field: 'allergy_records', op: 'add_record', payload: { substance: 'Penicilina' }, origin: 'dictation', proposed_by: 'u2', proposed_at: '2026-12-01' }];
      band.__x = 1; band._proposing = false;
      await window.SmylEncounterPanel.repaint('t', 'p');
      return { empty, proposing, withRows: { hidden: band.hidden, title: band.querySelector('h3').textContent, text: band.textContent, hasForm: !!band.querySelector('.p360-enc-link'), why: !!band.querySelector('details.p360-enc-why'), counts } };
    });
    assert.equal(out.empty.hidden, true, 'sin propuestas la sección no se ve');
    assert.deepEqual(out.empty.counts, [0]);
    assert.equal(out.proposing.hidden, false); assert.equal(out.proposing.hasForm, true); assert.equal(out.proposing.title, 'Proponer un cambio');
    assert.equal(out.withRows.hidden, false); assert.equal(out.withRows.title, '1 cambio por confirmar');
    assert.match(out.withRows.text, /Alergia: Penicilina — origen declarado: dictado/);
    assert.equal(out.withRows.hasForm, false, 'el formulario no está fijo');
    assert.equal(out.withRows.why, true, 'la explicación larga queda plegada');
    assert.doesNotMatch(out.withRows.text.split('¿Qué es esto?')[0], /Regla de la clínica/, 'la regla va dentro de «¿Qué es esto?»');
    assert.equal(out.withRows.counts.at(-1), 1);
  } finally { await browser.close(); }
});
