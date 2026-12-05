import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { randomUUID as uuid } from 'node:crypto';

const require = createRequire(path.resolve(process.env.SMYL_PGLITE_DIR || (existsSync('node_modules/@electric-sql/pglite') ? '.' : '../.tmp/inventory-tools'), 'loader.cjs'));
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) { if (process.env.SMYL_REQUIRE_PGLITE === '1') throw e; }
const read = (f) => readFile(new URL('../' + f, import.meta.url), 'utf8');

test('inventario: costos por permiso, alcance por sucursal y conteo sin renglones repetidos', { skip: !PGlite }, async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const q = (sql, args = []) => db.query(sql, args), exec = (sql) => db.exec(sql);
  await exec(await read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await exec(`
    alter table smyl_branches add column active boolean default true, add column created_by uuid, add column created_at timestamptz default now(), add column is_default boolean default false;
    alter table smyl_roles add column system_role boolean default false;
    alter table smyl_appointments add constraint app_tenant_id unique(tenant_id,id), add column service_id uuid;
    create table smyl_rooms(id uuid primary key default gen_random_uuid(),tenant_id uuid,branch_id uuid,name text,active boolean default true,unique(tenant_id,id));
    create table smyl_services(id uuid primary key default gen_random_uuid(),tenant_id uuid,name text,active boolean default true,reference_price numeric,unique(tenant_id,id));
    create function smyl_touch_updated_at() returns trigger language plpgsql as $$begin new.updated_at=now();return new;end$$;
  `);
  const migrations = ['20261012300000_smyl_dental_inventory.sql', '20261012310000_smyl_dental_inventory_actions.sql', '20261012320000_smyl_dental_inventory_hardening.sql', '20261015010000_smyl_inventory_costing_v1.sql', '20261114120000_smyl_inventory_role_permissions.sql', '20261114140000_smyl_inventory_item_costs.sql', '20261118140000_smyl_branch_scope.sql', '20261119100000_smyl_inventory_procurement.sql', '20261203200000_smyl_inventory_accuracy.sql', '20261119150000_smyl_inventory_purchasing_policy.sql', '20261211100000_smyl_inventory_costs_scope.sql'];
  for (const m of migrations) { try { await exec(await read('supabase/migrations/' + m)); } catch (e) { throw new Error(m + ': ' + e.message, { cause: e }); } }

  const A = uuid(), clerk = uuid(), finance = uuid(), roleClerk = uuid(), roleFin = uuid(), b1 = uuid(), b2 = uuid(), patient = uuid(), item = uuid(), appt1 = uuid(), appt2 = uuid();
  await q('insert into auth.users(id) values($1),($2),($3)', [A, clerk, finance]);
  await q("insert into camila_tenants(id,nombre) values($1,'Clínica A')", [A]);
  await q('insert into camila_usuarios(id,tenant_id) values($1,$2),($3,$2)', [clerk, A, finance]);
  await q("insert into smyl_branches(id,tenant_id,name) values($1,$3,'Centro'),($2,$3,'Norte')", [b1, b2, A]);
  await q("insert into smyl_roles(id,tenant_id,code,name) values($1,$3,'clerk','Almacén'),($2,$3,'fin','Finanzas')", [roleClerk, roleFin, A]);
  await q('insert into smyl_member_roles(tenant_id,user_id,role_id) values($1,$2,$3),($1,$4,$5)', [A, clerk, roleClerk, finance, roleFin]);
  await q("insert into smyl_role_permissions(tenant_id,role_id,permission_key) values($1,$2,'inventory.read'),($1,$2,'inventory.consume'),($1,$3,'inventory.read'),($1,$3,'inventory.costs')", [A, roleClerk, roleFin]);
  await q('insert into smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values($1,$2,$3,true),($1,$4,$3,true)', [A, clerk, b1, finance]);
  const locs = (await q('select id,branch_id from smyl_inventory_locations')).rows;
  const L1 = locs.find((x) => x.branch_id === b1).id, L2 = locs.find((x) => x.branch_id === b2).id;
  await q("insert into smyl_inventory_items(id,tenant_id,sku,name,unit,track_lot,track_expiry,track_serial,reference_cost) values($1,$2,'GU','Guantes','pieza',false,false,false,2)", [item, A]);
  await q('insert into camila_pacientes(id,tenant_id,nombre) values($1,$2,$3)', [patient, A, 'Paciente Ficticio']);
  await q('insert into smyl_appointments(id,tenant_id,patient_id,branch_id) values($1,$3,$4,$5),($2,$3,$4,$6)', [appt1, appt2, A, patient, b1, b2]);
  const as = async (user) => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub',$1,false)", [user]); await exec('set role authenticated'); };
  const admin = async (sql, args = []) => { await exec('reset role'); try { return await q(sql, args); } finally { await exec('set role authenticated'); } };
  const post = (type, src, dst, lines, extra = {}) => q('select smyl_post_inventory_movement($1,$2,$3,$4,$5,$6,$7,null,$8,$9::jsonb,now()) id', [extra.id || uuid(), extra.key || uuid(), type, src, dst, extra.patient || null, extra.appt || null, 'prueba', JSON.stringify(lines)]);
  const balance = async (loc) => Number((await admin('select public.smyl_inventory_balance($1,$2,$3,$4) b', [A, loc, item, null])).rows[0].b);

  await as(A);
  await post('adjustment_in', null, L1, [{ item_id: item, quantity: 10, unit_cost: 2 }]);
  await post('adjustment_in', null, L2, [{ item_id: item, quantity: 7, unit_cost: 2 }]);
  await post('consumption', L1, null, [{ item_id: item, quantity: 1 }], { patient, appt: appt1 });
  await post('consumption', L2, null, [{ item_id: item, quantity: 1 }], { patient, appt: appt2 });
  await post('transfer', L2, L1, [{ item_id: item, quantity: 2 }]);

  await t.test('el permiso de costos existe y se siembra a los roles de inventario y finanzas', async () => {
    await admin("insert into smyl_role_permissions(tenant_id,role_id,permission_key) values($1,$2,'inventory.costs') on conflict do nothing", [A, roleFin]);
    const r = uuid();
    await admin("insert into smyl_roles(id,tenant_id,code,name,system_role) values($1,$2,'finanzas','Finanzas',true)", [r, A]);
    const seeded = (await admin("select permission_key from smyl_role_permissions where role_id=$1", [r])).rows.map((x) => x.permission_key);
    assert.ok(seeded.includes('inventory.costs'), 'finanzas nuevo recibe inventory.costs');
    const r2 = uuid();
    await admin("insert into smyl_roles(id,tenant_id,code,name,system_role) values($1,$2,'recepcion','Recepción',true)", [r2, A]);
    assert.equal((await admin("select count(*)::int n from smyl_role_permissions where role_id=$1 and permission_key='inventory.costs'", [r2])).rows[0].n, 0, 'recepción no recibe costos');
  });

  await t.test('una cuenta de una sola sucursal solo ve su sucursal (lectura directa, existencias e historial)', async () => {
    await as(clerk);
    assert.deepEqual((await q('select distinct branch_id from smyl_inventory_locations')).rows.map((x) => x.branch_id), [b1]);
    const mv = (await q('select source_location_id s,destination_location_id d from smyl_inventory_movements')).rows;
    assert.ok(mv.length > 0 && mv.every((m) => m.s === L1 || m.d === L1 || m.s === null && m.d === L1), 'solo movimientos que tocan su ubicación');
    assert.ok(!mv.some((m) => m.s === L2 && m.d === null), 'no ve el consumo de la otra sucursal');
    assert.ok(mv.some((m) => m.s === L2 && m.d === L1), 've el traslado hacia su sucursal');
    const lines = (await q('select count(*)::int n from smyl_inventory_movement_lines')).rows[0].n;
    assert.equal(lines, mv.length, 'una línea por movimiento visible');
    const snap = (await q('select distinct location_id from smyl_inventory_snapshot()')).rows.map((x) => x.location_id);
    assert.deepEqual(snap, [L1]);
    const page = (await q('select id,source_location_id s,destination_location_id d from smyl_inventory_movements_page()')).rows;
    assert.equal(page.length, mv.length);
    assert.ok(!page.some((m) => m.s === L2 && m.d === null));
    assert.equal((await q('select * from smyl_inventory_movements_page(null,null,$1)', [L2])).rows.length, 1, 'filtrar por la otra sucursal solo deja el traslado visible');
  });

  await t.test('la cuenta central (branches.all) ve toda la clínica', async () => {
    await as(A);
    assert.equal((await q('select count(distinct location_id)::int n from smyl_inventory_snapshot()')).rows[0].n, 2);
    assert.equal((await q('select count(*)::int n from smyl_inventory_movements')).rows[0].n, 5);
  });

  await t.test('el costo del material de la cita exige inventory.costs y la sucursal de la cita', async () => {
    await as(clerk);
    const own = (await q('select quantity,unit_cost,cost_hidden from smyl_inventory_appointment_material_detail($1)', [appt1])).rows;
    assert.equal(own.length, 1);
    assert.equal(own[0].unit_cost, null);
    assert.equal(own[0].cost_hidden, true);
    assert.equal((await q('select * from smyl_inventory_appointment_material_detail($1)', [appt2])).rows.length, 0, 'cita de otra sucursal: sin filas');
    assert.equal((await q('select * from smyl_inventory_appointment_material($1)', [[appt1, appt2]])).rows.length, 1, 'el resumen solo incluye su sucursal');
    await as(finance);
    const withCost = (await q('select unit_cost,cost_hidden from smyl_inventory_appointment_material_detail($1)', [appt1])).rows;
    assert.equal(Number(withCost[0].unit_cost), 2);
    assert.equal(withCost[0].cost_hidden, false);
  });

  await t.test('conteo: renglones repetidos se rechazan sin tocar el saldo', async () => {
    await as(A);
    const before = await balance(L1);
    const id = uuid(), key = uuid();
    let failure = null;
    try { await q('select smyl_post_inventory_count($1,$2,$3,$4::jsonb) r', [id, key, L1, JSON.stringify([{ item_id: item, counted: before + 1, expected: before }, { item_id: item, counted: before + 1, expected: before }])]); } catch (e) { failure = e; }
    assert.ok(failure, 'debe rechazar');
    assert.match(failure.message, /repetidos/);
    assert.equal(await balance(L1), before, 'el saldo no cambia');
  });

  await t.test('conteo: un renglón por producto aplica una sola vez, repetir la clave devuelve lo mismo y otra carga con la misma clave se rechaza', async () => {
    await as(A);
    const before = await balance(L1);
    const id = uuid(), key = uuid(), lines = [{ item_id: item, counted: before + 1, expected: before }];
    const first = (await q('select smyl_post_inventory_count($1,$2,$3,$4::jsonb) r', [id, key, L1, JSON.stringify(lines)])).rows[0].r;
    assert.equal(first.replayed, false);
    assert.equal(await balance(L1), before + 1);
    const again = (await q('select smyl_post_inventory_count($1,$2,$3,$4::jsonb) r', [id, key, L1, JSON.stringify(lines)])).rows[0].r;
    assert.equal(again.replayed, true);
    assert.equal(await balance(L1), before + 1, 'la repetición no vuelve a aplicar');
    let failure = null;
    try { await q('select smyl_post_inventory_count($1,$2,$3,$4::jsonb) r', [uuid(), key, L1, JSON.stringify([{ item_id: item, counted: before + 5, expected: before + 1 }])]); } catch (e) { failure = e; }
    assert.ok(failure && /otro conteo/.test(failure.message), 'misma clave con otra carga: rechazada');
  });

  await t.test('conteo: una cuenta de otra sucursal no puede contar esa ubicación', async () => {
    await admin("insert into smyl_role_permissions(tenant_id,role_id,permission_key) values($1,$2,'inventory.manage'),($1,$2,'inventory.adjust') on conflict do nothing", [A, roleClerk]);
    await as(clerk);
    let failure = null;
    try { await q('select smyl_post_inventory_count($1,$2,$3,$4::jsonb) r', [uuid(), uuid(), L2, JSON.stringify([{ item_id: item, counted: 1, expected: 4 }])]); } catch (e) { failure = e; }
    assert.ok(failure && /acceso a la sucursal/.test(failure.message));
  });
});
