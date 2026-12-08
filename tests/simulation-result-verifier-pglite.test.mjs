// Simulador · fase 4 — columnas del verificador, guard y costo/conteo de veredictos, en un Postgres real en memoria (PGlite).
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
const analysis = read('supabase/migrations/20261217101000_smyl_simulation_case_analysis.sql');
const migration = read('supabase/migrations/20261218100000_smyl_simulation_verifier.sql');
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
const CHECKS = { face_or_lips_changed: { state: 'not_observed', confidence: 0.9 } };

async function setup(PGlite, { applyMigration = true } = {}) {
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
  await db.exec(analysis);
  if (applyMigration) {
    await db.exec(migration);
    await db.exec(migration); // idempotente
  }
  await db.exec(`alter role service_role bypassrls; revoke execute on function public.camila_es_miembro(uuid) from public; grant execute on function public.camila_es_miembro(uuid) to authenticated;`);
  return db;
}
const as = (db, uid) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
const admin = (db) => db.exec(`reset role; set role service_role;`);
const superuser = (db) => db.exec(`reset role;`);
const q = (db, sql) => db.query(sql).then((r) => r.rows);
const fails = (db, sql, re) => assert.rejects(() => db.exec(sql), re);
const sqlText = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`);

// Fila de generación (imagen), como la inserta la Edge Function.
const insertImage = (db, { requestId, tenant = OWNER, actor = WRITER, outcome = 'success' } = {}) =>
  db.exec(`insert into public.smyl_simulation_generations (tenant_id, actor_id, request_id, request_reason, contract_version, provider, model, outcome, status)
    values ('${tenant}', '${actor}', '${requestId}', 'primera_aproximacion_visual', 'visual-preview-v3-tooth-lock', 'openai', 'gpt-image-2-2026-04-21', '${outcome}', '${outcome === 'success' ? 'generated' : 'failed'}')`);
// Fila de verificación, como la inserta la Edge Function.
const insertVerification = (db, { requestId, parent = null, verdict = 'aceptable', outcome = 'success', usage = null, tenant = OWNER, model = 'claude-opus-5-5' } = {}) =>
  db.exec(`insert into public.smyl_simulation_generations (tenant_id, actor_id, request_id, request_reason, contract_version, provider, model, usage, analysis, parent_request_id, verdict, outcome, status, error_code)
    values ('${tenant}', '${WRITER}', '${requestId}', 'verificacion_resultado', 'verify_smile_result_v1', 'anthropic', '${model}',
    ${usage ? sqlText(JSON.stringify(usage)) : 'null'}, ${outcome === 'success' ? sqlText(JSON.stringify(CHECKS)) : 'null'}, ${sqlText(parent)}, ${sqlText(verdict)}, '${outcome}',
    '${outcome === 'success' ? 'generated' : 'failed'}', ${outcome === 'success' ? 'null' : "'refusal'"})`);

async function withDb(fn, opts) {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite, opts);
  try { await fn(db); } finally { await db.close(); }
}

test('la migración aplica dos veces: columnas nuevas, función de costo con columnas nuevas y una sola versión', { skip }, () => withDb(async (db) => {
  await superuser(db);
  const cols = await q(db, `select column_name, data_type from information_schema.columns where table_schema='public' and table_name='smyl_simulation_generations' and column_name in ('verdict','verification','parent_request_id') order by 1`);
  assert.deepEqual(cols.map((c) => [c.column_name, c.data_type]), [['parent_request_id', 'text'], ['verdict', 'text'], ['verification', 'jsonb']]);
  const out = await q(db, `select pg_get_function_result(p.oid) as r from pg_proc p where p.proname='smyl_simulation_cost_summary' and p.pronamespace='public'::regnamespace`);
  assert.equal(out.length, 1);
  assert.match(out[0].r, /kind text, verdict_accepted bigint, verdict_review bigint, verdict_rejected bigint/);
}));

test('el sentinel de la migración da true después de aplicarla y false antes', { skip }, async () => {
  const mod = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  const entry = Object.values(mod).find((v) => v && typeof v === 'object' && v['20261218100000']);
  assert.ok(entry, 'sentinel registrado para 20261218100000');
  const sql = entry['20261218100000'].sentinel;
  await withDb(async (db) => { await superuser(db); assert.equal((await q(db, sql))[0].ok, true); });
  await withDb(async (db) => { await superuser(db); assert.equal((await q(db, sql))[0].ok, false); }, { applyMigration: false });
});

test('las columnas aceptan lo esperado y rechazan formas inválidas', { skip }, () => withDb(async (db) => {
  await admin(db);
  await insertImage(db, { requestId: 'gen1' });
  await insertVerification(db, { requestId: 'ver1', parent: 'gen1', verdict: 'rechazado' });
  const [v] = await q(db, `select parent_request_id, verdict, analysis from public.smyl_simulation_generations where request_id = 'ver1'`);
  assert.deepEqual([v.parent_request_id, v.verdict], ['gen1', 'rechazado']);
  assert.equal(v.analysis.face_or_lips_changed.state, 'not_observed');
  const bad = (cols, vals) => `insert into public.smyl_simulation_generations (tenant_id, request_id, provider, outcome, ${cols}) values ('${OWNER}', '${Math.random()}', 'anthropic', 'success', ${vals})`;
  await fails(db, bad('verdict', `'casi'`), /check/i);
  await fails(db, bad('verification', `'[1]'::jsonb`), /check/i);
  await fails(db, bad('parent_request_id', `'${'a'.repeat(121)}'`), /check/i);
  for (const verdict of ['aceptable', 'requiere_revision', 'rechazado', 'no_verificado']) await db.exec(bad('verdict', `'${verdict}'`));
}));

test('guard: verdict y verification se escriben UNA vez (de NULL a valor) y no cambian después', { skip }, () => withDb(async (db) => {
  await admin(db);
  await insertImage(db, { requestId: 'gen1' });
  // El rol de servicio (Edge Function) puede actualizar SOLO esas dos columnas.
  await db.exec(`update public.smyl_simulation_generations set verdict = 'requiere_revision', verification = '{"version":1}'::jsonb where request_id = 'gen1' and verdict is null`);
  const [row] = await q(db, `select verdict, verification from public.smyl_simulation_generations where request_id = 'gen1'`);
  assert.equal(row.verdict, 'requiere_revision');
  assert.equal(row.verification.version, 1);
  // Segunda vez: ni cambiar ni borrar (ni siquiera con el mismo valor distinto de forma).
  await fails(db, `update public.smyl_simulation_generations set verdict = 'aceptable' where request_id = 'gen1'`, /solo admite cambiar el estado/);
  await fails(db, `update public.smyl_simulation_generations set verdict = null where request_id = 'gen1'`, /solo admite cambiar el estado/);
  await fails(db, `update public.smyl_simulation_generations set verification = '{"version":2}'::jsonb where request_id = 'gen1'`, /solo admite cambiar el estado/);
  await fails(db, `update public.smyl_simulation_generations set verification = null where request_id = 'gen1'`, /solo admite cambiar el estado/);
  // Cada columna se abre por separado: con verdict ya escrito, verification sí puede llenarse una vez si seguía vacía.
  await insertImage(db, { requestId: 'gen2' });
  await db.exec(`update public.smyl_simulation_generations set verdict = 'aceptable' where request_id = 'gen2'`);
  await db.exec(`update public.smyl_simulation_generations set verification = '{"version":1}'::jsonb where request_id = 'gen2'`);
  await fails(db, `update public.smyl_simulation_generations set verification = '{"version":9}'::jsonb where request_id = 'gen2'`, /solo admite cambiar el estado/);
  await fails(db, `delete from public.smyl_simulation_generations where request_id = 'gen1'`, /permission denied|no se elimina/);
  await superuser(db);
  await fails(db, `delete from public.smyl_simulation_generations where request_id = 'gen1'`, /no se elimina/);
}));

test('guard: sigue bloqueando editar prompt, analysis, parent_request_id y demás columnas; el estado y la calificación siguen avanzando', { skip }, () => withDb(async (db) => {
  await admin(db);
  await insertImage(db, { requestId: 'gen1' });
  await insertVerification(db, { requestId: 'ver1', parent: 'gen1' });
  await superuser(db);
  for (const set of [
    `prompt = 'otro'`, `analysis = '{"x":1}'::jsonb`, `analysis_request_id = 'otro'`, `parent_request_id = 'otro'`, `model = 'otro'`, `outcome = 'error'`,
    `request_id = 'otro'`, `tenant_id = '${OTHER_OWNER}'`, `usage = '{"input_tokens":1}'::jsonb`, `params = '{"a":1}'::jsonb`,
  ]) {
    await fails(db, `update public.smyl_simulation_generations set ${set} where request_id = 'ver1'`, /solo admite cambiar el estado/);
  }
  // parent_request_id solo en el insert: ni siquiera de null a valor.
  await fails(db, `update public.smyl_simulation_generations set parent_request_id = 'gen1' where request_id = 'gen1'`, /solo admite cambiar el estado/);
  // Estado y calificación: igual que antes.
  await as(db, WRITER);
  await db.exec(`select public.smyl_simulation_generation_feedback('gen1', 'accepted')`);
  await db.exec(`select public.smyl_simulation_generation_feedback('gen1', null, 'up')`);
  await fails(db, `select public.smyl_simulation_generation_feedback('gen1', 'discarded')`, /estado final/);
  await superuser(db);
  const [r] = await q(db, `select status, rating from public.smyl_simulation_generations where request_id = 'gen1'`);
  assert.deepEqual([r.status, r.rating], ['accepted', 'up']);
}));

// Nota: en Supabase el rol service_role ya puede actualizar TODA la tabla (grants por omisión del proyecto); este grant por columna solo
// documenta la intención y en PGlite lo hace visible. La protección real es el guard (solo verdict/verification, una sola vez).
test('permiso de columna: el rol de servicio no puede actualizar otras columnas; la sesión de la persona no escribe veredictos', { skip }, () => withDb(async (db) => {
  await admin(db);
  await insertImage(db, { requestId: 'gen1' });
  await fails(db, `update public.smyl_simulation_generations set prompt = 'x' where request_id = 'gen1'`, /permission denied/);
  await as(db, WRITER);
  await fails(db, `update public.smyl_simulation_generations set verdict = 'aceptable' where request_id = 'gen1'`, /permission denied/);
  await fails(db, `insert into public.smyl_simulation_generations (tenant_id, request_id, provider, outcome, verdict) values ('${OWNER}', 'z', 'x', 'success', 'aceptable')`, /permission denied/);
}));

test('el veredicto solo llega a la fila de la misma clínica y la misma persona (filtro del servidor)', { skip }, () => withDb(async (db) => {
  await admin(db);
  await insertImage(db, { requestId: 'gen1' });                     // WRITER, clínica A
  await insertImage(db, { requestId: 'gen1', tenant: OTHER_OWNER }); // mismo id en la clínica B
  const escribir = (tenant, actor) => db.query(`update public.smyl_simulation_generations set verdict = 'rechazado', verification = '{"version":1}'::jsonb
    where tenant_id = '${tenant}' and actor_id = '${actor}' and request_id = 'gen1' and verdict is null
      and (contract_version is null or (contract_version <> 'analyze_smile_case_v1' and contract_version <> 'verify_smile_result_v1')) returning id`).then((r) => r.rows.length);
  assert.equal(await escribir(OWNER, MANAGER), 0, 'otra persona de la misma clínica no escribe en una generación ajena');
  assert.equal(await escribir(OWNER, WRITER), 1);
  assert.equal(await escribir(OWNER, WRITER), 0, 'ya tiene veredicto');
  const filas = await q(db, `select tenant_id, verdict from public.smyl_simulation_generations where request_id = 'gen1' order by tenant_id`);
  assert.deepEqual(filas.map((f) => f.verdict), ['rechazado', null]);
  // Una fila de análisis o de verificación nunca se toma como «generación original».
  await insertVerification(db, { requestId: 'ver1', verdict: 'aceptable' });
  assert.equal(await db.query(`update public.smyl_simulation_generations set verdict = 'rechazado' where request_id = 'ver1' and verdict is null returning id`).then((r) => r.rows.length), 0);
}));

test('costo: la verificación se cuenta por tokens como el análisis; kind «verificacion»; sin precio no se inventa', { skip }, () => withDb(async (db) => {
  await admin(db);
  await insertVerification(db, { requestId: 'v1', verdict: 'aceptable', usage: { input_tokens: 4000, output_tokens: 300 } });
  await insertVerification(db, { requestId: 'v2', verdict: 'rechazado', usage: { input_tokens: 5000, output_tokens: 200 } });
  await insertVerification(db, { requestId: 'v3', verdict: 'requiere_revision', usage: { input_tokens: 1000, output_tokens: 100 } });
  await insertVerification(db, { requestId: 'v4', verdict: 'no_verificado', outcome: 'error', usage: { input_tokens: 700, output_tokens: 0 } }); // rechazo del proveedor: costó entrada
  await insertVerification(db, { requestId: 'v5', verdict: 'no_verificado', outcome: 'error' });                                                      // tiempo agotado sin uso: no cuenta
  await insertVerification(db, { requestId: 'vX', tenant: OTHER_OWNER, verdict: 'rechazado', usage: { input_tokens: 9999, output_tokens: 9999 } });   // otra clínica
  await insertImage(db, { requestId: 'gen1' });
  await as(db, MANAGER);
  const range = `select * from public.smyl_simulation_cost_summary(current_date - 30, current_date + 1)`;
  let rows = await q(db, range);
  const ver = rows.find((r) => r.kind === 'verificacion');
  assert.deepEqual([ver.provider, ver.model, Number(ver.generations), Number(ver.successes), Number(ver.errors)], ['anthropic', 'claude-opus-5-5', 5, 3, 2]);
  assert.equal(ver.cost_mxn, null);
  // Con precios (valores de prueba): USD 4/1M entrada, USD 20/1M salida, tipo de cambio 20.
  await superuser(db);
  await db.exec(`update public.smyl_provider_prices set price = 4, effective_from = date '2020-01-01' where model='claude-opus-5-5' and metric='input_tokens'`);
  await db.exec(`update public.smyl_provider_prices set price = 20, effective_from = date '2020-01-01' where model='claude-opus-5-5' and metric='output_tokens'`);
  await db.exec(`update public.smyl_cost_settings set fx_usd_mxn = 20, fx_buffer_pct = 0`);
  await as(db, MANAGER);
  rows = await q(db, range);
  const conPrecio = rows.find((r) => r.kind === 'verificacion');
  // entrada 4000+5000+1000+700 = 10700 × 4/1e6 = 0.0428; salida 300+200+100 = 600 × 20/1e6 = 0.012; total 0.0548 USD × 20 = 1.096 MXN (v5 no cuenta)
  assert.ok(Math.abs(Number(conPrecio.cost_mxn) - 1.096) < 1e-9, String(conPrecio.cost_mxn));
}));

test('conteo de veredictos: se cuentan en las filas de verificación (una por tipo), 0 en imagen; solo de la clínica de la persona', { skip }, () => withDb(async (db) => {
  await admin(db);
  for (const [id, verdict] of [['a1', 'aceptable'], ['a2', 'aceptable'], ['r1', 'requiere_revision'], ['x1', 'rechazado'], ['x2', 'rechazado'], ['x3', 'rechazado'], ['n1', 'no_verificado']]) {
    await insertVerification(db, { requestId: id, verdict, outcome: verdict === 'no_verificado' ? 'error' : 'success', usage: { input_tokens: 10, output_tokens: 1 } });
  }
  await insertVerification(db, { requestId: 'otra', tenant: OTHER_OWNER, verdict: 'rechazado' });
  await insertImage(db, { requestId: 'gen1' });
  await db.exec(`update public.smyl_simulation_generations set verdict = 'rechazado', verification = '{"version":1}'::jsonb where request_id = 'gen1'`); // el veredicto copiado en la generación NO se cuenta dos veces
  await as(db, MANAGER);
  const rows = await q(db, `select * from public.smyl_simulation_cost_summary(current_date - 30, current_date + 1)`);
  const ver = rows.find((r) => r.kind === 'verificacion');
  assert.deepEqual([Number(ver.verdict_accepted), Number(ver.verdict_review), Number(ver.verdict_rejected)], [2, 1, 3]);
  assert.equal(Number(ver.errors), 1);
  const img = rows.find((r) => r.kind === 'imagen');
  assert.deepEqual([Number(img.verdict_accepted), Number(img.verdict_review), Number(img.verdict_rejected)], [0, 0, 0]);
  assert.equal(rows.length, 2);
}));

test('permisos de la función de costo intactos: sin clinic.manage se rechaza, anon no ejecuta, authenticated sí; fechas inválidas', { skip }, () => withDb(async (db) => {
  await as(db, WRITER);
  await fails(db, `select * from public.smyl_simulation_cost_summary(current_date - 30, current_date)`, /No tienes permiso/);
  await as(db, MANAGER);
  await fails(db, `select * from public.smyl_simulation_cost_summary(current_date, current_date - 1)`, /rango de fechas/);
  await fails(db, `select * from public.smyl_simulation_cost_summary(current_date - 900, current_date)`, /rango de fechas/);
  await superuser(db);
  const g = await q(db, `select has_function_privilege('anon', 'public.smyl_simulation_cost_summary(date,date)', 'execute') as anon, has_function_privilege('authenticated', 'public.smyl_simulation_cost_summary(date,date)', 'execute') as auth, has_function_privilege('public', 'public.smyl_simulation_cost_summary(date,date)', 'execute') as pub`);
  assert.deepEqual([g[0].anon, g[0].auth, g[0].pub], [false, true, false]);
  const sec = await q(db, `select prosecdef, proconfig from pg_proc where proname = 'smyl_simulation_cost_summary' and pronamespace = 'public'::regnamespace`);
  assert.equal(sec[0].prosecdef, true);
  assert.ok(sec[0].proconfig.some((c) => /search_path/.test(c)));
}));

test('la migración es aditiva: no borra datos y no toca tablas ajenas', () => {
  assert.match(migration, /^begin;/m);
  assert.match(migration, /^commit;/m);
  assert.ok(!/drop table|truncate|delete from|alter column .* drop/i.test(migration));
  assert.ok(!/\bupdate public\./i.test(migration.replace(/--.*$/gm, '').replace(/\$\$[\s\S]*?\$\$/g, '')), 'no reescribe filas (fuera de los cuerpos de función)');
});

test('aceptar/descartar: una simulación con veredicto «rechazado» se puede descartar y calificar, pero no aceptar', { skip }, () => withDb(async (db) => {
  await admin(db);
  await insertImage(db, { requestId: 'rej1' });
  await insertImage(db, { requestId: 'ok1' });
  await insertImage(db, { requestId: 'rev1' });
  await db.exec(`update public.smyl_simulation_generations set verdict = 'rechazado', verification = '{"version":1}'::jsonb where request_id = 'rej1'`);
  await db.exec(`update public.smyl_simulation_generations set verdict = 'requiere_revision', verification = '{"version":1}'::jsonb where request_id = 'rev1'`);
  await as(db, WRITER);
  await fails(db, `select public.smyl_simulation_generation_feedback('rej1', 'accepted')`, /no se puede aceptar/);
  await db.exec(`select public.smyl_simulation_generation_feedback('rej1', null, 'down', 'cambio_rostro')`); // calificar sí
  await db.exec(`select public.smyl_simulation_generation_feedback('rej1', 'discarded')`);                    // descartar sí
  await db.exec(`select public.smyl_simulation_generation_feedback('ok1', 'accepted')`);                      // sin veredicto: igual que antes
  await db.exec(`select public.smyl_simulation_generation_feedback('rev1', 'accepted')`);                     // requiere revisión: se puede aceptar
  await superuser(db);
  const rows = await q(db, `select request_id, status from public.smyl_simulation_generations order by request_id`);
  assert.deepEqual(rows.map((r) => [r.request_id, r.status]), [['ok1', 'accepted'], ['rej1', 'discarded'], ['rev1', 'accepted']]);
  // La rechazada tampoco pasa a «aceptada» después de descartada (estado final) y los permisos de la función siguen.
  const g = await q(db, `select has_function_privilege('anon', 'public.smyl_simulation_generation_feedback(text,text,text,text,text)', 'execute') as anon, has_function_privilege('authenticated', 'public.smyl_simulation_generation_feedback(text,text,text,text,text)', 'execute') as auth`);
  assert.deepEqual([g[0].anon, g[0].auth], [false, true]);
}));
