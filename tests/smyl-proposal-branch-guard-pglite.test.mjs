// Una propuesta solo se asigna a una sucursal a la que pertenece quien la guarda (candado 20261214200000 sobre smyl_save_proposal_v3).
// Carga TODAS las migraciones en PGlite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test tests/smyl-proposal-branch-guard-pglite.test.mjs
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

const migrationFiles = () => readdirSync(new URL('supabase/migrations/', root)).filter((f) => /^\d{14}_/.test(f)).sort();

test('el candado de sucursal cubre smyl_proposals y smyl_save_proposal_v3 escribe branch_id con un update', () => {
  const locks = read('supabase/migrations/20261214200000_smyl_branch_locks.sql');
  assert.match(locks, /'smyl_proposals'/);
  assert.match(locks, /create trigger smyl_branch_guard before insert or update or delete/);
  assert.match(read('supabase/functions/_shared/migration-sentinels.mjs'), /'20261214200000'/);
  const v3 = read('supabase/migrations/20261116190000_smyl_proposal_branch.sql');
  assert.match(v3, /update public\.smyl_proposals set branch_id = p_branch_id/);
  // Ninguna migración posterior redefine smyl_save_proposal_v3 (si lo hace, revisar que siga escribiendo con update).
  for (const f of migrationFiles().filter((f) => f.slice(0, 14) > '20261116190000')) assert.doesNotMatch(read('supabase/migrations/' + f), /function public\.smyl_save_proposal_v3\(/, f);
});

const U = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const ids = { uA: U(1), uB: U(2), doc1: U(11), doc2: U(12) };
const P = { p1: '10000000-0000-4000-8000-000000000001', p2: '10000000-0000-4000-8000-000000000002' };
const PID = (n) => `20000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const T = (id, teeth) => ({ id, name: 'Tratamiento ' + id, area: teeth.join(', '), notes: '', phase: 'treat', service_id: null, service_revision: null, service_snapshot: null, teeth, surfaces: [] });
const plan = (...treatments) => ({ schema: 2, reason: 'Motivo de prueba', background: '', assessment: 'Evaluación de prueba', treatments });
const quote = (items) => ({ schema: 2, title: 'Propuesta', introduction: '', terms: 'Condiciones', valid_until: '2099-01-01', items, photos: null });
const fromPlan = (id, tid, teeth) => ({ id, treatment_id: tid, service_id: null, service_revision: null, service_snapshot: null, teeth, surfaces: [], label: 'Resina', area: teeth.join(', '), quantity: 1, unit_cents: 50000, currency: 'MXN', phase: 'treat' });

test('PostgreSQL: una propuesta solo se asigna a una sucursal de quien la guarda', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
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
  const previas = migrationFiles();
  for (const f of [...first, ...previas]) await db.exec(read('supabase/migrations/' + f));

  const adm = async (s, a) => { await db.exec('reset role'); return db.query(s, a); };
  const as = async (u) => { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [u || '']); await db.exec('set role ' + (u ? 'authenticated' : 'anon')); };
  const { uA, uB } = ids;
  await adm(`insert into auth.users(id,email,raw_user_meta_data) values ('${uA}','a@a.test','{"nombre":"Clinica A"}'),('${uB}','b@b.test','{"nombre":"Clinica B"}')`);
  await adm('alter table auth.users disable trigger camila_on_auth_user_created');
  for (const k of ['doc1', 'doc2']) await adm(`insert into auth.users(id,email) values ('${ids[k]}','${k}@x.test')`);
  await adm('alter table auth.users enable trigger camila_on_auth_user_created');
  for (const k of ['doc1', 'doc2']) await adm(`insert into camila_usuarios(id,tenant_id,rol,nombre,email,activo) values ('${ids[k]}','${uA}','staff','${k}','${k}@x.test',true)`);
  const b1 = (await adm(`select id from smyl_branches where tenant_id='${uA}' and is_default`)).rows[0].id;
  const role = async (code) => (await adm(`select id from smyl_roles where code='${code}' and tenant_id='${uA}'`)).rows[0].id;
  for (const k of ['doc1', 'doc2']) { await as(uA); await db.query(`select smyl_set_member_role('${ids[k]}','${await role('odontologo')}')`); }
  await adm(`delete from smyl_member_branches where tenant_id='${uA}' and user_id <> '${uA}'`);
  for (const k of ['doc1', 'doc2']) await adm(`insert into smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values ('${uA}','${ids[k]}','${b1}',true)`);
  await as(uA);
  for (const k of ['doc1', 'doc2']) await db.query(`select smyl_create_professional('Dr ${k}','Gral','L-${k}','${ids[k]}',null)`);
  const prof = {};
  for (const k of ['doc1', 'doc2']) prof[k] = (await adm(`select id from smyl_professionals where user_id='${ids[k]}'`)).rows[0].id;
  await adm(`insert into smyl_professional_branches(tenant_id,professional_id,branch_id) values ('${uA}','${prof.doc1}','${b1}'),('${uA}','${prof.doc2}','${b1}') on conflict do nothing`);
  await adm(`insert into camila_pacientes(id,tenant_id,nombre,apellido,branch_id) values ('${P.p1}','${uA}','Paciente','Uno','${b1}'),('${P.p2}','${uA}','Paciente','Dos','${b1}')`);
  await as(uA);
  await db.query(`select smyl_assign_patient_professional('${P.p1}','${prof.doc1}','primary',true)`);
  await db.query(`select smyl_assign_patient_professional('${P.p2}','${prof.doc2}','primary',true)`);

  // El rol odontólogo predeterminado no cotiza; se le concede proposal.write (como haría el dueño en Equipo) para probar el hueco.
  await adm(`insert into smyl_role_permissions(tenant_id,role_id,permission_key) values ('${uA}','${await role('odontologo')}','proposal.write') on conflict do nothing`);
  await adm(`insert into smyl_role_permissions(tenant_id,role_id,permission_key) values ('${uA}','${await role('odontologo')}','proposal.write') on conflict do nothing`);
  await as(uA);
  const b2 = (await db.query(`insert into smyl_branches(tenant_id,name,active) values ('${uA}','Norte',true) returning id`)).rows[0].id;
  await as(ids.doc1);
  const pre = (await db.query(`select public.smyl_actor_in_branch('${uA}','${b1}') mine, public.smyl_actor_in_branch('${uA}','${b2}') other`)).rows[0];
  assert.deepEqual(pre, { mine: true, other: false }, 'precondición: doc1 pertenece solo a la sucursal principal');

  const savePlan = async (u, patient, rev, doc, review = false) => { await as(u); return (await db.query('select revision from public.smyl_save_clinical_plan_v2($1,$2,$3,$4::jsonb,$5)', [uA, patient, rev, JSON.stringify(doc), review])).rows[0]; };
  const v3 = async (u, id, rev, branch) => { await as(u); return (await db.query('select revision, branch_id from public.smyl_save_proposal_v3($1,$2,$3,$4,$5,$6::jsonb,false,$7)', [id, uA, P.p1, 1, rev, JSON.stringify(quote([fromPlan('q1', 't1', ['16'])])), branch])).rows[0]; };
  assert.equal((await savePlan(uA, P.p1, 0, plan(T('t1', ['16'])), true)).revision, 1);

  // Otra sucursal: rechazada y sin rastro (ni la propuesta ni su versión).
  await assert.rejects(v3(ids.doc1, PID(1), 0, b2), /sucursal a la que no perteneces/);
  assert.equal((await adm(`select count(*)::int n from smyl_proposals where id='${PID(1)}'`)).rows[0].n, 0);
  assert.equal((await adm(`select count(*)::int n from smyl_proposal_versions where proposal_id='${PID(1)}'`)).rows[0].n, 0);
  // Su sucursal: funciona.
  const ok = await v3(ids.doc1, PID(1), 0, b1);
  assert.equal(ok.revision, 1); assert.equal(ok.branch_id, b1);
  // Tampoco puede mover una propuesta existente a otra sucursal.
  await assert.rejects(v3(ids.doc1, PID(1), 1, b2), /sucursal a la que no perteneces/);
  assert.equal((await adm(`select branch_id from smyl_proposals where id='${PID(1)}'`)).rows[0].branch_id, b1);
  // El dueño (todas las sucursales) sí puede cotizar para cualquier sede.
  assert.equal((await v3(uA, PID(2), 0, b2)).branch_id, b2);
  // Y doc1 no puede editar la propuesta que quedó en la otra sucursal.
  await assert.rejects(v3(ids.doc1, PID(2), 1, b1), /otra sucursal a la que no perteneces/);
});
