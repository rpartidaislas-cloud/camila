// Consulta · fase C — el borrador de un procedimiento se puede guardar a medias y retomar, en un Postgres real en memoria (PGlite).
// Requiere @electric-sql/pglite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test <este archivo>
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const guards = read('supabase/migrations/20261205100000_smyl_consulta_write_guards.sql');
const migration = read('supabase/migrations/20261205180000_smyl_procedure_draft.sql');
const require = createRequire(import.meta.url);
let pgliteEntry;
try { pgliteEntry = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [resolve(process.env.SMYL_PGLITE_DIR)] : []), resolve('.')] }); }
catch (error) { if (error.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw error; }
const skip = pgliteEntry ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato en PostgreSQL.';

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const NOSCOPE = 'ffffffff-ffff-4fff-8fff-ffffffffffff'; // clinical.write pero alcance «own» sin equipo ni citas
const PATIENT = '11111111-1111-4111-8111-111111111111';
const TREATMENT = '22222222-2222-4222-8222-222222222222';
const CONSENT = 'c1c1c1c1-c1c1-41c1-81c1-c1c1c1c1c1c1';
const J = (value) => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;
const full = (extra = {}) => ({ v: 4, type: 'none', site: { tooth: '36', confirmed: true, confirmed_tooth: '36' }, checks: { allergies_reviewed: true }, ...extra });
const half = (extra = {}) => ({ v: 4, type: 'anesthesia', site: { tooth: '36', confirmed: false }, ...extra }); // sin alergias, sin anestesia, sin confirmar

async function setup(PGlite) {
  const db = new PGlite();
  await db.exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await db.exec(read('tests/fixtures/treatment-v2-stubs.sql'));
  await db.exec(read('supabase/migrations/20261128140000_smyl_treatment_v2.sql'));
  await db.exec(read('tests/fixtures/procedure-execution-v1-stubs.sql'));
  await db.exec(read('supabase/migrations/20261128150000_smyl_procedure_execution_v1.sql'));
  await db.exec(read('tests/fixtures/treatment-v2-scenarios.sql'));
  const actions = read('supabase/migrations/20261012280000_smyl_patient_360_actions.sql');
  await db.exec(`
    alter table public.smyl_clinical_notes add column if not exists signed_hash text;
    create table public.smyl_clinical_note_addenda (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, note_id uuid not null, content text not null, reason text not null, created_by uuid not null, created_at timestamptz not null default now());
    insert into auth.users(id) values ('${NOSCOPE}') on conflict do nothing;
    insert into public.camila_usuarios(id, tenant_id, rol, nombre, activo) values ('${NOSCOPE}', '${OWNER}', 'staff', 'Sin alcance', true) on conflict do nothing;
    insert into public.smyl_roles(id, tenant_id, code, name, active) values ('f1000000-0000-4000-8000-0000000000a3', '${OWNER}', 'sinalcance_t', 'Sin alcance', true);
    insert into public.smyl_role_permissions(tenant_id, role_id, permission_key) values ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a3', 'clinical.write');
    insert into public.smyl_member_roles(tenant_id, user_id, role_id) values ('${OWNER}', '${NOSCOPE}', 'f1000000-0000-4000-8000-0000000000a3');
    insert into public.smyl_role_scopes(tenant_id, role_id, domain, scope) values ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a3', 'clinical', 'own');
    insert into public.smyl_informed_consents(id, tenant_id, patient_id, procedure_title) values ('${CONSENT}', '${OWNER}', '${PATIENT}', 'Extracción');
    grant select, insert, update on all tables in schema public to authenticated;`);
  await db.exec(actions.slice(actions.indexOf('create or replace function public.smyl_create_clinical_note'), actions.indexOf('create or replace function public.smyl_sign_clinical_note')));
  await db.exec(`alter table public.smyl_clinical_notes alter column status set default 'draft'`);
  await db.exec(guards); // fase 0
  await db.exec(migration); await db.exec(migration); // fase C, idempotente
  await db.exec(`grant execute on all functions in schema public to authenticated;`);
  return db;
}
const as = (db, uid) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
const server = (db) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${OWNER}', false);`);
const fails = (db, sql, re) => assert.rejects(() => db.exec(sql), re);
const create = (id, block, type = 'procedure') => `select public.smyl_create_clinical_note('${id}', '${PATIENT}', null, null, '${type}', ${J({ assessment: '', plan: 'Se realizó', procedure: block })})`;
const noteRow = async (db, id) => (await db.query(`select revision, status, document from public.smyl_clinical_notes where id = '${id}'`)).rows[0];
const update = (id, rev, block, plan = 'Se realizó') => `select public.smyl_update_procedure_note('${id}', ${rev}, ${J({ assessment: '', plan, procedure: block })})`;
const N1 = 'a1a1a1a1-1111-4111-8111-a1a1a1a1a1a1';

test('un borrador v4 se guarda incompleto, el servidor decide su estado y lo escrito debe ser coherente', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await as(db, OWNER);
  // Incompleto: falta confirmar el sitio, las alergias y la anestesia → se guarda como borrador
  await db.exec(create(N1, half({ stage: 'complete' }))); // el cliente no decide el estado
  assert.equal((await noteRow(db, N1)).document.procedure.stage, 'draft');
  // Completo → el servidor lo marca completo
  await db.exec(create('a2a2a2a2-2222-4222-8222-a2a2a2a2a2a2', full({ stage: 'draft' })));
  assert.equal((await noteRow(db, 'a2a2a2a2-2222-4222-8222-a2a2a2a2a2a2')).document.procedure.stage, 'complete');
  // Lo escrito debe ser coherente aunque sea borrador
  const bad = [
    ['pieza inexistente', half({ site: { tooth: '99' } }), /pieza o la zona no es válida/],
    ['tipo inválido', half({ type: 'laser' }), /tipo de procedimiento/],
    ['presión invertida', half({ bp: { systolic: 80, diastolic: 120 } }), /presión arterial/],
    ['13 cartuchos', half({ anesthesia: { agent: 'articaine', cartridges: 13, mg: 936 } }), /1 a 12/],
    ['pieza cambió tras confirmar', half({ site: { tooth: '46', confirmed: true, confirmed_tooth: '36' } }), /cambió después de confirmar/],
    ['sin anestesia con datos de anestesia', half({ type: 'none', anesthesia: { agent: 'articaine' } }), /sin anestesia no lleva/],
    ['consentimiento de otro paciente o inexistente', half({ informed_consent_id: '00000000-0000-4000-8000-000000000000' }), /consentimiento no está vigente/]
  ];
  let n = 0;
  for (const [name, block, re] of bad) await fails(db, create(`b${++n}b${n}b${n}b${n}-0000-4000-8000-b${n}b${n}b${n}b${n}b${n}b${n}`.replace(/b(\d)b\d/, 'b$1b$1').slice(0, 36), block), re).catch((e) => { throw new Error(name + ': ' + e.message); });
  // Los bloques v3 siguen siendo completos o nada (contrato de la fase 0)
  await fails(db, create('c3c3c3c3-3333-4333-8333-c3c3c3c3c3c3', { v: 3, type: 'none', site: { tooth: '36' } }), /Confirma el sitio/);
});

test('retomar: solo smyl_update_procedure_note cambia el bloque, conserva las claves del servidor y pasa a completo; la edición genérica sigue sin poder', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await as(db, OWNER);
  await db.query(`select * from public.smyl_sync_procedure_executions_v1('${PATIENT}', '${TREATMENT}')`);
  const exec = (await db.query(`select id from public.smyl_list_procedure_executions_v1('${PATIENT}', '${TREATMENT}') limit 1`)).rows[0].id;
  const note = 'd4d4d4d4-4444-4444-8444-d4d4d4d4d4d4';
  await db.query(`select public.smyl_create_procedure_note_v1('${exec}', '${note}', null, null, null, ${J({ assessment: '', plan: 'x', procedure: half() })})`);
  let row = await noteRow(db, note);
  assert.equal(row.document.procedure.stage, 'draft');
  assert.equal(row.document.procedure.execution_id, exec, 'el servidor puso el enlace al procedimiento');
  const keys = ['schema', 'execution_id', 'treatment_id', 'decision_id', 'proposal_id', 'proposal_item_id', 'plan_item_id'].map((k) => [k, row.document.procedure[k]]);

  // La edición genérica NO puede tocar el bloque (fase 0)
  await fails(db, `select public.smyl_update_clinical_note('${note}', ${row.revision}, ${J({ assessment: '', plan: 'y', procedure: full() })})`, /no se modifica/);
  // Una pantalla en caché que omite el bloque no lo borra
  await db.exec(`select public.smyl_update_clinical_note('${note}', ${row.revision}, ${J({ assessment: '', plan: 'solo texto' })})`);
  row = await noteRow(db, note);
  assert.equal(row.document.procedure.stage, 'draft');

  // Retomar: completa lo que faltaba, e intenta (sin éxito) cambiar las claves del servidor
  await db.exec(update(note, row.revision, full({ execution_id: '00000000-0000-4000-8000-000000000000', schema: 9, proposal_id: '00000000-0000-4000-8000-000000000001' }), 'Resina 36 terminada'));
  row = await noteRow(db, note);
  assert.equal(row.revision, 3, 'cada guardado suma una revisión');
  assert.equal(row.document.procedure.stage, 'complete', 'el servidor marcó completo');
  assert.equal(row.document.plan, 'Resina 36 terminada');
  for (const [k, v] of keys) assert.deepEqual(row.document.procedure[k], v, `la clave del servidor «${k}» se conservó`);
  // Revisión vieja
  await fails(db, update(note, 1, full()), /cambió en otra sesión/);
  // Se puede volver a un estado incompleto (el borrador sigue siendo borrador)
  await db.exec(update(note, row.revision, half({ site: { tooth: '36', confirmed: false } })));
  assert.equal((await noteRow(db, note)).document.procedure.stage, 'draft');
});

test('firmar exige el procedimiento completo y el consentimiento vigente; las notas firmadas, de otro tipo o fuera de alcance no se editan', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await as(db, OWNER);
  await db.exec(create(N1, half()));
  let row = await noteRow(db, N1);
  await server(db);
  const sign = (id) => `update public.smyl_clinical_notes set status = 'signed', signed_by = '${OWNER}', signed_at = now(), signed_hash = 'h' where id = '${id}'`;
  await fails(db, sign(N1), /El procedimiento está incompleto: Confirma el sitio/);
  assert.equal((await noteRow(db, N1)).status, 'draft');
  await as(db, OWNER);
  await db.exec(update(N1, row.revision, full()));
  await server(db);
  await db.exec(sign(N1));
  assert.equal((await noteRow(db, N1)).status, 'signed');
  // Firmada: no se edita; adenda es el camino
  await as(db, OWNER);
  await fails(db, update(N1, 99, full()), /Una nota firmada no puede modificarse/);

  // Consentimiento revocado entre guardar y firmar: mensaje propio (como en la fase 0)
  await db.exec(create('a5a5a5a5-5555-4555-8555-a5a5a5a5a5a5', full({ type: 'surgery', bp: { systolic: 120, diastolic: 80 }, informed_consent_id: CONSENT })));
  await server(db);
  await db.exec(`update public.smyl_informed_consents set revoked_at = now() where id = '${CONSENT}'`);
  await fails(db, sign('a5a5a5a5-5555-4555-8555-a5a5a5a5a5a5'), /ya no está vigente/);
  // …y un borrador no se puede guardar apuntando a un consentimiento revocado
  await as(db, OWNER);
  const r5 = await noteRow(db, 'a5a5a5a5-5555-4555-8555-a5a5a5a5a5a5');
  await fails(db, update('a5a5a5a5-5555-4555-8555-a5a5a5a5a5a5', r5.revision, full({ type: 'surgery', bp: { systolic: 120, diastolic: 80 }, informed_consent_id: CONSENT })), /consentimiento no está vigente/);

  // Notas de otro tipo y usuarios sin alcance
  await db.exec(`select public.smyl_create_clinical_note('a6a6a6a6-6666-4666-8666-a6a6a6a6a6a6', '${PATIENT}', null, null, 'progress', ${J({ assessment: 'a', plan: 'b' })})`);
  await fails(db, update('a6a6a6a6-6666-4666-8666-a6a6a6a6a6a6', 1, full()), /no es de un procedimiento/);
  await db.exec(create('a7a7a7a7-7777-4777-8777-a7a7a7a7a7a7', half()));
  await as(db, NOSCOPE);
  await fails(db, update('a7a7a7a7-7777-4777-8777-a7a7a7a7a7a7', 1, full()), /No tienes acceso clínico/);
});

test('un borrador anterior (v3 inválido, como los de prueba) se puede pasar al contrato nuevo; el conteo de cumplimiento solo cuenta bloques completos', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await server(db);
  // Un borrador heredado, guardado antes de la fase 0 con un bloque que hoy no pasaría (sin disparador, como entonces)
  await db.exec(`alter table public.smyl_clinical_notes disable trigger smyl_note_procedure_guard;
    insert into public.smyl_clinical_notes(id, tenant_id, patient_id, note_type, status, document, created_by, updated_by)
      values ('e1e1e1e1-1111-4111-8111-e1e1e1e1e1e1', '${OWNER}', '${PATIENT}', 'procedure', 'draft', ${J({ assessment: '', plan: 'jh', procedure: { v: 2, type: 'anesthesia', site: { tooth: 'jh', confirmed: true } } })}, '${OWNER}', '${OWNER}');
    alter table public.smyl_clinical_notes enable trigger smyl_note_procedure_guard;`);
  assert.equal((await db.query(`select public.smyl_procedure_block_valid(document->'procedure') ok from public.smyl_clinical_notes where id = 'e1e1e1e1-1111-4111-8111-e1e1e1e1e1e1'`)).rows[0].ok, false);
  await as(db, OWNER);
  await db.exec(update('e1e1e1e1-1111-4111-8111-e1e1e1e1e1e1', 1, full({ site: { tooth: '36', confirmed: true, confirmed_tooth: '36' } }), 'Corregido'));
  const row = await noteRow(db, 'e1e1e1e1-1111-4111-8111-e1e1e1e1e1e1');
  assert.equal(row.document.procedure.v, 4); assert.equal(row.document.procedure.stage, 'complete');
  // Conteo: un borrador incompleto v4 no es «procedimiento verificado»; el completo sí
  await db.exec(create(N1, half()));
  const flags = (await db.query(`select id, public.smyl_procedure_block_valid(document->'procedure') ok from public.smyl_clinical_notes order by id`)).rows;
  assert.deepEqual(Object.fromEntries(flags.map((f) => [f.id.slice(0, 2), f.ok])), { a1: false, e1: true });
});

test('la migración es aditiva y la edición de bloques solo se habilita con la marca de la RPC', () => {
  assert.match(migration, /create or replace function public\.smyl_update_procedure_note/);
  assert.match(migration, /current_setting\('smyl\.procedure_edit', true\)/);
  assert.match(migration, /revoke all on function public\.smyl_procedure_block_draft_issue\(jsonb\) from public, anon, authenticated;/);
  assert.match(migration, /grant execute on function public\.smyl_update_procedure_note\(uuid, integer, jsonb\) to authenticated;/);
  assert.doesNotMatch(migration, /\bdelete from\b|\bdrop table\b|\bupdate public\.smyl_clinical_notes set status/i);
  // La edición genérica sigue rechazando cambios de bloque
  assert.match(migration, /El bloque del procedimiento de una nota no se modifica/);
});
