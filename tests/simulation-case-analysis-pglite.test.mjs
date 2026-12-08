// Simulador · fase 3 — columnas del análisis previo y costo por tokens, en un Postgres real en memoria (PGlite).
// Requiere @electric-sql/pglite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test <este archivo>
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const pricing = read('supabase/migrations/20261124120000_smyl_provider_pricing.sql');
const history = read('supabase/migrations/20261216100000_smyl_simulation_history.sql');
const migration = read('supabase/migrations/20261217101000_smyl_simulation_case_analysis.sql');
const require = createRequire(import.meta.url);
let pgliteEntry;
try { pgliteEntry = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [resolve(process.env.SMYL_PGLITE_DIR)] : []), resolve('.')] }); }
catch (error) { if (error.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw error; }
const skip = pgliteEntry ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato en PostgreSQL.';

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_OWNER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const WRITER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const MANAGER = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const ROLE = (n) => `f1000000-0000-4000-8000-0000000000a${n}`;
const ANALYSIS = { photo: { usable: 'yes', problem: 'none', confidence: 0.9 }, view: 'frontal_smile' };

async function setup(PGlite) {
  const db = new PGlite();
  await db.exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await db.exec(`
    create or replace function public.camila_es_miembro(p_tenant_id uuid) returns boolean language sql security definer stable set search_path = public as $$
      select p_tenant_id = auth.uid() or exists (select 1 from public.camila_usuarios where tenant_id = p_tenant_id and id = auth.uid() and activo) $$;
    insert into auth.users(id) values ('${OWNER}'), ('${OTHER_OWNER}'), ('${WRITER}'), ('${MANAGER}');
    insert into public.camila_tenants(id, nombre) values ('${OWNER}', 'SMYL A'), ('${OTHER_OWNER}', 'SMYL B');
    insert into public.camila_usuarios(id, tenant_id, rol, nombre, activo) values
      ('${WRITER}', '${OWNER}', 'staff', 'Escribe', true), ('${MANAGER}', '${OWNER}', 'staff', 'Administra', true);
    insert into public.smyl_roles(id, tenant_id, code, name) values ('${ROLE(1)}', '${OWNER}', 'escribe_t', 'Escribe'), ('${ROLE(3)}', '${OWNER}', 'admin_t', 'Administra');
    insert into public.smyl_role_permissions(tenant_id, role_id, permission_key) values
      ('${OWNER}', '${ROLE(1)}', 'clinical.read'), ('${OWNER}', '${ROLE(1)}', 'clinical.write'), ('${OWNER}', '${ROLE(3)}', 'clinic.manage');
    insert into public.smyl_member_roles(tenant_id, user_id, role_id) values ('${OWNER}', '${WRITER}', '${ROLE(1)}'), ('${OWNER}', '${MANAGER}', '${ROLE(3)}');
    insert into public.smyl_role_scopes(tenant_id, role_id, domain, scope) values
      ('${OWNER}', '${ROLE(1)}', 'clinical', 'clinic'), ('${OWNER}', '${ROLE(1)}', 'patients', 'clinic');`);
  await db.exec(pricing);
  await db.exec(history);
  await db.exec(migration);
  await db.exec(migration); // idempotente
  await db.exec(`alter role service_role bypassrls; revoke execute on function public.camila_es_miembro(uuid) from public; grant execute on function public.camila_es_miembro(uuid) to authenticated;`);
  return db;
}
const as = (db, uid) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
const admin = (db) => db.exec(`reset role; set role service_role;`);
const superuser = (db) => db.exec(`reset role;`);
const q = (db, sql) => db.query(sql).then((r) => r.rows);
const fails = (db, sql, re) => assert.rejects(() => db.exec(sql), re);
const sqlText = (v) => (v === null ? 'null' : `'${String(v).replace(/'/g, "''")}'`);

// Fila de análisis previo, como la inserta la Edge Function.
const insertAnalysis = (db, { requestId, outcome = 'success', usage = null, tenant = OWNER, model = 'claude-opus-5-5', analysis = ANALYSIS } = {}) =>
  db.exec(`insert into public.smyl_simulation_generations (tenant_id, actor_id, request_id, request_reason, contract_version, provider, model, usage, analysis, outcome, status, error_code)
    values ('${tenant}', '${WRITER}', '${requestId}', 'analisis_previo', 'analyze_smile_case_v1', 'anthropic', '${model}',
    ${usage ? sqlText(JSON.stringify(usage)) : 'null'}, ${outcome === 'success' ? sqlText(JSON.stringify(analysis)) : 'null'}, '${outcome}',
    '${outcome === 'success' ? 'generated' : 'failed'}', ${outcome === 'success' ? 'null' : "'refusal'"})`);
const insertImage = (db, { requestId, analysisId = null, outcome = 'success' } = {}) =>
  db.exec(`insert into public.smyl_simulation_generations (tenant_id, actor_id, request_id, request_reason, contract_version, provider, model, outcome, status, analysis_request_id)
    values ('${OWNER}', '${WRITER}', '${requestId}', 'primera_aproximacion_visual', 'visual-preview-v3-tooth-lock', 'openai', 'gpt-image-2-2026-04-21', '${outcome}',
    '${outcome === 'success' ? 'generated' : 'failed'}', ${analysisId ? sqlText(analysisId) : 'null'})`);

async function withDb(fn) {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite);
  try { await fn(db); } finally { await db.close(); }
}

test('la migración aplica dos veces: columnas nuevas, kind en la función y precios en blanco', { skip }, () => withDb(async (db) => {
  await superuser(db);
  const cols = await q(db, `select column_name, data_type from information_schema.columns where table_schema='public' and table_name='smyl_simulation_generations' and column_name in ('analysis','analysis_request_id') order by 1`);
  assert.deepEqual(cols.map((c) => [c.column_name, c.data_type]), [['analysis', 'jsonb'], ['analysis_request_id', 'text']]);
  const out = await q(db, `select pg_get_function_result(p.oid) as r from pg_proc p where p.proname='smyl_simulation_cost_summary' and p.pronamespace='public'::regnamespace`);
  assert.equal(out.length, 1); // el drop + create no deja dos versiones
  assert.match(out[0].r, /kind text/);
  const prices = await q(db, `select metric, price, currency, per_units from public.smyl_provider_prices where provider='anthropic' and model='claude-opus-5-5' order by metric`);
  assert.deepEqual(prices.map((p) => [p.metric, p.price, p.currency, Number(p.per_units)]), [['input_tokens', null, 'USD', 1000000], ['output_tokens', null, 'USD', 1000000]]);
}));

test('volver a aplicar la migración no pone un precio en blanco encima de uno ya capturado', { skip }, () => withDb(async (db) => {
  await superuser(db);
  await db.exec(`update public.smyl_provider_prices set price = 4, effective_from = date '2020-01-01' where model='claude-opus-5-5' and metric='input_tokens'`);
  await db.exec(migration);
  const rows = await q(db, `select price from public.smyl_provider_prices where model='claude-opus-5-5' and metric='input_tokens'`);
  assert.equal(rows.length, 1);
  assert.equal(Number(rows[0].price), 4);
}));

test('las columnas aceptan lo esperado y rechazan formas inválidas', { skip }, () => withDb(async (db) => {
  await admin(db);
  await insertAnalysis(db, { requestId: 'an1', usage: { input_tokens: 1000, output_tokens: 500 } });
  await insertImage(db, { requestId: 'gen1', analysisId: 'an1' });
  const [img] = await q(db, `select analysis_request_id, analysis from public.smyl_simulation_generations where request_id = 'gen1'`);
  assert.equal(img.analysis_request_id, 'an1');
  assert.equal(img.analysis, null);
  const [an] = await q(db, `select analysis from public.smyl_simulation_generations where request_id = 'an1'`);
  assert.equal(an.analysis.photo.usable, 'yes');
  await fails(db, `insert into public.smyl_simulation_generations (tenant_id, request_id, provider, outcome, analysis) values ('${OWNER}', 'x1', 'anthropic', 'success', '[1]'::jsonb)`, /check/i);
  await fails(db, `insert into public.smyl_simulation_generations (tenant_id, request_id, provider, outcome, analysis_request_id) values ('${OWNER}', 'x2', 'anthropic', 'success', '${'a'.repeat(121)}')`, /check/i);
}));

test('el guard sigue impidiendo editar el análisis y el id del análisis; el estado sí avanza', { skip }, () => withDb(async (db) => {
  await admin(db);
  await insertAnalysis(db, { requestId: 'an1' });
  await insertImage(db, { requestId: 'gen1', analysisId: 'an1' });
  await superuser(db);
  await fails(db, `update public.smyl_simulation_generations set analysis = '{"photo":{"usable":"no"}}'::jsonb where request_id = 'an1'`, /solo admite cambiar el estado/);
  await fails(db, `update public.smyl_simulation_generations set analysis = null where request_id = 'an1'`, /solo admite cambiar el estado/);
  await fails(db, `update public.smyl_simulation_generations set analysis_request_id = 'otro' where request_id = 'gen1'`, /solo admite cambiar el estado/);
  await fails(db, `delete from public.smyl_simulation_generations where request_id = 'an1'`, /no se elimina/);
  await as(db, WRITER);
  await db.exec(`select public.smyl_simulation_generation_feedback('gen1', 'accepted')`);
  await superuser(db);
  const [row] = await q(db, `select status, analysis_request_id from public.smyl_simulation_generations where request_id = 'gen1'`);
  assert.deepEqual([row.status, row.analysis_request_id], ['accepted', 'an1']);
}));

test('costo del análisis por tokens: vacío sin precio, calculado con precio, la imagen sigue por imagen', { skip }, () => withDb(async (db) => {
  await admin(db);
  await insertAnalysis(db, { requestId: 'an1', usage: { input_tokens: 1000, output_tokens: 500 } });
  await insertAnalysis(db, { requestId: 'an2', usage: { input_tokens: 2000, output_tokens: 100 } });
  await insertAnalysis(db, { requestId: 'an3', outcome: 'error', usage: { input_tokens: 300, output_tokens: 0 } }); // rechazo: sí costó entrada
  await insertAnalysis(db, { requestId: 'an4', outcome: 'error' }); // tiempo agotado sin uso medido: no cuenta costo
  await insertAnalysis(db, { requestId: 'anX', tenant: OTHER_OWNER, usage: { input_tokens: 9999, output_tokens: 9999 } }); // otra clínica
  await insertImage(db, { requestId: 'gen1', analysisId: 'an1' });
  await as(db, MANAGER);
  const range = `select * from public.smyl_simulation_cost_summary(current_date - 30, current_date + 1)`;
  let rows = await q(db, range);
  assert.equal(rows.length, 2);
  let an = rows.find((r) => r.kind === 'analisis');
  assert.deepEqual([an.provider, an.model, Number(an.generations), Number(an.successes), Number(an.errors)], ['anthropic', 'claude-opus-5-5', 4, 2, 2]);
  assert.equal(an.cost_mxn, null); // sin precios no se inventa
  assert.equal(rows.find((r) => r.kind === 'imagen').cost_mxn, null);

  // Solo el precio de entrada: sigue vacío (falta el de salida).
  await superuser(db);
  await db.exec(`update public.smyl_provider_prices set price = 4, effective_from = date '2020-01-01' where model='claude-opus-5-5' and metric='input_tokens'`);
  await db.exec(`update public.smyl_cost_settings set fx_usd_mxn = 20, fx_buffer_pct = 0`);
  await as(db, MANAGER);
  assert.equal((await q(db, range)).find((r) => r.kind === 'analisis').cost_mxn, null);

  // Con ambos precios: USD 4 / 1M entrada y USD 20 / 1M salida, tipo de cambio 20 (valores de prueba).
  await superuser(db);
  await db.exec(`update public.smyl_provider_prices set price = 20, effective_from = date '2020-01-01' where model='claude-opus-5-5' and metric='output_tokens'`);
  await as(db, MANAGER);
  rows = await q(db, range);
  an = rows.find((r) => r.kind === 'analisis');
  // entrada 3300 × 4/1e6 + salida 600 × 20/1e6 = 0.0132 + 0.012 = 0.0252 USD × 20 = 0.504 MXN (an4 no cuenta)
  assert.ok(Math.abs(Number(an.cost_mxn) - 0.504) < 1e-9, String(an.cost_mxn));

  // La imagen sigue por la métrica «image»: con su precio en MXN, 1 éxito × 1.50.
  await superuser(db);
  await db.exec(`update public.smyl_provider_prices set price = 1.50, currency = 'MXN', effective_from = date '2020-01-01' where model = 'gpt-image-2-2026-04-21' and metric = 'image'`);
  await as(db, MANAGER);
  assert.equal(Number((await q(db, range)).find((r) => r.kind === 'imagen').cost_mxn), 1.5);
}));

test('permisos de la función: sin clinic.manage se rechaza, anon no ejecuta', { skip }, () => withDb(async (db) => {
  await as(db, WRITER);
  await fails(db, `select * from public.smyl_simulation_cost_summary(current_date - 30, current_date)`, /No tienes permiso/);
  await superuser(db);
  const grants = await q(db, `select has_function_privilege('anon', 'public.smyl_simulation_cost_summary(date,date)', 'execute') as anon, has_function_privilege('authenticated', 'public.smyl_simulation_cost_summary(date,date)', 'execute') as auth`);
  assert.deepEqual([grants[0].anon, grants[0].auth], [false, true]);
}));
