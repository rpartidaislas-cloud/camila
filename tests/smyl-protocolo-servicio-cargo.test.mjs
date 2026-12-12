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
  ia_tardia_tras_sin_material: () => { mutate('aiLoc(sid) === loc && !frozen() && !st.materials.na && !disposed', 'aiLoc(sid) === loc && !disposed'); mutate("o.items = []; aiState = {}; kitPurge();", 'o.items = []; kitPurge();'); },
  prefill_sin_servicios: () => mutate("if (svcs) did += '\\nServicios: ' + svcs;", ''),
  servicios_repetidos: () => mutate('|| inSvc(row.id)) return;', ') return;'),
  firma_no_pasa_al_cierre: () => mutate('view = 3; viewTouched = true;\n      signErr = \'\'; signOpen = true;', 'signErr = \'\'; signOpen = true;'),
  etapa_inicial_fija: () => mutate('if (!view) view = cur < 0 ? 3 : cur + 1;', 'if (!view) view = 1;'),
  siguiente_no_avanza: () => mutate('if (n < 3) setView(n + 1, true); else openSign();', 'if (n < 3) setView(n, true); else openSign();'),
  ir_a_no_abre_etapa: () => mutate("setView(key === 'services' ? 1 : key === 'materials' ? 3 : 2, false);", ''),
  firmar_no_abre_firma: () => mutate("if (n < 4) setView(n, true); else openSign();", 'if (n < 4) setView(n, true);'),
  plegada_no_abre: () => mutate("if (view !== n && !locked()) setView(n, true); });", "});"),
  // Parte del plan de la cita (Fase 6).
  plan_ejecucion_con_casilla_desmarcada: () => mutate('var sendsPlan = planWanted() && !st.plan.linked;', 'var sendsPlan = !!plan && !st.plan.linked;'),
  plan_promete_con_nota_guardada: () => mutate('function planWanted() { return !!plan && (st.plan.linked || (!st.plan.off && !noteSaved())); }', 'function planWanted() { return !!plan && (st.plan.linked || !st.plan.off); }'),
  plan_ejecucion_en_cada_guardado: () => mutate('var sendsPlan = planWanted() && !st.plan.linked;', 'var sendsPlan = planWanted();'),
  plan_siembra_pisa_la_pieza: () => mutate("if (plan.teeth.length && !str(st.site.tooth).trim() && !(pd && pd.site === 'scope')) {", "if (plan.teeth.length && !(pd && pd.site === 'scope')) {"),
  plan_casilla_editable_tras_ligar: () => mutate('els.planCb.disabled = signBusy || saved || locked();', 'els.planCb.disabled = signBusy;'),
  plan_hoja_de_firma_sin_texto: () => mutate("els.sumPlan.textContent = pw ?", "els.sumPlan.textContent = false ?"),
  plan_sin_permiso_como_error: () => mutate("if (isNoAccess(e) || code === 'PGRST202'", "if (code === 'PGRST202'"),
  plan_siembra_sin_marcar_propuesta: () => mutate("st.site.tooth = tx; st.site.confirmed = false; st.site.at = null; st.site.proposed = true;", "st.site.tooth = tx; st.site.confirmed = false; st.site.at = null; st.site.proposed = false;")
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
    let rows = name === 'smyl_services' ? cfg.services : name === 'smyl_service_categories' ? (cfg.categories || []) : name === 'smyl_service_materials' ? kitRows : name === 'smyl_inventory_locations' ? cfg.locations : name === 'smyl_inventory_items' ? cfg.items.map((i) => ({ id: i.id, name: i.name, track_lot: false })) : [];
    const q = { select: () => q, eq: (c, v) => { rows = rows.filter((r) => !(c in r) || r[c] === v); return q; },
      then: (ok, ko) => Promise.resolve(cfg.tableError && cfg.tableError[name] ? { data: null, error: cfg.tableError[name] } : { data: rows, error: null }).then(ok, ko) };
    return q;
  };
  const rpcs = {
    smyl_inventory_snapshot: () => cfg.snapshotError ? { error: cfg.snapshotError } : { data: cfg.items.map((i) => ({ item_id: i.id, item_name: i.name, unit: i.unit, on_hand: on[i.id], usable_on_hand: on[i.id] })) },
    smyl_inventory_lot_stock: () => ({ data: [] }),
    smyl_inventory_operation_status: (a) => ({ data: { found: log.movements.some((m) => m.key === a.p_idempotency_key) } }),
    smyl_declare_no_material: () => ({ data: { ok: true } }),
    smyl_service_material_usual: (a) => cfg.usualError ? { error: cfg.usualError } : { data: ((cfg.usual || {})[a.p_service_id]) || [] },
    smyl_save_treatment_kit: () => cfg.saveKitError ? { error: cfg.saveKitError } : { data: { ok: true } },
    smyl_sign_clinical_note: () => ({ data: { ok: true } }),
    smyl_appointment_procedure: () => cfg.planError ? { error: cfg.planError } : { data: cfg.plan === undefined ? null : cfg.plan },
    smyl_post_inventory_movement: (a) => {
      const hit = log.movements.find((m) => m.key === a.p_idempotency_key); if (hit) return { data: hit.id };
      for (const ln of a.p_lines) if (on[ln.item_id] < ln.quantity) return { error: err('Existencia insuficiente en la ubicación y lote seleccionados.', '23514') };
      for (const ln of a.p_lines) on[ln.item_id] -= ln.quantity;
      log.movements.push({ id: a.p_id, key: a.p_idempotency_key }); return { data: a.p_id };
    }
  };
  const sb = { from: table, functions: cfg.noFunctions ? undefined : { invoke: async (name, opts) => {
    log.invokes = log.invokes || []; log.invokes.push([name, JSON.parse(JSON.stringify(opts))]);
    if (cfg.aiDelay) await sleep(cfg.aiDelay);
    const a = typeof cfg.ai === 'function' ? cfg.ai(opts) : cfg.ai;
    if (a && a.throw) throw a.throw; if (a && a.httpError) return { data: null, error: a.httpError };
    return { data: a === undefined ? null : a, error: null };
  } }, rpc: async (name, args) => {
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
  cur.opts = { patient: o.patient || 'pac1', tenant: 't1', canInventory: o.canInventory !== false, canManageInventory: !!o.canManageInventory, appointment: () => cur.appt, safety: () => ({ allergyText: 'Sin alergias' }),
    planItem: o.planItem, saveNote: (prefill, flags, opts) => new Promise((ok) => cur.saves.push({ prefill, flags, opts, done: () => ok({ noteId: flags.noteId, revision: 1 }) })), onChange: (s) => { cur.st = s; }, onCharged: () => { cur.charged++; } };
  cur.api = window.SmylProtocolChecklist.mount(host, Object.assign({}, cur.opts, { state: cur.st }));
  cur.q = (s) => host.querySelector(s); cur.text = () => host.textContent;
  cur.msg = () => host.querySelector('.pc-msg').textContent; cur.lines = () => [...host.querySelectorAll('.pc-details li')].map((e) => e.textContent);
  cur.chips = () => [...host.querySelectorAll('.pc-mat-chip')].map((e) => e.textContent.replace(/\\s+/g, ' ').trim());
  cur.svc = () => [...host.querySelectorAll('.pc-svc-chip')].map((e) => e.dataset.svcName + ' ✕');
  cur.openSvc = () => { if (host.querySelector('.nt-svc-browser').hidden) host.querySelector('.nt-svc-change').click(); };
  cur.notes = () => [...host.querySelectorAll('[data-kit-note]')].map((e) => e.textContent);
  // La cuenta y el descuento corren al FIRMAR (el borrador solo guarda la nota): seguridad en «Antes» → «Firmar nota» → (revisión, si la hay) → «Firmar». Si algo falta por confirmar, «Firmar nota» avisa y no abre la firma.
  const tick = (cb) => { if (cb && !cb.checked && !cb.disabled) { cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); } };
  cur.confirmSafety = () => tick(cur.q('.nt-safety input[type=checkbox]'));
  cur.sign = () => { cur.confirmSafety(); cur.q('.pc-save').click(); if (cur.q('.nt-sign').hidden) return; const rv = cur.q('.nt-sign .nt-check:not([hidden]) input[type=checkbox]'); tick(rv); cur.q('.pc-sign-go').click(); };
  cur.save = async () => { cur.sign(); await window.__wait(5); };
  cur.saved = async (ms) => { cur.sign(); await window.__wait(5); cur.saves[cur.saves.length - 1].done(); await window.__wait(ms || 60); };
  cur.addService = async (name) => {
    cur.openSvc(); await window.__wait(20);
    host.querySelector('.nt-svc-tab-s').click(); const q = host.querySelector('.nt-svc-q'); q.value = name; q.dispatchEvent(new Event('input', { bubbles: true }));   // la búsqueda llega a todas las categorías
    const b = [...host.querySelectorAll('.nt-svc-opt')].find((x) => x.querySelector('.nt-opt-n').textContent === name); b.click(); await window.__wait(60);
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
    await page.addScriptTag({ content: read('smyl-service-catalog-model.js') });
    await page.addScriptTag({ content: read('smyl-procedure-safety.js') });
    await page.addScriptTag({ content: read('smyl-tooth-map.js') });
    await page.addScriptTag({ content: read('smyl-consulta-plantillas.js') });
    await page.addScriptTag({ content: source });
    await page.addStyleTag({ content: read('smyl-protocol-checklist.css') });
    await page.addScriptTag({ content: FAKE });
    return await fn(page);
  } finally { await browser.close(); }
}

test('servicio de la cita: llega elegido (sin «Confirmar servicio»), llena el kit sin marcar Material como hecho, y no guarda sin confirmar el kit', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async () => {
    const c = window.__boot({ state: window.__ready({ proc: Object.assign(window.SmylProtocolChecklist.blank().proc, { surfaces: ['O'] }) }) }), r = {}; await window.__wait(120);
    r.chips = c.svc(); r.svcState = c.q('[data-step=services]').dataset.state; r.svcDatum = c.q('[data-step=services] .pc-dat').textContent;
    r.matChips = c.chips(); r.matState = c.q('[data-step=materials]').dataset.state; r.matDatum = c.q('[data-step=materials] .pc-dat').textContent;
    r.notes = c.notes(); r.posts = c.fake.log.movements.length; r.charges = c.fake.log.charges.length;
    r.svcAccept = [c.q('[data-step=services] .pc-accept').hidden, c.q('.pc-missing').textContent, c.api.state().service.proposed, c.api.state().service.seeded];
    await c.save(); r.blockedSaves = c.saves.length; r.blockedMsg = c.msg(); r.materialsOpen = document.activeElement === c.q('[data-step=materials] .pc-accept'); r.blockedMissing = c.q('.pc-missing').textContent;
    c.q('[data-step=materials] .pc-accept').click(); r.afterConfirm = [c.q('[data-step=materials]').dataset.state];
    await c.save(); r.saves = c.saves.length; r.prefill = c.saves[0].prefill.did; r.chargesBeforeNote = c.fake.log.charges.length;
    c.saves[0].done(); await window.__wait(80);
    r.charges2 = c.fake.log.charges; r.movs = c.fake.log.movements.length; r.final = c.msg(); r.lines = c.lines();
    return r;
  }));
  assert.deepEqual(out.chips, ['Resina ✕']); assert.equal(out.svcState, 'done', 'el servicio de la cita ya está elegido'); assert.equal(out.svcDatum, '', 'sin «Tomado de la cita»');
  assert.deepEqual(out.matChips, ['Resina A2 ×1 · del kit ✕', 'Guantes ×2 · del kit ✕']);
  assert.equal(out.matState, 'proposed', 'el material del kit no se marca hecho solo'); assert.match(out.matDatum, /^Del kit, por confirmar: /);
  assert.deepEqual(out.notes, ['Resina: Material del kit agregado: confírmalo en «Material»']);
  assert.equal(out.posts, 0); assert.equal(out.charges, 0, 'elegir servicio no deja ninguna cuenta');
  assert.equal(out.svcAccept[0], true, 'no hay «Confirmar servicio»'); assert.doesNotMatch(out.svcAccept[1], /confirmar el servicio/); assert.deepEqual([out.svcAccept[2], out.svcAccept[3]], [false, true], 'el servicio de la cita se toma una vez y no queda por confirmar');
  assert.equal(out.blockedSaves, 0, 'con material del kit sin confirmar no se abre el registro (se descontaría sin que el doctor lo viera)');
  assert.match(out.blockedMsg, /Confirma el material del kit/); assert.equal(out.materialsOpen, true, 'el botón de confirmar el material recibe el foco'); assert.match(out.blockedMissing, /^Falta \d: confirmar el material del kit/);
  assert.deepEqual(out.afterConfirm, ['done']);
  assert.equal(out.saves, 1); assert.equal(out.prefill, 'Restauración con resina · pieza 36 caras O. Sin anestesia. Observaciones: Resina clase I.\nServicios: Resina\nMateriales: Resina A2 ×1, Guantes ×2', 'el servicio «Resina» da el formato de resina aunque la nota fuera «Otro» tocada: el texto pasó a Observaciones');
  assert.equal(out.chargesBeforeNote, 0, 'la cuenta no se deja al abrir el registro, solo cuando la nota se guardó');
  assert.equal(out.charges2.length, 1); assert.deepEqual(out.charges2[0].p_service_ids, ['s-resina']); assert.equal(out.charges2[0].p_appointment_id, 'cita1'); assert.match(out.charges2[0].p_idempotency_key, /^[0-9a-f-]{36}$/);
  assert.equal(out.movs, 1); assert.equal(out.final, 'Nota firmada · Material descontado · Cuenta lista (1 servicio).'); assert.deepEqual(out.lines, ['Resina: Cuenta lista']);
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
    r.sinRol = [c.notes(), c.fake.log.rpc.filter((x) => x[0] !== 'smyl_list_treatments' && x[0] !== 'smyl_consulta_tooth_evidence').length];
    c = window.__boot({ patient: 'c', state: window.__ready(), appointment: { id: 'cita1', branchId: 'b1', serviceId: '', status: 'arrived' } }); await window.__wait(30);
    await c.addService('Limpieza'); r.sinKit = [c.notes(), c.chips(), c.q('[data-step=services]').dataset.state];
    await c.save(); r.guardaSinKit = c.saves.length;
    return r;
  }));
  assert.deepEqual(out.negado, [['Resina: Sin acceso al kit; elige el material a mano'], [], 'todo']);
  assert.deepEqual(out.sinRol, [['Resina: Sin acceso al kit; elige el material a mano'], 0], 'sin permiso de consumo ni se consulta');
  assert.deepEqual(out.sinKit, [['Limpieza: Este servicio no tiene kit; agrégalo en Inventario'], [], 'done']); assert.equal(out.guardaSinKit, 1, 'no bloquea');
});

test('servicios: máximo 10, tocar de nuevo quita, buscador sobre el catálogo activo y sin acceso al catálogo', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: 'x' + i, name: 'Servicio ' + String.fromCharCode(65 + i), active: true, en_consulta: true })).concat([{ id: 'off', name: 'Inactivo', active: false }]);
    const c = window.__boot({ canInventory: false, appointment: { id: 'cita1', branchId: 'b1', serviceId: '', status: 'arrived' }, cfg: { services: many } }), r = {}; await window.__wait(30);
    c.openSvc(); await window.__wait(30);
    c.q('.nt-svc-tab-s').click(); await window.__wait(10);
    const search = c.q('.nt-svc-q'); search.value = 'inact'; search.dispatchEvent(new Event('input', { bubbles: true })); r.inactivo = c.q('.nt-svc-browser').textContent;
    search.value = 'servicio b'; search.dispatchEvent(new Event('input', { bubbles: true })); r.busca = [...c.host.querySelectorAll('.nt-svc-opt .nt-opt-n')].map((e) => e.textContent);
    c.q('.nt-svc-tab[data-tab="fav"]').click(); await window.__wait(10);
    c.host.querySelector('.nt-svc-opt').click(); r.uno = c.svc().length; c.q('.nt-svc-change').click(); await window.__wait(10);
    c.host.querySelector('.nt-svc-opt').click(); r.quito = c.svc().length;   // un segundo toque sobre el mismo renglón lo quita
    for (let i = 0; i < 12; i++) { const b = c.host.querySelector('.nt-svc-opt[aria-pressed="false"]'); if (b) b.click(); await window.__wait(5); if (c.q('.nt-svc-change') && !c.q('.nt-svc-change').hidden) c.q('.nt-svc-change').click(); }
    r.n = c.svc().length; r.ids = new Set(c.st.service.items.map((x) => x.id)).size; r.aviso = c.q('.nt-svc-browser').textContent.includes('Máximo 10');
    const d = window.__boot({ patient: 'z', canInventory: false, appointment: null, cfg: { tableError: { smyl_services: Object.assign(new Error('x'), { code: '42501' }) } } }); await window.__wait(40); d.openSvc(); await window.__wait(20);
    r.sinCatalogo = d.q('.nt-svc-msg').textContent + '|' + d.host.querySelectorAll('.nt-svc-tab').length;
    const e = window.__boot({ patient: 'v', canInventory: false, appointment: null, cfg: { services: [] } }); await window.__wait(40); e.openSvc(); await window.__wait(20);
    r.vacio = e.q('.nt-svc-msg').textContent;
    return r;
  }));
  assert.match(out.vacio, /El catálogo no tiene servicios activos/);
  assert.doesNotMatch(out.inactivo, /Inactivo/); assert.match(out.inactivo, /Ningún servicio coincide/); assert.deepEqual(out.busca, ['Servicio B']);
  assert.equal(out.uno, 1); assert.equal(out.quito, 0); assert.equal(out.n, 10); assert.equal(out.ids, 10, 'sin repetidos'); assert.ok(out.aviso);
  assert.equal(out.sinCatalogo, 'Sin acceso al catálogo|0');
});

test('pestañas de categoría: «★ Frecuentes» solo si hay marcados, categorías vacías ocultas, categoría desconocida en «Otros», búsqueda entre categorías, la cita marcada', { skip }, async () => {
  const out = await withPage(1100, (page) => page.evaluate(async () => {
    const r = {};
    const S = (id, name, category, on, tipo) => ({ id, name, category, active: true, en_consulta: on, consulta_tipo: tipo || null });
    const base = [S('a', 'Limpieza dental', 'preventive', true, 'limpieza'), S('b', 'Aplicación de flúor', 'preventive', false), S('c', 'Resina clase II', 'restorative', true, 'resina'), S('d', 'Servicio raro', 'inventada', false), S('e', 'Sin categoría', null, false), S('f', 'Inactivo', 'surgery', false)];
    base[5].active = false;
    const tabs = (c) => [...c.host.querySelectorAll('.nt-svc-tab')].map((t) => t.textContent + (t.getAttribute('aria-pressed') === 'true' ? '*' : ''));
    const opts = (c) => [...c.host.querySelectorAll('.nt-svc-opt')].map((t) => t.querySelector('.nt-opt-n').textContent + ' / ' + t.querySelector('.nt-opt-f').textContent);
    let c = window.__boot({ canInventory: false, appointment: null, cfg: { services: base } }); await window.__wait(60); r.cerradaSinServicio = [c.q('.nt-svc-browser').hidden, c.q('.nt-svc-change').textContent]; c.openSvc(); await window.__wait(20);
    r.tabs = tabs(c); r.fav = opts(c);
    c.q('.nt-svc-tab[data-tab="preventive"]').click(); r.prev = opts(c); r.tabsPrev = tabs(c);
    c.q('.nt-svc-tab[data-tab="other"]').click(); r.otros = opts(c).map((x) => x.split(' / ')[0]);
    c.q('.nt-svc-tab-s').click(); const q = c.q('.nt-svc-q'); q.value = 'resi'; q.dispatchEvent(new Event('input', { bubbles: true })); r.busca = opts(c);
    q.value = ''; q.dispatchEvent(new Event('input', { bubbles: true })); r.vacioBusca = [opts(c).length, c.q('.nt-svc-browser').textContent.includes('Escribe el nombre')];
    // Sin ningún marcado: no hay «Frecuentes» y abre en la categoría del servicio de la cita.
    c = window.__boot({ canInventory: false, appointment: { id: 'c1', branchId: 'b1', serviceId: 'c', status: 'arrived' }, state: Object.assign(window.SmylProtocolChecklist.blank(), { service: { items: [], seeded: true, proposed: false, kit: {} } }), cfg: { services: base.map((x) => Object.assign({}, x, { en_consulta: false })) } }); await window.__wait(60); c.openSvc(); await window.__wait(20);
    r.sinFav = tabs(c);
    // Con la cita ya elegida y «+ Otro servicio»: la cita aparece como chip «De la cita» y la pestaña es la de su categoría.
    c = window.__boot({ canInventory: false, appointment: { id: 'c2', branchId: 'b1', serviceId: 'c', status: 'arrived' }, cfg: { services: base } }); await window.__wait(60);
    r.cita = [c.svc(), c.q('.nt-svc-cita') ? c.q('.nt-svc-cita').textContent : '', c.q('.nt-svc-browser').hidden];
    c.q('.nt-svc-change').click(); await window.__wait(10); r.citaTabs = tabs(c); r.marcada = [...c.host.querySelectorAll('.nt-svc-opt[aria-pressed="true"] .nt-opt-n')].map((x) => x.textContent);
    c.q('.nt-svc-done').click(); await window.__wait(10); r.cerrada = c.q('.nt-svc-browser').hidden;
    // Sin la columna en_consulta (base anterior): sin «Frecuentes», categorías sí.
    c = window.__boot({ canInventory: false, appointment: null, cfg: { services: base.map((x) => { const y = Object.assign({}, x); delete y.en_consulta; return y; }) } }); await window.__wait(60); c.openSvc(); await window.__wait(20);
    r.sinColumna = tabs(c);
    return r;
  }));
  assert.deepEqual(out.cerradaSinServicio, [true, 'Elegir servicio'], 'sin servicio la lista no se abre sola: solo el botón «Elegir servicio»');
  assert.deepEqual(out.tabs, ['★ Frecuentes*', 'Prevención y limpieza', 'Odontología restauradora', 'Otros', '⌕ Buscar']);
  assert.deepEqual(out.fav, ['Limpieza dental / Limpieza', 'Resina clase II / Resina']);
  assert.deepEqual(out.prev, ['Aplicación de flúor / Limpieza', 'Limpieza dental / Limpieza'], 'en orden alfabético'); assert.deepEqual(out.tabsPrev[1], 'Prevención y limpieza*');
  assert.deepEqual(out.otros, ['Servicio raro', 'Sin categoría'], 'categoría desconocida o vacía → Otros');
  assert.deepEqual(out.busca, ['Resina clase II / Odontología restauradora · Resina']); assert.deepEqual(out.vacioBusca, [0, true]);
  assert.deepEqual(out.sinFav, ['Prevención y limpieza', 'Odontología restauradora*', 'Otros', '⌕ Buscar'], 'sin Frecuentes abre en la categoría de la cita');
  assert.deepEqual(out.cita, [['Resina clase II ✕'], 'De la cita:', true]); assert.deepEqual(out.citaTabs[0], '★ Frecuentes*'); assert.deepEqual(out.marcada, ['Resina clase II']); assert.equal(out.cerrada, true);
  assert.deepEqual(out.sinColumna, ['Prevención y limpieza*', 'Odontología restauradora', 'Otros', '⌕ Buscar']);
});

test('servicio de hoy: renglones alternan agregar/quitar por la misma ruta, aria-pressed, se pliegan en chips y se congelan al firmar', { skip }, async () => {
  const out = await withPage(1100, (page) => page.evaluate(async () => {
    const svcs = Array.from({ length: 9 }, (_, i) => ({ id: 'x' + i, name: 'Servicio ' + String.fromCharCode(65 + i), active: true, en_consulta: i < 8, consulta_tipo: i === 0 ? 'resina' : null }));
    const c = window.__boot({ canInventory: false, appointment: { id: 'cita1', branchId: 'b1', serviceId: 'x3', status: 'arrived' }, cfg: { services: svcs } }), r = {}; await window.__wait(60);
    const rows = () => [...c.host.querySelectorAll('.nt-svc-opt')], nm = (t) => t.querySelector('.nt-opt-n').textContent;
    r.chipsInicial = c.svc(); r.plegadaInicial = c.q('.nt-svc-browser').hidden;           // el servicio de la cita ya viene elegido: fila compacta
    c.q('.nt-svc-change').click(); await window.__wait(20);
    r.abierta = !c.q('.nt-svc-browser').hidden; r.n = rows().length; r.formatoB = rows().find((t) => nm(t) === 'Servicio B').querySelector('.nt-opt-f').textContent; r.formatoA = rows().find((t) => nm(t) === 'Servicio A').querySelector('.nt-opt-f').textContent;
    r.pressed0 = rows().filter((t) => t.getAttribute('aria-pressed') === 'true').map(nm);
    rows().find((t) => nm(t) === 'Servicio A').click(); await window.__wait(20);   // agrega (multi-selección)
    r.dos = c.st.service.items.map((x) => x.id); r.pressed1 = rows().filter((t) => t.getAttribute('aria-pressed') === 'true').map(nm);
    rows().find((t) => nm(t) === 'Servicio D').click(); await window.__wait(20);   // quita
    r.uno = c.st.service.items.map((x) => x.id);
    c.q('.nt-svc-done').click(); await window.__wait(20); r.plegada = [c.q('.nt-svc-browser').hidden, c.svc()];
    // Congeladas: guardando, todos los renglones, pestañas y chips quedan deshabilitados.
    c.q('.nt-svc-change').click(); await window.__wait(20); c.q('.pc-draft').click(); await window.__wait(5); r.congeladas = [...c.host.querySelectorAll('.nt-svc-opt, .nt-svc-tab, .nt-svc-chip, .nt-svc-change, .nt-svc-q')].map((b) => b.disabled);
    return r;
  }));
  assert.deepEqual(out.chipsInicial, ['Servicio D ✕']); assert.equal(out.plegadaInicial, true); assert.equal(out.abierta, true);
  assert.equal(out.n, 8, 'Frecuentes: los 8 marcados'); assert.equal(out.formatoB, 'Nota libre'); assert.equal(out.formatoA, 'Resina');
  assert.deepEqual(out.pressed0, ['Servicio D']); assert.deepEqual(out.dos, ['x3', 'x0']); assert.deepEqual(out.pressed1, ['Servicio A', 'Servicio D']); assert.deepEqual(out.uno, ['x0']); assert.deepEqual(out.plegada, [true, ['Servicio A ✕']]);
  assert.ok(out.congeladas.length >= 4 && out.congeladas.every((d) => d === true), 'todo deshabilitado: ' + out.congeladas);
});

test('servicio de hoy: sin acceso al catálogo lo dice, deja el servicio de la cita y la nota libre con su pista; renglones de 48 px en celular', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async () => {
    const c = window.__boot({ canInventory: false, appointment: { id: 'cita1', branchId: 'b1', serviceId: 's-resina', status: 'arrived' }, state: Object.assign(window.SmylProtocolChecklist.blank(), { service: { items: [], seeded: true, proposed: false, kit: {} } }), cfg: { tableError: { smyl_services: Object.assign(new Error('x'), { code: '42501' }) } } });
    await window.__wait(60); c.openSvc(); await window.__wait(20);
    const r = { msg: c.q('.nt-svc-msg').textContent, tabs: c.host.querySelectorAll('.nt-svc-tab').length, hint: c.q('.nt-hint').hidden };
    const d = window.__boot({ canInventory: false, appointment: null, cfg: { services: [{ id: 'a', name: 'Limpieza dental', category: 'preventive', active: true, en_consulta: true }] } }); await window.__wait(60); d.openSvc(); await window.__wait(20);
    r.altos = [...d.host.querySelectorAll('.nt-svc-opt')].map((b) => Math.round(b.getBoundingClientRect().height)); r.altosTab = [...d.host.querySelectorAll('.nt-svc-tab')].map((b) => Math.round(b.getBoundingClientRect().height));
    return r;
  }));
  assert.match(out.msg, /Sin acceso al catálogo/); assert.equal(out.tabs, 0); assert.equal(out.hint, false, 'con la pista «Elige el servicio…»');
  assert.ok(out.altos.length && out.altos.every((h) => h >= 48), 'renglones de 48 px o más: ' + out.altos); assert.ok(out.altosTab.every((h) => h >= 44), 'pestañas de 44 px o más: ' + out.altosTab);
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
      assert.equal(o.msg, 'Nota firmada · ' + texto + '.', st); assert.deepEqual(o.lines, [linea], st); assert.equal(o.n, 1); assert.ok(o.charged >= 1, 'el panel se entera para refrescar la fila');
      assert.doesNotMatch(o.msg + o.lines.join(''), /\$/, 'sin permiso de finanzas no hay importes (ni 0)');
    }
    const dos = await page.evaluate(async () => { const c = window.__boot({ patient: 'dos', canInventory: false, state: window.__ready({ service: window.__svcDone(['s-resina', 's-endo']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }) });
      await c.saved(); return { msg: c.msg(), lines: c.lines(), args: c.fake.log.charges.map((x) => x.p_service_ids) }; });
    assert.equal(dos.msg, 'Nota firmada · Cuenta lista (2 servicios).'); assert.deepEqual(dos.lines, ['Resina: Cuenta lista', 'Endodoncia: Cuenta lista']); assert.deepEqual(dos.args, [['s-resina', 's-endo']]);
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
      assert.equal(o.msg, 'Nota firmada · ' + texto + '.', error.code); assert.equal(o.n, 1, 'una sola llamada: sin reintento automático');
    }
    // La función no instalada no deja botón de reintento: la tarjeta termina y la nota queda guardada.
    const o = await page.evaluate(async () => { const c = window.__boot({ patient: 'f', canInventory: false, state: window.__ready({ service: window.__svcDone(['s-resina']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }), cfg: { chargeFail: { left: 9, error: Object.assign(new Error('x'), { code: 'PGRST202' }) } } });
      await c.saved(); return { retryVisible: [...c.host.querySelectorAll('[data-pc-retry-charge]')].some((b) => b.offsetParent), retryBox: c.q('.pc-retry').hidden, saveHidden: c.q('.nt-foot').hidden }; });
    assert.deepEqual(o, { retryVisible: false, retryBox: true, saveHidden: false });
  });
});

test('cita no atendida o sin cita: no se llama nada y se dice dónde registrar la cuenta', { skip }, async () => {
  await withPage(390, async (page) => {
    const base = { canInventory: false, state: null };
    const res = [];
    for (const [k, appt] of [['confirmada', { id: 'cita1', branchId: 'b1', serviceId: 's-resina', status: 'confirmed' }], ['cancelada', { id: 'cita1', branchId: 'b1', serviceId: 's-resina', status: 'cancelled' }], ['sin', null], ['vieja', { id: 'cita1', branchId: 'b1', serviceId: 's-resina' }]]) {
      res.push(await page.evaluate(async ([k, appt]) => { const c = window.__boot({ patient: k, canInventory: false, appointment: appt, state: window.__ready({ service: window.__svcDone(['s-resina']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }) });
        await c.saved(); return { k, msg: c.msg(), n: c.fake.log.charges.length, rpc: c.fake.log.rpc.filter((x) => x[0] !== 'smyl_consulta_tooth_evidence').length }; }, [k, appt]));
    }
    for (const o of res) { assert.equal(o.msg, 'Nota firmada · Sin cita de hoy: se cobra desde Cobros.', o.k); assert.equal(o.n, 0, o.k); }
    const sinServicio = await page.evaluate(async () => { const c = window.__boot({ patient: 'ss', canInventory: false, appointment: { id: 'cita1', branchId: 'b1', serviceId: '', status: 'arrived' }, state: window.__ready({ materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }) });
      await c.saved(); return { msg: c.msg(), n: c.fake.log.charges.length }; });
    assert.match(sinServicio.msg, /Sin servicio: se cobra desde Cobros/); assert.equal(sinServicio.n, 0);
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
  assert.equal(out.max, 1, 'nunca dos llamadas simultáneas'); assert.equal(out.final, 'Nota firmada · Cuenta lista (1 servicio).'); assert.equal(out.savesTotal, 1);
});

test('error reintentable persistente: «Cerrar sin la cuenta» (apagado mientras corre) termina la tarjeta y el resumen lo dice', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async () => {
    const c = window.__boot({ canInventory: false, state: window.__ready({ service: window.__svcDone(['s-resina']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }), cfg: { chargeFail: { left: 99, error: Object.assign(new Error('JWT expired'), { code: 'PGRST301' }) }, chargeDelay: 60 } }), r = {};
    c.sign(); await window.__wait(5); c.saves[0].done(); await window.__wait(20);
    r.corriendo = [...c.host.querySelectorAll('.pc-retry button')].find((b) => b.textContent === 'Cerrar sin la cuenta').disabled; await window.__wait(120);
    r.atascada = [c.q('[data-pc-retry-charge]').hidden, c.q('.pc-retry').hidden];
    c.q('[data-pc-retry-charge]').click(); await window.__wait(150); r.n = c.fake.log.charges.length;
    [...c.host.querySelectorAll('.pc-retry button')].find((b) => b.textContent === 'Cerrar sin la cuenta').click(); await window.__wait(20);
    r.msg = c.msg(); r.retry = c.q('.pc-retry').hidden; r.saveShown = c.q('.pc-save').offsetParent !== null; return r;
  }));
  assert.equal(out.corriendo, true); assert.deepEqual(out.atascada, [false, false]); assert.equal(out.n, 2);
  assert.equal(out.msg, 'Nota firmada · No se pudo confirmar la cuenta: revisa Cobros antes de registrarla a mano.'); assert.equal(out.retry, true);
});

test('servicio de la cita sin confirmar: no se llama la cuenta (defensa) y la cita se fija al pulsar «Revisar y guardar»', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async () => {
    const r = {};
    // Defensa: el estado llega con el servicio sin confirmar directo a afterSaved.
    let c = window.__boot({ patient: 'd', canInventory: false, state: window.__ready({ service: Object.assign(window.__svcDone(['s-resina']), { proposed: true }), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }) });
    await c.api.afterSaved(); await window.__wait(30); r.def = [c.fake.log.charges.length, c.msg()];
    // Defensa: un estado viejo con el servicio «por confirmar» no abre el registro (con él se deja la cuenta).
    const g = window.__boot({ patient: 'g', canInventory: false, state: window.__ready({ service: Object.assign(window.__svcDone(['s-resina']), { proposed: true }), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }) });
    await window.__wait(80); await g.save(); r.guard = [g.saves.length, g.msg(), !g.q('[data-step=services] .pc-accept').hidden];
    // La cita cambia entre pulsar el botón y guardar la nota: se cobra la de la nota.
    c = window.__boot({ patient: 'e', canInventory: false, state: window.__ready({ service: window.__svcDone(['s-resina']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }) });
    c.sign(); await window.__wait(5); c.appt = { id: 'otra', branchId: 'b1', serviceId: 's-resina', status: 'arrived' }; c.saves[0].done(); await window.__wait(60);
    r.fija = c.fake.log.charges.map((x) => x.p_appointment_id); return r;
  }));
  assert.deepEqual([out.guard[0], out.guard[2]], [0, true], 'con el servicio por confirmar (estado viejo) no se guarda y «Confirmar servicio» sigue a la vista'); assert.match(out.guard[1], /Confirma el servicio de la cita/);
  assert.equal(out.def[0], 0); assert.match(out.def[1], /Servicio sin confirmar: la cuenta se registra en Cobros/); assert.deepEqual(out.fija, ['cita1']);
});

test('la ficha vuelve a montar la tarjeta a mitad de la llamada: una sola llamada y ambas vistas terminan con el mismo resultado', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async () => {
    const c = window.__boot({ canInventory: false, state: window.__ready({ service: window.__svcDone(['s-resina']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }), cfg: { chargeDelay: 150 } }), r = {};
    c.sign(); await window.__wait(5); c.saves[0].done(); await window.__wait(30);
    const h2 = window.__remount(); r.mientras = h2.querySelector('.pc-retry').textContent; await window.__wait(300);
    r.n = c.fake.log.charges.length; r.nuevo = h2.querySelector('.pc-msg').textContent; r.viejo = c.msg(); r.retryNuevo = h2.querySelector('.pc-retry').hidden;
    return r;
  }));
  assert.match(out.mientras, /Dejando lista la cuenta/); assert.equal(out.n, 1);
  assert.match(out.nuevo, /Cuenta lista \(1 servicio\)/); assert.match(out.viejo, /Cuenta lista \(1 servicio\)/); assert.equal(out.retryNuevo, true);
  // También si la vista nueva se monta ANTES de que la nota avise que se guardó.
  const antes = await withPage(390, (page) => page.evaluate(async () => {
    const c = window.__boot({ canInventory: false, state: window.__ready({ service: window.__svcDone(['s-resina']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }), cfg: { chargeDelay: 100 } });
    c.sign(); await window.__wait(5); const h2 = window.__remount(); c.saves[0].done(); await window.__wait(250);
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
    assert.equal(a.final, 'Nota firmada · Material descontado · Cuenta lista (1 servicio).'); assert.equal(a.cuentas, 1, 'reintentar el descuento no vuelve a llamar la cuenta'); assert.equal(a.movs, 1);
    // 2) El descuento sale, la cuenta falla por la red.
    const b = await page.evaluate(async () => {
      const m = Object.assign(window.SmylProtocolChecklist.blank().materials, { items: [{ item_id: 'resina', name: 'Resina A2', unit: 'j', qty: 1, cap: 14, location_id: 'L1' }], location: 'L1' });
      const c = window.__boot({ patient: 'b', state: window.__ready({ service: window.__svcDone(['s-resina']), materials: m }), cfg: { chargeFail: { left: 1 } } }), r = {};
      await c.saved(80); r.head = c.q('.pc-retry').textContent; r.chgShown = !c.q('[data-pc-retry-charge]').hidden; r.movs = c.fake.log.movements.length;
      c.q('[data-pc-retry-charge]').click(); await window.__wait(80);
      r.final = c.msg(); r.cuentas = c.fake.log.charges.length; r.movs2 = c.fake.log.movements.length; return r;
    });
    assert.match(b.head, /La nota se guardó\. Material descontado\./); assert.match(b.head, /No se pudo confirmar la cuenta: reintentar/); assert.ok(b.chgShown); assert.equal(b.movs, 1);
    assert.equal(b.final, 'Nota firmada · Material descontado · Cuenta lista (1 servicio).'); assert.equal(b.cuentas, 2); assert.equal(b.movs2, 1, 'reintentar la cuenta no vuelve a descontar');
  });
});

const USUAL = { 's-limp': [{ item_id: 'guantes', appointments: 6, used_in: 5, typical_quantity: 2 }, { item_id: 'resina', appointments: 6, used_in: 4, typical_quantity: 0.5 }, { item_id: 'ionomero', appointments: 6, used_in: 3, typical_quantity: 1 }, { item_id: 'fantasma', appointments: 6, used_in: 3, typical_quantity: 1 }] };
const LIMP = { appointment: { id: 'cita1', branchId: 'b1', serviceId: 's-limp', status: 'arrived' } };

test('sin kit: el historial de la clínica sugiere material por confirmar (cantidad típica, tope, sin avisos de existencia); quitar el servicio lo resta; firma bloqueada hasta confirmar', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async ([USUAL, LIMP]) => {
    let c = window.__boot(Object.assign({ state: window.__ready(), cfg: { usual: USUAL } }, LIMP)); const r = {}; await window.__wait(120);
    r.rpc = c.fake.log.rpc.filter((x) => x[0] === 'smyl_service_material_usual');
    r.chips = c.chips(); r.notes = c.notes(); r.rec = c.api.state().service.kit['s-limp'];
    r.state = c.q('[data-step=materials]').dataset.state; r.datum = c.q('[data-step=materials] .pc-dat').textContent; r.acc = c.q('[data-step=materials] .pc-accept').textContent;
    r.hint = c.q('.nt-sheet-hint').textContent;
    await c.save(); r.saves = c.saves.length; r.msg = c.msg(); r.missing = c.q('.pc-missing').textContent;
    c.q('[data-step=materials] .pc-accept').click(); r.after = c.q('[data-step=materials]').dataset.state;
    await c.save(); r.saves2 = c.saves.length;
    r.guard = JSON.parse(JSON.stringify(c.api.state().service.kit));
    c = window.__boot(Object.assign({ patient: 'q', state: window.__ready(), cfg: { usual: USUAL } }, LIMP)); await window.__wait(100); r.antes = c.chips();
    c.q('[aria-label="Quitar Limpieza"]').click(); r.quitado = c.chips();
    return r;
  }, [USUAL, LIMP]));
  assert.deepEqual(out.rpc, [['smyl_service_material_usual', { p_service_id: 's-limp', p_days: 180 }]]);
  assert.deepEqual(out.chips, ['Guantes ×2 · sugerido ✕', 'Resina A2 ×0.5 · sugerido ✕'], 'ionómero (sin existencia) y el insumo desconocido se omiten');
  assert.deepEqual(out.notes, ['Limpieza: Material sugerido por lo que usa la clínica (6 consultas): confírmalo en «Material»'], 'sin avisos «Sin existencia» para el historial');
  assert.deepEqual([out.rec.status, out.rec.src, out.rec.n, out.rec.c], ['ok', 'history', 6, [{ item_id: 'guantes', qty: 2 }, { item_id: 'resina', qty: 0.5 }]]);
  assert.equal(out.state, 'proposed'); assert.match(out.datum, /^Sugerido, por confirmar: /); assert.equal(out.acc, 'Confirmar el material sugerido');
  assert.equal(out.hint, 'Sugerido por lo que usa la clínica con Limpieza (6 consultas). Se descuenta al firmar.');
  assert.equal(out.saves, 0, 'material sugerido sin confirmar impide firmar'); assert.match(out.msg, /Confirma el material sugerido/); assert.match(out.missing, /confirmar el material sugerido/);
  assert.equal(out.after, 'done'); assert.equal(out.saves2, 1);
  assert.equal(out.guard['s-limp'].src, 'history'); assert.equal(out.antes.length, 2); assert.deepEqual(out.quitado, [], 'quitar el servicio resta lo sugerido');
});

test('sin kit y sin historial utilizable (RPC inexistente, con error, sin filas, solo insumos sin existencia): queda «sin kit», sin error visible; permiso negado = sin acceso; con kit no se consulta el historial; sin canInventory no se llama', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async ([USUAL, LIMP]) => {
    const r = {}, run = async (name, o) => { const c = window.__boot(Object.assign({ patient: name, state: window.__ready() }, LIMP, o)); await window.__wait(100); return c; };
    let c = await run('a', { cfg: { usualError: Object.assign(new Error('Could not find the function public.smyl_service_material_usual'), { code: 'PGRST202' }) } }); r.noexiste = [c.notes(), c.chips(), c.api.state().service.kit['s-limp'].status];
    c = await run('b', { cfg: { usualError: Object.assign(new Error('boom'), { code: '500' }) } }); r.falla = [c.notes(), c.chips(), c.api.state().service.kit['s-limp'].status];
    c = await run('c', { cfg: { usual: { 's-limp': [] } } }); r.vacio = [c.notes(), c.api.state().service.kit['s-limp'].status];
    c = await run('d', { cfg: { usual: { 's-limp': [{ item_id: 'ionomero', appointments: 5, used_in: 5, typical_quantity: 1 }] } } }); r.sinStock = [c.notes(), c.chips(), c.api.state().service.kit['s-limp'].status];
    c = await run('e', { cfg: { usualError: Object.assign(new Error('permission denied'), { code: '42501' }) } }); r.permiso = [c.notes(), c.api.state().service.kit['s-limp'].status];
    c = await run('f', { cfg: { usual: USUAL }, appointment: { id: 'cita1', branchId: 'b1', serviceId: 's-resina', status: 'arrived' } }); r.conKit = [c.chips(), c.fake.log.rpc.filter((x) => x[0] === 'smyl_service_material_usual').length, c.api.state().service.kit['s-resina'].src];
    c = await run('g', { cfg: { usual: USUAL }, canInventory: false }); r.sinInv = [c.fake.log.rpc.filter((x) => x[0] === 'smyl_service_material_usual').length, c.api.state().service.kit['s-limp'].status];
    return r;
  }, [USUAL, LIMP]));
  const nokit = [['Limpieza: Este servicio no tiene kit; agrégalo en Inventario'], [], 'nokit'];
  assert.deepEqual(out.noexiste, nokit); assert.deepEqual(out.falla, nokit);
  assert.deepEqual(out.vacio, [nokit[0], 'nokit']); assert.deepEqual(out.sinStock, nokit);
  assert.deepEqual(out.permiso, [['Limpieza: Sin acceso al kit; elige el material a mano'], 'noaccess']);
  assert.deepEqual(out.conKit, [['Resina A2 ×1 · del kit ✕', 'Guantes ×2 · del kit ✕'], 0, 'kit']);
  assert.deepEqual(out.sinInv, [0, 'noaccess']);
});

test('«Guardar como kit»: solo con permiso de administrar inventario, un servicio y material distinto del kit; manda p_lines y p_expected; confirma antes; no toca lo elegido', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async ([USUAL, LIMP]) => {
    const r = {}, calls = () => c.fake.log.rpc.filter((x) => x[0] === 'smyl_save_treatment_kit'), btnOf = () => c.q('.pc-savekit button');
    window.__conf = []; window.__ans = true; window.confirm = (t) => { window.__conf.push(t); return window.__ans; };
    const open = async () => { c.q('.pc-add-mat').click(); await window.__wait(60); };
    // Sin permiso: no hay botón.
    let c = window.__boot(Object.assign({ state: window.__ready(), cfg: { usual: USUAL } }, LIMP)); await window.__wait(100); await open(); r.sinPermiso = !c.q('.pc-savekit');
    // Sin kit, con historial sugerido: se ofrece guardarlo.
    c = window.__boot(Object.assign({ patient: 'b', state: window.__ready(), canManageInventory: true, cfg: { usual: USUAL } }, LIMP)); await window.__wait(100); await open();
    // Mientras lo sugerido siga «por confirmar» no se ofrece guardarlo como kit; «Listo» lo confirma.
    r.porConfirmar = !c.q('.pc-savekit') || btnOf().hidden;
    c.q('.nt-sheet-done').click(); await window.__wait(40); await open();
    r.visible = [!btnOf().hidden, btnOf().textContent]; const before = JSON.stringify(c.api.state().materials);
    window.__ans = false; btnOf().click(); await window.__wait(60); r.cancelado = [calls().length, window.__conf.length];
    window.__ans = true; btnOf().click(); await window.__wait(60);
    r.sinKit = [calls().map((x) => x[1]), window.__conf[1], c.q('.pc-savekit p').textContent, c.api.state().service.kit['s-limp'].src, JSON.stringify(c.api.state().materials) === before, c.api.state().materials.proposed, c.fake.log.movements.length, btnOf().hidden];
    // Con kit previo: se reemplaza y p_expected lleva el kit guardado (ordenado, numérico).
    c = window.__boot(Object.assign({ patient: 'c', state: window.__ready(), canManageInventory: true }, { appointment: { id: 'cita1', branchId: 'b1', serviceId: 's-resina', status: 'arrived' } })); await window.__wait(100); await open();
    r.igual = btnOf().hidden;
    c.q('[aria-label="Más Guantes"]').click(); await window.__wait(20); r.cambio = !btnOf().hidden; btnOf().click(); await window.__wait(60);
    r.conKit = [calls().map((x) => x[1]), window.__conf[2], c.q('.pc-savekit p').textContent];
    // Dos servicios: no hay botón.
    await c.addService('Endodoncia'); await window.__wait(60); r.dos = !c.q('.pc-savekit') || btnOf().hidden;
    // Errores.
    for (const [k, e] of [['conflicto', Object.assign(new Error('x'), { code: '40001' })], ['permiso', Object.assign(new Error('permission denied'), { code: '42501' })], ['otro', new Error('boom')]]) {
      const d = window.__boot(Object.assign({ patient: k, state: window.__ready(), canManageInventory: true, cfg: { usual: USUAL, saveKitError: e } }, LIMP)); await window.__wait(100);
      d.q('.pc-add-mat').click(); await window.__wait(60); d.q('.nt-sheet-done').click(); await window.__wait(40); d.q('.pc-add-mat').click(); await window.__wait(60); d.q('.pc-savekit button').click(); await window.__wait(60);
      r[k] = [d.q('.pc-savekit p').textContent, d.q('.pc-savekit p').className, d.api.state().service.kit['s-limp'].src];
    }
    return r;
  }, [USUAL, LIMP]));
  assert.equal(out.sinPermiso, true, 'sin canManageInventory no hay botón');
  assert.equal(out.porConfirmar, true, 'lo sugerido sin confirmar no se puede guardar como kit');
  assert.deepEqual(out.visible, [true, 'Guardar como kit de Limpieza']); assert.deepEqual(out.cancelado, [0, 1], 'confirmar que no: no se llama al servidor');
  const lines1 = [{ item_id: 'guantes', expected_quantity: 2 }, { item_id: 'resina', expected_quantity: 0.5 }];
  assert.deepEqual(out.sinKit[0], [{ p_service_id: 's-limp', p_lines: lines1, p_expected: [] }]);
  assert.equal(out.sinKit[1], 'Se guarda como kit de Limpieza: Guantes ×2, Resina A2 ×0.5.');
  assert.deepEqual(out.sinKit.slice(2), ['Kit guardado', 'kit', true, false, 0, true], 'el material elegido sigue igual (ya confirmado); no descuenta; el botón se oculta (ya es el kit)');
  assert.equal(out.igual, true, 'lo de hoy es igual al kit: sin botón'); assert.equal(out.cambio, true);
  assert.deepEqual(out.conKit[0], [{ p_service_id: 's-resina', p_lines: [{ item_id: 'guantes', expected_quantity: 3 }, { item_id: 'resina', expected_quantity: 1 }], p_expected: [{ item_id: 'guantes', expected_quantity: 2 }, { item_id: 'resina', expected_quantity: 1 }] }]);
  assert.equal(out.conKit[1], 'Esto reemplaza el kit de Resina (2 insumos) por lo de hoy: Guantes ×3, Resina A2 ×1.'); assert.equal(out.conKit[2], 'Kit guardado');
  assert.equal(out.dos, true, 'con dos servicios no se ofrece guardar');
  assert.deepEqual(out.conflicto, ['El kit cambió mientras tanto; vuelve a intentarlo.', 'pc-err', 'history']);
  assert.deepEqual(out.permiso, ['Tu rol no puede editar kits.', 'pc-err', 'history']); assert.deepEqual(out.otro, ['No se pudo guardar el kit.', 'pc-err', 'history']);
});

test('una etapa a la vez: barra «Antes · Durante · Después», solo la actual abierta, «Siguiente» avanza, una plegada se abre al tocarla (ratón y teclado)', { skip }, async () => {
  const out = await withPage(1100, (page) => page.evaluate(async () => {
    const sinMat = Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true });
    const c = window.__boot({ canInventory: false, state: window.__ready({ service: window.__svcDone(['s-resina']), materials: sinMat }) }); await window.__wait(60); const r = {};
    const bar = () => [...c.host.querySelectorAll('.nt-stages button')].map((b) => b.dataset.stage + ':' + b.querySelector('.nt-stage-t').textContent + ':' + b.dataset.state + (b.getAttribute('aria-current') ? ':actual' : ''));
    const open = () => [...c.host.querySelectorAll('.nt-step')].map((e) => e.dataset.open).join(',');
    r.nav = c.host.querySelector('nav.nt-stages').tagName; r.first = c.host.querySelector('.nt-main').firstElementChild.className;
    r.bar0 = bar(); r.open0 = open(); r.next2 = c.q('.nt-step[data-open=true] .nt-next').textContent;
    c.q('[data-stage="1"]').click(); r.next1 = c.q('.nt-step[data-open=true] .nt-next').textContent;
    c.q('.nt-step[data-open=true] .nt-next').click(); r.open1 = open(); r.bar1 = bar(); r.v2 = c.q('.nt-note .nt-step-v').textContent;
    c.q('.nt-close .nt-step-h').click(); r.open2 = open(); r.next3 = c.q('.nt-step[data-open=true] .nt-next').textContent;
    const h1 = c.q('.nt-proc .nt-step-h'); r.h1 = [h1.getAttribute('role'), h1.getAttribute('tabindex'), h1.getAttribute('aria-expanded'), c.q('.nt-proc .nt-step-v').textContent];
    h1.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); r.open3 = open(); r.h1b = h1.getAttribute('role');
    c.q('.nt-close .nt-step-h').dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })); r.open4 = open();
    r.ocultas = [...c.host.querySelectorAll('.nt-step[data-open=false]')].every((e) => [...e.children].filter((x) => !x.classList.contains('nt-step-h')).every((x) => getComputedStyle(x).display === 'none'));
    // un draw() completo (MILA) no reinicia la etapa
    window.__cur.api.receive(''); r.open5 = open();
    c.q('.nt-stages [data-stage="1"]').click(); r.open6 = open();
    // Sin la seguridad confirmada, «Antes» no está hecho y es la etapa en curso.
    const c2 = window.__boot({ patient: 'p2', canInventory: false, state: window.__ready({ service: window.__svcDone(['s-resina']), materials: sinMat, site: { tooth: '36', confirmed: false, at: null, proposed: false } }) }); await window.__wait(60);
    r.bar2 = [...c2.host.querySelectorAll('.nt-stages button')].map((b) => b.dataset.state).join(','); c2.q('[data-stage="2"]').click(); r.v1 = c2.q('.nt-proc .nt-step-v').textContent;   // plegada, «Antes» dice qué le falta
    return r;
  }));
  assert.equal(out.nav, 'NAV'); assert.equal(out.first, 'nt-stages');
  assert.deepEqual(out.bar0, ['1:Antes:done', '2:Durante:current:actual', '3:Después:pending'], 'la etapa en curso es la primera sin hacer');
  assert.equal(out.open0, 'false,true,false'); assert.equal(out.next2, 'Firmar nota', '«Durante» termina en «Firmar nota»');
  assert.equal(out.next1, 'Siguiente: Durante'); assert.equal(out.open1, 'false,true,false', '«Siguiente» avanza a «Durante»');
  assert.ok(/:actual$/.test(out.bar1[1]) && !/:actual$/.test(out.bar1[0]), 'aria-current pasa a la etapa 2'); assert.match(out.v2, /Resina/);
  assert.equal(out.open2, 'false,false,true', 'tocar el encabezado de «Después» plegado lo abre'); assert.equal(out.next3, 'Firmar nota');
  assert.deepEqual(out.h1, ['button', '0', 'false', 'Resina · Sin material']); assert.equal(out.open3, 'true,false,false', 'Enter abre la etapa 1'); assert.equal(out.h1b, null, 'abierta deja de ser botón');
  assert.equal(out.open4, 'false,false,true', 'Espacio abre la etapa 3'); assert.equal(out.ocultas, true, 'en escritorio lo plegado se oculta con CSS (sigue en el DOM)');
  assert.equal(out.open5, out.open4, 'un dibujo completo no mueve la etapa'); assert.equal(out.open6, 'true,false,false', 'la barra cambia de etapa');
  assert.equal(out.bar2, 'current,pending,pending'); assert.equal(out.v1, 'Resina · Sin material · falta confirmar seguridad');
});

test('«Firmar nota» (Durante o Después) abre la firma sin mover la etapa; si falta la seguridad lleva a «Antes»; si falta un espacio, a «Durante»', { skip }, async () => {
  const out = await withPage(1100, (page) => page.evaluate(async () => {
    const lista = (extra) => window.__ready(Object.assign({ service: window.__svcDone(['s-resina']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }), proc: Object.assign(window.SmylProtocolChecklist.blank().proc, { surfaces: ['O'] }) }, extra || {}));
    const open = (c) => [...c.host.querySelectorAll('.nt-step')].map((e) => e.dataset.open).join(',');
    let c = window.__boot({ canInventory: false, state: lista() }); await window.__wait(60); const r = {};
    r.view0 = open(c); r.cerrada = c.q('.nt-sign').hidden; r.stages = c.host.querySelectorAll('.nt-stages button').length;
    c.q('.nt-close .nt-next').click(); r.abierta3 = !c.q('.nt-sign').hidden; r.view3 = c.q('.nt-live').dataset.view;
    c.q('.nt-sign .pc-btn.nt-link:not(.nt-sign-fix)').click(); c.q('[data-stage="2"]').click(); c.q('.nt-note .nt-next').click(); r.abierta2 = !c.q('.nt-sign').hidden; r.view2 = c.q('.nt-live').dataset.view;
    c = window.__boot({ patient: 'otro', canInventory: false, state: lista() }); await window.__wait(60);
    c.api.state().proc.surfaces = []; c.api.receive(''); c.q('[data-stage="3"]').click();
    c.q('.nt-close .nt-next').click(); r.faltaCerrada = c.q('.nt-sign').hidden; r.faltaView = open(c);
    c = window.__boot({ patient: 'seg', canInventory: false, state: lista({ allergies: { done: false } }) }); await window.__wait(60);
    c.q('[data-stage="3"]').click(); c.q('.nt-close .nt-next').click();
    r.segCerrada = c.q('.nt-sign').hidden; r.segView = open(c); r.segFoco = document.activeElement === c.q('.nt-safety input[type=checkbox]'); r.segAviso = c.q('.nt-safe-err').hidden ? '' : c.q('.nt-safe-err').textContent;
    return r;
  }));
  assert.equal(out.stages, 3, 'tres etapas: firmar es un botón, no una etapa');
  assert.equal(out.view0, 'false,false,true', 'todo hecho: se abre «Después»'); assert.equal(out.cerrada, true);
  assert.equal(out.abierta3, true); assert.equal(out.view3, '3', 'firmar desde «Después» no mueve la etapa');
  assert.equal(out.abierta2, true); assert.equal(out.view2, '2', 'firmar desde «Durante» no mueve la etapa');
  assert.equal(out.faltaCerrada, true, 'si falta un espacio obligatorio no se abre la firma'); assert.equal(out.faltaView, 'false,true,false', 'y se lleva a la nota');
  assert.equal(out.segCerrada, true, 'sin la seguridad confirmada no se abre la firma'); assert.equal(out.segView, 'true,false,false', 'y se lleva a «Antes»');
  assert.equal(out.segFoco, true, 'con el foco en la casilla'); assert.match(out.segAviso, /confirma paciente, sitio y alergias/);
});

test('ir a «Material» o «Servicio» desde el aviso de confirmar abre «Antes»', { skip }, async () => {
  const out = await withPage(1100, (page) => page.evaluate(async () => {
    const lista = (extra) => window.__ready(Object.assign({ service: window.__svcDone(['s-resina']) }, extra || {}));
    const open = (c) => [...c.host.querySelectorAll('.nt-step')].map((e) => e.dataset.open).join(',');
    const c = window.__boot({ state: lista() }); await window.__wait(60); const r = {}; r.ini = open(c);
    const m = window.SmylProtocolChecklist.blank().materials; m.items = [{ item_id: 'guantes', name: 'Guantes', qty: 2, cap: 3 }]; m.proposed = true;
    c.api.state().materials = m; c.api.receive(''); c.q('[data-stage="3"]').click(); r.despues = open(c);
    c.q('.pc-save').click(); r.mat = open(c); r.msg = c.msg(); r.foco = document.activeElement.className;
    const c2 = window.__boot({ patient: 'p2', state: lista({ service: Object.assign(window.__svcDone(['s-resina']), { proposed: true }) }) }); await window.__wait(60);
    c2.q('[data-stage="3"]').click(); c2.q('.pc-save').click(); r.svc = open(c2); r.msg2 = c2.msg();
    return r;
  }));
  assert.equal(out.despues, 'false,false,true'); assert.match(out.msg, /Confirma el material/); assert.equal(out.mat, 'true,false,false', 'goTo(materials) abre «Antes»'); assert.match(out.foco, /pc-accept/, 'y enfoca «Confirmar»');
  assert.match(out.msg2, /Confirma el servicio/); assert.equal(out.svc, 'true,false,false', 'goTo(services) abre «Antes»');
});

test('celular (390 px): una etapa por pantalla, lo plegado no se ve, el botón de la etapa queda fijo abajo sin tapar «Firmar nota» y sin scroll horizontal', { skip }, async () => {
  await withPage(390, async (page) => {
    await page.evaluate(() => { window.__boot({ state: window.__ready({ service: window.__svcDone(['s-resina']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) }) }); });
    await page.waitForTimeout(80);
    const vis = (s) => page.locator(s).evaluateAll((l) => l.map((e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length)));
    assert.deepEqual(await vis('.nt-step'), [false, true, false], 'solo la etapa abierta ocupa pantalla');
    assert.equal(await page.isVisible('.nt-stages'), true);
    assert.equal(await page.isVisible('.nt-step[data-open=true] .nt-next'), true);
    const box = await page.locator('.nt-step[data-open=true] .nt-next').boundingBox(), b2 = await page.locator('.nt-stages button').first().boundingBox();
    assert.ok(box.height >= 44 && b2.height >= 44, 'botones de 44 px o más: ' + box.height + ' y ' + b2.height);
    assert.ok(box.y + box.height <= 844 && box.y + box.height >= 844 - 24, 'fijo al pie de la pantalla: ' + (box.y + box.height));
    assert.equal(await page.isVisible('.pc-save'), false, 'en las etapas 1 y 2 la barra «Firmar nota» no se encima con el botón de la etapa');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'sin scroll horizontal');
    await page.evaluate(() => window.scrollTo(0, 5000)); const tras = await page.locator('.nt-step[data-open=true] .nt-next').boundingBox(); assert.ok(tras.y + tras.height <= 844 && tras.y >= 0, 'sigue visible tras desplazar');
    await page.click('[data-stage="1"]'); assert.deepEqual(await vis('.nt-step'), [true, false, false], 'la barra cambia de etapa');
    assert.equal(await page.textContent('.nt-step[data-open=true] .nt-next'), 'Siguiente: Durante');
    await page.click('.nt-step[data-open=true] .nt-next'); assert.deepEqual(await vis('.nt-step'), [false, true, false], '«Siguiente» avanza');
    await page.click('[data-stage="3"]'); assert.deepEqual(await vis('.nt-step'), [false, false, true]);
    assert.equal(await page.isVisible('.pc-save'), true, 'en la etapa 3 aparece la barra «Firmar nota»'); assert.equal(await page.locator('.nt-close .nt-next-w').isVisible(), false, 'sin botón doble');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  });
});

test('revisión estática: textContent, sin SQL nuevo, copias idénticas y versiones al día', () => {
  const js = read('smyl-protocol-checklist.js');
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|outerHTML|localStorage|sessionStorage/);
  assert.equal((js.match(/call\('smyl_post_consulta_charges'/g) || []).length, 1, 'una sola llamada en el código');
  assert.match(js, /smyl_service_materials/); assert.match(js, /from\('smyl_services'\)/);
  const p360 = read('smyl-patient-360.js'), co = read('smyl-consultorio.js');
  assert.match(p360, /canManageInventory:!!s\.canInventoryManage/); assert.match(co, /canManageInventory: canManageInventory\(\)/); assert.match(co, /a\.owner \|\| a\.perms\.indexOf\('inventory\.manage'\) >= 0\); \}\n  function canConsumeInventory/);
  assert.match(p360, /serviceId:r\.service_id\|\|'',status:r\.status\|\|''/); assert.match(co, /serviceId: cur\.service_id \|\| '', status: cur\.status \|\| ''/); assert.match(co, /onCharged: function \(\) \{ scheduleRefresh\(dr\.id\); \}/);
  for (const f of ['smyl-protocol-checklist.js', 'smyl-protocol-checklist.css', 'smyl-patient-360.js', 'smyl-consultorio.js', 'app.html', 'sw.js']) assert.equal(read(f), read('mobile/www/' + f), f);
  for (const f of ['app.html', 'sw.js']) { const t = read(f); assertAssetVersionAtLeast(t, 'smyl-protocol-checklist.js', 5); assertAssetVersionAtLeast(t, 'smyl-protocol-checklist.css', 4); assertAssetVersionAtLeast(t, 'smyl-patient-360.js', 66); assertAssetVersionAtLeast(t, 'smyl-consultorio.js', 20); }
  assert.match(read('sw.js'), /-mi-consulta-hoy-v1-protocolo-servicio-cuenta-v1(?:-[a-z0-9]+)*';/);
});

test('pestañas con categorías propias: nombre, orden, ocultas fuera de pestañas pero buscables, tabla ausente y «Mostrando 30 de N»', { skip }, async () => {
  const out = await withPage(1100, (page) => page.evaluate(async () => {
    const r = {};
    const S = (id, name, category) => ({ id, name, category, active: true, en_consulta: false, consulta_tipo: null });
    const base = [S('a', 'Limpieza dental', 'preventive'), S('b', 'Resina clase II', 'restorative'), S('c', 'Ortopedia suave', 'c_orto'), S('d', 'Blanqueamiento', 'aesthetic')];
    const tabs = (c) => [...c.host.querySelectorAll('.nt-svc-tab')].map((t) => t.textContent);
    const cats = [{ key: 'c_orto', name: 'Ortopedia funcional', sort_order: -10, hidden: false }, { key: 'preventive', name: 'Higiene', sort_order: 5, hidden: false }, { key: 'aesthetic', name: 'Estética', sort_order: 6, hidden: true }];
    let c = window.__boot({ canInventory: false, appointment: null, cfg: { services: base, categories: cats } }); await window.__wait(60); c.openSvc(); await window.__wait(20);
    r.tabs = tabs(c); r.pressed = c.host.querySelector('.nt-svc-tabs').getAttribute('role');
    const q = c.q('.nt-svc-tab-s'); q.click(); const inp = c.q('.nt-svc-q'); inp.value = 'blanq'; inp.dispatchEvent(new Event('input', { bubbles: true })); r.oculta = [...c.host.querySelectorAll('.nt-svc-opt .nt-opt-n')].map((x) => x.textContent);
    c = window.__boot({ canInventory: false, appointment: null, cfg: { services: base, tableError: { smyl_service_categories: Object.assign(new Error('x'), { code: '42P01' }) } } }); await window.__wait(60); c.openSvc(); await window.__wait(20);
    r.sinTabla = tabs(c);
    const many = []; for (let i = 0; i < 45; i++) many.push(S('m' + i, 'Servicio ' + String(i).padStart(2, '0'), 'preventive'));
    c = window.__boot({ canInventory: false, appointment: null, cfg: { services: many } }); await window.__wait(60); c.openSvc(); await window.__wait(20);
    c.q('.nt-svc-tab[data-tab="preventive"]').click(); r.msg = c.q('.nt-svc-browser .nt-svc-msg').textContent; r.n = c.host.querySelectorAll('.nt-svc-opt').length;
    return r;
  }));
  assert.deepEqual(out.tabs, ['Ortopedia funcional', 'Higiene', 'Odontología restauradora', '⌕ Buscar'], 'orden y nombres propios; la oculta no tiene pestaña');
  assert.equal(out.pressed, 'group');
  assert.deepEqual(out.oculta, ['Blanqueamiento'], 'una categoría oculta sigue encontrándose al buscar');
  assert.ok(out.sinTabla.includes('Prevención y limpieza') && !out.sinTabla.includes('Higiene'));
  assert.equal(out.n, 30); assert.match(out.msg, /Mostrando 30 de 45: escribe para buscar/);
});

/* ---------- «Sugerir material con IA» (Fase 3b): solo a pedido, entra por la vía del kit ---------- */
const AIOK = { ok: true, items: [{ item_id: 'guantes', quantity: 2 }, { item_id: 'ionomero', quantity: 1 }, { item_id: 'fantasma', quantity: 1 }, { item_id: 'resina', quantity: 0.5 }] };

test('IA: el botón solo aparece sin kit y sin historial, con inventario y ubicación, y con sb.functions; jamás se llama solo', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async ([USUAL, LIMP, AIOK]) => {
    const r = {}, run = async (name, o) => { const c = window.__boot(Object.assign({ patient: name, state: window.__ready() }, LIMP, o)); await window.__wait(100); return c; };
    const info = (c) => [c.host.querySelectorAll('.pc-ai-btn').length, (c.fake.log.invokes || []).length];
    let c = await run('a', { cfg: { ai: AIOK } }); r.nokit = info(c); r.nokitTextos = [...c.host.querySelectorAll('.pc-ai-btn')].map((b) => b.textContent); r.enHoja = c.host.querySelectorAll('.nt-more .pc-ai-btn').length; r.enNotas = c.host.querySelectorAll('.nt-kitnote .pc-ai-btn').length;
    c = await run('b', { cfg: { ai: AIOK, usualError: Object.assign(new Error('x'), { code: '42501' }) } }); r.noaccess = info(c);
    c = await run('c', { cfg: { ai: AIOK }, canInventory: false }); r.sinInv = info(c);
    c = await run('d', { cfg: { ai: AIOK }, appointment: { id: 'cita1', branchId: 'b1', serviceId: 's-resina', status: 'arrived' } }); r.conKit = info(c);
    c = await run('e', { cfg: { ai: AIOK, usual: USUAL } }); r.conHistorial = info(c);
    c = await run('f', { cfg: { ai: AIOK, noFunctions: true } }); r.sinFunctions = info(c);
    c = await run('g', { cfg: { ai: AIOK, locations: [{ id: 'L1', name: 'A', branch_id: 'b1', active: true }, { id: 'L2', name: 'B', branch_id: 'b1', active: true }] } }); r.sinUbicacion = [info(c), c.api.state().service.kit['s-limp'].status];
    c = await run('h', { cfg: { ai: AIOK } }); await c.addService('Resina'); await window.__wait(60); r.varios = [[...c.host.querySelectorAll('.pc-ai-btn')].map((b) => b.dataset.aiSvc + '|' + b.textContent), c.chips()];
    await window.__wait(150); r.sinLlamar = (c.fake.log.invokes || []).length;
    return r;
  }, [USUAL, LIMP, AIOK]));
  assert.deepEqual(out.nokit, [2, 0], 'un botón en la nota de servicios y otro en la hoja; ninguna llamada solo por montar');
  assert.deepEqual(out.nokitTextos, ['Sugerir material con IA', 'Sugerir material con IA']); assert.deepEqual([out.enHoja, out.enNotas], [1, 1]);
  assert.deepEqual(out.noaccess, [0, 0]); assert.deepEqual(out.sinInv, [0, 0]); assert.deepEqual(out.conKit, [0, 0]); assert.deepEqual(out.conHistorial, [0, 0]); assert.deepEqual(out.sinFunctions, [0, 0]);
  assert.deepEqual(out.sinUbicacion, [[0, 0], 'needloc']);
  assert.equal(out.varios[0].length, 2); assert.ok(out.varios[0].every((t) => t.startsWith('s-limp|Sugerir material con IA (Limpieza)')), 'un botón por servicio sin kit (solo Limpieza; Resina tiene kit)');
  assert.equal(out.sinLlamar, 0);
});

test('IA: éxito → propuesto por la vía del kit (body exacto, sin existencia omitido, textos y chips «IA», firma bloqueada hasta confirmar, quitar el servicio resta, guardar como kit tras confirmar)', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async ([LIMP, AIOK]) => {
    const r = {};
    let c = window.__boot(Object.assign({ state: window.__ready(), canManageInventory: true, cfg: { ai: AIOK, aiDelay: 60 } }, LIMP)); await window.__wait(100);
    c.q('.nt-kitnote .pc-ai-btn').click(); await window.__wait(5);
    const b = c.q('.nt-kitnote .pc-ai-btn'); r.loading = [b.textContent, b.disabled, c.q('.nt-more .pc-ai-btn').disabled, c.chips()];
    b.click(); r.dobleClic = (c.fake.log.invokes || []).length;
    await window.__wait(150);
    r.invokes = c.fake.log.invokes; r.chips = c.chips(); r.notes = c.notes(); r.rec = JSON.parse(JSON.stringify(c.api.state().service.kit['s-limp'])); r.botones = c.host.querySelectorAll('.pc-ai-btn').length;
    r.state = c.q('[data-step=materials]').dataset.state; r.datum = c.q('[data-step=materials] .pc-dat').textContent; r.acc = c.q('[data-step=materials] .pc-accept').textContent; r.hint = c.q('.nt-sheet-hint').textContent;
    r.guardarAntes = c.q('.pc-savekit').hidden || c.q('.pc-savekit-btn') === null ? 'oculto' : [...c.host.querySelectorAll('.pc-savekit button')].map((x) => x.hidden);
    await c.save(); r.saves = c.saves.length; r.msg = c.msg(); r.missing = c.q('.pc-missing').textContent; r.movs0 = c.fake.log.movements.length;
    c.q('[data-step=materials] .pc-accept').click(); r.after = c.q('[data-step=materials]').dataset.state; r.chipsDespues = c.chips();
    r.guardar = [...c.host.querySelectorAll('.pc-savekit button')].map((x) => [x.hidden, x.textContent]);
    await c.saved(); r.saves2 = c.saves.length; r.movs = c.fake.log.movements.length;
    c = window.__boot(Object.assign({ patient: 'q', state: window.__ready(), cfg: { ai: AIOK } }, LIMP)); await window.__wait(100);
    c.q('.nt-kitnote .pc-ai-btn').click(); await window.__wait(60); r.antes = c.chips();
    c.q('[aria-label="Quitar Limpieza"]').click(); r.quitado = c.chips(); r.recQuitado = Object.keys(c.api.state().service.kit);
    return r;
  }, [LIMP, AIOK]));
  assert.deepEqual(out.loading, ['Buscando sugerencia…', true, true, []]); assert.equal(out.dobleClic, 1, 'no se pide dos veces');
  assert.deepEqual(out.invokes, [['material-suggest', { body: { service_id: 's-limp', location_id: 'L1' } }]], 'solo servicio y ubicación: sin paciente ni cita');
  assert.deepEqual(out.chips, ['Guantes ×2 · IA ✕', 'Resina A2 ×0.5 · IA ✕'], 'ionómero (sin existencia) e insumo desconocido se omiten');
  assert.deepEqual(out.notes, ['Limpieza: Material sugerido por IA: confírmalo en «Material»']);
  assert.deepEqual([out.rec.status, out.rec.src, out.rec.c, out.rec.notes], ['ok', 'ai', [{ item_id: 'guantes', qty: 2 }, { item_id: 'resina', qty: 0.5 }], []]); assert.equal(out.botones, 0);
  assert.equal(out.state, 'proposed'); assert.equal(out.datum.indexOf('Sugerido por IA, por confirmar: '), 0); assert.equal(out.acc, 'Confirmar el material sugerido');
  assert.equal(out.hint, 'Sugerido por IA a partir de tu inventario: revisa cantidades. Se descuenta al firmar.');
  assert.equal(out.saves, 0); assert.match(out.msg, /Confirma el material sugerido/); assert.match(out.missing, /confirmar el material sugerido/); assert.equal(out.movs0, 0, 'nada se descuenta sin confirmar y firmar');
  assert.equal(out.after, 'done'); assert.equal(out.guardar[0][0], false); assert.equal(out.guardar[0][1], 'Guardar como kit de Limpieza');
  assert.equal(out.saves2, 1); assert.equal(out.movs, 1);
  assert.equal(out.antes.length, 2); assert.deepEqual(out.quitado, []); assert.deepEqual(out.recQuitado, []);
});

test('IA: sin renglones útiles → aviso y sigue «sin kit» (se puede reintentar)', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async ([LIMP]) => {
    const r = {}, run = async (name, ai) => { const c = window.__boot(Object.assign({ patient: name, state: window.__ready(), cfg: { ai } }, LIMP)); await window.__wait(100); c.q('.nt-kitnote .pc-ai-btn').click(); await window.__wait(60); return c; };
    let c = await run('a', { ok: true, items: [] }); r.vacio = [c.q('[data-ai-note]').textContent, c.chips(), c.api.state().service.kit['s-limp'].status, c.host.querySelectorAll('.pc-ai-btn').length, c.q('[data-step=materials]').dataset.state];
    c = await run('b', { ok: true, items: [{ item_id: 'ionomero', quantity: 1 }, { item_id: 'guantes', quantity: 0 }] }); r.sinExistencia = [c.q('[data-ai-note]').textContent, c.chips(), c.api.state().service.kit['s-limp'].status];
    c = await run('c', { ok: true, items: [{ item_id: 'guantes', quantity: 2 }] }); r.ia = c.chips();
    return r;
  }, [LIMP]));
  assert.deepEqual(out.vacio, ['La IA no encontró material de tu inventario para este servicio.', [], 'nokit', 2, 'todo']);
  assert.deepEqual(out.sinExistencia, ['La IA no encontró material de tu inventario para este servicio.', [], 'nokit']);
  assert.deepEqual(out.ia, ['Guantes ×2 · IA ✕']);
});

test('IA: cada código de error y los fallos de red muestran su aviso, sin dejar estado a medias', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async ([LIMP]) => {
    const r = {}, ctx = (body) => Object.assign(new Error('Edge Function returned a non-2xx status code'), { name: 'FunctionsHttpError', context: { json: async () => body } });
    const run = async (name, ai) => { const c = window.__boot(Object.assign({ patient: name, state: window.__ready(), cfg: { ai } }, LIMP)); await window.__wait(100); c.q('.nt-kitnote .pc-ai-btn').click(); await window.__wait(60);
      return [c.q('[data-ai-note]') && c.q('[data-ai-note]').textContent, c.q('[data-ai-note]') && c.q('[data-ai-note]').className, c.api.state().service.kit['s-limp'].status, c.chips(), c.host.querySelectorAll('.pc-ai-btn:not([disabled])').length, c.q('[data-step=materials]').dataset.state]; };
    r.quotaMsg = await run('a', { ok: false, code: 'quota', error: 'Hoy ya usaste 20 sugerencias.' });
    r.quotaSin = await run('b', { ok: false, code: 'quota' });
    r.credits = await run('c', { ok: false, code: 'credits' }); r.forbidden = await run('d', { ok: false, code: 'forbidden' }); r.noInv = await run('e', { ok: false, code: 'no_inventory' });
    r.otro = await run('f', { ok: false, code: 'raro' }); r.sinCodigo = await run('g', { ok: false });
    r.http402 = await run('h', { httpError: ctx({ ok: false, code: 'credits', error: '' }) }); r.http403 = await run('i', { httpError: ctx({ ok: false, code: 'forbidden', error: 'Solo administradores.' }) });
    r.httpSinCuerpo = await run('j', { httpError: new Error('boom') }); r.httpCuerpoRoto = await run('k', { httpError: Object.assign(new Error('boom'), { context: { json: async () => { throw new Error('no json'); } } }) });
    r.red = await run('l', { throw: new TypeError('Failed to fetch') }); r.nulo = await run('m', null); r.raro = await run('n', { ok: true, items: 'x' });
    return r;
  }, [LIMP]));
  const base = ['pc-err', 'nokit', [], 2, 'todo'], row = (t) => [t, ...base];
  assert.deepEqual(out.quotaMsg, row('Hoy ya usaste 20 sugerencias.')); assert.equal(out.quotaSin[0].length > 10, true); assert.deepEqual(out.quotaSin.slice(1), base);
  assert.deepEqual(out.credits, row('Sin créditos de IA: recarga en Mi cuenta.')); assert.deepEqual(out.forbidden, row('Tu rol no puede pedir sugerencias de material.')); assert.deepEqual(out.noInv, row('No hay insumos con existencia en esta ubicación.'));
  assert.deepEqual(out.otro, row('No se pudo obtener la sugerencia. Intenta de nuevo.')); assert.deepEqual(out.sinCodigo, row('No se pudo obtener la sugerencia. Intenta de nuevo.'));
  assert.deepEqual(out.http402, row('Sin créditos de IA: recarga en Mi cuenta.')); assert.deepEqual(out.http403, row('Solo administradores.'));
  for (const k of ['httpSinCuerpo', 'httpCuerpoRoto', 'red', 'nulo', 'raro']) assert.deepEqual(out[k], row('No se pudo obtener la sugerencia. Intenta de nuevo.'), k);
});

test('IA: carrera — si cambian el servicio o la ubicación durante la llamada, la respuesta tardía no mete material', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async ([LIMP, AIOK]) => {
    const r = {};
    let c = window.__boot(Object.assign({ patient: 'a', state: window.__ready(), cfg: { ai: AIOK, aiDelay: 80 } }, LIMP)); await window.__wait(100);
    c.q('.nt-kitnote .pc-ai-btn').click(); await window.__wait(10);
    c.q('[aria-label="Quitar Limpieza"]').click(); await window.__wait(20); await c.addService('Limpieza'); await window.__wait(200);
    r.quitarYVolver = [c.chips(), c.api.state().service.kit['s-limp'].status, c.api.state().service.kit['s-limp'].src || '', c.q('[data-step=materials]').dataset.state, c.host.querySelectorAll('.pc-ai-btn:not([disabled])').length];
    c = window.__boot(Object.assign({ patient: 'b', state: window.__ready(), cfg: { ai: AIOK, aiDelay: 80 } }, LIMP)); await window.__wait(100);
    c.q('.nt-kitnote .pc-ai-btn').click(); await window.__wait(10);
    c.q('[aria-label="Quitar Limpieza"]').click(); await window.__wait(200);
    r.quitar = [c.chips(), Object.keys(c.api.state().service.kit), c.api.state().materials.items.length];
    c = window.__boot(Object.assign({ patient: 'c', state: window.__ready(), cfg: { ai: AIOK, aiDelay: 80 } }, LIMP)); await window.__wait(100);
    c.q('.nt-kitnote .pc-ai-btn').click(); await window.__wait(10);
    c.api.state().materials.location = 'L9'; await window.__wait(200);
    r.ubicacion = [c.chips(), c.api.state().service.kit['s-limp'].status, c.api.state().materials.items.length];
    return r;
  }, [LIMP, AIOK]));
  assert.deepEqual(out.quitarYVolver, [[], 'nokit', '', 'todo', 2], 'la respuesta vieja no toca el servicio nuevo');
  assert.deepEqual(out.quitar, [[], [], 0]); assert.deepEqual(out.ubicacion, [[], 'nokit', 0]);
});

test('IA: una respuesta tardía tras «Sin material» o durante la firma no entra ni se descuenta', { skip }, async () => {
  const out = await withPage(390, (page) => page.evaluate(async ([LIMP, AIOK]) => {
    const r = {}, naBtn = (c) => [...c.host.querySelectorAll('.pc-na')].find((b) => b.textContent === 'Sin material');
    let c = window.__boot(Object.assign({ patient: 'a', state: window.__ready(), cfg: { ai: AIOK, aiDelay: 80 } }, LIMP)); await window.__wait(100);
    c.q('.nt-kitnote .pc-ai-btn').click(); await window.__wait(10);
    naBtn(c).click(); await window.__wait(200);
    r.sinMaterial = [c.chips(), c.api.state().materials.items.length, c.api.state().materials.na, c.q('[data-step=materials]').dataset.state];
    c = window.__boot(Object.assign({ patient: 'b', state: window.__ready(), cfg: { ai: AIOK, aiDelay: 80 } }, LIMP)); await window.__wait(100);
    c.q('.nt-kitnote .pc-ai-btn').click(); await window.__wait(10);
    naBtn(c).click(); await c.save(); await window.__wait(200);
    if (c.saves.length) { c.saves[c.saves.length - 1].done(); await window.__wait(80); }
    r.firmando = [c.saves.length, c.api.state().materials.items.length, c.fake.log.movements.length];
    return r;
  }, [LIMP, AIOK]));
  assert.deepEqual(out.sinMaterial, [[], 0, true, 'na']);
  assert.equal(out.firmando[1], 0); assert.equal(out.firmando[2], 0, 'nada de IA se descuenta');
});

/* ---------- Parte del plan de tratamiento ligada a la cita (Fase 6) ---------- */
const PLAN = { executionId: 'ex1', label: 'Resina diente 36', serviceId: 's-resina', teeth: ['36'], surfaces: ['D', 'O'], status: 'accepted' };

test('plan: loadPlanItem entrega la parte aceptada (o en curso con la nota de esta consulta); sin permiso o sin la función no muestra nada; otro fallo avisa discreto', async () => {
  const row = (status) => ({ data: { execution_id: 'ex1', status, label: 'Resina diente 36', service_id: 's-resina', teeth: ['36'], surfaces: ['O', 'D'], plan_item_id: 'p', proposal_id: 'q', proposal_item_id: 'r' } });
  const run = async (res, state) => { const calls = []; globalThis.sb = { rpc: async (n, a) => { calls.push([n, a]); if (res instanceof Error) throw res; return res; } }; const out = await C.loadPlanItem({ id: 'cita1' }, state); delete globalThis.sb; return [out, calls]; };
  const [acc, calls] = await run(row('accepted'));
  assert.deepEqual(calls, [['smyl_appointment_procedure', { p_appointment_id: 'cita1' }]]);
  assert.deepEqual(acc, { item: { executionId: 'ex1', label: 'Resina diente 36', serviceId: 's-resina', teeth: ['36'], surfaces: ['O', 'D'], status: 'accepted' }, notice: '' });
  const mine = { plan: { executionId: 'ex1', linked: true, off: false } };
  assert.equal((await run(row('in_progress'), mine))[0].item.status, 'in_progress', 'en curso con la nota de esta consulta: sigue visible');
  assert.equal((await run(row('in_progress'), { plan: { executionId: 'otra', linked: true } }))[0].item, null);
  assert.equal((await run(row('in_progress')))[0].item, null, 'en curso por otra nota: no se ofrece');
  for (const st of ['completed', 'cancelled', 'deferred']) assert.equal((await run(row(st), mine))[0].item, null, st);
  assert.deepEqual((await run({ data: null }))[0], { item: null, notice: '' });
  assert.deepEqual((await run({ error: { code: '42501', message: 'permission denied' } }))[0], { item: null, notice: '' }, 'sin permiso: no se muestra, no es error');
  assert.deepEqual((await run({ error: { code: 'PGRST202', message: 'Could not find the function' } }))[0], { item: null, notice: '' }, 'migración sin aplicar');
  assert.deepEqual((await run({ error: { code: '500', message: 'boom' } }))[0], { item: null, notice: 'No se pudo leer la parte del plan de esta cita' });
  assert.deepEqual((await run(new Error('Failed to fetch')))[0], { item: null, notice: 'No se pudo leer la parte del plan de esta cita' });
  assert.deepEqual(await C.loadPlanItem(null, null), { item: null, notice: '' }, 'sin cita no se llama');
});

test('plan: la tarjeta avisa de la parte, siembra propuesta sin pisar lo del doctor y no reseembra al recargar', { skip }, async () => {
  const out = await withPage(1100, (page) => page.evaluate(async (PLAN) => {
    const r = {}, B = () => window.SmylProtocolChecklist.blank();
    // Aviso arriba de la nota.
    let c = window.__boot({ canInventory: false, patient: 'a', state: window.__ready({ service: window.__svcDone(['s-resina']) }), planItem: PLAN }); await window.__wait(80);
    r.aviso = [c.q('[data-pc-plan-line]').textContent, c.q('[data-pc-plan-check]').checked, c.q('[data-pc-plan-check]').disabled, c.q('.pc-plan-check').textContent, c.q('[data-pc-plan]').hidden];
    // Siembra: cita sin servicio, nota vacía.
    c = window.__boot({ canInventory: false, patient: 'b', appointment: { id: 'cita1', branchId: 'b1', serviceId: '', status: 'arrived' }, state: B(), planItem: PLAN }); await window.__wait(150);
    let s = c.api.state(); r.siembra = [s.service.items.map((x) => x.id), s.site.tooth, s.site.proposed, s.proc.id, s.proc.surfaces, s.plan];
    c = window.__boot({ canInventory: false, patient: 'b2', appointment: { id: 'cita1', branchId: 'b1', serviceId: '', status: 'arrived' }, state: B(), planItem: Object.assign({}, PLAN, { surfaces: [] }) }); await window.__wait(150);
    r.soloPieza = [c.api.state().site.tooth, c.api.state().site.proposed, c.api.state().proc.surfaces];
    // Sin pisar: el doctor ya puso servicio y pieza (otro servicio), o pieza y caras (resina).
    const mine = B(); mine.service = window.__svcDone(['s-endo']); mine.site.tooth = '46';
    c = window.__boot({ canInventory: false, patient: 'c', appointment: { id: 'cita1', branchId: 'b1', serviceId: '', status: 'arrived' }, state: mine, planItem: PLAN }); await window.__wait(150);
    s = c.api.state(); r.sinPisar = [s.service.items.map((x) => x.id), s.site.tooth, s.site.proposed];
    const mine2 = B(); mine2.service = window.__svcDone(['s-resina']); mine2.site.tooth = '46'; mine2.site.confirmed = true; mine2.proc.surfaces = ['M']; mine2.proc.id = 'resina'; mine2.proc.auto = false;
    c = window.__boot({ canInventory: false, patient: 'c2', state: mine2, planItem: PLAN }); await window.__wait(150);
    s = c.api.state(); r.sinPisar2 = [s.site.tooth, s.proc.surfaces, s.site.confirmed];
    // Recarga: la parte ya se sembró una vez; si el doctor vació la pieza, no vuelve.
    const again = B(); again.service = window.__svcDone(['s-resina']); again.plan = { executionId: 'ex1', linked: false, off: false };
    c = window.__boot({ canInventory: false, patient: 'd', state: again, planItem: PLAN }); await window.__wait(150);
    r.recarga = [c.api.state().site.tooth, c.api.state().proc.surfaces];
    // La parte llega tarde (setPlanItem) y un aviso discreto cuando la lectura falló.
    c = window.__boot({ canInventory: false, patient: 'e', state: window.__ready({ service: window.__svcDone(['s-resina']) }) }); await window.__wait(60); r.antes = c.q('[data-pc-plan]').hidden;
    c.api.setPlanItem({ item: PLAN, notice: '' }); await window.__wait(30); r.tarde = c.q('[data-pc-plan-line]').textContent;
    c = window.__boot({ canInventory: false, patient: 'f', state: window.__ready({ service: window.__svcDone(['s-resina']) }) }); await window.__wait(60);
    c.api.setPlanItem({ item: null, notice: 'No se pudo leer la parte del plan de esta cita' }); await window.__wait(30);
    r.aviso2 = [c.q('[data-pc-plan]').hidden, c.q('[data-pc-plan-note]').textContent, c.q('[data-pc-plan-check]').offsetParent === null, c.q('.pc-save').disabled];
    return r;
  }, PLAN));
  assert.deepEqual(out.aviso, ['Parte del plan: Resina diente 36 · pieza 36 · caras O-D', true, false, 'Esta consulta realiza «Resina diente 36»', false]);
  assert.deepEqual(out.siembra, [['s-resina'], '36', true, 'resina', ['O', 'D'], { executionId: 'ex1', linked: false, off: false }], 'servicio, pieza y caras de la parte; pieza y caras quedan «propuestas»');
  assert.deepEqual(out.soloPieza, ['36', true, []], 'la pieza sembrada queda «propuesta» (por confirmar)');
  assert.deepEqual(out.sinPisar, [['s-endo'], '46', false], 'lo que el doctor ya puso no se pisa'); assert.deepEqual(out.sinPisar2, ['46', ['M'], true]);
  assert.deepEqual(out.recarga, ['', []], 'se siembra una sola vez');
  assert.equal(out.antes, true); assert.equal(out.tarde, 'Parte del plan: Resina diente 36 · pieza 36 · caras O-D');
  assert.deepEqual(out.aviso2, [false, 'No se pudo leer la parte del plan de esta cita', true, false], 'el aviso no bloquea la consulta');
});

test('plan: casilla marcada = el primer guardado lleva la ejecución; desmarcada = nota normal; una vez ligada la casilla queda fija y no se vuelve a mandar', { skip }, async () => {
  const out = await withPage(1100, (page) => page.evaluate(async (PLAN) => {
    const r = {}, st0 = () => window.__ready({ service: window.__svcDone(['s-resina']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) });
    const draft = async (c) => { c.q('.pc-draft').click(); await window.__wait(5); return c.saves[c.saves.length - 1]; };
    // Marcada (por omisión): borrador → lleva la ejecución.
    let c = window.__boot({ canInventory: false, patient: 'a', state: st0(), planItem: PLAN }); await window.__wait(60);
    let sv = await draft(c); r.marcada = [sv.opts.execution, c.api.state().plan.linked]; sv.done(); await window.__wait(40);
    r.ligada = [c.api.state().plan, c.q('[data-pc-plan-check]').checked, c.q('[data-pc-plan-check]').disabled, c.q('.pc-plan-check').textContent];
    c.q('[data-pc-plan-check]').click(); await window.__wait(20); r.tras = [c.q('[data-pc-plan-check]').checked, c.api.state().plan.off];
    sv = await draft(c); r.segundo = [sv.opts.execution, sv.flags.revision];
    // Recarga con la nota ya ligada: sigue fija.
    const h = window.__remount(); r.recarga = [h.querySelector('[data-pc-plan-check]') === null];
    c = window.__boot({ canInventory: false, patient: 'a2', state: c.api.state(), planItem: Object.assign({}, PLAN, { status: 'in_progress' }) }); await window.__wait(60);
    r.recargada = [c.q('[data-pc-plan-check]').checked, c.q('[data-pc-plan-check]').disabled, c.q('.pc-plan-check').textContent];
    // Desmarcada: nota normal, sin ejecución; y no se puede ligar después.
    c = window.__boot({ canInventory: false, patient: 'b', state: st0(), planItem: PLAN }); await window.__wait(60);
    const cb = c.q('[data-pc-plan-check]'); cb.checked = false; cb.dispatchEvent(new Event('change', { bubbles: true })); await window.__wait(10);
    r.off = c.api.state().plan.off; sv = await draft(c); r.desmarcada = [sv.opts.execution === undefined, 'execution' in sv.opts, c.api.state().plan.linked]; sv.done(); await window.__wait(40);
    r.despues = [c.q('[data-pc-plan-check]').checked, c.q('[data-pc-plan-check]').disabled];
    sv = await draft(c); r.sigue = sv.opts.execution === undefined;
    // Firma: la ejecución viaja en el primer guardado también al firmar.
    c = window.__boot({ canInventory: false, patient: 'c', state: st0(), planItem: PLAN }); await window.__wait(60);
    c.sign(); await window.__wait(5); r.firma = c.saves[0] && c.saves[0].opts.execution;
    return r;
  }, PLAN));
  assert.deepEqual(out.marcada, [{ id: 'ex1' }, false], 'el estado solo dice «ligada» cuando el guardado salió bien');
  assert.deepEqual(out.ligada, [{ executionId: 'ex1', linked: true, off: false }, true, true, 'Ligada a «Resina diente 36»']);
  assert.deepEqual(out.tras, [true, false], 'ligada: no se puede desmarcar');
  assert.deepEqual(out.segundo, [undefined, 1], 'la ejecución solo viaja en el primer guardado');
  assert.deepEqual(out.recargada, [true, true, 'Ligada a «Resina diente 36»']);
  assert.equal(out.off, true); assert.deepEqual(out.desmarcada, [true, false, false]);
  assert.deepEqual(out.despues, [false, true], 'guardada sin la parte: ya no se puede ligar'); assert.equal(out.sigue, true);
  assert.deepEqual(out.firma, { id: 'ex1' });
});

test('plan: nota ya guardada (borrador) cuando llega la parte: no promete «realizada», no manda la ejecución y no queda ligada', { skip }, async () => {
  const out = await withPage(1100, (page) => page.evaluate(async (PLAN) => {
    const r = {}, st0 = () => window.__ready({ service: window.__svcDone(['s-resina']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) });
    const c = window.__boot({ canInventory: false, patient: 'tarde', state: st0() }); await window.__wait(60);
    c.q('.pc-draft').click(); await window.__wait(5); c.saves[c.saves.length - 1].done(); await window.__wait(40);
    r.revision = c.api.state().note.revision;
    c.api.setPlanItem({ item: PLAN, notice: '' }); await window.__wait(30);
    r.casilla = [c.q('[data-pc-plan-check]').checked, c.q('[data-pc-plan-check]').parentNode.hidden, c.q('[data-pc-plan-note]').textContent];
    c.q('.pc-save').click();
    r.hoja = [...c.host.querySelectorAll('.nt-sum dd')].filter((d) => !d.hidden).map((d) => d.textContent);
    const n0 = c.saves.length; c.sign(); await window.__wait(5);
    const sv = c.saves[n0]; r.firma = sv ? ['execution' in sv.opts, c.api.state().plan.linked] : null;
    return r;
  }, PLAN));
  assert.equal(out.revision, 1, 'el borrador ya tiene revisión');
  assert.deepEqual(out.casilla, [false, true, 'Esta nota ya se guardó sin ligar la parte; regístrala desde Procedimientos aceptados.']);
  assert.ok(!out.hoja.some((t) => /realizada en el plan/.test(t)), JSON.stringify(out.hoja));
  assert.deepEqual(out.firma, [false, false], 'no manda la ejecución y no queda ligada');
});

test('plan: la hoja de firma dice que la parte queda realizada; desmarcada o sin parte, no lo dice', { skip }, async () => {
  const out = await withPage(1100, (page) => page.evaluate(async (PLAN) => {
    const r = {}, st0 = () => window.__ready({ service: window.__svcDone(['s-resina']), materials: Object.assign(window.SmylProtocolChecklist.blank().materials, { na: true }) });
    const sheet = (c) => { c.confirmSafety(); c.q('.pc-save').click(); return [...c.host.querySelectorAll('.nt-sum dd')].filter((d) => !d.hidden).map((d) => d.textContent); };
    let c = window.__boot({ canInventory: false, patient: 'a', state: st0(), planItem: PLAN }); await window.__wait(60); r.con = sheet(c);
    c = window.__boot({ canInventory: false, patient: 'b', state: st0(), planItem: PLAN }); await window.__wait(60);
    const cb = c.q('[data-pc-plan-check]'); cb.checked = false; cb.dispatchEvent(new Event('change', { bubbles: true })); r.sin = sheet(c);
    c = window.__boot({ canInventory: false, patient: 'c', state: st0() }); await window.__wait(60); r.nada = sheet(c);
    return r;
  }, PLAN));
  assert.ok(out.con.includes('Al firmar, «Resina diente 36» queda como realizada en el plan.'), JSON.stringify(out.con));
  assert.ok(!out.sin.some((t) => /realizada en el plan/.test(t)), 'casilla desmarcada: no dice nada del plan');
  assert.ok(!out.nada.some((t) => /realizada en el plan/.test(t)), 'sin parte: no dice nada del plan');
});

test('plan: la tarjeta muestra el texto del servidor con textContent y no se sirve CSS ni cambia nada fuera de lo pedido', () => {
  assert.doesNotMatch(source.slice(source.indexOf('function planBlock()'), source.indexOf('function draw()')), /innerHTML/);
  for (const [f, re] of [['smyl-consultorio.js', /C\.loadPlanItem\(planAppt \? \{ id: planAppt\.id \} : null, state\.protocol\[dr\.id\]\)/], ['smyl-patient-360.js', /loadPlanItem\(planRow\?\{id:planRow\.id\}:null,s\.protocol\)/]]) assert.match(read(f), re, f + ' lee la parte de la cita y se la pasa a la tarjeta');
  assert.match(read('smyl-consultorio.js'), /if \(dr\.ctl === planCtl\) planCtl\.setPlanItem\(res\)/, 'una tarjeta ya cerrada no recibe la parte');
});
