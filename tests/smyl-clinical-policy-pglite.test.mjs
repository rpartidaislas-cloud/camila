// Consulta · fase E — política de confirmación de cambios a los antecedentes, por clínica, en un Postgres real en memoria (PGlite).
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
  for (const sql of [phase1, phase2, proposals, migration, migration]) await db.exec(sql); // la política es idempotente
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

test('por omisión quien tiene aprobación puede confirmar su propia propuesta, solo con una acción explícita, y queda registrado', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await as(db, APPROVER);
  const own = await propose(db, 1);
  await fails(db, decide(own.id), /confirmando un cambio que tú mismo propusiste/);
  await fails(db, decide(own.id, 'confirm', false), /confirmando un cambio que tú mismo propusiste/);
  assert.equal((await db.query(`select status from public.smyl_history_proposals where id = '${own.id}'`)).rows[0].status, 'proposed', 'sin la acción explícita no pasó nada');
  const done = (await db.query(decide(own.id, 'confirm', true))).rows[0];
  assert.equal(done.status, 'confirmed'); assert.equal(done.self_confirmed, true); assert.equal(done.decided_by, APPROVER); assert.equal(done.proposed_by, APPROVER);
  assert.equal((await db.query(`select document from public.smyl_patient_histories where patient_id = '${PATIENT}'`)).rows[0].document.allergy_records[0].substance, 'Penicilina');
  // Lo de otra persona se confirma como siempre, sin acción extra, y no queda marcado como auto-confirmado
  await as(db, WRITER);
  const other = await propose(db, 2, { payload: { substance: 'Látex' } });
  await as(db, APPROVER);
  const ok = (await db.query(decide(other.id))).rows[0];
  assert.equal(ok.self_confirmed, false);
  // Rechazar lo propio nunca necesita confirmación explícita
  await as(db, APPROVER);
  const mine2 = await propose(db, 3, { payload: { substance: 'Yodo' } });
  assert.equal((await db.query(decide(mine2.id, 'reject'))).rows[0].status, 'rejected');
});

test('no se amplía ningún permiso: sin aprobación o sin escritura nadie confirma, con ninguna política', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await as(db, WRITER);
  const mine = await propose(db, 10);
  await fails(db, decide(mine.id, 'confirm', true), /No tienes permiso para decidir/); // propone, pero no aprueba
  await as(db, NOSCOPE);
  await fails(db, decide(mine.id, 'confirm', true), /No tienes permiso para decidir/);
});

test('el «origen» declarado ya no decide nada: etiquetar la propuesta como IA o dictado no evita la política', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await as(db, APPROVER);
  const ai = await propose(db, 20, { origin: 'ai', payload: { substance: 'Penicilina' } });
  await fails(db, decide(ai.id), /confirmando un cambio que tú mismo propusiste/); // antes, «ai» lo dejaba confirmar sin más
  await setPolicy(db, 'double_review');
  await as(db, APPROVER);
  const dictated = await propose(db, 21, { origin: 'dictation', payload: { substance: 'Yodo' } });
  const claimed = await propose(db, 22, { origin: 'professional', payload: { substance: 'Látex' } });
  for (const p of [ai, dictated, claimed]) await fails(db, decide(p.id, 'confirm', true), /política de la clínica exige que otra persona/);
  // Otra persona con aprobación sí, sea cual sea el origen declarado
  await as(db, APPROVER2);
  assert.equal((await db.query(decide(dictated.id))).rows[0].status, 'confirmed');
  assert.equal((await db.query(decide(claimed.id))).rows[0].self_confirmed, false);
  // Con doble revisión también se puede rechazar lo propio
  await as(db, APPROVER);
  assert.equal((await db.query(decide(ai.id, 'reject'))).rows[0].status, 'rejected');
});

test('la política la cambia solo quien administra los ajustes; es auditable y valida el valor', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await as(db, APPROVER);
  let pol = (await db.query(`select public.smyl_get_clinical_policy() p`)).rows[0].p;
  assert.deepEqual([pol.history_proposal_review, pol.revision, pol.can_manage], ['self_confirm', 0, false], 'sin fila: valores por omisión y sin permiso de ajustes');
  await fails(db, `select public.smyl_set_clinical_policy('double_review')`, /No tienes permiso para cambiar la política/);
  await as(db, OWNER);
  pol = (await db.query(`select public.smyl_set_clinical_policy('double_review') p`)).rows[0].p;
  assert.deepEqual([pol.history_proposal_review, pol.revision, pol.can_manage], ['double_review', 1, true]);
  await fails(db, `select public.smyl_set_clinical_policy('nunca')`, /política no es válida/);
  await fails(db, `select public.smyl_set_clinical_policy(null)`, /política no es válida/);
  assert.equal((await db.query(`select (public.smyl_set_clinical_policy('double_review')) ->> 'revision' r`)).rows[0].r, '1', 'repetir el mismo valor no suma revisión');
  assert.equal((await db.query(`select (public.smyl_set_clinical_policy('self_confirm')) ->> 'revision' r`)).rows[0].r, '2');
  // Quien lee la política desde otro rol la ve; una persona sin lectura clínica no recibe nada
  await as(db, APPROVER);
  pol = (await db.query(`select public.smyl_get_clinical_policy() p`)).rows[0].p;
  assert.equal(pol.history_proposal_review, 'self_confirm');
  await as(db, NOSCOPE);
  assert.equal((await db.query(`select public.smyl_get_clinical_policy() p`)).rows[0].p, null);
  // La tabla no se escribe directo
  await as(db, OWNER);
  await assert.rejects(() => db.exec(`update public.smyl_clinical_policies set history_proposal_review = 'self_confirm'`), /permission denied/);
});

test('las llamadas con tres argumentos siguen funcionando y no hay dos sobrecargas', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  const n = (await db.query(`select count(*)::int n from pg_proc where proname = 'smyl_decide_history_proposal'`)).rows[0].n;
  assert.equal(n, 1, 'una sola función (la de 4 parámetros)');
  await as(db, WRITER);
  const p = await propose(db, 30, { payload: { substance: 'Penicilina' } });
  await as(db, APPROVER);
  assert.equal((await db.query(`select * from public.smyl_decide_history_proposal('${p.id}', 'confirm', 'nota')`)).rows[0].status, 'confirmed');
});

test('la migración es aditiva y no amplía permisos', () => {
  assert.match(migration, /create table if not exists public\.smyl_clinical_policies/);
  assert.match(migration, /drop function if exists public\.smyl_decide_history_proposal\(uuid, text, text\)/);
  assert.match(migration, /grant execute on function public\.smyl_decide_history_proposal\(uuid, text, text, boolean\) to authenticated;/);
  assert.match(migration, /smyl_has_permission\(v_tenant, 'settings\.manage'\)/);
  assert.match(migration, /smyl_has_permission\(v_tenant, 'clinical\.approve'\)/);
  assert.doesNotMatch(migration, /v_row\.origin/, 'el origen declarado ya no gobierna la regla');
  assert.doesNotMatch(migration, /\bdelete from\b|\bdrop table\b|update public\.smyl_history_proposals set (payload|field)/i);
});
