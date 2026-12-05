// Consola de la plataforma, fase 1b (migración 20270108100000): titular, prospecto invitable y bitácora de acciones externas.
// PostgreSQL real en memoria. Datos inventados.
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
const migration = read('supabase/migrations/20270108100000_smyl_platform_external_actions.sql');
const prev = read('supabase/migrations/20270107100000_smyl_platform_account_admin.sql');

test('contrato de código: aditiva, sin datos clínicos, solo rol de servicio', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdelete\s+from\b|\btruncate\s+table\b|\bdrop\s+table\b|\bupdate\s+public\./i);
  assert.doesNotMatch(code, /create policy/i);
  assert.doesNotMatch(code, /grant [^;]* to [^;]*\b(anon|authenticated)\b/i);
  assert.doesNotMatch(code, /camila_pacientes|smyl_dental_records|\.config\b/);
  assert.equal((code.match(/security definer set search_path = pg_catalog, public/g) || []).length, 3);
  assert.match(migration.trim(), /^[\s\S]*\nbegin;[\s\S]*commit;$/);
});

test('PostgreSQL: titular, prospecto invitable y bitácora de acciones externas', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pglite).href);
  const db = new PGlite();
  t.after(() => db.close());
  const q = (s, a = []) => db.query(s, a), exec = (s) => db.exec(s);
  await exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await exec(`
    alter table auth.users add column if not exists last_sign_in_at timestamptz, add column if not exists email text;
    alter table camila_tenants add column if not exists plan text default 'profesional', add column if not exists email text, add column if not exists vence_en timestamptz, add column if not exists created_at timestamptz default now();
    alter table smyl_branches add column if not exists active boolean default true;
    alter table camila_tenants add column if not exists limite_diagnosticos integer default 40, add column if not exists diagnosticos_usados integer default 0, add column if not exists stripe_customer_id text, add column if not exists stripe_subscription_id text;
    create table public.smyl_ai_usage_log (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.camila_tenants(id) on delete cascade,
      feature text not null, outcome text not null, estimated_cost_usd numeric(10,5), created_at timestamptz not null default now());
    create table public.smyl_staff_invitations (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.camila_tenants(id) on delete cascade,
      email text not null, display_name text not null, member_kind text not null default 'staff', status text not null default 'pending',
      invited_at timestamptz not null default now(), expires_at timestamptz not null default now() + interval '7 days');
    create table public.smyl_storage_settings (tenant_id uuid primary key references public.camila_tenants(id) on delete cascade, limit_bytes bigint check (limit_bytes is null or limit_bytes > 0), updated_at timestamptz not null default now());
    create table public.smyl_fake_storage (tenant_id uuid, bytes bigint);
    create function public.smyl_storage_used_bytes(p_tenant uuid) returns bigint language sql stable as $$ select coalesce(sum(bytes), 0)::bigint from public.smyl_fake_storage where tenant_id = p_tenant $$;
  `);
  // Misma definición que 20261116140000.
  const storageSql = read('supabase/migrations/20261116140000_smyl_storage_metering.sql');
  const setLimit = /create or replace function public\.smyl_set_storage_limit[\s\S]*?grant execute on function public\.smyl_set_storage_limit\(uuid,bigint\) to service_role;/.exec(storageSql);
  assert.ok(setLimit, 'se encontró smyl_set_storage_limit real');
  await exec(setLimit[0]);
  await exec(read('supabase/migrations/20261026240000_smyl_security_tenant_quota_guard.sql'));
  await exec(read('supabase/migrations/20261123140000_smyl_openpay_billing.sql'));
  await exec(read('supabase/migrations/20261217110000_smyl_platform_console.sql'));
  await exec(read('supabase/migrations/20261228100000_smyl_tenant_internal_flag.sql'));
  await exec(prev);
  const before = (await q("select pg_get_constraintdef(oid) d from pg_constraint where conname='smyl_platform_audit_action_check'")).rows[0].d;
  assert.doesNotMatch(before, /lead_invite/);
  await exec(migration);
  await exec(migration); // idempotente
  await exec('grant all on all tables in schema public, auth to service_role; alter role service_role bypassrls');
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20270108100000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');
  assert.equal((await q(SENTINELAS['20270108100000'].sentinel.replace(/lead_invite/, 'no_existe'))).rows[0].ok, false, 'el centinela no es trivial');

  const A = uuid(), B = uuid(), C = uuid(), L1 = uuid(), L2 = uuid(), L3 = uuid(), L4 = uuid(), L5 = uuid();
  await q("insert into auth.users(id,email) values($1,'  Titular@Demo.example.test '),($2,'sin-correo@registro.invalid'),($3,null)", [A, B, C]);
  await q("insert into camila_tenants(id,nombre,email,plan,activo,is_internal) values($1,'Clínica Demo','demo@demo.example.test','profesional',true,false),($2,'Clínica Dos','dos@dos.example.test','esencial',false,true),($3,'Clínica Tres','',  'esencial',true,false)", [A, B, C]);
  await q(`insert into smyl_platform_leads(id,nombre,clinica,email,telefono,etapa,tenant_id) values
    ($1,'Dra. Ana','Sonrisas','  Ana@Sonrisas.example.test ','', 'demo', null),
    ($2,'Dr. Beto','Beto Dental','beto@x.example.test','','prueba', $6),
    ($3,'Dra. Carla','','carla@x.example.test','','descartado', null),
    ($4,'Dr. Dan','','dan@x.example.test','','convertido', null),
    ($5,'Dra. Eva','','','5512345678','nuevo', null)`, [L1, L2, L3, L4, L5, A]);
  // Identificadores independientes (antes se derivaba de L4 cambiando el último carácter y 1 de cada 16 veces coincidía).
  const LINV = uuid(), LREG = uuid();
  await q("insert into smyl_platform_leads(id,nombre,email,etapa) values($1,'Dr. Fer','fer@correo.invalid','nuevo')", [LINV]);
  // Correo que ya tiene usuario (p. ej. una invitación de personal sin aceptar): no se invita.
  await q("insert into smyl_platform_leads(id,nombre,email,etapa) values($1,'Dra. Gil','TITULAR@demo.example.test','nuevo')", [LREG]);

  const as = async (role) => { await exec('reset role'); await exec('set role ' + role); };
  const one = async (sql, args = []) => Object.values((await q(sql, args)).rows[0] ?? {})[0] ?? null;
  const bad = (p, code) => assert.rejects(p, { code });
  const FNS = [
    ['smyl_platform_clinic_owner(uuid)', `smyl_platform_clinic_owner('${A}')`],
    ['smyl_platform_lead_for_invite(uuid)', `smyl_platform_lead_for_invite('${L1}')`],
    ['smyl_platform_log_action(text,uuid,uuid,text,text,jsonb)', `smyl_platform_log_action('clinic_send_access','${A}',null,'motivo','x','{}'::jsonb)`],
  ];

  await t.test('anon y authenticated no ejecutan nada; service_role sí', async () => {
    for (const role of ['authenticated', 'anon']) { await as(role); for (const [, call] of FNS) await bad(q('select ' + call), '42501'); }
    await exec('reset role');
    for (const [sig] of FNS) for (const [role, want] of [['anon', false], ['authenticated', false], ['service_role', true]])
      assert.equal((await q(`select has_function_privilege('${role}','public.${sig}','execute') ok`)).rows[0].ok, want, `${sig} ${role}`);
    assert.equal(await one('select count(*)::int from smyl_platform_audit'), 0);
  });

  await t.test('el CHECK conserva las 9 acciones anteriores y suma las 4 nuevas', async () => {
    await exec('reset role');
    const def = (await q("select pg_get_constraintdef(oid) d from pg_constraint where conname='smyl_platform_audit_action_check'")).rows[0].d;
    for (const a of ['clinic_suspend', 'clinic_reactivate', 'lead_create', 'lead_update', 'clinic_mark_internal', 'clinic_unmark_internal', 'clinic_set_expiry', 'clinic_set_plan', 'clinic_set_storage_limit',
      'clinic_cancel_renewal', 'clinic_resume_renewal', 'clinic_send_access', 'lead_invite']) assert.ok(def.includes(`'${a}'`), a);
    await bad(q("insert into smyl_platform_audit(actor,action) values('x','otra_cosa')"), '23514');
  });

  await t.test('clinic_owner: correo del titular, estado, P0002 si no existe', async () => {
    await as('service_role');
    const o = await one('select smyl_platform_clinic_owner($1)', [A]);
    assert.deepEqual(o, { id: A, email: 'Titular@Demo.example.test', activo: true, internal: false });
    assert.deepEqual(await one('select smyl_platform_clinic_owner($1)', [B]), { id: B, email: 'sin-correo@registro.invalid', activo: false, internal: true });
    assert.equal((await one('select smyl_platform_clinic_owner($1)', [C])).email, null);
    await bad(q('select smyl_platform_clinic_owner($1)', [uuid()]), 'P0002');
    await bad(q('select smyl_platform_clinic_owner(null)'), 'P0002');
  });

  await t.test('lead_for_invite: devuelve datos o rechaza (P0002 / P0001)', async () => {
    await as('service_role');
    assert.deepEqual(await one('select smyl_platform_lead_for_invite($1)', [L1]), { email: 'ana@sonrisas.example.test', nombre: 'Dra. Ana', clinica: 'Sonrisas', etapa: 'demo', tenant_id: null });
    await bad(q('select smyl_platform_lead_for_invite($1)', [uuid()]), 'P0002');
    for (const id of [L2, L3, L4, L5, LINV]) await bad(q('select smyl_platform_lead_for_invite($1)', [id]), 'P0001');
    await bad(q('select smyl_platform_lead_for_invite($1)', [LREG]), '23505');
    assert.equal(await one('select count(*)::int from smyl_platform_audit'), 0, 'solo lee');
  });

  await t.test('log_action: solo las 4 acciones nuevas, valida y guarda', async () => {
    await as('service_role');
    const sql = 'select smyl_platform_log_action($1,$2,$3,$4,$5,$6::jsonb)';
    for (const a of ['clinic_suspend', 'clinic_reactivate', 'clinic_set_plan', 'clinic_set_expiry', 'lead_create', 'lead_update', 'clinic_mark_internal', 'inventada', '', null])
      await bad(q(sql, [a, A, null, 'motivo', 'x', '{}']), '22023');
    await bad(q(sql, ['clinic_send_access', A, null, 'ab', 'x', '{}']), '22023');
    await bad(q(sql, ['clinic_send_access', A, null, 'a'.repeat(501), 'x', '{}']), '22023');
    await bad(q(sql, ['clinic_send_access', A, null, 'motivo', '  ', '{}']), '22023');
    await bad(q(sql, ['clinic_send_access', A, null, 'motivo', 'a'.repeat(201), '{}']), '22023');
    await bad(q(sql, ['clinic_send_access', null, null, 'motivo', 'x', '{}']), '22023');
    await bad(q(sql, ['lead_invite', null, null, 'motivo', 'x', '{}']), '22023');
    assert.equal(await one('select count(*)::int from smyl_platform_audit'), 0, 'los rechazos no dejan bitácora');
    await q(sql, ['clinic_cancel_renewal', A, null, ' Pidió baja ', 'ricardo@lana', '{"cancel_at_period_end":true}']);
    await q(sql, ['clinic_resume_renewal', A, null, 'Se arrepintió', 'ricardo@lana', '{"cancel_at_period_end":false}']);
    await q(sql, ['clinic_send_access', A, null, 'No entra', 'ricardo@lana', '{"sent_to":"t***@d***.test"}']);
    await q(sql, ['lead_invite', uuid(), L1, 'Demo exitosa', 'ricardo@lana', '{"invited":true}']);
    const rows = (await q('select action, actor, motivo, tenant_id, lead_id, after from smyl_platform_audit order by id')).rows;
    assert.deepEqual(rows.map((r) => r.action), ['clinic_cancel_renewal', 'clinic_resume_renewal', 'clinic_send_access', 'lead_invite']);
    assert.deepEqual([rows[0].motivo, rows[0].actor, rows[0].tenant_id, rows[0].lead_id, rows[0].after], ['Pidió baja', 'ricardo@lana', A, null, { cancel_at_period_end: true }]);
    assert.equal(rows[3].lead_id, L1);
    assert.equal(JSON.stringify(rows).includes('titular@demo'), false, 'ningún correo completo');
    await exec('reset role');
    await bad(q('update smyl_platform_audit set motivo=$1', ['x']), '55000');
  });
});
