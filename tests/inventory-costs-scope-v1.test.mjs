import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const migration = read('supabase/migrations/20261211100000_smyl_inventory_costs_scope.sql');
const inventory = read('smyl-inventory.js');
const admin = read('smyl-clinic-admin.js');

test('la migración agrega inventory.costs, lo siembra y lo ofrece en Editar rol', () => {
  assert.match(migration, /permission_key IN \(''inventory\.costs''\)/);
  assert.match(migration, /permission_key in \('inventory\.manage','finance\.manage'\)/);
  assert.match(migration, /code in \('propietario','administrador','inventario','finanzas'\)/);
  assert.match(admin, /'inventory\.costs': 'Ver costos'/);
  assert.match(read('smyl-role-access.js'), /key: 'inventory\.costs', label: 'Ver costos'/);
});

test('las lecturas de inventario se limitan por sucursal con políticas restrictivas y en las funciones definer', () => {
  for (const table of ['smyl_inventory_locations', 'smyl_inventory_reorder_levels', 'smyl_inventory_movements', 'smyl_inventory_movement_lines']) {
    assert.match(migration, new RegExp(`on public\\.${table} as restrictive for select`));
  }
  assert.match(migration, /public\.smyl_branch_access\(v_tenant,loc\.branch_id\)/);
  assert.match(migration, /smyl_inventory_movement_visible\(m\.tenant_id,m\.source_location_id,m\.destination_location_id\)/);
  assert.match(migration, /a\.branch_id is null or public\.smyl_branch_access\(v_tenant,a\.branch_id\)/);
});

test('el conteo rechaza duplicados, bloquea antes de buscar la repetición y ata la clave a la carga', () => {
  assert.match(migration, /hint='count_duplicate'/);
  assert.match(migration, /hint='count_key_reused'/);
  assert.ok(migration.indexOf('pg_advisory_xact_lock') < migration.indexOf('from public.smyl_inventory_count_runs where tenant_id=v_tenant and idempotency_key'), 'el bloqueo va antes de la repetición');
  assert.match(migration, /add column if not exists payload_hash text/);
});

test('el costo del material de la cita exige inventory.costs y la interfaz no muestra «sin costo» cuando está oculto', () => {
  assert.match(migration, /case when v_costs then l\.unit_cost else null end,not v_costs/);
  assert.match(inventory, /unit_cost:r\.cost_hidden\?0:r\.unit_cost/);
});

test('web y móvil publican los mismos archivos con versiones nuevas', () => {
  for (const f of ['smyl-inventory.js', 'smyl-clinic-admin.js', 'app.html', 'sw.js']) assert.equal(read(f), read(`mobile/www/${f}`), `${f} idéntico en mobile/www`);
  assert.match(read('app.html'), /smyl-inventory\.js\?v=27/);
  assert.match(read('sw.js'), /inventario-costos-alcance-v1/);
});
