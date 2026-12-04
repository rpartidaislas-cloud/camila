import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverBranchTables, guardedTablesFromMigrations, migrationFiles } from '../scripts/branch-lock-discovery.mjs';
import { BRANCH_TABLES, MAX_PENDING, WRAPPED_FUNCTIONS } from '../scripts/branch-lock-registry.mjs';

const found = discoverBranchTables();
const { guarded, restrictive } = guardedTablesFromMigrations();
const migrations = migrationFiles();
const BRANCH_FUNCTIONS = /smyl_branch_access|smyl_actor_in_branch|smyl_can_access_schedule_row|smyl_can_access_finance_branch|smyl_can_access_finance_patient|smyl_chat_visible|smyl_inventory_request_access|smyl_inventory_location_visible|smyl_inventory_movement_visible|smyl_my_branch|smyl_is_branch_member|smyl_patient_in_my_branches|smyl_can_access_patient/;

test('toda tabla con columna de sucursal está registrada con su candado (o una excepción justificada)', () => {
  const missing = [...found.keys()].filter((table) => !BRANCH_TABLES[table]);
  assert.deepEqual(missing, [], `Tablas con sucursal sin candado registrado: ${missing.join(', ')}.\n` +
    'Añádelas al trigger smyl_branch_guard (o a una política por sucursal) en una migración y regístralas en scripts/branch-lock-registry.mjs.');
});

test('el registro no conserva tablas que ya no existen', () => {
  const stale = Object.keys(BRANCH_TABLES).filter((table) => !found.has(table));
  assert.deepEqual(stale, [], `Entradas sin tabla en las migraciones: ${stale.join(', ')}`);
});

test('cada candado declarado existe de verdad en las migraciones', () => {
  for (const [table, entry] of Object.entries(BRANCH_TABLES)) {
    if (entry.lock === 'guard') {
      assert.ok(guarded.has(table), `${table}: declara trigger de guarda pero ninguna migración lo crea (smyl_guard_branch_write)`);
    } else if (entry.lock === 'policy') {
      const hasPolicy = restrictive.has(table) || migrations.some(({ sql }) => {
        const re = new RegExp(`create\\s+policy\\s+"?\\w+"?\\s+on\\s+(?:public\\.)?${table}\\b([\\s\\S]*?);`, 'gi');
        return [...sql.matchAll(re)].some((m) => BRANCH_FUNCTIONS.test(m[1]));
      }) || migrations.some(({ sql }) => new RegExp(`${table}[\\s\\S]{0,400}smyl_patient_branch_guard|smyl_patient_branch_guard[\\s\\S]{0,400}${table}`).test(sql));
      assert.ok(hasPolicy, `${table}: declara política por sucursal pero no se encontró ninguna que use una función de sucursal`);
    } else if (entry.lock === 'trigger') {
      const re = new RegExp(`create\\s+trigger\\s+${entry.trigger}\\b[\\s\\S]*?on\\s+(?:public\\.)?${table}\\b`, 'i');
      assert.ok(migrations.some(({ sql }) => re.test(sql)), `${table}: no se encontró el trigger ${entry.trigger}`);
    } else if (entry.lock === 'exempt') {
      assert.ok(String(entry.reason || '').length >= 25, `${table}: una excepción necesita una razón clara`);
    } else if (entry.lock === 'pending') {
      assert.ok(entry.phase && entry.reason, `${table}: lo pendiente necesita fase y razón`);
    } else {
      assert.fail(`${table}: candado desconocido «${entry.lock}»`);
    }
  }
});

test('lo pendiente no crece en silencio', () => {
  const pending = Object.entries(BRANCH_TABLES).filter(([, entry]) => entry.lock === 'pending').map(([table]) => table);
  assert.ok(pending.length <= MAX_PENDING, `Hay ${pending.length} tablas pendientes (${pending.join(', ')}); el tope es ${MAX_PENDING}.`);
});

const ALTERNATIVE_SCOPE = {
  smyl_executive_dashboard: /v_set/,
  smyl_finance_account_balances: /smyl_can_access_finance_patient/,
  smyl_appointment_billing: /smyl_can_access_finance_patient/,
  smyl_inventory_lot_stock: /smyl_inventory_location_visible/,
  smyl_inventory_last_movements: /smyl_inventory_location_visible/,
};

test('las lecturas sin alcance siguen envueltas: la última migración que define cada función conserva el filtro', () => {
  for (const fn of WRAPPED_FUNCTIONS) {
    const re = new RegExp(`create\\s+or\\s+replace\\s+function\\s+public\\.${fn}\\s*\\(`, 'i');
    const last = migrations.filter(({ sql }) => re.test(sql)).at(-1);
    assert.ok(last, `${fn}: no se encontró su definición`);
    // Vale el envoltorio (*_unscoped) o una definición completa que filtra por sí misma (20261229110000/20261229120000).
    const definition = last.sql.slice(last.sql.search(re));
    const own = ALTERNATIVE_SCOPE[fn];
    const ok = new RegExp(`${fn}_unscoped`).test(definition) || (own && /^(20261229110000|20261229120000)_/.test(last.file) && own.test(definition));
    assert.ok(ok, `${fn}: la última definición (${last.file}) ya no es el envoltorio con alcance; otra migración lo pisó`);
  }
});

test('la migración de candados no reclasifica datos y es idempotente por construcción', () => {
  const locks = migrations.find(({ file }) => file.startsWith('20261214200000_'));
  assert.ok(locks, 'existe la migración 20261214200000');
  assert.match(locks.sql, /drop trigger if exists smyl_branch_guard/);
  assert.match(locks.sql, /to_regprocedure\(format\('public\.%s_unscoped\(%s\)'/, 'solo renombra si todavía no existe la función original');
  assert.doesNotMatch(locks.sql, /\bupdate\s+public\.\w+\s+set\s+branch_id/i);
});
