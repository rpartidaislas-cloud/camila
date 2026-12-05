// Tipo de cambio automático (migración 20261220110000): columnas, historial solo para el rol de servicio y smyl_fx_status() con permiso.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
let pglite;
try { pglite = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [path.resolve(process.env.SMYL_PGLITE_DIR)] : []), path.resolve('.')] }); }
catch (e) { if (e.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw e; }
const migration = read('supabase/migrations/20261220110000_smyl_fx_auto_update.sql');
const pricing = read('supabase/migrations/20261124120000_smyl_provider_pricing.sql');
const OWNER = '00000000-0000-4000-8000-000000000001', MANAGER = '00000000-0000-4000-8000-000000000002', STAFF = '00000000-0000-4000-8000-000000000003';
const ROLE = (n) => `00000000-0000-4000-8000-0000000000a${n}`;

test('contrato de código: aditiva, sin cron, sin borrar datos, sin políticas ni permisos para el navegador sobre la tabla', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.match(code, /^\s*begin;/);
  assert.match(code, /commit;\s*$/);
  assert.doesNotMatch(code, /\bdelete\s+from\b|\btruncate\b|\bdrop\s+(table|column)\b/i);
  assert.doesNotMatch(code, /cron\.schedule|pg_net|create extension/i, 'el horario no se programa aquí (necesita secretos)');
  assert.doesNotMatch(code, /fx_buffer_pct\s*=/, 'no cambia el margen');
  assert.doesNotMatch(code, /create policy/i);
  assert.doesNotMatch(code, /grant [^;]*smyl_fx_history[^;]* to [^;]*\b(anon|authenticated)\b/i);
  assert.match(code, /security definer\s+set search_path = pg_catalog, public/);
});

test('PostgreSQL: columnas, historial solo servicio, smyl_fx_status() con clinic.manage y effective_mxn', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pglite).href);
  const db = new PGlite();
  t.after(() => db.close());
  const q = async (s, a = []) => (await db.query(s, a)).rows;
  const as = (uid, role = 'authenticated') => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); set role ${role};`);
  await db.exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await db.exec(`
    insert into auth.users(id) values ('${OWNER}'), ('${MANAGER}'), ('${STAFF}');
    insert into public.camila_tenants(id, nombre) values ('${OWNER}', 'SMYL A');
    insert into public.camila_usuarios(id, tenant_id, rol, nombre, activo) values ('${MANAGER}', '${OWNER}', 'staff', 'Administra', true), ('${STAFF}', '${OWNER}', 'staff', 'Recepción', true);
    insert into public.smyl_roles(id, tenant_id, code, name) values ('${ROLE(1)}', '${OWNER}', 'admin_t', 'Administra'), ('${ROLE(2)}', '${OWNER}', 'recep_t', 'Recepción');
    insert into public.smyl_role_permissions(tenant_id, role_id, permission_key) values ('${OWNER}', '${ROLE(1)}', 'clinic.manage'), ('${OWNER}', '${ROLE(2)}', 'patients.read');
    insert into public.smyl_member_roles(tenant_id, user_id, role_id) values ('${OWNER}', '${MANAGER}', '${ROLE(1)}'), ('${OWNER}', '${STAFF}', '${ROLE(2)}');`);
  await db.exec(pricing);
  await db.exec(migration);
  await db.exec(migration); // idempotente
  await db.exec('alter role service_role bypassrls');

  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20261220110000'].sentinel))[0].ok, true, 'el centinela reconoce la migración aplicada');

  await t.test('columnas nuevas y el margen original intactos', async () => {
    const cols = (await q("select column_name from information_schema.columns where table_schema='public' and table_name='smyl_cost_settings'")).map((r) => r.column_name);
    for (const c of ['fx_updated_at', 'fx_rate_date', 'fx_source']) assert.ok(cols.includes(c), c);
    assert.equal((await q('select fx_buffer_pct::text b from smyl_cost_settings'))[0].b, '8.00');
    await assert.rejects(db.query("update smyl_cost_settings set fx_source = repeat('x', 41)"), { code: '23514' });
  });

  await t.test('historial: authenticated y anon no lo leen ni escriben; el servicio sí; único por fecha y fuente', async () => {
    for (const role of ['authenticated', 'anon']) {
      await as(MANAGER, role);
      await assert.rejects(db.query('select * from smyl_fx_history'), { code: '42501' });
      await assert.rejects(db.query("insert into smyl_fx_history(rate_date, rate, source) values ('2026-12-01', 17.5, 'banxico_fix')"), { code: '42501' });
      await assert.rejects(db.query('update smyl_cost_settings set fx_usd_mxn = 1'), { code: '42501' });
    }
    await as(OWNER, 'service_role');
    await db.query("insert into smyl_fx_history(rate_date, rate, source) values ('2026-12-01', 17.5, 'banxico_fix')");
    await assert.rejects(db.query("insert into smyl_fx_history(rate_date, rate, source) values ('2026-12-01', 17.6, 'banxico_fix')"), { code: '23505' });
    await db.query("insert into smyl_fx_history(rate_date, rate, source) values ('2026-12-01', 17.6, 'manual')");
    await assert.rejects(db.query("insert into smyl_fx_history(rate_date, rate, source) values ('2026-12-02', 0, 'banxico_fix')"), { code: '23514' });
    assert.equal((await q('select count(*)::int n from smyl_fx_history'))[0].n, 2);
    await db.exec('reset role');
    assert.equal((await q("select relrowsecurity r from pg_class where oid = 'public.smyl_fx_history'::regclass"))[0].r, true);
  });

  await t.test('smyl_fx_status(): permisos de ejecución y verificación de clinic.manage en el servidor', async () => {
    await db.exec('reset role');
    for (const [role, want] of [['anon', false], ['authenticated', true]])
      assert.equal((await q(`select has_function_privilege('${role}','public.smyl_fx_status()','execute') ok`))[0].ok, want, role);
    await as(STAFF);
    await assert.rejects(db.query('select * from smyl_fx_status()'), { code: '42501' });
    await as(MANAGER);
    const r = (await q('select * from smyl_fx_status()'));
    assert.equal(r.length, 1);
    assert.deepEqual(Object.keys(r[0]).sort(), ['age_days', 'effective_mxn', 'fx_rate_date', 'fx_source', 'fx_updated_at'], 'no devuelve el FIX puro ni el margen');
    assert.equal(r[0].effective_mxn, null, 'sin tipo de cambio no se inventa uno');
    assert.equal(r[0].age_days, null); assert.equal(r[0].fx_updated_at, null);
    await db.exec('reset role');
  });

  await t.test('effective_mxn = fx × (1 + margen) y age_days en días enteros', async () => {
    await db.exec(`reset role; update smyl_cost_settings set fx_usd_mxn = 17.5, fx_buffer_pct = 8, fx_rate_date = '2026-12-01', fx_source = 'banxico_fix', fx_updated_at = now() - interval '3 days 5 hours'`);
    await as(OWNER); // el titular de la clínica
    let r = (await q('select effective_mxn::float8 e, age_days, fx_source, fx_rate_date::text d from smyl_fx_status()'))[0];
    assert.deepEqual({ e: r.e, age: r.age_days, s: r.fx_source, d: r.d }, { e: 18.9, age: 3, s: 'banxico_fix', d: '2026-12-01' });
    await db.exec(`reset role; update smyl_cost_settings set fx_updated_at = now() - interval '10 minutes', fx_buffer_pct = 5`);
    await as(MANAGER);
    r = (await q('select effective_mxn::float8 e, age_days from smyl_fx_status()'))[0];
    assert.deepEqual({ e: r.e, age: r.age_days }, { e: 18.375, age: 0 });
    const full = (await q('select * from smyl_fx_status()'))[0];
    assert.equal('fx_usd_mxn' in full || 'fx_buffer_pct' in full, false, 'el margen interno no sale de la base');
    await db.exec('reset role');
  });
});
