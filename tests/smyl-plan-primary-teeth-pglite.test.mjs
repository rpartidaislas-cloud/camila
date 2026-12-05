// Plan de tratamiento y propuesta con piezas temporales (migración 20261231100000, Fase 3b).
// Carga TODAS las migraciones en PGlite (≈15 s): SMYL_PGLITE_DIR=/ruta/con/node_modules node --test tests/smyl-plan-primary-teeth-pglite.test.mjs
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

const VERSION = '20261231100000';
const NEW = `supabase/migrations/${VERSION}_smyl_plan_primary_teeth.sql`;
const OLD_PLAN = 'supabase/migrations/20261014181000_smyl_security_lint_cleanup.sql';
const OLD_PROPOSAL = 'supabase/migrations/20261209100000_smyl_proposal_list_price.sql';
const OLD = '^[1-4][1-8]$', NEWRE = '^([1-4][1-8]|[5-8][1-5])$';

// Bloque de una función: desde su `create or replace function public.<nombre>(` hasta el primer `end;$$;`.
const block = (sql, name) => {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} está definida`);
  const end = sql.indexOf('end;$$;', start);
  assert.ok(end > start);
  return sql.slice(start, end + 'end;$$;'.length);
};

test('la migración solo cambia el patrón de pieza: mismo cuerpo, firma, permisos y límites', () => {
  const sql = read(NEW);
  for (const [name, file] of [['smyl_save_clinical_plan_v2', OLD_PLAN], ['smyl_save_proposal_v2', OLD_PROPOSAL]]) {
    const anterior = block(read(file), name);
    const nuevo = block(sql, name);
    assert.notEqual(nuevo, anterior);
    assert.equal(nuevo.split(NEWRE).length - 1, 1, `${name}: un solo patrón nuevo`);
    assert.equal(nuevo.split(NEWRE).join(OLD), anterior, `${name}: al revertir el patrón queda idéntica a su última definición`);
    assert.match(nuevo, /security definer set search_path='' as \$\$/);
  }
  assert.match(sql, /\nbegin;[\s\S]*commit;\s*$/);
  assert.match(sql, /revoke all on function public\.smyl_save_clinical_plan_v2\(uuid,uuid,integer,jsonb,boolean\) from public,anon;/);
  assert.match(sql, /grant execute on function public\.smyl_save_clinical_plan_v2\(uuid,uuid,integer,jsonb,boolean\) to authenticated;/);
  assert.match(sql, /revoke all on function public\.smyl_save_proposal_v2\(uuid,uuid,uuid,integer,integer,jsonb,boolean\) from public,anon;/);
  assert.match(sql, /grant execute on function public\.smyl_save_proposal_v2\(uuid,uuid,uuid,integer,integer,jsonb,boolean\) to authenticated;/);
  // Solo estas dos funciones se redefinen (v3/v4 delegan; el periodontograma y las marcas de radiografía no cambian).
  assert.deepEqual([...sql.matchAll(/create or replace function public\.(\w+)\(/g)].map((m) => m[1]), ['smyl_save_clinical_plan_v2', 'smyl_save_proposal_v2']);
  const sentinels = read('supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((sentinels.match(new RegExp(`'${VERSION}'`, 'g')) || []).length, 1);
  assert.match(sentinels, new RegExp(`'${VERSION}': \\{ sentinel: .*smyl_save_clinical_plan_v2.*smyl_save_proposal_v2.*\\[5-8\\]\\[1-5\\]`));
  // Una migración posterior que redefina estas funciones debe conservar el patrón con temporales (p. ej. 20270102100000, alcance).
  const posteriores = readdirSync(new URL('supabase/migrations/', root)).filter((f) => /^\d{14}_/.test(f) && f.slice(0, 14) > VERSION);
  for (const f of posteriores) {
    const later = read(`supabase/migrations/${f}`);
    for (const name of ['smyl_save_clinical_plan_v2', 'smyl_save_proposal_v2']) {
      if (later.includes(`create or replace function public.${name}(`)) assert.equal(block(later, name).split(NEWRE).length - 1, 1, `${f}: ${name} conserva temporales`);
    }
  }
});

const U = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const uA = U(1), uB = U(2), P1 = '10000000-0000-4000-8000-000000000001', P2 = '10000000-0000-4000-8000-000000000002';
const T = (id, teeth, surfaces = [], extra = {}) => ({ id, name: 'Tratamiento ' + id, area: teeth.join(', '), notes: '', phase: 'treat', service_id: null, service_revision: null, service_snapshot: null, teeth, surfaces, ...extra });
const plan = (...treatments) => ({ schema: 2, reason: 'Motivo de prueba', background: '', assessment: 'Evaluación de prueba', treatments });

test('PostgreSQL: plan y propuesta aceptan temporales 51-85; lo demás se rechaza igual', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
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
  const rest = readdirSync(new URL('supabase/migrations/', root)).filter((f) => /^\d/.test(f)).sort();
  const previas = rest.filter((f) => f.slice(0, 14) < VERSION);
  for (const f of [...first, ...previas]) await db.exec(read('supabase/migrations/' + f));

  const adm = async (s, a) => { await db.exec('reset role'); return db.query(s, a); };
  const as = async (u) => { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [u || '']); await db.exec('set role ' + (u ? 'authenticated' : 'anon')); };
  await adm(`insert into auth.users(id,email,raw_user_meta_data) values ('${uA}','a@a.test','{"nombre":"Clinica A"}'),('${uB}','b@b.test','{"nombre":"Clinica B"}')`);
  const b1 = (await adm(`select id from smyl_branches where tenant_id='${uA}' and is_default`)).rows[0].id;
  await adm(`insert into camila_pacientes(id,tenant_id,nombre,apellido,branch_id) values ('${P1}','${uA}','Paciente','Uno','${b1}'),('${P2}','${uA}','Paciente','Dos','${b1}')`);
  const svc = (await adm(`insert into smyl_services(tenant_id,name,category,reference_price,active) values ('${uA}','Resina','Restaurativa',500,true) returning *`)).rows[0];
  const snapshot = (await adm(`select jsonb_build_object('name',name,'patient_name',patient_name,'category',category,'specialty',specialty,'scope_type',scope_type,'pricing_mode',pricing_mode,'reference_price',reference_price,'currency',currency,'sat_product_service_code',sat_product_service_code,'sat_unit_code',sat_unit_code,'tax_object_code',tax_object_code,'fiscal_status',fiscal_status) s from smyl_services where id='${svc.id}'`)).rows[0].s;

  const savePlan = async (patient, rev, doc, review = false) => { await as(uA); return (await db.query('select revision, status from public.smyl_save_clinical_plan_v2($1,$2,$3,$4::jsonb,$5)', [uA, patient, rev, JSON.stringify(doc), review])).rows[0]; };
  const quote = (items) => ({ schema: 2, title: 'Propuesta', introduction: '', terms: 'Condiciones', valid_until: '2099-01-01', items, photos: null });
  const line = (id, teeth, extra = {}) => ({ id, treatment_id: null, service_id: svc.id, service_revision: svc.catalog_revision, service_snapshot: snapshot, teeth, surfaces: [], label: 'Resina', area: teeth.join(', '), quantity: 1, unit_cents: 50000, currency: 'MXN', phase: 'treat', ...extra });
  const saveProposal = async (id, patient, planRev, rev, doc, approve = false) => { await as(uA); return (await db.query('select revision, status from public.smyl_save_proposal_v2($1,$2,$3,$4,$5,$6::jsonb,$7)', [id, uA, patient, planRev, rev, JSON.stringify(doc), approve])).rows[0]; };
  const PID = (n) => `20000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;

  // ── Antes de la migración: una pieza temporal se rechaza (motivo de esta fase) ──
  await assert.rejects(savePlan(P1, 0, plan(T('t1', ['55']))), /Invalid dental targets/);
  assert.equal((await savePlan(P1, 0, plan(T('t1', ['16'])))).revision, 1);
  await assert.rejects(saveProposal(PID(1), P1, 1, 0, quote([line('q1', ['75'])])), /Review the current clinical plan first|Invalid service link/);

  await db.exec('reset role');
  await db.exec(read(NEW));
  await db.exec(read(NEW)); // idempotente
  const src = (await adm("select proname, prosrc from pg_proc where proname in ('smyl_save_clinical_plan_v2','smyl_save_proposal_v2') order by 1")).rows;
  assert.equal(src.length, 2, 'una sola definición de cada función');
  for (const r of src) assert.match(r.prosrc, /\[5-8\]\[1-5\]/);

  // ── Plan: temporales válidos ──
  let rev = (await savePlan(P1, 1, plan(T('t1', ['55', '85'], ['O']), T('t2', ['16'])))).revision;
  assert.equal(rev, 2);
  rev = (await savePlan(P1, 2, plan(T('t1', ['51', '55', '61', '65', '71', '75', '81', '85', '16', '48'])))).revision;
  assert.equal(rev, 3);
  // Inválidos: fuera de rango de temporales y permanentes, formato.
  for (const bad of ['56', '59', '19', '90', '50', '86', '49', '10', '5', '555', ' 55', '5a']) {
    await assert.rejects(savePlan(P1, rev, plan(T('t1', [bad]))), /Invalid dental targets/, `pieza ${bad} se rechaza`);
  }
  await assert.rejects(savePlan(P1, rev, plan(T('t1', ['55', '55']))), /Invalid dental targets/, 'duplicadas');
  await assert.rejects(savePlan(P1, rev, plan(T('t1', [], ['O']))), /Invalid dental targets/, 'superficies sin piezas');
  // El alcance sigue igual: sin sesión, o paciente de otra clínica.
  await as(null);
  await assert.rejects(db.query('select * from public.smyl_save_clinical_plan_v2($1,$2,$3,$4::jsonb,false)', [uA, P1, rev, JSON.stringify(plan(T('t1', ['55'])))]), /permission denied/, 'anon no ejecuta');
  await as(uB);
  await assert.rejects(db.query('select * from public.smyl_save_clinical_plan_v2($1,$2,$3,$4::jsonb,false)', [uA, P1, rev, JSON.stringify(plan(T('t1', ['55'])))]), /Clinical access denied/);

  // ── Propuesta: el plan revisado lleva una pieza temporal y la línea la repite ──
  rev = (await savePlan(P2, 0, plan(T('t1', ['55'], ['O']), T('t2', ['85'])), true)).revision;
  assert.equal(rev, 1);
  const fromPlan = (id, tid, teeth, surfaces = []) => line(id, teeth, { treatment_id: tid, service_id: null, service_revision: null, service_snapshot: null, surfaces });
  assert.equal((await saveProposal(PID(2), P2, 1, 0, quote([fromPlan('q1', 't1', ['55'], ['O']), fromPlan('q2', 't2', ['85'])]), true)).status, 'approved');
  // Línea del catálogo directa (la rama que valida la pieza): 75 y 55 + 16 entran; 56, 59, 19, 90 no.
  assert.equal((await saveProposal(PID(3), P2, 1, 0, quote([line('q1', ['75']), line('q2', ['16', '55'])]))).revision, 1);
  for (const bad of ['56', '59', '19', '90', '86']) {
    await assert.rejects(saveProposal(PID(4), P2, 1, 0, quote([line('q1', [bad])])), /Invalid service link/, `línea en ${bad} se rechaza`);
  }
  // Permanentes siguen igual.
  assert.equal((await saveProposal(PID(5), P2, 1, 0, quote([line('q1', ['11', '48'])]))).revision, 1);
  // Una línea del plan que no coincide con las piezas del plan se rechaza (comparación exacta intacta).
  await assert.rejects(saveProposal(PID(6), P2, 1, 0, quote([fromPlan('q1', 't1', ['65'], ['O'])])), /Quote source does not match reviewed plan/);
  // Sin permiso: otra clínica no guarda.
  await as(uB);
  await assert.rejects(db.query('select * from public.smyl_save_proposal_v2($1,$2,$3,$4,$5,$6::jsonb,false)', [PID(7), uA, P2, 1, 0, JSON.stringify(quote([line('q1', ['75'])]))]), /Proposal access denied/);
  // Las versiones guardadas conservan la pieza temporal tal cual.
  const saved = (await adm(`select document->'items'->0->'teeth' as teeth from smyl_proposals where id='${PID(3)}'`)).rows[0].teeth;
  assert.deepEqual(saved, ['75']);
  // v3/v4 (wrappers) siguen delegando: la firma de v4 y de plan v3 existe.
  assert.equal((await adm("select count(*)::int n from pg_proc where proname in ('smyl_save_clinical_plan_v3','smyl_save_proposal_v3','smyl_save_proposal_v4')")).rows[0].n, 3);
});
