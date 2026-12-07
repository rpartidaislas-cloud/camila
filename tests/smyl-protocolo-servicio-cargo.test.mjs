// Protocolo de hoy: paso «Servicio», kit sugerido que llena «Material», y cuenta por cobrar al guardar la nota
// (smyl_post_consulta_charges). Sin Postgres: la lógica pura se prueba en Node y la pantalla con un Supabase de mentira
// que imita las respuestas del servidor (el SQL ya tiene su propia prueba: smyl-consulta-cargos-pglite.test.mjs).
// SMYL_MUTATE=<nombre> aplica una mutación al código de la lista: la prueba correspondiente debe fallar.
import test from 'node:test';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const chromium = (() => { try { return require('playwright').chromium; } catch { return null; } })();
const skip = !chromium && 'Playwright no está instalado';

const MUTATE = process.env.SMYL_MUTATE || '';
let source = read('smyl-protocol-checklist.js');
const mutate = (from, to) => { assert.ok(source.includes(from), 'mutación no aplicable: ' + from); source = source.replace(from, to); };
const MUTATIONS = {
  kit_sin_tope: () => mutate('Math.min(want, Math.max(0, r3(it.cap - cur)))', 'want'),
  kit_no_resta: () => mutate('items[at].qty = Math.max(0, r3(items[at].qty - num(x.qty)));', ''),
  kit_sin_aviso_existencia: () => mutate("if (!it) { notes.push('Sin existencia: ' + nm); return; }", 'if (!it) return;'),
  kit_sin_acceso_como_error: () => mutate("return isNoAccess(e) ? { status: 'noaccess'", "return false ? { status: 'noaccess'"),
  material_se_marca_solo: () => mutate("if (st.materials.proposed && st.materials.items.length) return 'proposed';", ''),
  guarda_sin_confirmar_kit: () => mutate("if (st.materials.proposed && st.materials.items.length) { st.message", 'if (false) { st.message'),
  guarda_sin_confirmar_servicio: () => mutate("if (st.service.proposed && st.service.items.length) { st.message", 'if (false) { st.message'),
  cobra_servicio_sin_confirmar: () => mutate("if (st.service.proposed && ids.length) return chargeSkip(NO_CONFIRMED_SERVICE_TEXT);", ''),
  sin_cerrar_sin_cuenta: () => mutate("st.charge.status = 'final'; st.charge.error = CLOSED_CHARGE_TEXT;", "st.charge.status = 'error';"),
  catalogo_vacio_dice_no_hay: () => mutate("No hay servicios visibles: sin acceso al catálogo o catálogo vacío.", 'No hay servicios activos en el catálogo.'),
  cita_no_fijada: () => mutate("var a = ch.apptFixed ? (ch.appt ? { id: ch.appt, status: ch.apptStatus } : null) : appt(),", 'var a = appt(),'),
  cuenta_sin_estado: () => mutate('if (!a || CHARGE_STATES.indexOf(a.status) < 0) return chargeSkip(NO_APPT_TEXT);', 'if (!a) return chargeSkip(NO_APPT_TEXT);'),
  cuenta_antes_de_guardar: () => mutate('var flags = { complete: complete,', 'startCharge(); var flags = { complete: complete,'),
  clave_nueva_cada_vez: () => mutate('p_service_ids: ch.ids.slice(), p_idempotency_key: key', 'p_service_ids: ch.ids.slice(), p_idempotency_key: uuid()'),
  llamadas_simultaneas: () => mutate("if (r && r.status === 'running') { ch.status = 'running'; watchCharge();", "if (false) { ch.status = 'running'; watchCharge();"),
  resultado_no_compartido: () => mutate('var r = charges[ch.key];\n      if (r && r.status === \'running\') { r.members', 'var r = charges["x" + ch.key];\n      if (r && r.status === \'running\') { r.members'),
  cuenta_espera_descuento: () => mutate('function startCharge() {\n      var ch = st.charge;', 'function startCharge() {\n      var ch = st.charge; if (st.materials.op && !st.materials.result) return Promise.resolve();'),
  importes_en_cero: () => { mutate("v == null || v === '' || !isFinite(n) || n <= 0 ? ''", 'false ? \'\''); mutate("if (x && x.total_amount != null && isFinite(Number(x.total_amount))) o.total_amount = Number(x.total_amount);", 'o.total_amount = Number(x && x.total_amount) || 0;'); },
  sin_aviso_manual: () => mutate('if (ch.manual) lines.push(MANUAL_TEXT);', ''),
  funcion_inexistente_con_reintento: () => { source = source.replace(/if \(code === 'PGRST202' \|\| code === '42883'[^\n]*\n/, 'if (false) return {};\n'); },
  prefill_sin_servicios: () => mutate("if (svcs) did += '\\nServicios: ' + svcs;", ''),
  servicios_repetidos: () => mutate('|| inSvc(row.id)) return;', ') return;')
};
if (MUTATE) { assert.ok(MUTATIONS[MUTATE], 'mutación desconocida: ' + MUTATE); MUTATIONS[MUTATE](); }

// El módulo (mutado o no) se carga en Node para la parte pura.
const C = (() => { const m = { exports: {} }; new Function('module', 'exports', 'require', source)(m, m.exports, require); return m.exports; })();

/* ---------- Lógica pura ---------- */
test('chargeFailure: función inexistente, sin acceso, rechazo del servidor y red', () => {
  const f = (e) => C.chargeFailure(e);
  for (const e of [{ code: 'PGRST202', message: 'Could not find the function public.smyl_post_consulta_charges' }, { code: '42883', message: 'function public.smyl_post_consulta_charges(uuid) does not exist' }]) {
    assert.deepEqual([f(e).status, f(e).kind, f(e).error], ['final', 'unavailable', 'La cuenta automática aún no está activa; regístrala en Cobros']);
  }
  assert.deepEqual([f({ code: '42501', message: 'x' }).kind, f({ code: '42501' }).error], ['noaccess', 'Sin acceso para dejar la cuenta']);
  assert.deepEqual([f({ code: '23514', message: 'Sólo se dejan cargos en citas de los últimos 14 días.' }).kind, f({ code: '23514', message: 'Sólo se dejan cargos en citas de los últimos 14 días.' }).error], ['rejected', 'Sólo se dejan cargos en citas de los últimos 14 días.']);
  for (const e of [new Error('Failed to fetch'), { message: 'timeout' }, { code: '500', message: 'boom' }, null]) assert.deepEqual([f(e).status, f(e).kind], ['error', 'retry']);
});

test('chargeOutcome y chargeSummary: un resumen compacto, una línea por servicio y sin importes cuando el servidor no los manda', () => {
  assert.equal(C.chargeOutcome(null), null); assert.equal(C.chargeOutcome({ items: [] }), null); assert.equal(C.chargeOutcome({ nada: 1 }), null);
  const sin = C.chargeOutcome({ items: [{ service_id: 'a', status: 'created' }, { service_id: 'b', status: 'created' }], manual_charges_present: false });
  assert.deepEqual(sin.items.map((x) => 'total_amount' in x), [false, false], 'sin permiso de finanzas no hay importe (ni 0)');
  const r = C.chargeSummary(Object.assign({ names: { a: 'Resina', b: 'Limpieza' } }, sin));
  assert.deepEqual(r.parts, ['Cuenta lista (2 servicios)']); assert.deepEqual(r.lines, ['Resina: Cuenta lista', 'Limpieza: Cuenta lista']);
  const con = C.chargeOutcome({ items: [{ service_id: 'a', status: 'created', total_amount: '1160.00' }, { service_id: 'b', status: 'no_price' }], manual_charges_present: true });
  const r2 = C.chargeSummary(Object.assign({ names: { a: 'Resina', b: 'Limpieza' } }, con));
  assert.deepEqual(r2.parts, ['Cuenta lista (1 servicio)', 'Falta precio en el catálogo: regístralo en Cobros (1)']);
  assert.deepEqual(r2.lines, ['Resina: Cuenta lista · $1,160.00', 'Limpieza: Falta precio en el catálogo: regístralo en Cobros', 'La cita ya tenía cargos capturados en Cobros: revisa que no se repita']);
  assert.ok(!r2.lines.some((l) => /\$0/.test(l)));
});

test('prefill: el texto de servicios viaja a la nota junto al material; ya no hay conteo de pasos', () => {
  const s = C.blank(); s.did.text = 'Resina clase I'; s.service.items = [{ id: 'a', name: 'Resina' }, { id: 'b', name: 'Limpieza' }];
  s.materials.items = [{ item_id: 'i', name: 'Guantes', qty: 2, cap: 3 }];
  assert.equal(C.prefill(s).did, 'Resina clase I\nServicios: Resina, Limpieza\nMateriales: Guantes ×2');
  assert.deepEqual(C.progress(C.blank()), { done: 0, total: 6 }); assert.equal(C.STEPS[0].key, 'services');
  // El servicio de la cita queda por confirmar; el material del kit también: ninguno cuenta como hecho solo.
  s.service.proposed = true; s.materials.proposed = true;
  assert.deepEqual([C.stepStatus(s, 'services'), C.stepStatus(s, 'materials')], ['proposed', 'proposed']);
  s.service.proposed = false; s.materials.proposed = false;
  assert.deepEqual([C.stepStatus(s, 'services'), C.stepStatus(s, 'materials')], ['done', 'done']);
});

/* ---------- Pantalla con un Supabase de mentira ---------- */
const FAKE = `
window.__defaults = () => ({
  today: '2026-12-06',
  locations: [{ id: 'L1', name: 'Consultorio 1', branch_id: 'b1', active: true }],
  items: [{ id: 'resina', name: 'Resina A2', unit: 'jeringa', on: 14 }, { id: 'guantes', name: 'Guantes', unit: 'par', on: 3 }, { id: 'anest', name: 'Anestésico', unit: 'cartucho', on: 10 }, { id: 'ionomero', name: 'Ionómero', unit: 'frasco', on: 0 }],
  services: [{ id: 's-resina', name: 'Resina', active: true, en_consulta: true }, { id: 's-endo', name: 'Endodoncia', active: true, en_consulta: true }, { id: 's-limp', name: 'Limpieza', active: true, en_consulta: true }, { id: 's-mucho', name: 'Blanqueamiento', active: true, en_consulta: true }, { id: 's-agot', name: 'Sellador', active: true, en_consulta: true }, { id: 's-off', name: 'Servicio viejo', active: false }],
  kits: { 's-resina': [{ item_id: 'resina', expected_quantity: '1.000' }, { item_id: 'guantes', expected_quantity: '2.000' }], 's-endo': [{ item_id: 'guantes', expected_quantity: '1.000' }, { item_id: 'anest', expected_quantity: '2.000' }],
    's-limp': [], 's-mucho': [{ item_id: 'guantes', expected_quantity: '5.000' }], 's-agot': [{ item_id: 'ionomero', expected_quantity: '1.000' }] }
});
window.__mk = function (cfg) {
  const log = { rpc: [], charges: [], movements: [], inflight: 0, maxInflight: 0 };
  const on = {}; cfg.items.forEach((i) => { on[i.id] = i.on; });
  const err = (message, code) => Object.assign(new Error(message), { code, message });
  const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const kitRows = []; Object.keys(cfg.kits).forEach((s) => cfg.kits[s].forEach((r) => kitRows.push(Object.assign({ service_id: s }, r))));
  const table = (name) => {
    let rows = name === 'smyl_services' ? cfg.services : name === 'smyl_service_materials' ? kitRows : name === 'smyl_inventory_locations' ? cfg.locations : name === 'smyl_inventory_items' ? cfg.items.map((i) => ({ id: i.id, name: i.name, track_lot: false })) : [];
    const q = { select: () => q, eq: (c, v) => { rows = rows.filter((r) => !(c in r) || r[c] === v); return q; },
      then: (ok, ko) => Promise.resolve(cfg.tableError && cfg.tableError[name] ? { data: null, error: cfg.tableError[name] } : { data: rows, error: null }).then(ok, ko) };
    return q;
  };
  const rpcs = {
    smyl_inventory_snapshot: () => cfg.snapshotError ? { error: cfg.snapshotError } : { data: cfg.items.map((i) => ({ item_id: i.id, item_name: i.name, unit: i.unit, on_hand: on[i.id], usable_on_hand: on[i.id] })) },
    smyl_inventory_lot_stock: () => ({ data: [] }),
    smyl_inventory_operation_status: (a) => ({ data: { found: log.movements.some((m) => m.key === a.p_idempotency_key) } }),
    smyl_declare_no_material: () => ({ data: { ok: true } }),
    smyl_post_inventory_movement: (a) => {
      const hit = log.movements.find((m) => m.key === a.p_idempotency_key); if (hit) return { data: hit.id };
      for (const ln of a.p_lines) if (on[ln.item_id] < ln.quantity) return { error: err('Existencia insuficiente en la ubicación y lote seleccionados.', '23514') };
      for (const ln of a.p_lines) on[ln.item_id] -= ln.quantity;
      log.movements.push({ id: a.p_id, key: a.p_idempotency_key }); return { data: a.p_id };
    }
  };
  const sb = { from: table, rpc: async (name, args) => {
    log.rpc.push([name, JSON.parse(JSON.stringify(args))]);
    if (name === 'smyl_post_consulta_charges') {
      log.charges.push(JSON.parse(JSON.stringify(args))); log.inflight++; log.maxInflight = Math.max(log.maxInflight, log.inflight);
      if (cfg.chargeDelay) await sleep(cfg.chargeDelay);
      log.inflight--;
      if (cfg.chargeFail && cfg.chargeFail.left > 0) { cfg.chargeFail.left--; return { error: cfg.chargeFail.error || new Error('Failed to fetch') }; }
      const sts = cfg.chargeStatuses || {};
      return { data: { appointment_id: args.p_appointment_id, amounts_included: !!cfg.amounts, manual_charges_present: !!cfg.manual,
        items: args.p_service_ids.map((id) => Object.assign({ service_id: id, status: sts[id] || 'created', charge_id: 'c-' + id }, cfg.amounts && ['created', 'exists'].includes(sts[id] || 'created') ? { total_amount: cfg.amounts[id] || 1160 } : {})) } };
    }
    if (cfg.postDelay && name === 'smyl_post_inventory_movement') await sleep(cfg.postDelay);
    if (cfg.failPost && name === 'smyl_post_inventory_movement' && cfg.failPost.left > 0) { cfg.failPost.left--; return { error: cfg.failPost.error || new Error('Failed to fetch') }; }
    return rpcs[name](args);
  } };
  return { sb, log, on };
};
window.__names = { 's-resina': 'Resina', 's-endo': 'Endodoncia', 's-limp': 'Limpieza' };
window.__svcDone = (ids) => ({ items: ids.map((id) => ({ id, name: window.__names[id] })), seeded: true, proposed: false, kit: {} });
window.__ready = (extra) => { const s = window.SmylProtocolChecklist.blank(); s.allergies.done = true; s.site.tooth = '36'; s.site.confirmed = true; s.site.at = '2026-12-06T10:00:00.000Z'; s.anesthesia.none = true; s.did.text = 'Resina clase I'; return Object.assign(s, extra || {}); };
window.__boot = (o) => {
  o = o || {};
  const cfg = Object.assign(window.__defaults(), o.cfg || {}), fake = window.__mk(cfg); window.sb = fake.sb;
  const host = document.createElement('div'); document.body.append(host);
  const cur = { host, fake, saves: [], charged: 0, appt: o.appointment === undefined ? { id: 'cita1', branchId: 'b1', serviceId: 's-resina', status: 'arrived' } : o.appointment, st: Object.assign(window.SmylProtocolChecklist.blank(), o.state || {}) };
  cur.opts = { patient: o.patient || 'pac1', tenant: 't1', canInventory: o.canInventory !== false, appointment: () => cur.appt, safety: () => ({ allergyText: 'Sin alergias' }),
    saveNote: (prefill, flags) => new Promise((ok) => cur.saves.push({ prefill, flags, done: () => ok({ noteId: flags.noteId, revision: 1 }) })), onChange: (s) => { cur.st = s; }, onCharged: () => { cur.charged++; } };
  cur.api = window.SmylProtocolChecklist.mount(host, Object.assign({}, cur.opts, { state: cur.st }));
  cur.q = (s) => host.querySelector(s); cur.text = () => host.textContent;
  cur.msg = () => host.querySelector('.pc-msg').textContent; cur.lines = () => [...host.querySelectorAll('.pc-details li')].map((e) => e.textContent);
  cur.chips = () => [...host.querySelectorAll('.pc-mat-chip')].map((e) => e.textContent.replace(/\\s+/g, ' ').trim());
  cur.svc = () => [...host.querySelectorAll('.pc-svc-chip')].map((e) => e.dataset.svcName + ' ✕');
  cur.openSvc = () => { const g = host.querySelector('.nt-svc-grid'); if (g.hidden) host.querySelector('.nt-svc-change').click(); if (host.querySelector('.pc-svc-picker').hidden) host.querySelector('.nt-svc-more').click(); };
  cur.notes = () => [...host.querySelectorAll('[data-kit-note]')].map((e) => e.textContent);
  cur.save = async () => { cur.q('.pc-draft').click(); await window.__wait(5); };
  cur.saved = async (ms) => { cur.q('.pc-draft').click(); await window.__wait(5); cur.saves[cur.saves.length - 1].done(); await window.__wait(ms || 60); };
  cur.addService = async (name) => {
    cur.openSvc(); await window.__wait(20);
    const b = [...host.querySelectorAll('.pc-svc-row')].find((x) => x.textContent.startsWith(name)); b.click(); await window.__wait(60);
    const done = host.querySelector('.nt-svc-done'); if (done && !done.hidden) { done.click(); await window.__wait(20); }
  };
  window.__cur = cur; return cur;
};
window.__remount = () => { const c = window.__cur, h = document.createElement('div'); document.body.append(h); window.SmylProtocolChecklist.mount(h, Object.assign({}, c.opts, { state: c.st })); return h; };
window.__wait = (ms) => new Promise((ok) => setTimeout(ok, ms || 30));
`;

async function withPage(width, fn, height = 844) {
  const browser = await chromium.launch(); const page = await browser.newPage({ viewport: { width, height } }); page.setDefaultTimeout(5000);
  try {
    await page.setContent('<div id="host"></div>');
    await page.addStyleTag({ content: read('smyl-dental-record.css') });
    await page.addScriptTag({ content: read('smyl-procedure-safety.js') });
    await page.addScriptTag({ content: read('smyl-tooth-map.js') });
    await page.addScriptTag({ content: read('smyl-consulta-plantillas.js') });
    await page.addScriptTag({ content: source });
    await page.addStyleTag({ content: read('smyl-protocol-checklist.css') });
    await page.addScriptTag({ content: FAKE });
    return await fn(page);
  } finally { await browser.close(); }
}

test('servicio de la cita: viene precargado «por confirmar», llena el kit sin marcar Material como hecho, y no guarda sin confirmarlo', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async () => {
    const c = window.__boot({ state: window.__ready() }), r = {}; await window.__wait(120);
    r.chips = c.svc(); r.svcState = c.q('[data-step=services]').dataset.state; r.svcDatum = c.q('[data-step=services] .pc-dat').textContent;
    r.matChips = c.chips(); r.matState = c.q('[data-step=materials]').dataset.state; r.matDatum = c.q('[data-step=materials] .pc-dat').textContent;
    r.notes = c.notes(); r.posts = c.fake.log.movements.length; r.charges = c.fake.log.charges.length;
    await c.save(); r.svcBlocked = [c.saves.length, c.msg(), document.activeElement === c.q('[data-step=services] .pc-accept'), c.q('.pc-missing').textContent]; c.q('[data-step=services] .pc-accept').click(); r.svcAfter = c.q('[data-step=services]').dataset.state;
    await c.save(); r.blockedSaves = c.saves.length; r.blockedMsg = c.msg(); r.materialsOpen = document.activeElement === c.q('[data-step=materials] .pc-accept'); r.blockedMissing = c.q('.pc-missing').textContent;
    c.q('[data-step=materials] .pc-accept').click(); r.afterConfirm = [c.q('[data-step=materials]').dataset.state];
    await c.save(); r.saves = c.saves.length; r.prefill = c.saves[0].prefill.did; r.chargesBeforeNote = c.fake.log.charges.length;
    c.saves[0].done(); await window.__wait(80);
    r.charges2 = c.fake.log.charges; r.movs = c.fake.log.movements.length; r.final = c.msg(); r.lines = c.lines();
    return r;
  }));
  assert.deepEqual(out.chips, ['Resina ✕']); assert.equal(out.svcState, 'proposed'); assert.equal(out.svcDatum, 'Tomado de la cita: Resina');
  assert.deepEqual(out.matChips, ['Resina A2 ×1 · del kit ✕', 'Guantes ×2 · del kit ✕']);
  assert.equal(out.matState, 'proposed', 'el material del kit no se marca hecho solo'); assert.match(out.matDatum, /^Del kit, por confirmar: /);
  assert.deepEqual(out.notes, ['Resina: Material del kit agregado: confírmalo en «Material»']);
  assert.equal(out.posts, 0); assert.equal(out.charges, 0, 'elegir servicio no deja ninguna cuenta');
  assert.deepEqual([out.svcBlocked[0], out.svcBlocked[2], out.svcAfter], [0, true, 'done'], 'el botón «Confirmar servicio» recibe el foco'); assert.match(out.svcBlocked[3], /^Falta: confirmar el servicio, /); assert.match(out.svcBlocked[1], /Confirma el servicio de la cita/);
  assert.equal(out.blockedSaves, 0, 'con material del kit sin confirmar no se abre el registro (se descontaría sin que el doctor lo viera)');
  assert.match(out.blockedMsg, /Confirma el material del kit/); assert.equal(out.materialsOpen, true, 'el botón de confirmar el material recibe el foco'); assert.match(out.blockedMissing, /^Falta: confirmar el material del kit/);
  assert.deepEqual(out.afterConfirm, ['done']);
  assert.equal(out.saves, 1); assert.equal(out.prefill, 'Restauración con resina · pieza 36. Sin anestesia. Observaciones: Resina clase I.\nServicios: Resina\nMateriales: Resina A2 ×1, Guantes ×2', 'el servicio «Resina» da el formato de resina aunque la nota fuera «Otro» tocada: el texto pasó a Observaciones');
  assert.equal(out.chargesBeforeNote, 0, 'la cuenta no se deja al abrir el registro, solo cuando la nota se guardó');
  assert.equal(out.charges2.length, 1); assert.deepEqual(out.charges2[0].p_service_ids, ['s-resina']); assert.equal(out.charges2[0].p_appointment_id, 'cita1'); assert.match(out.charges2[0].p_idempotency_key, /^[0-9a-f-]{36}$/);
  assert.equal(out.movs, 1); assert.equal(out.final, 'Nota guardada · Material descontado · Cuenta lista (1 servicio). Revisa y firma la nota en «Por terminar».'); assert.deepEqual(out.lines, ['Resina: Cuenta lista']);
});

test('agregar y quitar servicios suma y resta el kit; lo puesto a mano se queda; chips «del kit» / «kit + a mano» / «a mano»', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async () => {
    const c = window.__boot({ state: window.__ready(), appointment: { id: 'cita1', branchId: 'b1', serviceId: '', status: 'arrived' } }), r = {}; await window.__wait(30);
    r.empty = c.svc();
    await c.addService('Endodoncia'); r.endo = [c.svc(), c.chips()];
    await c.addService('Resina'); r.dos = [c.svc(), c.chips()];
    // A mano: un anestésico más.
    c.q('.pc-add-mat').click(); await window.__wait(60);
    c.q('[aria-label="Más Anestésico"]').click(); r.mano = c.chips();
    
    c.q('[aria-label="Quitar Endodoncia"]').click(); r.sinEndo = [c.svc(), c.chips()];
    c.q('[aria-label="Quitar Resina"]').click(); r.sinTodo = [c.svc(), c.chips(), c.q('[data-step=services]').dataset.state];
    r.sinOpen = c.q('[data-step=materials]').dataset.state;
    return r;
  }));
  assert.deepEqual(out.empty, []);
  assert.deepEqual(out.endo, [['Endodoncia ✕'], ['Guantes ×1 · del kit ✕', 'Anestésico ×2 · del kit ✕']]);
  assert.deepEqual(out.dos[0], ['Endodoncia ✕', 'Resina ✕']); assert.deepEqual(out.dos[1], ['Guantes ×3 · del kit ✕', 'Anestésico ×2 · del kit ✕', 'Resina A2 ×1 · del kit ✕']);
  assert.deepEqual(out.mano, ['Guantes ×3 · del kit ✕', 'Anestésico ×3 · kit + a mano ✕', 'Resina A2 ×1 · del kit ✕']);
  assert.deepEqual(out.sinEndo[1], ['Guantes ×2 · del kit ✕', 'Anestésico ×1 · a mano ✕', 'Resina A2 ×1 · del kit ✕'], 'solo se resta lo que puso el kit de Endodoncia; el anestésico a mano se queda');
  assert.deepEqual(out.sinEndo[0], ['Resina ✕']);
  assert.deepEqual(out.sinTodo, [[], ['Anestésico ×1 ✕'], 'todo']);
});

test('tope por existencia: pone lo que hay y dice «Solo hay N»; el insumo sin existencia no se agrega y se avisa', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async () => {
    const c = window.__boot({ state: window.__ready(), appointment: { id: 'cita1', branchId: 'b1', serviceId: '', status: 'arrived' } }), r = {}; await window.__wait(30);
    await c.addService('Resina');                         // guantes ×2 de los 3 que hay
    await c.addService('Blanqueamiento');                 // pide 5 guantes: solo queda 1
    r.mucho = [c.chips(), c.notes().filter((n) => /Solo hay/.test(n))];
    await c.addService('Sellador');                       // ionómero sin existencia
    r.agot = [c.chips(), c.notes().filter((n) => /Sin existencia/.test(n))];
    // Quitar el que topó resta solo lo que puso (1), no los 5 que pedía.
    c.q('[aria-label="Quitar Blanqueamiento"]').click(); r.quita = c.chips();
    return r;
  }));
  assert.deepEqual(out.mucho[0], ['Resina A2 ×1 · del kit ✕', 'Guantes ×3 · del kit ✕']);
  assert.deepEqual(out.mucho[1], ['Blanqueamiento: Solo hay 3 de Guantes (el kit pide 5)']);
  assert.deepEqual(out.agot[0], out.mucho[0], 'no se agrega un insumo sin existencia'); assert.deepEqual(out.agot[1], ['Sellador: Sin existencia: Ionómero']);
  assert.deepEqual(out.quita, ['Resina A2 ×1 · del kit ✕', 'Guantes ×2 · del kit ✕']);
});

test('sin acceso al kit (el servidor niega el inventario o el rol no puede consumirlo) y servicio sin kit: avisos claros que no bloquean', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async () => {
    const r = {};
    let c = window.__boot({ patient: 'a', state: window.__ready(), cfg: { snapshotError: Object.assign(new Error('No tienes permiso para consultar inventario.'), { code: '42501' }) } }); await window.__wait(100);
    r.negado = [c.notes(), c.chips(), c.q('[data-step=materials]').dataset.state];
    c = window.__boot({ patient: 'b', state: window.__ready(), canInventory: false }); await window.__wait(60);
    r.sinRol = [c.notes(), c.fake.log.rpc.length];
    c = window.__boot({ patient: 'c', state: window.__ready(), appointment: { id: 'cita1', branchId: 'b1', serviceId: '', status: 'arrived' } }); await window.__wait(30);
    await c.addService('Limpieza'); r.sinKit = [c.notes(), c.chips(), c.q('[data-step=services]').dataset.state];
    await c.save(); r.guardaSinKit = c.saves.length;
    return r;
  }));
  assert.deepEqual(out.negado, [['Resina: Sin acceso al kit; elige el material a mano'], [], 'todo']);
  assert.deepEqual(out.sinRol, [['Resina: Sin acceso al kit; elige el material a mano'], 0], 'sin permiso de consumo ni se consulta');
  assert.deepEqual(out.sinKit, [['Limpieza: Este servicio no tiene kit; agrégalo en Inventario'], [], 'done']); assert.equal(out.guardaSinKit, 1, 'no bloquea');
});

test('servicios: máximo 10 sin repetir, buscador sobre el catálogo activo y sin acceso al catálogo', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: 'x' + i, name: 'Servicio ' + String.fromCharCode(65 + i), active: true, en_consulta: true })).concat([{ id: 'off', name: 'Inactivo', active: false }]);
    const c = window.__boot({ canInventory: false, appointment: { id: 'cita1', branchId: 'b1', serviceId: '', status: 'arrived' }, cfg: { services: many } }), r = {}; await window.__wait(30);
    c.openSvc(); await window.__wait(30);
    const search = c.q('.pc-svc-picker input'); search.value = 'inact'; search.dispatchEvent(new Event('input', { bubbles: true })); r.inactivo = c.q('.pc-svc-picker').textContent;
    search.value = ''; search.dispatchEvent(new Event('input', { bubbles: true }));
    const primero = c.host.querySelector('.pc-svc-row'); primero.click(); primero.click();   // un segundo toque sobre el mismo botón no lo repite
    r.unaVez = c.svc().length;
    for (let i = 0; i < 12; i++) { const b = c.host.querySelector('.pc-svc-row'); if (b) b.click(); await window.__wait(5); }
    r.n = c.svc().length; r.ids = new Set(c.st.service.items.map((x) => x.id)).size; r.aviso = c.q('.pc-svc-picker').textContent.includes('Máximo 10');
    const d = window.__boot({ patient: 'z', canInventory: false, appointment: null, cfg: { tableError: { smyl_services: Object.assign(new Error('x'), { code: '42501' }) } } }); await window.__wait(30);
    d.openSvc(); await window.__wait(40); r.sinCatalogo = d.q('.pc-svc-picker').textContent;
    
    const e = window.__boot({ patient: 'v', canInventory: false, appointment: null, cfg: { services: [] } }); await window.__wait(30);
    e.openSvc(); await window.__wait(40); r.vacio = e.q('.pc-svc-picker').textContent;
    return r;
  }));
  assert.match(out.vacio, /No hay servicios visibles: sin acceso al catálogo o catálogo vacío/); assert.doesNotMatch(out.vacio, /activos/);
  assert.doesNotMatch(out.inactivo, /Inactivo/); assert.match(out.inactivo, /Ningún servicio coincide/);
  assert.equal(out.unaVez, 1); assert.equal(out.n, 10); assert.equal(out.ids, 10, 'sin repetidos'); assert.ok(out.aviso);
  assert.match(out.sinCatalogo, /Sin acceso al catálogo de servicios/);
});

test('fichas de servicio: salen solo los servicios activados en el catálogo (máx. 11), «Más servicios…» busca en todos y la pista solo se le muestra a la dueña', { skip }, async () => {
  const out = await withPage(1100, (page) => page.evaluate(async () => {
    const r = {};
    const mk = (n, on) => Array.from({ length: n }, (_, i) => ({ id: 'y' + i, name: 'Serv ' + String.fromCharCode(65 + i), active: true, en_consulta: i < on }));
    const nombres = (c) => [...c.host.querySelectorAll('.nt-svc-tile')].map((t) => t.querySelector('.nt-tile-n').textContent);
    // 14 activados: máximo 11 + «Más servicios…» al final.
    let c = window.__boot({ canInventory: false, appointment: null, cfg: { services: mk(14, 14) } }); await window.__wait(60);
    r.catorce = nombres(c);
    // 3 activados de 6: solo esos 3; el resto se encuentra en la búsqueda de «Más servicios…».
    c = window.__boot({ canInventory: false, appointment: null, cfg: { services: mk(6, 3) } }); await window.__wait(60);
    r.tres = nombres(c); c.q('.nt-svc-more').click(); await window.__wait(20); r.lista = [...c.host.querySelectorAll('.pc-svc-picker .pc-svc-row, .pc-svc-picker button')].map((b) => b.textContent).join('|');
    r.pistaConActivados = c.q('.nt-svc-msg').hidden;
    // El servicio de la cita sale primero y marcado aunque no esté activado para la consulta.
    c = window.__boot({ canInventory: false, appointment: { id: 'c1', branchId: 'b1', serviceId: 'y5', status: 'arrived' }, cfg: { services: mk(6, 2) } }); await window.__wait(60);
    c.q('.nt-svc-change').click(); await window.__wait(20); r.cita = nombres(c); r.citaMarcada = [...c.host.querySelectorAll('.nt-svc-tile[aria-pressed="true"] .nt-tile-n')].map((x) => x.textContent);
    // Ninguno activado: la cita + «Más servicios…» y la pista, solo para la dueña.
    window.miRolEquipo = 'dueño'; c = window.__boot({ canInventory: false, appointment: null, cfg: { services: mk(4, 0) } }); await window.__wait(60);
    r.ninguno = nombres(c); r.pistaDueña = [c.q('.nt-svc-msg').hidden, c.q('.nt-svc-msg').textContent];
    window.miRolEquipo = 'recepcion'; c = window.__boot({ canInventory: false, appointment: null, cfg: { services: mk(4, 0) } }); await window.__wait(60);
    r.pistaOtro = [c.q('.nt-svc-msg').hidden, c.q('.nt-svc-msg').textContent];
    // Base sin la columna: no hay botones del catálogo, solo «Más servicios…».
    c = window.__boot({ canInventory: false, appointment: null, cfg: { services: mk(4, 4).map((x) => { delete x.en_consulta; return x; }) } }); await window.__wait(60);
    r.sinColumna = nombres(c);
    return r;
  }));
  assert.deepEqual(out.catorce, ['Serv A', 'Serv B', 'Serv C', 'Serv D', 'Serv E', 'Serv F', 'Serv G', 'Serv H', 'Serv I', 'Serv J', 'Serv K', 'Más servicios…']);
  assert.deepEqual(out.tres, ['Serv A', 'Serv B', 'Serv C', 'Más servicios…']); assert.match(out.lista, /Serv F/, 'la búsqueda llega a servicios que no son botones'); assert.equal(out.pistaConActivados, true);
  assert.deepEqual(out.cita, ['Serv F', 'Serv A', 'Serv B', 'Más servicios…']); assert.deepEqual(out.citaMarcada, ['Serv F']);
  assert.deepEqual(out.ninguno, ['Más servicios…']); assert.deepEqual(out.pistaDueña, [false, 'Elige qué servicios salen aquí en Configuración › Servicios']);
  assert.equal(out.pistaOtro[0], true, 'sin permiso de administrar no se muestra la pista');
  assert.deepEqual(out.sinColumna, ['Más servicios…']);
});

test('fichas de servicio: alternan agregar/quitar por la misma ruta, aria-pressed, se pliegan en chips, el catálogo sin acceso lo dice y se congelan al firmar', { skip }, async () => {
  const out = await withPage(1100, (page) => page.evaluate(async () => {
    const svcs = Array.from({ length: 9 }, (_, i) => ({ id: 'x' + i, name: 'Servicio ' + String.fromCharCode(65 + i), active: true, en_consulta: i < 8, consulta_tipo: i === 0 ? 'resina' : null }));
    const c = window.__boot({ canInventory: false, appointment: { id: 'cita1', branchId: 'b1', serviceId: 'x3', status: 'arrived' }, cfg: { services: svcs } }), r = {}; await window.__wait(60);
    const tiles = () => [...c.host.querySelectorAll('.nt-svc-tile:not(.nt-svc-more)')];
    r.chipsInicial = c.svc(); r.gridOculta = c.q('.nt-svc-grid').hidden;           // el servicio de la cita ya viene elegido: fila compacta
    c.q('.nt-svc-change').click(); await window.__wait(20);
    r.abierta = !c.q('.nt-svc-grid').hidden; r.n = tiles().length; r.primero = tiles()[0].querySelector('.nt-tile-n').textContent; r.formatoA = tiles().find((t) => t.querySelector('.nt-tile-n').textContent === 'Servicio B').querySelector('.nt-tile-f').textContent; r.formatoResina = tiles().find((t) => t.querySelector('.nt-tile-n').textContent === 'Servicio A').querySelector('.nt-tile-f').textContent;
    r.mas = !!c.q('.nt-svc-more'); r.pressed0 = tiles().filter((t) => t.getAttribute('aria-pressed') === 'true').map((t) => t.querySelector('.nt-tile-n').textContent);
    tiles().find((t) => t.querySelector('.nt-tile-n').textContent === 'Servicio A').click(); await window.__wait(20);   // agrega (multi-selección)
    r.dos = c.st.service.items.map((x) => x.id);
    tiles().find((t) => t.querySelector('.nt-tile-n').textContent === 'Servicio D').click(); await window.__wait(20);   // quita
    r.uno = c.st.service.items.map((x) => x.id);
    c.q('.nt-svc-done').click(); await window.__wait(20); r.plegada = [c.q('.nt-svc-grid').hidden, c.svc()];
    // Congeladas: guardando, todas las fichas y chips quedan deshabilitadas.
    c.q('.nt-svc-change').click(); await window.__wait(20); await c.save(); r.congeladas = [...c.host.querySelectorAll('.nt-svc-tile, .nt-svc-chip, .nt-svc-change')].map((b) => b.disabled);
    return r;
  }));
  assert.deepEqual(out.chipsInicial, ['Servicio D ✕']); assert.equal(out.gridOculta, true); assert.equal(out.abierta, true);
  assert.equal(out.n, 8, 'solo los servicios activados para la consulta (8 de 9)'); assert.equal(out.primero, 'Servicio D', 'primero el servicio de la cita'); assert.equal(out.formatoA, 'Nota libre'); assert.equal(out.formatoResina, 'Resina'); assert.ok(out.mas);
  assert.deepEqual(out.pressed0, ['Servicio D']); assert.deepEqual(out.dos, ['x3', 'x0']); assert.deepEqual(out.uno, ['x0']); assert.deepEqual(out.plegada, [true, ['Servicio A ✕']]);
});

test('fichas de servicio: sin acceso al catálogo dice «Sin acceso al catálogo» y deja la ficha de la cita y «Más servicios…»', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async () => {
    const c = window.__boot({ canInventory: false, appointment: { id: 'cita1', branchId: 'b1', serviceId: 's-resina', status: 'arrived' }, state: Object.assign(window.SmylProtocolChecklist.blank(), { service: { items: [], seeded: true, proposed: false, kit: {} } }), cfg: { tableError: { smyl_services: Object.assign(new Error('x'), { code: '42501' }) } } });
    await window.__wait(60);
    const r = { msg: c.q('.nt-svc-msg').textContent, mas: !!c.q('.nt-svc-more'), fichas: c.host.querySelectorAll('.nt-svc-tile').length, hint: c.q('.nt-hint').hidden };
    r.altos = [...c.host.querySelectorAll('.nt-svc-tile')].map((b) => Math.round(b.getBoundingClientRect().height));
    return r;
  }));
  assert.match(out.msg, /Sin acceso al catálogo/); assert.ok(out.mas); assert.equal(out.hint, false, 'con la pista «Elige el servicio…»'); assert.ok(out.altos.every((h) => h >= 44), 'fichas de 44 px o más: ' + out.altos);
});

async function charged(page, cfg) {
  return page.evaluate(async (cfg) => {
    const c = window.__boot({ patient: 'amt' + Math.random(), canInventory: false, state: window.__ready({ service: window.__svcDone(['s-resina']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }), cfg });
    await c.saved(); return { msg: c.msg(), lines: c.lines() };
  }, cfg);
}

test('resultado por servicio: Cuenta lista, Ya tenía cargo, Cubierto, Cita sin costo, Falta precio; con varios servicios un resumen compacto', { skip }, async () => {
  await withPage(390, async (page) => {
    for (const [st, texto, linea] of [['created', 'Cuenta lista (1 servicio)', 'Resina: Cuenta lista'], ['exists', 'Ya tenía cargo', 'Resina: Ya tenía cargo'], ['covered', 'Cubierto por el presupuesto', 'Resina: Cubierto por el presupuesto'],
      ['no_charge', 'Cita sin costo', 'Resina: Cita sin costo'], ['no_price', 'Falta precio en el catálogo: regístralo en Cobros', 'Resina: Falta precio en el catálogo: regístralo en Cobros']]) {
      const o = await page.evaluate(async ([st]) => { const c = window.__boot({ patient: 'p' + st, canInventory: false, state: window.__ready({ service: window.__svcDone(['s-resina']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }), cfg: { chargeStatuses: { 's-resina': st } } });
        await c.saved(); return { msg: c.msg(), lines: c.lines(), n: c.fake.log.charges.length, charged: c.charged }; }, [st]);
      assert.equal(o.msg, 'Nota guardada · ' + texto + '. Revisa y firma la nota en «Por terminar».', st); assert.deepEqual(o.lines, [linea], st); assert.equal(o.n, 1); assert.ok(o.charged >= 1, 'el panel se entera para refrescar la fila');
      assert.doesNotMatch(o.msg + o.lines.join(''), /\$/, 'sin permiso de finanzas no hay importes (ni 0)');
    }
    const dos = await page.evaluate(async () => { const c = window.__boot({ patient: 'dos', canInventory: false, state: window.__ready({ service: window.__svcDone(['s-resina', 's-endo']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }) });
      await c.saved(); return { msg: c.msg(), lines: c.lines(), args: c.fake.log.charges.map((x) => x.p_service_ids) }; });
    assert.equal(dos.msg, 'Nota guardada · Cuenta lista (2 servicios). Revisa y firma la nota en «Por terminar».'); assert.deepEqual(dos.lines, ['Resina: Cuenta lista', 'Endodoncia: Cuenta lista']); assert.deepEqual(dos.args, [['s-resina', 's-endo']]);
  });
});

test('importes solo si el servidor los manda (permiso de finanzas); aviso si la cita ya tenía cargos capturados en Cobros', { skip }, async () => {
  await withPage(390, async (page) => {
    const o = await charged(page, { amounts: { 's-resina': 1160 }, manual: true });
    assert.deepEqual(o.lines, ['Resina: Cuenta lista · $1,160.00', 'La cita ya tenía cargos capturados en Cobros: revisa que no se repita']);
    const sin = await page.evaluate(async () => { const c = window.__boot({ patient: 'sin', canInventory: false, state: window.__ready({ service: window.__svcDone(['s-resina']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }), cfg: { manual: true } }); await c.saved(); return c.lines(); });
    assert.deepEqual(sin, ['Resina: Cuenta lista', 'La cita ya tenía cargos capturados en Cobros: revisa que no se repita']);
  });
});

test('errores de la cuenta: función no instalada (sin reintento), sin acceso, rechazo del servidor (14 días)', { skip }, async () => {
  await withPage(390, async (page) => {
    const casos = [
      [{ code: 'PGRST202', message: 'Could not find the function public.smyl_post_consulta_charges(p_appointment_id) in the schema cache' }, 'La cuenta automática aún no está activa; regístrala en Cobros'],
      [{ code: '42883', message: 'function smyl_post_consulta_charges(uuid, uuid[], uuid) does not exist' }, 'La cuenta automática aún no está activa; regístrala en Cobros'],
      [{ code: '42501', message: 'No tienes acceso a esta cita.' }, 'Sin acceso para dejar la cuenta'],
      [{ code: '23514', message: 'Sólo se dejan cargos en citas de los últimos 14 días y no posteriores a hoy.' }, 'Sólo se dejan cargos en citas de los últimos 14 días y no posteriores a hoy.']];
    for (const [error, texto] of casos) {
      const o = await page.evaluate(async ([error]) => { const c = window.__boot({ patient: 'e' + error.code, canInventory: false, state: window.__ready({ service: window.__svcDone(['s-resina']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }), cfg: { chargeFail: { left: 9, error: Object.assign(new Error(error.message), error) } } });
        await c.saved(); return { msg: c.msg(), n: c.fake.log.charges.length, retry: !!c.q('[data-pc-retry-charge]') && !c.q('[data-pc-retry-charge]').offsetParent }; }, [error]);
      assert.equal(o.msg, 'Nota guardada · ' + texto + '. Revisa y firma la nota en «Por terminar».', error.code); assert.equal(o.n, 1, 'una sola llamada: sin reintento automático');
    }
    // La función no instalada no deja botón de reintento: la tarjeta termina y la nota queda guardada.
    const o = await page.evaluate(async () => { const c = window.__boot({ patient: 'f', canInventory: false, state: window.__ready({ service: window.__svcDone(['s-resina']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }), cfg: { chargeFail: { left: 9, error: Object.assign(new Error('x'), { code: 'PGRST202' }) } } });
      await c.saved(); return { retryVisible: [...c.host.querySelectorAll('[data-pc-retry-charge]')].some((b) => b.offsetParent), retryBox: c.q('.pc-retry').hidden, saveHidden: c.q('.pc-save').offsetParent === null }; });
    assert.deepEqual(o, { retryVisible: false, retryBox: true, saveHidden: false });
  });
});

test('cita no atendida o sin cita: no se llama nada y se dice dónde registrar la cuenta', { skip }, async () => {
  await withPage(390, async (page) => {
    const base = { canInventory: false, state: null };
    const res = [];
    for (const [k, appt] of [['confirmada', { id: 'cita1', branchId: 'b1', serviceId: 's-resina', status: 'confirmed' }], ['cancelada', { id: 'cita1', branchId: 'b1', serviceId: 's-resina', status: 'cancelled' }], ['sin', null], ['vieja', { id: 'cita1', branchId: 'b1', serviceId: 's-resina' }]]) {
      res.push(await page.evaluate(async ([k, appt]) => { const c = window.__boot({ patient: k, canInventory: false, appointment: appt, state: window.__ready({ service: window.__svcDone(['s-resina']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }) });
        await c.saved(); return { k, msg: c.msg(), n: c.fake.log.charges.length, rpc: c.fake.log.rpc.length }; }, [k, appt]));
    }
    for (const o of res) { assert.equal(o.msg, 'Nota guardada · Sin cita atendida: la cuenta se registra en Cobros. Revisa y firma la nota en «Por terminar».', o.k); assert.equal(o.n, 0, o.k); }
    const sinServicio = await page.evaluate(async () => { const c = window.__boot({ patient: 'ss', canInventory: false, appointment: { id: 'cita1', branchId: 'b1', serviceId: '', status: 'arrived' }, state: window.__ready({ materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }) });
      await c.saved(); return { msg: c.msg(), n: c.fake.log.charges.length }; });
    assert.match(sinServicio.msg, /Sin servicio elegido: la cuenta se registra en Cobros/); assert.equal(sinServicio.n, 0);
  });
});

test('error de red: «No se pudo confirmar la cuenta: reintentar»; el reintento usa la MISMA clave y nunca hay dos llamadas a la vez', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async () => {
    const c = window.__boot({ canInventory: false, state: window.__ready({ service: window.__svcDone(['s-resina']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }), cfg: { chargeFail: { left: 1 }, chargeDelay: 60 } }), r = {};
    await c.saved(20); r.durante = c.q('.pc-retry').textContent; await window.__wait(120);
    r.err = c.q('.pc-retry').textContent; r.btn = c.q('[data-pc-retry-charge]').hidden; r.locked = c.q('.pc-save').offsetParent === null; r.keyState = c.st.charge.key; r.n1 = c.fake.log.charges.length;
    c.q('[data-pc-retry-charge]').click(); c.q('[data-pc-retry-charge]').click(); c.q('[data-pc-retry-charge]').click(); await window.__wait(200);
    r.n2 = c.fake.log.charges.length; r.keys = c.fake.log.charges.map((x) => x.p_idempotency_key); r.max = c.fake.log.maxInflight; r.final = c.msg(); r.savesTotal = c.saves.length;
    return r;
  }));
  assert.match(out.durante, /Dejando lista la cuenta/); assert.match(out.err, /No se pudo confirmar la cuenta: reintentar/); assert.equal(out.btn, false); assert.equal(out.locked, true, 'la nota no se puede volver a guardar');
  assert.equal(out.n1, 1); assert.equal(out.n2, 2, 'tres toques seguidos = una sola llamada nueva'); assert.equal(out.keys[0], out.keys[1], 'misma clave'); assert.equal(out.keys[0], out.keyState, 'la clave vive en el estado persistente');
  assert.equal(out.max, 1, 'nunca dos llamadas simultáneas'); assert.equal(out.final, 'Nota guardada · Cuenta lista (1 servicio). Revisa y firma la nota en «Por terminar».'); assert.equal(out.savesTotal, 1);
});

test('error reintentable persistente: «Cerrar sin la cuenta» (apagado mientras corre) termina la tarjeta y el resumen lo dice', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async () => {
    const c = window.__boot({ canInventory: false, state: window.__ready({ service: window.__svcDone(['s-resina']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }), cfg: { chargeFail: { left: 99, error: Object.assign(new Error('JWT expired'), { code: 'PGRST301' }) }, chargeDelay: 60 } }), r = {};
    c.q('.pc-draft').click(); await window.__wait(5); c.saves[0].done(); await window.__wait(20);
    r.corriendo = [...c.host.querySelectorAll('.pc-retry button')].find((b) => b.textContent === 'Cerrar sin la cuenta').disabled; await window.__wait(120);
    r.atascada = [c.q('[data-pc-retry-charge]').hidden, c.q('.pc-retry').hidden];
    c.q('[data-pc-retry-charge]').click(); await window.__wait(150); r.n = c.fake.log.charges.length;
    [...c.host.querySelectorAll('.pc-retry button')].find((b) => b.textContent === 'Cerrar sin la cuenta').click(); await window.__wait(20);
    r.msg = c.msg(); r.retry = c.q('.pc-retry').hidden; r.saveShown = c.q('.pc-save').offsetParent !== null; return r;
  }));
  assert.equal(out.corriendo, true); assert.deepEqual(out.atascada, [false, false]); assert.equal(out.n, 2);
  assert.equal(out.msg, 'Nota guardada · No se pudo confirmar la cuenta: revisa Cobros antes de registrarla a mano. Revisa y firma la nota en «Por terminar».'); assert.equal(out.retry, true);
});

test('servicio de la cita sin confirmar: no se llama la cuenta (defensa) y la cita se fija al pulsar «Revisar y guardar»', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async () => {
    const r = {};
    // Defensa: el estado llega con el servicio sin confirmar directo a afterSaved.
    let c = window.__boot({ patient: 'd', canInventory: false, state: window.__ready({ service: Object.assign(window.__svcDone(['s-resina']), { proposed: true }), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }) });
    await c.api.afterSaved(); await window.__wait(30); r.def = [c.fake.log.charges.length, c.msg()];
    // La cita cambia entre pulsar el botón y guardar la nota: se cobra la de la nota.
    c = window.__boot({ patient: 'e', canInventory: false, state: window.__ready({ service: window.__svcDone(['s-resina']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }) });
    c.q('.pc-draft').click(); await window.__wait(5); c.appt = { id: 'otra', branchId: 'b1', serviceId: 's-resina', status: 'arrived' }; c.saves[0].done(); await window.__wait(60);
    r.fija = c.fake.log.charges.map((x) => x.p_appointment_id); return r;
  }));
  assert.equal(out.def[0], 0); assert.match(out.def[1], /Servicio sin confirmar: la cuenta se registra en Cobros/); assert.deepEqual(out.fija, ['cita1']);
});

test('la ficha vuelve a montar la tarjeta a mitad de la llamada: una sola llamada y ambas vistas terminan con el mismo resultado', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async () => {
    const c = window.__boot({ canInventory: false, state: window.__ready({ service: window.__svcDone(['s-resina']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }), cfg: { chargeDelay: 150 } }), r = {};
    c.q('.pc-draft').click(); await window.__wait(5); c.saves[0].done(); await window.__wait(30);
    const h2 = window.__remount(); r.mientras = h2.querySelector('.pc-retry').textContent; await window.__wait(300);
    r.n = c.fake.log.charges.length; r.nuevo = h2.querySelector('.pc-msg').textContent; r.viejo = c.msg(); r.retryNuevo = h2.querySelector('.pc-retry').hidden;
    return r;
  }));
  assert.match(out.mientras, /Dejando lista la cuenta/); assert.equal(out.n, 1);
  assert.match(out.nuevo, /Cuenta lista \(1 servicio\)/); assert.match(out.viejo, /Cuenta lista \(1 servicio\)/); assert.equal(out.retryNuevo, true);
  // También si la vista nueva se monta ANTES de que la nota avise que se guardó.
  const antes = await withPage(390, (page) => page.evaluate(async () => {
    const c = window.__boot({ canInventory: false, state: window.__ready({ service: window.__svcDone(['s-resina']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }), cfg: { chargeDelay: 100 } });
    c.q('.pc-draft').click(); await window.__wait(5); const h2 = window.__remount(); c.saves[0].done(); await window.__wait(250);
    return { n: c.fake.log.charges.length, nuevo: h2.querySelector('.pc-msg').textContent };
  }));
  assert.equal(antes.n, 1); assert.match(antes.nuevo, /Cuenta lista/);
});

test('el descuento y la cuenta son independientes: si uno falla el otro sigue, y el resumen final junta los dos', { skip }, async () => {
  await withPage(390, async (page) => {
    // 1) El descuento falla, la cuenta sí se deja.
    const a = await page.evaluate(async () => {
      const m = Object.assign(window.SmylProtocolChecklist.blank().materials, { items: [{ item_id: 'resina', name: 'Resina A2', unit: 'j', qty: 1, cap: 14, location_id: 'L1' }], location: 'L1' });
      const c = window.__boot({ patient: 'a', state: window.__ready({ service: window.__svcDone(['s-resina']), materials: m }), cfg: { failPost: { left: 1 } } }), r = {};
      await c.saved(80); r.head = c.q('.pc-retry').textContent; r.matBoxHidden = c.q('.pc-retry-box').hidden; r.cuenta = c.fake.log.charges.length; r.msg = c.msg();
      c.q('.pc-retry .pc-primary').click(); await window.__wait(80);
      r.final = c.msg(); r.cuentas = c.fake.log.charges.length; r.movs = c.fake.log.movements.length; return r;
    });
    assert.match(a.head, /La nota se guardó\. Cuenta lista\./); assert.match(a.head, /El material no se pudo descontar/); assert.equal(a.matBoxHidden, false); assert.equal(a.cuenta, 1); assert.equal(a.msg, '');
    assert.equal(a.final, 'Nota guardada · Material descontado · Cuenta lista (1 servicio). Revisa y firma la nota en «Por terminar».'); assert.equal(a.cuentas, 1, 'reintentar el descuento no vuelve a llamar la cuenta'); assert.equal(a.movs, 1);
    // 2) El descuento sale, la cuenta falla por la red.
    const b = await page.evaluate(async () => {
      const m = Object.assign(window.SmylProtocolChecklist.blank().materials, { items: [{ item_id: 'resina', name: 'Resina A2', unit: 'j', qty: 1, cap: 14, location_id: 'L1' }], location: 'L1' });
      const c = window.__boot({ patient: 'b', state: window.__ready({ service: window.__svcDone(['s-resina']), materials: m }), cfg: { chargeFail: { left: 1 } } }), r = {};
      await c.saved(80); r.head = c.q('.pc-retry').textContent; r.chgShown = !c.q('[data-pc-retry-charge]').hidden; r.movs = c.fake.log.movements.length;
      c.q('[data-pc-retry-charge]').click(); await window.__wait(80);
      r.final = c.msg(); r.cuentas = c.fake.log.charges.length; r.movs2 = c.fake.log.movements.length; return r;
    });
    assert.match(b.head, /La nota se guardó\. Material descontado\./); assert.match(b.head, /No se pudo confirmar la cuenta: reintentar/); assert.ok(b.chgShown); assert.equal(b.movs, 1);
    assert.equal(b.final, 'Nota guardada · Material descontado · Cuenta lista (1 servicio). Revisa y firma la nota en «Por terminar».'); assert.equal(b.cuentas, 2); assert.equal(b.movs2, 1, 'reintentar la cuenta no vuelve a descontar');
  });
});

test('revisión estática: textContent, sin SQL nuevo, copias idénticas y versiones al día', () => {
  const js = read('smyl-protocol-checklist.js');
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|outerHTML|localStorage|sessionStorage/);
  assert.equal((js.match(/call\('smyl_post_consulta_charges'/g) || []).length, 1, 'una sola llamada en el código');
  assert.match(js, /smyl_service_materials/); assert.match(js, /from\('smyl_services'\)/);
  const p360 = read('smyl-patient-360.js'), co = read('smyl-consultorio.js');
  assert.match(p360, /serviceId:r\.service_id\|\|'',status:r\.status\|\|''/); assert.match(co, /serviceId: cur\.service_id \|\| '', status: cur\.status \|\| ''/); assert.match(co, /onCharged: function \(\) \{ scheduleRefresh\(dr\.id\); \}/);
  for (const f of ['smyl-protocol-checklist.js', 'smyl-protocol-checklist.css', 'smyl-patient-360.js', 'smyl-consultorio.js', 'app.html', 'sw.js']) assert.equal(read(f), read('mobile/www/' + f), f);
  for (const f of ['app.html', 'sw.js']) { const t = read(f); assertAssetVersionAtLeast(t, 'smyl-protocol-checklist.js', 5); assertAssetVersionAtLeast(t, 'smyl-protocol-checklist.css', 4); assertAssetVersionAtLeast(t, 'smyl-patient-360.js', 66); assertAssetVersionAtLeast(t, 'smyl-consultorio.js', 20); }
  assert.match(read('sw.js'), /-mi-consulta-hoy-v1-protocolo-servicio-cuenta-v1(?:-[a-z0-9]+)*';/);
});
