// Consulta · fase 4 — relaciones de la atención (recetas, inventario, contexto de la nota, evidencia) en PGlite.
// Requiere @electric-sql/pglite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test <este archivo>
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const phase1 = read('supabase/migrations/20261205110000_smyl_procedure_performances.sql');
const phase2 = read('supabase/migrations/20261205120000_smyl_encounters.sql');
const phase3 = read('supabase/migrations/20261205130000_smyl_encounter_overview.sql');
const migration = read('supabase/migrations/20261205140000_smyl_consulta_relations.sql');
const rxMigration = read('supabase/migrations/20261125130000_smyl_prescriptions.sql');
const require = createRequire(import.meta.url);
let pgliteEntry;
try { pgliteEntry = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [resolve(process.env.SMYL_PGLITE_DIR)] : []), resolve('.')] }); }
catch (error) { if (error.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw error; }
const skip = pgliteEntry ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato en PostgreSQL.';

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PATIENT = '11111111-1111-4111-8111-111111111111';
const OTHER = '77777777-7777-4777-8777-777777777777';
const TREATMENT = '22222222-2222-4222-8222-222222222222';
const BRANCH_A = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const J = (value) => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;

async function setup(PGlite) {
  const db = new PGlite();
  await db.exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await db.exec(read('tests/fixtures/treatment-v2-stubs.sql'));
  await db.exec(read('supabase/migrations/20261128140000_smyl_treatment_v2.sql'));
  await db.exec(read('tests/fixtures/procedure-execution-v1-stubs.sql'));
  await db.exec(read('supabase/migrations/20261128150000_smyl_procedure_execution_v1.sql'));
  await db.exec(read('tests/fixtures/treatment-v2-scenarios.sql'));
  const guard = rxMigration.slice(rxMigration.indexOf('create or replace function public.smyl_prescriptions_guard'), rxMigration.indexOf('drop trigger if exists smyl_prescriptions_guard_trg'));
  await db.exec(`
    alter table public.smyl_clinical_notes add column if not exists signed_hash text;
    alter table public.smyl_appointments add column if not exists status text not null default 'scheduled', add column if not exists starts_at timestamptz default now();
    alter table public.smyl_finance_charges add column if not exists appointment_id uuid, add column if not exists total_amount numeric;
    alter table public.smyl_clinical_evidence_studies add column display_name text not null default 'Estudio';
    alter table public.smyl_clinical_evidence_context_links drop constraint smyl_clinical_evidence_context_links_context_type_check;
    alter table public.smyl_clinical_evidence_context_links add constraint smyl_clinical_evidence_context_links_context_type_check check (context_type in ('clinical_note', 'procedure_execution'));
    create table public.smyl_prescriptions (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, patient_id uuid not null, appointment_id uuid, branch_id uuid, professional_id uuid, folio bigint,
      status text default 'issued', has_antibiotic boolean default false, issued_by uuid, issued_at timestamptz default now(), idempotency_key uuid default gen_random_uuid(), snapshot jsonb default '{}', unique (tenant_id, id));
    ${guard}
    create trigger smyl_prescriptions_guard_trg before update or delete on public.smyl_prescriptions for each row execute function public.smyl_prescriptions_guard();
    create table public.smyl_inventory_movements (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, patient_id uuid, appointment_id uuid, movement_type text, occurred_at timestamptz default now(), unique (tenant_id, id));
    create or replace function public.smyl_inv_immutable() returns trigger language plpgsql as $$ begin raise exception 'inmutable'; end $$;
    create trigger smyl_inventory_movements_immutable before update or delete on public.smyl_inventory_movements for each row execute function public.smyl_inv_immutable();
    create table public.smyl_patient_histories (tenant_id uuid, patient_id uuid, revision integer, primary key (tenant_id, patient_id));
    create table public.smyl_patient_clinical_background (tenant_id uuid, patient_id uuid, revision integer, primary key (tenant_id, patient_id));
    insert into public.camila_pacientes(id, tenant_id, nombre) values ('${OTHER}', '${OWNER}', 'Otro');
    insert into public.smyl_member_branches(tenant_id, user_id, branch_id) values ('${OWNER}', '${OWNER}', '${BRANCH_A}') on conflict do nothing;
    grant select, insert, update on all tables in schema public to authenticated;`);
  const rpcs = read('supabase/migrations/20261012280000_smyl_patient_360_actions.sql');
  await db.exec(rpcs.slice(rpcs.indexOf('create or replace function public.smyl_create_clinical_note'), rpcs.indexOf('create or replace function public.smyl_sign_clinical_note')));
  await db.exec(`alter table public.smyl_clinical_notes alter column status set default 'draft'`);
  for (const sql of [phase1, phase2, phase3, migration, migration]) await db.exec(sql);
  await db.exec(`grant execute on all functions in schema public to authenticated;`);
  return db;
}
const as = (db) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${OWNER}', false); set role authenticated;`);
const server = (db) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${OWNER}', false);`);
const fails = (db, sql, re) => assert.rejects(() => db.exec(sql), re);
const overview = async (db, id) => (await db.query(`select public.smyl_encounter_overview('${id}') o`)).rows[0].o;

test('recetas e inventario heredan la atención abierta de su cita; la receta se liga una vez; lo histórico sigue visible por la cita', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await server(db);
  const old = (await db.query(`insert into public.smyl_appointments(tenant_id, patient_id, branch_id) values ('${OWNER}', '${PATIENT}', '${BRANCH_A}') returning id`)).rows[0].id;
  // Receta e inventario de antes de la atención: sin encounter_id.
  await db.exec(`insert into public.smyl_prescriptions(id, tenant_id, patient_id, appointment_id, folio) values ('b0b0b0b0-0000-4000-8000-b0b0b0b0b0b0', '${OWNER}', '${PATIENT}', '${old}', 1);
    insert into public.smyl_inventory_movements(tenant_id, patient_id, appointment_id, movement_type) values ('${OWNER}', '${PATIENT}', '${old}', 'consumption')`);
  await as(db);
  const enc = (await db.query(`select * from public.smyl_open_encounter('${PATIENT}', '${old}', null, 'relaciones-001', 'appointment')`)).rows[0];
  const walk = (await db.query(`select * from public.smyl_open_encounter('${PATIENT}', null, null, 'relaciones-002', 'walk_in')`)).rows[0];
  const other = (await db.query(`select * from public.smyl_open_encounter('${OTHER}', null, null, 'relaciones-003', 'walk_in')`)).rows[0];
  await server(db);
  // Nuevos con cita: heredan la atención abierta.
  await db.exec(`insert into public.smyl_prescriptions(id, tenant_id, patient_id, appointment_id, folio) values ('b1b1b1b1-1111-4111-8111-b1b1b1b1b1b1', '${OWNER}', '${PATIENT}', '${old}', 2);
    insert into public.smyl_inventory_movements(tenant_id, patient_id, appointment_id, movement_type) values ('${OWNER}', '${PATIENT}', '${old}', 'waste')`);
  assert.equal((await db.query(`select encounter_id from public.smyl_prescriptions where folio = 2`)).rows[0].encounter_id, enc.id);
  assert.equal((await db.query(`select encounter_id from public.smyl_inventory_movements where movement_type = 'waste'`)).rows[0].encounter_id, enc.id);
  assert.equal((await db.query(`select encounter_id from public.smyl_prescriptions where folio = 1`)).rows[0].encounter_id, null, 'lo anterior no cambia');
  // Un registro con atención de OTRO paciente no pasa.
  await fails(db, `insert into public.smyl_inventory_movements(tenant_id, patient_id, movement_type, encounter_id) values ('${OWNER}', '${PATIENT}', 'waste', '${other.id}')`, /otro paciente/);

  // La lectura mezcla lo ligado y lo histórico por cita, sin duplicar, e indica la vía.
  await as(db);
  const ov = await overview(db, enc.id);
  assert.deepEqual(ov.prescriptions.items.map((r) => [r.folio, r.via]), [[1, 'appointment'], [2, 'encounter']]);
  assert.equal(ov.inventory.items.length, 2);

  // Sin cita: la receta se liga una sola vez y no a una atención de otro paciente.
  await server(db);
  await db.exec(`insert into public.smyl_prescriptions(id, tenant_id, patient_id, folio) values ('b2b2b2b2-2222-4222-8222-b2b2b2b2b2b2', '${OWNER}', '${PATIENT}', 3)`);
  await as(db);
  await fails(db, `select public.smyl_link_prescription_to_encounter('b2b2b2b2-2222-4222-8222-b2b2b2b2b2b2', '${other.id}')`, /otro paciente/);
  await db.exec(`select public.smyl_link_prescription_to_encounter('b2b2b2b2-2222-4222-8222-b2b2b2b2b2b2', '${walk.id}')`);
  await db.exec(`select public.smyl_link_prescription_to_encounter('b2b2b2b2-2222-4222-8222-b2b2b2b2b2b2', '${walk.id}')`); // idempotente
  await fails(db, `select public.smyl_link_prescription_to_encounter('b2b2b2b2-2222-4222-8222-b2b2b2b2b2b2', '${enc.id}')`, /ya pertenece a una atención/);
  assert.deepEqual((await overview(db, walk.id)).prescriptions.items.map((r) => r.folio), [3]);
  // El contenido de la receta sigue protegido por su propio guard.
  await server(db);
  await fails(db, `update public.smyl_prescriptions set folio = 99 where folio = 3`, /no se puede modificar/);
});

test('al firmar se anotan las revisiones de historia y antecedentes, y la evidencia ligada a la realización aparece en la atención', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await server(db);
  const appt = (await db.query(`insert into public.smyl_appointments(tenant_id, patient_id, branch_id) values ('${OWNER}', '${PATIENT}', '${BRANCH_A}') returning id`)).rows[0].id;
  await db.exec(`insert into public.smyl_patient_histories values ('${OWNER}', '${PATIENT}', 5); insert into public.smyl_patient_clinical_background values ('${OWNER}', '${PATIENT}', 3);
    insert into public.smyl_clinical_evidence_studies(id, tenant_id, patient_id, display_name) values ('e5e5e5e5-5555-4555-8555-e5e5e5e5e5e5', '${OWNER}', '${PATIENT}', 'Radiografía 36')`);
  await as(db);
  const enc = (await db.query(`select * from public.smyl_open_encounter('${PATIENT}', '${appt}', null, 'relaciones-010', 'appointment')`)).rows[0];
  await db.query(`select * from public.smyl_sync_procedure_executions_v1('${PATIENT}', '${TREATMENT}')`);
  const exec = (await db.query(`select id from public.smyl_list_procedure_executions_v1('${PATIENT}', '${TREATMENT}') limit 1`)).rows[0].id;
  const note = 'd4d4d4d4-4444-4444-8444-d4d4d4d4d4d4';
  await db.query(`select public.smyl_create_procedure_note_v1('${exec}', '${note}', '${appt}', null, null, ${J({ assessment: '', plan: 'x', procedure: { v: 3, type: 'none', site: { tooth: '36', confirmed: true, confirmed_tooth: '36' }, checks: { allergies_reviewed: true } } })})`);
  // Un estudio se liga a la ejecución con la RPC existente (sin duplicar archivo: solo un vínculo).
  await db.exec(`select public.smyl_link_procedure_evidence_v1('${exec}', 'e5e5e5e5-5555-4555-8555-e5e5e5e5e5e5', 'supports')`);
  await db.exec(`select public.smyl_link_procedure_evidence_v1('${exec}', 'e5e5e5e5-5555-4555-8555-e5e5e5e5e5e5', 'supports')`); // idempotente
  assert.equal((await db.query(`select count(*)::int n from public.smyl_clinical_evidence_context_links`)).rows[0].n, 1);

  await server(db);
  assert.equal((await db.query(`select count(*)::int n from public.smyl_note_context_refs`)).rows[0].n, 0, 'un borrador no deja contexto');
  // Cambian los antecedentes DESPUÉS de crear el borrador y ANTES de firmar: la nota registra lo vigente al firmar.
  await db.exec(`update public.smyl_patient_histories set revision = 6`);
  await db.exec(`update public.smyl_clinical_notes set status = 'signed', signed_by = '${OWNER}', signed_at = now(), signed_hash = 'h' where id = '${note}'`);
  const ref = (await db.query(`select history_revision, background_revision from public.smyl_note_context_refs where note_id = '${note}'`)).rows;
  assert.deepEqual(ref, [{ history_revision: 6, background_revision: 3 }]);
  await db.exec(`update public.smyl_patient_histories set revision = 9`); // cambios posteriores no reescriben lo anotado
  await fails(db, `update public.smyl_note_context_refs set history_revision = 1`, /no se edita/);
  await fails(db, `delete from public.smyl_note_context_refs`, /no se edita/);

  await as(db);
  const ov = await overview(db, enc.id);
  assert.equal(ov.clinical.notes[0].history_revision, 6);
  assert.equal(ov.clinical.notes[0].background_revision, 3);
  assert.equal(ov.clinical.performances[0].execution_id, exec);
  assert.deepEqual(ov.evidence.links.map((l) => [l.name, l.context_type]), [['Radiografía 36', 'procedure_execution']]);
});

test('la migración es aditiva, no toca el contenido de recetas y deja fuera el consentimiento v2', () => {
  assert.match(migration, /add column if not exists encounter_id uuid/);
  assert.match(migration, /revoke all on function public\.smyl_record_encounter_guard\(\) from public, anon, authenticated;/);
  assert.match(migration, /create table if not exists public\.smyl_note_context_refs/);
  assert.doesNotMatch(migration, /\bdrop table\b|\bdelete from\b|update public\.smyl_clinical_notes/i);
  assert.doesNotMatch(migration, /smyl_informed_consents/);
  assert.doesNotMatch(migration, /snapshot/i);
});
