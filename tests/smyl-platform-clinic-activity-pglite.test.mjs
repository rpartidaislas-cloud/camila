// Consola de la plataforma: uso de los últimos 30 días de una clínica (migración 20270120100000). PostgreSQL real en memoria.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { randomUUID as uuid } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
let pglite;
try { pglite = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [path.resolve(process.env.SMYL_PGLITE_DIR)] : []), path.resolve('.')] }); }
catch (e) { if (e.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw e; }
const migration = read('supabase/migrations/20270120100000_smyl_platform_clinic_activity.sql');

test('contrato de código: aditiva, solo lectura, solo rol de servicio', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdelete\s+from\b|\btruncate\s+table\b|\bdrop\s+table\b|\bupdate\s+public\.|\binsert\s+into\b/i);
  assert.doesNotMatch(code, /grant [^;]* to [^;]*\b(anon|authenticated)\b/i);
  assert.doesNotMatch(code, /\bnombre\b|\bemail\b|patient_id/i, 'no toca nombres, correos ni ids de pacientes');
  assert.match(code, /security definer set search_path = pg_catalog, public/);
  assert.match(code, /revoke all on function public\.smyl_platform_clinic_activity\(uuid\) from public, anon, authenticated;/);
  assert.match(code, /grant execute on function public\.smyl_platform_clinic_activity\(uuid\) to service_role;/);
  assert.match(code.trim(), /^begin;[\s\S]*commit;$/);
});

test('PostgreSQL: conteos solo de la clínica pedida, cortes de fecha, permisos, P0002 e idempotencia', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pglite).href);
  const db = new PGlite();
  t.after(() => db.close());
  const q = (s, a = []) => db.query(s, a), exec = (s) => db.exec(s);
  await exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await exec(`
    alter table auth.users add column if not exists last_sign_in_at timestamptz, add column if not exists email text;
    alter table public.camila_tenants add column if not exists email text;
    alter table public.camila_pacientes add column if not exists created_at timestamptz not null default now();
    alter table public.smyl_appointments add column if not exists starts_at timestamptz default now(), add column if not exists status text default 'confirmed';
    create table public.smyl_encounters (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, status text not null, closed_at timestamptz);
    create table public.smyl_ai_usage_log (id bigint generated always as identity primary key, tenant_id uuid not null, estimated_cost_usd numeric(10,5), created_at timestamptz not null default now());
    create table public.smyl_cost_settings (id boolean primary key default true check (id), fx_usd_mxn numeric(10,4));
  `);
  await exec(read('supabase/migrations/20261123140000_smyl_openpay_billing.sql'));
  await exec(migration);
  await exec(migration); // idempotente
  await exec('grant all on all tables in schema public, auth to service_role; alter role service_role bypassrls');
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20270120100000'].sentinel)).rows[0].ok, true);

  const A = uuid(), B = uuid(), C = uuid(), uA1 = uuid(), uA2 = uuid(), uB = uuid(), uA3 = uuid();
  const ago = (d) => `now() - interval '${d} days'`, ahead = (d) => `now() + interval '${d} days'`;
  await q('insert into auth.users(id, last_sign_in_at, email) values ($1, now() - interval \'2 days\', \'duena@secreto.test\'), ($2, now() - interval \'45 days\', \'staff@secreto.test\'), ($3, now(), \'otra@secreto.test\'), ($4, null, null), ($5, null, null)', [uA1, uA2, uB, A, B]);
  await q('insert into auth.users(id) values ($1)', [C]);
  await q('insert into auth.users(id, last_sign_in_at) values ($1, now())', [uA3]); // desactivada, entró hoy: no cuenta
  await q('insert into public.camila_tenants(id, nombre) values ($1, \'Clínica A\'), ($2, \'Clínica B\'), ($3, \'Clínica C\')', [A, B, C]);
  await q("insert into public.camila_usuarios(id, tenant_id, rol, nombre, email) values ($1, $3, 'dueño', 'Dueña', 'd@x.test'), ($2, $3, 'staff', 'Staff', 's@x.test'), ($4, $5, 'dueño', 'Otro', 'o@x.test')", [uA1, uA2, A, uB, B]);
  await q("insert into public.camila_usuarios(id, tenant_id, rol, nombre, email, activo) values ($1, $2, 'staff', 'Baja', 'b@x.test', false)", [uA3, A]);
  const pat = async (tenant, n, created) => { for (let i = 0; i < n; i++) await exec(`insert into public.camila_pacientes(tenant_id, nombre, created_at) values ('${tenant}', 'Paciente Secreto ${i}', ${created})`); };
  await pat(A, 2, ago(5)); await pat(A, 1, ago(40)); await pat(B, 4, ago(1));
  const appt = (tenant, status, when) => exec(`insert into public.smyl_appointments(tenant_id, status, starts_at) values ('${tenant}', '${status}', ${when})`);
  for (const [s, w] of [['completed', ago(3)], ['completed', ago(10)], ['no_show', ago(4)], ['cancelled', ago(6)], ['confirmed', ago(1)], // periodo: scheduled = 4 (sin cancelada)
    ['completed', ago(31)], ['completed', ago(59)], ['cancelled', ago(40)], // periodo anterior: 2 programadas
    ['completed', ago(61)], // fuera de ambos
    ['confirmed', ahead(2)], ['confirmed', ahead(6)], ['cancelled', ahead(3)], ['confirmed', ahead(8)]]) await appt(A, s, w); // próximos 7 días: 2
  await appt(B, 'completed', ago(2)); await appt(B, 'confirmed', ahead(1));
  const enc = (tenant, status, closed) => exec(`insert into public.smyl_encounters(tenant_id, status, closed_at) values ('${tenant}', '${status}', ${closed})`);
  await enc(A, 'closed', ago(2)); await enc(A, 'closed', ago(20)); await enc(A, 'closed', ago(35)); await enc(A, 'open', 'null'); await enc(A, 'closed', ago(70)); await enc(B, 'closed', ago(1));
  await exec(`insert into public.smyl_ai_usage_log(tenant_id, estimated_cost_usd, created_at) values ('${A}', 0.25, ${ago(2)}), ('${A}', 0.5, ${ago(29)}), ('${A}', 9, ${ago(31)}), ('${B}', 7, ${ago(1)})`);
  await exec(`insert into public.smyl_cost_settings(id, fx_usd_mxn) values (true, 18.5)`);
  await exec(`insert into public.smyl_billing_subscriptions(tenant_id, environment, openpay_subscription_id, plan_key, periodo, status) values ('${A}', 'production', 'sub_a', 'profesional', 'mensual', 'active'), ('${A}', 'sandbox', 'sub_sb', 'premium', 'anual', 'active'), ('${B}', 'sandbox', 'sub_b', 'esencial', 'mensual', 'active')`);

  const act = async (id) => (await q('select public.smyl_platform_clinic_activity($1) as a', [id])).rows[0].a;
  const a = await act(A);
  assert.deepEqual(Object.keys(a).sort(), ['ai_cost_usd', 'appointments', 'billing', 'encounters_closed', 'fx_usd_mxn', 'patients_new', 'patients_total', 'period_days', 'prev_encounters_closed', 'since', 'team_active', 'team_total'].sort());
  assert.equal(a.period_days, 30);
  assert.ok(Math.abs(Date.now() - 30 * 86400000 - Date.parse(a.since)) < 120000, 'since = ahora - 30 días');
  assert.deepEqual(a.appointments, { scheduled: 4, completed: 2, no_show: 1, cancelled: 1, upcoming_7d: 2, prev_scheduled: 2 });
  assert.equal(a.encounters_closed, 2); assert.equal(a.prev_encounters_closed, 1);
  assert.equal(a.patients_total, 3); assert.equal(a.patients_new, 2);
  assert.equal(a.team_total, 2); assert.equal(a.team_active, 1);
  assert.equal(Number(a.ai_cost_usd), 0.75);
  assert.equal(Number(a.fx_usd_mxn), 18.5);
  assert.deepEqual(a.billing, { plan_key: 'profesional', periodo: 'mensual', status: 'active' }, 'solo producción');

  const b = await act(B);
  assert.deepEqual(b.appointments, { scheduled: 1, completed: 1, no_show: 0, cancelled: 0, upcoming_7d: 1, prev_scheduled: 0 });
  assert.equal(b.patients_total, 4); assert.equal(b.team_total, 1); assert.equal(b.team_active, 1);
  assert.equal(Number(b.ai_cost_usd), 7); assert.equal(b.billing, null, 'solo sandbox → null');

  const c = await act(C);
  assert.deepEqual(c.appointments, { scheduled: 0, completed: 0, no_show: 0, cancelled: 0, upcoming_7d: 0, prev_scheduled: 0 });
  assert.equal(c.patients_total, 0); assert.equal(c.team_total, 0); assert.equal(Number(c.ai_cost_usd), 0); assert.equal(c.billing, null);

  const texto = JSON.stringify(a);
  for (const secreto of ['Paciente Secreto', 'secreto.test', 'x.test', 'Dueña', 'Staff', 'Clínica', A, uA1]) assert.ok(!texto.includes(secreto), 'no devuelve ' + secreto);

  await exec('update public.smyl_cost_settings set fx_usd_mxn = null');
  assert.equal((await act(A)).fx_usd_mxn, null);

  await assert.rejects(() => act(uuid()), (e) => e.code === 'P0002');

  // Permisos: solo service_role.
  for (const role of ['anon', 'authenticated', 'public']) {
    const can = (await q(`select has_function_privilege('${role}', 'public.smyl_platform_clinic_activity(uuid)', 'execute') as ok`)).rows[0].ok;
    assert.equal(can, false, role + ' no puede ejecutarla');
  }
  assert.equal((await q(`select has_function_privilege('service_role', 'public.smyl_platform_clinic_activity(uuid)', 'execute') as ok`)).rows[0].ok, true);
  const def = (await q(`select prosecdef, provolatile, proconfig from pg_proc where proname = 'smyl_platform_clinic_activity'`)).rows[0];
  assert.equal(def.prosecdef, true); assert.equal(def.provolatile, 's');
  assert.ok(def.proconfig.some((x) => x.startsWith('search_path=')));
});
