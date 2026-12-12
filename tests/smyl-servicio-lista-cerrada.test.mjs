// «Antes» de Consulta: la lista del catálogo de servicios no se abre sola. Sin servicio hay un botón «Elegir servicio»;
// con el servicio de la cita se ve solo esa ficha y la lista completa aparece al tocar «+ Otro servicio».
// Pantalla en jsdom con un Supabase de mentira (sin datos reales). SMYL_MUTATE=lista_abierta_sin_servicio regresa el comportamiento anterior.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// jsdom se busca en el proyecto o en SMYL_JSDOM_DIR (carpeta con node_modules/jsdom); sin él se omite.
const require = createRequire(import.meta.url);
let JSDOM = null;
try { ({ JSDOM } = require(require.resolve('jsdom', { paths: [...(process.env.SMYL_JSDOM_DIR ? [resolve(process.env.SMYL_JSDOM_DIR)] : []), resolve('.')] }))); } catch {}
const pantalla = { skip: JSDOM ? false : 'Define SMYL_JSDOM_DIR (carpeta con node_modules/jsdom) para ejecutar la pantalla.' };

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const wait = (ms = 30) => new Promise((ok) => setTimeout(ok, ms));

let checklist = read('smyl-protocol-checklist.js');
if (process.env.SMYL_MUTATE === 'lista_abierta_sin_servicio') {
  const from = 'open = svcForce,';
  assert.ok(checklist.includes(from), 'mutación no aplicable');
  checklist = checklist.replace(from, 'open = !items.length || svcForce,');
}

const SERVICES = [
  { id: 's-limp', name: 'Limpieza dental', category: 'preventive', active: true, en_consulta: true },
  { id: 's-resina', name: 'Resina clase II', category: 'restorative', active: true, en_consulta: true },
  { id: 's-endo', name: 'Endodoncia', category: 'restorative', active: true, en_consulta: true }
];

function montar(t, { appointment }) {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://example.test/', runScripts: 'outside-only' });
  const w = dom.window;
  t.after(() => w.close());
  const table = (name) => {
    const rows = name === 'smyl_services' ? SERVICES : [];
    const q = { select: () => q, eq: () => q, order: () => q, limit: () => q, then: (ok, ko) => Promise.resolve({ data: rows, error: null }).then(ok, ko) };
    return q;
  };
  w.sb = { from: table, rpc: async () => ({ data: null, error: null }) };
  for (const f of ['smyl-service-catalog-model.js', 'smyl-procedure-safety.js', 'smyl-tooth-map.js', 'smyl-consulta-plantillas.js']) w.eval(read(f));
  w.eval(checklist);
  const host = w.document.createElement('div'); w.document.body.append(host);
  w.SmylProtocolChecklist.mount(host, {
    patient: 'pac-sintetico', tenant: 't1', canInventory: false, canManageInventory: false, appointment: () => appointment,
    safety: () => ({ allergyText: 'Sin alergias' }), state: w.SmylProtocolChecklist.blank(),
    saveNote: () => new Promise(() => {}), onChange: () => {}, onCharged: () => {}
  });
  const q = (s) => host.querySelector(s);
  return { q, host, chips: () => [...host.querySelectorAll('.pc-svc-chip')].map((e) => e.dataset.svcName) };
}

test('sin cita ni servicio: la lista está cerrada con «Elegir servicio»; se abre, se cierra y al elegir queda «+ Otro servicio»', pantalla, async (t) => {
  const c = montar(t, { appointment: null }); await wait(80);
  assert.equal(c.q('.nt-svc-browser').hidden, true, 'la lista no se abre sola');
  assert.equal(c.host.querySelectorAll('.nt-svc-opt').length, 0);
  assert.equal(c.q('.nt-svc-change').hidden, false); assert.equal(c.q('.nt-svc-change').textContent, 'Elegir servicio');
  assert.equal(c.q('.nt-svc-done').hidden, true);
  c.q('.nt-svc-change').click(); await wait(20);
  assert.equal(c.q('.nt-svc-browser').hidden, false, 'al tocar «Elegir servicio» se abre');
  assert.equal(c.q('.nt-svc-done').hidden, false); assert.equal(c.q('.nt-svc-done').textContent, 'Cerrar');
  c.q('.nt-svc-done').click(); await wait(20);
  assert.equal(c.q('.nt-svc-browser').hidden, true, '«Cerrar» la cierra'); assert.equal(c.q('.nt-svc-change').textContent, 'Elegir servicio');
  c.q('.nt-svc-change').click(); await wait(20);
  c.q('.nt-svc-tab-s').click();
  const inp = c.q('.nt-svc-q'); inp.value = 'limpieza'; inp.dispatchEvent(new inp.ownerDocument.defaultView.Event('input', { bubbles: true }));
  c.q('.nt-svc-opt').click(); await wait(40);
  assert.deepEqual(c.chips(), ['Limpieza dental']);
  assert.equal(c.q('.nt-svc-browser').hidden, true, 'al elegir el servicio la lista se cierra sola');
  assert.equal(c.q('.nt-svc-change').hidden, false); assert.equal(c.q('.nt-svc-change').textContent, '+ Otro servicio');
});

test('cita de hoy con servicio: solo se ve esa ficha («De la cita:»), con la lista cerrada y «+ Otro servicio»', pantalla, async (t) => {
  const c = montar(t, { appointment: { id: 'cita1', branchId: 'b1', serviceId: 's-resina', status: 'arrived' } }); await wait(120);
  assert.deepEqual(c.chips(), ['Resina clase II']);
  assert.equal(c.q('.nt-svc-cita').textContent, 'De la cita:');
  assert.equal(c.q('.nt-svc-browser').hidden, true, 'la lista completa no se muestra');
  assert.equal(c.host.querySelectorAll('.nt-svc-opt').length, 0, 'no hay otros servicios a la vista');
  assert.equal(c.q('.nt-svc-change').textContent, '+ Otro servicio');
  c.q('.nt-svc-change').click(); await wait(20);
  assert.equal(c.q('.nt-svc-browser').hidden, false, 'la lista completa solo aparece al tocar el botón');
  assert.equal(c.q('.nt-svc-done').textContent, 'Listo');
});
