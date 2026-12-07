// Servicios · categorías propias por clínica (migración 20270126100000) en Postgres real en memoria (PGlite).
// Requiere @electric-sql/pglite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test tests/smyl-service-categories-pglite.test.mjs
// Datos sintéticos. Mutaciones: SMYL_MUTATE=sin_rls|sin_guardia|sin_defaults|escritura_abierta|sin_idempotencia|sentinel_flojo prueba que la suite cae.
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

const MIG = 'supabase/migrations/20270126100000_smyl_service_categories.sql';
const MUTATE = process.env.SMYL_MUTATE || '';
let sql = read(MIG);
const mutate = (from, to) => { assert.ok(sql.includes(from), 'mutación no aplicable: ' + from); sql = sql.replace(from, to); };
if (MUTATE === 'sin_rls') mutate('alter table public.smyl_service_categories enable row level security;', '');
if (MUTATE === 'sin_guardia') mutate("if exists (select 1 from public.smyl_services s where s.tenant_id = old.tenant_id and s.category = old.key) then", 'if false then');
if (MUTATE === 'sin_defaults') mutate('if old.key = any (public.smyl_service_category_defaults()) then', 'if false then');
if (MUTATE === 'escritura_abierta') mutate("public.smyl_has_permission(tenant_id, 'catalog.manage')\n    )\n  with check", "true\n    )\n  with check");
if (MUTATE === 'bypass_viejo') mutate(' and not exists (select 1 from public.camila_tenants t where t.id = old.tenant_id)', '');
if (MUTATE === 'sin_autor') mutate('new.created_by := auth.uid(); new.created_at := now(); new.updated_at := now();', '');
if (MUTATE === 'sin_idempotencia') mutate('create table if not exists', 'create table');
let sentinelSql = null;

let db;
const q = (s, p) => db.query(s, p);
const U = n => `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa${String(n).padStart(2, '0')}`;
const T1 = U(1), T2 = U(2), MGR = U(3), READER = U(4), NOBODY = U(5);
const ROLE_M = '50000000-0000-4000-8000-000000000001', ROLE_R = '50000000-0000-4000-8000-000000000002';
const as = async user => { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user || '']); await db.exec('set role authenticated'); };

if (!skip) {
  db = new pglite.PGlite();
  await db.exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await db.exec(`
    create table public.smyl_services (id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.camila_tenants(id), name text not null, category text not null default 'general', active boolean not null default true);
    alter table public.smyl_services enable row level security;
    create policy smyl_services_read on public.smyl_services for select to authenticated using (public.smyl_has_permission(tenant_id,'schedule.read') or public.smyl_has_permission(tenant_id,'settings.manage') or public.smyl_has_permission(tenant_id,'catalog.manage'));
    create policy smyl_services_manage on public.smyl_services for all to authenticated using (public.smyl_has_permission(tenant_id,'settings.manage') or public.smyl_has_permission(tenant_id,'catalog.manage'))
      with check (tenant_id = public.smyl_current_tenant() and (public.smyl_has_permission(tenant_id,'settings.manage') or public.smyl_has_permission(tenant_id,'catalog.manage')));
    grant select, insert, update, delete on public.smyl_services to authenticated;
    insert into auth.users(id) values ('${T1}'),('${T2}'),('${MGR}'),('${READER}'),('${NOBODY}');
    insert into public.camila_tenants(id,nombre) values ('${T1}','Clínica A'),('${T2}','Clínica B');
    insert into public.camila_usuarios(id,tenant_id,rol) values ('${MGR}','${T1}','staff'),('${READER}','${T1}','staff'),('${NOBODY}','${T1}','staff');
    insert into public.smyl_roles(id,tenant_id,code,name) values ('${ROLE_M}','${T1}','catalogo','Catálogo'),('${ROLE_R}','${T1}','lectura','Lectura');
    insert into public.smyl_role_permissions(tenant_id,role_id,permission_key) values ('${T1}','${ROLE_M}','catalog.manage'),('${T1}','${ROLE_R}','schedule.read');
    insert into public.smyl_member_roles(tenant_id,user_id,role_id) values ('${T1}','${MGR}','${ROLE_M}'),('${T1}','${READER}','${ROLE_R}');
    insert into public.smyl_services(tenant_id,name,category,active) values ('${T1}','Resina','restorative',true),('${T1}','Servicio viejo','custom_old',false),('${T1}','Sin tipo','general',true);
  `);
  await db.exec(sql);
  await db.exec(sql); // idempotente
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  sentinelSql = SENTINELAS['20270126100000'] && SENTINELAS['20270126100000'].sentinel;
}
const quiet = fn => fn().then(() => null, e => e);

test('sin siembra: la tabla nace vacía y los servicios existentes no cambian de categoría', { skip }, async () => {
  await db.exec('reset role');
  assert.equal((await q('select count(*)::int n from public.smyl_service_categories')).rows[0].n, 0);
  assert.deepEqual((await q('select category from public.smyl_services order by name')).rows.map(r => r.category), ['restorative', 'custom_old', 'general']);
});

test('la dueña escribe; el gestor de catálogo escribe; nombre se recorta; clave y clínica no cambian', { skip }, async () => {
  await as(T1);
  await q("insert into public.smyl_service_categories(tenant_id,key,name,sort_order) values ($1,'preventive','  Prevención  ',1),($1,'c_blanq','Blanqueamiento',9),($1,'c_vacia','Vacía',10),($1,'other','Otros',99)", [T1]);
  assert.equal((await q("select name from public.smyl_service_categories where key='preventive'")).rows[0].name, 'Prevención');
  await as(MGR);
  await q("update public.smyl_service_categories set name='Blanqueamiento dental', hidden=true where key='c_blanq'");
  assert.deepEqual((await q("select name, hidden from public.smyl_service_categories where key='c_blanq'")).rows[0], { name: 'Blanqueamiento dental', hidden: true });
  assert.ok(await quiet(() => q("update public.smyl_service_categories set key='c_otra' where key='c_blanq'")), 'la clave no cambia');
  assert.ok(await quiet(() => q("update public.smyl_service_categories set tenant_id=$1 where key='c_blanq'", [T2])), 'la clínica no cambia');
  assert.ok(await quiet(() => q("insert into public.smyl_service_categories(tenant_id,key,name) values ($1,'Mala Clave','x')", [T1])), 'clave con mayúsculas o espacios');
  assert.ok(await quiet(() => q("insert into public.smyl_service_categories(tenant_id,key,name) values ($1,'c_x','')", [T1])), 'nombre vacío');
  assert.ok(await quiet(() => q("insert into public.smyl_service_categories(tenant_id,key,name) values ($1,'c_x',$2)", [T1, 'x'.repeat(61)])), 'nombre de más de 60');
});

test('permisos: quien solo lee ve pero no escribe; sin permiso no ve nada', { skip }, async () => {
  await as(READER);
  assert.ok((await q('select count(*)::int n from public.smyl_service_categories')).rows[0].n >= 3, 'lectura permitida con schedule.read');
  const e1 = await quiet(() => q("insert into public.smyl_service_categories(tenant_id,key,name) values ($1,'c_nuevo','Nueva')", [T1]));
  assert.ok(e1 && /row-level security/i.test(e1.message), 'no inserta: ' + (e1 && e1.message));
  await q("update public.smyl_service_categories set name='Hackeada' where key='preventive'");
  await q("delete from public.smyl_service_categories where key='c_vacia'");
  await as(T1);
  assert.equal((await q("select name from public.smyl_service_categories where key='preventive'")).rows[0].name, 'Prevención', 'el update de quien solo lee no tocó nada');
  assert.equal((await q("select count(*)::int n from public.smyl_service_categories where key='c_vacia'")).rows[0].n, 1, 'el delete de quien solo lee no tocó nada');
  await as(NOBODY);
  assert.equal((await q('select count(*)::int n from public.smyl_service_categories')).rows[0].n, 0, 'sin permiso no ve filas');
  await as('');
  assert.equal((await q('select count(*)::int n from public.smyl_service_categories')).rows[0].n, 0);
});

test('otra clínica no lee ni escribe las de esta', { skip }, async () => {
  await as(T2);
  assert.equal((await q('select count(*)::int n from public.smyl_service_categories')).rows[0].n, 0);
  const e = await quiet(() => q("insert into public.smyl_service_categories(tenant_id,key,name) values ($1,'c_ajena','Ajena')", [T1]));
  assert.ok(e && /row-level security/i.test(e.message), 'no puede insertar en la clínica A');
  await q("update public.smyl_service_categories set name='x'"); await q('delete from public.smyl_service_categories');
  await q("insert into public.smyl_service_categories(tenant_id,key,name) values ($1,'c_blanq','Mía')", [T2]); // misma clave en otra clínica: permitido
  await as(T1);
  assert.equal((await q("select name from public.smyl_service_categories where key='c_blanq'")).rows[0].name, 'Blanqueamiento dental', 'la clínica A conserva la suya');
  await as(T2); await q("delete from public.smyl_service_categories where key='c_blanq'");
});

test('borrar: una categoría con servicios (activos o no) no se borra; las de siempre tampoco; una propia y vacía sí', { skip }, async () => {
  await as(T1);
  await q("insert into public.smyl_service_categories(tenant_id,key,name) values ($1,'c_usada','Usada'),($1,'custom_old','Vieja')", [T1]);
  await q("update public.smyl_services set category='c_usada' where name='Sin tipo'");
  const e1 = await quiet(() => q("delete from public.smyl_service_categories where key='c_usada'"));
  assert.ok(e1 && /todavía tiene servicios/.test(e1.message), 'servicio activo: ' + (e1 && e1.message));
  const e2 = await quiet(() => q("delete from public.smyl_service_categories where key='custom_old'"));
  assert.ok(e2 && /todavía tiene servicios/.test(e2.message), 'servicio desactivado también cuenta');
  const e3 = await quiet(() => q("delete from public.smyl_service_categories where key='preventive'"));
  assert.ok(e3 && /no se borran/.test(e3.message), 'categoría de siempre: ' + (e3 && e3.message));
  assert.equal(e3.code, '23514');
  await q("update public.smyl_services set category='general' where name='Sin tipo'");
  await q("delete from public.smyl_service_categories where key='c_usada'");
  assert.equal((await q("select count(*)::int n from public.smyl_service_categories where key='c_usada'")).rows[0].n, 0);
  await q("delete from public.smyl_service_categories where key='c_vacia'");
  // ocultar con servicios sí se puede
  await q("update public.smyl_service_categories set hidden=true where key='custom_old'");
});

test('mover servicios sigue siendo un update de smyl_services con su política: el lector no puede', { skip }, async () => {
  await as(READER);
  await q("update public.smyl_services set category='c_blanq' where name='Resina'");
  await as(T1);
  assert.equal((await q("select category from public.smyl_services where name='Resina'")).rows[0].category, 'restorative');
  await as(MGR);
  await q("update public.smyl_services set category='aesthetic' where name='Resina'");
  assert.equal((await q("select category from public.smyl_services where name='Resina'")).rows[0].category, 'aesthetic');
});

test('borrar la clínica completa (cascada) no se bloquea por las reglas', { skip }, async () => {
  await db.exec('reset role');
  await q("insert into auth.users(id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa09')"); await q("insert into public.camila_tenants(id,nombre) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa09','Temporal')");
  await q("insert into public.smyl_service_categories(tenant_id,key,name) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa09','preventive','P'),('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa09','c_x','X')");
  await q("insert into public.smyl_services(tenant_id,name,category) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa09','S','c_x')");
  // Los servicios no tienen cascada en esta maqueta: se borran antes, igual que la base real (on delete cascade en tenant_id).
  await q("delete from public.smyl_services where tenant_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa09'");
  await q("delete from public.camila_tenants where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa09'");
  assert.equal((await q("select count(*)::int n from public.smyl_service_categories where tenant_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa09'")).rows[0].n, 0);
});

test('un disparador ajeno no puede usar el borrado anidado para saltarse la regla mientras la clínica existe', { skip }, async () => {
  await db.exec('reset role');
  await q("insert into public.smyl_service_categories(tenant_id,key,name) values ($1,'c_anidada','Anidada')", [T1]);
  await q("insert into public.smyl_services(tenant_id,name,category) values ($1,'Usa anidada','c_anidada')", [T1]);
  await db.exec(`
    create table public.zz_cebo(id int primary key);
    create function public.zz_borra() returns trigger language plpgsql as $f$ begin delete from public.smyl_service_categories where key='c_anidada'; return new; end $f$;
    create trigger zz_t after insert on public.zz_cebo for each row execute function public.zz_borra();`);
  const e = await quiet(() => q('insert into public.zz_cebo values (1)'));
  assert.ok(e && /todavía tiene servicios/.test(e.message), 'el borrado anidado también se rechaza: ' + (e && e.message));
  assert.equal((await q("select count(*)::int n from public.smyl_service_categories where key='c_anidada'")).rows[0].n, 1);
  await q("delete from public.smyl_services where name='Usa anidada'"); await q("delete from public.smyl_service_categories where key='c_anidada'");
  await db.exec('drop table public.zz_cebo cascade; drop function public.zz_borra();');
});

test('al insertar, autor y fechas los pone el servidor (no se puede falsificar el autor)', { skip }, async () => {
  await as(MGR);
  await q("insert into public.smyl_service_categories(tenant_id,key,name,created_by,created_at,updated_at) values ($1,'c_falsa','Falsa',$2,'2000-01-01','2000-01-01')", [T1, READER]);
  const r = (await q("select created_by, created_at > now() - interval '1 hour' as reciente, updated_at > now() - interval '1 hour' as upd from public.smyl_service_categories where key='c_falsa'")).rows[0];
  assert.equal(r.created_by, MGR); assert.equal(r.reciente, true); assert.equal(r.upd, true);
  await q("delete from public.smyl_service_categories where key='c_falsa'");
});

test('correr la migración otra vez no cambia datos ni duplica nada', { skip }, async () => {
  await db.exec('reset role');
  const antes = (await q('select count(*)::int n from public.smyl_service_categories')).rows[0].n;
  await db.exec(sql);
  assert.equal((await q('select count(*)::int n from public.smyl_service_categories')).rows[0].n, antes);
  assert.equal((await q("select count(*)::int n from pg_trigger where tgrelid='public.smyl_service_categories'::regclass and not tgisinternal")).rows[0].n, 2);
  assert.equal((await q("select count(*)::int n from pg_policies where tablename='smyl_service_categories'")).rows[0].n, 2);
});

test('la migración es aditiva: no toca smyl_services ni sus disparadores y no borra datos', { skip: false }, () => {
  const body = read(MIG).replace(/^--.*$/gm, '');
  assert.doesNotMatch(body, /\balter\s+table\s+public\.smyl_services\b|\bdrop\s+table\b|\btruncate\b|\bupdate\s+public\./i);
  assert.doesNotMatch(body, /\bsmyl_service_catalog_revision\b|\bsmyl_capture_service_version\b/);
  assert.match(body, /^\s*begin;/m); assert.match(body, /commit;\s*$/);
  assert.match(body, /create table if not exists public\.smyl_service_categories/);
  assert.match(body, /set search_path = pg_catalog, public/);
});

test('el centinela reconoce la migración aplicada', { skip }, async () => {
  assert.ok(sentinelSql, 'hay centinela para 20270126100000');
  let s = sentinelSql; if (MUTATE === 'sentinel_flojo') s = "select exists(select 1 from information_schema.tables where table_name='smyl_service_categories') as ok";
  await db.exec('reset role');
  assert.equal((await q(s)).rows[0].ok, true);
  const fresh = new pglite.PGlite();
  await fresh.exec('create table public.smyl_service_categories(tenant_id uuid);');
  assert.equal((await fresh.query(s)).rows[0].ok, false, 'la tabla sola no basta: faltan política y regla de borrado');
});
