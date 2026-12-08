import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const P = require('../smyl-encounter-panel.js');
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const ov = (o = {}) => Object.assign({ clinical: { notes: [], performances: [] }, finance: { restricted: false } }, o);
const byKey = (items) => Object.fromEntries(items.map((i) => [i.key, i]));

test('lista corta: nota, procedimiento, cobro y siguiente cita', () => {
  const all = byKey(P.wrapUpItems(ov({ clinical: { notes: [{ status: 'signed' }], performances: [{ kind: 'performed' }] } }), { account: { due: 0 }, nextAppointment: 'mar 9 dic', hasNext: true }));
  assert.deepEqual(Object.keys(all), ['note', 'procedure', 'charge', 'next']);
  for (const k of ['note', 'procedure', 'charge', 'next']) assert.equal(all[k].state, 'done', k);
  assert.equal(all.note.title, 'Nota firmada');
  assert.equal(all.next.title, 'Próxima cita: mar 9 dic');
});

test('lo que falta se marca con su acción, sin bloquear', () => {
  const none = byKey(P.wrapUpItems(ov(), { account: { due: 850 }, nextAppointment: null, hasNext: false }));
  assert.equal(none.note.state, 'todo'); assert.equal(none.note.action, 'note');
  assert.equal(none.procedure.state, 'todo'); assert.equal(none.procedure.action, 'procedure');
  assert.match(none.procedure.detail, /no hace falta/);
  assert.equal(none.charge.state, 'todo'); assert.equal(none.charge.action, 'charge'); assert.match(none.charge.title, /^Cobrar \$850/);
  assert.equal(none.next.state, 'todo'); assert.equal(none.next.action, 'schedule');
  const drafts = byKey(P.wrapUpItems(ov({ clinical: { notes: [{ status: 'draft' }, { status: 'signed' }], performances: [] } }), {}));
  assert.equal(drafts.note.title, '1 nota sin firmar'); assert.equal(drafts.note.action, 'drafts');
  assert.match(drafts.note.detail, /borrador/);
});

test('cobro sin permiso dice «Sin acceso», nunca $0; sin datos del saldo no inventa', () => {
  const locked = byKey(P.wrapUpItems(ov({ finance: { restricted: true } }), { account: { due: 500 } }));
  assert.equal(locked.charge.state, 'locked'); assert.equal(locked.charge.detail, 'Sin acceso'); assert.equal(locked.charge.action, undefined);
  const unknown = byKey(P.wrapUpItems(ov(), { account: null }));
  assert.equal(unknown.charge.state, 'info'); assert.doesNotMatch(JSON.stringify(unknown), /\$0/);
  assert.equal(byKey(P.wrapUpItems(ov(), {})).next, undefined, 'sin dato de citas no se afirma nada');
  assert.equal(P.wrapUpItems(null, {})[0].state, 'info', 'si no se pudo leer, se puede terminar igual');
});

test('se publica con textContent y versión nueva en web, móvil y PWA', () => {
  const js = read('smyl-encounter-panel.js');
  assert.doesNotMatch(js, /innerHTML/);
  assert.match(js, /el\('button', 'p360-enc-linkbtn', 'Terminar consulta'\)/);
  for (const f of ['smyl-encounter-panel.js', 'smyl-encounter-panel.css', 'smyl-patient-360.js']) assert.equal(read(f), read('mobile/www/' + f), f);
});

const chromium = (() => { try { return require('playwright').chromium; } catch { return null; } })();

test('la ventana muestra la lista, las acciones llevan a su lugar y «Terminar consulta» cierra en el servidor', { skip: !chromium && 'Playwright no está instalado' }, async () => {
  const browser = await chromium.launch(); const page = await browser.newPage(); page.setDefaultTimeout(5000);
  try {
    await page.setContent('<div id="host"></div>');
    await page.addScriptTag({ content: read('smyl-encounter-panel.js') });
    const out = await page.evaluate(async () => {
      const calls = [], clicked = [];
      const query = { select() { return query; }, eq() { return query; }, order() { return query; }, limit: async () => ({ data: [], error: null }) };
      let closed = false;
      const sb = { from: () => query, rpc: async (name, args) => {
        calls.push(name);
        if (name === 'smyl_patient_encounters') return { data: { encounters: closed ? [] : [{ id: 'e1', status: 'open', opened_at: new Date().toISOString(), notes: 1 }], legacy: [] }, error: null };
        if (name === 'smyl_encounter_overview') return { data: { clinical: { notes: [{ status: 'draft' }], performances: [] }, finance: { restricted: true } }, error: null };
        if (name === 'smyl_close_encounter') { closed = true; return { data: null, error: null }; }
        return { data: null, error: null };
      } };
      const host = document.getElementById('host');
      await window.SmylEncounterPanel.mount(host, { mode: 'today', tenant: 't', patient: 'p', canWrite: true, sb,
        onOpenDrafts: () => clicked.push('drafts'), onNewProcedure: () => clicked.push('procedure'), onSchedule: () => clicked.push('schedule'),
        account: () => ({ due: 300 }), nextAppointment: () => null });
      const wait = async (fn) => { for (let i = 0; i < 100; i++) { if (fn()) return; await new Promise((r) => setTimeout(r, 20)); } };
      host.querySelector('[data-enc-wrap-up]').click();
      await wait(() => document.querySelector('.p360-wrap-item'));
      const dlg = document.querySelector('dialog.p360-wrap');
      const items = [...dlg.querySelectorAll('.p360-wrap-item')].map((li) => ({ key: li.dataset.key, state: li.dataset.state, text: li.textContent, button: li.querySelector('button')?.textContent || '' }));
      const modal = dlg.open;
      dlg.querySelector('[data-key="procedure"] button').click();
      const afterAction = { clicked: clicked.slice(), gone: !document.querySelector('dialog.p360-wrap') };
      host.querySelector('[data-enc-wrap-up]').click();
      await wait(() => document.querySelector('.p360-wrap-item'));
      [...document.querySelectorAll('dialog.p360-wrap .p360-wrap-foot button')].find((b) => b.textContent === 'Terminar consulta').click();
      await wait(() => !document.querySelector('dialog.p360-wrap') && host.hidden === true && !/Terminar consulta/.test(host.textContent));
      return { items, modal, afterAction, calls, line: host.textContent, hidden: host.hidden };
    });
    assert.equal(out.modal, true);
    const by = Object.fromEntries(out.items.map((i) => [i.key, i]));
    assert.equal(by.note.state, 'todo'); assert.equal(by.note.button, 'Ir a la nota');
    assert.equal(by.procedure.button, 'Registrar procedimiento');
    assert.equal(by.charge.state, 'locked'); assert.match(by.charge.text, /Sin acceso/); assert.equal(by.charge.button, '', 'sin permiso no hay botón de cobro');
    assert.equal(by.next.button, 'Agendar');
    assert.deepEqual(out.afterAction, { clicked: ['procedure'], gone: true });
    assert.ok(out.calls.includes('smyl_close_encounter'));
    assert.equal(out.hidden, true, 'sin consulta abierta no queda ninguna línea ni botón «Abrir consulta de hoy»');
    assert.doesNotMatch(out.line, /Sin consulta abierta|Abrir consulta de hoy/);
  } finally { await browser.close(); }
});
