// Servicios · «Lo de siempre» (migración 20270128110000: consulta_defaults y next_visit_days) en Postgres real en memoria (PGlite).
// Requiere @electric-sql/pglite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test tests/smyl-service-lo-de-siempre-pglite.test.mjs
// Datos sintéticos. Mutaciones: SMYL_MUTATE=sin_check_defaults|sin_check_dias|limite_dias|sin_idempotencia|backfill|sentinel_sin_check prueba que la suite cae.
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

const MIG = 'supabase/migrations/20270128110000_smyl_service_lo_de_siempre.sql';
const MUTATE = process.env.SMYL_MUTATE || '';
let migrationSql = read(MIG);
const mutate = (from, to) => { assert.ok(migrationSql.includes(from), 'mutación no aplicable: ' + from); migrationSql = migrationSql.replace(from, to); };
if (MUTATE === 'sin_check_defaults') mutate("jsonb_typeof(consulta_defaults) = 'object' and ", '');
if (MUTATE === 'sin_check_dias') mutate('next_visit_days between 1 and 730', 'true');
if (MUTATE === 'limite_dias') mutate('between 1 and 730', 'between 1 and 731');
if (MUTATE === 'sin_idempotencia') mutate("if not exists (select 1 from pg_constraint where conname = 'smyl_services_next_visit_days_check'", "if true or not exists (select 1 from pg_constraint where conname = 'smyl_services_next_visit_days_check'");
if (MUTATE === 'backfill') mutate('commit;', "update public.smyl_services set next_visit_days = 30;\ncommit;");

let db, sentinelSql = null;
const q = (s, p) => db.query(s, p);
const U = n => `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa${String(n).padStart(2, '0')}`;
const T1 = U(1), T2 = U(2), MGR = U(3), READER = U(4);
const ROLE_M = '50000000-0000-4000-8000-000000000001', ROLE_R = '50000000-0000-4000-8000-000000000002';
const S1 = '60000000-0000-4000-8000-000000000001';
const as = async user => { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user || '']); await db.exec('set role authenticated'); };
const quiet = fn => fn().then(() => null, e => e);

if (!skip) {
  db = new pglite.PGlite();
  await db.exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await db.exec(`
    create table public.smyl_services (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.camila_tenants(id), name text not null, consulta_tipo text, active boolean not null default true);
    alter table public.smyl_services enable row level security;
    create policy smyl_services_read on public.smyl_services for select to authenticated using (public.smyl_has_permission(tenant_id,'schedule.read') or public.smyl_has_permission(tenant_id,'settings.manage') or public.smyl_has_permission(tenant_id,'catalog.manage'));
    create policy smyl_services_manage on public.smyl_services for all to authenticated using (public.smyl_has_permission(tenant_id,'settings.manage') or public.smyl_has_permission(tenant_id,'catalog.manage'))
      with check (tenant_id = public.smyl_current_tenant() and (public.smyl_has_permission(tenant_id,'settings.manage') or public.smyl_has_permission(tenant_id,'catalog.manage')));
    grant select, insert, update, delete on public.smyl_services to authenticated;
    insert into auth.users(id) values ('${T1}'),('${T2}'),('${MGR}'),('${READER}');
    insert into public.camila_tenants(id,nombre) values ('${T1}','Clínica A'),('${T2}','Clínica B');
    insert into public.camila_usuarios(id,tenant_id,rol) values ('${MGR}','${T1}','staff'),('${READER}','${T1}','staff');
    insert into public.smyl_roles(id,tenant_id,code,name) values ('${ROLE_M}','${T1}','catalogo','Catálogo'),('${ROLE_R}','${T1}','lectura','Lectura');
    insert into public.smyl_role_permissions(tenant_id,role_id,permission_key) values ('${T1}','${ROLE_M}','catalog.manage'),('${T1}','${ROLE_R}','schedule.read');
    insert into public.smyl_member_roles(tenant_id,user_id,role_id) values ('${T1}','${MGR}','${ROLE_M}'),('${T1}','${READER}','${ROLE_R}');
    insert into public.smyl_services(id,tenant_id,name,consulta_tipo) values ('${S1}','${T1}','Resina','resina'),(gen_random_uuid(),'${T1}','Limpieza','limpieza');
  `);
  await db.exec(migrationSql);
  await db.exec(migrationSql); // idempotente
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  sentinelSql = SENTINELAS['20270128110000'] && SENTINELAS['20270128110000'].sentinel;
}

test('las columnas existen con su tipo y las filas anteriores quedan en null (sin backfill)', { skip }, async () => {
  await db.exec('reset role');
  const c = (await q(`select column_name, data_type, is_nullable from information_schema.columns where table_schema='public' and table_name='smyl_services' and column_name in ('consulta_defaults','next_visit_days') order by column_name`)).rows;
  assert.deepEqual(c, [{ column_name: 'consulta_defaults', data_type: 'jsonb', is_nullable: 'YES' }, { column_name: 'next_visit_days', data_type: 'integer', is_nullable: 'YES' }]);
  assert.equal((await q('select count(*)::int n from public.smyl_services where consulta_defaults is not null or next_visit_days is not null')).rows[0].n, 0);
});

test('correr la migración otra vez no duplica las restricciones ni cambia datos', { skip }, async () => {
  await db.exec('reset role');
  await q(`update public.smyl_services set consulta_defaults='{"aislamiento":"Absoluto"}', next_visit_days=30 where id=$1`, [S1]);
  await db.exec(migrationSql);
  for (const n of ['smyl_services_consulta_defaults_check', 'smyl_services_next_visit_days_check'])
    assert.equal((await q(`select count(*)::int n from pg_constraint where conname=$1 and conrelid='public.smyl_services'::regclass`, [n])).rows[0].n, 1, n);
  const r = (await q('select consulta_defaults d, next_visit_days n from public.smyl_services where id=$1', [S1])).rows[0];
  assert.deepEqual(r, { d: { aislamiento: 'Absoluto' }, n: 30 });
  await q('update public.smyl_services set consulta_defaults=null, next_visit_days=null where id=$1', [S1]);
});

test('consulta_defaults acepta null y un objeto válido; rechaza arreglo, texto, número y objeto de más de 4000 bytes', { skip }, async () => {
  await db.exec('reset role');
  const ok = [null, '{}', '{"aislamiento":"Absoluto","hizo":["Pulido","Flúor"],"que":"Texto libre"}', JSON.stringify({ que: 'x'.repeat(3900) })];
  for (const v of ok) { await q('update public.smyl_services set consulta_defaults=$1::jsonb where id=$2', [v, S1]); }
  for (const bad of ['[]', '["a"]', '"texto"', '5', 'true', JSON.stringify({ que: 'x'.repeat(4100) }), JSON.stringify({ que: 'ñ'.repeat(2100) })]) {
    const e = await quiet(() => q('update public.smyl_services set consulta_defaults=$1::jsonb where id=$2', [bad, S1]));
    assert.ok(e && (e.code === '23514' || /smyl_services_consulta_defaults_check/.test(e.message)), 'debía rechazar ' + bad.slice(0, 30));
  }
  const e2 = await quiet(() => q(`insert into public.smyl_services(tenant_id,name,consulta_defaults) values ('${T1}','Malo','[1]')`));
  assert.match(String(e2 && e2.message), /smyl_services_consulta_defaults_check/);
  await q('update public.smyl_services set consulta_defaults=null where id=$1', [S1]);
});

test('next_visit_days acepta null, 1 y 730; rechaza 0, 731, negativos', { skip }, async () => {
  await db.exec('reset role');
  for (const v of [null, 1, 7, 365, 730]) { await q('update public.smyl_services set next_visit_days=$1 where id=$2', [v, S1]); assert.equal((await q('select next_visit_days v from public.smyl_services where id=$1', [S1])).rows[0].v, v); }
  for (const bad of [0, 731, -1, 100000]) {
    const e = await quiet(() => q('update public.smyl_services set next_visit_days=$1 where id=$2', [bad, S1]));
    assert.ok(e && (e.code === '23514' || /smyl_services_next_visit_days_check/.test(e.message)), 'debía rechazar ' + bad);
  }
  await q('update public.smyl_services set next_visit_days=null where id=$1', [S1]);
});

test('RLS: otra clínica no lee ni escribe; catalog.manage escribe; schedule.read solo lee', { skip }, async () => {
  await as(MGR);
  await q(`update public.smyl_services set consulta_defaults='{"aislamiento":"Absoluto"}', next_visit_days=180 where id=$1`, [S1]);
  assert.deepEqual((await q('select consulta_defaults d, next_visit_days n from public.smyl_services where id=$1', [S1])).rows, [{ d: { aislamiento: 'Absoluto' }, n: 180 }], 'catalog.manage escribe y lee');
  await as(READER);
  assert.deepEqual((await q('select consulta_defaults d, next_visit_days n from public.smyl_services where id=$1', [S1])).rows, [{ d: { aislamiento: 'Absoluto' }, n: 180 }], 'schedule.read lee');
  const upd = await q(`update public.smyl_services set consulta_defaults='{"aislamiento":"Relativo"}', next_visit_days=7 where id=$1 returning id`, [S1]);
  assert.equal(upd.rows.length, 0, 'schedule.read no actualiza ninguna fila');
  await as(T2);
  assert.equal((await q('select count(*)::int n from public.smyl_services')).rows[0].n, 0, 'otra clínica no ve nada');
  assert.equal((await q(`update public.smyl_services set next_visit_days=1 where id=$1 returning id`, [S1])).rows.length, 0, 'otra clínica no actualiza');
  const e = await quiet(() => q(`insert into public.smyl_services(tenant_id,name,next_visit_days) values ('${T1}','Intruso',30)`));
  assert.ok(e, 'otra clínica no inserta en la clínica A');
  await db.exec('reset role');
  assert.deepEqual((await q('select consulta_defaults d, next_visit_days n from public.smyl_services where id=$1', [S1])).rows, [{ d: { aislamiento: 'Absoluto' }, n: 180 }], 'los datos siguen como los dejó quien gestiona');
});

test('la migración no agrega permisos, políticas, funciones ni toca datos', () => {
  const sql = read(MIG).replace(/^--.*$/gm, '');
  assert.doesNotMatch(sql, /\b(create|drop|alter)\s+(or replace\s+)?(policy|function|trigger|role)\b|\b(create|drop)\s+table\b/i);
  assert.doesNotMatch(sql, /\bgrant\b|\brevoke\b|\bdelete\b|\btruncate\b|\bdrop\b|\bupdate\b|\binsert\b/i);
  assert.match(sql, /^\s*begin;/m); assert.match(sql, /commit;\s*$/);
  assert.match(sql, /add column if not exists consulta_defaults jsonb;/); assert.match(sql, /add column if not exists next_visit_days integer;/);
  assert.ok(read('supabase/migrations/20261109090000_smyl_catalog_price_permission.sql').includes('create policy smyl_services_manage on public.smyl_services for all'), 'la política de escritura vigente es la de siempre');
});

test('el centinela reconoce la migración aplicada y no se conforma con las columnas', { skip }, async () => {
  assert.ok(sentinelSql, 'hay centinela para 20270128110000');
  await db.exec('reset role');
  let s = sentinelSql; if (MUTATE === 'sentinel_sin_check') s = "select exists(select 1 from information_schema.columns where table_name='smyl_services') as ok";
  assert.equal((await q(s)).rows[0].ok, true);
  const fresh = new pglite.PGlite();
  await fresh.exec(`create table public.smyl_services(id uuid primary key);`);
  assert.equal((await fresh.query(s)).rows[0].ok, false, 'sin la migración dice que falta');
  await fresh.exec(`alter table public.smyl_services add column consulta_defaults jsonb, add column next_visit_days integer;`);
  assert.equal((await fresh.query(sentinelSql)).rows[0].ok, false, 'las columnas solas no bastan: faltan las restricciones');
  await fresh.exec(`alter table public.smyl_services add constraint smyl_services_consulta_defaults_check check (true);`);
  assert.equal((await fresh.query(sentinelSql)).rows[0].ok, false, 'falta la restricción de días');
  await fresh.exec(`alter table public.smyl_services add constraint smyl_services_next_visit_days_check check (true);`);
  assert.equal((await fresh.query(sentinelSql)).rows[0].ok, true);
});
