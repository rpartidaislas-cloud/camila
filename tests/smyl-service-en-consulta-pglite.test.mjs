// Servicios · «Mostrar como botón en la consulta» (migración 20270123120000) en Postgres real en memoria (PGlite).
// Requiere @electric-sql/pglite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test tests/smyl-service-en-consulta-pglite.test.mjs
// Datos sintéticos. Los disparadores de smyl_services se cargan con su definición vigente (tomada de las migraciones que las crean).
// Mutaciones: SMYL_MUTATE=sin_default|backfill|sin_idempotencia|sentinel_flojo prueba que la suite cae.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const read = file => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
async function loadPglite() {
  try { return await import('@electric-sql/pglite'); } catch (e) {}
  const dir = process.env.SMYL_PGLITE_DIR;
  if (!dir) return null;
  try { return await import(pathToFileURL(createRequire(path.join(dir, 'noop.js')).resolve('@electric-sql/pglite')).href); } catch (e) { return null; }
}
const pglite = await loadPglite();
if (!pglite && process.env.SMYL_REQUIRE_PGLITE === '1') throw new Error('SMYL_REQUIRE_PGLITE=1 pero @electric-sql/pglite no está disponible.');
const skip = pglite ? false : 'Instala @electric-sql/pglite o define SMYL_PGLITE_DIR para correr esta suite.';

const MIG = 'supabase/migrations/20270123120000_smyl_service_en_consulta.sql';
const MUTATE = process.env.SMYL_MUTATE || '';
let migrationSql = read(MIG);
const mutate = (from, to) => { assert.ok(migrationSql.includes(from), 'mutación no aplicable: ' + from); migrationSql = migrationSql.replace(from, to); };
if (MUTATE === 'sin_default') mutate('not null default false', 'not null default true');
if (MUTATE === 'backfill') mutate('commit;', "update public.smyl_services set en_consulta = true;\ncommit;");
if (MUTATE === 'sin_idempotencia') mutate('add column if not exists', 'add column');
let sentinelSql = null;

// Definición de una función dentro de una migración (de «create or replace function» hasta su cierre).
function fn(file, name) {
  const sql = read(file), start = sql.indexOf('create or replace function public.' + name);
  assert.ok(start >= 0, name + ' en ' + file);
  const open = sql.indexOf('$$', start), end = sql.indexOf('$$', open + 2);
  assert.ok(open > 0 && end > open, 'cuerpo de ' + name);
  return sql.slice(start, end + 2) + ';';
}

let db;
const q = (sql, params) => db.query(sql, params);
const T = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', S1 = '50000000-0000-4000-8000-000000000001', S2 = '50000000-0000-4000-8000-000000000002';

if (!skip) {
  db = new pglite.PGlite();
  await db.exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await db.exec(`
    create table public.smyl_services (id uuid not null, tenant_id uuid not null references public.camila_tenants(id), name text not null, patient_name text, description text, category text, specialty text,
      duration_minutes integer not null default 60, reference_price numeric(12,2), currency text not null default 'MXN', scope_type text not null default 'session', pricing_mode text not null default 'fixed',
      sat_product_service_code text, sat_unit_code text, tax_object_code text, fiscal_service_kind text, tax_treatment text not null default 'pending', tax_rate numeric(7,6), deduction_profile text,
      professional_title_required boolean, fiscal_policy_note text, fiscal_status text not null default 'pending', fiscal_reviewed_by uuid, fiscal_reviewed_at timestamptz, featured boolean not null default false,
      active boolean not null default true, catalog_revision integer not null default 1, updated_at timestamptz not null default now(), requires_quote boolean, prep_instructions text not null default '', primary key (tenant_id, id));
    create table public.smyl_service_versions (tenant_id uuid not null, service_id uuid not null, revision integer not null check (revision > 0), snapshot jsonb not null, changed_by uuid, changed_at timestamptz not null default now(), primary key (tenant_id, service_id, revision));
  `);
  await db.exec(fn('supabase/migrations/20261014010000_smyl_dental_fiscal_policy.sql', 'smyl_service_catalog_revision'));
  await db.exec(fn('supabase/migrations/20261013000000_smyl_service_catalog.sql', 'smyl_capture_service_version'));
  await db.exec(fn('supabase/migrations/20261109090000_smyl_catalog_price_permission.sql', 'smyl_services_price_guard'));
  await db.exec(`
    create trigger smyl_services_catalog_revision before update on public.smyl_services for each row execute function public.smyl_service_catalog_revision();
    create trigger smyl_services_capture_version after insert or update on public.smyl_services for each row execute function public.smyl_capture_service_version();
    create trigger smyl_services_price_guard before insert or update on public.smyl_services for each row execute function public.smyl_services_price_guard();
    insert into auth.users(id) values ('${T}');
    insert into public.camila_tenants(id,nombre) values ('${T}','Clínica A');
    insert into public.smyl_services(id,tenant_id,name,reference_price) values ('${S1}','${T}','Resina',1000),('${S2}','${T}','Limpieza',500);
  `);
  await db.exec(migrationSql);
  await db.exec(migrationSql); // idempotente
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  sentinelSql = SENTINELAS['20270123120000'] && SENTINELAS['20270123120000'].sentinel;
}

test('la columna es booleana, no nula, y todos los servicios existentes quedan en false (sin backfill)', { skip }, async () => {
  const c = (await q(`select data_type, is_nullable, column_default from information_schema.columns where table_schema='public' and table_name='smyl_services' and column_name='en_consulta'`)).rows;
  assert.deepEqual(c, [{ data_type: 'boolean', is_nullable: 'NO', column_default: 'false' }]);
  assert.equal((await q(`select count(*)::int n from public.smyl_services where en_consulta`)).rows[0].n, 0, 'ningún servicio existente se activó solo');
  await q(`insert into public.smyl_services(id,tenant_id,name) values (gen_random_uuid(),'${T}','Nuevo sin decidir')`);
  assert.equal((await q(`select en_consulta v from public.smyl_services where name='Nuevo sin decidir'`)).rows[0].v, false, 'un servicio nuevo no sale en la consulta hasta que se active');
  await assert.rejects(() => q(`update public.smyl_services set en_consulta = null where id='${S1}'`), e => e.code === '23502');
});

test('correr la migración otra vez no cambia datos', { skip }, async () => {
  await q('update public.smyl_services set en_consulta = true where id=$1', [S2]);
  await db.exec(migrationSql);
  assert.equal((await q('select en_consulta v from public.smyl_services where id=$1', [S2])).rows[0].v, true);
  assert.equal((await q('select en_consulta v from public.smyl_services where id=$1', [S1])).rows[0].v, false);
  await q('update public.smyl_services set en_consulta = false where id=$1', [S2]);
});

test('los disparadores vigentes siguen bien: la revisión no sube por este dato, la versión guarda la columna y el precio sigue protegido', { skip }, async () => {
  const rev = async id => (await q('select catalog_revision r from public.smyl_services where id=$1', [id])).rows[0].r;
  const r0 = await rev(S1);
  await q('update public.smyl_services set en_consulta = true where id=$1', [S1]);
  assert.equal(await rev(S1), r0, 'dato operativo: no cambia la revisión del catálogo (cotizaciones y cargos congelados no se tocan)');
  await q('update public.smyl_services set name=$1 where id=$2', ['Resina compuesta', S1]);
  assert.equal(await rev(S1), r0 + 1, 'un cambio de nombre sí sube la revisión (el disparador sigue vivo)');
  const snap = (await q('select snapshot from public.smyl_service_versions where service_id=$1 and revision=$2', [S1, r0 + 1])).rows[0].snapshot;
  assert.equal(snap.en_consulta, true, 'la copia de versión (to_jsonb) incluye la columna sin cambiar la función');
  await db.exec(`insert into auth.users(id) values ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1')`);
  await db.exec(`select set_config('request.jwt.claim.sub','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',false)`);
  await assert.rejects(() => q('update public.smyl_services set reference_price=1, en_consulta=false where id=$1', [S1]), /permiso para cambiar precios/);
  await db.exec(`select set_config('request.jwt.claim.sub','',false)`);
});

test('la migración no agrega permisos, políticas, funciones ni borra datos (quien edita el catálogo hoy es quien lo puede poner)', { skip: false }, () => {
  const sql = read(MIG).replace(/^--.*$/gm, '');
  assert.doesNotMatch(sql, /\b(create|drop|alter)\s+(or replace\s+)?(policy|function|trigger|role)\b|\b(create|drop)\s+table\b/i);
  assert.doesNotMatch(sql, /\bgrant\b|\brevoke\b|\bdelete\b|\btruncate\b|\bdrop\b|\bupdate\b/i);
  assert.match(sql, /^\s*begin;/m); assert.match(sql, /commit;\s*$/);
  assert.match(sql, /add column if not exists en_consulta boolean not null default false;/);
  assert.ok(read('supabase/migrations/20261109090000_smyl_catalog_price_permission.sql').includes("create policy smyl_services_manage on public.smyl_services for all"), 'la política de escritura vigente sigue siendo la de siempre');
  assert.doesNotMatch(read('supabase/migrations/20261012230000_smyl_daily_schedule.sql'), /grant update\s*\(/i, 'los permisos de tabla son completos: cubren la columna nueva');
});

test('el centinela reconoce la migración aplicada', { skip }, async () => {
  assert.ok(sentinelSql, 'hay centinela para 20270123120000');
  let s = sentinelSql; if (MUTATE === 'sentinel_flojo') s = "select exists(select 1 from information_schema.columns where table_name='smyl_services') as ok";
  assert.equal((await q(s)).rows[0].ok, true);
  const fresh = new pglite.PGlite();
  await fresh.exec(`create table public.smyl_services(id uuid primary key);`);
  assert.equal((await fresh.query(s)).rows[0].ok, false, 'sin la migración el centinela dice que falta');
  await fresh.exec(`alter table public.smyl_services add column en_consulta text;`);
  assert.equal((await fresh.query(sentinelSql)).rows[0].ok, false, 'una columna con otro tipo no basta');
});
