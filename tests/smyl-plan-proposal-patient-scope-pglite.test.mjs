// Alcance sobre el paciente al guardar plan y propuesta (migración 20270102100000).
// Carga TODAS las migraciones en PGlite (≈20 s): SMYL_PGLITE_DIR=/ruta/con/node_modules node --test tests/smyl-plan-proposal-patient-scope-pglite.test.mjs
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

const VERSION = '20270102100000';
const NEW = `supabase/migrations/${VERSION}_smyl_plan_proposal_patient_scope.sql`;
const PREV = 'supabase/migrations/20261231100000_smyl_plan_primary_teeth.sql';
const LINE = "    or not public.smyl_can_access_patient(p_tenant_id,p_patient_id,'clinical')\n";
const migrationFiles = () => readdirSync(new URL('supabase/migrations/', root)).filter((f) => /^\d{14}_/.test(f)).sort();

const block = (sql, name) => {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} está definida`);
  const end = sql.indexOf('end;$$;', start);
  assert.ok(end > start);
  return sql.slice(start, end + 'end;$$;'.length);
};

test('la migración solo agrega la comprobación de alcance a cada función', () => {
  const sql = read(NEW);
  for (const name of ['smyl_save_clinical_plan_v2', 'smyl_save_proposal_v2']) {
    // La definición de partida es la última anterior a esta migración.
    const definen = migrationFiles().filter((f) => f.slice(0, 14) < VERSION && read('supabase/migrations/' + f).includes(`create or replace function public.${name}(`));
    assert.equal('supabase/migrations/' + definen.at(-1), PREV, `${name}: la última definición previa es la fase 3b`);
    const anterior = block(read(PREV), name);
    const nuevo = block(sql, name);
    assert.equal(nuevo.split(LINE).length - 1, 1, `${name}: una sola línea de alcance`);
    assert.equal(nuevo.split(LINE).join(''), anterior, `${name}: sin esa línea queda idéntica a su última definición`);
    assert.match(nuevo, /\[5-8\]\[1-5\]/, `${name}: conserva piezas temporales`);
    assert.match(nuevo, /security definer set search_path='' as \$\$/);
  }
  assert.match(sql, /\nbegin;[\s\S]*commit;\s*$/);
  assert.match(sql, /revoke all on function public\.smyl_save_clinical_plan_v2\(uuid,uuid,integer,jsonb,boolean\) from public,anon;/);
  assert.match(sql, /grant execute on function public\.smyl_save_clinical_plan_v2\(uuid,uuid,integer,jsonb,boolean\) to authenticated;/);
  assert.match(sql, /revoke all on function public\.smyl_save_proposal_v2\(uuid,uuid,uuid,integer,integer,jsonb,boolean\) from public,anon;/);
  assert.match(sql, /grant execute on function public\.smyl_save_proposal_v2\(uuid,uuid,uuid,integer,integer,jsonb,boolean\) to authenticated;/);
  assert.deepEqual([...sql.matchAll(/create or replace function public\.(\w+)\(/g)].map((m) => m[1]), ['smyl_save_clinical_plan_v2', 'smyl_save_proposal_v2']);
  const sentinels = read('supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((sentinels.match(new RegExp(`'${VERSION}'`, 'g')) || []).length, 1);
  assert.match(sentinels, new RegExp(`'${VERSION}': \\{ sentinel: .*smyl_save_clinical_plan_v2.*smyl_save_proposal_v2.*smyl_can_access_patient`));
});

const U = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const ids = { uA: U(1), uB: U(2), doc1: U(11), doc2: U(12) };
const P = { p1: '10000000-0000-4000-8000-000000000001', p2: '10000000-0000-4000-8000-000000000002' };
const PID = (n) => `20000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const T = (id, teeth) => ({ id, name: 'Tratamiento ' + id, area: teeth.join(', '), notes: '', phase: 'treat', service_id: null, service_revision: null, service_snapshot: null, teeth, surfaces: [] });
const plan = (...treatments) => ({ schema: 2, reason: 'Motivo de prueba', background: '', assessment: 'Evaluación de prueba', treatments });
const quote = (items) => ({ schema: 2, title: 'Propuesta', introduction: '', terms: 'Condiciones', valid_until: '2099-01-01', items, photos: null });
const fromPlan = (id, tid, teeth) => ({ id, treatment_id: tid, service_id: null, service_revision: null, service_snapshot: null, teeth, surfaces: [], label: 'Resina', area: teeth.join(', '), quantity: 1, unit_cents: 50000, currency: 'MXN', phase: 'treat' });

test('PostgreSQL: plan y propuesta solo se guardan sobre pacientes dentro del alcance', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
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
create extension if not exists pgcrypto schema extensions;
create extension if not exists btree_gist schema extensions;
create table public.camila_casos(id uuid primary key default gen_random_uuid(), tenant_id text, user_id uuid, datos jsonb, created_at timestamptz default now());
do $$ begin create role authenticated nologin; create role anon nologin; create role service_role nologin; create role authenticator nologin; create role supabase_auth_admin nologin; end $$;
grant usage on schema public,auth,storage,extensions to authenticated,anon,service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;`);
  const first = ['camila_tenants.sql', 'camila_team.sql', 'camila_limits.sql', 'camila_prospecto.sql', 'camila_chat.sql', 'camila_tenant_provisioning.sql', 'stripe_billing.sql'];
  const previas = migrationFiles().filter((f) => f.slice(0, 14) < VERSION);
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
  // Precondiciones: el odontólogo tiene permiso de escribir plan y propuesta, y alcance clínico «propio».
  await as(ids.doc1);
  const pre = (await db.query(`select public.smyl_has_permission('${uA}','clinical.write') cw, public.smyl_has_permission('${uA}','proposal.write') pw, public.smyl_effective_scope('${uA}','clinical') scope,
    public.smyl_can_access_patient('${uA}','${P.p1}','clinical') own, public.smyl_can_access_patient('${uA}','${P.p2}','clinical') other`)).rows[0];
  assert.deepEqual(pre, { cw: true, pw: true, scope: 'own', own: true, other: false }, 'precondiciones del escenario');

  const savePlan = async (u, patient, rev, doc, review = false) => { await as(u); return (await db.query('select revision, status from public.smyl_save_clinical_plan_v2($1,$2,$3,$4::jsonb,$5)', [uA, patient, rev, JSON.stringify(doc), review])).rows[0]; };
  const saveProposal = async (u, id, patient, planRev, rev, doc) => { await as(u); return (await db.query('select revision, status from public.smyl_save_proposal_v2($1,$2,$3,$4,$5,$6::jsonb,false)', [id, uA, patient, planRev, rev, JSON.stringify(doc)])).rows[0]; };

  // Plan revisado de P2 (lo guarda el dueño) para tener base de propuesta.
  assert.equal((await savePlan(uA, P.p2, 0, plan(T('t1', ['55'])), true)).revision, 1);

  // ── Antes de la migración: el hueco existe (doc1 escribe sobre un paciente fuera de su alcance) ──
  const hueco = await savePlan(ids.doc1, P.p2, 1, plan(T('t1', ['55'])), true);
  assert.equal(hueco.revision, 2, 'antes: doc1 guardaba (y revisaba) el plan de un paciente ajeno');
  const huecoProp = await saveProposal(ids.doc1, PID(1), P.p2, 2, 0, quote([fromPlan('q1', 't1', ['55'])]));
  assert.equal(huecoProp.revision, 1, 'antes: doc1 guardaba la propuesta de un paciente ajeno');

  await db.exec('reset role');
  await db.exec(read(NEW));
  await db.exec(read(NEW)); // idempotente
  const src = (await adm("select proname, prosrc from pg_proc where proname in ('smyl_save_clinical_plan_v2','smyl_save_proposal_v2') order by 1")).rows;
  assert.equal(src.length, 2, 'una sola definición de cada función');
  for (const r of src) assert.match(r.prosrc, /smyl_can_access_patient\(p_tenant_id,p_patient_id,'clinical'\)/);

  // ── Después: fuera de alcance se rechaza con el mismo error y no deja rastro ──
  await assert.rejects(savePlan(ids.doc1, P.p2, 2, plan(T('t1', ['55']))), /Clinical access denied/);
  await assert.rejects(saveProposal(ids.doc1, PID(1), P.p2, 2, 1, quote([fromPlan('q1', 't1', ['55'])])), /Proposal access denied/);
  await assert.rejects(saveProposal(ids.doc1, PID(2), P.p2, 2, 0, quote([fromPlan('q1', 't1', ['55'])])), /Proposal access denied/, 'tampoco crea una nueva');
  assert.equal((await adm(`select revision from smyl_clinical_plans where patient_id='${P.p2}'`)).rows[0].revision, 2);
  assert.equal((await adm(`select count(*)::int n from smyl_proposals where id='${PID(2)}'`)).rows[0].n, 0);
  // Los envoltorios v3/v4 delegan en v2 y heredan la regla.
  await as(ids.doc1);
  await assert.rejects(db.query('select * from public.smyl_save_proposal_v3($1,$2,$3,$4,$5,$6::jsonb,false,null)', [PID(3), uA, P.p2, 2, 0, JSON.stringify(quote([fromPlan('q1', 't1', ['55'])]))]), /Proposal access denied/);

  // ── Dentro de alcance: su propio paciente sigue funcionando (plan y propuesta) ──
  assert.equal((await savePlan(ids.doc1, P.p1, 0, plan(T('t1', ['16', '55'])))).revision, 1);
  assert.equal((await savePlan(uA, P.p1, 1, plan(T('t1', ['16', '55'])), true)).revision, 2);
  assert.equal((await saveProposal(ids.doc1, PID(4), P.p1, 2, 0, quote([fromPlan('q1', 't1', ['16', '55'])]))).revision, 1);
  // doc2 sí puede con P2 (su paciente).
  assert.equal((await savePlan(ids.doc2, P.p2, 2, plan(T('t1', ['55'])))).revision, 3);
  // El dueño (toda la clínica) sigue pudiendo con todos.
  assert.equal((await savePlan(uA, P.p2, 3, plan(T('t1', ['55'])), true)).revision, 4);
  assert.equal((await saveProposal(uA, PID(5), P.p2, 4, 0, quote([fromPlan('q1', 't1', ['55'])]))).revision, 1);
  // Otra clínica sigue sin poder.
  await assert.rejects(savePlan(uB, P.p1, 2, plan(T('t1', ['16']))), /Clinical access denied/);
  // Las piezas temporales siguen aceptándose y las inválidas siguen rechazándose.
  await assert.rejects(savePlan(ids.doc1, P.p1, 2, plan(T('t1', ['56']))), /Invalid dental targets/);
});
