// Consulta · fase 1 (solo cliente, sin migración):
//  1) selector de piezas en dos filas rectas (SmylToothMap.render con layout:'rows') y «Del plan:» en «Pieza y caras»;
//  2) hora de inicio automática al confirmar la seguridad (reg.startAuto);
//  3) anestesia «de siempre» por servicio (clave reservada `_anestesia` de consulta_defaults) que solo se PROPONE, y el editor del catálogo la conserva.
// Pantalla en jsdom (SMYL_JSDOM_DIR) con un Supabase de mentira; el editor del catálogo usa Playwright (se omite si no está). Datos sintéticos.
// Mutaciones (SMYL_MUTATE): fila_inferior_sin_voltear | sin_clase_plan | inicio_pisa_hora | inicio_sin_apagar | anestesia_pisa | anestesia_sin_validar | editor_pierde_anestesia | dictado_hereda_servicio | clean_mezcla_anestesia
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
let JSDOM = null;
try { ({ JSDOM } = require(require.resolve('jsdom', { paths: [...(process.env.SMYL_JSDOM_DIR ? [resolve(process.env.SMYL_JSDOM_DIR)] : []), resolve('.')] }))); } catch {}
const pantalla = { skip: JSDOM ? false : 'Define SMYL_JSDOM_DIR (carpeta con node_modules/jsdom) para ejecutar la pantalla.' };
const chromium = (() => { try { return require('playwright').chromium; } catch { return null; } })();
const conNavegador = { skip: chromium ? false : 'Playwright no está instalado' };
const MUTATE = process.env.SMYL_MUTATE || '';
const wait = (ms = 30) => new Promise((ok) => setTimeout(ok, ms));

const src = {};
for (const f of ['smyl-tooth-map.js', 'smyl-consulta-plantillas.js', 'smyl-protocol-checklist.js', 'smyl-service-catalog.js', 'smyl-procedure-safety.js', 'smyl-service-catalog-model.js']) src[f] = readFileSync(root + f, 'utf8');
const mutate = (f, from, to) => { assert.ok(src[f].includes(from), 'mutación no aplicable: ' + from); src[f] = src[f].replace(from, to); };
if (MUTATE === 'fila_inferior_sin_voltear') mutate('smyl-tooth-map.js', "if(flip)g.style.transform='scaleY(-1)';", '');
if (MUTATE === 'sin_clase_plan') mutate('smyl-protocol-checklist.js', "(inPlan[id] ? ' pc-tooth-plan' : '')", "''");
if (MUTATE === 'inicio_pisa_hora') mutate('smyl-protocol-checklist.js', 'if (on && !st.reg.start) {', 'if (on) {');
if (MUTATE === 'inicio_sin_apagar') mutate('smyl-protocol-checklist.js', "if (!frozen()) st.reg.startAuto = false; set('start'", "set('start'");
if (MUTATE === 'dictado_hereda_servicio') mutate('smyl-protocol-checklist.js', "if (a.from) { a.agent = ''; a.carts = null; a.technique = ''; a.none = false; } a.from = '';", '');
if (MUTATE === 'anestesia_pisa') mutate('smyl-protocol-checklist.js', 'if (an && !(aa.none || aa.agent || aa.carts) && !aa.proposed) {', 'if (an) {');
if (MUTATE === 'anestesia_sin_validar') mutate('smyl-consulta-plantillas.js', "if (typeof x.agent !== 'string' || !list.some(function (a) { return a.id === x.agent; })) return null;", '');
if (MUTATE === 'editor_pierde_anestesia') mutate('smyl-service-catalog.js', 'if(cl)out[P.ANES_KEY||\'_anestesia\']=cl;', '');
if (MUTATE === 'clean_mezcla_anestesia') mutate('smyl-consulta-plantillas.js', 'return out;\n  }\n  // «Lo de siempre» de anestesia', "if (v._anestesia) out._anestesia = v._anestesia; return out;\n  }\n  // «Lo de siempre» de anestesia");

function ventana(t, files) {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://example.test/', runScripts: 'outside-only' });
  const w = dom.window; t.after(() => w.close());
  for (const f of files) w.eval(src[f]);
  return w;
}
const IDS = { up: ['18', '17', '16', '15', '14', '13', '12', '11', '21', '22', '23', '24', '25', '26', '27', '28'], lo: ['48', '47', '46', '45', '44', '43', '42', '41', '31', '32', '33', '34', '35', '36', '37', '38'] };

/* ---------- 1) Selector en filas ---------- */
test('layout rows permanente: 32 botones en dos filas rectas, orden anatómico y fila inferior volteada', pantalla, (t) => {
  const w = ventana(t, ['smyl-tooth-map.js']), host = w.document.createElement('div'); w.document.body.append(host);
  const picked = [];
  w.SmylToothMap.render(host, { dentition: 'permanent', layout: 'rows', onSelect: (id) => picked.push(id),
    state: (id) => id === '36' ? { selected: true, className: 'pc-tooth-on pc-tooth-plan', label: 'Elegida · en el plan', count: 3, surfaces: { O: { count: 1, tone: 'condition' } } } : { selected: false, className: '', label: 'Sin elegir' } });
  assert.ok(host.classList.contains('dr-rows') && host.classList.contains('dr-map'));
  assert.equal(host.querySelectorAll('button.dr-tooth').length, 32);
  const rows = [...host.querySelectorAll('.dr-row')];
  assert.deepEqual(rows.map((r) => r.dataset.row), ['upper', 'lower']);
  assert.deepEqual([...rows[0].querySelectorAll('.dr-tooth')].map((b) => b.dataset.tooth), IDS.up);
  assert.deepEqual([...rows[1].querySelectorAll('.dr-tooth')].map((b) => b.dataset.tooth), IDS.lo);
  assert.equal(rows[0].querySelectorAll('.dr-quad').length, 2, 'derecha e izquierda separadas');
  // número debajo del diente arriba, encima abajo
  const up = rows[0].querySelector('.dr-tooth'), lo = rows[1].querySelector('.dr-tooth');
  assert.equal(up.lastElementChild.className, 'dr-tooth-number'); assert.equal(up.firstElementChild.tagName.toLowerCase(), 'svg');
  assert.equal(lo.firstElementChild.className, 'dr-tooth-number'); assert.equal(lo.querySelector('svg').tagName.toLowerCase(), 'svg');
  for (const b of rows[0].querySelectorAll('svg.dr-shape')) assert.equal(b.style.transform, '', 'arriba sin voltear');
  for (const b of rows[1].querySelectorAll('svg.dr-shape')) assert.equal(b.style.transform, 'scaleY(-1)', 'abajo volteada');
  // dibujo: raíz + corona + surcos; molar superior 3 raíces, inferior 2
  assert.equal(host.querySelector('[data-tooth="16"] .dr-root') !== null, true);
  assert.equal(host.querySelectorAll('[data-tooth="16"] .dr-root').length, 3);
  assert.equal(host.querySelectorAll('[data-tooth="46"] .dr-root').length, 2);
  assert.equal(host.querySelectorAll('[data-tooth="11"] .dr-root').length, 1);
  assert.ok(host.querySelector('[data-tooth="11"] .dr-enamel') && host.querySelector('[data-tooth="11"] .dr-fissure'));
  assert.equal(host.querySelector('[data-tooth="16"] svg').getAttribute('viewBox'), '1 0 38 72');
  assert.equal(host.querySelector('[data-tooth="11"] svg').getAttribute('viewBox'), '9 0 22 72');
  assert.equal(host.querySelector('[data-tooth="13"] svg').getAttribute('viewBox'), '8 0 24 72');
  assert.equal(host.querySelector('[data-tooth="14"] svg').getAttribute('viewBox'), '6 0 28 72');
  // mismo contrato que el arco
  const b36 = host.querySelector('[data-tooth="36"]');
  assert.equal(b36.getAttribute('aria-pressed'), 'true'); assert.equal(b36.getAttribute('aria-label'), 'Diente 36 · Elegida · en el plan');
  assert.ok(b36.classList.contains('pc-tooth-plan') && b36.classList.contains('pc-tooth-on'));
  assert.equal(b36.querySelector('.pr-tooth-count').textContent, '3'); assert.equal(b36.querySelector('.dr-tooth-surface-summary i').textContent, 'O');
  assert.equal(host.querySelector('[data-tooth="11"]').getAttribute('aria-pressed'), 'false');
  assert.equal(b36.dataset.toothKind, 'molar'); assert.equal(b36.type, 'button');
  b36.click(); assert.deepEqual(picked, ['36']);
});

test('layout rows temporal y mixta: filas y orden pedidos; disabled se respeta', pantalla, (t) => {
  const w = ventana(t, ['smyl-tooth-map.js']), host = w.document.createElement('div'); w.document.body.append(host);
  const ids = (r) => [...r.querySelectorAll('.dr-tooth')].map((b) => b.dataset.tooth);
  w.SmylToothMap.render(host, { dentition: 'primary', layout: 'rows' });
  let rows = [...host.querySelectorAll('.dr-row')];
  assert.equal(host.querySelectorAll('button.dr-tooth').length, 20);
  assert.deepEqual(ids(rows[0]), ['55', '54', '53', '52', '51', '61', '62', '63', '64', '65']);
  assert.deepEqual(ids(rows[1]), ['85', '84', '83', '82', '81', '71', '72', '73', '74', '75']);
  assert.equal(host.querySelectorAll('[data-tooth="55"] .dr-root').length, 2, 'molares temporales con 2 raíces');
  assert.equal(host.querySelector('[data-tooth="55"]').dataset.toothSet, 'primary');
  w.SmylToothMap.render(host, { dentition: 'mixed', layout: 'rows', disabled: true });
  rows = [...host.querySelectorAll('.dr-row')];
  assert.equal(host.querySelectorAll('button.dr-tooth').length, 52);
  assert.deepEqual(rows.map((r) => r.dataset.row), ['upper', 'primary-upper', 'primary-lower', 'lower']);
  assert.deepEqual(ids(rows[0]), IDS.up); assert.deepEqual(ids(rows[3]), IDS.lo);
  assert.ok([...host.querySelectorAll('button.dr-tooth')].every((b) => b.disabled));
});

test('sin layout el arco sigue igual: sin filas, con base de arco y piezas posicionadas', pantalla, (t) => {
  const w = ventana(t, ['smyl-tooth-map.js']), host = w.document.createElement('div'); w.document.body.append(host);
  w.SmylToothMap.render(host, { dentition: 'permanent' });
  assert.equal(host.querySelectorAll('.dr-row').length, 0); assert.ok(!host.classList.contains('dr-rows'));
  assert.ok(host.querySelector('svg.dr-arch-base')); assert.equal(host.querySelectorAll('button.dr-tooth').length, 32);
  assert.ok(host.querySelector('button.dr-tooth').style.left.endsWith('%'));
  assert.ok(host.querySelector('svg.dr-crown'));
  w.SmylToothMap.render(host, { dentition: 'permanent', layout: 'arch' });
  assert.ok(host.querySelector('svg.dr-arch-base') && !host.querySelector('.dr-row'));
});

/* ---------- Consulta ---------- */
const SERVICE = { id: 's-resina', name: 'Resina clase II', category: 'restorative', active: true, en_consulta: true, consulta_tipo: 'resina' };
function montar(t, { service = SERVICE, state, extra } = {}) {
  const w = ventana(t, ['smyl-service-catalog-model.js', 'smyl-procedure-safety.js', 'smyl-tooth-map.js', 'smyl-consulta-plantillas.js', 'smyl-protocol-checklist.js']);
  const table = (name) => { const rows = name === 'smyl_services' ? [service] : []; const q = { select: () => q, eq: () => q, order: () => q, limit: () => q, then: (ok, ko) => Promise.resolve({ data: rows, error: null }).then(ok, ko) }; return q; };
  w.sb = { from: table, rpc: async () => ({ data: null, error: null }) };
  const host = w.document.createElement('div'); w.document.body.append(host);
  const ctrl = w.SmylProtocolChecklist.mount(host, Object.assign({ patient: 'pac-sintetico', tenant: 't1', canInventory: false, canManageInventory: false,
    appointment: () => ({ id: 'cita1', branchId: 'b1', serviceId: service.id, status: 'arrived' }), safety: () => ({ allergyText: 'Sin alergias' }),
    state: state || w.SmylProtocolChecklist.blank(), saveNote: () => new Promise(() => {}), onChange: () => {}, onCharged: () => {} }, extra || {}));
  return { w, host, ctrl, q: (s) => host.querySelector(s), st: () => ctrl.state() };
}
const conAnestesia = (w, a) => { const s = w.SmylProtocolChecklist.blank(); Object.assign(s.anesthesia, a); return s; };

test('«Pieza y caras»: mapa en filas, piezas del plan marcadas y «Del plan:» con un botón por pieza que alterna igual que el mapa', pantalla, async (t) => {
  const c = montar(t); await wait(100);
  c.ctrl.setPlanItem({ executionId: 'ej-1', label: 'Resina cara oclusal', serviceId: 's-resina', teeth: ['36', '46'], surfaces: ['O'], status: 'accepted' }); await wait(60);
  c.st().site.tooth = ''; c.st().site.proposed = false;
  c.host.querySelector('.nt-bl[data-blank-id="teeth"], .nt-bl').click();
  await wait(30);
  const map = c.w.document.querySelector('.pc-map');
  assert.ok(map, 'se abre el mapa'); assert.ok(map.classList.contains('dr-rows'), 'en Consulta usa layout rows');
  assert.equal(map.querySelectorAll('button.dr-tooth').length, 32);
  assert.ok(map.querySelector('[data-tooth="36"]').classList.contains('pc-tooth-plan') && map.querySelector('[data-tooth="46"]').classList.contains('pc-tooth-plan'));
  assert.ok(!map.querySelector('[data-tooth="11"]').classList.contains('pc-tooth-plan'));
  assert.match(map.querySelector('[data-tooth="36"]').getAttribute('aria-label'), /en el plan/);
  const pick = [...c.w.document.querySelectorAll('.pc-plan-pick button')];
  assert.deepEqual(pick.map((b) => b.textContent), ['36 · Resina cara oclusal', '46 · Resina cara oclusal']);
  assert.equal(c.w.document.querySelector('.pc-plan-pick span').textContent, 'Del plan:');
  // tocar «36 · …» = tocar el diente 36
  pick[0].click(); await wait(10);
  assert.equal(c.st().site.tooth, '36'); assert.equal(c.st().site.confirmed, false);
  assert.equal(c.w.document.querySelector('.pc-map [data-tooth="36"]').getAttribute('aria-pressed'), 'true');
  assert.equal(c.w.document.querySelector('.pc-plan-pick button').getAttribute('aria-pressed'), 'true');
  c.w.document.querySelector('.pc-map [data-tooth="46"]').click(); await wait(10);
  assert.equal(c.st().site.tooth, '36, 46');
  c.w.document.querySelector('.pc-plan-pick button').click(); await wait(10);
  assert.equal(c.st().site.tooth, '46', 'el botón del plan también quita la pieza');
});

test('«Pieza y caras»: una pieza temporal del plan no queda oculta (la dentición se ajusta)', pantalla, async (t) => {
  const c = montar(t); await wait(100);
  c.ctrl.setPlanItem({ executionId: 'ej-2', label: 'Resina temporal', serviceId: 's-resina', teeth: ['55'], surfaces: [], status: 'accepted' }); await wait(60);
  c.st().site.tooth = ''; c.st().site.proposed = false;
  c.host.querySelector('.nt-bl').click(); await wait(30);
  const map = c.w.document.querySelector('.pc-map');
  assert.equal(map.dataset.dentition, 'primary'); assert.ok(map.querySelector('[data-tooth="55"].pc-tooth-plan'));
  assert.deepEqual([...c.w.document.querySelectorAll('.pc-plan-pick button')].map((b) => b.textContent), ['55 · Resina temporal']);
});

test('«Pieza y caras» sin piezas en el plan: no hay fila «Del plan:»', pantalla, async (t) => {
  const c = montar(t); await wait(100);
  c.host.querySelector('.nt-bl').click(); await wait(30);
  assert.ok(c.w.document.querySelector('.pc-map.dr-rows'));
  const row = c.w.document.querySelector('.pc-plan-pick'); assert.ok(!row || row.hidden);
  assert.equal(c.w.document.querySelectorAll('.pc-map .pc-tooth-plan').length, 0);
});

/* ---------- 2) Inicio automático ---------- */
const safeCb = (c) => [...c.host.querySelectorAll('label.nt-check')].find((l) => /Confirmé paciente/.test(l.textContent)).querySelector('input');
const tick = (c, on) => { const cb = safeCb(c); cb.checked = on; cb.dispatchEvent(new c.w.Event('change', { bubbles: true })); };
const startInput = (c) => c.host.querySelectorAll('input.nt-time')[0];

test('inicio automático: se pone al confirmar la seguridad, se avisa, y desmarcar no borra la hora', pantalla, async (t) => {
  const c = montar(t); await wait(100);
  assert.equal(c.st().reg.start, ''); assert.equal(c.st().reg.startAuto, false);
  tick(c, true); await wait(10);
  assert.match(c.st().reg.start, /^\d\d:\d\d$/); assert.equal(c.st().reg.startAuto, true);
  assert.equal(startInput(c).value, c.st().reg.start);
  assert.match(c.q('.nt-reg-info').textContent, /inicio automático al confirmar la seguridad/); assert.equal(c.q('.nt-reg-info').hidden, false);
  const h = c.st().reg.start; tick(c, false); await wait(10);
  assert.equal(c.st().reg.start, h, 'desmarcar no borra la hora'); assert.equal(c.st().reg.startAuto, true);
});

test('inicio automático: no pisa una hora escrita; editar a mano o «Empezar ahora» apaga startAuto', pantalla, async (t) => {
  const c = montar(t); await wait(100);
  const i = startInput(c); i.value = '08:15'; i.dispatchEvent(new c.w.Event('input', { bubbles: true })); await wait(5);
  assert.equal(c.st().reg.start, '08:15'); assert.equal(c.st().reg.startAuto, false);
  tick(c, true); await wait(10);
  assert.equal(c.st().reg.start, '08:15', 'no pisa la hora escrita'); assert.equal(c.st().reg.startAuto, false);
  // automática y luego editada
  const d = montar(t); await wait(100);
  tick(d, true); await wait(10); assert.equal(d.st().reg.startAuto, true);
  const j = startInput(d); j.value = '09:40'; j.dispatchEvent(new d.w.Event('change', { bubbles: true })); await wait(5);
  assert.equal(d.st().reg.start, '09:40'); assert.equal(d.st().reg.startAuto, false);
  assert.ok(!/inicio automático/.test(d.q('.nt-reg-info').textContent));
  // «Empezar ahora» (sin hora previa): hora manual, no automática
  const e = montar(t); await wait(100);
  e.q('.nt-reg-now').click(); await wait(5);
  assert.match(e.st().reg.start, /^\d\d:\d\d$/); assert.equal(e.st().reg.startAuto, false);
  // normalize: startAuto solo vale con hora
  const n = c.w.SmylProtocolChecklist.blank(); n.reg.startAuto = true;
  const m = montar(t, { state: n }); await wait(60);
  assert.equal(m.st().reg.startAuto, false, 'sin hora no puede ser automática');
});

/* ---------- 3) Anestesia «de siempre» ---------- */
const conDefaults = (an) => Object.assign({}, SERVICE, { consulta_defaults: { aislamiento: 'Absoluto', _anestesia: an } });

test('anestesia de siempre: se propone (por confirmar), no se confirma sola y no se mezcla con los valores de la plantilla', pantalla, async (t) => {
  const c = montar(t, { service: conDefaults({ agent: 'articaine', carts: 2, technique: 'Infiltrativa' }) }); await wait(150);
  const a = c.st().anesthesia;
  assert.deepEqual([a.agent, a.carts, a.none, a.proposed, a.at, a.technique, a.from], ['articaine', 2, false, true, null, 'Infiltrativa', 's-resina']);
  assert.equal(c.st().proc.values.aislamiento, 'Absoluto', 'los valores de la plantilla siguen igual');
  assert.ok(!('_anestesia' in c.st().proc.values) && !('_anestesia' in c.st().proc.defaults), 'la clave reservada no entra a los valores');
  assert.match(c.q('.nt-defaults').textContent, /lo de siempre de Resina clase II/);
  assert.ok([...c.host.querySelectorAll('.nt-bl.is-proposed')].some((b) => /articaína/i.test(b.textContent)), 'se ve como «por confirmar»');
  const T = c.w.SmylConsultaPlantillas;
  assert.equal(JSON.stringify(T.clean('resina', { aislamiento: 'Absoluto', _anestesia: { none: true } })), JSON.stringify({ aislamiento: 'Absoluto' }));
});

test('anestesia de siempre «sin anestesia»: queda propuesta, también por confirmar', pantalla, async (t) => {
  const c = montar(t, { service: conDefaults({ none: true }) }); await wait(150);
  const a = c.st().anesthesia; assert.deepEqual([a.none, a.agent, a.carts, a.proposed, a.at], [true, '', null, true, null]);
});

test('anestesia de siempre: nunca pisa lo que el doctor ya puso ni lo que propuso MILA', pantalla, async (t) => {
  const w0 = ventana(t, ['smyl-protocol-checklist.js']);
  const doc = montar(t, { service: conDefaults({ agent: 'articaine', carts: 2, technique: '' }), state: conAnestesia(w0, { agent: 'lidocaine', carts: 1, at: '2026-12-12T15:00:00.000Z', proposed: false }) }); await wait(150);
  assert.deepEqual([doc.st().anesthesia.agent, doc.st().anesthesia.carts, doc.st().anesthesia.proposed, doc.st().anesthesia.from], ['lidocaine', 1, false, '']);
  const sin = montar(t, { service: conDefaults({ agent: 'articaine', carts: 2, technique: '' }), state: conAnestesia(w0, { none: true, at: '2026-12-12T15:00:00.000Z' }) }); await wait(150);
  assert.deepEqual([sin.st().anesthesia.none, sin.st().anesthesia.agent, sin.st().anesthesia.proposed], [true, '', false]);
  const mila = montar(t, { service: conDefaults({ agent: 'articaine', carts: 2, technique: '' }), state: conAnestesia(w0, { agent: 'mepivacaine', carts: 3, proposed: true }) }); await wait(150);
  assert.deepEqual([mila.st().anesthesia.agent, mila.st().anesthesia.carts, mila.st().anesthesia.proposed, mila.st().anesthesia.from], ['mepivacaine', 3, true, ''], 'la propuesta de MILA queda');
});

test('anestesia de siempre: una clave inválida se ignora (agente desconocido, cartuchos fuera de rango o no enteros, forma incorrecta)', pantalla, async (t) => {
  const malos = [{ agent: 'cocaina', carts: 2 }, { agent: 'articaine', carts: 0 }, { agent: 'articaine', carts: 13 }, { agent: 'articaine', carts: 1.5 }, { agent: 'articaine', carts: '2' }, { agent: 'articaine' }, { none: 'si' }, [], 'articaine', 7];
  for (const m of malos) {
    const c = montar(t, { service: conDefaults(m) }); await wait(120);
    const a = c.st().anesthesia; assert.deepEqual([a.agent, a.carts, a.none, a.proposed, a.from], ['', null, false, false, ''], 'debía ignorarse: ' + JSON.stringify(m));
    assert.equal(c.st().proc.values.aislamiento, 'Absoluto', 'lo demás de «lo de siempre» sigue aplicándose');
  }
  const c = montar(t, { service: conDefaults({ agent: 'articaine', carts: 2, technique: 'Inventada' }) }); await wait(120);
  assert.deepEqual([c.st().anesthesia.agent, c.st().anesthesia.technique], ['articaine', ''], 'técnica desconocida: se omite solo la técnica');
});

test('anestesia de siempre: si cambia de servicio y el doctor no la tocó se retira; si ya la confirmó, se queda', pantalla, async (t) => {
  const c = montar(t, { service: conDefaults({ agent: 'articaine', carts: 2, technique: '' }) }); await wait(150);
  assert.equal(c.st().anesthesia.proposed, true);
  c.q('.nt-svc-chip').click(); await wait(60);
  assert.equal(c.st().service.items.length, 0);
  const a = c.st().anesthesia; assert.deepEqual([a.agent, a.carts, a.proposed, a.from], ['', null, false, ''], 'se retiró lo propuesto por el servicio');
  // ya confirmada por el doctor: se queda
  const d = montar(t, { service: conDefaults({ agent: 'articaine', carts: 2, technique: '' }) }); await wait(150);
  d.st().anesthesia.proposed = false; d.st().anesthesia.at = '2026-12-12T15:00:00.000Z';
  d.q('.nt-svc-chip').click(); await wait(60);
  assert.deepEqual([d.st().anesthesia.agent, d.st().anesthesia.carts], ['articaine', 2], 'lo confirmado no se retira');
});

test('anestesia de siempre + dictado de MILA: lo dictado reemplaza la propuesta, no hereda nada del servicio y no se retira al cambiar de servicio', pantalla, async (t) => {
  const c0 = montar(t, { service: conDefaults({ agent: 'lidocaine', carts: 2, technique: 'Infiltrativa' }) }); await wait(150);
  const C = c0.w.SmylProtocolChecklist;
  assert.equal(c0.st().anesthesia.from, 's-resina');
  const r = C.applyDictation(c0.st(), { agent: 'articaine' }).state.anesthesia;
  assert.deepEqual([r.agent, r.carts, r.technique, r.proposed, r.from], ['articaine', null, '', true, ''], 'solo queda lo dictado');
  const s = C.blank(); Object.assign(s.anesthesia, r);
  const c = montar(t, { service: conDefaults({ agent: 'lidocaine', carts: 2, technique: 'Infiltrativa' }), state: s }); await wait(150);
  assert.equal(c.st().anesthesia.agent, 'articaine', 'el servicio no pisa lo dictado');
  c.q('.nt-svc-chip').click(); await wait(60);
  assert.deepEqual([c.st().anesthesia.agent, c.st().anesthesia.proposed], ['articaine', true], 'cambiar de servicio no retira lo dictado');
});

/* ---------- editor del catálogo (Playwright) ---------- */
const PAGE = '<!doctype html><html lang="es"><head><meta charset="utf-8"><link rel="stylesheet" href="/smyl-service-catalog.css"><link rel="stylesheet" href="/smyl-service-catalog-stage1.css"></head><body><div id="p-precios"></div></body></html>';
async function withCatalog(fn) {
  const server = http.createServer((req, res) => {
    const u = decodeURIComponent(req.url.split('?')[0]);
    if (u === '/page.html') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(PAGE); }
    if (src[u.slice(1)]) { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end(src[u.slice(1)]); }
    const f = root + u.slice(1);
    if (!existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': u.endsWith('.css') ? 'text/css' : 'text/javascript' }); res.end(readFileSync(f));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const browser = await chromium.launch(); const page = await (await browser.newContext({ viewport: { width: 1000, height: 1000 }, serviceWorkers: 'block' })).newPage(); page.setDefaultTimeout(5000);
  try { await page.goto('http://127.0.0.1:' + server.address().port + '/page.html'); return await fn(page); } finally { await browser.close(); server.close(); }
}
async function boot(page, defaults) {
  await page.evaluate((defaults) => {
    window.__updates = []; window.tenantId = 't1'; window.miRolEquipo = 'dueño'; window.TITULOS = {}; window.ir = () => {};
    const mk = (id, name, extra) => Object.assign({ id, tenant_id: 't1', template_key: null, name, patient_name: name, category: 'restorative', scope_type: 'session', pricing_mode: 'fixed', duration_minutes: 30, reference_price: 500, currency: 'MXN', active: true,
      sat_product_service_code: '85121800', sat_unit_code: 'E48', tax_object_code: '02', tax_treatment: 'exempt', fiscal_status: 'pending', prep_instructions: '', consulta_tipo: 'resina', en_consulta: true, consulta_defaults: defaults, next_visit_days: null }, extra || {});
    let rows = [mk('a', 'Resina de prueba')];
    const builder = (table) => {
      const q = { filters: {}, op: 'select', patch: null };
      const api = { select() { return api; }, eq(k, v) { q.filters[k] = v; return api; }, in(k, v) { q.filters[k] = v; return api; }, order() { return api; }, update(p) { q.op = 'update'; q.patch = p; return api; }, insert(r) { q.op = 'insert'; q.patch = r; return api; }, upsert() { return api; }, delete() { return api; },
        then(ok, ko) {
          if (table !== 'smyl_services') return Promise.resolve({ data: [], error: null }).then(ok, ko);
          if (q.op === 'update') { window.__updates.push({ id: q.filters.id, patch: q.patch }); rows = rows.map((r) => r.id === q.filters.id ? Object.assign({}, r, q.patch) : r); return Promise.resolve({ data: [], error: null }).then(ok, ko); }
          return Promise.resolve({ data: rows, error: null }).then(ok, ko);
        } };
      return api;
    };
    window.sb = { auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) }, from: builder, rpc: async () => ({ data: [], error: null }), functions: { invoke: async () => ({ data: {}, error: null }) } };
  }, defaults);
  for (const f of ['smyl-procedure-safety.js', 'smyl-consulta-plantillas.js', 'smyl-service-catalog-model.js', 'smyl-service-catalog.js']) await page.addScriptTag({ url: '/' + f });
  await page.evaluate(() => window.SmylServiceCatalog.reload()); await page.waitForSelector('.catalog-service', { state: 'attached' });
  await page.evaluate(() => document.querySelector('.catalog-service [data-edit]').click()); await page.waitForSelector('#catalog-dialog[open]');
}
const guardar = async (page, n) => { await page.click('#catalog-dialog [type=submit]'); await page.waitForFunction((n) => window.__updates.length === n, n); return page.evaluate((n) => window.__updates[n - 1].patch.consulta_defaults, n); };

test('editor del catálogo: «Anestesia» sale en «Lo de siempre» y guarda sin perder la clave _anestesia', conNavegador, async () => {
  await withCatalog(async (page) => {
    await boot(page, { aislamiento: 'Absoluto', _anestesia: { agent: 'articaine', carts: 3, technique: 'Troncular' } });
    const sel = '#catalog-dialog .catalog-lds [data-an="mode"]';
    assert.equal(await page.$eval(sel, (e) => e.value), 'articaine');
    assert.equal(await page.$eval('#catalog-dialog .lds-anes .catalog-label', (e) => e.textContent), 'Anestesia');
    assert.deepEqual(await page.$$eval(sel + ' option', (os) => os.map((o) => o.textContent)), ['Sin definir', 'Sin anestesia', 'Lidocaína 2% con epinefrina', 'Articaína 4% con epinefrina', 'Mepivacaína 3% sin vasoconstrictor']);
    assert.equal(await page.$eval('#catalog-dialog [data-an="carts"]', (e) => e.value), '3'); assert.equal(await page.$eval('#catalog-dialog [data-an="technique"]', (e) => e.value), 'Troncular');
    // guardar sin tocar la anestesia no la pierde
    assert.deepEqual(await guardar(page, 1), { aislamiento: 'Absoluto', _anestesia: { agent: 'articaine', carts: 3, technique: 'Troncular' } });
    // cambiar a otro anestésico y cartuchos
    await page.evaluate(() => document.querySelector('.catalog-service [data-edit]').click()); await page.waitForSelector('#catalog-dialog[open]');
    await page.selectOption(sel, 'lidocaine'); await page.selectOption('#catalog-dialog [data-an="carts"]', '2'); await page.selectOption('#catalog-dialog [data-an="technique"]', '');
    assert.deepEqual(await guardar(page, 2), { aislamiento: 'Absoluto', _anestesia: { agent: 'lidocaine', carts: 2, technique: '' } });
    // «Sin anestesia»
    await page.evaluate(() => document.querySelector('.catalog-service [data-edit]').click()); await page.waitForSelector('#catalog-dialog[open]');
    await page.selectOption(sel, 'none'); assert.equal(await page.$eval('#catalog-dialog [data-an-extra]', (e) => e.hidden), true);
    assert.deepEqual(await guardar(page, 3), { aislamiento: 'Absoluto', _anestesia: { none: true } });
    // «Sin definir»: no guarda la clave
    await page.evaluate(() => document.querySelector('.catalog-service [data-edit]').click()); await page.waitForSelector('#catalog-dialog[open]');
    await page.selectOption(sel, '');
    assert.deepEqual(await guardar(page, 4), { aislamiento: 'Absoluto' });
  });
});

test('editor del catálogo: cambiar el formato de nota conserva la anestesia de siempre', conNavegador, async () => {
  await withCatalog(async (page) => {
    await boot(page, { _anestesia: { none: true } });
    await page.click('#catalog-dialog .svc-seg-b:has-text("Endodoncia")');
    assert.equal(await page.$eval('#catalog-dialog [data-an="mode"]', (e) => e.value), 'none');
    assert.deepEqual(await guardar(page, 1), { _anestesia: { none: true } });
  });
});
