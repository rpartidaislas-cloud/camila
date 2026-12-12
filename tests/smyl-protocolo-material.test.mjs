// Protocolo de hoy: material del inventario (selector con existencias, descuento solo después de guardar la nota)
// y pieza elegida en el odontograma. Sin Postgres: la lógica de lotes es pura y la pantalla usa un Supabase de mentira
// que imita las reglas del servidor (lote obligatorio, sin caducados, existencia suficiente, clave idempotente).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const C = require('../smyl-protocol-checklist.js');
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const chromium = (() => { try { return require('playwright').chromium; } catch { return null; } })();

const TODAY = '2026-12-06';
const lot = (item, id, code, exp, qty, loc = 'L1') => ({ location_id: loc, item_id: item, lot_id: id, lot_code: code, serial_number: '', expires_on: exp, on_hand: qty });

test('stockItems: solo existencia utilizable; el tope sale de los lotes sin caducar', () => {
  const snap = [
    { item_id: 'a', item_name: 'Resina A2', unit: 'jeringa', on_hand: 14, usable_on_hand: 14 },
    { item_id: 'b', item_name: 'Anestésico', unit: 'cartucho', on_hand: 20, usable_on_hand: 8, expired_on_hand: 12 },
    { item_id: 'c', item_name: 'Solo caducado', unit: 'pieza', on_hand: 5, usable_on_hand: 0, expired_on_hand: 5 },
    { item_id: 'd', item_name: 'Sin existencia', unit: 'pieza', on_hand: 0, usable_on_hand: 0 },
    { item_id: 'e', item_name: 'Guantes', unit: 'par', on_hand: 3 }
  ];
  const lots = [lot('b', 'b1', 'B1', '2026-12-01', 12), lot('b', 'b2', 'B2', '2027-03-01', 8), lot('c', 'c1', 'C1', '2026-11-01', 5), lot('a', null, '', null, 14)];
  const out = C.stockItems(snap, lots, [{ id: 'a', track_lot: false }, { id: 'b', track_lot: true }, { id: 'c', track_lot: true }, { id: 'e', track_lot: false }], TODAY);
  assert.deepEqual(out.map((x) => [x.name, x.cap, x.track_lot]), [['Anestésico', 8, true], ['Guantes', 3, false], ['Resina A2', 14, false]]);
  // Con lotes pero sin saber si lleva lote: se infiere por los lotes.
  assert.equal(C.stockItems([snap[1]], lots, [], TODAY)[0].track_lot, true);
  // Si los lotes no se pudieron leer, un producto con lote no se ofrece (no se inventa existencia).
  assert.deepEqual(C.stockItems([snap[1]], [], [{ id: 'b', track_lot: true }], TODAY), []);
});

test('planConsumption: el lote que caduca antes sale primero, se reparte entre lotes y no usa caducados', () => {
  const lots = [lot('b', 'b-tarde', 'T', '2027-06-01', 10), lot('b', 'b-pronto', 'P', '2026-12-20', 3), lot('b', 'b-vencido', 'V', '2026-12-05', 50), lot('b', 'b-sin', 'S', null, 4)];
  const item = { item_id: 'b', name: 'Anestésico', qty: 5, track_lot: true };
  const r = C.planConsumption([item], lots, TODAY);
  assert.deepEqual(r.lines.map((l) => [l.lot_id, l.quantity]), [['b-pronto', 3], ['b-tarde', 2]]);
  assert.ok(!r.lines.some((l) => l.lot_id === 'b-vencido'), 'un lote caducado nunca se usa');
  // Un lote que caduca hoy todavía sirve; sin fecha va al final.
  const hoy = C.planConsumption([{ ...item, qty: 1 }], [lot('b', 'b-hoy', 'H', TODAY, 1), lot('b', 'b-sin', 'S', null, 4)], TODAY);
  assert.deepEqual(hoy.lines.map((l) => l.lot_id), ['b-hoy']);
  // Más de lo que hay en lotes vigentes: error claro y ninguna línea.
  const poco = C.planConsumption([{ ...item, qty: 18 }], lots, TODAY);
  assert.match(poco.error, /No alcanza Anestésico/); assert.equal(poco.lines, undefined);
  // Solo caducado: no hay nada que descontar.
  assert.match(C.planConsumption([item], [lot('b', 'x', 'X', '2026-01-01', 9)], TODAY).error, /No alcanza/);
  // Sin lote: una sola línea con lote nulo.
  assert.deepEqual(C.planConsumption([{ item_id: 'a', name: 'Resina', qty: 2, track_lot: false }], [], TODAY).lines, [{ item_id: 'a', lot_id: null, quantity: 2, unit_cost: null }]);
});

test('eligibleLocations: con sucursal conocida solo las suyas (nunca las de otras); sin sucursal, todas las activas', () => {
  const locs = [{ id: '1', branch_id: 'bA', active: true }, { id: '2', branch_id: 'bB', active: true }, { id: '3', branch_id: 'bA', active: false }];
  assert.deepEqual(C.eligibleLocations(locs, 'bA').map((l) => l.id), ['1']);
  assert.deepEqual(C.eligibleLocations(locs, 'bZ'), [], 'una sucursal sin almacén no ofrece los de otras');
  assert.deepEqual(C.eligibleLocations(locs, '').map((l) => l.id), ['1', '2']);
  assert.ok(C.todayKey(new Date('2026-12-06T23:30:00-06:00')) >= '2026-12-07', 'a las 23:30 de México ya es 7 en UTC: se toma la fecha más tardía');
});

/* ---------- Pantalla con un Supabase de mentira ---------- */
const FAKE = `
window.__makeSb = function (cfg) {
  const log = { rpc: [], movements: [] };
  const items = cfg.items, lots = cfg.lots.map((l) => Object.assign({}, l)), today = cfg.today;
  const expired = (l) => l.expires_on && l.expires_on < today;
  const balance = (loc, item, lotId) => lots.filter((l) => l.location_id === loc && l.item_id === item && (l.lot_id || null) === (lotId || null)).reduce((t, l) => t + Number(l.on_hand), 0);
  const err = (message, code) => Object.assign(new Error(message), { code, message });
  const table = (rows) => { const q = { select: () => q, eq: () => q, then: (ok, ko) => Promise.resolve({ data: rows, error: null }).then(ok, ko) }; return q; };
  const rpcs = {
    smyl_inventory_snapshot: (a) => {
      if (cfg.snapshotError) return { error: cfg.snapshotError };
      return { data: items.map((it) => { const mine = lots.filter((l) => l.location_id === a.p_location_id && l.item_id === it.id); const on = mine.reduce((t, l) => t + Number(l.on_hand), 0), ex = mine.filter(expired).reduce((t, l) => t + Number(l.on_hand), 0);
        return { location_id: a.p_location_id, item_id: it.id, item_name: it.name, unit: it.unit, on_hand: on, usable_on_hand: Math.max(on - ex, 0), expired_on_hand: ex }; }) };
    },
    smyl_inventory_lot_stock: (a) => ({ data: lots.filter((l) => l.location_id === a.p_location_id) }),
    smyl_inventory_operation_status: (a) => ({ data: { found: log.movements.some((m) => m.key === a.p_idempotency_key) } }),
    smyl_declare_no_material: (a) => ({ data: { ok: true } }),
    smyl_sign_clinical_note: () => ({ data: { ok: true } }),
    smyl_post_inventory_movement: (a) => {
      const hit = log.movements.find((m) => m.key === a.p_idempotency_key); if (hit) return { data: hit.id };
      if (a.p_movement_type !== 'consumption') return { error: err('Tipo no permitido', '22023') };
      const taken = [];
      for (const ln of a.p_lines) {
        const it = items.find((x) => x.id === ln.item_id);
        if (it.track_lot && !ln.lot_id) return { error: err('El insumo requiere lote.', '23514') };
        const l = lots.find((x) => x.item_id === ln.item_id && (x.lot_id || null) === (ln.lot_id || null) && x.location_id === a.p_source_location_id);
        if (ln.lot_id && l && expired(l)) return { error: err('No se puede consumir un lote caducado; regístralo como merma.', '23514') };
        if (balance(a.p_source_location_id, ln.item_id, ln.lot_id) < ln.quantity) return { error: err('Existencia insuficiente en la ubicación y lote seleccionados.', '23514') };
      }
      for (const ln of a.p_lines) { const l = lots.find((x) => x.item_id === ln.item_id && (x.lot_id || null) === (ln.lot_id || null) && x.location_id === a.p_source_location_id); l.on_hand -= ln.quantity; taken.push(ln); }
      log.movements.push({ id: a.p_id, key: a.p_idempotency_key, args: a }); return { data: a.p_id };
    }
  };
  const sb = {
    from: (t) => table(t === 'smyl_inventory_locations' ? cfg.locations : t === 'smyl_inventory_items' ? items.map((i) => ({ id: i.id, track_lot: i.track_lot })) : []),
    rpc: async (name, args) => {
      log.rpc.push([name, JSON.parse(JSON.stringify(args))]);
      if (cfg.statusFail && name === 'smyl_inventory_operation_status' && cfg.statusFail.left > 0) { cfg.statusFail.left--; return { error: new Error('Failed to fetch') }; }
      if (cfg.postDelay && name === 'smyl_post_inventory_movement') await new Promise((ok) => setTimeout(ok, cfg.postDelay));
      if (cfg.failPost && name === 'smyl_post_inventory_movement' && cfg.failPost.left > 0) {
        cfg.failPost.left--;
        if (cfg.failPost.mode === 'lost') rpcs[name](args);                  // llegó al servidor pero la respuesta se perdió
        return { error: cfg.failPost.error || new Error('Failed to fetch') };
      }
      return rpcs[name](args);
    }
  };
  return { sb, log, lots };
};
window.__boot = function (o) {
  const cfg = Object.assign({ today: '${TODAY}', locations: [{ id: 'L1', name: 'Consultorio 1', branch_id: 'b1', active: true }],
    items: [{ id: 'resina', name: 'Resina A2', unit: 'jeringa', track_lot: false }, { id: 'anest', name: 'Articaína cartucho', unit: 'cartucho', track_lot: true }, { id: 'guantes', name: 'Guantes', unit: 'par', track_lot: false }, { id: 'viejo', name: 'Adhesivo caducado', unit: 'frasco', track_lot: true }, { id: 'agotado', name: 'Ionómero', unit: 'frasco', track_lot: false }],
    lots: [{ location_id: 'L1', item_id: 'resina', lot_id: null, expires_on: null, on_hand: 14 }, { location_id: 'L1', item_id: 'guantes', lot_id: null, expires_on: null, on_hand: 2 },
      { location_id: 'L1', item_id: 'anest', lot_id: 'a-tarde', lot_code: 'T', expires_on: '2027-06-01', on_hand: 10 }, { location_id: 'L1', item_id: 'anest', lot_id: 'a-pronto', lot_code: 'P', expires_on: '2026-12-20', on_hand: 3 }, { location_id: 'L1', item_id: 'anest', lot_id: 'a-vencido', lot_code: 'V', expires_on: '2026-12-01', on_hand: 40 },
      { location_id: 'L1', item_id: 'viejo', lot_id: 'v1', lot_code: 'V1', expires_on: '2026-10-01', on_hand: 6 }] }, o.cfg || {});
  const fake = window.__makeSb(cfg); window.sb = fake.sb; window.__fake = fake;
  const host = document.getElementById('host'), saves = []; let appointment = o.appointment === undefined ? { id: 'cita1', branchId: 'b1' } : o.appointment;
  const st = window.SmylProtocolChecklist.blank();
  Object.assign(st, o.state || {}); window.__st = st;
  const api = window.SmylProtocolChecklist.mount(host, { patient: 'pac1', tenant: 't1', canInventory: o.canInventory !== false, appointment: () => appointment, safety: () => ({ allergyText: 'Sin alergias' }),
    saveNote: (prefill, flags) => new Promise((ok) => saves.push({ prefill, flags, done: () => ok({ noteId: flags.noteId, revision: 1 }) })), state: st, onChange: (s) => { window.__st = s; } });
  window.__saves = saves; window.__api = api;
  window.__opts = { patient: 'pac1', tenant: 't1', canInventory: o.canInventory !== false, appointment: () => appointment, safety: () => ({ allergyText: 'Sin alergias' }), saveNote: (prefill, flags) => new Promise((ok) => saves.push({ prefill, flags, done: () => ok({ noteId: flags.noteId, revision: 1 }) })), onChange: (s) => { window.__st = s; } };
  return api;
};
// Lo que hace la ficha al refrescar las notas: vuelve a montar la tarjeta desde el estado guardado (s.protocol).
window.__remount = () => { const h = document.createElement('div'); h.id = 'host2'; document.body.append(h); return window.SmylProtocolChecklist.mount(h, Object.assign({}, window.__opts, { state: window.__st })); };
window.__posts = () => window.__fake.log.rpc.filter((c) => c[0] === 'smyl_post_inventory_movement').length;
window.__svc = (extra) => Object.assign({ items: [{ id: 's1', name: 'Resina' }], seeded: true, proposed: false, kit: { s1: { status: 'nokit', c: [], notes: [] } } }, extra || {});
// El descuento y la cuenta corren al FIRMAR (el borrador solo guarda la nota): «Firmar nota» → casilla → «Firmar».
window.__sign = () => { const h = document.getElementById('host'); h.querySelector('.pc-save').click(); const cb = h.querySelector('.nt-sign input[type=checkbox]'); cb.checked = true; cb.dispatchEvent(new Event('change', { bubbles: true })); h.querySelector('.pc-sign-go').click(); };
window.__calls = () => window.__fake.log.rpc.filter((c) => !['smyl_list_treatments', 'smyl_sign_clinical_note', 'smyl_list_informed_consents', 'smyl_consulta_tooth_evidence'].includes(c[0]));
window.__wait = (ms) => new Promise((ok) => setTimeout(ok, ms || 30));
window.__ready = (extra) => { const s = window.SmylProtocolChecklist.blank(); s.allergies.done = true; s.site.tooth = '36'; s.site.confirmed = true; s.site.at = '2026-12-06T10:00:00.000Z'; s.anesthesia.none = true; s.did.text = 'Resina clase I'; return Object.assign(s, extra || {}); };
`;

async function withPage(width, fn, height = 800) {
  const browser = await chromium.launch(); const page = await browser.newPage({ viewport: { width, height } }); page.setDefaultTimeout(5000);
  try {
    await page.setContent('<div id="host"></div>');
    await page.addStyleTag({ content: read('smyl-dental-record.css') });
    for (const f of ['smyl-procedure-safety.js', 'smyl-tooth-map.js', 'smyl-consulta-plantillas.js', 'smyl-protocol-checklist.js']) await page.addScriptTag({ content: read(f) });
    await page.addStyleTag({ content: read('smyl-protocol-checklist.css') });
    await page.addScriptTag({ content: FAKE });
    await fn(page);
  } finally { await browser.close(); }
}
const skip = !chromium && 'Playwright no está instalado';

test('selector de material: lista con existencias, tope por existencia, sin caducados ni agotados, chips y búsqueda', { skip }, async () => {
  await withPage(390, async (page) => {
    const out = await page.evaluate(async () => {
      window.__boot({ state: window.__ready() });
      const host = document.getElementById('host'), q = (s) => host.querySelector(s), r = {};
      q('.pc-add-mat').click(); await window.__wait();
      r.rows = [...host.querySelectorAll('.pc-mrow .pc-mname')].map((e) => e.textContent); r.units = [...host.querySelectorAll('.pc-munit')].map((e) => e.textContent);
      const plusOf = (name) => host.querySelector('[aria-label="Más ' + name + '"]'), qtyOf = (id) => host.querySelector('[data-pc-mqty="' + id + '"]').textContent;
      for (let i = 0; i < 5; i++) plusOf('Guantes').click();
      r.guantesTope = qtyOf('guantes'); r.guantesPlusOff = plusOf('Guantes').disabled;
      plusOf('Resina A2').click();
      r.chips = [...host.querySelectorAll('.pc-mat-chip')].map((e) => e.textContent.replace(/\s+/g, ' ').trim());
      r.summary = q('[data-step=materials] .pc-dat').textContent;
      const search = q('input[type=search]'); search.value = 'resi'; search.dispatchEvent(new Event('input', { bubbles: true }));
      r.filtered = [...host.querySelectorAll('.pc-mrow .pc-mname')].map((e) => e.textContent);
      search.value = 'zzz'; search.dispatchEvent(new Event('input', { bubbles: true })); r.none = q('.pc-picker').textContent.includes('Ningún material coincide');
      r.noPostYet = window.__fake.log.rpc.filter((c) => c[0] === 'smyl_post_inventory_movement').length;
      r.loc = window.__fake.log.rpc.filter((c) => c[0] === 'smyl_inventory_snapshot').map((c) => c[1].p_location_id);
      return r;
    });
    assert.ok(out.units.includes('Unidad: jeringa'), 'se muestra la unidad del insumo');
    assert.deepEqual(out.rows, ['Articaína cartucho · 13 disponibles', 'Guantes · 2 disponibles', 'Resina A2 · 14 disponibles'], 'el lote caducado no suma, el producto solo con caducados y el agotado no salen');
    assert.equal(out.guantesTope, '2', 'el tope es la existencia'); assert.ok(out.guantesPlusOff);
    assert.deepEqual(out.chips, ['Guantes ×2 ✕', 'Resina A2 ×1 ✕']);
    assert.equal(out.summary, 'Guantes ×2, Resina A2 ×1');
    assert.deepEqual(out.filtered, ['Resina A2 · 14 disponibles']); assert.ok(out.none);
    assert.equal(out.noPostYet, 0, 'elegir material no descuenta nada'); assert.deepEqual(out.loc, ['L1']);
  });
});

test('se descuenta solo después de guardar la nota: un solo movimiento, lotes por caducidad, con paciente y cita', { skip }, async () => {
  await withPage(390, async (page) => {
    const out = await page.evaluate(async () => {
      window.__boot({ state: window.__ready() });
      const host = document.getElementById('host'), q = (s) => host.querySelector(s), r = {}, posts = () => window.__fake.log.rpc.filter((c) => c[0] === 'smyl_post_inventory_movement');
      q('.pc-add-mat').click(); await window.__wait();
      for (let i = 0; i < 5; i++) host.querySelector('[aria-label="Más Articaína cartucho"]').click();
      host.querySelector('[aria-label="Más Resina A2"]').click();
      window.__sign(); await window.__wait(5); r.prefill = window.__saves[0].prefill; r.postsBeforeSave = posts().length;
      // La nota no se guardó (se cerró el diálogo): sigue sin descontarse y la lista conserva lo elegido.
      await window.__wait(); r.postsStillNone = posts().length; r.stateKept = window.__st.materials.items.length;
      window.__saves[0].done(); await window.__wait(60);
      r.posts = posts().map((c) => c[1]); r.msg = host.textContent.includes('Material descontado'); r.reset = window.__st.materials.items.length;
      r.stock = window.__fake.lots.filter((l) => l.lot_id && l.item_id === 'anest').map((l) => [l.lot_id, l.on_hand]);
      return r;
    });
    assert.equal(out.prefill.did, 'Resina clase I. Pieza o zona: 36. Sin anestesia.\nMateriales: Articaína cartucho ×5, Resina A2 ×1', 'el material viaja a la nota como texto');
    assert.equal(out.postsBeforeSave, 0); assert.equal(out.postsStillNone, 0); assert.equal(out.stateKept, 2);
    assert.equal(out.posts.length, 1, 'un solo movimiento');
    const p = out.posts[0];
    assert.equal(p.p_movement_type, 'consumption'); assert.equal(p.p_source_location_id, 'L1'); assert.equal(p.p_patient_id, 'pac1'); assert.equal(p.p_appointment_id, 'cita1'); assert.equal(p.p_destination_location_id, null);
    assert.deepEqual(p.p_lines.map((l) => [l.item_id, l.lot_id, l.quantity]), [['anest', 'a-pronto', 3], ['anest', 'a-tarde', 2], ['resina', null, 1]]);
    assert.deepEqual(out.stock, [['a-tarde', 8], ['a-pronto', 0], ['a-vencido', 40]]);
    assert.ok(out.msg); assert.equal(out.reset, 0);
  });
});

test('si el descuento falla después de guardar: aviso claro, la lista se conserva y el reintento no duplica', { skip }, async () => {
  await withPage(390, async (page) => {
    const out = await page.evaluate(async () => {
      window.__boot({ state: window.__ready(), cfg: { failPost: { left: 1, mode: 'lost' } } });
      const host = document.getElementById('host'), q = (s) => host.querySelector(s), r = {}, posts = () => window.__fake.log.rpc.filter((c) => c[0] === 'smyl_post_inventory_movement');
      q('.pc-add-mat').click(); await window.__wait();
      host.querySelector('[aria-label="Más Resina A2"]').click(); host.querySelector('[aria-label="Más Resina A2"]').click();
      window.__sign(); await window.__wait(5); window.__saves[0].done(); await window.__wait(80);
      // La respuesta se perdió pero el servidor sí lo registró: se confirma por su clave y no se vuelve a enviar.
      r.postsAfterLost = posts().length; r.movements = window.__fake.log.movements.length; r.done = host.textContent.includes('Material descontado');
      return r;
    });
    assert.equal(out.postsAfterLost, 1, 'no se reenvía'); assert.equal(out.movements, 1); assert.ok(out.done);
  });
  await withPage(390, async (page) => {
    const out = await page.evaluate(async () => {
      window.__boot({ state: window.__ready(), cfg: { failPost: { left: 1, mode: 'before' } } });
      const host = document.getElementById('host'), q = (s) => host.querySelector(s), r = {}, posts = () => window.__fake.log.rpc.filter((c) => c[0] === 'smyl_post_inventory_movement');
      q('.pc-add-mat').click(); await window.__wait();
      host.querySelector('[aria-label="Más Resina A2"]').click(); host.querySelector('[aria-label="Más Resina A2"]').click();
      window.__sign(); await window.__wait(5); window.__saves[0].done(); await window.__wait(80);
      r.retryText = q('.pc-retry').textContent; r.retryShown = !q('.pc-retry').hidden; r.saveHidden = q('.pc-save').offsetParent === null && q('.pc-draft').offsetParent === null;
      r.chipsKept = host.querySelectorAll('.pc-mat-chip').length; r.chipsLocked = host.querySelector('.pc-mat-chip').disabled; r.savesBefore = window.__saves.length;
      q('.pc-retry .pc-primary').click(); await window.__wait(80);
      r.posts = posts().map((c) => [c[1].p_id, c[1].p_idempotency_key, c[1].p_occurred_at]); r.movements = window.__fake.log.movements.length; r.done = host.textContent.includes('Material descontado'); r.savesAfter = window.__saves.length;
      r.stock = window.__fake.lots.find((l) => l.item_id === 'resina').on_hand;
      return r;
    });
    assert.match(out.retryText, /El material no se pudo descontar/); assert.match(out.retryText, /Reintentar|reintentar/);
    assert.ok(out.retryShown); assert.ok(out.saveHidden, 'no se vuelve a ofrecer guardar ni firmar (no se reescribe la nota)');
    assert.equal(out.chipsKept, 1); assert.ok(out.chipsLocked); assert.equal(out.savesBefore, 1); assert.equal(out.savesAfter, 1);
    assert.equal(out.posts.length, 2); assert.deepEqual(out.posts[0], out.posts[1], 'mismo id, misma clave y misma hora en el reintento');
    assert.equal(out.movements, 1); assert.ok(out.done); assert.equal(out.stock, 12);
  });
});

test('la ficha vuelve a montar la tarjeta al guardar: la vista nueva no dice «no se pudo», comparte el resultado y hay una sola inserción', { skip }, async () => {
  await withPage(390, async (page) => {
    const out = await page.evaluate(async (pre) => {
      window.__boot({ state: window.__ready(), cfg: { postDelay: 120 } });
      const host = document.getElementById('host'), q = (s) => host.querySelector(s), r = {};
      q('.pc-add-mat').click(); await window.__wait();
      host.querySelector('[aria-label="Más Resina A2"]').click(); window.__sign(); await window.__wait(5);
      window.__saves[0].done();                       // onSaved; el descuento queda en curso
      await window.__wait(20);
      window.__remount(); const h2 = document.getElementById('host2');   // renderNotes vuelve a montar con s.protocol
      r.mientras = h2.textContent; r.busyBtn = h2.querySelector('.pc-retry .pc-primary').disabled;
      await window.__wait(300);
      r.despues = h2.textContent; r.viejo = host.textContent; r.posts = window.__posts(); r.movs = window.__fake.log.movements.length; r.stock = window.__fake.lots.find((l) => l.item_id === 'resina').on_hand;
      r.estado = window.__st.materials.items.length;
      return r;
    });
    assert.doesNotMatch(out.mientras, /no se pudo descontar/); assert.match(out.mientras, /Descontando el material/); assert.ok(out.busyBtn);
    assert.match(out.despues, /Material descontado/); assert.doesNotMatch(out.despues, /no se pudo descontar/); assert.match(out.viejo, /Material descontado/);
    assert.equal(out.posts, 1); assert.equal(out.movs, 1); assert.equal(out.stock, 13); assert.equal(out.estado, 0);
  });
  // La vista nueva se monta ANTES de que la nota avise que guardó: adopta el mismo descuento y no deja un formulario que pueda guardarse otra vez.
  await withPage(390, async (page) => {
    const out = await page.evaluate(async () => {
      window.__boot({ state: window.__ready(), cfg: { postDelay: 80 } });
      const host = document.getElementById('host'), q = (s) => host.querySelector(s), r = {};
      q('.pc-add-mat').click(); await window.__wait();
      host.querySelector('[aria-label="Más Resina A2"]').click(); window.__sign(); await window.__wait(5);
      window.__remount(); const h2 = document.getElementById('host2');
      window.__saves[0].done(); await window.__wait(250);
      r.nuevo = h2.textContent; r.items = h2.querySelectorAll('.pc-mat-chip').length; r.posts = window.__posts(); r.movs = window.__fake.log.movements.length;
      return r;
    });
    assert.match(out.nuevo, /Material descontado/); assert.equal(out.items, 0); assert.equal(out.posts, 1); assert.equal(out.movs, 1);
  });
});

test('reintento después de un éxito con respuesta perdida y la existencia ya agotada: termina por la clave, no con «No alcanza»', { skip }, async () => {
  await withPage(390, async (page) => {
    const out = await page.evaluate(async () => {
      window.__boot({ state: window.__ready(), cfg: { failPost: { left: 1, mode: 'lost' }, statusFail: { left: 1 } } });
      const host = document.getElementById('host'), q = (s) => host.querySelector(s), r = {};
      q('.pc-add-mat').click(); await window.__wait();
      host.querySelector('[aria-label="Más Guantes"]').click(); host.querySelector('[aria-label="Más Guantes"]').click();   // todo lo que hay: 2
      window.__sign(); await window.__wait(5); window.__saves[0].done(); await window.__wait(80);
      r.primero = q('.pc-retry').textContent; r.hay = window.__fake.lots.find((l) => l.item_id === 'guantes').on_hand;
      q('.pc-retry .pc-primary').click(); await window.__wait(80);
      r.final = host.textContent; r.posts = window.__posts(); r.movs = window.__fake.log.movements.length;
      return r;
    });
    assert.match(out.primero, /Descuento sin confirmar/); assert.doesNotMatch(out.primero, /no se pudo descontar/); assert.equal(out.hay, 0, 'el primer intento sí llegó y agotó la existencia');
    assert.match(out.final, /Material descontado/); assert.doesNotMatch(out.final, /No alcanza/); assert.equal(out.posts, 1, 'no se vuelve a enviar'); assert.equal(out.movs, 1);
  });
});

test('«Cerrar sin descontar» primero comprueba la clave: si el movimiento ya existe no dice que no se descontó', { skip }, async () => {
  await withPage(390, async (page) => {
    const out = await page.evaluate(async () => {
      window.__boot({ state: window.__ready(), cfg: { failPost: { left: 1, mode: 'lost' }, statusFail: { left: 1 } } });
      const host = document.getElementById('host'), q = (s) => host.querySelector(s), r = {};
      q('.pc-add-mat').click(); await window.__wait();
      host.querySelector('[aria-label="Más Resina A2"]').click(); window.__sign(); await window.__wait(5); window.__saves[0].done(); await window.__wait(80);
      q('.pc-retry .pc-btn:not(.pc-primary)').click(); await window.__wait(60);
      r.text = host.textContent; r.movs = window.__fake.log.movements.length;
      return r;
    });
    assert.match(out.text, /Material descontado/); assert.doesNotMatch(out.text, /El material no se descontó/); assert.equal(out.movs, 1);
  });
});

test('si no se puede comprobar la clave no se afirma nada: «Descuento sin confirmar», sin reenviar ni recalcular, y al cerrar se avisa que se revise Inventario', { skip }, async () => {
  await withPage(390, async (page) => {
    const out = await page.evaluate(async () => {
      // El POST llega al servidor pero la respuesta se pierde; la comprobación por clave falla tres veces seguidas.
      window.__boot({ state: window.__ready(), cfg: { failPost: { left: 1, mode: 'lost' }, statusFail: { left: 3 } } });
      const host = document.getElementById('host'), q = (s) => host.querySelector(s), r = {}, lotCalls = () => window.__fake.log.rpc.filter((c) => c[0] === 'smyl_inventory_lot_stock').length;
      q('.pc-add-mat').click(); await window.__wait();
      host.querySelector('[aria-label="Más Guantes"]').click(); host.querySelector('[aria-label="Más Guantes"]').click();
      window.__sign(); await window.__wait(5); window.__saves[0].done(); await window.__wait(80);
      r.t1 = q('.pc-retry').textContent; r.lots1 = lotCalls();
      q('.pc-retry .pc-primary').click(); await window.__wait(80);          // reintento con la comprobación fallando otra vez
      r.t2 = q('.pc-retry').textContent; r.posts2 = window.__posts(); r.lots2 = lotCalls();
      q('.pc-retry .pc-btn:not(.pc-primary)').click(); await window.__wait(80);   // cerrar: la comprobación falla por tercera vez
      r.cierre = host.textContent; r.movs = window.__fake.log.movements.length;
      return r;
    });
    assert.match(out.t1, /Descuento sin confirmar/); assert.doesNotMatch(out.t1, /no se pudo descontar/);
    assert.match(out.t2, /Descuento sin confirmar/); assert.equal(out.posts2, 1, 'no se vuelve a enviar'); assert.equal(out.lots2, out.lots1, 'no se recalculan los lotes');
    assert.match(out.cierre, /No se pudo comprobar si el material se descontó; revisa Inventario antes de registrarlo a mano/); assert.doesNotMatch(out.cierre, /El material no se descontó/);
    assert.equal(out.movs, 1);
  });
  // Y cuando la comprobación vuelve a funcionar, el reintento termina como éxito.
  await withPage(390, async (page) => {
    const out = await page.evaluate(async () => {
      window.__boot({ state: window.__ready(), cfg: { failPost: { left: 1, mode: 'lost' }, statusFail: { left: 2 } } });
      const host = document.getElementById('host'), q = (s) => host.querySelector(s);
      q('.pc-add-mat').click(); await window.__wait();
      host.querySelector('[aria-label="Más Resina A2"]').click(); window.__sign(); await window.__wait(5); window.__saves[0].done(); await window.__wait(80);
      q('.pc-retry .pc-primary').click(); await window.__wait(80); const mid = q('.pc-retry').hidden;
      q('.pc-retry .pc-primary').click(); await window.__wait(80);
      return { mid, fin: host.textContent, posts: window.__posts() };
    });
    assert.equal(out.mid, false); assert.match(out.fin, /Material descontado/); assert.equal(out.posts, 1);
  });
});

test('una sucursal sin ubicaciones no ofrece las de otras: «No hay ubicaciones…» y el material queda como nota', { skip }, async () => {
  await withPage(390, async (page) => {
    const out = await page.evaluate(async () => {
      window.__boot({ state: window.__ready(), cfg: { locations: [{ id: 'L9', name: 'Otra sucursal', branch_id: 'b2', active: true }] } });
      const host = document.getElementById('host'), q = (s) => host.querySelector(s);
      q('.pc-add-mat').click(); await window.__wait();
      return { text: q('.pc-picker').textContent, rows: host.querySelectorAll('.pc-mrow').length, snap: window.__fake.log.rpc.filter((c) => c[0] === 'smyl_inventory_snapshot').length, nota: !!q('[data-step=materials] input:not([type=search])') };
    });
    assert.match(out.text, /No hay ubicaciones de inventario para esta sucursal/); assert.equal(out.rows, 0); assert.equal(out.snap, 0); assert.ok(out.nota);
  });
});

test('el servidor rechaza el descuento: se dice por qué y se puede cerrar sin descontar sin perder la nota', { skip }, async () => {
  await withPage(390, async (page) => {
    const out = await page.evaluate(async () => {
      window.__boot({ state: window.__ready(), cfg: { failPost: { left: 5, mode: 'before', error: Object.assign(new Error('Existencia insuficiente en la ubicación y lote seleccionados.'), { code: '23514' }) } } });
      const host = document.getElementById('host'), q = (s) => host.querySelector(s), r = {};
      q('.pc-add-mat').click(); await window.__wait();
      host.querySelector('[aria-label="Más Resina A2"]').click(); window.__sign(); await window.__wait(5); window.__saves[0].done(); await window.__wait(60);
      r.text = q('.pc-retry').textContent; q('.pc-retry .pc-btn:not(.pc-primary)').click(); await window.__wait();
      r.after = host.textContent; r.items = window.__st.materials.items.length; r.noted = window.__st.materials.noteSaved;
      return r;
    });
    assert.match(out.text, /La existencia cambió o ya no alcanza/);
    assert.match(out.after, /El material no se descontó: regístralo en Inventario/); assert.equal(out.items, 0); assert.equal(out.noted, false);
  });
});

test('sin permiso de inventario: campo de texto, aviso, nada se consulta ni se descuenta; el texto viaja a la nota', { skip }, async () => {
  await withPage(390, async (page) => {
    const out = await page.evaluate(async () => {
      window.__boot({ state: window.__ready(), canInventory: false });
      const host = document.getElementById('host'), q = (s) => host.querySelector(s), r = {};
      
      r.hasAdd = q('.pc-add-mat').textContent; q('.pc-add-mat').click(); r.notice = q('[data-step=materials] .pc-noacc').textContent; r.label = q('[data-step=materials] .pc-field span').textContent;
      const i = q('[data-step=materials] input'); i.value = 'resina A2'; i.dispatchEvent(new Event('input', { bubbles: true }));
      window.__sign(); await window.__wait(5); r.prefill = window.__saves[0].prefill; window.__saves[0].done(); await window.__wait(40);
      r.rpc = window.__fake.log.rpc.filter((c) => !['smyl_list_treatments', 'smyl_sign_clinical_note', 'smyl_list_informed_consents', 'smyl_consulta_tooth_evidence'].includes(c[0])).length; r.msg = host.textContent.includes('Nota firmada');
      return r;
    });
    assert.equal(out.hasAdd, 'Anotar', 'sin inventario solo se anota'); assert.equal(out.notice, 'Sin acceso a inventario: el material se anota pero no se descuenta'); assert.equal(out.label, 'Materiales');
    assert.equal(out.prefill.did, 'Resina clase I. Pieza o zona: 36. Sin anestesia.\nMateriales: resina A2'); assert.equal(out.rpc, 0, 'ninguna llamada al inventario'); assert.ok(out.msg);
  });
});

test('con permiso en pantalla pero el servidor niega la consulta: «Sin acceso», nunca una lista vacía', { skip }, async () => {
  await withPage(390, async (page) => {
    const out = await page.evaluate(async () => {
      window.__boot({ state: window.__ready(), cfg: { snapshotError: Object.assign(new Error('No tienes permiso para consultar inventario.'), { code: '42501' }) } });
      const host = document.getElementById('host'), q = (s) => host.querySelector(s);
      q('.pc-add-mat').click(); await window.__wait();
      return { text: q('.pc-picker').textContent, rows: host.querySelectorAll('.pc-mrow').length, otros: !!q('[data-step=materials] input:not([type=search])') };
    });
    assert.match(out.text, /Sin acceso a inventario: el material se anota pero no se descuenta/); assert.equal(out.rows, 0); assert.ok(out.otros, 'queda el campo de texto');
  });
});

test('«Sin material»: con cita se declara al guardar; sin cita no se llama a nada; con material elegido no se declara', { skip }, async () => {
  await withPage(390, async (page) => {
    const out = await page.evaluate(async () => {
      const r = {};
      for (const [k, appt] of [['con', undefined], ['sin', null]]) {
        document.getElementById('host').replaceChildren();
        window.__boot({ state: window.__ready(), appointment: appt });
        const host = document.getElementById('host'), q = (s) => host.querySelector(s);
        q('[data-step=materials] .pc-na').click();
        r[k + 'Done'] = q('[data-step=materials]').dataset.state; r[k + 'Early'] = window.__calls().length;
        window.__sign(); await window.__wait(5); r[k + 'Prefill'] = window.__saves[0].prefill.did; window.__saves[0].done(); await window.__wait(40);
        r[k + 'Calls'] = window.__calls().map((c) => [c[0], c[1].p_appointment_id]);
      }
      return r;
    });
    assert.equal(out.conDone, 'na'); assert.equal(out.conEarly, 0); assert.deepEqual(out.conCalls, [['smyl_declare_no_material', 'cita1']]); assert.equal(out.conPrefill, 'Resina clase I. Pieza o zona: 36. Sin anestesia.');
    assert.deepEqual(out.sinCalls, [], 'sin cita no se llama nada'); assert.equal(out.sinDone, 'na');
  });
});

test('odontograma (ventana de la pieza): elegir varias piezas llena la pieza, quita al volver a tocar, y exige confirmar de nuevo', { skip }, async () => {
  await withPage(390, async (page) => {
    const out = await page.evaluate(async () => {
      const s = window.__ready(); s.service = window.__svc(); s.did.text = ''; s.site = { tooth: '', confirmed: false, at: null, proposed: false };
      window.__boot({ state: s });
      const host = document.getElementById('host'), q = (x) => host.querySelector(x), r = {}, tap = (n) => document.querySelector('.nt-pop .pc-map [data-tooth="' + n + '"]').click();
      r.mapHiddenAtStart = !document.querySelector('.pc-map');
      q('[data-blank="teeth"]').click(); r.teethInMap = document.querySelectorAll('.nt-pop .pc-map .dr-tooth').length; r.dentition = document.querySelector('.nt-pop .pc-map').dataset.dentition;
      tap('36'); tap('37'); tap('16');
      r.input = window.__st.site.tooth; r.pressed = [...document.querySelectorAll('.nt-pop .pc-map [aria-pressed=true]')].map((e) => e.dataset.tooth).sort();
      tap('16'); r.afterOff = window.__st.site.tooth; r.paper = q('.nt-h').textContent;
      window.__st.site.confirmed = true; window.__st.site.at = '2026-12-06T10:00:00.000Z';
      tap('38'); r.reopened = window.__st.site.confirmed;
      q('.pc-draft').click(); await window.__wait(5); r.prefillTooth = window.__saves[0].prefill.tooth; r.siteConfirmedInPrefill = window.__saves[0].prefill.siteConfirmed;
      return r;
    });
    assert.ok(out.mapHiddenAtStart, 'el odontograma solo aparece al tocar la pieza');
    assert.equal(out.teethInMap, 32); assert.equal(out.dentition, 'permanent');
    assert.equal(out.input, '16, 36, 37'); assert.deepEqual(out.pressed, ['16', '36', '37']);
    assert.equal(out.afterOff, '36, 37'); assert.match(out.paper, /piezas 36 y 37/);
    assert.equal(out.reopened, false, 'cambiar la pieza quita la confirmación'); assert.equal(out.prefillTooth, '36, 37, 38'); assert.equal(out.siteConfirmedInPrefill, false);
  });
});

test('la tarjeta no crece sin control: con «Otro» cabe en 2.2 pantallas y con odontograma o selector abiertos en 3.2 (1366×768 y 390 px)', { skip }, async () => {
  for (const [w, h] of [[1366, 768], [390, 844]]) {
    await withPage(w, async (page) => {
      const out = await page.evaluate(async () => {
        window.__boot({ state: window.__ready({ service: window.__svc(), did: { text: '', proposed: false }, materials: { text: '', na: false, items: [{ item_id: 'resina', name: 'Resina A2', unit: 'j', qty: 1, cap: 14 }], location: 'L1', noteSaved: false, op: null } }) });
        const host = document.getElementById('host'), r = {}, q = (s) => host.querySelector(s);
        
        r.closed = host.getBoundingClientRect().height; r.vh = window.innerHeight;
        q('[data-blank="teeth"]').click(); r.mapOpen = host.getBoundingClientRect().height + document.querySelector('.nt-pop').getBoundingClientRect().height; document.querySelector('.nt-done').click();
        q('.pc-add-mat').click(); await window.__wait();
        r.picker = host.getBoundingClientRect().height;
        r.noHScroll = document.documentElement.scrollWidth <= window.innerWidth;
        r.minButton = Math.min(...[...host.querySelectorAll('button')].filter((b) => b.offsetParent && !b.classList.contains('dr-tooth') && (window.innerWidth < 640 || !b.classList.contains('nt-bl'))).map((b) => b.getBoundingClientRect().height));
        return r;
      });
      assert.ok(out.closed <= out.vh * 2.2, `${w}: base ${out.closed} <= ${out.vh * 2.2}`);
      assert.ok(out.mapOpen <= out.vh * 3.2, `${w}: con odontograma ${out.mapOpen} <= ${out.vh * 3.2}`);
      assert.ok(out.picker <= out.vh * 3.2, `${w}: con selector ${out.picker} <= ${out.vh * 3.2}`);
      assert.ok(out.noHScroll); assert.ok(out.minButton >= (w < 640 ? 44 : 28), 'botones: ' + out.minButton);
    }, h);
  }
});

test('revisión estática: el selector usa el inventario real y el descuento solo sale de «guardado»', () => {
  const js = read('smyl-protocol-checklist.js');
  assert.match(js, /smyl_inventory_snapshot/); assert.match(js, /smyl_inventory_lot_stock/);
  assert.match(js, /p_movement_type: 'consumption'/); assert.match(js, /smyl_declare_no_material/);
  // El movimiento solo se publica desde consume(), que solo se invoca desde runConsume(), que solo se invoca tras guardar o al reintentar.
  assert.equal((js.match(/smyl_post_inventory_movement/g) || []).length, 1);
  assert.equal((js.match(/runConsume\(\)/g) || []).length, 3, 'definición + afterSaved + reintento');
  assert.match(js, /else if \(!st\.note\.signed\) \{ signErr = st\.note\.signError \|\| 'No se pudo firmar la nota\.'; (?:if \(narrow\(\)\) \{ view = 3; viewTouched = true; \} )?persist\(\); paint\(\); \}\s*else \{ (?:if \([^\n]*?\) aftercareId = String\(st\.note\.id\); )?persist\(\); afterSaved\(\); \}/, 'el motor (cuenta y material) corre solo con la nota FIRMADA; si la firma falla, la tarjeta sigue abierta');
  assert.match(js, /if \(!complete\) \{ st\.note\.draftAt = nowIso\(\); persist\(\); paint\(\); \}/, 'un borrador solo guarda la nota: sin descuento ni cuenta');
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|outerHTML|localStorage|sessionStorage/);
  const p360 = read('smyl-patient-360.js');
  assert.match(p360, /canInventoryConsume=owner\|\|perms\.has\('inventory\.manage'\)\|\|perms\.has\('inventory\.consume'\)/);
  assert.match(p360, /canInventory:!!s\.canInventoryConsume/);
  for (const f of ['smyl-consulta-plantillas.js', 'smyl-protocol-checklist.js', 'smyl-protocol-checklist.css', 'smyl-patient-360.js']) assert.equal(read(f), read('mobile/www/' + f), f);
});
