// Material usual por servicio (migración 20270129100000: smyl_service_material_usual) en Postgres real en memoria (PGlite).
// Requiere @electric-sql/pglite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test tests/smyl-service-material-usual-pglite.test.mjs
// Arranca con TODAS las migraciones (~15 s). Datos sintéticos.
// Mutaciones: SMYL_MUTATE=sin_umbral|sin_mitad|media|sin_compensados|sin_alcance|sin_activo|sin_periodo|sin_servicio|sin_permiso|sin_dias|sin_suma|sentinel_flojo prueba que la suite cae.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bootFullSchema, pglitePath } from './helpers/full-schema-pglite.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const MUTATE = process.env.SMYL_MUTATE || '';
const MIG = 'supabase/migrations/20270129100000_smyl_service_material_usual.sql';
let sql = read(MIG);
const mutate = (from, to) => { assert.ok(sql.includes(from), 'mutación no aplicable: ' + from); sql = sql.replace(from, to); };
if (MUTATE === 'sin_umbral') mutate('where t.n >= 3', 'where t.n >= 1');
if (MUTATE === 'sin_mitad') mutate('having count(*) * 2 >= t.n', '');
if (MUTATE === 'media') mutate('percentile_cont(0.5) within group (order by p.qty)', 'avg(p.qty)');
if (MUTATE === 'sin_compensados') mutate('and not exists (select 1 from public.smyl_inventory_movements r where r.tenant_id = m.tenant_id and r.reversal_of = m.id)', '');
if (MUTATE === 'sin_alcance') mutate('and (public.smyl_inventory_location_visible(m.tenant_id, m.source_location_id)\n           or (m.source_location_id is null and public.smyl_is_global_actor(m.tenant_id)))', '');
if (MUTATE === 'sin_activo') mutate('and i.active', '');
if (MUTATE === 'sin_periodo') mutate('and m.occurred_at >= now() - make_interval(days => p_days)', '');
if (MUTATE === 'sin_servicio') mutate('and a.service_id = p_service_id', '');
if (MUTATE === 'sin_permiso') mutate("or public.smyl_has_permission(v_tenant, 'inventory.manage')) then", "or public.smyl_has_permission(v_tenant, 'inventory.manage') or true) then");
if (MUTATE === 'sin_dias') mutate('p_days > 400', 'p_days > 4000');
if (MUTATE === 'sin_suma') mutate('sum(l.quantity) as qty', 'max(l.quantity) as qty');

const U = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const skip = pglitePath ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.';

test('la migración es solo lectura, security definer, con search_path y permisos acotados', () => {
  const s = read(MIG).replace(/^--.*$/gm, '');
  assert.match(s, /^\s*begin;/m); assert.match(s, /commit;\s*$/);
  assert.match(s, /create or replace function public\.smyl_service_material_usual\(p_service_id uuid, p_days integer default 180\)/);
  assert.match(s, /returns table\(item_id uuid, appointments integer, used_in integer, typical_quantity numeric\)/);
  assert.match(s, /security definer/); assert.match(s, /set search_path = pg_catalog, public/); assert.match(s, /\bstable\b/);
  assert.match(s, /revoke all on function public\.smyl_service_material_usual\(uuid, integer\) from public, anon;/);
  assert.match(s, /grant execute on function public\.smyl_service_material_usual\(uuid, integer\) to authenticated;/);
  assert.doesNotMatch(s, /\b(insert into|update public|delete from|truncate|drop (table|function)|alter table)\b/i);
  assert.doesNotMatch(s, /unit_cost|patient_id|professional_id|notes/);
});

test('PostgreSQL: umbral, mitad, mediana, exclusiones, alcance, permisos e idempotencia', { skip }, async (t) => {
  const db = await bootFullSchema();
  t.after(() => db.close());
  await db.exec(sql); // la versión bajo prueba (con mutación si SMYL_MUTATE) reemplaza a la ya cargada
  const adm = async (s, a) => { await db.exec('reset role'); return db.query(s, a); };
  const as = async (u) => { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [u || '']); await db.exec('set role ' + (u ? 'authenticated' : 'anon')); };
  const call = async (u, svc, days) => { await as(u); return (await db.query('select item_id, appointments, used_in, typical_quantity from smyl_service_material_usual($1' + (days === undefined ? '' : ',$2') + ')', days === undefined ? [svc] : [svc, days])).rows; };
  const quiet = (fn) => fn().then(() => null, (e) => e);

  const uA = U(1), uB = U(2), CONS = U(3), NADA = U(4), INV1 = U(5), INV2 = U(6);
  await adm(`insert into auth.users(id,email,raw_user_meta_data) values ('${uA}','a@a.test','{"nombre":"Clinica A"}'),('${uB}','b@b.test','{"nombre":"Clinica B"}')`);
  await adm('alter table auth.users disable trigger camila_on_auth_user_created');
  for (const u of [CONS, NADA, INV1, INV2]) await adm(`insert into auth.users(id,email) values ('${u}','${u}@x.test')`);
  await adm('alter table auth.users enable trigger camila_on_auth_user_created');
  for (const u of [CONS, NADA, INV1, INV2]) await adm(`insert into camila_usuarios(id,tenant_id,rol,nombre,email,activo) values ('${u}','${uA}','staff','${u}','${u}@x.test',true)`);
  const b1 = (await adm(`select id from smyl_branches where tenant_id='${uA}' and is_default`)).rows[0].id;
  const bB = (await adm(`select id from smyl_branches where tenant_id='${uB}' and is_default`)).rows[0].id;
  await as(uA);
  const b2 = (await db.query(`insert into smyl_branches(tenant_id,name,active) values ('${uA}','Norte',true) returning id`)).rows[0].id;
  const invRole = (await adm(`select id from smyl_roles where code='inventario' and tenant_id='${uA}'`)).rows[0].id;
  for (const u of [INV1, INV2]) { await as(uA); await db.query(`select smyl_set_member_role('${u}','${invRole}')`); }
  // rol solo con inventory.consume
  const rc = (await adm(`insert into smyl_roles(tenant_id,code,name) values ('${uA}','solo_consumo','Solo consumo') returning id`)).rows[0].id;
  await adm(`insert into smyl_role_permissions(tenant_id,role_id,permission_key) values ('${uA}','${rc}','inventory.consume')`);
  await adm(`insert into smyl_member_roles(tenant_id,user_id,role_id) values ('${uA}','${CONS}','${rc}')`);
  await adm(`delete from smyl_member_branches where tenant_id='${uA}' and user_id <> '${uA}'`);
  await adm(`insert into smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values ('${uA}','${INV1}','${b1}',true),('${uA}','${CONS}','${b1}',true),('${uA}','${NADA}','${b1}',true),('${uA}','${INV2}','${b2}',true)`);

  await adm('set session_replication_role=replica');
  const svc = async (tenant, name) => (await adm(`insert into smyl_services(tenant_id,name) values ('${tenant}','${name}') returning id`)).rows[0].id;
  const S1 = await svc(uA, 'Resina'), S2 = await svc(uA, 'Limpieza'), S3 = await svc(uA, 'Blanqueamiento'), SB = await svc(uB, 'Resina B');
  const loc1 = (await adm(`insert into smyl_inventory_locations(tenant_id,branch_id,name) values ('${uA}','${b1}','Almacén 1') returning id`)).rows[0].id;
  const loc2 = (await adm(`insert into smyl_inventory_locations(tenant_id,branch_id,name) values ('${uA}','${b2}','Almacén Norte') returning id`)).rows[0].id;
  const locB = (await adm(`insert into smyl_inventory_locations(tenant_id,branch_id,name) values ('${uB}','${bB}','Almacén B') returning id`)).rows[0].id;
  let n = 0;
  const item = async (tenant, name, active = true) => (await adm(`insert into smyl_inventory_items(tenant_id,sku,name,unit,active) values ('${tenant}','K${++n}','${name}','pza',${active}) returning id`)).rows[0].id;
  const X = await item(uA, 'Resina A2'), Y = await item(uA, 'Adhesivo'), Z = await item(uA, 'Rollos'), W = await item(uA, 'Viejo', false);
  const Cmp = await item(uA, 'Compensado'), V = await item(uA, 'Solo Norte'), P = await item(uA, 'Antiguo'), Q = await item(uA, 'Otro servicio'), IB = await item(uB, 'Insumo B');
  const appt = async (tenant, branch, service, i) => (await adm(`insert into smyl_appointments(id,tenant_id,branch_id,patient_id,professional_id,service_id,starts_at,ends_at,created_by,updated_by)
    values (gen_random_uuid(),'${tenant}','${branch}',gen_random_uuid(),gen_random_uuid(),'${service}', now() - interval '${i + 1} days', now() - interval '${i + 1} days' + interval '1 hour','${tenant === uA ? uA : uB}','${tenant === uA ? uA : uB}') returning id`)).rows[0].id;
  const mov = async (tenant, type, loc, a, it, qty, daysAgo = 5, reversalOf = null) => {
    const m = (await adm(`insert into smyl_inventory_movements(id,tenant_id,idempotency_key,movement_type,source_location_id,destination_location_id,appointment_id,reversal_of,reason,occurred_at,created_by)
      values (gen_random_uuid(),'${tenant}',gen_random_uuid(),'${type}',${type === 'reversal' ? 'null' : `'${loc}'`},${type === 'reversal' ? `'${loc}'` : 'null'},'${a}',${reversalOf ? `'${reversalOf}'` : 'null'},'prueba', now() - interval '${daysAgo} days','${tenant === uA ? uA : uB}') returning id`)).rows[0].id;
    await adm(`insert into smyl_inventory_movement_lines(tenant_id,movement_id,item_id,quantity,unit_cost) values ('${tenant}','${m}','${it}',${qty},9)`);
    return m;
  };
  const a1 = [], a2 = [], a3 = [], aB = [];
  for (let i = 0; i < 4; i++) a1.push(await appt(uA, b1, S1, i));
  for (let i = 0; i < 4; i++) a2.push(await appt(uA, b1, S2, 10 + i));
  for (let i = 0; i < 2; i++) a3.push(await appt(uA, b1, S3, 20 + i));
  for (let i = 0; i < 4; i++) aB.push(await appt(uB, bB, SB, i));
  // S1: X en las 4 citas (1, 2, 3, 10 -> mediana 2.5, media 4); a1[1] lleva 1 + 1 en dos movimientos (se suman)
  await mov(uA, 'consumption', loc1, a1[0], X, 1);
  await mov(uA, 'consumption', loc1, a1[1], X, 1); await mov(uA, 'consumption', loc1, a1[1], X, 1); await mov(uA, 'consumption', loc1, a1[2], X, 3); await mov(uA, 'consumption', loc1, a1[3], X, 10);
  // Y en 2 de 4 (justo la mitad): 1 y 3 -> mediana 2
  await mov(uA, 'consumption', loc1, a1[0], Y, 1); await mov(uA, 'consumption', loc1, a1[1], Y, 3);
  // Z en 1 de 4: no llega a la mitad
  await mov(uA, 'consumption', loc1, a1[0], Z, 1);
  // W inactivo en las 4
  for (const a of a1) await mov(uA, 'consumption', loc1, a, W, 1);
  // Cmp en las 4, pero 3 compensados -> solo cuenta 1 cita
  for (let i = 0; i < 4; i++) { const m = await mov(uA, 'consumption', loc1, a1[i], Cmp, 1); if (i > 0) await mov(uA, 'reversal', loc1, a1[i], Cmp, 1, 5, m); }
  // V en la ubicación de la sucursal Norte, en las 4
  for (const a of a1) await mov(uA, 'consumption', loc2, a, V, 1);
  // P fuera del periodo (300 días) en las 4
  for (const a of a1) await mov(uA, 'consumption', loc1, a, P, 1, 300);
  // otro servicio y otro tenant
  for (const a of a2) await mov(uA, 'consumption', loc1, a, Q, 1);
  for (const a of a3) await mov(uA, 'consumption', loc1, a, X, 1); // solo 2 citas: sin sugerencia
  for (const a of aB) await mov(uB, 'consumption', locB, a, IB, 1);
  await adm('set session_replication_role=origin');
  // costos y notas nunca salen
  await adm('reset role');

  await t.test('umbral: con menos de 3 citas no hay sugerencia', async () => {
    assert.deepEqual(await call(uA, S3), []);
  });
  await t.test('regla de la mitad, mediana, suma por cita y exclusiones (dueño: ve todas las ubicaciones)', async () => {
    const r = await call(uA, S1);
    const by = Object.fromEntries(r.map((x) => [x.item_id, x]));
    assert.deepEqual(Object.keys(by).sort(), [X, Y, V].sort(), 'solo X, Y y V (Z, W, Cmp y P fuera)');
    assert.ok(r.every((x) => x.appointments === 4), 'appointments = 4 citas con consumo, igual en todas las filas');
    assert.equal(by[X].used_in, 4); assert.equal(Number(by[X].typical_quantity), 2.5, 'mediana de 1, 2, 3, 10 (la cita 2 suma 1+1)');
    assert.equal(by[Y].used_in, 2); assert.equal(Number(by[Y].typical_quantity), 2);
    assert.equal(by[V].used_in, 4);
    const used = r.map((x) => x.used_in); assert.deepEqual(used, [...used].sort((a, b) => b - a), 'orden used_in desc');
    assert.deepEqual(Object.keys(r[0]).sort(), ['appointments', 'item_id', 'typical_quantity', 'used_in'], 'sin costos, pacientes ni notas');
  });
  await t.test('periodo: con 400 días entra el insumo de hace 300 días', async () => {
    const ids = (await call(uA, S1, 400)).map((x) => x.item_id);
    assert.ok(ids.includes(P));
    assert.ok(!(await call(uA, S1, 100)).some((x) => x.item_id === P));
  });
  await t.test('alcance: quien solo ve la sucursal 1 no ve el insumo de la sucursal Norte; quien solo ve Norte solo ve el suyo', async () => {
    const r1 = await call(INV1, S1);
    assert.deepEqual(r1.map((x) => x.item_id).sort(), [X, Y].sort());
    assert.ok(r1.every((x) => x.appointments === 4));
    const r2 = await call(INV2, S1);
    assert.deepEqual(r2.map((x) => x.item_id), [V], 'sucursal Norte: solo el insumo de su ubicación');
  });
  await t.test('otro servicio, otro tenant y servicio inexistente', async () => {
    assert.deepEqual((await call(uA, S2)).map((x) => x.item_id), [Q]);
    assert.deepEqual(await call(uA, SB), [], 'servicio de otra clínica: sin filas');
    assert.deepEqual(await call(uB, S1), [], 'desde otra clínica el servicio no existe');
    assert.deepEqual((await call(uB, SB)).map((x) => x.item_id), [IB]);
    assert.deepEqual(await call(uA, U(99)), []);
    assert.deepEqual(await call(uA, null), []);
  });
  await t.test('permisos: solo inventory.consume no lee el historial (42501, igual que el RLS de movimientos); sin permisos 42501; anónimo no ejecuta', async () => {
    const ec = await quiet(() => call(CONS, S1));
    assert.equal(ec && ec.code, '42501', 'consume sin read no ve qué se consume por servicio');
    const e = await quiet(() => call(NADA, S1));
    assert.equal(e && e.code, '42501'); assert.match(e.message, /permiso/);
    const e2 = await quiet(() => call(null, S1));
    assert.ok(e2, 'anon sin acceso');
  });
  await t.test('p_days fuera de 1..400 da 22023', async () => {
    for (const d of [0, -1, 401, null]) { const e = await quiet(() => call(uA, S1, d)); assert.equal(e && e.code, '22023', 'p_days=' + d); }
    for (const d of [1, 400]) assert.ok(Array.isArray(await call(uA, S1, d)));
  });
  await t.test('es solo lectura y aplicar la migración dos veces no cambia nada', async () => {
    await adm('reset role');
    const before = (await db.query('select (select count(*) from smyl_inventory_movements)::int m, (select count(*) from smyl_inventory_movement_lines)::int l')).rows[0];
    await call(uA, S1); await db.exec('reset role');
    await db.exec(sql); await db.exec(sql);
    const after = (await db.query('select (select count(*) from smyl_inventory_movements)::int m, (select count(*) from smyl_inventory_movement_lines)::int l')).rows[0];
    assert.deepEqual(after, before);
    assert.equal((await db.query(`select count(*)::int n from pg_proc where proname='smyl_service_material_usual'`)).rows[0].n, 1);
    assert.equal((await call(uA, S1)).length, 3); await db.exec('reset role');
    const g = (await db.query(`select has_function_privilege('anon','public.smyl_service_material_usual(uuid,integer)','execute') a, has_function_privilege('authenticated','public.smyl_service_material_usual(uuid,integer)','execute') u`)).rows[0];
    assert.deepEqual(g, { a: false, u: true });
  });
  await t.test('el centinela reconoce la función y falla sin ella', async () => {
    await adm('reset role');
    const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
    let s = SENTINELAS['20270129100000'] && SENTINELAS['20270129100000'].sentinel;
    assert.ok(s, 'hay centinela');
    if (MUTATE === 'sentinel_flojo') s = "select true as ok";
    assert.equal((await db.query(s)).rows[0].ok, true);
    await db.exec('drop function public.smyl_service_material_usual(uuid, integer)');
    assert.equal((await db.query(s)).rows[0].ok, false);
  });
});
