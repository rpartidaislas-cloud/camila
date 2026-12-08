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

test('inventario: conteo atómico, vencidos, series, material por cita, historial, controles e importación', { skip: !PGlite }, async (t) => {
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
  const migrations = ['20261012300000_smyl_dental_inventory.sql', '20261012310000_smyl_dental_inventory_actions.sql', '20261012320000_smyl_dental_inventory_hardening.sql', '20261015010000_smyl_inventory_costing_v1.sql', '20261114120000_smyl_inventory_role_permissions.sql', '20261114140000_smyl_inventory_item_costs.sql', '20261118140000_smyl_branch_scope.sql', '20261119100000_smyl_inventory_procurement.sql', '20261203200000_smyl_inventory_accuracy.sql'];
  for (const m of migrations) { try { await exec(await read('supabase/migrations/' + m)); } catch (e) { throw new Error(m + ': ' + e.message, { cause: e }); } }

  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await db.query(SENTINELAS['20261203200000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');

  const A = uuid(), B = uuid(), clerk = uuid(), roleClerk = uuid(), b1 = uuid(), b2 = uuid(), sup = uuid(), patient = uuid();
  const iPlain = uuid(), iLot = uuid(), iSerial = uuid(), iOther = uuid(), appt = uuid(), appt2 = uuid();
  await q('insert into auth.users(id) values($1),($2),($3)', [A, B, clerk]);
  await q("insert into camila_tenants(id,nombre) values($1,'Clínica A'),($2,'Clínica B')", [A, B]);
  await q('insert into camila_usuarios(id,tenant_id) values($1,$2)', [clerk, A]);
  await q("insert into smyl_roles(id,tenant_id,code,name) values($1,$2,'clerk','Recepción')", [roleClerk, A]);
  await q('insert into smyl_member_roles(tenant_id,user_id,role_id) values($1,$2,$3)', [A, clerk, roleClerk]);
  await q("insert into smyl_role_permissions(tenant_id,role_id,permission_key) values($1,$2,'inventory.read'),($1,$2,'inventory.consume')", [A, roleClerk]);
  await q("insert into smyl_branches(id,tenant_id,name) values($1,$3,'Centro'),($2,$4,'Otra')", [b1, b2, A, B]);
  const locs = (await q('select id,branch_id from smyl_inventory_locations')).rows;
  const L = locs.find((x) => x.branch_id === b1).id, LB = locs.find((x) => x.branch_id === b2).id;
  await q("insert into smyl_inventory_suppliers(id,tenant_id,name) values($1,$2,'Dental Uno')", [sup, A]);
  await q(`insert into smyl_inventory_items(id,tenant_id,sku,name,unit,track_lot,track_expiry,track_serial,reference_cost) values
    ($1,$5,'PL','Guantes','pieza',false,false,false,2),($2,$5,'LT','Resina','jeringa',true,true,false,150),
    ($3,$5,'SR','Implante','pieza',true,false,true,900),($4,$6,'OT','Ajeno','pieza',false,false,false,3)`, [iPlain, iLot, iSerial, iOther, A, B]);
  await q('insert into camila_pacientes(id,tenant_id,nombre) values($1,$2,$3)', [patient, A, 'Paciente Ficticio']);
  await q('insert into smyl_appointments(id,tenant_id,patient_id,branch_id) values($1,$3,$4,$5),($2,$3,$4,$5)', [appt, appt2, A, patient, b1]);
  const as = async (user) => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub',$1,false)", [user]); await exec('set role authenticated'); };
  const admin = async (sql, args = []) => { await exec('reset role'); try { return await q(sql, args); } finally { await exec('set role authenticated'); } };
  const post = (type, src, dst, lines, extra = {}) => q('select smyl_post_inventory_movement($1,$2,$3,$4,$5,$6,$7,null,$8,$9::jsonb,now()) id', [extra.id || uuid(), extra.key || uuid(), type, src, dst, extra.patient || null, extra.appointment || null, extra.reason || 'Prueba', JSON.stringify(lines)]);
  const balance = async (loc, item, lot = null) => Number((await admin('select public.smyl_inventory_balance($1,$2,$3,$4) b', [A, loc, item, lot])).rows[0].b);

  await as(A);
  await admin("insert into smyl_inventory_lots(id,tenant_id,item_id,lot_code,expires_on) values($1,$2,$3,'VIEJO',current_date-5),($4,$2,$3,'VIGENTE',current_date+200)", [uuid(), A, iLot, uuid()]);
  const lots = (await q("select id,lot_code from smyl_inventory_lots where item_id=$1", [iLot])).rows;
  const lotOld = lots.find((x) => x.lot_code === 'VIEJO').id, lotNew = lots.find((x) => x.lot_code === 'VIGENTE').id;

  await t.test('existencia utilizable: el lote vencido no cuenta para el mínimo', async () => {
    await post('adjustment_in', null, L, [{ item_id: iLot, lot_id: lotOld, quantity: 10, unit_cost: 150 }]);
    await admin('insert into smyl_inventory_reorder_levels(tenant_id,location_id,item_id,minimum_quantity,target_quantity) values($1,$2,$3,5,20)', [A, L, iLot]);
    let row = (await q('select * from smyl_inventory_snapshot($1) where item_id=$2', [L, iLot])).rows[0];
    assert.equal(Number(row.on_hand), 10, 'la existencia física sigue siendo 10');
    assert.equal(Number(row.expired_on_hand), 10);
    assert.equal(Number(row.usable_on_hand), 0);
    assert.equal(row.below_minimum, true, 'con todo vencido está por debajo del mínimo');
    await post('adjustment_in', null, L, [{ item_id: iLot, lot_id: lotNew, quantity: 8, unit_cost: 150 }]);
    row = (await q('select * from smyl_inventory_snapshot($1) where item_id=$2', [L, iLot])).rows[0];
    assert.equal(Number(row.usable_on_hand), 8);
    assert.equal(row.below_minimum, false);
    await assert.rejects(post('consumption', L, null, [{ item_id: iLot, lot_id: lotOld, quantity: 1 }]), /caducado/);
  });

  await t.test('series: una serie es una pieza y no se repite', async () => {
    const lotA = (await admin("insert into smyl_inventory_lots(tenant_id,item_id,lot_code,serial_number) values($1,$2,'L1','S-001') returning id", [A, iSerial])).rows[0].id;
    await assert.rejects(post('adjustment_in', null, L, [{ item_id: iSerial, lot_id: lotA, quantity: 2 }]), /de uno en uno/);
    await post('adjustment_in', null, L, [{ item_id: iSerial, lot_id: lotA, quantity: 1, unit_cost: 900 }]);
    await assert.rejects(post('adjustment_in', null, L, [{ item_id: iSerial, lot_id: lotA, quantity: 1 }]), /ya figura en existencia/);
    await assert.rejects(post('consumption', L, null, [{ item_id: iSerial, lot_id: lotA, quantity: 2 }], { patient }), /de uno en uno|Existencia insuficiente/);
    await post('consumption', L, null, [{ item_id: iSerial, lot_id: lotA, quantity: 1 }], { patient });
    assert.equal(await balance(L, iSerial, lotA), 0);
  });

  await t.test('recepción: cantidad 2 bajo una misma serie se rechaza; dos piezas = dos series', async () => {
    const order = uuid(), line = uuid();
    await admin("insert into smyl_purchase_orders(id,tenant_id,supplier_id,destination_location_id,reference,created_by,updated_by) values($1,$2,$3,$4,'OC-S',$2,$2)", [order, A, sup, L]);
    await admin('insert into smyl_purchase_order_lines(id,tenant_id,purchase_order_id,item_id,ordered_quantity,unit_cost) values($1,$2,$3,$4,2,900)', [line, A, order, iSerial]);
    await assert.rejects(q('select smyl_receive_purchase_order($1,$2,$3,$4::jsonb)', [order, uuid(), uuid(), JSON.stringify([{ line_id: line, quantity: 2, lot_code: 'L2', serial_number: 'S-002' }])]), /de uno en uno/);
    const ok = await q('select smyl_receive_purchase_order($1,$2,$3,$4::jsonb)', [order, uuid(), uuid(), JSON.stringify([{ line_id: line, quantity: 1, lot_code: 'L2', serial_number: 'S-002' }, { line_id: line, quantity: 1, lot_code: 'L2', serial_number: 'S-003' }])]);
    assert.ok(ok.rows[0].smyl_receive_purchase_order);
    const order2 = uuid(), line2 = uuid();
    await admin("insert into smyl_purchase_orders(id,tenant_id,supplier_id,destination_location_id,reference,created_by,updated_by) values($1,$2,$3,$4,'OC-S2',$2,$2)", [order2, A, sup, L]);
    await admin('insert into smyl_purchase_order_lines(id,tenant_id,purchase_order_id,item_id,ordered_quantity,unit_cost) values($1,$2,$3,$4,1,900)', [line2, A, order2, iSerial]);
    await assert.rejects(q('select smyl_receive_purchase_order($1,$2,$3,$4::jsonb)', [order2, uuid(), uuid(), JSON.stringify([{ line_id: line2, quantity: 1, lot_code: 'L2', serial_number: 'S-002' }])]), /ya fue recibido/);
  });

  await t.test('conteo: aplica entradas y salidas juntas, es idempotente y detecta movimientos durante el conteo', async () => {
    await post('adjustment_in', null, L, [{ item_id: iPlain, lot_id: null, quantity: 20, unit_cost: 2 }]);
    const key = uuid(), id = uuid();
    const lines = [{ item_id: iPlain, lot_id: null, counted: 17, expected: 20 }, { item_id: iLot, lot_id: lotNew, counted: 9, expected: 8 }];
    // Alguien consume mientras se cuenta: el saldo actual ya no es el esperado.
    await post('consumption', L, null, [{ item_id: iPlain, lot_id: null, quantity: 2 }]);
    let failure;
    try { await q('select smyl_post_inventory_count($1,$2,$3,$4::jsonb) r', [id, key, L, JSON.stringify(lines)]); } catch (e) { failure = e; }
    assert.equal(failure?.code, '40001');
    assert.match(failure.detail, /"current": 18|"current":18/);
    assert.equal(await balance(L, iPlain), 18, 'no se aplicó nada');
    assert.equal(await balance(L, iLot, lotNew), 8, 'ni la línea que sí coincidía');
    // Se vuelve a contar con el saldo vigente.
    const fresh = [{ item_id: iPlain, lot_id: null, counted: 17, expected: 18 }, { item_id: iLot, lot_id: lotNew, counted: 9, expected: 8 }];
    const first = (await q('select smyl_post_inventory_count($1,$2,$3,$4::jsonb) r', [id, key, L, JSON.stringify(fresh)])).rows[0].r;
    assert.equal(first.ok, true); assert.equal(first.replayed, false); assert.equal(first.adjustments, 2);
    assert.equal(await balance(L, iPlain), 17); assert.equal(await balance(L, iLot, lotNew), 9);
    // Reintento con la misma clave (respuesta perdida): no repite los ajustes.
    const again = (await q('select smyl_post_inventory_count($1,$2,$3,$4::jsonb) r', [id, key, L, JSON.stringify(fresh)])).rows[0].r;
    assert.equal(again.replayed, true);
    assert.equal(await balance(L, iPlain), 17); assert.equal(await balance(L, iLot, lotNew), 9);
    assert.equal((await q("select count(*)::int n from smyl_inventory_movements where reason like 'Conteo físico%'")).rows[0].n, 2, 'una entrada y una salida, una sola vez');
    const status = (await q('select smyl_inventory_operation_status($1) s', [key])).rows[0].s;
    assert.deepEqual(status, { found: true, kind: 'count', id });
    assert.equal((await q('select smyl_inventory_operation_status($1) s', [uuid()])).rows[0].s.found, false);
  });

  await t.test('conteo: un fallo a mitad no deja ajustes parciales', async () => {
    const iBad = uuid();
    await admin("insert into smyl_inventory_items(id,tenant_id,sku,name,unit,track_lot) values($1,$2,'BAD','Inactivo','pieza',false)", [iBad, A]);
    await post('adjustment_in', null, L, [{ item_id: iBad, lot_id: null, quantity: 5, unit_cost: 1 }]);
    await admin('update smyl_inventory_items set active=false where id=$1', [iBad]);
    const before = await balance(L, iPlain);
    await assert.rejects(q('select smyl_post_inventory_count($1,$2,$3,$4::jsonb)', [uuid(), uuid(), L, JSON.stringify([
      { item_id: iPlain, lot_id: null, counted: before + 5, expected: before },
      { item_id: iBad, lot_id: null, counted: 1, expected: 5 }])]), /inactivo/);
    assert.equal(await balance(L, iPlain), before, 'la entrada del mismo conteo se revirtió junto con la salida fallida');
    assert.equal(await balance(L, iBad), 5);
  });

  await t.test('permisos del conteo y aislamiento de otra clínica', async () => {
    await as(clerk);
    await assert.rejects(q('select smyl_post_inventory_count($1,$2,$3,$4::jsonb)', [uuid(), uuid(), L, JSON.stringify([{ item_id: iPlain, lot_id: null, counted: 1, expected: 1 }])]), { code: '42501' });
    await as(A);
    await assert.rejects(q('select smyl_post_inventory_count($1,$2,$3,$4::jsonb)', [uuid(), uuid(), LB, JSON.stringify([{ item_id: iOther, lot_id: null, counted: 1, expected: 0 }])]), /no existe/);
  });

  await t.test('material por cita: una compensación deja de contar como consumo vigente', async () => {
    const m1 = uuid();
    await post('consumption', L, null, [{ item_id: iPlain, lot_id: null, quantity: 3 }], { id: m1, appointment: appt, patient });
    const state = async (id) => (await q('select * from smyl_inventory_appointment_material($1::uuid[])', [[id]])).rows[0];
    assert.equal((await state(appt)).live_count, 1);
    assert.equal((await q('select * from smyl_inventory_appointment_material_detail($1)', [appt])).rows[0].quantity, '3.000');
    await q('select smyl_reverse_inventory_movement($1,$2,$3,$4)', [m1, uuid(), uuid(), 'Error de captura']);
    const after = await state(appt);
    assert.equal(after.live_count, 0, 'compensado = ya no hay material vigente');
    assert.equal(after.reversed_count, 1);
    assert.equal((await q('select * from smyl_inventory_appointment_material_detail($1)', [appt])).rows.length, 0, 'el detalle usa el mismo criterio');
  });

  await t.test('«Sin material utilizado» se guarda en servidor, se puede revocar y no convive con consumo vigente', async () => {
    await as(clerk);
    await q("select smyl_declare_no_material($1,'No se usó material')", [appt2]);
    let st = (await q('select * from smyl_inventory_appointment_material($1::uuid[])', [[appt2]])).rows[0];
    assert.equal(st.declared_none, true); assert.equal(st.declared_by, clerk);
    assert.equal((await q('select smyl_clear_no_material($1) r', [appt2])).rows[0].r, true);
    st = (await q('select * from smyl_inventory_appointment_material($1::uuid[])', [[appt2]])).rows[0];
    assert.equal(st.declared_none, false);
    await as(A);
    await post('consumption', L, null, [{ item_id: iPlain, lot_id: null, quantity: 1 }], { appointment: appt2, patient });
    await as(clerk);
    await assert.rejects(q("select smyl_declare_no_material($1,'x')", [appt2]), /ya tiene material registrado/);
    await assert.rejects(q("select smyl_declare_no_material($1,'x')", [uuid()]), /no existe/);
  });

  await t.test('historial: búsqueda, filtros y paginación en servidor', async () => {
    await as(A);
    for (let i = 0; i < 130; i += 1) await post('adjustment_in', null, L, [{ item_id: iPlain, lot_id: null, quantity: 1, unit_cost: 2 }], { reason: `Carga ${i}` });
    const page1 = (await q('select * from smyl_inventory_movements_page(null,null,null,null,null,null,null,50,0)')).rows;
    assert.equal(page1.length, 50);
    assert.ok(Number(page1[0].total_count) > 130, 'el total real supera los 100 antiguos');
    const page3 = (await q('select * from smyl_inventory_movements_page(null,null,null,null,null,null,null,50,100)')).rows;
    assert.ok(page3.length > 0);
    const byText = (await q("select * from smyl_inventory_movements_page('Carga 77',null,null,null,null,null,null,50,0)")).rows;
    assert.equal(byText.length, 1);
    const byItem = (await q("select * from smyl_inventory_movements_page('implante',null,null,null,null,null,null,50,0)")).rows;
    assert.ok(byItem.length >= 2 && byItem.every((r) => r.lines.some((l) => /Implante/.test(l.item_name))));
    const byType = (await q("select * from smyl_inventory_movements_page(null,array['consumption'],null,null,null,null,null,100,0)")).rows;
    assert.ok(byType.length > 0 && byType.every((r) => r.movement_type === 'consumption'));
    assert.ok((await q("select * from smyl_inventory_movements_page(null,array['reversal'],null,null,null,null,null,100,0)")).rows.length >= 1);
    const reversedFlag = (await q("select * from smyl_inventory_movements_page(null,array['consumption'],null,null,$1,null,null,100,0)", [patient])).rows.some((r) => r.reversed === true);
    assert.equal(reversedFlag, true, 'marca el movimiento ya compensado aunque quede fuera de la primera página');
    const wildcard = (await q("select * from smyl_inventory_movements_page('%',null,null,null,null,null,null,50,0)")).rows;
    assert.equal(wildcard.length, 0, 'el comodín % se busca literalmente');
  });

  await t.test('controles: activar lote reasigna la existencia sin duplicar el producto; serie exige existencia en cero', async () => {
    await as(A);
    const stock = await balance(L, iPlain);
    assert.ok(stock > 0);
    await assert.rejects(q("select smyl_set_inventory_item_controls($1,'{\"track_serial\":true}'::jsonb)", [iPlain]), /Con existencias no se puede activar/);
    await assert.rejects(q("select smyl_set_inventory_item_controls($1,'{\"track_expiry\":true}'::jsonb)", [iPlain]), /caducidad del lote inicial/);
    const res = (await q('select smyl_set_inventory_item_controls($1,$2::jsonb) r', [iPlain, JSON.stringify({ track_lot: true, track_expiry: true, default_lot_code: 'INICIAL', default_expires_on: '2027-12-31' })])).rows[0].r;
    assert.equal(res.track_lot, true); assert.equal(res.locations_reassigned, 1);
    assert.equal(await balance(L, iPlain, null), 0, 'ya no hay existencia sin lote');
    const initial = (await q("select id,expires_on::text from smyl_inventory_lots where item_id=$1 and lot_code='INICIAL'", [iPlain])).rows[0];
    assert.equal(await balance(L, iPlain, initial.id), stock, 'la misma cantidad quedó en el lote inicial');
    assert.equal(initial.expires_on, '2027-12-31');
    assert.equal((await q('select count(*)::int n from smyl_inventory_items where sku=$1', ['PL'])).rows[0].n, 1, 'no se duplicó el producto');
    await assert.rejects(q("select smyl_set_inventory_item_controls($1,'{\"track_lot\":false}'::jsonb)", [iPlain]), /requieren control de lote/);
    await assert.rejects(q("select smyl_set_inventory_item_controls($1,'{\"track_lot\":false,\"track_expiry\":false}'::jsonb)", [iPlain]), /debe estar en cero/);
    await as(clerk);
    await assert.rejects(q("select smyl_set_inventory_item_controls($1,'{\"track_lot\":true}'::jsonb)", [iPlain]), { code: '42501' });
  });

  await t.test('importación: todo o nada, idempotente y con controles', async () => {
    await as(A);
    const batch = uuid();
    const rows = [
      { sku: 'IMP-1', name: 'Anestesia', category: 'medicamento', unit: 'cartucho', reference_cost: 20, quantity: 10, track_lot: true, track_expiry: true, lot_code: 'AN1', expires_on: '2027-06-30', minimum: 3, target: 12 },
      { sku: 'IMP-2', name: 'Seda dental', category: 'material', unit: 'pieza', quantity: 5, minimum: 1, target: 4 },
      { sku: 'IMP-3', name: 'Implante importado', category: 'implante', unit: 'pieza', track_lot: true, track_serial: true, requires_patient_trace: true }];
    const bad = [...rows, { sku: 'IMP-4', name: 'Con serie y cantidad', category: 'implante', unit: 'pieza', track_lot: true, track_serial: true, quantity: 2 }];
    await assert.rejects(q('select smyl_import_inventory_items($1,$2,$3::jsonb)', [uuid(), L, JSON.stringify(bad)]), /Fila 4 \(IMP-4\)/);
    assert.equal((await q("select count(*)::int n from smyl_inventory_items where sku like 'IMP-%'")).rows[0].n, 0, 'una fila inválida no deja parte de la importación');
    const ok = (await q('select smyl_import_inventory_items($1,$2,$3::jsonb) r', [batch, L, JSON.stringify(rows)])).rows[0].r;
    assert.deepEqual([ok.items, ok.replayed], [3, false]);
    const replay = (await q('select smyl_import_inventory_items($1,$2,$3::jsonb) r', [batch, L, JSON.stringify(rows)])).rows[0].r;
    assert.equal(replay.replayed, true);
    assert.equal((await q("select count(*)::int n from smyl_inventory_items where sku like 'IMP-%'")).rows[0].n, 3);
    const items = (await q("select sku,track_lot,track_expiry,track_serial,requires_patient_trace from smyl_inventory_items where sku like 'IMP-%' order by sku")).rows;
    assert.deepEqual(items.map((x) => [x.sku, x.track_lot, x.track_expiry, x.track_serial, x.requires_patient_trace]),
      [['IMP-1', true, true, false, false], ['IMP-2', false, false, false, false], ['IMP-3', true, false, true, true]]);
    const lot = (await q("select lo.lot_code,lo.expires_on::text from smyl_inventory_lots lo join smyl_inventory_items i on i.id=lo.item_id where i.sku='IMP-1'")).rows[0];
    assert.deepEqual(lot, { lot_code: 'AN1', expires_on: '2027-06-30' });
    await assert.rejects(q('select smyl_import_inventory_items($1,$2,$3::jsonb)', [uuid(), L, JSON.stringify([rows[1]])]), /ese SKU ya existe/);
    await as(clerk);
    await assert.rejects(q('select smyl_import_inventory_items($1,$2,$3::jsonb)', [uuid(), L, JSON.stringify([{ sku: 'X', name: 'Xx' }])]), { code: '42501' });
  });
});
