import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ui = readFileSync(new URL('../smyl-reminders.js', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../supabase/migrations/20261208100000_smyl_plan_payment_reminders.sql', import.meta.url), 'utf8');

test('la configuración de mensajes automáticos incluye el recordatorio de pagos del plan', () => {
  assert.match(ui, /templateSection\('plan_pay', 'Recordatorio de cada pago del plan'/);
  assert.match(ui, /kind: 'plan_pay', enabled: form\.elements\.plan_pay_enabled\.checked, days_before: Number\(form\.elements\.plan_pay_days\.value\)/);
  assert.match(ui, /flowRow\('Pagos del plan de pagos'/);
  assert.match(ui, /de 6 activos/);
});

test('cada sección ofrece solo los datos que le corresponden', () => {
  assert.match(ui, /PLAN_PAY_SOURCES = \['patient_first_name', 'patient_name', 'installment_amount', 'installment_due', 'clinic', 'text'\]/);
  assert.match(ui, /return !\/\^proposal_\|\^installment_\/\.test\(key\)/);
});

test('la migración no abre la cola a clientes, omite el anticipo y nunca avisa lo vencido o pagado', () => {
  assert.match(migration, /add column if not exists plan_pay_enabled boolean not null default false/);
  assert.match(migration, /revoke all on public\.smyl_plan_payment_reminders from public, anon, authenticated/);
  assert.match(migration, /unique \(plan_id, n, due_on\)/);
  assert.match(migration, /s\.n >= 1 and s\.paid < s\.cumulative/);
  assert.match(migration, /s\.due_on >= v_today and s\.due_on - cfg\.plan_pay_days_before::integer <= v_today/);
  assert.match(migration, /s\.due_on >= \(cfg\.plan_pay_since at time zone 'America\/Mexico_City'\)::date/);
  assert.doesNotMatch(migration, /grant (select|insert|update|delete) on public\.smyl_plan_payment_reminders/);
});
