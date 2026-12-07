// WhatsApp de soporte de la plataforma (migración 20270125100000). PostgreSQL real en memoria. Solo números inventados.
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
const migration = read('supabase/migrations/20270125100000_smyl_platform_support_contact.sql');

test('contrato de código: aditiva, sin números en el repositorio, sin permisos a anon, begin/commit', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdelete\s+from\b|\btruncate\b|\bdrop\s+table\b/i);
  assert.doesNotMatch(code, /grant [^;]* to [^;]*\b(anon)\b/i);
  assert.doesNotMatch(code, /\b\d{10,15}\b/, 'ningún número de teléfono en la migración');
  assert.doesNotMatch(code, /grant [^;]*smyl_platform_settings[^;]* to [^;]*authenticated/i);
  assert.match(code.trim(), /^begin;[\s\S]*commit;$/);
  assert.match(code, /enable row level security/);
});

test('PostgreSQL: get/set, bitácora, permisos y smyl_support_contact solo devuelve { whatsapp }', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pglite).href);
  const db = new PGlite();
  t.after(() => db.close());
  const q = (s, a = []) => db.query(s, a), exec = (s) => db.exec(s);
  await exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await exec(`
    alter table auth.users add column if not exists last_sign_in_at timestamptz, add column if not exists email text;
    alter table camila_tenants add column if not exists plan text default 'profesional', add column if not exists email text, add column if not exists vence_en timestamptz, add column if not exists created_at timestamptz default now();
    alter table smyl_branches add column if not exists active boolean default true;
  `);
  await exec(read('supabase/migrations/20261123140000_smyl_openpay_billing.sql'));
  await exec(read('supabase/migrations/20261217110000_smyl_platform_console.sql'));
  // Orden real: la última definición previa de smyl_platform_log_action y del CHECK de la bitácora es 20270108100000.
  await exec(read('supabase/migrations/20270107100000_smyl_platform_account_admin.sql'));
  await exec(read('supabase/migrations/20270108100000_smyl_platform_external_actions.sql'));
  await exec(migration);
  await exec(migration); // idempotente
  await exec('grant all on all tables in schema public, auth to service_role; alter role service_role bypassrls');
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20270125100000'].sentinel)).rows[0].ok, true);
  const as = async (role, sub, fn) => {
    await exec(`set role ${role}`); if (sub) await exec(`select set_config('request.jwt.claim.sub', '${sub}', false)`);
    try { return await fn(); } finally { await exec('reset role'); await exec("select set_config('request.jwt.claim.sub', '', false)"); }
  };
  const USER = '11111111-1111-4111-8111-111111111111';

  // Sin configurar.
  assert.deepEqual((await q('select public.smyl_platform_support_get() as r')).rows[0].r, { whatsapp: null, updated_at: null });
  assert.deepEqual((await as('authenticated', USER, () => q('select public.smyl_support_contact() as r'))).rows[0].r, { whatsapp: null });

  // Guardar, leer, borrar.
  const set = async (n) => (await q('select public.smyl_platform_support_set($1, $2) as r', [n, 'ricardo@lana'])).rows[0].r;
  assert.deepEqual(await set('525512345678'), { whatsapp: '525512345678' });
  const got = (await q('select public.smyl_platform_support_get() as r')).rows[0].r;
  assert.equal(got.whatsapp, '525512345678'); assert.ok(got.updated_at);
  const mine = (await as('authenticated', USER, () => q('select public.smyl_support_contact() as r'))).rows[0].r;
  assert.deepEqual(mine, { whatsapp: '525512345678' });
  assert.deepEqual(Object.keys(mine), ['whatsapp']);
  assert.deepEqual(await set(null), { whatsapp: null });
  assert.equal((await q('select public.smyl_platform_support_get() as r')).rows[0].r.whatsapp, null);
  assert.deepEqual((await as('authenticated', USER, () => q('select public.smyl_support_contact() as r'))).rows[0].r, { whatsapp: null });
  assert.deepEqual(await set(''), { whatsapp: null });

  // El servidor vuelve a rechazar lo que no son 11 a 15 dígitos.
  for (const bad of ['5512345678', '1234567890123456', '55 1234 5678', '+525512345678', 'abc']) {
    await assert.rejects(() => set(bad), (e) => e.code === '22023', bad);
  }
  await assert.rejects(() => q('select public.smyl_platform_support_set($1, $2)', ['525512345678', '']), (e) => e.code === '22023');
  // Un valor no válido ya guardado a la fuerza nunca llega a las clínicas.
  await q("update public.smyl_platform_settings set value = to_jsonb('<script>'::text) where key = 'support_whatsapp'");
  assert.deepEqual((await as('authenticated', USER, () => q('select public.smyl_support_contact() as r'))).rows[0].r, { whatsapp: null });
  assert.equal((await q('select public.smyl_platform_support_get() as r')).rows[0].r.whatsapp, null);

  // Sin sesión no hay lectura; anon no puede.
  await assert.rejects(() => as('authenticated', '', () => q('select public.smyl_support_contact()')), (e) => e.code === '42501');
  assert.equal((await q("select has_function_privilege('anon', 'public.smyl_support_contact()', 'execute') as ok")).rows[0].ok, false);

  // authenticated y anon no leen la tabla ni llaman las funciones del rol de servicio.
  await set('525512345678');
  await assert.rejects(() => as('authenticated', USER, () => q('select * from public.smyl_platform_settings')), (e) => e.code === '42501');
  await assert.rejects(() => as('anon', null, () => q('select * from public.smyl_platform_settings')), (e) => e.code === '42501');
  await assert.rejects(() => as('authenticated', USER, () => q("insert into public.smyl_platform_settings(key, value) values ('x', '1')")), (e) => e.code === '42501');
  for (const role of ['anon', 'authenticated', 'public']) {
    for (const fn of ['smyl_platform_support_get()', 'smyl_platform_support_set(text, text)', 'smyl_platform_log_action(text, uuid, uuid, text, text, jsonb)']) {
      assert.equal((await q(`select has_function_privilege('${role}', 'public.${fn}', 'execute') as ok`)).rows[0].ok, false, `${role} ${fn}`);
    }
  }
  for (const fn of ['smyl_platform_support_get()', 'smyl_platform_support_set(text, text)']) {
    assert.equal((await q(`select has_function_privilege('service_role', 'public.${fn}', 'execute') as ok`)).rows[0].ok, true);
  }
  for (const fn of ['smyl_platform_support_get', 'smyl_platform_support_set', 'smyl_support_contact', 'smyl_platform_log_action']) {
    const d = (await q('select prosecdef, proconfig from pg_proc where proname = $1', [fn])).rows[0];
    assert.equal(d.prosecdef, true, fn); assert.ok(d.proconfig.some((x) => x.startsWith('search_path=')), fn);
  }

  // Bitácora: acepta platform_support_set sin clínica; sigue rechazando acciones ajenas y motivos cortos.
  const log = (a, tenant = null, motivo = 'Cambio de número de soporte') => q('select public.smyl_platform_log_action($1, $2, null, $3, $4, $5::jsonb)', [a, tenant, motivo, 'ricardo@lana', '{"whatsapp":"525512345678"}']);
  await log('platform_support_set');
  const row = (await q("select action, actor, tenant_id, after from public.smyl_platform_audit where action = 'platform_support_set'")).rows[0];
  assert.equal(row.tenant_id, null); assert.deepEqual(row.after, { whatsapp: '525512345678' });
  await assert.rejects(() => log('clinic_suspend'), (e) => e.code === '22023');
  await assert.rejects(() => log('platform_support_set', null, 'ab'), (e) => e.code === '22023');
  await assert.rejects(() => log('clinic_send_access', null), (e) => e.code === '22023', 'las acciones de clínica siguen exigiendo clínica');
});
