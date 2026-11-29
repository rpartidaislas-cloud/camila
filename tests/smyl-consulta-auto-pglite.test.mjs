// Consulta · fase B — la consulta nace con el primer registro clínico, en un Postgres real en memoria (PGlite).
// Requiere @electric-sql/pglite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test <este archivo>
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const names = ['20261205110000_smyl_procedure_performances', '20261205120000_smyl_encounters', '20261205130000_smyl_encounter_overview', '20261205140000_smyl_consulta_relations', '20261205150000_smyl_history_proposals'];
const chain = names.map((n) => read(`supabase/migrations/${n}.sql`));
const migration = read('supabase/migrations/20261205170000_smyl_consulta_auto.sql');
const rxMigration = read('supabase/migrations/20261125130000_smyl_prescriptions.sql');
const require = createRequire(import.meta.url);
let pgliteEntry;
try { pgliteEntry = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [resolve(process.env.SMYL_PGLITE_DIR)] : []), resolve('.')] }); }
catch (error) { if (error.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw error; }
const skip = pgliteEntry ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato en PostgreSQL.';

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';   // una sola sucursal (A)
const MULTI = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';   // clinical.write, dos sucursales
const STOCK = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';   // inventory.read, sin escritura clínica
const PATIENT = '11111111-1111-4111-8111-111111111111';
const BRANCH_A = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const BRANCH_B = 'cccccccc-cccc-4ccc-8ccc-dddddddddddd';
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
    alter table public.smyl_clinical_evidence_studies add column display_name text not null default 'Estudio', add column appointment_id uuid, add column created_at timestamptz default now();
    alter table public.smyl_clinical_evidence_context_links drop constraint smyl_clinical_evidence_context_links_context_type_check;
    alter table public.smyl_clinical_evidence_context_links add constraint smyl_clinical_evidence_context_links_context_type_check check (context_type in ('clinical_note', 'procedure_execution'));
    create table public.smyl_prescriptions (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, patient_id uuid not null, appointment_id uuid, branch_id uuid, professional_id uuid, folio bigint, status text default 'issued', has_antibiotic boolean default false, issued_by uuid, issued_at timestamptz default now(), idempotency_key uuid default gen_random_uuid(), snapshot jsonb default '{}', unique (tenant_id, id));
    ${guard}
    create trigger smyl_prescriptions_guard_trg before update or delete on public.smyl_prescriptions for each row execute function public.smyl_prescriptions_guard();
    create table public.smyl_inventory_movements (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, patient_id uuid, appointment_id uuid, movement_type text, occurred_at timestamptz default now(), unique (tenant_id, id));
    create table public.smyl_patient_histories (tenant_id uuid, patient_id uuid, revision integer, primary key (tenant_id, patient_id));
    create table public.smyl_patient_clinical_background (tenant_id uuid, patient_id uuid, revision integer, primary key (tenant_id, patient_id));
    insert into auth.users(id) values ('${MULTI}'), ('${STOCK}') on conflict do nothing;
    insert into public.camila_usuarios(id, tenant_id, rol, nombre, activo) values ('${MULTI}', '${OWNER}', 'staff', 'Multi', true), ('${STOCK}', '${OWNER}', 'staff', 'Almacén', true) on conflict do nothing;
    insert into public.smyl_branches(id, tenant_id, name) values ('${BRANCH_B}', '${OWNER}', 'Sucursal B') on conflict do nothing;
    insert into public.smyl_roles(id, tenant_id, code, name, active) values ('f1000000-0000-4000-8000-0000000000a1', '${OWNER}', 'multi_t', 'Multi', true), ('f1000000-0000-4000-8000-0000000000a2', '${OWNER}', 'almacen_t', 'Almacén', true);
    insert into public.smyl_role_permissions(tenant_id, role_id, permission_key) values ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a1', 'clinical.write'), ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a1', 'clinical.read'), ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a2', 'inventory.read');
    insert into public.smyl_member_roles(tenant_id, user_id, role_id) values ('${OWNER}', '${MULTI}', 'f1000000-0000-4000-8000-0000000000a1'), ('${OWNER}', '${STOCK}', 'f1000000-0000-4000-8000-0000000000a2');
    insert into public.smyl_role_scopes(tenant_id, role_id, domain, scope) values ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a1', 'clinical', 'clinic'), ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a2', 'clinical', 'clinic');
    insert into public.smyl_member_branches(tenant_id, user_id, branch_id) values ('${OWNER}', '${OWNER}', '${BRANCH_A}'), ('${OWNER}', '${MULTI}', '${BRANCH_A}'), ('${OWNER}', '${MULTI}', '${BRANCH_B}') on conflict do nothing;
    grant select, insert, update on all tables in schema public to authenticated;`);
  const rpcs = read('supabase/migrations/20261012280000_smyl_patient_360_actions.sql');
  await db.exec(rpcs.slice(rpcs.indexOf('create or replace function public.smyl_create_clinical_note'), rpcs.indexOf('create or replace function public.smyl_sign_clinical_note')));
  await db.exec(`alter table public.smyl_clinical_notes alter column status set default 'draft'`);
  for (const sql of chain) await db.exec(sql);
  await db.exec(migration); await db.exec(migration); // idempotente
  await db.exec(`grant execute on all functions in schema public to authenticated;`);
  return db;
}
const as = (db, uid) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
const server = (db) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${OWNER}', false);`);
const count = async (db, table, where = 'true') => (await db.query(`select count(*)::int n from public.${table} where ${where}`)).rows[0].n;
const note = (id, appt) => `select public.smyl_create_clinical_note('${id}', '${PATIENT}', ${appt ? `'${appt}'` : 'null'}, null, 'progress', ${J({ assessment: 'a', plan: 'b' })})`;
const appt = async (db, branch = BRANCH_A, status = 'scheduled') => (await db.query(`insert into public.smyl_appointments(tenant_id, patient_id, branch_id, status) values ('${OWNER}', '${PATIENT}', '${branch}', '${status}') returning id`)).rows[0].id;
const noteEnc = async (db, id) => (await db.query(`select encounter_id from public.smyl_clinical_notes where id = '${id}'`)).rows[0].encounter_id;

test('la primera nota abre la consulta (con cita: la de la cita; sin cita: una sin cita) y la segunda la reutiliza; sin registro no hay consulta', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await server(db);
  const a1 = await appt(db), a2 = await appt(db);
  assert.equal(await count(db, 'smyl_encounters'), 0, 'abrir pantallas o crear citas no crea consultas');
  await as(db, OWNER);
  await db.exec(note('c1c1c1c1-1111-4111-8111-c1c1c1c1c1c1', a1));
  const e1 = await noteEnc(db, 'c1c1c1c1-1111-4111-8111-c1c1c1c1c1c1');
  assert.ok(e1, 'la nota con cita abrió la consulta de la cita');
  await db.exec(note('c2c2c2c2-2222-4222-8222-c2c2c2c2c2c2', a1));
  assert.equal(await noteEnc(db, 'c2c2c2c2-2222-4222-8222-c2c2c2c2c2c2'), e1, 'otra nota de la misma cita: la misma consulta');
  await db.exec(note('c3c3c3c3-3333-4333-8333-c3c3c3c3c3c3', a2));
  assert.notEqual(await noteEnc(db, 'c3c3c3c3-3333-4333-8333-c3c3c3c3c3c3'), e1, 'otra cita, otra consulta');
  await db.exec(note('c4c4c4c4-4444-4444-8444-c4c4c4c4c4c4', null));
  const walk = await noteEnc(db, 'c4c4c4c4-4444-4444-8444-c4c4c4c4c4c4');
  assert.ok(walk, 'sin cita también abre consulta (una sola sucursal)');
  await db.exec(note('c5c5c5c5-5555-4555-8555-c5c5c5c5c5c5', null));
  assert.equal(await noteEnc(db, 'c5c5c5c5-5555-4555-8555-c5c5c5c5c5c5'), walk, 'la siguiente nota sin cita reutiliza la consulta abierta');
  await server(db);
  const rows = (await db.query(`select source, status, branch_id from public.smyl_encounters order by opened_at`)).rows;
  assert.deepEqual(rows.map((r) => r.source).sort(), ['appointment', 'appointment', 'walk_in']);
  assert.ok(rows.every((r) => r.branch_id === BRANCH_A));
});

test('una consulta sin cita de días anteriores se cierra al abrir la nueva, y nunca se borra nada', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await server(db);
  await db.exec(`insert into public.smyl_encounters(id, tenant_id, patient_id, branch_id, source, idempotency_key, opened_by, opened_at)
    values ('e0e0e0e0-0000-4000-8000-e0e0e0e0e0e0', '${OWNER}', '${PATIENT}', '${BRANCH_A}', 'walk_in', 'vieja-0000001', '${OWNER}', now() - interval '30 hours')`);
  await as(db, OWNER);
  await db.exec(note('c1c1c1c1-1111-4111-8111-c1c1c1c1c1c1', null));
  const fresh = await noteEnc(db, 'c1c1c1c1-1111-4111-8111-c1c1c1c1c1c1');
  assert.notEqual(fresh, 'e0e0e0e0-0000-4000-8000-e0e0e0e0e0e0');
  await server(db);
  const old = (await db.query(`select status, closed_by from public.smyl_encounters where id = 'e0e0e0e0-0000-4000-8000-e0e0e0e0e0e0'`)).rows[0];
  assert.deepEqual(old, { status: 'closed', closed_by: OWNER });
  assert.equal(await count(db, 'smyl_encounters'), 2, 'la vieja se conserva');
});

test('recetas y consumos también abren la consulta; una recepción de inventario y la evidencia no; sin permiso clínico el registro se guarda igual', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await server(db);
  const a1 = await appt(db);
  await as(db, OWNER);
  // Receta con cita, sin nota previa
  await db.exec(`insert into public.smyl_prescriptions(tenant_id, patient_id, appointment_id, branch_id, folio) values ('${OWNER}', '${PATIENT}', '${a1}', '${BRANCH_A}', 1)`);
  const rx = (await db.query(`select encounter_id from public.smyl_prescriptions where folio = 1`)).rows[0].encounter_id;
  assert.ok(rx, 'la receta abrió la consulta de la cita');
  // Consumo sin cita: abre/reutiliza la consulta sin cita; una recepción (sin paciente) no abre nada
  await db.exec(`insert into public.smyl_inventory_movements(tenant_id, patient_id, movement_type) values ('${OWNER}', '${PATIENT}', 'consumption')`);
  const inv = (await db.query(`select encounter_id from public.smyl_inventory_movements where movement_type = 'consumption'`)).rows[0].encounter_id;
  assert.ok(inv && inv !== rx);
  const before = await count(db, 'smyl_encounters');
  await db.exec(`insert into public.smyl_inventory_movements(tenant_id, patient_id, movement_type) values ('${OWNER}', null, 'receipt')`);
  assert.equal(await count(db, 'smyl_encounters'), before, 'una recepción de inventario no abre consulta');
  // La evidencia NO abre consultas (la liga Revisión profesional a la consulta abierta).
  const before2 = await count(db, 'smyl_encounters');
  await db.exec(`insert into public.smyl_clinical_evidence_studies(id, tenant_id, patient_id) values ('e6e6e6e6-6666-4666-8666-e6e6e6e6e6e6', '${OWNER}', '${PATIENT}')`);
  assert.equal(await count(db, 'smyl_encounters'), before2);

  // Sin permiso de escritura clínica (inventario): el consumo se guarda igual, sin abrir consulta.
  await as(db, STOCK);
  const n = await count(db, 'smyl_encounters');
  await db.exec(`insert into public.smyl_inventory_movements(tenant_id, patient_id, movement_type) values ('${OWNER}', '${PATIENT}', 'consumption')`);
  assert.equal(await count(db, 'smyl_encounters'), n);
  // …pero si ya hay una consulta abierta de la cita, el consumo de inventario sí se liga a ella (comportamiento de la fase 4)
  await db.exec(`insert into public.smyl_inventory_movements(tenant_id, patient_id, appointment_id, movement_type) values ('${OWNER}', '${PATIENT}', '${a1}', 'consumption')`);
  assert.equal((await db.query(`select encounter_id from public.smyl_inventory_movements where appointment_id = '${a1}'`)).rows[0].encounter_id, rx);
});

test('con varias sucursales y sin cita no se crea consulta, pero la nota se guarda; con la sucursal de la receta sí', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await as(db, MULTI);
  await db.exec(note('c1c1c1c1-1111-4111-8111-c1c1c1c1c1c1', null));
  assert.equal(await noteEnc(db, 'c1c1c1c1-1111-4111-8111-c1c1c1c1c1c1'), null, 'ambigua: sin consulta, nota guardada');
  assert.equal((await db.query(`select count(*)::int n from public.smyl_clinical_notes`)).rows[0].n, 1);
  await db.exec(`insert into public.smyl_prescriptions(tenant_id, patient_id, branch_id, folio) values ('${OWNER}', '${PATIENT}', '${BRANCH_B}', 7)`);
  const enc = (await db.query(`select e.branch_id from public.smyl_prescriptions r join public.smyl_encounters e on e.id = r.encounter_id where r.folio = 7`)).rows[0];
  assert.equal(enc.branch_id, BRANCH_B, 'la sucursal de la receta resuelve la ambigüedad');
});

test('es atómico: si el registro falla, no queda ninguna consulta; y la bandera de contenido no depende de quién mira', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await as(db, OWNER);
  await assert.rejects(() => db.exec(`insert into public.smyl_clinical_notes(id, tenant_id, patient_id, note_type, status, document, created_by, updated_by)
    values ('f0f0f0f0-0000-4000-8000-f0f0f0f0f0f0', '${OWNER}', '${PATIENT}', 'progress', 'draft', '{}', '99999999-9999-4999-8999-999999999999', '${OWNER}')`), /foreign key|violates/i); // falla DESPUÉS de que corre el disparador
  await server(db);
  assert.equal(await count(db, 'smyl_encounters'), 0, 'el registro falló y con él la consulta (misma transacción)');

  // Consulta abierta a mano y vacía: sin contenido; con una receta: con contenido aunque el lector no vea recetas ni cobros
  await as(db, OWNER);
  const manual = (await db.query(`select * from public.smyl_open_encounter('${PATIENT}', null, null, 'manual-000001', 'walk_in')`)).rows[0];
  let list = (await db.query(`select public.smyl_patient_encounters('${PATIENT}') l`)).rows[0].l;
  assert.deepEqual(list.encounters.map((e) => e.has_content), [false], 'la consulta vacía se marca vacía (y sigue en la lista)');
  await server(db);
  await db.exec(`insert into public.smyl_prescriptions(tenant_id, patient_id, encounter_id, branch_id, folio) values ('${OWNER}', '${PATIENT}', '${manual.id}', '${BRANCH_A}', 9)`);
  await as(db, MULTI);
  list = (await db.query(`select public.smyl_patient_encounters('${PATIENT}') l`)).rows[0].l;
  assert.deepEqual(list.encounters.map((e) => e.has_content), [true], 'con solo una receta ya tiene contenido, sin permisos de finanzas ni inventario');

  // Evidencia ligada desde Revisión profesional (tabla de otra migración): también cuenta, y una revocada no.
  await server(db);
  await db.exec(`create table public.smyl_encounter_evidence_links (id uuid primary key default gen_random_uuid(), tenant_id uuid, patient_id uuid, encounter_id uuid, source_type text, source_id text, revoked_at timestamptz);
    grant select on public.smyl_encounter_evidence_links to authenticated;
    insert into public.smyl_encounters(id, tenant_id, patient_id, branch_id, source, idempotency_key, opened_by) values ('e7e7e7e7-7777-4777-8777-e7e7e7e7e7e7', '${OWNER}', '${PATIENT}', '${BRANCH_A}', 'walk_in', 'solo-evidencia-1', '${OWNER}'), ('e8e8e8e8-8888-4888-8888-e8e8e8e8e8e8', '${OWNER}', '${PATIENT}', '${BRANCH_A}', 'walk_in', 'evidencia-revoc-1', '${OWNER}');
    insert into public.smyl_encounter_evidence_links(tenant_id, patient_id, encounter_id, source_type, source_id) values ('${OWNER}', '${PATIENT}', 'e7e7e7e7-7777-4777-8777-e7e7e7e7e7e7', 'patient_file', 'f1');
    insert into public.smyl_encounter_evidence_links(tenant_id, patient_id, encounter_id, source_type, source_id, revoked_at) values ('${OWNER}', '${PATIENT}', 'e8e8e8e8-8888-4888-8888-e8e8e8e8e8e8', 'patient_file', 'f2', now())`);
  const flags = (await db.query(`select id, public.smyl_encounter_has_content(tenant_id, id) as c from public.smyl_encounters where id in ('e7e7e7e7-7777-4777-8777-e7e7e7e7e7e7', 'e8e8e8e8-8888-4888-8888-e8e8e8e8e8e8') order by id`)).rows;
  assert.deepEqual(flags.map((f) => f.c), [true, false], 'solo la evidencia vigente da contenido');
});

test('la migración es aditiva y nunca borra consultas ni bloquea un registro', () => {
  assert.match(migration, /create or replace function public\.smyl_ensure_encounter/);
  assert.match(migration, /exception when others then\s+raise warning/);
  assert.match(migration, /interval '18 hours'/);
  assert.match(migration, /revoke all on function public\.smyl_ensure_encounter\(uuid, uuid, uuid, uuid\) from public, anon, authenticated;/);
  assert.doesNotMatch(migration, /\bdelete from\b|\bdrop table\b|\btruncate\b/i);
  assert.doesNotMatch(migration, /create or replace function public\.smyl_encounter_overview/, 'no pisa la lectura de la consulta de otras ramas');
  assert.doesNotMatch(migration, /alter table public\.smyl_clinical_evidence_studies/);
});
