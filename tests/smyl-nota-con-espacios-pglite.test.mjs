// «La nota se llena tocando» — el guardado sin ventana y la firma contra las funciones REALES de Postgres (PGlite):
// smyl_create_clinical_note / smyl_update_procedure_note / smyl_sign_clinical_note, con el código de cliente de verdad
// (SmylProcedureSafety.saveProcedureNote + lo que arma la tarjeta). Requiere @electric-sql/pglite:
//   SMYL_PGLITE_DIR=/ruta/con/node_modules node --test tests/smyl-nota-con-espacios-pglite.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
let pgliteEntry;
try { pgliteEntry = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [resolve(process.env.SMYL_PGLITE_DIR)] : []), resolve('.')] }); }
catch (error) { if (error.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw error; }
const skip = pgliteEntry ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato en PostgreSQL.';

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PATIENT = '11111111-1111-4111-8111-111111111111';
const PRO = 'b1b1b1b1-b1b1-41b1-81b1-b1b1b1b1b1b1';
const J = (value) => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;
const lit = (v) => v == null ? 'null' : typeof v === 'object' ? J(v) : `'${String(v).replaceAll("'", "''")}'`;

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
    create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    insert into public.smyl_professionals(id, tenant_id, user_id, display_name, license_number, active) values ('${PRO}', '${OWNER}', '${OWNER}', 'Dra. de prueba', '1234567', true);
    grant select, insert, update on all tables in schema public to authenticated;`);
  await db.exec(actions.slice(actions.indexOf('create or replace function public.smyl_create_clinical_note'), actions.indexOf('create or replace function public.smyl_sign_clinical_note')));
  await db.exec(`alter table public.smyl_clinical_notes alter column status set default 'draft'`);
  await db.exec(read('supabase/migrations/20261126110000_smyl_clinical_note_signature_v2.sql'));
  await db.exec(read('supabase/migrations/20261205100000_smyl_consulta_write_guards.sql'));
  await db.exec(read('supabase/migrations/20261205180000_smyl_procedure_draft.sql'));
  await db.exec(`grant execute on all functions in schema public to authenticated;`);
  return db;
}
const as = (db, uid, fresh = true) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); select set_config('request.jwt.claims', '${JSON.stringify({ sub: uid, amr: fresh ? [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) }] : [] })}', false); set role authenticated;`);
const noteRow = async (db, id) => (await db.query(`select revision, status, document, signed_name, signed_license, signed_hash from public.smyl_clinical_notes where id = '${id}'`)).rows[0];
const count = async (db) => (await db.query(`select count(*)::int n from public.smyl_clinical_notes`)).rows[0].n;

// El `sb.rpc` del navegador, contra Postgres de verdad (argumentos con nombre).
function sbOver(db, log) {
  return {
    rpc: async (name, args) => {
      log.push([name, args]);
      try {
        const sql = `select to_jsonb(public.${name}(${Object.entries(args || {}).map(([k, v]) => `${k} => ${lit(v)}`).join(', ')})) as r`;
        return { data: (await db.query(sql)).rows[0].r, error: null };
      } catch (e) { return { data: null, error: { message: e.message, code: e.code } }; }
    },
    from: () => { const r = { select: () => r, eq: () => r, limit: () => r, then: (ok) => Promise.resolve({ data: [{ id: PRO }] }).then(ok) }; return r; }
  };
}

// Lo que arma la tarjeta: una limpieza con sus espacios tocados, confirmada y lista para firmar.
function limpieza(C, extra = {}) {
  const st = C.blank();
  st.service = { items: [], seeded: true, proposed: false, kit: {} };
  st.proc.id = 'limpieza'; st.proc.auto = false; st.proc.values = Object.assign({ placa: 'Moderada', sarro: 'Supragingival' }, extra);
  st.site.tooth = 'Boca completa'; st.site.confirmed = true; st.site.at = '2026-12-07T10:00:00.000Z'; st.allergies.done = true; st.anesthesia.none = true;
  return st;
}
const valuesOf = (C, st) => { const pf = C.prefill(st); return Object.assign({}, pf, { plan: pf.did || '' }); };

test('guardar sin ventana crea la nota con lo que se lee, se firma con la revisión devuelta y queda inmutable', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => { delete globalThis.window; return db.close(); });
  const log = []; globalThis.window = { sb: sbOver(db, log), miUsuario: { id: OWNER } };
  const PS = require('../smyl-procedure-safety.js'), C = require('../smyl-protocol-checklist.js');
  await as(db, OWNER);
  const base = await count(db), st = limpieza(C), values = valuesOf(C, st), noteId = 'c0c0c0c0-0000-4000-8000-c0c0c0c0c0c0';
  assert.equal(values.siteConfirmed, true); assert.equal(values.allergiesReviewed, true);
  const res = await PS.saveProcedureNote({ tenant: OWNER, patient: PATIENT, asa: null }, values, { complete: true, silent: true, noteId });
  assert.equal(res.noteId, noteId); assert.equal(res.revision, 1);
  const row = await noteRow(db, noteId);
  assert.equal(row.status, 'draft'); assert.equal(row.document.plan, values.did, 'la nota guardada es exactamente la que se leyó');
  assert.equal(row.document.plan, 'Profilaxis · boca completa. Placa moderada, sarro supragingival. Sin anestesia.', 'el plan guardado es el texto de la nota (esta nota no tiene líneas de Cierre)');
  assert.equal(row.document.procedure.site.confirmed, true); assert.equal(row.document.procedure.checks.allergies_reviewed, true);
  assert.deepEqual(log.map((x) => x[0]), ['smyl_create_clinical_note']);
  // Firma: la misma llamada que hace la tarjeta, con la revisión que devolvió el guardado.
  const signed = await window.sb.rpc('smyl_sign_clinical_note', { p_id: res.noteId, p_expected_revision: res.revision });
  assert.equal(signed.error, null);
  const after = await noteRow(db, noteId);
  assert.equal(after.status, 'signed'); assert.equal(after.signed_name, 'Dra. de prueba'); assert.equal(after.signed_license, '1234567'); assert.ok(after.signed_hash);
  assert.equal(await count(db), base + 1);
  // Una nota firmada nunca se reescribe: ni por el reintento de guardar ni por un cambio posterior.
  const again = await PS.saveProcedureNote({ tenant: OWNER, patient: PATIENT, asa: null }, valuesOf(C, limpieza(C, { placa: 'Abundante' })), { complete: true, silent: true, noteId });
  assert.equal(again.noteId, noteId);
  assert.equal((await noteRow(db, noteId)).document.plan, values.did, 'la nota firmada conserva su texto');
  assert.equal(await count(db), base + 1, 'sin duplicados');
});

test('firmar sin reautenticación reciente es rechazado por el servidor y la nota queda como borrador', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => { delete globalThis.window; return db.close(); });
  const log = []; globalThis.window = { sb: sbOver(db, log), miUsuario: { id: OWNER } };
  const PS = require('../smyl-procedure-safety.js'), C = require('../smyl-protocol-checklist.js');
  await as(db, OWNER, false);
  const base = await count(db), noteId = 'c1c1c1c1-0000-4000-8000-c1c1c1c1c1c1';
  const res = await PS.saveProcedureNote({ tenant: OWNER, patient: PATIENT, asa: null }, valuesOf(C, limpieza(C)), { complete: true, silent: true, noteId });
  const r = await window.sb.rpc('smyl_sign_clinical_note', { p_id: res.noteId, p_expected_revision: res.revision });
  assert.match(r.error.message, /Confirma tu identidad/);
  assert.equal((await noteRow(db, noteId)).status, 'draft');
  // El borrador se conserva y se puede firmar después, sin duplicar la nota.
  await as(db, OWNER, true);
  assert.equal((await window.sb.rpc('smyl_sign_clinical_note', { p_id: noteId, p_expected_revision: res.revision })).error, null);
  assert.equal(await count(db), base + 1);
});

test('un reintento tras una respuesta perdida usa el mismo id: el borrador existente se actualiza, nunca se duplica', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => { delete globalThis.window; return db.close(); });
  const log = []; globalThis.window = { sb: sbOver(db, log), miUsuario: { id: OWNER } };
  const PS = require('../smyl-procedure-safety.js'), C = require('../smyl-protocol-checklist.js');
  await as(db, OWNER);
  const base = await count(db), noteId = 'c2c2c2c2-0000-4000-8000-c2c2c2c2c2c2', o = { tenant: OWNER, patient: PATIENT, asa: null };
  // Primer intento: el servidor guardó pero la respuesta se perdió (el cliente no sabe la revisión).
  await PS.saveProcedureNote(o, valuesOf(C, limpieza(C, { placa: 'Escasa' })), { complete: false, silent: true, noteId });
  log.length = 0;
  // Segundo intento: el doctor cambió un espacio y vuelve a guardar con el mismo id y sin revisión.
  const res = await PS.saveProcedureNote(o, valuesOf(C, limpieza(C, { placa: 'Abundante' })), { complete: true, silent: true, noteId });
  assert.deepEqual(log.map((x) => x[0]), ['smyl_create_clinical_note', 'smyl_update_procedure_note']);
  assert.equal(res.revision, 2);
  const row = await noteRow(db, noteId);
  assert.match(row.document.plan, /Placa abundante/); assert.equal(row.revision, 2); assert.equal(await count(db), base + 1);
  // Si el contenido es el mismo, no se toca la nota (sin revisiones de más).
  log.length = 0;
  const same = await PS.saveProcedureNote(o, valuesOf(C, limpieza(C, { placa: 'Abundante' })), { complete: true, silent: true, noteId });
  assert.deepEqual(log.map((x) => x[0]), ['smyl_create_clinical_note']); assert.equal(same.revision, 2);
});

test('el servidor sigue decidiendo: sin sitio ni alergias confirmados el guardado completo es rechazado, el borrador no', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => { delete globalThis.window; return db.close(); });
  globalThis.window = { sb: sbOver(db, []), miUsuario: { id: OWNER } };
  const PS = require('../smyl-procedure-safety.js'), C = require('../smyl-protocol-checklist.js');
  await as(db, OWNER);
  const st = limpieza(C); st.site.confirmed = false; st.site.at = null; st.allergies.done = false;
  const base = await count(db), values = valuesOf(C, st), o = { tenant: OWNER, patient: PATIENT, asa: null };
  await assert.rejects(() => PS.saveProcedureNote(o, values, { complete: true, silent: true, noteId: 'c3c3c3c3-0000-4000-8000-c3c3c3c3c3c3' }), (e) => e.validation === true);
  assert.equal(await count(db), base, 'no se guardó nada');
  const draft = await PS.saveProcedureNote(o, values, { complete: false, silent: true, noteId: 'c4c4c4c4-0000-4000-8000-c4c4c4c4c4c4' });
  const row = await noteRow(db, draft.noteId);
  assert.equal(row.status, 'draft'); assert.equal(row.document.procedure.site.confirmed, false); assert.notEqual(row.document.procedure.checks && row.document.procedure.checks.allergies_reviewed, true);
});
