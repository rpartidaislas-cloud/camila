// Consulta · fase 5 — propuestas de actualización de antecedentes con confirmación humana, en PGlite.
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
const migration = read('supabase/migrations/20261205150000_smyl_history_proposals.sql');
const require = createRequire(import.meta.url);
let pgliteEntry;
try { pgliteEntry = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [resolve(process.env.SMYL_PGLITE_DIR)] : []), resolve('.')] }); }
catch (error) { if (error.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw error; }
const skip = pgliteEntry ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato en PostgreSQL.';

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WRITER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'; // clinical.write
const APPROVER = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'; // clinical.write + clinical.approve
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
  for (const sql of [phase1, phase2, migration, migration]) await db.exec(sql);
  await db.exec(`grant execute on all functions in schema public to authenticated;`);
  return db;
}
const as = (db, uid) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
const server = (db) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${OWNER}', false);`);
const fails = (db, sql, re) => assert.rejects(() => db.exec(sql), re);
const propose = async (db, n, { target = 'history', op = 'add_record', field = 'allergy_records', payload = { substance: 'Penicilina', reaction: 'Urticaria' }, origin = 'professional', note = 'null', patient = PATIENT } = {}) =>
  (await db.query(`select * from public.smyl_propose_history_change('${patient}', ${note === 'null' ? 'null' : `'${note}'`}, '${target}', '${op}', '${field}', ${J(payload)}, '${origin}', '${K(n)}')`)).rows[0];
const history = async (db) => (await db.query(`select revision, document from public.smyl_patient_histories where patient_id = '${PATIENT}'`)).rows[0];

test('una propuesta de una persona exige que confirme otra; hasta entonces los antecedentes no cambian; al confirmar queda la procedencia', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await server(db);
  await db.exec(`insert into public.smyl_patient_histories(patient_id, tenant_id, revision, document) values ('${PATIENT}', '${OWNER}', 4, ${J({ allergies: ['Látex'], allergy_records: [{ substance: 'Látex', reaction: '', severity: '' }], allergies_status: 'yes' })})`);
  await db.exec(`select public.smyl_create_clinical_note('c1c1c1c1-1111-4111-8111-c1c1c1c1c1c1', '${PATIENT}', null, null, 'progress', ${J({ assessment: 'a', plan: 'b' })})`);
  const noteBefore = (await db.query(`select document from public.smyl_clinical_notes where id = 'c1c1c1c1-1111-4111-8111-c1c1c1c1c1c1'`)).rows[0].document;

  await as(db, WRITER);
  const p = await propose(db, 1, { note: 'c1c1c1c1-1111-4111-8111-c1c1c1c1c1c1' });
  assert.equal(p.status, 'proposed'); assert.equal(p.base_revision, 4); assert.equal(p.origin, 'professional');
  assert.equal((await propose(db, 1)).id, p.id, 'reintento con la misma clave: la misma propuesta');
  assert.equal((await history(db)).revision, 4, 'proponer no cambia nada');
  await fails(db, `select public.smyl_decide_history_proposal('${p.id}', 'confirm')`, /No tienes permiso para decidir/); // quien solo escribe no confirma
  assert.equal((await db.query(`select status from public.smyl_withdraw_history_proposal('${p.id}')`)).rows[0].status, 'withdrawn', 'quien propuso puede retirar');
  const p2 = await propose(db, 2, { note: 'c1c1c1c1-1111-4111-8111-c1c1c1c1c1c1' });

  await as(db, APPROVER);
  const done = (await db.query(`select * from public.smyl_decide_history_proposal('${p2.id}', 'confirm', 'Lo refirió el paciente')`)).rows[0];
  assert.equal(done.status, 'confirmed'); assert.equal(done.decided_by, APPROVER); assert.equal(done.proposed_by, WRITER); assert.equal(done.applied_revision, 5);
  const h = await history(db);
  assert.equal(h.revision, 5);
  assert.deepEqual(h.document.allergy_records.map((r) => r.substance), ['Látex', 'Penicilina']);
  assert.deepEqual(h.document.allergies, ['Látex', 'Penicilina'], 'la lista corta heredada queda en sincronía');
  assert.equal(h.document.allergies_status, 'yes');
  // La nota fuente no cambia y la decisión no se repite ni se edita.
  await server(db);
  assert.deepEqual((await db.query(`select document from public.smyl_clinical_notes where id = 'c1c1c1c1-1111-4111-8111-c1c1c1c1c1c1'`)).rows[0].document, noteBefore);
  await fails(db, `update public.smyl_history_proposals set payload = '{"substance":"x"}'::jsonb where id = '${p2.id}'`, /ya fue decidida/);
  await fails(db, `delete from public.smyl_history_proposals`, /no se eliminan/);
  await as(db, APPROVER);
  await fails(db, `select public.smyl_decide_history_proposal('${p2.id}', 'confirm')`, /ya fue decidida/);
  // Un registro repetido no se duplica.
  await as(db, WRITER);
  const dup = await propose(db, 3, { payload: { substance: 'penicilina' } });
  await as(db, APPROVER);
  await db.exec(`select public.smyl_decide_history_proposal('${dup.id}', 'confirm')`);
  assert.equal((await history(db)).document.allergy_records.length, 2);
});

test('lo que sale de dictado o IA no cambia nada hasta que una persona lo confirma; quien propone no se confirma a sí mismo si es suyo', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await as(db, APPROVER);
  const own = await propose(db, 10, { field: 'medication_records', payload: { name: 'Ibuprofeno', dose: '400 mg' } });
  await fails(db, `select public.smyl_decide_history_proposal('${own.id}', 'confirm')`, /Otra persona clínica debe confirmar/);
  const ai = await propose(db, 11, { field: 'condition_records', payload: { name: 'Hipertensión' }, origin: 'ai' });
  const dictated = await propose(db, 12, { field: 'medication_records', payload: { name: 'Losartán', dose: '50 mg' }, origin: 'dictation' });
  assert.equal(await history(db), undefined, 'ni IA ni dictado crean antecedentes por sí solos');
  // Quien revisó lo dictado/IA puede confirmarlo (es la confirmación humana).
  await db.exec(`select public.smyl_decide_history_proposal('${ai.id}', 'confirm')`);
  const h = await history(db);
  assert.equal(h.revision, 1); assert.deepEqual(h.document.condition_records, [{ name: 'Hipertensión' }]); assert.equal(h.document.conditions_status, 'yes');
  // Rechazar deja todo igual y la propuesta registrada.
  const rejected = (await db.query(`select * from public.smyl_decide_history_proposal('${dictated.id}', 'reject', 'No coincide')`)).rows[0];
  assert.equal(rejected.status, 'rejected'); assert.equal(rejected.applied_revision, null);
  assert.equal((await history(db)).revision, 1);
  // Retirar: solo quien propuso, solo mientras siga propuesta.
  await as(db, WRITER);
  const w = await propose(db, 13, { field: 'medication_records', payload: { name: 'Paracetamol' } });
  await as(db, APPROVER);
  await fails(db, `select public.smyl_withdraw_history_proposal('${w.id}')`, /Solo quien hizo la propuesta/);
  await as(db, WRITER);
  assert.equal((await db.query(`select status from public.smyl_withdraw_history_proposal('${w.id}')`)).rows[0].status, 'withdrawn');
});

test('solo se proponen cambios aditivos y acotados, con alcance sobre el paciente', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await as(db, WRITER);
  await assert.rejects(() => propose(db, 20, { field: 'surgery_records', payload: { procedure: 'x' } }), /solo se agregan registros|check/i);
  await assert.rejects(() => propose(db, 21, { payload: { reaction: 'sin sustancia' } }), /dato principal/);
  await assert.rejects(() => propose(db, 22, { target: 'background', op: 'append_text', field: 'other', payload: { text: 'a' } }), /Escribe el texto/);
  await assert.rejects(() => propose(db, 23, { target: 'history', op: 'append_text', field: 'other', payload: { text: 'algo largo' } }), /no se puede proponer/);
  await server(db);
  await db.exec(`select public.smyl_create_clinical_note('c9c9c9c9-9999-4999-8999-c9c9c9c9c9c9', '${OTHER}', null, null, 'progress', ${J({ assessment: 'a', plan: 'b' })})`);
  await as(db, WRITER);
  await assert.rejects(() => propose(db, 24, { note: 'c9c9c9c9-9999-4999-8999-c9c9c9c9c9c9' }), /La nota fuente no pertenece/);
  await as(db, NOSCOPE);
  await assert.rejects(() => propose(db, 25), /No tienes permiso/);

  // Texto de la historia clínica: línea fechada que conserva lo anterior.
  await server(db);
  await db.exec(`insert into public.smyl_patient_clinical_background(tenant_id, patient_id, document, revision) values ('${OWNER}', '${PATIENT}', ${J({ other: 'Bruxismo nocturno.' })}, 2)`);
  await as(db, WRITER);
  const bg = await propose(db, 26, { target: 'background', op: 'append_text', field: 'other', payload: { text: 'Refiere apretar la mandíbula al despertar' } });
  assert.equal(bg.base_revision, 2);
  await as(db, APPROVER);
  const done = (await db.query(`select * from public.smyl_decide_history_proposal('${bg.id}', 'confirm')`)).rows[0];
  assert.equal(done.applied_revision, 3);
  const text = (await db.query(`select document->>'other' as t from public.smyl_patient_clinical_background where patient_id = '${PATIENT}'`)).rows[0].t;
  assert.match(text, /^Bruxismo nocturno\.\n\d{4}-\d{2}-\d{2}: Refiere apretar la mandíbula al despertar$/);
});

test('importación de expediente físico: la recepción (solo clinical.write) propone con origen ai, el reintento no duplica, nada entra solo y quien aprueba decide una por una', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await as(db, WRITER); // el importador exige patients.manage + clinical.write; no aprueba
  const items = [
    { n: 40, field: 'allergy_records', payload: { substance: 'Penicilina' } }, { n: 41, field: 'condition_records', payload: { name: 'Diabetes tipo 2' } }, { n: 42, field: 'medication_records', payload: { name: 'Metformina 850 mg' } },
    { n: 43, target: 'background', op: 'append_text', field: 'other', payload: { text: 'Cirugía previa (expediente físico): Apendicectomía 2012' } }];
  const first = []; for (const it of items) first.push(await propose(db, it.n, { ...it, origin: 'ai' }));
  assert.ok(first.every((r) => r.status === 'proposed' && r.origin === 'ai' && r.source_note_id === null && r.encounter_id === null));
  // Reintento tras perder la respuesta: misma clave, misma fila, sin duplicar.
  const again = await propose(db, 40, { ...items[0], origin: 'ai' });
  assert.equal(again.id, first[0].id);
  assert.equal((await db.query(`select count(*)::int as n from public.smyl_history_proposals where patient_id = '${PATIENT}'`)).rows[0].n, 4);
  // La misma clave no puede usarse para otro paciente (el cliente la deriva del id del paciente).
  await fails(db, `select * from public.smyl_propose_history_change('${OTHER}', null, 'history', 'add_record', 'allergy_records', ${J({ substance: 'Penicilina' })}, 'ai', '${K(40)}')`, /ya pertenece a otra propuesta/);
  // Nada entra al historial ni a antecedentes solo, y quien solo escribe no puede decidir.
  await server(db);
  assert.equal(await history(db), undefined);
  assert.equal((await db.query(`select count(*)::int as n from public.smyl_patient_clinical_background where patient_id = '${PATIENT}'`)).rows[0].n, 0);
  await as(db, WRITER);
  await fails(db, `select public.smyl_decide_history_proposal('${first[0].id}', 'confirm')`, /No tienes permiso para decidir/);
  // Quien aprueba acepta una, rechaza otra y el resto sigue pendiente.
  await as(db, APPROVER);
  await db.exec(`select public.smyl_decide_history_proposal('${first[0].id}', 'confirm')`);
  await db.exec(`select public.smyl_decide_history_proposal('${first[1].id}', 'reject', 'No coincide con el original')`);
  const h = await history(db); assert.deepEqual(h.document.allergy_records, [{ substance: 'Penicilina' }]); assert.equal(h.document.condition_records, undefined, 'lo rechazado no entra');
  const states = (await db.query(`select status, count(*)::int as n from public.smyl_history_proposals where patient_id = '${PATIENT}' group by status order by status`)).rows;
  assert.deepEqual(states, [{ status: 'confirmed', n: 1 }, { status: 'proposed', n: 2 }, { status: 'rejected', n: 1 }]);
  // Alcance: sin alcance sobre el paciente no se propone (el importador lo informa y deja el dato en la nota).
  await as(db, NOSCOPE);
  await fails(db, `select * from public.smyl_propose_history_change('${PATIENT}', null, 'history', 'add_record', 'allergy_records', ${J({ substance: 'Látex' })}, 'ai', '${K(44)}')`, /No tienes permiso para proponer/);
  // El servidor recorta el dato principal a 120 caracteres: por eso el cliente no propone textos más largos (quedan en la nota).
  await as(db, WRITER);
  const long = await propose(db, 45, { field: 'allergy_records', payload: { substance: 'x'.repeat(200) }, origin: 'ai' });
  assert.equal(long.payload.substance.length, 120);
});

test('la migración es aditiva: no edita notas ni toca el consentimiento', () => {
  assert.match(migration, /create table if not exists public\.smyl_history_proposals/);
  assert.match(migration, /Otra persona clínica debe confirmar/);
  assert.match(migration, /smyl_save_patient_history\(v_row\.patient_id, v_rev, v_doc\)/);
  assert.match(migration, /smyl_save_clinical_background\(v_row\.patient_id, v_rev, v_doc\)/);
  assert.doesNotMatch(migration, /update public\.smyl_clinical_notes|smyl_informed_consents|\bdrop table\b|\bdelete from\b/i);
});
