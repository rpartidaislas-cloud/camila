// Simulador · fase 6 — «Consumo de simulaciones» en Plan y consumo. Fake de la función smyl_simulation_cost_summary con jsdom.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
const S = require('../smyl-sim-consumption.js');
let JSDOM;
try { ({ JSDOM } = require(require.resolve('jsdom', { paths: [...(process.env.SMYL_JSDOM_DIR ? [resolve(process.env.SMYL_JSDOM_DIR)] : []), resolve('.')] }))); } catch { /* sin jsdom se omiten las pruebas de pantalla */ }
const skip = JSDOM ? false : 'Define SMYL_JSDOM_DIR para ejecutar la prueba de pantalla.';

const fila = (over) => ({ month: '2026-12-01', provider: 'openai', model: 'gpt-image-1', generations: 4, successes: 3, errors: 1, accepted: 2, discarded: 1, cost_mxn: 12.5, kind: 'imagen', verdict_accepted: 0, verdict_review: 0, verdict_rejected: 0, ...over });
const FILAS = [
  fila(),
  fila({ kind: 'analisis', provider: 'anthropic', model: 'claude-opus-5-5', generations: 6, accepted: 0, discarded: 0, cost_mxn: 3.2 }),
  fila({ kind: 'verificacion', provider: 'anthropic', model: 'claude-opus-5-5', generations: 5, accepted: 0, discarded: 0, cost_mxn: null, verdict_accepted: 3, verdict_review: 1, verdict_rejected: 1 }),
  fila({ month: '2026-11-01', generations: 2, successes: 2, errors: 0, accepted: 1, discarded: 0, cost_mxn: 0 }),
];

function pantalla(rpc, now) {
  const dom = new JSDOM('<!doctype html><article id="sim-usage"><p>Leyendo el consumo…</p></article>');
  const box = dom.window.document.getElementById('sim-usage');
  S.mount(box, rpc, { now: () => now || new Date(2026, 11, 2) });
  const esperar = () => new Promise((r) => setTimeout(r, 10));
  return { dom, box, esperar, texto: () => box.textContent.replace(/\s+/g, ' ') };
}

test('rangos: este mes, últimos 30 días y 90 días (incluyendo hoy)', () => {
  const hoy = new Date(2026, 11, 2);
  assert.deepEqual(S.rangeFor('mes', hoy), { from: '2026-12-01', to: '2026-12-02' });
  assert.deepEqual(S.rangeFor('30', hoy), { from: '2026-11-03', to: '2026-12-02' });
  assert.deepEqual(S.rangeFor('90', hoy), { from: '2026-09-04', to: '2026-12-02' });
});

test('agrupar: suma proveedores del mismo mes y tipo; si falta un precio el costo del grupo es null, nunca 0', () => {
  const g = S.aggregate([fila({ cost_mxn: 5 }), fila({ model: 'otro', generations: 1, cost_mxn: 2.5 }), fila({ kind: 'analisis', cost_mxn: null }), fila({ kind: 'verificacion', cost_mxn: 0, generations: 0 })]);
  const por = Object.fromEntries(g.map((x) => [x.kind, x]));
  assert.equal(por.imagen.generations, 5); assert.equal(por.imagen.cost, 7.5);
  assert.equal(por.analisis.cost, null);
  assert.equal(por.verificacion.cost, 0);
  assert.equal(S.totalCost(g), null, 'un precio faltante vuelve «Falta el precio» al total');
  assert.equal(S.money(null), 'Falta el precio');
  assert.equal(S.money(0), '$0.00 MXN');
  assert.equal(S.money(1234.5), '$1,234.50 MXN');
  assert.deepEqual(S.aggregate(null), []);
  assert.deepEqual(S.aggregate([{ month: '2026-12-01', kind: 'raro' }, null, 'x']), []);
});

test('errores: sin permiso, función no instalada y red se distinguen', () => {
  assert.equal(S.errorKind({ code: '42501', message: 'No tienes permiso para ver el costo de las simulaciones.' }), 'denied');
  assert.equal(S.errorKind({ message: 'permission denied for function' }), 'denied');
  assert.equal(S.errorKind({ code: 'PGRST202' }), 'unavailable');
  assert.equal(S.errorKind({ code: '42883' }), 'unavailable');
  assert.equal(S.errorKind(new TypeError('Failed to fetch')), 'failed');
});

test('pantalla: tabla por mes y tipo con generaciones, aceptadas, descartadas, veredictos y costo; leyenda; «Falta el precio»', { skip }, async () => {
  const llamadas = [];
  const p = pantalla(async (nombre, args) => { llamadas.push([nombre, args]); return { data: FILAS, error: null }; });
  await p.esperar();
  assert.deepEqual(llamadas[0], ['smyl_simulation_cost_summary', { p_from: '2026-12-01', p_to: '2026-12-02' }]);
  const t = p.texto();
  for (const s of ['Consumo de simulaciones', 'diciembre de 2026', 'noviembre de 2026', 'Imágenes generadas', 'Análisis previos de la foto', 'Verificaciones del resultado',
    'Aceptable 3 · Requiere revisión 1 · Rechazado 1', '$12.50 MXN', '$3.20 MXN', 'Estimado; no es una factura', 'Generaciones', 'Aceptadas', 'Descartadas']) assert.ok(t.includes(s), s);
  const celdas = [...p.box.querySelectorAll('td')].map((x) => x.textContent);
  assert.ok(celdas.includes('Falta el precio'), 'la verificación sin precio no se muestra como 0');
  assert.ok(!celdas.includes('$0.00 MXN') || p.box.querySelector('tbody th').textContent.length > 0);
  assert.equal(p.box.querySelector('.usage-sim-total strong').textContent, 'Falta el precio', 'el total tampoco inventa un número');
  assert.equal(p.box.querySelectorAll('table').length, 2, 'una tabla por mes');
  assert.equal(p.box.querySelectorAll('[data-label]').length > 0, true);
});

test('pantalla: sin precios faltantes el total es la suma; costo 0 real se muestra como $0.00', { skip }, async () => {
  const p = pantalla(async () => ({ data: [fila({ cost_mxn: 10 }), fila({ kind: 'analisis', cost_mxn: 2.25 }), fila({ month: '2026-11-01', cost_mxn: 0 })], error: null }));
  await p.esperar();
  assert.equal(p.box.querySelector('.usage-sim-total strong').textContent, '$12.25 MXN');
  assert.ok(p.texto().includes('$0.00 MXN'));
});

test('pantalla: sin permiso muestra «Sin acceso» (nunca vacío ni cero)', { skip }, async () => {
  const p = pantalla(async () => ({ data: null, error: { code: '42501', message: 'No tienes permiso para ver el costo de las simulaciones.' } }));
  await p.esperar();
  assert.ok(p.texto().includes('Sin acceso'));
  assert.ok(!p.box.querySelector('table'));
  assert.ok(!/\$0|\b0 generaciones/.test(p.texto()));
});

test('pantalla: error de red avisa y ofrece reintentar; el reintento vuelve a leer', { skip }, async () => {
  let n = 0;
  const p = pantalla(async (nombre) => { if (nombre === 'smyl_fx_status') return { data: [], error: null }; n += 1; if (n === 1) throw new TypeError('Failed to fetch'); return { data: FILAS, error: null }; });
  await p.esperar();
  assert.match(p.texto(), /No pudimos leer el consumo\. Revisa tu conexión e inténtalo de nuevo\./);
  assert.ok(!p.box.querySelector('table'));
  const reintentar = [...p.box.querySelectorAll('button')].find((b) => b.textContent === 'Reintentar');
  assert.ok(reintentar);
  reintentar.click(); await p.esperar();
  assert.equal(n, 2);
  assert.ok(p.box.querySelector('table'));
});

test('pantalla: función aún no instalada y respuesta rara no se muestran como cero; sin cliente avisa', { skip }, async () => {
  const a = pantalla(async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } })); await a.esperar();
  assert.match(a.texto(), /todavía no está activado/);
  const b = pantalla(async () => ({ data: { raro: true }, error: null })); await b.esperar();
  assert.match(b.texto(), /No pudimos leer el consumo/);
  const c = pantalla(null); await c.esperar();
  assert.match(c.texto(), /todavía no está activado/);
  const d = pantalla(async () => ({ data: [], error: null })); await d.esperar();
  assert.match(d.texto(), /No hay simulaciones en este periodo\./);
});

test('pantalla: el selector de rango vuelve a pedir con las fechas correctas y una respuesta vieja no pisa a la nueva', { skip }, async () => {
  const pendientes = [];
  const llamadas = [];
  const p = pantalla((nombre, args) => nombre === 'smyl_fx_status' ? Promise.resolve({ data: [], error: null }) : new Promise((resolver) => { llamadas.push(args); pendientes.push(resolver); }));
  const select = p.box.querySelector('#sim-usage-range');
  assert.deepEqual([...select.options].map((o) => o.textContent), ['Este mes', 'Últimos 30 días', 'Últimos 90 días']);
  select.value = '90'; select.dispatchEvent(new p.dom.window.Event('change'));
  assert.deepEqual(llamadas.map((l) => [l.p_from, l.p_to]), [['2026-12-01', '2026-12-02'], ['2026-09-04', '2026-12-02']]);
  pendientes[1]({ data: [fila({ cost_mxn: 1 })], error: null }); await p.esperar();
  pendientes[0]({ data: [fila({ generations: 99, cost_mxn: 9 })], error: null }); await p.esperar();
  assert.ok(!p.texto().includes('99'), 'la respuesta vieja se ignora');
});

test('pantalla: nada del servidor se interpreta como HTML', { skip }, async () => {
  const p = pantalla(async () => ({ data: [fila({ month: '<img src=x onerror=alert(1)>', kind: 'imagen' }), fila({ model: '<b>x</b>' })], error: null }));
  await p.esperar();
  assert.equal(p.box.querySelector('img'), null);
  assert.equal(p.box.querySelector('b'), null);
});

test('estático: consumos.html trae la tarjeta, carga el módulo antes del script principal, y no usa innerHTML ni datos de pacientes', () => {
  const html = read('consumos.html'), js = read('smyl-sim-consumption.js'), main = read('smyl-consumption.js');
  assert.match(html, /id="sim-usage"[^>]*>[\s\S]*Consumo de simulaciones/);
  assert.ok(html.indexOf('smyl-sim-consumption.js?v=3') > 0 && html.indexOf('smyl-sim-consumption.js?v=3') < html.indexOf('smyl-consumption.js?v=13'));
  assert.match(html, /smyl-consumption\.css\?v=9/);
  assert.match(main, /function mountSimUsage\(\)\{var box=document\.getElementById\('sim-usage'\);if\(box&&window\.SmylSimConsumption\)window\.SmylSimConsumption\.mount\(box,sb\?/);
  assert.match(main, /bindDynamic\(\);mountSimUsage\(\);loadRadiographUsage\(\);/);
  assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML/.test(js));
  assert.match(js, /Estimado; no es una factura/);
  assert.match(js, /Falta el precio/);
  assert.ok(!/patient_id|paciente_id|\.nombre|p_patient/i.test(js), 'la función no devuelve ni se pide ningún paciente');
});

test('estático: sw.js, versiones, copia móvil y CACHE_VERSION', () => {
  const sw = read('sw.js');
  assert.ok(sw.includes("'/camila/smyl-sim-consumption.js?v=3'") && sw.includes("'/camila/smyl-consumption.js?v=13'") && sw.includes("'/camila/smyl-consumption.css?v=9'"));
  assert.match(sw, /const CACHE_VERSION = '[^']*-sim-fase5-sim-fase5b-revision-sim-fase6-sim-fase6b-fx-fx2(?:-importar-expediente-v[0-9]+)?(?:-importar-propuestas-v1)?(?:-exploracion-bucal-v1)?(?:-seguridad-o0-v1)?(?:-exploracion-complementaria-v1)?(?:-denticion-temporal-v1)?';/);
  for (const f of ['smyl-sim-consumption.js', 'smyl-consumption.js', 'smyl-consumption.css', 'consumos.html']) assert.equal(read('mobile/www/' + f), read(f), f);
  assert.match(read('mobile/scripts/sync-web.js'), /smyl-sim-consumption\.js/);
  const css = read('smyl-consumption.css'), cola = css.slice(css.indexOf('Consumo de simulaciones (Fase 6)'));
  for (const m of cola.matchAll(/font-size:(\d+)px/g)) assert.ok(Number(m[1]) >= 12, m[0]);
});

// ---- Línea del tipo de cambio (smyl_fx_status) ----
const FX = (over) => ({ effective_mxn: '18.9000', fx_updated_at: '2026-12-01T19:00:00Z', fx_rate_date: '2026-12-01', fx_source: 'banxico_fix', age_days: 1, ...over });
const conFx = (fxResult, resumen = { data: FILAS, error: null }) => async (name) => (name === 'smyl_fx_status' ? (typeof fxResult === 'function' ? fxResult() : fxResult) : resumen);

test('fxLine: solo el dólar usado, antigüedad y fuente; aviso si pasan más de 3 días o nunca se actualizó; nada sin tipo de cambio; nunca el margen', () => {
  assert.deepEqual(S.fxLine(FX()), { warn: false, text: 'Dólar usado para el cálculo: $18.90 MXN · actualizado hace 1 día · Banxico FIX' });
  assert.equal(S.fxLine(FX({ age_days: 0 })).text.includes('actualizado hoy'), true);
  assert.equal(S.fxLine(FX({ age_days: 3 })).warn, false, '3 días todavía es normal (fin de semana)');
  const viejo = S.fxLine(FX({ age_days: 5 }));
  assert.equal(viejo.warn, true); assert.match(viejo.text, /^Tipo de cambio sin actualizar hace 5 días · Dólar usado para el cálculo: \$18\.90 MXN/);
  const nunca = S.fxLine(FX({ age_days: null, fx_updated_at: null }));
  assert.equal(nunca.warn, true); assert.match(nunca.text, /^Tipo de cambio sin actualizar automáticamente/);
  assert.equal(S.fxLine(FX({ effective_mxn: null, age_days: null })), null, 'sin tipo de cambio ya lo dice «Falta el precio»');
  assert.equal(S.fxLine(null), null); assert.equal(S.fxLine(undefined), null);
  assert.equal(S.fxLine(FX({ fx_source: 'manual' })).text.includes('Banxico'), false);
  assert.equal(/margen/i.test(S.fxLine(FX({ fx_buffer_pct: 8, fx_usd_mxn: 17.5 })).text), false, 'no menciona el margen');
  assert.ok(!/fx_buffer_pct|fx_usd_mxn|margen/i.test(read('smyl-sim-consumption.js').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), 'el cliente no lee ni muestra el margen');
});

test('pantalla: muestra la línea del dólar, sin duplicar «Falta el precio»', { skip }, async () => {
  const p = pantalla(conFx({ data: [FX()], error: null }));
  await p.esperar();
  const linea = p.box.querySelector('[data-sim-fx]');
  assert.equal(linea.hidden, false);
  assert.equal(linea.textContent, 'Dólar usado para el cálculo: $18.90 MXN · actualizado hace 1 día · Banxico FIX');
  assert.ok(p.texto().includes('Falta el precio'), 'el resumen sigue igual');
  const w = pantalla(conFx({ data: [FX({ age_days: 9 })], error: null }));
  await w.esperar();
  assert.match(w.box.querySelector('[data-sim-fx]').textContent, /^Tipo de cambio sin actualizar hace 9 días/);
  assert.ok(w.box.querySelector('[data-sim-fx]').classList.contains('usage-sim-missing'));
  const sinFx = pantalla(conFx({ data: [FX({ effective_mxn: null, age_days: null })], error: null }));
  await sinFx.esperar();
  assert.equal(sinFx.box.querySelector('[data-sim-fx]').hidden, true);
  assert.ok(sinFx.texto().includes('Falta el precio'));
});

test('pantalla: sin permiso, error, función faltante o excepción en el tipo de cambio no rompen la tarjeta', { skip }, async () => {
  for (const fx of [{ data: null, error: { code: '42501', message: 'No tienes permiso' } }, { data: null, error: { code: 'PGRST202', message: 'x' } }, () => { throw new Error('boom'); }, () => Promise.reject(new Error('red')), { data: [], error: null }, { data: null, error: null }]) {
    const p = pantalla(conFx(fx));
    await p.esperar();
    assert.equal(p.box.querySelector('[data-sim-fx]').hidden, true);
    assert.ok(p.texto().includes('Costo estimado') || p.texto().includes('Generaciones'), 'la tabla del consumo sigue');
  }
});

test('pantalla: el texto del tipo de cambio nunca se interpreta como HTML', { skip }, async () => {
  const p = pantalla(conFx({ data: [FX({ fx_source: '<img src=x onerror=alert(1)>' })], error: null }));
  await p.esperar();
  assert.equal(p.box.querySelector('img'), null);
});
