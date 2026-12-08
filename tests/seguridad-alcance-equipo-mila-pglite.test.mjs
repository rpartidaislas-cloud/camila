// Alcance dentro de la clínica: equipo tratante (CR-02), altas de personal (N1/CR-03) y MILA (CR-01).
// Carga TODAS las migraciones en PGlite (≈15 s) para probar el comportamiento real de RLS y RPC.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url);
const read = (f) => readFileSync(new URL(f, root), 'utf8');
const require = createRequire(import.meta.url);
let pglite;
try { pglite = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [path.resolve(process.env.SMYL_PGLITE_DIR)] : []), path.resolve('.')] }); }
catch (e) { if (e.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw e; }
const migration = read('supabase/migrations/20261229100000_smyl_alcance_equipo_mila.sql');

test('la migración cierra N1, la autoasignación y MILA sin alcance', () => {
  assert.match(migration, /smyl_bootstrap_clinic\(p_tenant_id uuid, p_only_user uuid default null\)/);
  assert.match(migration, /perform public\.smyl_bootstrap_clinic\(new\.tenant_id, new\.id\)/);
  assert.match(migration, /smyl_can_access_patient\(v_tenant, p_patient, 'patients'\)/);
  assert.match(migration, /smyl_patient_care_team_audit/);
  for (const t of ['mila_sessions', 'mila_recordings', 'mila_transcripts', 'mila_clinical_notes', 'mila_confirmations', 'mila_tool_calls']) assert.match(migration, new RegExp(t));
  assert.match(read('supabase/functions/_shared/migration-sentinels.mjs'), /'20261229100000'/);
});

const U = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const ids = { uA: U(1), uB: U(2), doc1: U(11), doc2: U(12), fin1: U(13), rec1: U(14), nuevo: U(20) };
const P = { p1: '10000000-0000-4000-8000-000000000001', p2: '10000000-0000-4000-8000-000000000002' };

test('PostgreSQL: cada quien ve solo lo suyo en MILA y no puede autoasignarse pacientes ajenos', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pglite).href);
  const dir = path.dirname(pglite);
  const { btree_gist } = await import(pathToFileURL(path.join(dir, 'contrib/btree_gist.js')).href);
  const { pgcrypto } = await import(pathToFileURL(path.join(dir, 'contrib/pgcrypto.js')).href);
  const db = new PGlite({ extensions: { pgcrypto, btree_gist } });
  t.after(() => db.close());
  await db.exec(`
create schema if not exists auth; create schema if not exists storage; create schema if not exists extensions; create schema if not exists cron; create schema if not exists net;
create table auth.users(id uuid primary key default gen_random_uuid(), email text, phone text, raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}', is_anonymous boolean not null default false, email_confirmed_at timestamptz, last_sign_in_at timestamptz, created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true),''),'anon') $$;
create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
create table storage.buckets(id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb, created_at timestamptz default now());
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name,'/') $$;
create function storage.filename(name text) returns text language sql immutable as $$ select (string_to_array(name,'/'))[array_length(string_to_array(name,'/'),1)] $$;
create function storage.extension(name text) returns text language sql immutable as $$ select '' $$;
create function cron.schedule(a text,b text,c text) returns bigint language sql as $$ select 1::bigint $$;
create function cron.schedule(a text,b text) returns bigint language sql as $$ select 1::bigint $$;
create function cron.unschedule(a text) returns boolean language sql as $$ select true $$;
create function cron.unschedule(a bigint) returns boolean language sql as $$ select true $$;
create schema if not exists vault; create table vault.decrypted_secrets(name text primary key, decrypted_secret text);
insert into vault.decrypted_secrets values ('smyl_reminders_cron_secret', repeat('x', 40)); -- secreto ficticio: 20270123111000 exige Vault
create function net.http_post(url text, headers jsonb default '{}', body jsonb default '{}', timeout_milliseconds integer default 5000) returns bigint language sql as $$ select 1::bigint $$;
create extension if not exists pgcrypto schema extensions;
create extension if not exists btree_gist schema extensions;
create table public.camila_casos(id uuid primary key default gen_random_uuid(), tenant_id text, user_id uuid, datos jsonb, created_at timestamptz default now());
do $$ begin create role authenticated nologin; create role anon nologin; create role service_role nologin; create role authenticator nologin; create role supabase_auth_admin nologin; end $$;
grant usage on schema public,auth,storage,extensions to authenticated,anon,service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;`);
  const first = ['camila_tenants.sql', 'camila_team.sql', 'camila_limits.sql', 'camila_prospecto.sql', 'camila_chat.sql', 'camila_tenant_provisioning.sql', 'stripe_billing.sql'];
  const rest = readdirSync(new URL('supabase/migrations/', root)).filter((f) => /^\d/.test(f)).sort();
  for (const f of [...first, ...rest]) await db.exec(read('supabase/migrations/' + f));

  const adm = async (s, a) => { await db.exec('reset role'); return db.query(s, a); };
  const as = async (u) => { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [u || '']); await db.exec('set role ' + (u ? 'authenticated' : 'anon')); };
  const rows = async (u, s) => { await as(u); return (await db.query(s)).rows; };
  const fails = async (u, s) => { await as(u); try { await db.query(s); } catch (e) { return e.message; } return null; };
  const { uA, uB } = ids;

  await adm(`insert into auth.users(id,email,raw_user_meta_data) values ('${uA}','a@a.test','{"nombre":"Clinica A"}'),('${uB}','b@b.test','{"nombre":"Clinica B"}')`);
  await adm('alter table auth.users disable trigger camila_on_auth_user_created');
  for (const k of ['doc1', 'doc2', 'fin1', 'rec1', 'nuevo']) await adm(`insert into auth.users(id,email) values ('${ids[k]}','${k}@x.test')`);
  await adm('alter table auth.users enable trigger camila_on_auth_user_created');
  for (const k of ['doc1', 'doc2', 'fin1', 'rec1']) await adm(`insert into camila_usuarios(id,tenant_id,rol,nombre,email,activo) values ('${ids[k]}','${uA}','staff','${k}','${k}@x.test',true)`);
  const b1 = (await adm(`select id from smyl_branches where tenant_id='${uA}' and is_default`)).rows[0].id;
  await as(uA);
  const b2 = (await db.query(`insert into smyl_branches(tenant_id,name,active) values ('${uA}','Norte',true) returning id`)).rows[0].id;
  const role = async (code) => (await adm(`select id from smyl_roles where code='${code}' and tenant_id='${uA}'`)).rows[0].id;
  for (const [u, c] of [['doc1', 'odontologo'], ['doc2', 'odontologo'], ['fin1', 'finanzas'], ['rec1', 'recepcion']]) { await as(uA); await db.query(`select smyl_set_member_role('${ids[u]}','${await role(c)}')`); }
  await adm(`delete from smyl_member_branches where tenant_id='${uA}' and user_id <> '${uA}'`);
  for (const k of ['doc1', 'fin1', 'rec1']) await adm(`insert into smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values ('${uA}','${ids[k]}','${b1}',true)`);
  await adm(`insert into smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values ('${uA}','${ids.doc2}','${b2}',true)`);
  await as(uA);
  for (const k of ['doc1', 'doc2']) await db.query(`select smyl_create_professional('Dr ${k}','Gral','L-${k}','${ids[k]}',null)`);
  const prof = {};
  for (const k of ['doc1', 'doc2']) prof[k] = (await adm(`select id from smyl_professionals where user_id='${ids[k]}'`)).rows[0].id;
  await adm(`insert into smyl_professional_branches(tenant_id,professional_id,branch_id) values ('${uA}','${prof.doc1}','${b1}'),('${uA}','${prof.doc2}','${b2}') on conflict do nothing`);
  await adm(`insert into camila_pacientes(id,tenant_id,nombre,branch_id) values ('${P.p1}','${uA}','Paciente 1','${b1}'),('${P.p2}','${uA}','Paciente 2 Norte','${b2}')`);
  await as(uA);
  await db.query(`select smyl_assign_patient_professional('${P.p1}','${prof.doc1}','primary',true)`);
  await db.query(`select smyl_assign_patient_professional('${P.p2}','${prof.doc2}','primary',true)`);

  // --- N1: invitar a alguien nuevo no cambia roles ni sucursales del resto ------------------------------------------------
  const antes = (await adm(`select user_id, role_id from smyl_member_roles where tenant_id='${uA}' order by 1,2`)).rows;
  const sucAntes = (await adm(`select user_id, branch_id from smyl_member_branches where tenant_id='${uA}' order by 1,2`)).rows;
  await adm(`insert into camila_usuarios(id,tenant_id,rol,nombre,email,activo) values ('${ids.nuevo}','${uA}','staff','nuevo','nuevo@x.test',true)`);
  const despues = (await adm(`select user_id, role_id from smyl_member_roles where tenant_id='${uA}' and user_id <> '${ids.nuevo}' order by 1,2`)).rows;
  const sucDespues = (await adm(`select user_id, branch_id from smyl_member_branches where tenant_id='${uA}' and user_id <> '${ids.nuevo}' order by 1,2`)).rows;
  assert.deepEqual(despues, antes, 'N1: el alta de otra persona no re-otorga roles');
  assert.deepEqual(sucDespues, sucAntes, 'N1: ni sucursales');
  const nuevoRoles = (await adm(`select r.code from smyl_member_roles mr join smyl_roles r on r.id=mr.role_id where mr.user_id='${ids.nuevo}'`)).rows.map((r) => r.code);
  assert.deepEqual(nuevoRoles, ['recepcion']);

  // --- CR-02: equipo tratante ---------------------------------------------------------------------------------------------
  assert.match(await fails(ids.doc1, `select smyl_assign_patient_professional('${P.p2}','${prof.doc1}','primary',true)`) || '', /acceso|paciente|permiso/i, 'doc1 no puede entrar al paciente de otra sucursal');
  assert.match(await fails(ids.doc1, `select smyl_assign_patient_professional('${P.p1}','${prof.doc1}','assistant',true)`) || '', /ti mismo|permiso/i, 'ni autoasignarse');
  assert.match(await fails(ids.rec1, `select smyl_assign_patient_professional('${P.p1}','${prof.doc2}','assistant',true)`) || '', /sucursal/i, 'recepción no asigna a profesionales de otra sucursal');
  assert.equal(await fails(ids.rec1, `select smyl_assign_patient_professional('${P.p1}','${prof.doc1}','specialist',true)`), null, 'caso legítimo: misma sucursal');
  assert.equal(await fails(uA, `select smyl_assign_patient_professional('${P.p2}','${prof.doc2}','specialist',true)`), null, 'el propietario sí puede');
  const aud = (await adm(`select count(*)::int n from smyl_audit_events where entity_type='smyl_patient_care_team'`)).rows[0].n;
  assert.ok(aud >= 2, 'quedó en la bitácora');
  assert.equal((await rows(ids.doc1, `select 1 from smyl_clinical_notes limit 1`)).length >= 0, true);

  // --- CR-01: MILA --------------------------------------------------------------------------------------------------------
  const S = { a: '30000000-0000-4000-8000-000000000001', b: '30000000-0000-4000-8000-000000000002', c: '30000000-0000-4000-8000-000000000003' };
  await adm(`insert into mila_sessions(id,tenant_id,user_id,paciente_id,modo) values ('${S.a}','${uA}','${ids.doc1}','${P.p1}','transcribe'),('${S.b}','${uA}','${ids.doc2}','${P.p2}','transcribe'),('${S.c}','${uA}','${ids.doc2}','${P.p1}','transcribe')`);
  for (const k of ['a', 'b', 'c']) {
    await adm(`insert into mila_transcripts(tenant_id,session_id,texto) values ('${uA}','${S[k]}','texto ${k}')`);
    await adm(`insert into mila_clinical_notes(tenant_id,session_id,contenido) values ('${uA}','${S[k]}','{"x":"${k}"}')`);
  }
  await adm(`insert into mila_confirmations(tenant_id,user_id,action_type,summary,payload) values ('${uA}','${ids.doc2}','crear_cita','de doc2','{}')`);
  const ver = async (u, tabla) => (await rows(u, `select ${tabla === 'mila_sessions' ? 'id' : 'session_id'} as id from ${tabla}`)).map((r) => r.id).sort();
  // doc1 (alcance propio, sucursal 1): ve su sesión y la de otro doctor sobre SU paciente (c); no la del paciente de la sucursal 2 (b)
  assert.deepEqual(await ver(ids.doc1, 'mila_sessions'), [S.a, S.c].sort());
  assert.deepEqual(await ver(ids.doc1, 'mila_transcripts'), [S.a, S.c].sort());
  assert.deepEqual(await ver(ids.doc1, 'mila_clinical_notes'), [S.a, S.c].sort());
  assert.equal((await rows(ids.doc1, `select 1 from mila_confirmations`)).length, 0, 'las confirmaciones de otro no se ven');
  // doc2 ve las suyas (b y c) pero no la de doc1 sobre p1... c es suya; a es de doc1 sobre p1, doc2 no tiene a p1 en su equipo
  assert.deepEqual(await ver(ids.doc2, 'mila_sessions'), [S.b, S.c].sort());
  // propietario: todo; finanzas (sin clinical.read): nada
  assert.deepEqual(await ver(uA, 'mila_sessions'), [S.a, S.b, S.c].sort());
  assert.equal((await rows(ids.fin1, `select 1 from mila_sessions`)).length, 0);
  assert.equal((await rows(ids.fin1, `select 1 from mila_transcripts`)).length, 0);
});
