// Consulta · fase 2 — ancla de atención (`smyl_encounters`) en un Postgres real en memoria (PGlite).
// Requiere @electric-sql/pglite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test <este archivo>
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const phase1 = read('supabase/migrations/20261205110000_smyl_procedure_performances.sql');
const migration = read('supabase/migrations/20261205120000_smyl_encounters.sql');
const require = createRequire(import.meta.url);
let pgliteEntry;
try { pgliteEntry = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [resolve(process.env.SMYL_PGLITE_DIR)] : []), resolve('.')] }); }
catch (error) { if (error.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw error; }
const skip = pgliteEntry ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato en PostgreSQL.';

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const NOBODY = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const PATIENT = '11111111-1111-4111-8111-111111111111';
const TREATMENT = '22222222-2222-4222-8222-222222222222';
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
  await db.exec(`alter table public.smyl_clinical_notes add column if not exists signed_hash text;
    alter table public.smyl_appointments add column if not exists status text not null default 'scheduled';
    insert into auth.users(id) values ('${NOBODY}') on conflict do nothing;
    insert into public.camila_usuarios(id, tenant_id, rol, nombre, activo) values ('${NOBODY}', '${OWNER}', 'staff', 'Sin permisos', true) on conflict do nothing;
    insert into public.smyl_branches(id, tenant_id, name) values ('${BRANCH_B}', '${OWNER}', 'Sucursal B') on conflict do nothing;
    insert into public.smyl_member_branches(tenant_id, user_id, branch_id) values ('${OWNER}', '${OWNER}', '${BRANCH_A}') on conflict do nothing;
    grant select, insert, update on all tables in schema public to authenticated;`);
  const rpcs = read('supabase/migrations/20261012280000_smyl_patient_360_actions.sql');
  await db.exec(rpcs.slice(rpcs.indexOf('create or replace function public.smyl_create_clinical_note'), rpcs.indexOf('create or replace function public.smyl_sign_clinical_note')));
  await db.exec(`alter table public.smyl_clinical_notes alter column status set default 'draft'`);
  await db.exec(phase1);
  await db.exec(migration);
  await db.exec(migration); // idempotente
  await db.exec(`grant execute on all functions in schema public to authenticated;`);
  return db;
}
const as = (db, uid) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
const server = (db) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${OWNER}', false);`);
const fails = (db, sql, re) => assert.rejects(() => db.exec(sql), re);
const appt = async (db, { status = 'scheduled', branch = BRANCH_A, patient = PATIENT } = {}) =>
  (await db.query(`insert into public.smyl_appointments(tenant_id, patient_id, branch_id, status) values ('${OWNER}', '${patient}', '${branch}', '${status}') returning id`)).rows[0].id;
const open = async (db, args) => (await db.query(`select * from public.smyl_open_encounter(${args})`)).rows[0];

test('abrir una atención es idempotente, hereda la sucursal de la cita y no toca la cita', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await server(db);
  const a1 = await appt(db);
  const before = (await db.query(`select count(*)::int n from public.smyl_appointments`)).rows[0].n;
  await as(db, OWNER);

  const first = await open(db, `'${PATIENT}', '${a1}', null, 'tab-uno-0001', 'appointment'`);
  assert.equal(first.status, 'open'); assert.equal(first.source, 'appointment'); assert.equal(first.branch_id, BRANCH_A);
  // Misma cita desde otra pestaña (otra clave) y reintento con la misma clave: la misma atención.
  assert.equal((await open(db, `'${PATIENT}', '${a1}', null, 'tab-dos-0002', 'appointment'`)).id, first.id);
  assert.equal((await open(db, `'${PATIENT}', '${a1}', null, 'tab-uno-0001', 'appointment'`)).id, first.id);
  assert.equal((await db.query(`select count(*)::int n from public.smyl_encounters`)).rows[0].n, 1);
  // La misma clave no sirve para otro paciente
  await fails(db, `select public.smyl_open_encounter('99999999-9999-4999-8999-999999999999', null, '${BRANCH_A}', 'tab-uno-0001', 'walk_in')`, /No tienes permiso|otro paciente/);

  // Sin cita: sucursal única del usuario; con dos, hay que elegir. No crea citas.
  const walk = await open(db, `'${PATIENT}', null, null, 'sin-cita-0001', 'walk_in'`);
  assert.equal(walk.source, 'walk_in'); assert.equal(walk.appointment_id, null); assert.equal(walk.branch_id, BRANCH_A);
  await server(db);
  await db.exec(`insert into public.smyl_member_branches(tenant_id, user_id, branch_id) values ('${OWNER}', '${OWNER}', '${BRANCH_B}')`);
  await as(db, OWNER);
  await fails(db, `select public.smyl_open_encounter('${PATIENT}', null, null, 'sin-cita-0002', 'walk_in')`, /Elige la sucursal/);
  assert.equal((await open(db, `'${PATIENT}', null, '${BRANCH_B}', 'sin-cita-0002', 'consulta'`)).branch_id, BRANCH_B);
  await server(db);
  assert.equal((await db.query(`select count(*)::int n from public.smyl_appointments`)).rows[0].n, before, 'abrir atenciones no crea citas');
});

test('la cita debe ser del paciente, estar vigente y coincidir en sucursal; sin permiso clínico no se abre', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await server(db);
  const cancelled = await appt(db, { status: 'cancelled' });
  const good = await appt(db);
  await db.exec(`insert into public.camila_pacientes(id, tenant_id, nombre) values ('77777777-7777-4777-8777-777777777777', '${OWNER}', 'Otro')`);
  const other = await appt(db, { patient: '77777777-7777-4777-8777-777777777777' });
  await as(db, OWNER);
  await fails(db, `select public.smyl_open_encounter('${PATIENT}', '${cancelled}', null, 'cancelada-0001', 'appointment')`, /cancelada/);
  await fails(db, `select public.smyl_open_encounter('${PATIENT}', '${other}', null, 'ajena-000001', 'appointment')`, /no pertenece/);
  await fails(db, `select public.smyl_open_encounter('${PATIENT}', '${good}', '${BRANCH_B}', 'sucursal-0001', 'appointment')`, /no coincide/);
  await fails(db, `select public.smyl_open_encounter('${PATIENT}', null, '${BRANCH_A}', 'corta', 'walk_in')`, /Falta la clave/);
  await as(db, NOBODY);
  await fails(db, `select public.smyl_open_encounter('${PATIENT}', '${good}', null, 'sin-permiso-01', 'appointment')`, /No tienes permiso/);
  // Respaldo en BD: dos atenciones abiertas para la misma cita no pueden existir ni saltándose la RPC.
  await server(db);
  await db.exec(`insert into public.smyl_encounters(tenant_id, patient_id, branch_id, appointment_id, source, idempotency_key, opened_by) values ('${OWNER}', '${PATIENT}', '${BRANCH_A}', '${good}', 'appointment', 'directa-00001', '${OWNER}')`);
  await fails(db, `insert into public.smyl_encounters(tenant_id, patient_id, branch_id, appointment_id, source, idempotency_key, opened_by) values ('${OWNER}', '${PATIENT}', '${BRANCH_A}', '${good}', 'appointment', 'directa-00002', '${OWNER}')`, /duplicate key|unique/i);
});

test('cerrar no cambia la cita, es idempotente y no se reabre; las notas heredan la atención y las realizaciones también', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await server(db);
  const a1 = await appt(db);
  await as(db, OWNER);
  const enc = await open(db, `'${PATIENT}', '${a1}', null, 'atencion-0001', 'appointment'`);
  const found = (await db.query(`select (public.smyl_find_open_encounter('${PATIENT}', '${a1}')).id as id`)).rows[0].id;
  assert.equal(found, enc.id, 'reanudar recupera la atención de la cita');
  const walk = await open(db, `'${PATIENT}', null, null, 'sin-cita-0009', 'walk_in'`);
  assert.equal((await db.query(`select (public.smyl_find_open_encounter('${PATIENT}', null)).id as id`)).rows[0].id, walk.id, 'sin cita recupera la última abierta de la persona');

  // Una nota con cita se liga sola a la atención abierta; una sin cita, con la RPC; la de otro paciente no.
  await db.exec(`select public.smyl_create_clinical_note('c1c1c1c1-1111-4111-8111-c1c1c1c1c1c1', '${PATIENT}', '${a1}', null, 'progress', ${J({ assessment: 'a', plan: 'b' })})`);
  assert.equal((await db.query(`select encounter_id from public.smyl_clinical_notes where id = 'c1c1c1c1-1111-4111-8111-c1c1c1c1c1c1'`)).rows[0].encounter_id, enc.id);
  await db.exec(`select public.smyl_create_clinical_note('c2c2c2c2-2222-4222-8222-c2c2c2c2c2c2', '${PATIENT}', null, null, 'progress', ${J({ assessment: 'a', plan: 'b' })})`);
  assert.equal((await db.query(`select encounter_id from public.smyl_clinical_notes where id = 'c2c2c2c2-2222-4222-8222-c2c2c2c2c2c2'`)).rows[0].encounter_id, null, 'sin cita ni ligadura, queda sin atención');
  await db.exec(`select public.smyl_link_note_to_encounter('c2c2c2c2-2222-4222-8222-c2c2c2c2c2c2', '${walk.id}')`);
  await db.exec(`select public.smyl_link_note_to_encounter('c2c2c2c2-2222-4222-8222-c2c2c2c2c2c2', '${walk.id}')`); // idempotente
  await fails(db, `select public.smyl_link_note_to_encounter('c2c2c2c2-2222-4222-8222-c2c2c2c2c2c2', '${enc.id}')`, /ya pertenece a una atención/);

  // Realización: hereda la atención de la nota firmada del procedimiento.
  await db.query(`select * from public.smyl_sync_procedure_executions_v1('${PATIENT}', '${TREATMENT}')`);
  const exec = (await db.query(`select id from public.smyl_list_procedure_executions_v1('${PATIENT}', '${TREATMENT}') limit 1`)).rows[0].id;
  const note = 'd4d4d4d4-4444-4444-8444-d4d4d4d4d4d4';
  await db.query(`select public.smyl_create_procedure_note_v1('${exec}', '${note}', '${a1}', null, null, ${J({ assessment: '', plan: 'x', procedure: { v: 3, type: 'none', site: { tooth: '36', confirmed: true, confirmed_tooth: '36' }, checks: { allergies_reviewed: true } } })})`);
  assert.equal((await db.query(`select encounter_id from public.smyl_clinical_notes where id = '${note}'`)).rows[0].encounter_id, enc.id);
  await server(db);
  await db.exec(`update public.smyl_clinical_notes set status = 'signed', signed_by = '${OWNER}', signed_at = now(), signed_hash = 'h' where id = '${note}'`);
  assert.equal((await db.query(`select encounter_id from public.smyl_procedure_performances where execution_id = '${exec}'`)).rows[0].encounter_id, enc.id);
  await fails(db, `select public.smyl_link_note_to_encounter('${note}', '${walk.id}')`, /ya pertenece a una atención/);

  // Cerrar: idempotente, no cambia la cita, no se reabre; una nota nueva con cita ya no se liga a una atención cerrada.
  await as(db, OWNER);
  await db.exec(`select public.smyl_close_encounter('${enc.id}')`);
  const closed = (await db.query(`select * from public.smyl_close_encounter('${enc.id}')`)).rows[0];
  assert.equal(closed.status, 'closed'); assert.equal(closed.revision, 2, 'cerrar dos veces no suma revisiones');
  await server(db);
  assert.equal((await db.query(`select status from public.smyl_appointments where id = '${a1}'`)).rows[0].status, 'scheduled', 'la cita sigue siendo de Agenda');
  await fails(db, `update public.smyl_encounters set status = 'open', closed_at = null where id = '${enc.id}'`, /no se reabre/);
  await fails(db, `update public.smyl_encounters set branch_id = '${BRANCH_B}' where id = '${enc.id}'`, /inmutable/);
  await fails(db, `delete from public.smyl_encounters where id = '${enc.id}'`, /no se elimina/);
  await as(db, OWNER);
  await db.exec(`select public.smyl_create_clinical_note('c5c5c5c5-5555-4555-8555-c5c5c5c5c5c5', '${PATIENT}', '${a1}', null, 'progress', ${J({ assessment: 'a', plan: 'b' })})`);
  assert.equal((await db.query(`select encounter_id from public.smyl_clinical_notes where id = 'c5c5c5c5-5555-4555-8555-c5c5c5c5c5c5'`)).rows[0].encounter_id, null);
  assert.equal((await db.query(`select (public.smyl_find_open_encounter('${PATIENT}', '${a1}')) is null as none`)).rows[0].none, true);
});

test('la migración es aditiva y no modifica citas', () => {
  assert.match(migration, /create table if not exists public\.smyl_encounters/);
  assert.match(migration, /where appointment_id is not null and status = 'open'/);
  assert.match(migration, /add column if not exists encounter_id uuid/);
  assert.match(migration, /revoke all on function public\.smyl_note_encounter_guard\(\) from public, anon, authenticated;/);
  assert.doesNotMatch(migration, /grant (insert|update|delete)/i);
  assert.doesNotMatch(migration, /update public\.smyl_appointments|insert into public\.smyl_appointments|alter table public\.smyl_appointments/i);
  assert.doesNotMatch(migration, /\bdrop table\b|\bdelete from\b/i);
});
