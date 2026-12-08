// Tipo de cambio automático: módulo puro (parseo, rangos, cambio excesivo, idempotencia, secretos) y contrato estático de la Edge Function.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as fx from '../supabase/functions/_shared/fx-banxico.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const resp = (dato, fecha = '02/12/2026') => ({ bmx: { series: [{ idSerie: 'SF43718', titulo: 'Tipo de cambio', datos: [{ fecha, dato }] }] } });
const TOKEN = 'TOKEN-FICTICIO-123', SECRET = 'SECRETO-FICTICIO-456';

test('parseRate: punto, coma, miles, N/E, rango plausible 5 a 60', () => {
  assert.equal(fx.parseRate('17.4321'), 17.4321);
  assert.equal(fx.parseRate('17,4321'), 17.4321);
  assert.equal(fx.parseRate('18'), 18);
  for (const bad of ['N/E', 'n/d', '', null, undefined, 'abc', '17.4.3', '-17', '4.99', '60.01', '174321', '1,017.5']) assert.equal(fx.parseRate(bad), null, String(bad));
  assert.equal(fx.parseRate('5'), 5); assert.equal(fx.parseRate('60'), 60);
});

test('parseBanxicoDate: dd/mm/yyyy real', () => {
  assert.equal(fx.parseBanxicoDate('02/12/2026'), '2026-12-02');
  for (const bad of ['31/02/2026', '2026-12-02', '2/12/2026', '', null, '00/01/2026', '01/13/2026']) assert.equal(fx.parseBanxicoDate(bad), null, String(bad));
});

test('parseBanxicoResponse: respuesta buena, N/E, vacía y malformada', () => {
  assert.deepEqual(fx.parseBanxicoResponse(resp('17.4321')), { ok: true, rate: 17.4321, rateDate: '2026-12-02' });
  assert.deepEqual(fx.parseBanxicoResponse(resp('N/E')), { ok: false, reason: 'sin_dato' });
  assert.deepEqual(fx.parseBanxicoResponse(resp('99')), { ok: false, reason: 'sin_dato' }, 'fuera de rango = sin dato válido');
  assert.deepEqual(fx.parseBanxicoResponse({ bmx: { series: [{ datos: [] }] } }), { ok: false, reason: 'sin_dato' });
  for (const bad of [null, {}, { bmx: {} }, { bmx: { series: [] } }, { bmx: { series: [{}] } }, resp('17.5', '32/13/2026')]) assert.equal(fx.parseBanxicoResponse(bad).reason, 'respuesta_invalida');
});

test('decideUpdate: primera vez, cambio normal, mismo valor y fecha, más de 10 %', () => {
  const ok = { ok: true, rate: 17.5, rateDate: '2026-12-02' };
  assert.deepEqual(fx.decideUpdate(ok, null), { update: true });
  assert.deepEqual(fx.decideUpdate(ok, { fx_usd_mxn: null }), { update: true });
  assert.deepEqual(fx.decideUpdate(ok, { fx_usd_mxn: '17.2000', fx_rate_date: '2026-12-01' }), { update: true });
  assert.deepEqual(fx.decideUpdate(ok, { fx_usd_mxn: '17.5000', fx_rate_date: '2026-12-02' }), { update: false, reason: 'sin_cambios' });
  assert.deepEqual(fx.decideUpdate(ok, { fx_usd_mxn: 17.5, fx_rate_date: '2026-12-01' }), { update: true }, 'mismo valor otra fecha: se anota la fecha');
  assert.deepEqual(fx.decideUpdate(ok, { fx_usd_mxn: 15.9, fx_rate_date: '2026-12-01' }), { update: false, reason: 'cambio_excesivo' });
  assert.deepEqual(fx.decideUpdate(ok, { fx_usd_mxn: 20, fx_rate_date: '2026-12-01' }), { update: false, reason: 'cambio_excesivo' });
  assert.deepEqual(fx.decideUpdate(ok, { fx_usd_mxn: 16, fx_rate_date: '2026-12-01' }), { update: true }, '9.4 % se acepta');
  assert.deepEqual(fx.decideUpdate(ok, { fx_usd_mxn: 17.4, fx_rate_date: '2026-12-03' }), { update: false, reason: 'fecha_anterior' });
  assert.deepEqual(fx.decideUpdate(ok, { fx_usd_mxn: 17.4, fx_rate_date: '2026-12-02' }), { update: true }, 'misma fecha, valor distinto (corrección de Banxico)');
  assert.deepEqual(fx.decideUpdate(ok, { fx_usd_mxn: 17.4, fx_rate_date: '2026-11-30' }), { update: true }, 'fecha posterior');
  assert.deepEqual(fx.decideUpdate(ok, { fx_usd_mxn: 15.9, fx_rate_date: '2026-12-02' }), { update: false, reason: 'cambio_excesivo' }, 'misma fecha sigue con la guarda de 10 %');
  assert.deepEqual(fx.decideUpdate({ ok: false, reason: 'sin_dato' }, { fx_usd_mxn: 17 }), { update: false, reason: 'sin_dato' });
});

test('constantTimeEqual', () => {
  assert.equal(fx.constantTimeEqual('abc', 'abc'), true);
  assert.equal(fx.constantTimeEqual('abc', 'abd'), false);
  assert.equal(fx.constantTimeEqual('abc', 'abcd'), false);
  assert.equal(fx.constantTimeEqual('', 'a'), false);
});

function harness(over = {}) {
  const calls = { fetch: [], logs: [], saved: [], sleeps: [] };
  const queue = over.responses || [{ status: 200, json: resp('17.4321') }];
  const deps = {
    fetch: async (url, init) => { calls.fetch.push({ url, init }); const r = queue[Math.min(calls.fetch.length - 1, queue.length - 1)]; if (r.throw) throw new Error('red'); return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.json }; },
    sleep: async (ms) => { calls.sleeps.push(ms); },
    log: (...a) => calls.logs.push(JSON.stringify(a)),
    readSettings: async () => over.settings ?? { fx_usd_mxn: '17.2000', fx_rate_date: '2026-12-01' },
    saveRate: async (rate, date) => { calls.saved.push([rate, date]); },
  };
  const run = (headers = { 'x-cron-secret': SECRET }, method = 'POST', secret = SECRET) => fx.manejar({ method, header: (n) => headers[n] ?? null, secret, token: over.token ?? TOKEN, deps });
  return { calls, run };
}

test('manejar: 401 sin secreto, con secreto equivocado o si el entorno no lo tiene; nunca llama a Banxico', async () => {
  for (const [headers, secret] of [[{}, SECRET], [{ 'x-cron-secret': 'otro' }, SECRET], [{ 'x-cron-secret': '' }, SECRET], [{ 'x-cron-secret': 'x' }, ''], [{ 'x-cron-secret': '' }, '']]) {
    const h = harness();
    const r = await h.run(headers, 'POST', secret);
    assert.equal(r.status, 401); assert.deepEqual(r.body, { error: 'no_autorizado' });
    assert.equal(h.calls.fetch.length, 0);
  }
  assert.equal((await harness().run({ 'x-cron-secret': SECRET }, 'GET')).status, 405);
});

test('manejar: éxito guarda el FIX puro, usa el encabezado Bmx-Token y no filtra secretos', async () => {
  const h = harness();
  const r = await h.run();
  assert.equal(r.status, 200); assert.deepEqual(r.body, { updated: true, rate: 17.4321, rate_date: '2026-12-02' });
  assert.deepEqual(h.calls.saved, [[17.4321, '2026-12-02']], 'sin margen');
  assert.equal(h.calls.fetch[0].url, 'https://www.banxico.org.mx/SieAPIRest/service/v1/series/SF43718/datos/oportuno');
  assert.equal(h.calls.fetch[0].init.headers['Bmx-Token'], TOKEN); assert.equal(h.calls.fetch[0].init.headers.Accept, 'application/json');
  assert.ok(h.calls.fetch[0].init.signal, 'con tiempo límite');
  const all = JSON.stringify(r) + h.calls.logs.join('');
  assert.ok(!all.includes(TOKEN) && !all.includes(SECRET));
});

test('manejar: idempotente, cambio excesivo, sin dato', async () => {
  let h = harness({ settings: { fx_usd_mxn: '17.4321', fx_rate_date: '2026-12-02' } });
  assert.deepEqual((await h.run()).body, { updated: false, reason: 'sin_cambios' }); assert.equal(h.calls.saved.length, 0);
  h = harness({ settings: { fx_usd_mxn: '14', fx_rate_date: '2026-12-01' } });
  let r = await h.run();
  assert.deepEqual(r.body, { updated: false, reason: 'cambio_excesivo' }); assert.equal(r.status, 200); assert.equal(h.calls.saved.length, 0);
  assert.ok(h.calls.logs.some((l) => l.includes('10 %')), 'lo registra');
  h = harness({ responses: [{ status: 200, json: resp('N/E') }] });
  r = await h.run(); assert.deepEqual(r.body, { updated: false, reason: 'sin_dato' }); assert.equal(r.status, 200);
});

test('manejar: reintenta 5xx y fallas de red hasta 2 veces; no reintenta 401/403/4xx; sin token no llama', async () => {
  let h = harness({ responses: [{ status: 500 }, { throw: true }, { status: 200, json: resp('17.5') }] });
  let r = await h.run(); assert.equal(r.body.updated, true); assert.equal(h.calls.fetch.length, 3); assert.equal(h.calls.sleeps.length, 2);
  h = harness({ responses: [{ status: 503 }] });
  r = await h.run(); assert.equal(r.status, 502); assert.equal(h.calls.fetch.length, 3); assert.deepEqual(r.body, { updated: false, reason: 'banxico_no_disponible' });
  for (const code of [401, 403, 404, 429]) {
    h = harness({ responses: [{ status: code }] });
    r = await h.run(); assert.equal(r.status, 502); assert.equal(h.calls.fetch.length, 1, 'sin reintento ' + code);
    assert.ok(!(JSON.stringify(r) + h.calls.logs.join('')).includes(TOKEN));
  }
  h = harness({ token: '' });
  r = await h.run(); assert.equal(r.status, 500); assert.equal(h.calls.fetch.length, 0);
});

test('estático: la función usa el secreto de entorno, no sesión de usuario, cliente de servicio, escribe historial y ajustes', () => {
  const src = read('supabase/functions/fx-update/index.ts');
  assert.match(src, /Deno\.env\.get\("SMYL_FX_CRON_SECRET"\)/);
  assert.match(src, /Deno\.env\.get\("BANXICO_TOKEN"\)/);
  assert.doesNotMatch(src, /requireUser|auth\.getUser|auth-membership|_shared\/auth\.ts|Authorization/i, 'no usa sesión de usuario');
  assert.match(src, /SERVICE_ROLE_KEY/);
  assert.match(src, /from\("smyl_fx_history"\)\.upsert\(.*onConflict: "rate_date,source"/);
  assert.match(src, /from\("smyl_cost_settings"\)\.update\(\{ fx_usd_mxn: rate, fx_updated_at: .*fx_rate_date: rateDate, fx_source: FX_SOURCE/);
  assert.match(src, /req\.method === "OPTIONS"/);
  assert.doesNotMatch(src, /console\.\w+\([^)]*(BANXICO_TOKEN|CRON_SECRET|BANXICO_TOKEN\b)/, 'no registra secretos');
  const core = read('supabase/functions/_shared/fx-banxico.mjs');
  assert.match(core, /FETCH_TIMEOUT_MS = 15000/); assert.match(core, /MAX_RETRIES = 2/);
  assert.match(core, /constantTimeEqual\(sent, secret\)/);
  assert.doesNotMatch(core, /console\./, 'el módulo puro no imprime nada');
  assert.doesNotMatch(core.replace(/^\s*\/\/.*$/gm, ''), /fx_buffer_pct|\* *1\.0\d/, 'no suma margen');
  assert.match(read('supabase/config.toml'), /\[functions\.fx-update\]\s*\nverify_jwt = false/);
});

test('estático: el bundle está al día con la fuente y no filtra secretos', () => {
  const b = read('docs/bundles/fx-update.single-file.ts');
  assert.match(b, /SMYL_FX_CRON_SECRET/); assert.match(b, /constantTimeEqual/); assert.match(b, /fx_source: FX_SOURCE/);
  assert.doesNotMatch(b, /\bimport .* from ["']\.{1,2}\//);
});
