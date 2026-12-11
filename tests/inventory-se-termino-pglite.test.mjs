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
const S = createRequire(import.meta.url)('../smyl-inventory-simple.js');

// «Se terminó» / «Ya no hay más» reutilizan smyl_post_inventory_movement: aquí se comprueban sus permisos y reglas en el servidor.
test('inventario simple: «Se terminó» y «Ya no hay más» respetan permisos y existencias en el servidor', { skip: !PGlite && 'Instala @electric-sql/pglite o define SMYL_PGLITE_DIR para correr esta suite.' }, async (t) => {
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
  const base = ['20261012300000_smyl_dental_inventory.sql', '20261012310000_smyl_dental_inventory_actions.sql', '20261012320000_smyl_dental_inventory_hardening.sql', '20261015010000_smyl_inventory_costing_v1.sql', '20261114120000_smyl_inventory_role_permissions.sql', '20261114140000_smyl_inventory_item_costs.sql', '20261118140000_smyl_branch_scope.sql', '20261119100000_smyl_inventory_procurement.sql', '20270203120000_smyl_inventory_usage_mode.sql'];
  for (const m of base) { try { await exec(await read('supabase/migrations/' + m)); } catch (e) { throw new Error(m + ': ' + e.message, { cause: e }); } }

  const A = uuid(), consumer = uuid(), mgr = uuid(), roleC = uuid(), roleM = uuid(), b1 = uuid(), resin = uuid(), traced = uuid();
  await q('insert into auth.users(id) values($1),($2),($3)', [A, consumer, mgr]);
  await q("insert into camila_tenants(id,nombre) values($1,'Clínica A')", [A]);
  await q('insert into camila_usuarios(id,tenant_id) values($1,$3),($2,$3)', [consumer, mgr, A]);
  await q("insert into smyl_roles(id,tenant_id,code,name) values($1,$3,'cons','Asistente'),($2,$3,'mgr','Gestor')", [roleC, roleM, A]);
  await q('insert into smyl_member_roles(tenant_id,user_id,role_id) values($1,$2,$3),($1,$4,$5)', [A, consumer, roleC, mgr, roleM]);
  await q("insert into smyl_role_permissions(tenant_id,role_id,permission_key) values($1,$2,'inventory.read'),($1,$2,'inventory.consume'),($1,$3,'inventory.read'),($1,$3,'inventory.manage'),($1,$3,'inventory.adjust')", [A, roleC, roleM]);
  await q("insert into smyl_branches(id,tenant_id,name) values($1,$2,'Centro')", [b1, A]);
  await q('insert into smyl_member_branches(tenant_id,user_id,branch_id) values($1,$2,$3),($1,$4,$3)', [A, consumer, b1, mgr]);
  const loc = (await q('select id from smyl_inventory_locations where branch_id=$1', [b1])).rows[0].id;
  const balance = async (item) => { await exec('reset role'); return Number((await q('select smyl_inventory_balance($1,$2,$3,null) n', [A, loc, item])).rows[0].n); };
  const as = async (user) => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub',$1,false)", [user]); await exec('set role authenticated'); };
  const lines = (item, quantity = 1) => JSON.stringify([{ item_id: item, lot_id: null, quantity, unit_cost: null }]);
  const post = (type, item, reason, quantity = 1, patient = null) => q('select smyl_post_inventory_movement($1,$2,$3,$4,null,$5,null,null,$6,$7::jsonb) id',
    [uuid(), uuid(), type, loc, patient, reason, lines(item, quantity)]);

  await as(mgr);
  const mk = (id, extra) => q('select smyl_create_inventory_item($1,$2::jsonb,$3::jsonb)', [id, JSON.stringify({ sku: 'S-' + id.slice(0, 6), name: 'P ' + id.slice(0, 4), category: 'material', unit: 'envase', usage_mode: 'container', track_lot: false, ...extra }), JSON.stringify({ location_id: loc, quantity: 3, minimum: 1, target: 2 })]);
  await mk(resin, {}); await mk(traced, { requires_patient_trace: true, track_lot: true });

  await t.test('quien solo puede consumir registra «Se terminó» (un envase, sin paciente) y baja la existencia', async () => {
    await as(consumer);
    await post('consumption', resin, S.FINISH_REASON);
    assert.equal(await balance(resin), 2);
    await exec('reset role');
    const m = (await q("select movement_type, reason, patient_id from smyl_inventory_movements where reason=$1 order by occurred_at desc limit 1", [S.FINISH_REASON])).rows[0];
    assert.deepEqual([m.movement_type, m.reason, m.patient_id], ['consumption', 'Se terminó un envase', null], 'el evento queda identificable por su motivo');
  });
  await t.test('quien solo puede consumir NO puede dejar en cero (ajuste de salida) ni registrar mermas', async () => {
    await as(consumer);
    await assert.rejects(post('adjustment_out', resin, S.DEPLETED_REASON, 2), { code: '42501' });
    await assert.rejects(post('waste', resin, 'Se cayó'), { code: '42501' });
    assert.equal(await balance(resin), 2);
  });
  await t.test('no se puede terminar más de lo que hay registrado', async () => {
    await as(consumer);
    await assert.rejects(post('consumption', resin, S.FINISH_REASON, 5), /Existencia insuficiente/);
    assert.equal(await balance(resin), 2);
  });
  await t.test('quien gestiona y ajusta puede dejarlo en cero con «Se agotó»', async () => {
    await as(mgr);
    await post('adjustment_out', resin, S.DEPLETED_REASON, 2);
    assert.equal(await balance(resin), 0);
    await as(consumer);
    await assert.rejects(post('consumption', resin, S.FINISH_REASON, 1), /Existencia insuficiente/, 'sin existencia ya no se puede terminar otro');
  });
  await t.test('un producto con trazabilidad por paciente no se termina sin paciente (el servidor lo exige)', async () => {
    await as(consumer);
    await assert.rejects(post('consumption', traced, S.FINISH_REASON), /lote|trazabilidad/i);
  });
});
