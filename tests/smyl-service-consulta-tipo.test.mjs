// «Tipo de consulta» por servicio (cliente): procedureFor, la Consulta que lo usa y el editor del catálogo (Configuración › Servicios).
// El SQL tiene su propia prueba: smyl-service-consulta-tipo-pglite.test.mjs. Datos sintéticos, Supabase de mentira.
// Mutaciones (SMYL_MUTATE): procedure_ignora_tipo | sin_respaldo_columna | editor_envia_sin_columna | auto_pisa_manual
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const read = (f) => readFileSync(root + f, 'utf8');
const chromium = (() => { try { return require('playwright').chromium; } catch { return null; } })();
const skip = !chromium && 'Playwright no está instalado';
const SHOTS = process.env.SMYL_SHOTS || '';
const MUTATE = process.env.SMYL_MUTATE || '';

const src = { plantillas: read('smyl-consulta-plantillas.js'), checklist: read('smyl-protocol-checklist.js'), catalog: read('smyl-service-catalog.js') };
const mutate = (k, from, to) => { assert.ok(src[k].includes(from), 'mutación no aplicable: ' + from); src[k] = src[k].replace(from, to); };
if (MUTATE === 'procedure_ignora_tipo') mutate('plantillas', "if (t && Object.prototype.hasOwnProperty.call(PROCEDURES, t)) return t;", '');
if (MUTATE === 'sin_respaldo_columna') mutate('checklist', "if (r && r.error && noColumn(r.error)) return read('id,name,active');", '');
if (MUTATE === 'editor_envia_sin_columna') mutate('catalog', 'if(ctOk())row.consulta_tipo=', 'if(true)row.consulta_tipo=');
if (MUTATE === 'auto_pisa_manual') mutate('checklist', 'if (!T || !st.proc.auto) return false;', 'if (!T) return false;');

const T = (() => { const m = { exports: {} }; new Function('module', 'exports', 'window', src.plantillas).call(null, m, m.exports, {}); return m.exports; })();

test('procedureFor: el tipo declarado manda; sin tipo (o desconocido) se adivina por el nombre', () => {
  assert.equal(T.procedureFor({ name: 'Consulta general', consulta_tipo: 'endodoncia' }), 'endodoncia', 'el tipo declarado gana al nombre');
  assert.equal(T.procedureFor({ name: 'Limpieza dental', consulta_tipo: 'resina' }), 'resina', 'aunque el nombre diga otra cosa');
  for (const v of [null, undefined, '', 'inventado', 'toString', '__proto__', 'Resina']) assert.equal(T.procedureFor({ name: 'Limpieza dental', consulta_tipo: v }), 'limpieza', String(v));
  assert.equal(T.procedureFor({ name: 'Blanqueamiento' }), 'otro'); assert.equal(T.procedureFor(null), 'otro'); assert.equal(T.procedureFor(undefined), 'otro');
  for (const id of Object.keys(T.PROCEDURES)) assert.equal(T.procedureFor({ name: 'x', consulta_tipo: id }), id, id);
});

test('versiones y copias: ?v= subidos en app.html y sw.js, sufijo de CACHE_VERSION al final, copias idénticas en mobile/www', () => {
  const app = read('app.html'), sw = read('sw.js');
  for (const [f, v] of [['smyl-service-catalog.js', 24], ['smyl-consulta-plantillas.js', 3], ['smyl-protocol-checklist.js', 6]]) { assertAssetVersionAtLeast(app, f, v, 'app.html'); assertAssetVersionAtLeast(sw, f, v, 'sw.js'); }
  assert.match(sw, /const CACHE_VERSION = '[^']+-servicio-tipo-consulta-v1(?:-[a-z0-9]+)*';/);
  for (const f of ['smyl-service-catalog.js', 'smyl-consulta-plantillas.js', 'smyl-protocol-checklist.js', 'app.html', 'sw.js']) assert.equal(read('mobile/www/' + f), read(f), f);
  assert.match(read('supabase/functions/_shared/migration-sentinels.mjs'), /'20270122100000': \{ sentinel:/);
});

/* ---------- La Consulta (checklist) con un Supabase de mentira ---------- */
const FAKE = `
window.__wait = (ms) => new Promise((ok) => setTimeout(ok, ms || 30));
window.__mk = (cfg) => {
  const log = { selects: [] };
  const table = (name) => {
    let cols = '*'; const q = { select: (c) => { cols = c; return q; }, eq: () => q, order: () => q,
      then: (ok, ko) => {
        if (name !== 'smyl_services') return Promise.resolve({ data: [], error: null }).then(ok, ko);
        log.selects.push(cols);
        if (cols.includes('consulta_tipo') && cfg.sinColumna) return Promise.resolve({ data: null, error: { code: cfg.codigo || '42703', message: cfg.mensaje || 'column smyl_services.consulta_tipo does not exist' } }).then(ok, ko);
        return Promise.resolve({ data: cfg.services.map((s) => { const r = Object.assign({}, s); if (!cols.includes('consulta_tipo')) delete r.consulta_tipo; return r; }), error: null }).then(ok, ko);
      } };
    return q;
  };
  return { sb: { from: table, rpc: async () => ({ data: [], error: null }) }, log };
};
window.__boot = (o) => {
  const fake = window.__mk(o.cfg); window.sb = fake.sb;
  const host = document.createElement('div'); document.body.append(host);
  const cur = { host, fake, states: [], st: Object.assign(window.SmylProtocolChecklist.blank(), o.state || {}) };
  cur.opts = { patient: 'pac1', tenant: 't1', canInventory: false, appointment: () => o.appointment, safety: () => ({ allergyText: 'Sin alergias' }), openProcedure: () => {}, onChange: (s) => { cur.st = s; cur.states.push(s.proc && s.proc.id); }, onCharged: () => {} };
  cur.api = window.SmylProtocolChecklist.mount(host, Object.assign({}, cur.opts, { state: cur.st }));
  cur.proc = () => cur.st.proc.id; cur.names = () => cur.st.service.items.map((x) => x.name);
  cur.activo = () => [...host.querySelectorAll('[aria-pressed="true"], .pc-proc [aria-checked="true"], .pc-on')].map((e) => e.textContent.trim());
  return cur;
};
`;
async function withPage(fn) {
  const browser = await chromium.launch(); const page = await browser.newPage({ viewport: { width: 1000, height: 900 } }); page.setDefaultTimeout(5000);
  try {
    await page.setContent('<div id="host"></div>');
    await page.addStyleTag({ content: read('smyl-dental-record.css') });
    for (const f of ['smyl-procedure-safety.js', 'smyl-tooth-map.js']) await page.addScriptTag({ content: read(f) });
    await page.addScriptTag({ content: src.plantillas }); await page.addScriptTag({ content: src.checklist });
    await page.addStyleTag({ content: read('smyl-protocol-checklist.css') }); await page.addScriptTag({ content: FAKE });
    return await fn(page);
  } finally { await browser.close(); }
}
const APPT = { id: 'cita1', branchId: 'b1', serviceId: 's1', status: 'arrived' };

test('la Consulta toma la plantilla del tipo declarado en el catálogo, aunque el nombre diga otra cosa', { skip }, async () => {
  const out = await withPage((page) => page.evaluate(async ({ APPT }) => {
    const r = {};
    const a = window.__boot({ appointment: APPT, cfg: { services: [{ id: 's1', name: 'Limpieza profunda', active: true, consulta_tipo: 'endodoncia' }] } }); await window.__wait(80);
    r.conTipo = [a.proc(), a.fake.log.selects, a.names()];
    const b = window.__boot({ appointment: APPT, cfg: { services: [{ id: 's1', name: 'Limpieza profunda', active: true, consulta_tipo: null }] } }); await window.__wait(80);
    r.automatico = b.proc();
    const c = window.__boot({ appointment: APPT, cfg: { services: [{ id: 's1', name: 'Consulta general', active: true, consulta_tipo: 'resina' }] } }); await window.__wait(80);
    r.otroNombre = c.proc();
    return r;
  }, { APPT }));
  assert.equal(out.conTipo[0], 'endodoncia'); assert.match(out.conTipo[1][0], /consulta_tipo/); assert.deepEqual(out.conTipo[2], ['Limpieza profunda'], 'el nombre también se resuelve');
  assert.equal(out.automatico, 'limpieza', 'null = por el nombre'); assert.equal(out.otroNombre, 'resina');
});

test('sin la columna (migración sin aplicar) el catálogo se lee como antes y la plantilla sale del nombre', { skip }, async () => {
  const out = await withPage((page) => page.evaluate(async ({ APPT }) => {
    const r = {};
    for (const [k, cfg] of Object.entries({ pg: {}, postgrest: { codigo: 'PGRST204', mensaje: "Could not find the 'consulta_tipo' column of 'smyl_services' in the schema cache" } })) {
      const a = window.__boot({ appointment: APPT, cfg: Object.assign({ sinColumna: true, services: [{ id: 's1', name: 'Extracción simple', active: true, consulta_tipo: 'resina' }] }, cfg) }); await window.__wait(100);
      r[k] = [a.proc(), a.names(), a.fake.log.selects];
    }
    return r;
  }, { APPT }));
  for (const k of ['pg', 'postgrest']) { assert.deepEqual(out[k][1], ['Extracción simple'], k + ': el nombre sí se resuelve'); assert.equal(out[k][0], 'extraccion', k); assert.deepEqual(out[k][2], ['id,name,active,category,consulta_tipo,en_consulta,consulta_defaults,next_visit_days', 'id,name,active,category,consulta_tipo,en_consulta', 'id,name,active,category,consulta_tipo', 'id,name,active,category'], k + ': reintenta con el select de antes'); }
});

test('el tipo del catálogo manda: el formato sigue al servicio aunque la nota ya se hubiera tocado (no hay menú de procedimiento)', { skip }, async () => {
  const out = await withPage((page) => page.evaluate(async ({ APPT }) => {
    const st = window.SmylProtocolChecklist.blank(); st.proc.id = 'otro'; st.proc.auto = false; st.service.items = [{ id: 's1', name: '' }]; st.service.seeded = true;
    const a = window.__boot({ appointment: APPT, state: st, cfg: { services: [{ id: 's1', name: 'Resina', active: true, consulta_tipo: 'endodoncia' }] } }); await window.__wait(80);
    return [a.proc(), a.st.proc.auto];
  }, { APPT }));
  assert.deepEqual(out, ['endodoncia', true]);
});

/* ---------- Editor del catálogo (Configuración › Servicios) ---------- */
const PAGE = '<!doctype html><html lang="es"><head><meta charset="utf-8"><link rel="stylesheet" href="/smyl-service-catalog.css"><link rel="stylesheet" href="/smyl-service-catalog-stage1.css"></head><body><div id="p-precios"></div></body></html>';
async function withCatalog(fn) {
  const server = http.createServer((req, res) => {
    const u = decodeURIComponent(req.url.split('?')[0]);
    if (u === '/page.html') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(PAGE); }
    if (u === '/smyl-service-catalog.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end(src.catalog); }
    const f = root + u.slice(1);
    if (!existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': u.endsWith('.css') ? 'text/css' : 'text/javascript' }); res.end(readFileSync(f));
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const browser = await chromium.launch(); const page = await (await browser.newContext({ viewport: { width: 1000, height: 1000 }, serviceWorkers: 'block' })).newPage(); page.setDefaultTimeout(5000);
  try {
    await page.goto('http://127.0.0.1:' + server.address().port + '/page.html');
    return await fn(page);
  } finally { await browser.close(); server.close(); }
}
async function boot(page, withColumn, opts = {}) {
  await page.evaluate(([withColumn, opts]) => {
    window.__updates = []; window.__inserts = []; window.tenantId = 't1'; window.miRolEquipo = 'dueño'; window.TITULOS = {}; window.ir = () => {};
    const mk = (id, name, extra) => Object.assign({ id, tenant_id: 't1', template_key: null, name, patient_name: name, category: 'restorative', scope_type: 'session', pricing_mode: 'fixed', duration_minutes: 30, reference_price: 500, currency: 'MXN', active: true,
      sat_product_service_code: '85121800', sat_unit_code: 'E48', tax_object_code: '02', tax_treatment: 'exempt', fiscal_status: 'pending', prep_instructions: '' }, withColumn ? { consulta_tipo: null, en_consulta: false } : {}, opts.lds ? { consulta_defaults: null, next_visit_days: null } : {}, extra || {});
    let rows = [mk('a', 'Resina de prueba', withColumn ? Object.assign({ consulta_tipo: 'resina', en_consulta: true }, opts.lds ? { consulta_defaults: { aislamiento: 'Absoluto', color: 'A2', inventada: 'x' }, next_visit_days: 45 } : {}) : {}), mk('b', 'Servicio B')];
    window.__rows = () => rows;
    const builder = (table) => {
      const q = { filters: {}, op: 'select', patch: null };
      const api = { select() { return api; }, eq(k, v) { q.filters[k] = v; return api; }, in(k, v) { q.filters[k] = v; return api; }, order() { return api; }, update(p) { q.op = 'update'; q.patch = p; return api; }, insert(r) { q.op = 'insert'; q.patch = r; return api; }, upsert() { return api; }, delete() { return api; },
        then(ok, ko) {
          if (table !== 'smyl_services') return Promise.resolve({ data: [], error: null }).then(ok, ko);
          if (q.op === 'update') { window.__updates.push({ id: q.filters.id, patch: q.patch }); rows = rows.map((r) => r.id === q.filters.id ? Object.assign({}, r, q.patch) : r); return Promise.resolve({ data: [], error: null }).then(ok, ko); }
          if (q.op === 'insert') { window.__inserts.push(q.patch); return Promise.resolve({ data: [], error: null }).then(ok, ko); }
          return Promise.resolve({ data: rows, error: null }).then(ok, ko);
        } };
      return api;
    };
    window.sb = { auth: { getUser: async () => ({ data: { user: { id: 'u1' } } }) }, from: builder, rpc: async () => ({ data: [], error: null }), functions: { invoke: async () => ({ data: {}, error: null }) } };
  }, [withColumn, opts]);
  if (opts.plantillas !== false) await page.addScriptTag({ content: src.plantillas });
  for (const f of ['smyl-service-catalog-model.js', 'smyl-service-catalog.js']) await page.addScriptTag({ url: '/' + f });
  await page.evaluate(() => window.SmylServiceCatalog.reload()); await page.waitForSelector('.catalog-service', { state: 'attached' });
}
const openEdit = async (page, name) => { await page.evaluate((n) => [...document.querySelectorAll('.catalog-service')].find((a) => a.querySelector('h3') && a.querySelector('h3').textContent.trim() === n).querySelector('[data-edit]').click(), name); await page.waitForSelector('#catalog-dialog[open]'); };

test('editor del catálogo: muestra «Tipo de consulta», guarda el valor y «Automático» guarda null', { skip }, async () => {
  const out = await withCatalog(async (page) => {
    await boot(page, true); await openEdit(page, 'Resina de prueba');
    const r = {};
    r.opciones = await page.$$eval('#catalog-dialog [name="consulta_tipo"]', (os) => os.map((o) => [o.value, o.closest('label').textContent.trim()]));
    const marcado = () => page.$eval('#catalog-dialog [name="consulta_tipo"]:checked', (e) => e.value); r.actual = await marcado();
    r.ayuda = await page.textContent('#catalog-dialog .catalog-consulta-tipo');
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.evaluate(() => document.querySelector('#catalog-dialog .catalog-consulta-tipo').scrollIntoView({ block: 'center' })); await page.locator('#catalog-dialog').screenshot({ path: SHOTS + '/servicio-tipo-consulta.png' }); }
    await page.click('#catalog-dialog .svc-seg-b:has-text("Endodoncia")'); await page.click('#catalog-dialog [type=submit]'); await page.waitForFunction(() => window.__updates.length === 1);
    r.guardo = await page.evaluate(() => window.__updates[0].patch.consulta_tipo);
    await openEdit(page, 'Resina de prueba'); r.recargado = await marcado();
    await page.click('#catalog-dialog .svc-seg-b:has-text("Automático")'); await page.click('#catalog-dialog [type=submit]'); await page.waitForFunction(() => window.__updates.length === 2);
    r.auto = await page.evaluate(() => [window.__updates[1].patch.consulta_tipo, 'consulta_tipo' in window.__updates[1].patch]);
    // servicio nuevo
    await page.click('#catalog-custom'); await page.waitForSelector('#catalog-dialog[open]');
    await page.fill('#catalog-dialog [name="patient_name"]', 'Servicio nuevo'); await page.fill('#catalog-dialog [name="duration_minutes"]', '30');
    await page.click('#catalog-dialog .svc-seg-b:has-text("Limpieza")'); await page.click('#catalog-dialog [type=submit]'); await page.waitForFunction(() => window.__inserts.length === 1);
    r.nuevo = await page.evaluate(() => window.__inserts[0].consulta_tipo);
    return r;
  });
  assert.deepEqual(out.opciones, [['', 'Automático'], ['limpieza', 'Limpieza'], ['resina', 'Resina'], ['extraccion', 'Extracción'], ['endodoncia', 'Endodoncia'], ['otro', 'Nota libre']]);
  assert.equal(out.actual, 'resina'); assert.match(out.ayuda, /Formato de nota/); assert.match(out.ayuda, /Define qué nota se llena al atender este servicio\./);
  assert.equal(out.guardo, 'endodoncia'); assert.equal(out.recargado, 'endodoncia'); assert.deepEqual(out.auto, [null, true]); assert.equal(out.nuevo, 'limpieza');
});

test('editor del catálogo sin la columna: no muestra el campo, no la envía y guardar sigue funcionando', { skip }, async () => {
  const out = await withCatalog(async (page) => {
    await boot(page, false); await openEdit(page, 'Servicio B');
    const r = { campo: await page.locator('#catalog-dialog [name="consulta_tipo"]').count() };
    await page.fill('#catalog-dialog [name="duration_minutes"]', '45'); await page.click('#catalog-dialog [type=submit]'); await page.waitForFunction(() => window.__updates.length === 1);
    r.patch = await page.evaluate(() => Object.keys(window.__updates[0].patch)); r.error = await page.textContent('#catalog-dialog .catalog-form-error').catch(() => '');
    return r;
  });
  assert.equal(out.campo, 0); assert.ok(!out.patch.includes('consulta_tipo'), 'no se envía la columna: ' + out.patch.join(',')); assert.equal(out.error, '');
});

test('editor del catálogo: «Mostrar como botón en la consulta» se muestra, se guarda al editar y al crear, y la lista marca «En consulta»', { skip }, async () => {
  const out = await withCatalog(async (page) => {
    await boot(page, true); const r = {};
    r.insignias = await page.evaluate(() => [...document.querySelectorAll('.catalog-service')].map((a) => [a.querySelector('h3').textContent.trim(), /En consulta/.test(a.textContent)]).filter((x) => x[0] === 'Resina de prueba' || x[0] === 'Servicio B'));
    await openEdit(page, 'Servicio B');
    r.texto = await page.textContent('#catalog-dialog .catalog-en-consulta'); r.marcado0 = await page.isChecked('#catalog-dialog [name="en_consulta"]');
    r.cercaDeTipo = await page.evaluate(() => { const t = document.querySelector('#catalog-dialog .catalog-consulta-tipo'), e = document.querySelector('#catalog-dialog .catalog-en-consulta'); return t.nextElementSibling === e; });
    await page.check('#catalog-dialog [name="en_consulta"]'); await page.click('#catalog-dialog [type=submit]'); await page.waitForFunction(() => window.__updates.length === 1);
    r.guardo = await page.evaluate(() => window.__updates[0].patch.en_consulta);
    await openEdit(page, 'Servicio B'); r.recargado = await page.isChecked('#catalog-dialog [name="en_consulta"]');
    await page.uncheck('#catalog-dialog [name="en_consulta"]'); await page.click('#catalog-dialog [type=submit]'); await page.waitForFunction(() => window.__updates.length === 2);
    r.quito = await page.evaluate(() => window.__updates[1].patch.en_consulta);
    await page.click('#catalog-custom'); await page.waitForSelector('#catalog-dialog[open]');
    r.nuevoMarcado = await page.isChecked('#catalog-dialog [name="en_consulta"]');
    await page.fill('#catalog-dialog [name="patient_name"]', 'Servicio nuevo'); await page.fill('#catalog-dialog [name="duration_minutes"]', '30');
    await page.check('#catalog-dialog [name="en_consulta"]'); await page.click('#catalog-dialog [type=submit]'); await page.waitForFunction(() => window.__inserts.length === 1);
    r.nuevo = await page.evaluate(() => window.__inserts[0].en_consulta);
    return r;
  });
  assert.deepEqual(out.insignias, [['Resina de prueba', true], ['Servicio B', false]]);
  assert.match(out.texto, /Frecuente en la consulta/); assert.match(out.texto, /Sale en «★ Frecuentes» al elegir el servicio de hoy\./);
  assert.equal(out.marcado0, false, 'un servicio sin decidir no sale en la consulta'); assert.equal(out.cercaDeTipo, true, 'va junto a «Tipo de consulta»');
  assert.equal(out.guardo, true); assert.equal(out.recargado, true); assert.equal(out.quito, false); assert.equal(out.nuevoMarcado, false); assert.equal(out.nuevo, true);
});

test('editar servicio por secciones: encabezado con estado, cinco secciones, interruptores reales, vista previa y resumen fiscal en vivo, mismo payload', { skip }, async () => {
  const out = await withCatalog(async (page) => {
    await boot(page, true); await openEdit(page, 'Servicio B'); const r = {};
    r.eye = await page.textContent('#catalog-dialog .svc-ed-eye'); r.nombre = await page.textContent('#catalog-dialog [data-ed-name]');
    r.secs = await page.$$eval('#catalog-dialog [data-sec]', (s) => s.map((x) => x.dataset.sec)); r.nav = await page.$$eval('#catalog-dialog [data-go]', (s) => s.map((x) => x.textContent));
    r.interruptores = await page.$$eval('#catalog-dialog .svc-sw input', (s) => s.map((x) => x.type + ':' + x.name));
    r.datos = await page.$$eval('#catalog-dialog [data-sec="datos"] [name]', (s) => s.map((x) => x.name));
    r.fis0 = await page.textContent('#catalog-dialog [data-fis-sum]'); r.fisAbierta = await page.$eval('#catalog-dialog .catalog-fiscal', (d) => d.open);
    await page.evaluate(() => { document.querySelector('#catalog-dialog .catalog-fiscal').open = true; }); await page.fill('#catalog-dialog [name="sat_product_service_code"]', ''); r.fis1 = await page.textContent('#catalog-dialog [data-fis-sum]');
    await page.fill('#catalog-dialog [name="sat_product_service_code"]', '85121800'); await page.check('#catalog-dialog [name="fiscal_reviewed"]'); r.fis2 = await page.textContent('#catalog-dialog [data-fis-sum]');
    await page.fill('#catalog-dialog [name="patient_name"]', 'Blanqueamiento <b>x</b>'); r.h2 = await page.textContent('#catalog-dialog [data-ed-name]'); r.h2html = await page.$eval('#catalog-dialog [data-ed-name]', (e) => e.children.length);
    await page.fill('#catalog-dialog [name="prep_instructions"]', 'No comas antes.'); r.prev = await page.textContent('#catalog-dialog [data-prev-text]');
    await page.click('#catalog-dialog [type=submit]'); await page.waitForFunction(() => window.__updates.length === 1);
    r.payload = await page.evaluate(() => Object.keys(window.__updates[0].patch).sort());
    return r;
  });
  assert.equal(out.eye, 'Editar servicio'); assert.equal(out.nombre, 'Servicio B');
  assert.deepEqual(out.secs, ['datos', 'consulta', 'paciente', 'facturacion'].reduce((a, k) => (k === 'paciente' ? a.concat('agenda', k) : a.concat(k)), []).filter((k) => out.secs.includes(k)), 'orden: Datos, En la consulta, Agenda (si hay), Para el paciente, Facturación');
  assert.ok(out.secs[0] === 'datos' && out.secs.includes('consulta') && out.secs.slice(-2).join() === 'paciente,facturacion'); assert.deepEqual(out.nav.length, out.secs.length);
  assert.ok(out.interruptores.includes('checkbox:en_consulta'), 'los sí/no son casillas reales'); assert.ok(out.datos.includes('patient_name') && out.datos.includes('category') && out.datos.includes('duration_minutes') && out.datos.includes('reference_price'), 'nombre, categoría, duración y precio en Datos');
  assert.match(out.fis0, /^Falta/); assert.equal(out.fisAbierta, false); assert.match(out.fis1, /ClaveProdServ/); assert.equal(out.fis2, 'Revisada');
  assert.equal(out.h2, 'Blanqueamiento <b>x</b>', 'texto, no HTML'); assert.equal(out.h2html, 0);
  assert.equal(out.prev, '«Tu cita de Blanqueamiento <b>x</b> es el [fecha]. No comas antes.»');
  assert.ok(['patient_name', 'name', 'category', 'duration_minutes', 'reference_price', 'consulta_tipo', 'en_consulta', 'description', 'prep_instructions', 'sat_product_service_code', 'tax_treatment', 'fiscal_status'].every((k) => out.payload.includes(k)), 'el payload conserva los campos de siempre: ' + out.payload.join(','));
});

test('editor del catálogo sin la columna en_consulta: no muestra el campo ni la insignia y no la envía', { skip }, async () => {
  const out = await withCatalog(async (page) => {
    await boot(page, false); await openEdit(page, 'Servicio B');
    const r = { campo: await page.locator('#catalog-dialog [name="en_consulta"]').count(), insignia: await page.locator('.catalog-service', { hasText: 'En consulta' }).count() };
    await page.fill('#catalog-dialog [name="duration_minutes"]', '45'); await page.click('#catalog-dialog [type=submit]'); await page.waitForFunction(() => window.__updates.length === 1);
    r.patch = await page.evaluate(() => Object.keys(window.__updates[0].patch));
    return r;
  });
  assert.equal(out.campo, 0); assert.equal(out.insignia, 0); assert.ok(!out.patch.includes('en_consulta'), out.patch.join(','));
});

test('otros lugares que escriben servicios no tocan la columna (insertan sin ella y los cambios en bloque solo cambian lo pedido)', () => {
  const setup = read('smyl-schedule-setup.js'), sch = read('smyl-schedule.js');
  assert.doesNotMatch(setup, /consulta_tipo/); assert.doesNotMatch(sch, /consulta_tipo/);
  assert.match(src.catalog, /bulkWrite\(ids,\{reference_price:price\}\)/); assert.doesNotMatch(read('smyl-service-catalog-model.js'), /consulta_tipo/);
});


/* ---------- «Lo de siempre» y «Próxima cita sugerida» (migración 20270128110000) ---------- */
test('«Lo de siempre»: el bloque sale solo con la columna y un tipo elegido, con los campos de la plantilla del tipo', { skip }, async () => {
  const out = await withCatalog(async (page) => {
    await boot(page, true, { lds: true }); await openEdit(page, 'Resina de prueba');
    const r = {};
    const campos = () => page.$$eval('#catalog-dialog [data-lds] [data-k]', (os) => [...new Set(os.map((o) => o.getAttribute('data-k')))]);
    r.resina = await campos(); r.ayuda = await page.textContent('#catalog-dialog [data-lds]');
    r.sel = await page.$eval('#catalog-dialog [data-lds] [data-k="aislamiento"]', (e) => [e.tagName, e.value, [...e.options].map((o) => o.textContent)]);
    r.prohibidos = await page.$$eval('#catalog-dialog [data-lds] [data-k]', (os) => os.map((o) => o.getAttribute('data-k')).filter((k) => /anest|pieza|cara|observ/i.test(k)));
    r.alturas = await page.$$eval('#catalog-dialog [data-lds] select', (os) => os.map((o) => Math.round(o.getBoundingClientRect().height)));
    await page.click('#catalog-dialog .svc-seg-b:has-text("Limpieza")');
    r.limpieza = await campos(); r.hizo = await page.$$eval('#catalog-dialog [data-lds] [data-k="hizo"]', (os) => os.map((o) => o.type + ':' + o.value));
    r.descarto = await page.$eval('#catalog-dialog [data-lds]', (e) => /Absoluto/.test(e.textContent) && !!e.querySelector('[data-k="aislamiento"]'));
    r.hizoAlto = await page.$$eval('#catalog-dialog [data-lds] label', (os) => os.map((o) => Math.round(o.getBoundingClientRect().height)));
    await page.click('#catalog-dialog .svc-seg-b:has-text("Nota libre")');
    r.otro = await page.$$eval('#catalog-dialog [data-lds] [data-k]', (os) => os.map((o) => o.tagName + ':' + o.getAttribute('data-k') + ':' + o.getAttribute('maxlength')));
    await page.click('#catalog-dialog .svc-seg-b:has-text("Automático")');
    r.auto = await page.$eval('#catalog-dialog [data-lds]', (e) => e.hidden && e.querySelectorAll('[data-k]').length === 0);
    return r;
  });
  assert.deepEqual(out.resina, ['aislamiento', 'profundidad', 'proteccion', 'color', 'oclusion']);
  assert.match(out.ayuda, /Lo de siempre/); assert.match(out.ayuda, /Se prellena en la consulta; el doctor lo revisa antes de firmar\./);
  assert.deepEqual(out.sel, ['SELECT', 'Absoluto', ['—', 'Absoluto', 'Relativo']]);
  assert.deepEqual(out.prohibidos, []); assert.ok(out.alturas.every((h) => h >= 44), 'selects de 44 px o más ' + out.alturas);
  assert.deepEqual(out.limpieza, ['placa', 'sarro', 'sangrado', 'encias', 'hizo']); assert.equal(out.hizo.length, 5); assert.ok(out.hizo.every((x) => x.startsWith('checkbox:')));
  assert.equal(out.descarto, false, 'al cambiar de tipo se descartan los valores que no aplican'); assert.ok(out.hizoAlto.every((h) => h >= 44), 'casillas de 44 px o más ' + out.hizoAlto);
  assert.deepEqual(out.otro, [], '«Nota libre»: el texto libre no se prellena en la consulta, así que no se ofrece'); assert.equal(out.auto, true);
});

test('«Lo de siempre»: guardar envía el objeto limpio y los días; vacío es null; otro número se conserva', { skip }, async () => {
  const out = await withCatalog(async (page) => {
    await boot(page, true, { lds: true }); await openEdit(page, 'Resina de prueba');
    const r = {};
    r.dias = await page.$eval('#catalog-dialog [name="next_visit_days"]', (e) => [e.value, [...e.options].map((o) => o.textContent)]);
    r.sinSug = await page.$eval('#catalog-dialog [name="next_visit_days"] option[value=""]', (o) => o.textContent);
    await page.selectOption('#catalog-dialog [data-k="color"]', 'A3'); await page.selectOption('#catalog-dialog [name="next_visit_days"]', '180');
    await page.click('#catalog-dialog [type=submit]'); await page.waitForFunction(() => window.__updates.length === 1);
    r.patch1 = await page.evaluate(() => [window.__updates[0].patch.consulta_defaults, window.__updates[0].patch.next_visit_days, window.__updates[0].patch.consulta_tipo]);
    await openEdit(page, 'Resina de prueba');
    r.recargado = await page.evaluate(() => [document.querySelector('#catalog-dialog [data-k="color"]').value, document.querySelector('#catalog-dialog [name="next_visit_days"]').value]);
    for (const k of ['aislamiento', 'color']) await page.selectOption('#catalog-dialog [data-k="' + k + '"]', '');
    await page.selectOption('#catalog-dialog [name="next_visit_days"]', '');
    await page.click('#catalog-dialog [type=submit]'); await page.waitForFunction(() => window.__updates.length === 2);
    r.patch2 = await page.evaluate(() => [window.__updates[1].patch.consulta_defaults, window.__updates[1].patch.next_visit_days]);
    // cambiar de tipo y escribir; varias opciones; un solo envío con claves solo del tipo nuevo
    await openEdit(page, 'Resina de prueba'); await page.click('#catalog-dialog .svc-seg-b:has-text("Limpieza")');
    await page.check('#catalog-dialog [data-k="hizo"][value="Pulido"]'); await page.check('#catalog-dialog [data-k="hizo"][value="Flúor"]'); await page.selectOption('#catalog-dialog [data-k="placa"]', 'Escasa');
    await page.click('#catalog-dialog [type=submit]'); await page.waitForFunction(() => window.__updates.length === 3);
    r.patch3 = await page.evaluate(() => [window.__updates[2].patch.consulta_tipo, window.__updates[2].patch.consulta_defaults]);
    // «Nota libre»: texto
    await openEdit(page, 'Resina de prueba'); await page.click('#catalog-dialog .svc-seg-b:has-text("Nota libre")'); r.ldsOculto = await page.locator('#catalog-dialog [data-lds]').isHidden();
    await page.click('#catalog-dialog [type=submit]'); await page.waitForFunction(() => window.__updates.length === 4);
    r.patch4 = await page.evaluate(() => window.__updates[3].patch.consulta_defaults);
    // Automático: sin tipo no hay defaults
    await openEdit(page, 'Resina de prueba'); await page.click('#catalog-dialog .svc-seg-b:has-text("Automático")'); await page.click('#catalog-dialog [type=submit]'); await page.waitForFunction(() => window.__updates.length === 5);
    r.patch5 = await page.evaluate(() => [window.__updates[4].patch.consulta_defaults, 'consulta_defaults' in window.__updates[4].patch]);
    return r;
  });
  assert.deepEqual(out.dias[0], '45'); assert.deepEqual(out.dias[1], ['Sin sugerencia', 'En 1 semana', 'En 2 semanas', 'En 1 mes', 'En 3 meses', 'En 6 meses', 'En 1 año', 'En 45 días']);
  assert.deepEqual(out.patch1, [{ aislamiento: 'Absoluto', color: 'A3' }, 180, 'resina'], 'la clave inventada se descarta y los valores válidos se envían');
  assert.deepEqual(out.recargado, ['A3', '180']); assert.deepEqual(out.patch2, [null, null]);
  assert.deepEqual(out.patch3, ['limpieza', { placa: 'Escasa', hizo: ['Pulido', 'Flúor'] }]);
  assert.equal(out.ldsOculto, true); assert.equal(out.patch4, null, '«Nota libre» no guarda «lo de siempre»');
  assert.deepEqual(out.patch5, [null, true]);
});

test('«Lo de siempre» sin las columnas (o sin la plantilla cargada): no se pinta ni se envía y guardar sigue funcionando', { skip }, async () => {
  const sin = await withCatalog(async (page) => {
    await boot(page, true); await openEdit(page, 'Resina de prueba');
    const r = { bloque: await page.locator('#catalog-dialog [data-lds]').count(), dias: await page.locator('#catalog-dialog [name="next_visit_days"]').count() };
    await page.fill('#catalog-dialog [name="duration_minutes"]', '45'); await page.click('#catalog-dialog [type=submit]'); await page.waitForFunction(() => window.__updates.length === 1);
    r.patch = await page.evaluate(() => Object.keys(window.__updates[0].patch)); return r;
  });
  assert.equal(sin.bloque, 0); assert.equal(sin.dias, 0); assert.ok(!sin.patch.includes('consulta_defaults') && !sin.patch.includes('next_visit_days'), sin.patch.join(','));
  const sinP = await withCatalog(async (page) => {
    await boot(page, true, { lds: true, plantillas: false }); await openEdit(page, 'Resina de prueba');
    const r = { bloque: await page.locator('#catalog-dialog [data-lds]').count(), dias: await page.locator('#catalog-dialog [name="next_visit_days"]').count() };
    await page.fill('#catalog-dialog [name="duration_minutes"]', '45'); await page.click('#catalog-dialog [type=submit]'); await page.waitForFunction(() => window.__updates.length === 1);
    r.patch = await page.evaluate(() => Object.keys(window.__updates[0].patch)); return r;
  });
  assert.equal(sinP.bloque, 0, 'sin plantillas no hay bloque'); assert.equal(sinP.dias, 1, 'los días sí'); assert.ok(!sinP.patch.includes('consulta_defaults'), 'no se envía consulta_defaults sin poder leerlos: no borra lo guardado');
});

test('«Lo de siempre»: el bulkWrite y el modelo no tocan las columnas nuevas', () => {
  assert.doesNotMatch(read('smyl-service-catalog-model.js'), /consulta_defaults|next_visit_days/);
  assert.match(src.catalog, /bulkWrite\(ids,\{reference_price:price\}\)/);
  assert.equal(read('mobile/www/smyl-service-catalog.js'), read('smyl-service-catalog.js'));
});
