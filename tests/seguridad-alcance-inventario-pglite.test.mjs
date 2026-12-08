// Alcance por sucursal en Inventario y tablero ejecutivo (CR-05): lotes, últimos movimientos, consumo, costos y cifras del tablero.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bootFullSchema, pglitePath } from './helpers/full-schema-pglite.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const migration = read('supabase/migrations/20261229120000_smyl_alcance_inventario_dashboard.sql');

test('la migración filtra las RPC de inventario y el tablero', () => {
  for (const f of ['smyl_inventory_lot_stock', 'smyl_inventory_last_movements', 'smyl_inventory_consumption_report', 'smyl_inventory_consumption_totals', 'smyl_executive_dashboard']) assert.match(migration, new RegExp('FUNCTION public\\.' + f));
  assert.match(migration, /inventory\.costs/);
  assert.doesNotMatch(migration, /p_branch_id is null or/);
  assert.match(read('supabase/functions/_shared/migration-sentinels.mjs'), /'20261229120000'/);
});

const U = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const ids = { uA: U(1), inv1: U(13), inv2: U(14), doc1: U(15), fin1: U(16) };
const P = { p1: '10000000-0000-4000-8000-000000000001', p2: '10000000-0000-4000-8000-000000000002' };

test('PostgreSQL: cada sucursal ve solo su inventario, consumo y tablero; sin inventory.costs no hay costo', { skip: pglitePath ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
  const db = await bootFullSchema();
  t.after(() => db.close());
  const adm = async (s, a) => { await db.exec('reset role'); return db.query(s, a); };
  const as = async (u) => { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [u || '']); await db.exec('set role ' + (u ? 'authenticated' : 'anon')); };
  const rows = async (u, s) => { await as(u); return (await db.query(s)).rows; };
  const { uA } = ids;
  const keys = ['inv1', 'inv2', 'doc1', 'fin1'];

  await adm(`insert into auth.users(id,email,raw_user_meta_data) values ('${uA}','a@a.test','{"nombre":"Clinica A"}')`);
  await adm('alter table auth.users disable trigger camila_on_auth_user_created');
  for (const k of keys) await adm(`insert into auth.users(id,email) values ('${ids[k]}','${k}@x.test')`);
  await adm('alter table auth.users enable trigger camila_on_auth_user_created');
  for (const k of keys) await adm(`insert into camila_usuarios(id,tenant_id,rol,nombre,email,activo) values ('${ids[k]}','${uA}','staff','${k}','${k}@x.test',true)`);
  const b1 = (await adm(`select id from smyl_branches where tenant_id='${uA}' and is_default`)).rows[0].id;
  await as(uA);
  const b2 = (await db.query(`insert into smyl_branches(tenant_id,name,active) values ('${uA}','Norte',true) returning id`)).rows[0].id;
  const role = async (c) => (await adm(`select id from smyl_roles where code='${c}' and tenant_id='${uA}'`)).rows[0].id;
  for (const [u, c] of [['inv1', 'inventario'], ['inv2', 'inventario'], ['doc1', 'odontologo'], ['fin1', 'finanzas']]) { await as(uA); await db.query(`select smyl_set_member_role('${ids[u]}','${await role(c)}')`); }
  await adm(`delete from smyl_member_branches where tenant_id='${uA}' and user_id <> '${uA}'`);
  await adm(`insert into smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values ('${uA}','${ids.inv1}','${b1}',true),('${uA}','${ids.doc1}','${b1}',true),('${uA}','${ids.fin1}','${b1}',true),('${uA}','${ids.inv2}','${b2}',true)`);
  await adm(`insert into camila_pacientes(id,tenant_id,nombre,branch_id) values ('${P.p1}','${uA}','Paciente 1','${b1}'),('${P.p2}','${uA}','Paciente 2 Norte','${b2}')`);
  await as(uA);
  await db.query(`select (smyl_post_charge(gen_random_uuid(),gen_random_uuid(),'${P.p1}','${b1}',null,null,null,'Limpieza P1',1,1500,0,0,null)).id`);
  await db.query(`select (smyl_post_charge(gen_random_uuid(),gen_random_uuid(),'${P.p2}','${b2}',null,null,null,'Ortodoncia P2',1,98000,0,0,null)).id`);

  await adm('set session_replication_role=replica');
  const loc1 = (await adm(`insert into smyl_inventory_locations(tenant_id,branch_id,name) values ('${uA}','${b1}','Almacén 1') returning id`)).rows[0].id;
  const loc2 = (await adm(`insert into smyl_inventory_locations(tenant_id,branch_id,name) values ('${uA}','${b2}','Almacén Norte') returning id`)).rows[0].id;
  const item = (await adm(`insert into smyl_inventory_items(tenant_id,sku,name,unit) values ('${uA}','S1','Guantes','pza') returning id`)).rows[0].id;
  const mov = async (type, src, dst, qty, cost) => {
    const m = (await adm(`insert into smyl_inventory_movements(id,tenant_id,idempotency_key,movement_type,source_location_id,destination_location_id,reason,created_by) values (gen_random_uuid(),'${uA}',gen_random_uuid(),'${type}',${src ? `'${src}'` : 'null'},${dst ? `'${dst}'` : 'null'},'prueba','${uA}') returning id`)).rows[0].id;
    await adm(`insert into smyl_inventory_movement_lines(tenant_id,movement_id,item_id,quantity,unit_cost) values ('${uA}','${m}','${item}',${qty},${cost})`);
  };
  await mov('receipt', null, loc1, 10, 5);
  await mov('receipt', null, loc2, 20, 7);
  await mov('consumption', loc1, null, 2, 5);
  await mov('consumption', loc2, null, 3, 7);
  await adm('set session_replication_role=origin');

  const stock = async (u) => (await rows(u, `select location_id from smyl_inventory_lot_stock(null)`)).map((r) => r.location_id);
  // lot_stock mira lotes: sin lote las filas con lot_id nulo siguen agrupándose por ubicación
  assert.deepEqual([...new Set(await stock(ids.inv1))], [loc1]);
  assert.deepEqual([...new Set(await stock(ids.inv2))], [loc2]);
  assert.deepEqual([...new Set(await stock(uA))].sort(), [loc1, loc2].sort());
  assert.deepEqual((await rows(ids.inv1, `select location_id from smyl_inventory_lot_stock('${loc2}')`)), []);

  const last = async (u) => [...new Set((await rows(u, `select location_id from smyl_inventory_last_movements(null)`)).map((r) => r.location_id))];
  assert.deepEqual(await last(ids.inv1), [loc1]);
  assert.deepEqual(await last(ids.inv2), [loc2]);
  assert.deepEqual((await rows(ids.inv1, `select * from smyl_inventory_last_movements('${loc2}')`)), []);

  const period = `current_date - 1, current_date + 1`;
  const rep1 = await rows(ids.inv1, `select quantity, cost from smyl_inventory_consumption_report(${period})`);
  assert.equal(rep1.length, 1);
  assert.equal(Number(rep1[0].quantity), 2);
  assert.equal(Number(rep1[0].cost), 10); // inventario tiene inventory.costs
  const rep2 = await rows(ids.inv2, `select quantity from smyl_inventory_consumption_report(${period})`);
  assert.deepEqual(rep2.map((r) => Number(r.quantity)), [3]);
  assert.equal((await rows(uA, `select quantity from smyl_inventory_consumption_report(${period})`)).length, 1); // mismo item/profesional/servicio se agrega
  assert.equal(Number((await rows(uA, `select sum(quantity) q from smyl_inventory_consumption_report(${period})`))[0].q), 5);
  assert.equal(Number((await rows(ids.inv1, `select coalesce(sum(movements),0) m from smyl_inventory_consumption_totals(${period})`))[0].m), 1);

  // Sin inventory.costs: el costo no se entrega y la cantidad queda como "sin costo"
  const repDoc = await rows(ids.doc1, `select quantity, cost, uncosted_quantity from smyl_inventory_consumption_report(${period})`);
  assert.equal(repDoc.length, 1);
  assert.equal(repDoc[0].cost, null);
  assert.equal(Number(repDoc[0].uncosted_quantity), 2);

  // Tablero: finanzas de la sucursal 1 no suma la sucursal 2 ni puede pedirla
  const dash = async (u, br) => (await rows(u, `select smyl_executive_dashboard(current_date - 1, current_date + 1, ${br ? `'${br}'` : 'null'}) d`))[0].d;
  assert.equal(Number((await dash(ids.fin1)).metrics.billed), 1500);
  assert.equal(Number((await dash(uA)).metrics.billed), 99500);
  assert.equal(Number((await dash(uA, b2)).metrics.billed), 98000);
  await as(ids.fin1);
  await assert.rejects(db.query(`select smyl_executive_dashboard(current_date - 1, current_date + 1, '${b2}')`), /acceso a esa sucursal/);
});
