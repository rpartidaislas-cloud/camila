// Consulta · fase 6 — migración histórica conservadora (solo lectura), en PGlite.
// Requiere @electric-sql/pglite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test <este archivo>
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const guards = read('supabase/migrations/20261205100000_smyl_consulta_write_guards.sql');
const chain = ['20261205110000_smyl_procedure_performances', '20261205120000_smyl_encounters', '20261205130000_smyl_encounter_overview', '20261205140000_smyl_consulta_relations'].map((n) => read(`supabase/migrations/${n}.sql`));
const histories = read('supabase/migrations/20261205150000_smyl_history_proposals.sql');
const migration = read('supabase/migrations/20261205160000_smyl_consulta_legacy_read.sql');
const require = createRequire(import.meta.url);
let pgliteEntry;
try { pgliteEntry = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [resolve(process.env.SMYL_PGLITE_DIR)] : []), resolve('.')] }); }
catch (error) { if (error.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw error; }
const skip = pgliteEntry ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato en PostgreSQL.';

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const NARROW = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'; // clinical.approve + read, pero alcance «own»
const PATIENT = '11111111-1111-4111-8111-111111111111';
const OTHER = '77777777-7777-4777-8777-777777777777';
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
  const actions = read('supabase/migrations/20261012280000_smyl_patient_360_actions.sql');
  const rx = read('supabase/migrations/20261125130000_smyl_prescriptions.sql');
  await db.exec(`
    alter table public.smyl_clinical_notes add column if not exists signed_hash text;
    alter table public.smyl_appointments add column if not exists status text not null default 'scheduled', add column if not exists starts_at timestamptz default now();
    alter table public.smyl_finance_charges add column if not exists appointment_id uuid, add column if not exists total_amount numeric;
    alter table public.smyl_clinical_evidence_studies add column display_name text not null default 'Estudio';
    alter table public.smyl_clinical_evidence_context_links drop constraint smyl_clinical_evidence_context_links_context_type_check;
    alter table public.smyl_clinical_evidence_context_links add constraint smyl_clinical_evidence_context_links_context_type_check check (context_type in ('clinical_note', 'procedure_execution'));
    create table public.smyl_prescriptions (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, patient_id uuid not null, appointment_id uuid, branch_id uuid, professional_id uuid, folio bigint, status text default 'issued', has_antibiotic boolean default false, issued_by uuid, issued_at timestamptz default now(), idempotency_key uuid default gen_random_uuid(), snapshot jsonb default '{}', unique (tenant_id, id));
    create table public.smyl_inventory_movements (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, patient_id uuid, appointment_id uuid, movement_type text, occurred_at timestamptz default now(), unique (tenant_id, id));
    create table public.smyl_patient_histories (patient_id uuid not null, tenant_id uuid not null, revision integer not null default 1, document jsonb not null default '{}', updated_by uuid, updated_at timestamptz not null default now(), primary key (tenant_id, patient_id));
    create table public.smyl_patient_clinical_background (tenant_id uuid not null, patient_id uuid not null, document jsonb not null default '{}', revision integer not null default 1, updated_by uuid, updated_at timestamptz not null default now(), primary key (tenant_id, patient_id));
    create table public.smyl_appointment_quote_links (tenant_id uuid, appointment_id uuid, proposal_id uuid, proposal_item_id text);
    insert into public.camila_pacientes(id, tenant_id, nombre) values ('${OTHER}', '${OWNER}', 'Otro');
    insert into auth.users(id) values ('${NARROW}') on conflict do nothing;
    insert into public.camila_usuarios(id, tenant_id, rol, nombre, activo) values ('${NARROW}', '${OWNER}', 'staff', 'Estrecho', true) on conflict do nothing;
    insert into public.smyl_roles(id, tenant_id, code, name, active) values ('f1000000-0000-4000-8000-0000000000a1', '${OWNER}', 'estrecho_t', 'Estrecho', true);
    insert into public.smyl_role_permissions(tenant_id, role_id, permission_key) values ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a1', 'clinical.read'), ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a1', 'clinical.approve');
    insert into public.smyl_member_roles(tenant_id, user_id, role_id) values ('${OWNER}', '${NARROW}', 'f1000000-0000-4000-8000-0000000000a1');
    insert into public.smyl_role_scopes(tenant_id, role_id, domain, scope) values ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a1', 'clinical', 'own');
    insert into public.smyl_member_branches(tenant_id, user_id, branch_id) values ('${OWNER}', '${OWNER}', '${BRANCH_A}') on conflict do nothing;
    grant select, insert, update on all tables in schema public to authenticated;`);
  await db.exec(actions.slice(actions.indexOf('create or replace function public.smyl_create_clinical_note'), actions.indexOf('create or replace function public.smyl_sign_clinical_note')));
  await db.exec(`alter table public.smyl_clinical_notes alter column status set default 'draft'`);
  await db.exec(guards.slice(guards.indexOf('create or replace function public.smyl_json_number'), guards.indexOf('create or replace function public.smyl_note_procedure_guard')));
  for (const sql of chain) await db.exec(sql);
  await db.exec(histories);
  await db.exec(migration); await db.exec(migration);
  await db.exec(`grant execute on all functions in schema public to authenticated;`);
  void rx;
  return db;
}
const as = (db, uid) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
const server = (db) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${OWNER}', false);`);
const appt = async (db, status, patient = PATIENT) => (await db.query(`insert into public.smyl_appointments(tenant_id, patient_id, branch_id, status) values ('${OWNER}', '${patient}', '${BRANCH_A}', '${status}') returning id`)).rows[0].id;
const count = async (db, table) => (await db.query(`select count(*)::int n from public.${table}`)).rows[0].n;

test('lo histórico se agrupa por cita sin crear filas; una cita cerrada sin nota se informa y no se convierte', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await server(db);
  const a1 = await appt(db, 'completed'), a2 = await appt(db, 'completed'), a3 = await appt(db, 'completed'), a4 = await appt(db, 'scheduled');
  // Notas de antes (sin atención): dos en la cita A1 (una firmada), una sin cita.
  await db.exec(`insert into public.smyl_clinical_notes(id, tenant_id, patient_id, appointment_id, note_type, status, document, created_by, updated_by)
    values ('c1c1c1c1-1111-4111-8111-c1c1c1c1c1c1', '${OWNER}', '${PATIENT}', '${a1}', 'progress', 'draft', '{"assessment":"a","plan":"b"}', '${OWNER}', '${OWNER}'),
           ('c2c2c2c2-2222-4222-8222-c2c2c2c2c2c2', '${OWNER}', '${PATIENT}', '${a1}', 'progress', 'draft', '{"assessment":"a","plan":"b"}', '${OWNER}', '${OWNER}'),
           ('c3c3c3c3-3333-4333-8333-c3c3c3c3c3c3', '${OWNER}', '${PATIENT}', null, 'progress', 'draft', '{"assessment":"a","plan":"b"}', '${OWNER}', '${OWNER}');
    update public.smyl_clinical_notes set status = 'signed', signed_by = '${OWNER}', signed_at = now(), signed_hash = 'h' where id = 'c1c1c1c1-1111-4111-8111-c1c1c1c1c1c1';
    insert into public.smyl_prescriptions(tenant_id, patient_id, appointment_id, folio) values ('${OWNER}', '${PATIENT}', '${a1}', 1);
    insert into public.smyl_inventory_movements(tenant_id, patient_id, appointment_id, movement_type) values ('${OWNER}', '${PATIENT}', '${a1}', 'consumption');`);
  // A3 ya tiene una atención real (alguien actuó sobre ella): deja de ser «cerrada sin registro».
  await as(db, OWNER);
  await db.exec(`select public.smyl_open_encounter('${PATIENT}', '${a3}', null, 'legado-0001', 'appointment')`);
  const before = { enc: await count(db, 'smyl_encounters'), perf: await count(db, 'smyl_procedure_performances') };

  const list = (await db.query(`select public.smyl_patient_encounters('${PATIENT}') l`)).rows[0].l;
  assert.equal(list.encounters.length, 1, 'solo la atención real');
  assert.deepEqual(list.legacy.map((g) => [g.appointment_id, g.notes, g.signed]), [[a1, 2, 1]], 'lo histórico se agrupa por cita');
  assert.deepEqual(list.closed_without_record.map((c) => c.appointment_id), [a2], 'solo la cita cerrada sin nota ni atención');
  assert.deepEqual(list.without_encounter.map((n) => n.id), ['c3c3c3c3-3333-4333-8333-c3c3c3c3c3c3'], 'la nota sin cita sigue aparte');
  assert.equal(list.legacy.length + list.closed_without_record.length > 0, true);

  const virtual = (await db.query(`select public.smyl_appointment_clinical_overview('${PATIENT}', '${a1}') o`)).rows[0].o;
  assert.equal(virtual.encounter.virtual, true); assert.equal(virtual.encounter.id, null); assert.equal(virtual.encounter.source, 'legacy');
  assert.equal(virtual.clinical.notes.length, 2);
  assert.equal(virtual.prescriptions.items[0].via, 'appointment'); assert.equal(virtual.inventory.items.length, 1);
  assert.deepEqual(virtual.finance, { restricted: false, linked_by: 'appointment', charges: 0, total: 0 });

  // Leer no crea ni convierte nada.
  assert.equal(await count(db, 'smyl_encounters'), before.enc); assert.equal(await count(db, 'smyl_procedure_performances'), before.perf);
  // La cita de otro paciente no se lee con este paciente.
  await server(db);
  const foreign = await appt(db, 'completed', OTHER);
  await as(db, OWNER);
  await assert.rejects(() => db.exec(`select public.smyl_appointment_clinical_overview('${PATIENT}', '${foreign}')`), /No tienes acceso a esta cita/);
  void a4;
});

test('el informe de migración cuenta lo que hay, lo que bajaría en el avance y exige alcance de toda la clínica', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await server(db);
  const a1 = await appt(db, 'completed'), a2 = await appt(db, 'completed');
  await db.exec(`insert into public.smyl_clinical_notes(id, tenant_id, patient_id, appointment_id, note_type, status, document, created_by, updated_by) values
    ('c1c1c1c1-1111-4111-8111-c1c1c1c1c1c1', '${OWNER}', '${PATIENT}', '${a1}', 'procedure', 'signed', ${J({ procedure: { type: 'surgery' } })}, '${OWNER}', '${OWNER}'),
    ('c2c2c2c2-2222-4222-8222-c2c2c2c2c2c2', '${OWNER}', '${PATIENT}', null, 'procedure', 'draft', ${J({ procedure: { type: 'none', site: { tooth: '99' } } })}, '${OWNER}', '${OWNER}')`);
  await as(db, OWNER);
  await db.query(`select * from public.smyl_sync_procedure_executions_v1('${PATIENT}', '22222222-2222-4222-8222-222222222222')`);
  await server(db);
  const exec = (await db.query(`select proposal_id, proposal_item_id from public.smyl_procedure_executions limit 1`)).rows[0];
  assert.ok(exec, 'el escenario deja una ejecución');
  await db.exec(`insert into public.smyl_appointment_quote_links values ('${OWNER}', '${a2}', '${exec.proposal_id}', '${exec.proposal_item_id}')`);

  await as(db, OWNER);
  const r = (await db.query(`select public.smyl_consulta_migration_report() r`)).rows[0].r;
  assert.equal(r.notes.total, 2); assert.equal(r.notes.signed, 1); assert.equal(r.notes.draft, 1);
  assert.equal(r.notes.without_encounter, 2); assert.equal(r.notes.without_encounter_with_appointment, 1);
  assert.equal(r.notes.signed_procedure_without_execution, 1);
  assert.equal(r.notes.signed_surgery_without_consent, 1);
  assert.equal(r.notes.draft_procedure_with_invalid_block, 1, 'el borrador con pieza inválida se detecta');
  assert.equal(r.appointments.completed_without_note, 1, 'A2 no tiene nota; A1 sí');
  assert.equal(r.appointments.completed_linked_to_concept_without_performance, 1, 'la cita ligada a un concepto sin realización: lo que bajaría en el avance');
  assert.equal(r.encounters.total, 0); assert.equal(r.performances.performed, 0);
  assert.equal(JSON.stringify(r).includes(PATIENT), false, 'sin datos personales');

  await as(db, NARROW);
  await assert.rejects(() => db.exec(`select public.smyl_consulta_migration_report()`), /alcance de toda la clínica/);
});

test('la migración es solo de lectura y no convierte citas en realizaciones', () => {
  assert.match(migration, /create or replace function public\.smyl_appointment_clinical_overview/);
  assert.match(migration, /create or replace function public\.smyl_consulta_migration_report/);
  assert.doesNotMatch(migration, /\b(insert into|delete from|alter table|create table|drop table)\b/i);
  assert.doesNotMatch(migration, /update public\./i);
  assert.match(migration, /grant execute on function public\.smyl_consulta_migration_report\(\) to authenticated;/);
});
