// «Material del servicio» en el editor de Servicios: kit de insumos, sugerencia con IA y alta de insumos.
// Pantalla real del catálogo con un Supabase de mentira (no hay red ni datos reales). Playwright: NODE_PATH=$(npm root -g).
// SMYL_MUTATE=<nombre> aplica una mutación al código; la prueba correspondiente debe fallar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const chromium = (() => { try { return require('playwright').chromium; } catch { return null; } })();
const skip = !chromium && 'Playwright no está instalado';

const MUTATE = process.env.SMYL_MUTATE || '';
let source = read('smyl-service-catalog.js');
const modelSource = read('smyl-service-catalog-model.js');
const mutate = (from, to) => { assert.ok(source.includes(from), 'mutación no aplicable: ' + from); source = source.replace(from, to); };
const MUTATIONS = {
  missing_sin_filtrar_catalogo: () => mutate('m.catalog.forEach(function(it){seen[key(it.name)]=1;});', ''),
  guardar_servicio_sin_preguntar: () => mutate('&&matCur.dirty&&!window.confirm(', '&&false&&!window.confirm('),
  ia_pisa_cantidades: () => mutate("if(!x||typeof x.item_id!=='string'||have[x.item_id])return;", "if(!x||typeof x.item_id!=='string')return;var pisa=m.lines.filter(function(l){return l.item_id===x.item_id;})[0];if(pisa){pisa.qty=String(x.quantity);pisa.ai=true;added++;return;}"),
  guarda_sin_expected: () => mutate('p_expected:m.expected', 'p_expected:[]'),
  ia_guarda_sola: () => mutate('if(added){m.ai=true;dirty();}', 'if(added){m.ai=true;dirty();save();}'),
  sin_guardia_doble_clic: () => mutate("if(m.suggesting||m.saving||m.status!=='ok')return;\n      m.suggesting=true;", 'm.suggesting=true;'),
  sku_sin_prefijo: () => mutate("s='IA-'", "s='X-'"),
  sin_acceso_como_error: () => mutate("return c==='42501'||c==='PGRST301'||c==='401'||c==='403'||/permission denied|row-level security|No puedes/i.test(m);", 'return false;'),
  alta_con_existencia: () => mutate('p_setup:{location_id:null,quantity:null,', 'p_setup:{location_id:null,quantity:1,'),
  sin_recarga_en_40001: () => mutate("if(String(ex.code)==='40001'){await loadKit();", "if(String(ex.code)==='40001'){"),
  ignora_item_fuera_del_catalogo: () => mutate("if(!it||!it.active||!(q>0)", 'if(!(q>0)'),
  seccion_sin_permiso: () => mutate("return state.canInv&&existing&&existing.id&&existing.active?", 'return existing&&existing.id&&existing.active?')
};
if (MUTATE) { assert.ok(MUTATIONS[MUTATE], 'mutación desconocida: ' + MUTATE); MUTATIONS[MUTATE](); }

const T = '11111111-1111-4111-8111-111111111111';
const I = { resina: 'a0000000-0000-4000-8000-000000000001', anest: 'a0000000-0000-4000-8000-000000000002', guantes: 'a0000000-0000-4000-8000-000000000003', viejo: 'a0000000-0000-4000-8000-000000000004' };
const ITEMS = [
  { id: I.resina, name: 'Resina A2', unit: 'jeringa', active: true },
  { id: I.anest, name: 'Anestesia', unit: 'carpule', active: true },
  { id: I.guantes, name: 'Guantes', unit: 'par', active: true },
  { id: I.viejo, name: 'Insumo retirado', unit: 'pieza', active: false }
];
const KIT = [{ item_id: I.resina, expected_quantity: 2 }, { item_id: I.guantes, expected_quantity: '1.500' }];
const SERVICE = { id: 's1', tenant_id: T, name: 'Resina clase I', patient_name: 'Resina clase I', category: 'restorative', specialty: 'restorative', scope_type: 'session', pricing_mode: 'fixed', duration_minutes: 30, reference_price: 800, currency: 'MXN', fiscal_status: 'pending', tax_treatment: 'pending', active: true, template_key: null, description: '', prep_instructions: '', consulta_tipo: null, en_consulta: false, consulta_defaults: null, next_visit_days: null };
const SERVICE2 = Object.assign({}, SERVICE, { id: 's2', name: 'Limpieza', patient_name: 'Limpieza' });
const SERVICE_OFF = Object.assign({}, SERVICE, { id: 's3', name: 'Servicio apagado', patient_name: 'Servicio apagado', active: false });

// Doble de window.sb: lee tablas de window.__db y registra cada llamada en window.__calls.
function installDouble(cfg) {
  const calls = (window.__calls = []);
  const db = (window.__db = Object.assign({ kit: {}, items: [], services: [] }, cfg.db));
  const respond = (v) => v;
  function chain(table) {
    const q = { table, filters: [] };
    const api = new Proxy({}, {
      get(_, prop) {
        if (prop === 'then') {
          return (ok, bad) => {
            calls.push(['from', table, q.filters.map((f) => f.slice())]);
            let r;
            if (table === 'smyl_member_roles') r = { data: db.roles || [{ role_id: 'r1' }], error: null };
            else if (table === 'smyl_role_permissions') r = { data: (db.perms || []).map((k) => ({ permission_key: k })), error: null };
            else if (table === 'smyl_services') r = { data: db.services, error: null };
            else if (table === 'smyl_service_materials') { const svc = (q.filters.find((f) => f[0] === 'service_id') || [])[1]; r = db.kitErr ? { data: null, error: db.kitErr } : { data: JSON.parse(JSON.stringify(db.kit[svc] || [])), error: null }; }
            else if (table === 'smyl_inventory_items') r = db.itemsErr ? { data: null, error: db.itemsErr } : { data: db.items, error: null };
            else r = { data: [], error: null };
            return Promise.resolve(r).then(ok, bad);
          };
        }
        if (prop === 'eq') return (c, v) => { q.filters.push([c, v]); return api; };
        if (prop === 'insert' || prop === 'update' || prop === 'upsert' || prop === 'delete') return (p) => { calls.push(['WRITE', table, prop, p]); return api; };
        return () => api;
      }
    });
    return api;
  }
  const user = { id: 'u1', email: 'x@x.mx' };
  window.sb = {
    auth: { getUser: async () => ({ data: { user }, error: null }) },
    from: chain,
    rpc: async (name, args) => {
      calls.push(['rpc', name, JSON.parse(JSON.stringify(args))]);
      if (name === 'smyl_save_treatment_kit') {
        const e = (db.saveErrs || []).shift();
        if (e) { if (e.code === '40001' && db.kitAfter) db.kit[args.p_service_id] = db.kitAfter; return { data: null, error: e }; }
        db.kit[args.p_service_id] = args.p_lines.map((l) => ({ item_id: l.item_id, expected_quantity: l.expected_quantity }));
        return { data: null, error: null };
      }
      if (name === 'smyl_create_inventory_item') {
        const e = (db.createErrs || []).shift();
        if (e) return { data: null, error: e };
        return { data: args.p_id, error: null };
      }
      return { data: null, error: null };
    },
    functions: {
      invoke: async (name, opts) => {
        calls.push(['fn', name, JSON.parse(JSON.stringify(opts))]);
        const s = db.suggest || {};
        if (s.delay) await new Promise((r) => setTimeout(r, s.delay));
        if (s.http) return { data: null, error: { name: 'FunctionsHttpError', context: { status: s.http.status, json: async () => { if (s.http.bad) throw new Error('no json'); return s.http.body; } } } };
        return respond({ data: s.data, error: null });
      }
    }
  };
  window.tenantId = cfg.tenant;
  window.miRolEquipo = cfg.owner ? 'dueño' : 'asistente';
  window.TITULOS = {};
  window.ir = function () {};
}

let browser;
test.before(async () => { if (chromium) browser = await chromium.launch(); });
test.after(async () => { if (browser) await browser.close(); });

async function mount(cfg, { width = 1200, service = 's1' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await ctx.newPage(); page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.setContent('<!doctype html><html><body><div id="p-precios"></div><dialog id="catalog-dialog" class="catalog-dialog"></dialog><dialog id="catalog-bulk-dialog"></dialog></body></html>');
  const base = Object.assign({ db: {}, tenant: T }, cfg);
  base.db = Object.assign({ services: [SERVICE, SERVICE2, SERVICE_OFF], items: ITEMS, kit: { s1: KIT, s2: [] }, perms: ['catalog.manage', 'inventory.manage'] }, cfg.db);
  await page.evaluate(`(${installDouble.toString()})(${JSON.stringify(base)})`);
  await page.addStyleTag({ content: read('smyl-service-catalog.css') + read('smyl-service-catalog-stage1.css') });
  await page.addScriptTag({ content: modelSource });
  await page.addScriptTag({ content: source });
  await page.evaluate(() => window.ir('precios'));
  const ok = await page.evaluate(() => window.SmylServiceCatalog.reload().then(() => true)).catch(() => false);
  assert.ok(ok);
  await page.waitForSelector('[data-edit]', { state: 'attached' });
  const api = {
    page, errors,
    open: async (id = service) => { await page.evaluate((i) => document.querySelector('[data-edit="' + i + '"]').click(), id); await page.waitForSelector('#catalog-dialog[open]'); await page.waitForTimeout(80); },
    sec: () => page.evaluate(() => { const s = document.querySelector('#catalog-dialog [data-sec="material"]'); return s ? s.textContent.replace(/\s+/g, ' ').trim() : null; }),
    calls: () => page.evaluate(() => window.__calls),
    rpcs: async (name) => (await api.calls()).filter((c) => c[0] === 'rpc' && c[1] === name),
    writes: async () => (await api.calls()).filter((c) => c[0] === 'WRITE'),
    rows: () => page.evaluate(() => [...document.querySelectorAll('#catalog-dialog [data-mat-row]')].map((r) => ({ id: r.dataset.matRow, name: r.querySelector('.svc-mat-name').childNodes[0].textContent, qty: r.querySelector('input').value, unit: r.querySelector('.svc-mat-unit').textContent, ia: !!r.querySelector('[data-mat-chip]') })))
  };
  return api;
}
const done = async (m) => { await m.page.context().close(); };
const ready = (m, text) => m.page.waitForFunction((t) => { const s = document.querySelector('#catalog-dialog [data-sec="material"]'); return s && s.textContent.indexOf(t) >= 0; }, text, { timeout: 4000 });
const click = (m, sel) => m.page.evaluate((s) => document.querySelector('#catalog-dialog ' + s).click(), sel);
const SUG = { ok: true, items: [{ item_id: I.resina, quantity: 5 }, { item_id: I.anest, quantity: 1.5 }, { item_id: 'ffffffff-0000-4000-8000-00000000ffff', quantity: 1 }, { item_id: I.viejo, quantity: 1 }], missing: [{ name: 'Matriz metálica', unit: 'pieza' }] };

test('sin inventory.manage no aparece la sección ni su entrada de navegación', { skip }, async () => {
  const m = await mount({ db: { perms: ['catalog.manage'] } });
  await m.open();
  assert.equal(await m.sec(), null);
  assert.equal(await m.page.evaluate(() => !!document.querySelector('#catalog-dialog [data-go="material"]')), false);
  assert.equal((await m.calls()).filter((c) => c[1] === 'smyl_service_materials').length, 0, 'ni siquiera se lee el kit');
  await done(m);
});

test('en un servicio nuevo o desactivado no aparece; el dueño sí la ve en uno activo y guardado', { skip }, async () => {
  const m = await mount({ owner: true });
  await m.page.evaluate(() => document.querySelector('#catalog-custom').click());
  await m.page.waitForSelector('#catalog-dialog[open]');
  assert.equal(await m.sec(), null, 'servicio nuevo');
  await m.page.evaluate(() => document.querySelector('#catalog-dialog [data-close]').click());
  await m.open('s3'); assert.equal(await m.sec(), null, 'servicio desactivado');
  await m.page.evaluate(() => document.querySelector('#catalog-dialog [data-close]').click());
  await m.open('s1'); await ready(m, 'Resina A2');
  assert.match(await m.sec(), /Cantidades aproximadas por cita\. No sugiere dosis ni decisiones clínicas\./);
  assert.equal(await m.page.evaluate(() => document.querySelector('#catalog-dialog [data-go="material"]').textContent), 'Material del servicio');
  await done(m);
});

test('carga el kit actual con nombre, cantidad y unidad, filtrando por clínica y servicio, sin escribir nada', { skip }, async () => {
  const m = await mount({});
  await m.open(); await ready(m, 'Resina A2');
  assert.deepEqual(await m.rows(), [
    { id: I.resina, name: 'Resina A2', qty: '2', unit: 'jeringa', ia: false },
    { id: I.guantes, name: 'Guantes', qty: '1.5', unit: 'par', ia: false }]);
  const reads = (await m.calls()).filter((c) => c[0] === 'from' && c[1] === 'smyl_service_materials');
  assert.equal(reads.length, 1);
  assert.deepEqual(reads[0][2], [['tenant_id', T], ['service_id', 's1']]);
  assert.equal((await m.writes()).length, 0);
  assert.equal((await m.rpcs('smyl_save_treatment_kit')).length, 0);
  // el select de agregar solo trae insumos activos que no están en el kit
  const opts = await m.page.evaluate(() => [...document.querySelectorAll('#catalog-dialog [data-mat-add] option')].map((o) => o.textContent));
  assert.deepEqual(opts, ['Agregar material…', 'Anestesia (carpule)']);
  assert.deepEqual(m.errors, []);
  await done(m);
});

test('si falla la lectura: «Sin acceso» por permisos y «No se pudo cargar el material» por otra causa; nunca un kit vacío', { skip }, async () => {
  let m = await mount({ db: { kitErr: { code: '42501', message: 'permission denied for table smyl_service_materials' } } });
  await m.open(); await ready(m, 'Sin acceso');
  let t = await m.sec();
  assert.match(t, /Sin acceso/); assert.doesNotMatch(t, /todavía no tiene material/);
  assert.equal(await m.page.evaluate(() => !!document.querySelector('#catalog-dialog [data-mat-save]')), false, 'sin guardar con un kit que no se pudo leer');
  await done(m);
  m = await mount({ db: { kitErr: { code: '57014', message: 'timeout' } } });
  await m.open(); await ready(m, 'No se pudo cargar el material');
  t = await m.sec();
  assert.doesNotMatch(t, /todavía no tiene material/); assert.doesNotMatch(t, /Sin acceso/);
  assert.equal(await m.page.evaluate(() => !!document.querySelector('#catalog-dialog [data-mat-save]')), false);
  await done(m);
});

test('«Sugerir con IA» manda el cuerpo exacto y MEZCLA sin pisar, sin guardar nada', { skip }, async () => {
  const m = await mount({ db: { suggest: { data: SUG } } });
  await m.open(); await ready(m, 'Resina A2');
  await click(m, '[data-mat-suggest]'); await ready(m, 'Sugerido por IA');
  const inv = (await m.calls()).filter((c) => c[0] === 'fn');
  assert.equal(inv.length, 1);
  assert.deepEqual(inv[0].slice(1), ['material-suggest', { body: { mode: 'service_kit', service_id: 's1' } }]);
  assert.deepEqual(await m.rows(), [
    { id: I.resina, name: 'Resina A2', qty: '2', unit: 'jeringa', ia: false },
    { id: I.guantes, name: 'Guantes', qty: '1.5', unit: 'par', ia: false },
    { id: I.anest, name: 'Anestesia', qty: '1.5', unit: 'carpule', ia: true }]);
  const t = await m.sec();
  assert.match(t, /Sugerido por IA: revisa cantidades y guarda para confirmarlo\./);
  assert.match(t, /Material sin guardar/);
  assert.equal(await m.page.evaluate(() => document.querySelector('#catalog-dialog [data-mat-dirty]').hidden), false);
  assert.equal(await m.page.evaluate(() => document.querySelector('#catalog-dialog').dataset.smylDirty), 'true', 'el diálogo avisa al cerrar con cambios');
  assert.equal((await m.rpcs('smyl_save_treatment_kit')).length, 0, 'nada se guarda sin pulsar «Guardar material del servicio»');
  assert.equal((await m.writes()).length, 0);
  assert.deepEqual(m.errors, []);
  await done(m);
});

test('lo que no está en el inventario: «Dar de alta» crea el insumo sin precio ni existencias y lo agrega al kit sin guardar', { skip }, async () => {
  const m = await mount({ db: { suggest: { data: SUG } } });
  await m.open(); await ready(m, 'Resina A2');
  await click(m, '[data-mat-suggest]'); await ready(m, 'No está en tu inventario');
  const t = await m.sec();
  assert.match(t, /No está en tu inventario/); assert.match(t, /Precio y existencias los pones tú en Inventario/);
  assert.equal(await m.page.evaluate(() => document.querySelector('#catalog-dialog .svc-mat-mname').value), 'Matriz metálica');
  // se puede corregir antes del alta
  await m.page.fill('#catalog-dialog .svc-mat-munit', 'tira');
  await click(m, '[data-mat-create]'); await ready(m, 'Dado de alta');
  const c = await m.rpcs('smyl_create_inventory_item');
  assert.equal(c.length, 1);
  const a = c[0][2];
  assert.match(a.p_id, /^[0-9a-f-]{36}$/);
  assert.match(a.p_item.sku, /^IA-[A-Z0-9]{6}$/);
  assert.deepEqual(Object.assign({}, a.p_item, { sku: 'X' }), { sku: 'X', name: 'Matriz metálica', unit: 'tira', category: 'material', track_lot: false, track_expiry: false, track_serial: false, requires_patient_trace: false });
  assert.deepEqual(a.p_setup, { location_id: null, quantity: null, minimum: 0, target: 0 });
  assert.ok(!('reference_cost' in a.p_item) && !('package_quantity' in a.p_item));
  const rows = await m.rows();
  assert.deepEqual(rows.filter((r) => r.id === a.p_id), [{ id: a.p_id, name: 'Matriz metálica', qty: '1', unit: 'tira', ia: true }]);
  assert.equal((await m.rpcs('smyl_save_treatment_kit')).length, 0, 'el kit queda sin guardar');
  assert.equal(await m.page.evaluate(() => document.querySelector('#catalog-dialog [data-mat-create]') === null), true);
  // al guardar viaja el insumo recién dado de alta
  await click(m, '[data-mat-save]'); await ready(m, 'Material guardado');
  const s = (await m.rpcs('smyl_save_treatment_kit'))[0][2];
  assert.ok(s.p_lines.some((l) => l.item_id === a.p_id && l.expected_quantity === 1));
  await done(m);
});

test('alta de insumo: choque de SKU (23505) reintenta una vez con otro SKU y el mismo p_id; otro error se muestra', { skip }, async () => {
  let m = await mount({ db: { suggest: { data: SUG }, createErrs: [{ code: '23505', message: 'duplicate key value violates unique constraint' }] } });
  await m.open(); await ready(m, 'Resina A2');
  await click(m, '[data-mat-suggest]'); await ready(m, 'No está en tu inventario');
  await click(m, '[data-mat-create]'); await ready(m, 'Dado de alta');
  const c = await m.rpcs('smyl_create_inventory_item');
  assert.equal(c.length, 2);
  assert.equal(c[0][2].p_id, c[1][2].p_id);
  assert.notEqual(c[0][2].p_item.sku, c[1][2].p_item.sku);
  assert.match(c[1][2].p_item.sku, /^IA-[A-Z0-9]{6}$/);
  await done(m);
  m = await mount({ db: { suggest: { data: SUG }, createErrs: [{ code: '42501', message: 'No puedes agregar insumos.' }] } });
  await m.open(); await ready(m, 'Resina A2');
  await click(m, '[data-mat-suggest]'); await ready(m, 'No está en tu inventario');
  await click(m, '[data-mat-create]'); await ready(m, 'Sin acceso para dar de alta');
  assert.equal((await m.rows()).some((r) => r.name === 'Matriz metálica'), false, 'no se agrega al kit si el alta falló');
  assert.equal(await m.page.evaluate(() => !!document.querySelector('#catalog-dialog [data-mat-create]')), true, 'se puede reintentar');
  await done(m);
});

test('sin nada que sugerir: «La IA no encontró material para sugerir.»', { skip }, async () => {
  const m = await mount({ db: { suggest: { data: { ok: true, items: [], missing: [] } } } });
  await m.open(); await ready(m, 'Resina A2');
  await click(m, '[data-mat-suggest]'); await ready(m, 'La IA no encontró material para sugerir.');
  assert.equal((await m.rows()).length, 2);
  assert.doesNotMatch(await m.sec(), /Sugerido por IA: revisa/);
  await done(m);
});

test('«Guardar material del servicio»: p_expected es el kit leído (ordenado) y p_lines lo editado; luego el guardado pasa a ser el nuevo p_expected', { skip }, async () => {
  const m = await mount({ db: { kit: { s1: [KIT[1], KIT[0]] } } }); // leído en desorden: el expected va ordenado por item_id
  await m.open(); await ready(m, 'Resina A2');
  await m.page.fill('#catalog-dialog [data-mat-row="' + I.resina + '"] input', '3.25');
  await m.page.selectOption('#catalog-dialog [data-mat-add]', I.anest);
  await click(m, '[data-mat-row="' + I.guantes + '"] [data-mat-remove]');
  assert.equal((await m.rpcs('smyl_save_treatment_kit')).length, 0);
  await click(m, '[data-mat-save]'); await ready(m, 'Material guardado');
  let s = await m.rpcs('smyl_save_treatment_kit');
  assert.equal(s.length, 1);
  assert.deepEqual(s[0][2], {
    p_service_id: 's1',
    p_lines: [{ item_id: I.resina, expected_quantity: 3.25 }, { item_id: I.anest, expected_quantity: 1 }],
    p_expected: [{ item_id: I.resina, expected_quantity: 2 }, { item_id: I.guantes, expected_quantity: 1.5 }]
  });
  assert.equal(await m.page.evaluate(() => document.querySelector('#catalog-dialog [data-mat-dirty]').hidden), true);
  assert.equal(await m.page.evaluate(() => document.querySelector('#catalog-dialog').dataset.smylDirty), 'false');
  await m.page.fill('#catalog-dialog [data-mat-row="' + I.anest + '"] input', '2');
  await click(m, '[data-mat-save]'); await m.page.waitForFunction(() => window.__calls.filter((c) => c[1] === 'smyl_save_treatment_kit').length === 2);
  s = await m.rpcs('smyl_save_treatment_kit');
  assert.deepEqual(s[1][2].p_expected, [{ item_id: I.resina, expected_quantity: 3.25 }, { item_id: I.anest, expected_quantity: 1 }]);
  assert.deepEqual(m.errors, []);
  await done(m);
});

test('cantidades inválidas (cero, negativas, más de 3 decimales) no se mandan', { skip }, async () => {
  const m = await mount({});
  await m.open(); await ready(m, 'Resina A2');
  for (const bad of ['0', '-1', '0.0001', '']) {
    await m.page.fill('#catalog-dialog [data-mat-row="' + I.resina + '"] input', bad);
    await click(m, '[data-mat-save]');
    await ready(m, 'Revisa la cantidad de Resina A2');
    assert.equal((await m.rpcs('smyl_save_treatment_kit')).length, 0, 'cantidad ' + JSON.stringify(bad));
  }
  await done(m);
});

test('40001: avisa que cambió en otra sesión y recarga el kit', { skip }, async () => {
  const other = [{ item_id: I.anest, expected_quantity: 4 }];
  const m = await mount({ db: { saveErrs: [{ code: '40001', message: 'El kit cambió en otra sesión. Actualiza antes de guardar.' }], kitAfter: other } });
  await m.open(); await ready(m, 'Resina A2');
  await m.page.fill('#catalog-dialog [data-mat-row="' + I.resina + '"] input', '9');
  await click(m, '[data-mat-save]'); await ready(m, 'cambió en otra sesión');
  assert.deepEqual(await m.rows(), [{ id: I.anest, name: 'Anestesia', qty: '4', unit: 'carpule', ia: false }]);
  assert.equal((await m.calls()).filter((c) => c[0] === 'from' && c[1] === 'smyl_service_materials').length, 2, 'se volvió a leer el kit');
  // y el siguiente guardado ya usa el kit recargado como expected
  await click(m, '[data-mat-save]'); await ready(m, 'Material guardado');
  assert.deepEqual((await m.rpcs('smyl_save_treatment_kit'))[1][2].p_expected, [{ item_id: I.anest, expected_quantity: 4 }]);
  await done(m);
});

test('errores de la función: cada código muestra su texto; el del servidor va con textContent; sin cuerpo, texto genérico', { skip }, async () => {
  const casos = [
    [{ http: { status: 429, body: { ok: false, code: 'quota' } } }, /límite de sugerencias de IA/],
    [{ http: { status: 402, body: { ok: false, code: 'credits' } } }, /créditos de IA/],
    [{ http: { status: 403, body: { ok: false, code: 'forbidden' } } }, /No tienes permiso para pedir sugerencias/],
    [{ http: { status: 400, body: { ok: false, code: 'bad_request' } } }, /No se pudo preparar la petición/],
    [{ http: { status: 502, body: { ok: false, code: 'ai_error' } } }, /La IA no respondió bien/],
    [{ http: { status: 503, body: { ok: false, code: 'unavailable' } } }, /no está disponible por ahora/],
    [{ http: { status: 503, body: { ok: false, code: 'ai_not_configured' } } }, /no está disponible por ahora/],
    [{ http: { status: 401, body: {} } }, /Tu sesión expiró/],
    [{ http: { status: 500, bad: true } }, /No se pudo obtener la sugerencia\. Intenta de nuevo\./],
    [{ data: { ok: false } }, /No se pudo obtener la sugerencia\. Intenta de nuevo\./]
  ];
  for (const [suggest, re] of casos) {
    const m = await mount({ db: { suggest } });
    await m.open(); await ready(m, 'Resina A2');
    await click(m, '[data-mat-suggest]');
    await m.page.waitForSelector('#catalog-dialog [data-mat-note]');
    assert.match(await m.page.textContent('#catalog-dialog [data-mat-note]'), re, JSON.stringify(suggest));
    assert.equal((await m.rows()).length, 2, 'el kit no cambia ante un error');
    assert.equal(await m.page.evaluate(() => document.querySelector('#catalog-dialog [data-mat-suggest]').disabled), false, 'el botón vuelve a quedar activo');
    await done(m);
  }
  // el mensaje del servidor manda y nunca se interpreta como HTML
  const m = await mount({ db: { suggest: { http: { status: 429, body: { ok: false, code: 'quota', error: 'Límite <b id="x">alcanzado</b> hoy' } } } } });
  await m.open(); await ready(m, 'Resina A2');
  await click(m, '[data-mat-suggest]'); await m.page.waitForSelector('#catalog-dialog [data-mat-note]');
  assert.equal(await m.page.textContent('#catalog-dialog [data-mat-note]'), 'Límite <b id="x">alcanzado</b> hoy');
  assert.equal(await m.page.evaluate(() => !!document.querySelector('#catalog-dialog #x')), false);
  await done(m);
});

test('doble clic: se deshabilita con «Buscando sugerencia…» y solo se manda una petición', { skip }, async () => {
  const m = await mount({ db: { suggest: { data: SUG, delay: 400 } } });
  await m.open(); await ready(m, 'Resina A2');
  await m.page.evaluate(() => { const b = document.querySelector('#catalog-dialog [data-mat-suggest]'); b.click(); b.click(); });
  const st = await m.page.evaluate(() => { const b = document.querySelector('#catalog-dialog [data-mat-suggest]'); return [b.disabled, b.textContent]; });
  assert.deepEqual(st, [true, 'Buscando sugerencia…']);
  await ready(m, 'Sugerido por IA');
  assert.equal((await m.calls()).filter((c) => c[0] === 'fn').length, 1);
  assert.equal(await m.page.evaluate(() => document.querySelector('#catalog-dialog [data-mat-suggest]').textContent), 'Sugerir con IA');
  await done(m);
});

test('respuesta tardía: si se cierra el diálogo o se abre otro servicio, se descarta', { skip }, async () => {
  const m = await mount({ db: { suggest: { data: SUG, delay: 500 } } });
  await m.open('s1'); await ready(m, 'Resina A2');
  await click(m, '[data-mat-suggest]');
  await m.page.evaluate(() => document.querySelector('#catalog-dialog [data-close]').click());
  await m.open('s2'); await ready(m, 'todavía no tiene material');
  await m.page.waitForTimeout(800);
  assert.deepEqual(await m.rows(), []);
  assert.doesNotMatch(await m.sec(), /Sugerido por IA|No está en tu inventario/);
  assert.equal(await m.page.evaluate(() => document.querySelector('#catalog-dialog [data-mat-suggest]').textContent), 'Sugerir con IA');
  assert.equal((await m.rpcs('smyl_save_treatment_kit')).length, 0);
  assert.deepEqual(m.errors, []);
  await done(m);
});

test('guardar el servicio no bloquea ni guarda el material; con material sin guardar pregunta antes de perderlo', { skip }, async () => {
  const m = await mount({ db: { suggest: { data: SUG } } });
  await m.open(); await ready(m, 'Resina A2');
  await click(m, '[data-mat-suggest]'); await ready(m, 'Sugerido por IA');
  await m.page.evaluate(() => { window.__asks = []; window.__answer = false; window.confirm = (t) => { window.__asks.push(t); return window.__answer; }; });
  await click(m, '[type="submit"]'); await m.page.waitForTimeout(150);
  const asks = await m.page.evaluate(() => window.__asks);
  assert.equal(asks.length, 1); assert.match(asks[0], /material del servicio tiene cambios sin guardar/);
  assert.equal(await m.page.evaluate(() => document.querySelector('#catalog-dialog').open), true, 'si dice que no, el diálogo sigue abierto');
  await m.page.evaluate(() => { window.__answer = true; });
  await click(m, '[type="submit"]');
  await m.page.waitForFunction(() => !document.querySelector('#catalog-dialog').open, null, { timeout: 4000 });
  assert.equal((await m.rpcs('smyl_save_treatment_kit')).length, 0);
  await done(m);
});

test('no ofrece dar de alta lo que ya está en el catálogo (aunque esté inactivo o cambie acentos o mayúsculas)', { skip }, async () => {
  const m = await mount({ db: { suggest: { data: { ok: true, items: [], missing: [{ name: 'resina  a2', unit: 'jeringa' }, { name: 'INSUMO RETIRADO', unit: 'pieza' }, { name: 'Matriz metálica', unit: 'pieza' }] } } } });
  await m.open(); await ready(m, 'Resina A2');
  await click(m, '[data-mat-suggest]'); await ready(m, 'No está en tu inventario');
  const names = await m.page.evaluate(() => [...document.querySelectorAll('#catalog-dialog .svc-mat-mname')].map((i) => i.value));
  assert.deepEqual(names, ['Matriz metálica']);
  await done(m);
});

test('celular (390 px): sin desplazamiento horizontal y botones de 44 px o más', { skip }, async () => {
  const m = await mount({ db: { suggest: { data: SUG } } }, { width: 390 });
  await m.open(); await ready(m, 'Resina A2');
  await click(m, '[data-mat-suggest]'); await ready(m, 'No está en tu inventario');
  const r = await m.page.evaluate(() => {
    const d = document.querySelector('#catalog-dialog'), sec = d.querySelector('[data-sec="material"]');
    const small = [...sec.querySelectorAll('button,input,select')].filter((e) => e.getBoundingClientRect().height < 43.5).map((e) => e.outerHTML.slice(0, 60));
    return { small, over: sec.scrollWidth > sec.clientWidth + 1 || document.documentElement.scrollWidth > window.innerWidth };
  });
  assert.deepEqual(r.small, []);
  assert.equal(r.over, false);
  await done(m);
});

test('el código llega a la copia móvil y no mete HTML del servidor', () => {
  for (const f of ['smyl-service-catalog.js', 'smyl-service-catalog-stage1.css']) assert.equal(read('mobile/www/' + f), read(f), f);
  const block = read('smyl-service-catalog.js').split('// ---- «Material del servicio»')[1].split('function openEditor')[0];
  assert.doesNotMatch(block, /innerHTML/);
  assert.match(block, /state\.canInv&&existing&&existing\.id&&existing\.active/);
  assert.match(read('smyl-service-catalog.js'), /state\.canInv=keys\.indexOf\('inventory\.manage'\)>=0/);
});
