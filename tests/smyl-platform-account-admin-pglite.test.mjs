// Consola de la plataforma, fase 1a (migración 20270107100000): vencimiento, plan, límite de almacenamiento, notas y detalle.
// PostgreSQL real en memoria. Datos inventados. Las tablas de IA, invitaciones y almacenamiento se crean mínimas (solo las columnas que se leen).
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
const migration = read('supabase/migrations/20270107100000_smyl_platform_account_admin.sql');

test('contrato de código: aditiva, sin tocar datos clínicos ni devolver config', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdelete\s+from\b|\btruncate\s+table\b|\bdrop\s+table\b/i);
  assert.doesNotMatch(code, /create policy/i);
  assert.doesNotMatch(code, /grant [^;]* to [^;]*\b(anon|authenticated)\b/i);
  assert.doesNotMatch(code, /\.config\b|'config'/, 'config no se lee ni se devuelve');
  assert.doesNotMatch(code, /camila_pacientes|smyl_dental_records/, 'nada clínico');
  assert.equal((code.match(/security definer set search_path = pg_catalog, public/g) || []).length, 5);
  assert.match(migration.trim(), /^[\s\S]*\nbegin;[\s\S]*commit;$/);
});

test('PostgreSQL: cuenta de la clínica (vencimiento, plan, almacenamiento, notas, detalle)', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pglite).href);
  const db = new PGlite();
  t.after(() => db.close());
  const q = (s, a = []) => db.query(s, a), exec = (s) => db.exec(s);
  await exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await exec(`
    alter table auth.users add column if not exists last_sign_in_at timestamptz;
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
  await exec(migration);
  await exec(migration); // idempotente
  await exec('grant all on all tables in schema public, auth to service_role; alter role service_role bypassrls');
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20270107100000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');

  const A = uuid(), B = uuid(), staff = uuid(), staff2 = uuid(), ghost = uuid();
  const SECRET_CFG = 'CONFIG-SECRETO-XYZ';
  await q("insert into auth.users(id,last_sign_in_at) values($1,'2026-12-01T10:00:00Z'),($2,null),($3,'2026-12-03T08:00:00Z'),($4,null)", [A, staff, staff2, B]);
  await q(`insert into camila_tenants(id,nombre,email,plan,vence_en,created_at,limite_diagnosticos,diagnosticos_usados,config) values
    ($1,'Clínica Demo','demo@demo.mx','profesional','2027-01-15T00:00:00Z','2026-10-01T00:00:00Z',40,12,$3::jsonb),
    ($2,'Clínica Dos','dos@dos.mx','esencial',null,'2026-11-01T00:00:00Z',15,0,'{}'::jsonb)`, [A, B, JSON.stringify({ rfc: SECRET_CFG })]);
  await q("insert into camila_usuarios(id,tenant_id,rol,nombre,email,activo) values($1,$1,'dueño','Zoe Dueña','zoe@demo.mx',true),($2,$1,'staff','Ana Staff','ana@demo.mx',true),($3,$1,'staff','Beto Staff','beto@demo.mx',false)", [A, staff, staff2]);
  await q(`insert into smyl_staff_invitations(tenant_id,email,display_name,member_kind,status,invited_at,expires_at) values
    ($1,'nuevo@demo.mx','Nuevo Pro','professional','pending',now() - interval '1 day',now() + interval '6 days'),
    ($1,'vencida@demo.mx','Vencida','staff','pending',now() - interval '10 days',now() - interval '3 days'),
    ($1,'aceptada@demo.mx','Aceptada','staff','accepted',now() - interval '10 days',now() + interval '1 day')`, [A]);
  await q(`insert into smyl_billing_subscriptions(tenant_id,environment,openpay_subscription_id,plan_key,periodo,status,cancel_at_period_end,next_charge_date,period_end_date) values
    ($1,'sandbox','sub_sbx_1','esencial','mensual','active',false,'2026-12-20','2027-01-20'),
    ($1,'production','sub_prod_1','profesional','mensual','active',false,'2026-12-15','2027-01-15')`, [A]);
  // IA: este mes (2 funciones), mes anterior, y de otra clínica.
  await q(`insert into smyl_ai_usage_log(tenant_id,feature,outcome,estimated_cost_usd,created_at) values
    ($1,'radiograph_analysis','ok',0.10000,now()),($1,'radiograph_analysis','error',0.02000,now()),($1,'mila_tts','ok',0.30000,now()),
    ($1,'radiograph_analysis','ok',5.00000,date_trunc('month', now() at time zone 'utc') at time zone 'utc' - interval '2 days'),
    ($1,'radiograph_analysis','ok',9.00000,date_trunc('month', now() at time zone 'utc') at time zone 'utc' - interval '70 days'),
    ($2,'radiograph_analysis','ok',7.00000,now())`, [A, B]);
  await q("insert into smyl_fake_storage values($1,1000),($1,2345),($2,99)", [A, B]);
  await q('insert into smyl_storage_settings(tenant_id,limit_bytes) values($1,5368709120)', [A]);

  const as = async (role) => { await exec('reset role'); await exec('set role ' + role); };
  const one = async (sql, args = []) => Object.values((await q(sql, args)).rows[0] ?? {})[0] ?? null;
  const auditRows = async (tenant) => (await q('select action, actor, motivo, before, after from smyl_platform_audit where tenant_id=$1 order by id', [tenant])).rows;
  const bad = (p, code) => assert.rejects(p, { code });
  const FNS = [
    ['smyl_platform_set_tenant_expiry(uuid,timestamptz,text,text)', `smyl_platform_set_tenant_expiry('${A}', now() + interval '10 days','motivo','x')`],
    ['smyl_platform_set_tenant_plan(uuid,text,text,text)', `smyl_platform_set_tenant_plan('${A}','premium','motivo','x')`],
    ['smyl_platform_set_storage_limit(uuid,bigint,text,text)', `smyl_platform_set_storage_limit('${A}',1000,'motivo','x')`],
    ['smyl_platform_note_add(uuid,text,text)', `smyl_platform_note_add('${A}','hola','x')`],
    ['smyl_platform_clinic_detail(uuid)', `smyl_platform_clinic_detail('${A}')`],
  ];

  await t.test('anon y authenticated: ni funciones ni la tabla de notas; service_role sí', async () => {
    for (const role of ['authenticated', 'anon']) {
      await as(role);
      for (const [, call] of FNS) await bad(q('select ' + call), '42501');
      await bad(q('select * from smyl_platform_notes'), '42501');
      await bad(q("insert into smyl_platform_notes(tenant_id,actor,nota) values($1,'x','x')", [A]), '42501');
    }
    await exec('reset role');
    for (const [sig] of FNS) for (const [role, want] of [['anon', false], ['authenticated', false], ['service_role', true]])
      assert.equal((await q(`select has_function_privilege('${role}','public.${sig}','execute') ok`)).rows[0].ok, want, `${sig} ${role}`);
    assert.equal((await q("select relrowsecurity r from pg_class where oid = 'public.smyl_platform_notes'::regclass")).rows[0].r, true);
    assert.equal((await q("select count(*)::int n from pg_policies where tablename = 'smyl_platform_notes'")).rows[0].n, 0, 'sin políticas');
    assert.equal(await one("select count(*)::int from smyl_platform_audit"), 0, 'los rechazos no dejan bitácora');
  });

  await t.test('set_tenant_expiry: cambia, audita, mismo valor no audita, valida rango y existencia', async () => {
    await as('service_role');
    const target = '2027-03-01T12:00:00Z';
    const r = await one("select smyl_platform_set_tenant_expiry($1,$2::timestamptz,'  Cortesía ','ricardo@lana')", [A, target]);
    assert.equal(r.changed, true);
    assert.equal(new Date(r.vence_en).toISOString(), new Date(target).toISOString());
    assert.equal(new Date(await one('select vence_en from camila_tenants where id=$1', [A])).toISOString(), new Date(target).toISOString());
    const same = await one("select smyl_platform_set_tenant_expiry($1,$2::timestamptz,'otra vez','ricardo@lana')", [A, target]);
    assert.equal(same.changed, false);
    const rows = await auditRows(A);
    assert.equal(rows.length, 1, 'el mismo valor no audita');
    assert.deepEqual({ action: rows[0].action, actor: rows[0].actor, motivo: rows[0].motivo }, { action: 'clinic_set_expiry', actor: 'ricardo@lana', motivo: 'Cortesía' });
    assert.equal(new Date(rows[0].before.vence_en).toISOString(), '2027-01-15T00:00:00.000Z');
    assert.equal(new Date(rows[0].after.vence_en).toISOString(), new Date(target).toISOString());
    const sql = "select smyl_platform_set_tenant_expiry($1,$2::timestamptz,$3,$4)";
    const future = '2027-01-01T00:00:00Z';
    await bad(q(sql, [A, future, 'ab', 'x']), '22023');
    await bad(q(sql, [A, future, 'a'.repeat(501), 'x']), '22023');
    await bad(q(sql, [A, future, 'motivo', '  ']), '22023');
    await bad(q(sql, [A, null, 'motivo', 'x']), '22023');
    await bad(q(sql, [A, '2020-01-01T00:00:00Z', 'motivo', 'x']), '22023');
    await bad(q("select smyl_platform_set_tenant_expiry($1, now() - interval '1 second','motivo','x')", [A]), '22023');
    await bad(q("select smyl_platform_set_tenant_expiry($1, now() + interval '401 days','motivo','x')", [A]), '22023');
    await bad(q("select smyl_platform_set_tenant_expiry($1, now() + interval '399 days','motivo','x')", [uuid()]), 'P0002');
    assert.equal((await q("select smyl_platform_set_tenant_expiry($1, now() + interval '399 days','motivo','x')", [B])).rows.length, 1, '399 días es válido (B sin vencimiento previo)');
    const rowsB = await auditRows(B);
    assert.equal(rowsB.length, 1);
    assert.equal(rowsB[0].before.vence_en, null);
    assert.equal(await one('select count(*)::int from smyl_platform_audit where tenant_id=$1', [A]), 1, 'los rechazos no dejan bitácora');
  });

  await t.test('set_tenant_plan: plan y límite según el mapa; no toca usados ni suscripción; avisa desajuste de cobro', async () => {
    await as('service_role');
    const r = await one("select smyl_platform_set_tenant_plan($1,'premium','Mejora','ricardo@lana')", [A]);
    assert.deepEqual(r, { changed: true, plan: 'premium', limite_diagnosticos: 100, billing_plan_key: 'profesional', billing_mismatch: true });
    const row = (await q('select plan, limite_diagnosticos, diagnosticos_usados from camila_tenants where id=$1', [A])).rows[0];
    assert.deepEqual(row, { plan: 'premium', limite_diagnosticos: 100, diagnosticos_usados: 12 });
    assert.equal(await one("select plan_key from smyl_billing_subscriptions where environment='production' and tenant_id=$1", [A]), 'profesional', 'no toca la suscripción');
    const rows = (await auditRows(A)).filter((x) => x.action === 'clinic_set_plan');
    assert.deepEqual(rows.map((x) => [x.before, x.after]), [[{ plan: 'profesional', limite_diagnosticos: 40 }, { plan: 'premium', limite_diagnosticos: 100 }]]);
    const same = await one("select smyl_platform_set_tenant_plan($1,'premium','otra','ricardo@lana')", [A]);
    assert.equal(same.changed, false);
    assert.equal((await auditRows(A)).filter((x) => x.action === 'clinic_set_plan').length, 1, 'mismo plan no audita');
    const back = await one("select smyl_platform_set_tenant_plan($1,'profesional','Coincide con el cobro','ricardo@lana')", [A]);
    assert.deepEqual({ plan: back.plan, lim: back.limite_diagnosticos, mm: back.billing_mismatch }, { plan: 'profesional', lim: 40, mm: false });
    const noBilling = await one("select smyl_platform_set_tenant_plan($1,'esencial','Sin cobro','ricardo@lana')", [B]);
    assert.deepEqual({ k: noBilling.billing_plan_key, mm: noBilling.billing_mismatch, ch: noBilling.changed }, { k: null, mm: false, ch: false }, 'B ya era esencial/15');
    // límite desalineado con el plan: se corrige y se audita
    await exec('reset role');
    await q('update camila_tenants set limite_diagnosticos = 99 where id=$1', [B]);
    await as('service_role');
    assert.equal((await one("select smyl_platform_set_tenant_plan($1,'esencial','Realinear','ricardo@lana')", [B])).changed, true);
    assert.equal(await one('select limite_diagnosticos from camila_tenants where id=$1', [B]), 15);
    const sql = 'select smyl_platform_set_tenant_plan($1,$2,$3,$4)';
    for (const plan of ['gratis', 'Premium', '', null]) await bad(q(sql, [A, plan, 'motivo', 'x']), '22023');
    await bad(q(sql, [A, 'premium', 'ab', 'x']), '22023');
    await bad(q(sql, [A, 'premium', 'motivo', ' ']), '22023');
    await bad(q(sql, [uuid(), 'premium', 'motivo', 'x']), 'P0002');
    assert.equal(await one('select plan from camila_tenants where id=$1', [A]), 'profesional', 'los rechazos no cambian nada');
  });

  await t.test('set_storage_limit: null = sin límite, 22023 fuera de rango, P0002, mismo valor sin bitácora', async () => {
    await as('service_role');
    const sql = 'select smyl_platform_set_storage_limit($1,$2,$3,$4)';
    assert.deepEqual(await one(sql, [A, 5368709120, 'igual', 'x']), { changed: false, limit_bytes: 5368709120 });
    assert.equal((await auditRows(A)).filter((x) => x.action === 'clinic_set_storage_limit').length, 0);
    assert.deepEqual(await one(sql, [A, 10737418240, '  Plan ampliado ', 'ricardo@lana']), { changed: true, limit_bytes: 10737418240 });
    assert.equal(Number(await one('select limit_bytes from smyl_storage_settings where tenant_id=$1', [A])), 10737418240);
    assert.deepEqual(await one(sql, [A, null, 'Sin límite', 'ricardo@lana']), { changed: true, limit_bytes: null });
    assert.equal(await one('select limit_bytes from smyl_storage_settings where tenant_id=$1', [A]), null);
    assert.deepEqual(await one(sql, [A, null, 'Otra vez', 'ricardo@lana']), { changed: false, limit_bytes: null });
    const rows = (await auditRows(A)).filter((x) => x.action === 'clinic_set_storage_limit');
    assert.deepEqual(rows.map((x) => [x.before, x.after, x.motivo]), [
      [{ limit_bytes: 5368709120 }, { limit_bytes: 10737418240 }, 'Plan ampliado'],
      [{ limit_bytes: 10737418240 }, { limit_bytes: null }, 'Sin límite'],
    ]);
    // clínica sin fila previa: null → null no cambia y no crea fila; un valor sí la crea
    assert.deepEqual(await one(sql, [B, null, 'sin fila', 'x']), { changed: false, limit_bytes: null });
    assert.equal(await one('select count(*)::int from smyl_storage_settings where tenant_id=$1', [B]), 0);
    assert.equal((await one(sql, [B, 10995116277760, 'Tope exacto', 'x'])).changed, true, '10 TiB exacto es válido');
    assert.deepEqual((await auditRows(B)).filter((x) => x.action === 'clinic_set_storage_limit')[0].before, { limit_bytes: null });
    for (const v of [0, -5, 10995116277761]) await bad(q(sql, [A, v, 'motivo', 'x']), '22023');
    await bad(q(sql, [A, 1024, 'ab', 'x']), '22023');
    await bad(q(sql, [A, 1024, 'motivo', ' ']), '22023');
    await bad(q(sql, [uuid(), 1024, 'motivo', 'x']), 'P0002');
    await bad(q(sql, [uuid(), null, 'motivo', 'x']), 'P0002');
  });

  await t.test('notas: alta válida, rechazos, inmutables (UPDATE, DELETE y TRUNCATE fallan)', async () => {
    await as('service_role');
    const n = await one("select smyl_platform_note_add($1,'  Pidió factura  ','ricardo@lana')", [A]);
    assert.deepEqual(Object.keys(n).sort(), ['actor', 'created_at', 'id', 'nota']);
    assert.deepEqual({ nota: n.nota, actor: n.actor }, { nota: 'Pidió factura', actor: 'ricardo@lana' });
    const sql = 'select smyl_platform_note_add($1,$2,$3)';
    await bad(q(sql, [A, '   ', 'x']), '22023');
    await bad(q(sql, [A, 'a'.repeat(2001), 'x']), '22023');
    await bad(q(sql, [A, null, 'x']), '22023');
    await bad(q(sql, [A, 'hola', ' ']), '22023');
    await bad(q(sql, [A, 'hola', 'a'.repeat(201)]), '22023');
    await bad(q(sql, [uuid(), 'hola', 'x']), 'P0002');
    assert.equal((await one(sql, [A, 'a'.repeat(2000), 'x'])).nota.length, 2000);
    assert.equal(await one('select count(*)::int from smyl_platform_notes'), 2);
    for (const role of ['service_role', 'postgres']) {
      await exec('reset role'); if (role !== 'postgres') await exec('set role ' + role);
      await bad(q("update smyl_platform_notes set nota='x'"), '55000');
      await bad(q('delete from smyl_platform_notes'), '55000');
      await bad(q('truncate smyl_platform_notes'), '55000');
    }
    await exec('reset role');
    await bad(q("insert into smyl_platform_notes(tenant_id,actor,nota) values($1,'x','   ')", [A]), '23514');
    await bad(q("insert into smyl_platform_notes(tenant_id,actor,nota) values($1,'','x')", [A]), '23514');
  });

  await t.test('clinic_detail: equipo, invitaciones, IA del mes, almacenamiento, cobro, bitácora y notas; sin config', async () => {
    await as('service_role');
    const d = await one('select smyl_platform_clinic_detail($1)', [A]);
    assert.deepEqual(Object.keys(d).sort(), ['activo', 'ai_usage', 'audit', 'billing', 'created_at', 'diagnosticos', 'email', 'id', 'internal', 'invitations', 'nombre', 'notes', 'plan', 'storage', 'team', 'vence_en']);
    assert.deepEqual({ id: d.id, nombre: d.nombre, email: d.email, plan: d.plan, activo: d.activo, internal: d.internal, diag: d.diagnosticos }, { id: A, nombre: 'Clínica Demo', email: 'demo@demo.mx', plan: 'profesional', activo: true, internal: false, diag: { usados: 12, limite: 40 } });
    assert.equal(new Date(d.vence_en).toISOString(), '2027-03-01T12:00:00.000Z');
    assert.deepEqual(d.team.map((m) => [m.nombre, m.rol, m.activo]), [['Zoe Dueña', 'dueño', true], ['Ana Staff', 'staff', true], ['Beto Staff', 'staff', false]], 'dueño primero y luego por nombre');
    assert.deepEqual(Object.keys(d.team[0]).sort(), ['activo', 'email', 'last_sign_in_at', 'nombre', 'rol'], 'sin ids');
    assert.equal(new Date(d.team[0].last_sign_in_at).toISOString(), '2026-12-01T10:00:00.000Z');
    assert.equal(d.team[1].last_sign_in_at, null);
    assert.deepEqual(d.invitations.map((i) => i.email), ['nuevo@demo.mx'], 'solo pendientes vigentes');
    assert.deepEqual(Object.keys(d.invitations[0]).sort(), ['display_name', 'email', 'expires_at', 'invited_at', 'member_kind']);
    const ai = d.ai_usage;
    const monthStart = (await q("select (date_trunc('month', now() at time zone 'utc') at time zone 'utc') m")).rows[0].m;
    assert.equal(new Date(ai.month_start).toISOString(), monthStart.toISOString());
    assert.deepEqual(ai.by_feature.map((f) => [f.feature, f.requests, f.errors, Number(f.cost_usd)]), [['mila_tts', 1, 0, 0.3], ['radiograph_analysis', 2, 1, 0.12]], 'por costo descendente, solo este mes');
    assert.deepEqual({ r: ai.total_requests, c: Number(ai.total_cost_usd), p: Number(ai.previous_month_cost_usd) }, { r: 3, c: 0.42, p: 5 }, 'mes anterior = solo el mes calendario previo; no mezcla otra clínica');
    assert.deepEqual(d.storage, { used_bytes: 3345, limit_bytes: null });
    assert.equal(d.billing.length, 2);
    assert.deepEqual(Object.keys(d.billing[0]).sort(), ['cancel_at_period_end', 'environment', 'next_charge_date', 'period_end_date', 'periodo', 'plan_key', 'status']);
    assert.equal(d.billing[0].environment, 'production');
    assert.deepEqual(d.audit.map((a) => a.action), ['clinic_set_storage_limit', 'clinic_set_storage_limit', 'clinic_set_plan', 'clinic_set_plan', 'clinic_set_expiry'], 'más reciente primero');
    assert.deepEqual(Object.keys(d.audit[0]).sort(), ['action', 'actor', 'after', 'before', 'created_at', 'motivo']);
    assert.deepEqual(d.notes.map((x) => x.nota.length), [2000, 13], 'más reciente primero');
    assert.deepEqual(Object.keys(d.notes[0]).sort(), ['actor', 'created_at', 'id', 'nota']);
    const text = JSON.stringify(d);
    for (const leak of [SECRET_CFG, 'config', 'rfc', 'stripe']) assert.equal(text.includes(leak), false, 'no filtra ' + leak);
    for (const m of d.team) for (const id of [A, staff, staff2]) assert.equal(JSON.stringify(m).includes(id), false);
    await bad(q('select smyl_platform_clinic_detail($1)', [uuid()]), 'P0002');

    // clínica casi vacía: listas vacías y totales en cero, no null
    const e = await one('select smyl_platform_clinic_detail($1)', [B]);
    assert.deepEqual({ inv: e.invitations, bill: e.billing, notes: e.notes, feat: e.ai_usage.by_feature.length, tr: e.ai_usage.total_requests, prev: Number(e.ai_usage.previous_month_cost_usd) }, { inv: [], bill: [], notes: [], feat: 1, tr: 1, prev: 0 });
    assert.deepEqual(e.storage, { used_bytes: 99, limit_bytes: 10995116277760 });
    // tope de 30 en bitácora y de 50 en notas
    await exec('reset role');
    await q("insert into smyl_platform_audit(actor,action,tenant_id,motivo) select 'x','clinic_suspend',$1,'relleno' from generate_series(1,40)", [B]);
    await q("insert into smyl_platform_notes(tenant_id,actor,nota) select $1,'x','n'||g from generate_series(1,60) g", [B]);
    await as('service_role');
    const f = await one('select smyl_platform_clinic_detail($1)', [B]);
    assert.deepEqual({ a: f.audit.length, n: f.notes.length }, { a: 30, n: 50 });
  });
});
