// Alergias · una sola fuente: confirmar un antecedente propuesto no borra los nombres de la lista corta (PGlite).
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
const proposals = read('supabase/migrations/20261205150000_smyl_history_proposals.sql');
const migration = read('supabase/migrations/20261205190000_smyl_clinical_policy.sql');
const keepShort = read('supabase/migrations/20270110100000_smyl_history_keep_short_list.sql');
const require = createRequire(import.meta.url);
let pgliteEntry;
try { pgliteEntry = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [resolve(process.env.SMYL_PGLITE_DIR)] : []), resolve('.')] }); }
catch (error) { if (error.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw error; }
const skip = pgliteEntry ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato en PostgreSQL.';

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WRITER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'; // clinical.write
const APPROVER = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'; // clinical.write + clinical.approve
const APPROVER2 = 'abababab-abab-4bab-8bab-abababababab'; // clinical.write + clinical.approve (otra persona)
const NOSCOPE = 'ffffffff-ffff-4fff-8fff-ffffffffffff'; // clinical.write pero alcance «own» sin equipo ni citas
const PATIENT = '11111111-1111-4111-8111-111111111111';
const OTHER = '77777777-7777-4777-8777-777777777777';
const K = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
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
  const bg = read('supabase/migrations/20261126140000_smyl_clinical_background.sql');
  await db.exec(`
    alter table public.smyl_clinical_notes add column if not exists signed_hash text;
    alter table public.smyl_appointments add column if not exists status text not null default 'scheduled';
    create table public.smyl_patient_histories (patient_id uuid not null, tenant_id uuid not null, revision integer not null default 1, document jsonb not null default '{}', updated_by uuid, updated_at timestamptz not null default now(), primary key (tenant_id, patient_id));
    create table public.smyl_patient_history_versions (tenant_id uuid, patient_id uuid, revision integer, document jsonb, updated_by uuid, updated_at timestamptz);
    create table public.smyl_patient_clinical_background (tenant_id uuid not null, patient_id uuid not null, document jsonb not null default '{}', revision integer not null default 1, updated_by uuid, updated_at timestamptz not null default now(), primary key (tenant_id, patient_id));
    create table public.smyl_patient_clinical_background_versions (id bigint generated always as identity primary key, tenant_id uuid, patient_id uuid, revision integer, document jsonb, actor_id uuid, created_at timestamptz default now());
    insert into public.camila_pacientes(id, tenant_id, nombre) values ('${OTHER}', '${OWNER}', 'Otro');
    insert into auth.users(id) values ('${WRITER}'), ('${APPROVER}'), ('${NOSCOPE}') on conflict do nothing;
    insert into public.camila_usuarios(id, tenant_id, rol, nombre, activo) values ('${WRITER}', '${OWNER}', 'staff', 'Escribe', true), ('${APPROVER}', '${OWNER}', 'staff', 'Aprueba', true), ('${NOSCOPE}', '${OWNER}', 'staff', 'Sin alcance', true) on conflict do nothing;
    insert into public.smyl_roles(id, tenant_id, code, name, active) values
      ('f1000000-0000-4000-8000-0000000000a1', '${OWNER}', 'escribe_t', 'Escribe', true), ('f1000000-0000-4000-8000-0000000000a2', '${OWNER}', 'aprueba_t', 'Aprueba', true), ('f1000000-0000-4000-8000-0000000000a3', '${OWNER}', 'sinalcance_t', 'Sin alcance', true);
    insert into public.smyl_role_permissions(tenant_id, role_id, permission_key) values
      ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a1', 'clinical.write'), ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a1', 'clinical.read'),
      ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a2', 'clinical.write'), ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a2', 'clinical.read'), ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a2', 'clinical.approve'),
      ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a3', 'clinical.write');
    insert into public.smyl_member_roles(tenant_id, user_id, role_id) values ('${OWNER}', '${WRITER}', 'f1000000-0000-4000-8000-0000000000a1'), ('${OWNER}', '${APPROVER}', 'f1000000-0000-4000-8000-0000000000a2'), ('${OWNER}', '${NOSCOPE}', 'f1000000-0000-4000-8000-0000000000a3');
    insert into public.smyl_role_scopes(tenant_id, role_id, domain, scope) values ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a1', 'clinical', 'clinic'), ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a2', 'clinical', 'clinic'), ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a3', 'clinical', 'own');
    grant select, insert, update on all tables in schema public to authenticated;`);
  await db.exec(actions.slice(actions.indexOf('create or replace function public.smyl_save_patient_history'), actions.indexOf('create or replace function public.smyl_create_clinical_note')));
  await db.exec(actions.slice(actions.indexOf('create or replace function public.smyl_create_clinical_note'), actions.indexOf('create or replace function public.smyl_sign_clinical_note')));
  await db.exec(bg.slice(bg.indexOf('create or replace function public.smyl_save_clinical_background'), bg.indexOf('create or replace function public.smyl_add_vital_signs')));
  await db.exec(`alter table public.smyl_clinical_notes alter column status set default 'draft'`);
  for (const sql of [phase1, phase2, proposals, migration, keepShort, keepShort]) await db.exec(sql); // la migración nueva es idempotente
  await db.exec(`insert into auth.users(id) values ('${APPROVER2}') on conflict do nothing;
    insert into public.camila_usuarios(id, tenant_id, rol, nombre, activo) values ('${APPROVER2}', '${OWNER}', 'staff', 'Aprueba 2', true);
    insert into public.smyl_member_roles(tenant_id, user_id, role_id) values ('${OWNER}', '${APPROVER2}', 'f1000000-0000-4000-8000-0000000000a2');`);
  await db.exec(`grant execute on all functions in schema public to authenticated;`);
  return db;
}
const as = (db, uid) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
const server = (db) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${OWNER}', false);`);
const fails = (db, sql, re) => assert.rejects(() => db.exec(sql), re);
const propose = async (db, n, { target = 'history', op = 'add_record', field = 'allergy_records', payload = { substance: 'Penicilina', reaction: 'Urticaria' }, origin = 'professional', note = 'null', patient = PATIENT } = {}) =>
  (await db.query(`select * from public.smyl_propose_history_change('${patient}', ${note === 'null' ? 'null' : `'${note}'`}, '${target}', '${op}', '${field}', ${J(payload)}, '${origin}', '${K(n)}')`)).rows[0];
const history = async (db) => (await db.query(`select revision, document from public.smyl_patient_histories where patient_id = '${PATIENT}'`)).rows[0];


const decide = (id, decision = 'confirm', ack = null) => `select * from public.smyl_decide_history_proposal('${id}', '${decision}', ''${ack === null ? '' : `, ${ack}`})`;
const setPolicy = async (db, value) => { await server(db); await db.exec(`insert into public.smyl_clinical_policies(tenant_id, history_proposal_review) values ('${OWNER}', '${value}') on conflict (tenant_id) do update set history_proposal_review = excluded.history_proposal_review`); };

const seed = async (db, doc) => { await server(db); await db.exec(`delete from public.smyl_patient_histories where patient_id = '${PATIENT}'; insert into public.smyl_patient_histories(tenant_id, patient_id, revision, document) values ('${OWNER}', '${PATIENT}', 1, ${J(doc)})`); };

test('documento viejo (solo lista corta): confirmar «Látex» conserva «Penicilina» en las dos listas', { skip }, async () => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite);
  await seed(db, { allergies: ['Penicilina', 'penicilina ', 'Ibuprofeno'], allergies_status: 'yes' });
  await as(db, WRITER);
  const p = await propose(db, 1, { payload: { substance: 'Látex', reaction: 'Ronchas', severity: 'high' } });
  await as(db, APPROVER);
  await db.query(decide(p.id));
  const doc = (await history(db)).document;
  assert.deepEqual([...doc.allergies].map((x) => x.toLowerCase()).sort(), ['ibuprofeno', 'látex', 'penicilina']);
  const latex = doc.allergy_records.find((r) => r.substance === 'Látex');
  assert.equal(latex.severity, 'high');
  assert.equal(doc.allergy_records.length, 3, 'la penicilina repetida con otra capitalización cuenta una vez');
  assert.equal(doc.allergies_status, 'yes');
});

test('con registros completos no cambia nada: no duplica ni reordena, y una propuesta repetida no se agrega dos veces', { skip }, async () => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite);
  await seed(db, { allergies: ['Penicilina'], allergy_records: [{ substance: 'Penicilina', reaction: 'Urticaria', severity: 'moderate' }], allergies_status: 'yes', conditions: ['Diabetes'], condition_records: [] });
  await as(db, WRITER);
  const p = await propose(db, 2, { payload: { substance: 'penicilina' } });
  await as(db, APPROVER);
  await db.query(decide(p.id));
  const doc = (await history(db)).document;
  assert.deepEqual(doc.allergy_records, [{ substance: 'Penicilina', reaction: 'Urticaria', severity: 'moderate' }]);
  assert.deepEqual(doc.allergies, ['Penicilina']);
  assert.deepEqual(doc.conditions, ['Diabetes'], 'otra lista no se toca');
});

test('aplica igual a condiciones y medicamentos; ignora elementos que no son texto', { skip }, async () => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite);
  await seed(db, { medications: ['Metformina', { raro: 1 }, ''], medications_status: 'yes' });
  await as(db, WRITER);
  const p = await propose(db, 3, { field: 'medication_records', payload: { name: 'Losartán' } });
  await as(db, APPROVER);
  await db.query(decide(p.id));
  const doc = (await history(db)).document;
  assert.deepEqual(doc.medications.slice().sort(), ['Losartán', 'Metformina']);
});

test('los permisos no cambian: quien solo escribe no puede confirmar', { skip }, async () => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite);
  await seed(db, { allergies: ['Penicilina'] });
  await as(db, WRITER);
  const p = await propose(db, 4, { payload: { substance: 'Látex' } });
  await fails(db, decide(p.id), /No tienes permiso/);
  assert.deepEqual((await history(db)).document.allergies, ['Penicilina']);
});

test('«Penicilina, grave» sobre una penicilina que solo tenía el nombre: se guarda con su reacción y gravedad', { skip }, async () => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite);
  await seed(db, { allergies: ['penicilina'], allergy_records: [] });
  await as(db, WRITER);
  const p = await propose(db, 5, { payload: { substance: 'Penicilina', reaction: 'Anafilaxia', severity: 'high' } });
  await as(db, APPROVER);
  await db.query(decide(p.id));
  let doc = (await history(db)).document;
  assert.deepEqual(doc.allergy_records, [{ substance: 'Penicilina', reaction: 'Anafilaxia', severity: 'high' }]);
  assert.deepEqual(doc.allergies, ['Penicilina']);
  // Un registro que ya tiene detalle no se reemplaza por otra propuesta con el mismo nombre.
  await as(db, WRITER);
  const again = await propose(db, 6, { payload: { substance: 'penicilina', reaction: 'Ronchas', severity: 'low' } });
  await as(db, APPROVER);
  await db.query(decide(again.id));
  doc = (await history(db)).document;
  assert.deepEqual(doc.allergy_records, [{ substance: 'Penicilina', reaction: 'Anafilaxia', severity: 'high' }]);
});
