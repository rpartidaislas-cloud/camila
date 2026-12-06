import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';

const finance = readFileSync(new URL('../smyl-finance.js', import.meta.url), 'utf8');
const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../supabase/migrations/20261207100000_smyl_payment_plans.sql', import.meta.url), 'utf8');

test('Cobros y caja muestra y crea el plan de pagos sin crear cargos', () => {
  assert.match(finance, /function paymentPlanPanel\(patientId\)/);
  assert.match(finance, /function openPaymentPlan\(batchId,options\)/);
  assert.match(finance, /rpc\('smyl_payment_plan_save',\{p_batch_id:batch\.id,p_count:/);
  assert.match(finance, /rpc\('smyl_payment_plan_delete',\{p_batch_id:batchId\}\)/);
  assert.match(finance, /\+paymentPlanPanel\(id\)\+\(charges\.length\?/);
  assert.match(finance, /data-step-plan/);
  assert.match(finance, /no cobra ni crea cargos/);
  assert.doesNotMatch(finance, /smyl_payment_plan_save[^;]*smyl_create_charge/);
});

test('si la migración aún no se aplicó, la pantalla sigue funcionando sin el plan', () => {
  assert.match(finance, /state\.paymentPlansReady=false/);
  assert.match(finance, /state\.paymentPlansReady===false\)return ''/);
});

test('el módulo del plan carga antes que Cobros y caja y viaja en la PWA', () => {
  assert.match(app, /smyl-payment-plan-model\.js\?v=1"><\/script>[\s\S]{0,200}<script defer src="smyl-finance\.js\?v=\d+"/);
  assertAssetVersionAtLeast(app, 'smyl-finance.js', 104);
  assert.match(sw, /smyl-payment-plan-model\.js\?v=1/);
  assert.match(sw, /plan-de-pagos-v1/);
});

test('la migración es de solo lectura para clientes y exige finance.manage para escribir', () => {
  assert.match(migration, /grant select on public\.smyl_payment_plans to authenticated/);
  assert.doesNotMatch(migration, /grant (insert|update|delete)[^;]*smyl_payment_plan/);
  assert.match(migration, /smyl_has_permission\(v_tenant, 'finance\.manage'\)/);
  assert.match(migration, /unique \(tenant_id, batch_id\)/);
  assert.match(migration, /on delete cascade/);
});
