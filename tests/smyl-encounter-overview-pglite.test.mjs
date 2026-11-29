// Consulta · fase 3 — lectura por bloques de una atención, en un Postgres real en memoria (PGlite).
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
const migration = read('supabase/migrations/20261205130000_smyl_encounter_overview.sql');
const require = createRequire(import.meta.url);
let pgliteEntry;
try { pgliteEntry = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [resolve(process.env.SMYL_PGLITE_DIR)] : []), resolve('.')] }); }
catch (error) { if (error.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw error; }
const skip = pgliteEntry ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato en PostgreSQL.';

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CLINICIAN = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'; // clinical.read, sin finanzas ni inventario
const STOCKER = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';   // inventory.read, sin acceso clínico
const PATIENT = '11111111-1111-4111-8111-111111111111';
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
  await db.exec(`
    alter table public.smyl_clinical_notes add column if not exists signed_hash text;
    alter table public.smyl_appointments add column if not exists status text not null default 'scheduled', add column if not exists starts_at timestamptz default now();
    alter table public.smyl_finance_charges add column if not exists appointment_id uuid, add column if not exists total_amount numeric;
    create table public.smyl_prescriptions (id uuid primary key default gen_random_uuid(), tenant_id uuid, patient_id uuid, appointment_id uuid, folio bigint, status text default 'issued', has_antibiotic boolean default false, issued_at timestamptz default now(), snapshot jsonb default '{"diagnostico":"secreto"}');
    create table public.smyl_inventory_movements (id uuid primary key default gen_random_uuid(), tenant_id uuid, patient_id uuid, appointment_id uuid, movement_type text, occurred_at timestamptz default now());
    insert into auth.users(id) values ('${CLINICIAN}'), ('${STOCKER}') on conflict do nothing;
    insert into public.camila_usuarios(id, tenant_id, rol, nombre, activo) values ('${CLINICIAN}', '${OWNER}', 'staff', 'Clínico', true), ('${STOCKER}', '${OWNER}', 'staff', 'Almacén', true) on conflict do nothing;
    insert into public.smyl_roles(id, tenant_id, code, name, active) values
      ('f1000000-0000-4000-8000-0000000000a1', '${OWNER}', 'clinico_t', 'Clínico', true), ('f1000000-0000-4000-8000-0000000000a2', '${OWNER}', 'almacen_t', 'Almacén', true);
    insert into public.smyl_role_permissions(tenant_id, role_id, permission_key) values
      ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a1', 'clinical.read'), ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a2', 'inventory.read');
    insert into public.smyl_member_roles(tenant_id, user_id, role_id) values ('${OWNER}', '${CLINICIAN}', 'f1000000-0000-4000-8000-0000000000a1'), ('${OWNER}', '${STOCKER}', 'f1000000-0000-4000-8000-0000000000a2');
    insert into public.smyl_role_scopes(tenant_id, role_id, domain, scope) values ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a1', 'clinical', 'clinic');
    insert into public.smyl_member_branches(tenant_id, user_id, branch_id) values ('${OWNER}', '${OWNER}', '${BRANCH_A}') on conflict do nothing;
    grant select, insert, update on all tables in schema public to authenticated;`);
  const rpcs = read('supabase/migrations/20261012280000_smyl_patient_360_actions.sql');
  await db.exec(rpcs.slice(rpcs.indexOf('create or replace function public.smyl_create_clinical_note'), rpcs.indexOf('create or replace function public.smyl_sign_clinical_note')));
  await db.exec(`alter table public.smyl_clinical_notes alter column status set default 'draft'`);
  await db.exec(phase1); await db.exec(phase2); await db.exec(migration); await db.exec(migration);
  await db.exec(`grant execute on all functions in schema public to authenticated;`);
  return db;
}
const as = (db, uid) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
const server = (db) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${OWNER}', false);`);
const overview = async (db, id) => (await db.query(`select public.smyl_encounter_overview('${id}') o`)).rows[0].o;

test('cada bloque de la atención se decide con su propio permiso y un bloque sin acceso dice «restringido», no cero', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await server(db);
  const appt = (await db.query(`insert into public.smyl_appointments(tenant_id, patient_id, branch_id) values ('${OWNER}', '${PATIENT}', '${BRANCH_A}') returning id`)).rows[0].id;
  await db.exec(`insert into public.smyl_prescriptions(tenant_id, patient_id, appointment_id, folio) values ('${OWNER}', '${PATIENT}', '${appt}', 7);
    insert into public.smyl_inventory_movements(tenant_id, patient_id, appointment_id, movement_type) values ('${OWNER}', '${PATIENT}', '${appt}', 'consumption');
    insert into public.smyl_finance_charges(id, tenant_id, patient_id, status, idempotency_key, created_by, concept, quantity, unit_price, discount_amount, tax_amount, total_amount, appointment_id)
      values (gen_random_uuid(), '${OWNER}', '${PATIENT}', 'open', gen_random_uuid(), '${OWNER}', 'Resina', 1, 600, 0, 0, 600, '${appt}')`);
  await as(db, OWNER);
  const enc = (await db.query(`select * from public.smyl_open_encounter('${PATIENT}', '${appt}', null, 'atencion-ov-01', 'appointment')`)).rows[0];
  await db.exec(`select public.smyl_create_clinical_note('c1c1c1c1-1111-4111-8111-c1c1c1c1c1c1', '${PATIENT}', '${appt}', null, 'progress', ${J({ assessment: 'a', plan: 'b' })})`);

  // Dueño: ve todo, con importes y con folios, pero sin copiar el diagnóstico de la receta.
  const full = await overview(db, enc.id);
  assert.equal(full.encounter.source, 'appointment');
  assert.equal(full.clinical.restricted, false);
  assert.equal(full.clinical.notes.length, 1);
  assert.equal(full.prescriptions.items[0].folio, 7);
  assert.equal(JSON.stringify(full.prescriptions).includes('secreto'), false, 'no copia diagnóstico ni indicaciones');
  assert.equal(full.inventory.items.length, 1);
  assert.equal(Number(full.finance.total), 600);
  assert.equal(full.finance.restricted, false);

  // Clínico sin finanzas ni inventario: lo clínico se ve, esos dos bloques salen restringidos (no ceros).
  await as(db, CLINICIAN);
  const clinical = await overview(db, enc.id);
  assert.equal(clinical.clinical.notes.length, 1);
  assert.deepEqual(clinical.finance, { restricted: true });
  assert.deepEqual(clinical.inventory, { restricted: true });
  assert.equal(JSON.stringify(clinical).includes('600'), false, 'ningún importe llega sin permiso financiero');

  // Lector de inventario sin acceso clínico: no ve ni la atención ni al paciente.
  await as(db, STOCKER);
  await assert.rejects(() => db.exec(`select public.smyl_encounter_overview('${enc.id}')`), /No tienes acceso a esta atención/);
  await assert.rejects(() => db.exec(`select public.smyl_patient_encounters('${PATIENT}')`), /No tienes acceso clínico/);
});

test('una atención sin cita no inventa vínculos y lo histórico sale aparte como «sin atención asociada»', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await as(db, OWNER);
  const walk = (await db.query(`select * from public.smyl_open_encounter('${PATIENT}', null, null, 'atencion-ov-02', 'walk_in')`)).rows[0];
  await db.exec(`select public.smyl_create_clinical_note('c2c2c2c2-2222-4222-8222-c2c2c2c2c2c2', '${PATIENT}', null, null, 'progress', ${J({ assessment: 'a', plan: 'b' })})`);
  await db.exec(`select public.smyl_create_clinical_note('c3c3c3c3-3333-4333-8333-c3c3c3c3c3c3', '${PATIENT}', null, null, 'progress', ${J({ assessment: 'a', plan: 'b' })})`);
  await db.exec(`select public.smyl_link_note_to_encounter('c2c2c2c2-2222-4222-8222-c2c2c2c2c2c2', '${walk.id}')`);

  const ov = await overview(db, walk.id);
  assert.equal(ov.prescriptions.linked_by, 'none'); assert.deepEqual(ov.prescriptions.items, []);
  assert.equal(ov.inventory.linked_by, 'none');
  assert.equal(ov.finance.linked_by, 'none'); assert.equal(Number(ov.finance.charges), 0);
  assert.equal(ov.clinical.notes.length, 1, 'solo la nota ligada pertenece a la atención');

  const list = (await db.query(`select public.smyl_patient_encounters('${PATIENT}') l`)).rows[0].l;
  assert.equal(list.encounters.length, 1);
  assert.equal(list.encounters[0].notes, 1);
  assert.deepEqual(list.without_encounter.map((n) => n.id), ['c3c3c3c3-3333-4333-8333-c3c3c3c3c3c3'], 'la nota sin ligar no se presenta como atención');
});

test('la migración es de solo lectura y concede solo ejecución', () => {
  assert.match(migration, /create or replace function public\.smyl_encounter_overview\(p_encounter_id uuid\)/);
  assert.match(migration, /'restricted', true/);
  assert.match(migration, /public\.smyl_can_access_finance_patient\(v_tenant, v_enc\.patient_id, v_enc\.branch_id\)/);
  assert.doesNotMatch(migration, /\b(insert into|update public|delete from|alter table|create table)\b/i);
  assert.doesNotMatch(migration, /snapshot/i, 'no copia el contenido de la receta');
  assert.match(migration, /grant execute on function public\.smyl_encounter_overview\(uuid\) to authenticated;/);
});
