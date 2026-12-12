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

test('inventario simple: «cómo se usa» (usage_mode) es aditivo, idempotente y validado en el servidor', { skip: !PGlite && 'Instala @electric-sql/pglite o define SMYL_PGLITE_DIR para correr esta suite.' }, async (t) => {
  const db = new PGlite(); t.after(() => db.close());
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
  const base = ['20261012300000_smyl_dental_inventory.sql', '20261012310000_smyl_dental_inventory_actions.sql', '20261012320000_smyl_dental_inventory_hardening.sql', '20261015010000_smyl_inventory_costing_v1.sql', '20261114120000_smyl_inventory_role_permissions.sql', '20261114140000_smyl_inventory_item_costs.sql', '20261118140000_smyl_branch_scope.sql', '20261119100000_smyl_inventory_procurement.sql'];
  for (const m of base) { try { await exec(await read('supabase/migrations/' + m)); } catch (e) { throw new Error(m + ': ' + e.message, { cause: e }); } }

  const A = uuid(), clerk = uuid(), mgr = uuid(), roleClerk = uuid(), roleMgr = uuid(), b1 = uuid(), old = uuid();
  await q('insert into auth.users(id) values($1),($2),($3)', [A, clerk, mgr]);
  await q("insert into camila_tenants(id,nombre) values($1,'Clínica A')", [A]);
  await q('insert into camila_usuarios(id,tenant_id) values($1,$3),($2,$3)', [clerk, mgr, A]);
  await q("insert into smyl_roles(id,tenant_id,code,name) values($1,$3,'clerk','Lector'),($2,$3,'mgr','Gestor')", [roleClerk, roleMgr, A]);
  await q('insert into smyl_member_roles(tenant_id,user_id,role_id) values($1,$2,$3),($1,$4,$5)', [A, clerk, roleClerk, mgr, roleMgr]);
  await q("insert into smyl_role_permissions(tenant_id,role_id,permission_key) values($1,$2,'inventory.read'),($1,$3,'inventory.read'),($1,$3,'inventory.manage'),($1,$3,'inventory.adjust')", [A, roleClerk, roleMgr]);
  await q("insert into smyl_branches(id,tenant_id,name) values($1,$2,'Centro')", [b1, A]);
  await q('insert into smyl_member_branches(tenant_id,user_id,branch_id) values($1,$2,$3)', [A, mgr, b1]);
  const loc = (await q('select id from smyl_inventory_locations where branch_id=$1', [b1])).rows[0].id;
  // Un producto que ya existía ANTES de la migración nueva.
  await q("insert into smyl_inventory_items(id,tenant_id,sku,name,unit,track_lot,reference_cost) values($1,$2,'G','Guantes','pieza',false,2)", [old, A]);

  const migration = await read('supabase/migrations/20270203120000_smyl_inventory_usage_mode.sql');
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20270203120000'].sentinel)).rows[0].ok, false, 'antes de aplicarla el centinela no da falso positivo');
  await exec(migration); await exec(migration);
  assert.equal((await q(SENTINELAS['20270203120000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada (dos veces sin error)');

  const as = async (user) => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub',$1,false)", [user]); await exec('set role authenticated'); };
  const item = (extra = {}) => JSON.stringify({ sku: 'S-' + uuid().slice(0, 6), name: 'Producto ' + uuid().slice(0, 4), category: 'material', unit: 'pieza', track_lot: false, ...extra });
  const setup = (extra = {}) => JSON.stringify({ location_id: loc, quantity: null, minimum: 0, target: 0, ...extra });

  await t.test('los productos que ya existían quedan como «se gasta completo» y no cambian sus datos', async () => {
    await exec('reset role');
    const row = (await q('select usage_mode, name, unit, reference_cost from smyl_inventory_items where id=$1', [old])).rows[0];
    assert.deepEqual([row.usage_mode, row.name, row.unit, Number(row.reference_cost)], ['piece', 'Guantes', 'pieza', 2]);
  });
  await t.test('crear sin usage_mode se comporta como antes (importación y llamadas anteriores)', async () => {
    await as(mgr); const id = uuid();
    await q('select smyl_create_inventory_item($1,$2::jsonb,$3::jsonb)', [id, item(), setup()]);
    assert.equal((await q('select usage_mode from smyl_inventory_items where id=$1', [id])).rows[0].usage_mode, 'piece');
  });
  await t.test('crea un envase con existencia y aviso, y un instrumental', async () => {
    await as(mgr); const id = uuid(), tool = uuid();
    await q('select smyl_create_inventory_item($1,$2::jsonb,$3::jsonb)', [id, item({ name: 'Resina A2', unit: 'envase', usage_mode: 'container' }), setup({ quantity: 4, minimum: 2, target: 4 })]);
    await q('select smyl_create_inventory_item($1,$2::jsonb,$3::jsonb)', [tool, item({ name: 'Fresa', usage_mode: 'tool' }), setup()]);
    await exec('reset role');
    assert.equal((await q('select usage_mode, unit from smyl_inventory_items where id=$1', [id])).rows[0].usage_mode, 'container');
    assert.equal(Number((await q('select coalesce(sum(quantity),0) n from smyl_inventory_movement_lines where item_id=$1', [id])).rows[0].n), 4, 'la existencia inicial quedó registrada');
    assert.equal((await q('select usage_mode from smyl_inventory_items where id=$1', [tool])).rows[0].usage_mode, 'tool');
    assert.equal(Number((await q('select minimum_quantity m from smyl_inventory_reorder_levels where item_id=$1', [id])).rows[0].m), 2);
  });
  await t.test('un valor inválido se rechaza en el servidor (la base de datos y la función)', async () => {
    await as(mgr);
    await assert.rejects(q('select smyl_create_inventory_item($1,$2::jsonb,$3::jsonb)', [uuid(), item({ usage_mode: 'gramos' }), setup()]), /cómo se usa/);
    await exec('reset role');
    await assert.rejects(q("update smyl_inventory_items set usage_mode='otro' where id=$1", [old]), /usage_mode_check|check/i);
  });
  await t.test('sin permiso de gestión no se puede crear y reintentar el mismo id no duplica', async () => {
    await as(clerk);
    await assert.rejects(q('select smyl_create_inventory_item($1,$2::jsonb,$3::jsonb)', [uuid(), item({ usage_mode: 'container' }), setup()]), { code: '42501' });
    await as(mgr); const id = uuid(), payload = item({ name: 'Adhesivo', unit: 'envase', usage_mode: 'container' });
    await q('select smyl_create_inventory_item($1,$2::jsonb,$3::jsonb)', [id, payload, setup()]);
    await q('select smyl_create_inventory_item($1,$2::jsonb,$3::jsonb)', [id, payload, setup()]);
    await exec('reset role');
    assert.equal(Number((await q('select count(*) n from smyl_inventory_items where id=$1', [id])).rows[0].n), 1);
  });
  await t.test('quien gestiona puede cambiar el modo de uso de un producto existente', async () => {
    await as(mgr);
    await q("update smyl_inventory_items set usage_mode='container' where id=$1", [old]);
    await exec('reset role');
    assert.equal((await q('select usage_mode from smyl_inventory_items where id=$1', [old])).rows[0].usage_mode, 'container');
  });
});
