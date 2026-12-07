import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const schema = read('../supabase/migrations/20261012270000_smyl_patient_360.sql');
const actions = read('../supabase/migrations/20261012280000_smyl_patient_360_actions.sql');
const storage = read('../supabase/migrations/20261012290000_smyl_patient_360_storage.sql');
const app = read('../app.html');
const script = read('../smyl-patient-360.js');
const styles = read('../smyl-patient-360.css');
const worker = read('../sw.js');

test('patient 360 owns versioned history, notes, addenda and private files', () => {
  for (const table of ['smyl_patient_histories','smyl_patient_history_versions','smyl_clinical_notes','smyl_clinical_note_versions','smyl_clinical_note_addenda','smyl_patient_files']) {
    assert.match(schema, new RegExp(`create table public\\.${table}\\b`));
    assert.match(schema, new RegExp(`alter table public\\.${table} enable row level security`));
  }
  assert.match(schema, /foreign key \(tenant_id, patient_id\)[\s\S]*camila_pacientes\(tenant_id, id\)/);
});

test('clinical access uses explicit read, write and approve permissions', () => {
  assert.match(schema, /smyl_has_permission\(tenant_id,'clinical\.read'\)/);
  assert.match(actions, /smyl_has_permission\(v_tenant,'clinical\.write'\)/);
  assert.match(actions, /smyl_has_permission\(v_tenant,'clinical\.approve'\)/);
  assert.match(script, /perms\.has\('clinical\.read'\)/);
  assert.match(script, /if\(!s\.canRead&&!s\.canFinanceRead\)/);
});

test('signed notes are immutable and corrections use append-only addenda', () => {
  assert.match(actions, /if v_row\.status<>'draft' then raise exception/);
  assert.match(actions, /Una nota firmada no puede modificarse; agrega una adenda/);
  assert.match(actions, /smyl_add_clinical_note_addendum/);
  assert.match(actions, /status='signed'/);
  assert.match(script, /Al firmar, esta nota quedará inmutable/);
});

test('clinical files remain private and tenant-patient scoped', () => {
  assert.match(storage, /'smyl-clinical-files','smyl-clinical-files',false/);
  assert.match(storage, /file_size_limit/);
  assert.match(storage, /smyl_clinical_file_path_allowed\(name,'clinical\.read'\)/);
  assert.match(storage, /smyl_clinical_file_path_allowed\(name,'clinical\.write'\)/);
  assert.doesNotMatch(storage, /for delete to authenticated/);
  assert.match(actions, /p_storage_path not like v_prefix/);
  assert.match(actions, /smyl_discard_unregistered_file/);
});

test('patient 360 unifies existing dental modules without exposing LANA', () => {
  assertAssetVersionAtLeast(app, 'smyl-patient-360.css', 42);
  assertAssetVersionAtLeast(app, 'smyl-patient-360.js', 67);
  assert.match(script, /EXPEDIENTE CLÍNICO/);
  assert.match(script, /p360-patient-copy/);
  assert.match(script, /p360-dental/);
  assert.match(script, /p360-plan/);
  assert.doesNotMatch(script, /p360-cases/);
  assert.doesNotMatch(script, /LANA/i);
  assert.match(styles, /@media\(max-width:900px\)/);
  assert.match(styles, /@media\(max-width:600px\)/);
});

test('web, mobile and offline patient assets stay in lockstep', () => {
  assert.equal(app, read('../mobile/www/app.html'));
  assert.equal(script, read('../mobile/www/smyl-patient-360.js'));
  assert.equal(styles, read('../mobile/www/smyl-patient-360.css'));
assert.match(worker, /smyl-v263-lana-connection-recovery/);
  assertAssetVersionAtLeast(worker, 'smyl-patient-360.css', 42);
  assertAssetVersionAtLeast(worker, 'smyl-patient-360.js', 67);
});

test('patient profile owns fiscal details and starts traced material use from an appointment', () => {
  // «Datos del paciente»: datos generales + datos fiscales (solo con finance.read; captura con finance.manage).
  assert.match(script, /class="p360-datos-button" data-p360-open-datos>Datos del paciente</);
  assert.match(script, /smyl_patient_fiscal_profiles/);
  assert.match(script, /if\(s\.canFinanceRead\)\{var f=s\.fiscal/);
  assert.match(script, /canCapture=s\.canFinanceManage&&window\.SmylFiscalCapture/);
  assert.match(script, /data-materials=/);
  assert.match(script, /SmylInventory\.openConsumption/);
  assert.match(script, /serviceId:appointment\.service_id/);
  assert.match(styles, /p360-fiscal-status/);
  assert.match(styles, /p360-appointment-actions/);
});
