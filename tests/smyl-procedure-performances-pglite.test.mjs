// Consulta · fase 1 — libro de realizaciones en un Postgres real en memoria (PGlite).
// Requiere @electric-sql/pglite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test <este archivo>
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const migration = read('supabase/migrations/20261205110000_smyl_procedure_performances.sql');
const require = createRequire(import.meta.url);
let pgliteEntry;
try { pgliteEntry = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [resolve(process.env.SMYL_PGLITE_DIR)] : []), resolve('.')] }); }
catch (error) { if (error.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw error; }
const skip = pgliteEntry ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato en PostgreSQL.';

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PATIENT = '11111111-1111-4111-8111-111111111111';
const TREATMENT = '22222222-2222-4222-8222-222222222222';
const J = (value) => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;
const doc = (tooth) => ({ assessment: '', plan: 'Se realizó', procedure: { v: 3, type: 'none', site: { tooth, confirmed: true, confirmed_tooth: tooth }, checks: { allergies_reviewed: true } } });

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
    grant select, insert, update on all tables in schema public to authenticated; grant execute on all functions in schema public to authenticated;
    reset role; select set_config('request.jwt.claim.sub', '${OWNER}', false); set role authenticated;`);
  return db;
}
const server = (db) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${OWNER}', false);`);
const sign = (db, note) => db.exec(`update public.smyl_clinical_notes set status = 'signed', signed_by = '${OWNER}', signed_at = now(), signed_hash = 'hash-${note.slice(0, 4)}' where id = '${note}'`);

test('una ejecución firmada se proyecta al libro; lo ya completado se respalda como legacy; el libro es de solo anexar', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await db.query(`select * from public.smyl_sync_procedure_executions_v1('${PATIENT}', '${TREATMENT}')`);
  await server(db);
  await db.exec(`insert into public.smyl_procedure_executions(tenant_id, patient_id, treatment_id, decision_id, proposal_id, proposal_revision, proposal_item_id, plan_revision, branch_id, accepted_quantity, item_snapshot, created_by, updated_by)
    select tenant_id, patient_id, treatment_id, decision_id, proposal_id, proposal_revision, 'quote-x', plan_revision, branch_id, 2, item_snapshot, created_by, updated_by
      from public.smyl_procedure_executions order by created_at limit 1`);
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${OWNER}', false); set role authenticated;`);
  const execs = (await db.query(`select id, proposal_item_id, accepted_quantity from public.smyl_list_procedure_executions_v1('${PATIENT}', '${TREATMENT}') order by proposal_item_id`)).rows;
  assert.ok(execs.length >= 2, 'el escenario deja al menos dos conceptos aceptados');
  const [first, second] = execs;
  const noteA = 'a1a1a1a1-1111-4111-8111-a1a1a1a1a1a1', noteB = 'b2b2b2b2-2222-4222-8222-b2b2b2b2b2b2';

  // Una ejecución completada ANTES de la migración (modelo anterior, todo o nada).
  await db.query(`select public.smyl_create_procedure_note_v1('${first.id}', '${noteA}', null, null, null, ${J(doc('36'))})`);
  await server(db); await sign(db, noteA);
  assert.equal((await db.query(`select status from public.smyl_procedure_executions where id = '${first.id}'`)).rows[0].status, 'completed');

  await db.exec(migration);
  await db.exec(migration); // idempotente
  const legacy = (await db.query(`select kind, quantity::float q, note_id, note_signed_hash from public.smyl_procedure_performances where execution_id = '${first.id}'`)).rows;
  assert.deepEqual(legacy, [{ kind: 'legacy_execution', q: Number(first.accepted_quantity), note_id: noteA, note_signed_hash: 'hash-a1a1' }]);

  // Una ejecución firmada DESPUÉS: la proyecta el servidor, con piezas separadas y el hash de la nota.
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${OWNER}', false); set role authenticated;`);
  await db.query(`select public.smyl_create_procedure_note_v1('${second.id}', '${noteB}', null, null, null, ${J(doc('11, 12 y 21'))})`);
  await server(db);
  assert.equal((await db.query(`select count(*)::int n from public.smyl_procedure_performances where execution_id = '${second.id}'`)).rows[0].n, 0, 'un borrador no es una realización');
  await sign(db, noteB);
  const row = (await db.query(`select kind, sites, note_signed_hash, created_by from public.smyl_procedure_performances where execution_id = '${second.id}'`)).rows;
  assert.equal(row.length, 1);
  assert.equal(row[0].kind, 'performed');
  assert.deepEqual(row[0].sites, ['11', '12', '21']);
  assert.equal(row[0].note_signed_hash, 'hash-b2b2');
  assert.equal(row[0].created_by, OWNER);

  // Solo anexar: ni edición ni borrado, ni siquiera con el rol dueño de la tabla.
  await assert.rejects(() => db.exec(`update public.smyl_procedure_performances set quantity = 99`), /solo anexar/);
  await assert.rejects(() => db.exec(`delete from public.smyl_procedure_performances`), /solo anexar/);
  // Una ejecución no puede tener dos realizaciones.
  await assert.rejects(() => db.exec(`insert into public.smyl_procedure_performances(tenant_id, patient_id, treatment_id, execution_id, proposal_id, proposal_item_id, kind, quantity, performed_at)
    select tenant_id, patient_id, treatment_id, id, proposal_id, proposal_item_id, 'performed', 1, now() from public.smyl_procedure_executions where id = '${second.id}'`), /duplicate key|unique/i);
});

test('el avance sale del libro: una cita completada sin nota firmada no lo mueve y se informa aparte', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await server(db);
  await db.exec(`
    alter table public.smyl_finance_charges add column if not exists proposal_id uuid, add column if not exists proposal_item_id text, add column if not exists concept text, add column if not exists quantity numeric, add column if not exists total_amount numeric;
    create table if not exists public.smyl_appointment_quote_links (tenant_id uuid, appointment_id uuid, proposal_id uuid, proposal_item_id text);
    create table if not exists public.smyl_finance_payment_allocations (tenant_id uuid, charge_id uuid, amount numeric);
    create table if not exists public.smyl_finance_refund_allocations (tenant_id uuid, charge_id uuid, amount numeric);
    create or replace function public.smyl_can_access_finance_patient(p_tenant uuid, p_patient uuid, p_branch uuid default null)
      returns boolean language sql stable as $$ select coalesce(current_setting('test.finance_scope', true), 'clinic') <> 'none' $$;`);
  await db.query(`select * from public.smyl_sync_procedure_executions_v1('${PATIENT}', '${TREATMENT}')`);
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${OWNER}', false);`);
  await db.exec(`insert into public.smyl_procedure_executions(tenant_id, patient_id, treatment_id, decision_id, proposal_id, proposal_revision, proposal_item_id, plan_revision, branch_id, accepted_quantity, item_snapshot, created_by, updated_by)
    select tenant_id, patient_id, treatment_id, decision_id, proposal_id, proposal_revision, 'quote-x', plan_revision, branch_id, 2, item_snapshot, created_by, updated_by
      from public.smyl_procedure_executions order by created_at limit 1`);
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${OWNER}', false); set role authenticated;`);
  await server(db);
  const execs = (await db.query(`select id, proposal_id, proposal_item_id, accepted_quantity from public.smyl_procedure_executions order by proposal_item_id`)).rows;
  const [first, second] = execs;
  // Un cargo por concepto aceptado (el escenario ya trae los suyos; se reemplazan por unos conocidos).
  await db.exec(`delete from public.smyl_finance_charges where proposal_item_id is not null`);
  for (const [i, e] of execs.entries()) {
    await db.exec(`insert into public.smyl_finance_charges(id, tenant_id, patient_id, status, idempotency_key, created_by, proposal_id, proposal_item_id, concept, quantity, unit_price, discount_amount, tax_amount, total_amount)
      values (gen_random_uuid(), '${OWNER}', '${PATIENT}', 'open', gen_random_uuid(), '${OWNER}', '${e.proposal_id}', '${e.proposal_item_id}', 'Concepto ${i}', ${e.accepted_quantity}, 100, 0, 0, ${100 * e.accepted_quantity})`);
  }
  // Una cita completada ligada al primer concepto, sin ninguna nota firmada.
  const appt = (await db.query(`insert into public.smyl_appointments(tenant_id, patient_id) values ('${OWNER}', '${PATIENT}') returning id`)).rows[0];
  await db.exec(`update public.smyl_appointments set status = 'completed' where id = '${appt.id}';
    insert into public.smyl_appointment_quote_links values ('${OWNER}', '${appt.id}', '${first.proposal_id}', '${first.proposal_item_id}')`);
  await db.exec(migration);
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${OWNER}', false); set role authenticated;`);
  const progress = async () => (await db.query(`select public.smyl_treatment_progress('${PATIENT}', '${TREATMENT}') p`)).rows[0].p;

  let p = await progress();
  assert.equal(p.basis, 'performances');
  assert.equal(Number(p.totals.done), 0, 'la cita completada NO mueve el avance');
  assert.equal(Number(p.totals.closed_without_record), 1, 'se informa como cita cerrada sin registro clínico');
  assert.equal(p.concepts.find((c) => c.item_id === first.proposal_item_id).closed_without_record, true);
  assert.equal(Number(p.totals.realized_value), 0);

  // Se firma la nota del primer concepto: el avance sube y la cita deja de estar «sin registro».
  await db.query(`select public.smyl_create_procedure_note_v1('${first.id}', 'a1a1a1a1-1111-4111-8111-a1a1a1a1a1a1', null, null, null, ${J(doc('36'))})`);
  await server(db); await sign(db, 'a1a1a1a1-1111-4111-8111-a1a1a1a1a1a1');
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${OWNER}', false); set role authenticated;`);
  p = await progress();
  assert.equal(Number(p.totals.done), Number(first.accepted_quantity));
  assert.equal(Number(p.totals.closed_without_record), 0);
  assert.equal(Number(p.totals.realized_value), 100 * Number(first.accepted_quantity));

  // Sin alcance financiero no hay importes, pero el avance clínico sigue.
  await db.exec(`select set_config('test.finance_scope', 'none', false)`);
  p = await progress();
  assert.equal(Number(p.totals.done), Number(first.accepted_quantity));
  assert.equal(p.totals.realized_value, null);
  assert.equal(p.concepts[0].amount, null);
  void second;
});

test('la migración es aditiva y de solo anexar', () => {
  assert.match(migration, /create table if not exists public\.smyl_procedure_performances/);
  assert.match(migration, /kind text not null check \(kind in \('performed', 'legacy_execution'\)\)/);
  assert.match(migration, /on conflict \(tenant_id, execution_id\) do nothing/);
  assert.match(migration, /revoke all on function public\.smyl_project_procedure_performance\(\) from public, anon, authenticated;/);
  assert.match(migration, /grant select on public\.smyl_procedure_performances to authenticated;/);
  assert.doesNotMatch(migration, /grant (insert|update|delete)/i);
  // No cambia las tablas existentes ni promueve citas a realizaciones
  assert.doesNotMatch(migration, /alter table public\.smyl_procedure_executions|drop table|delete from|update public\./i);
  assert.doesNotMatch(migration, /insert into public\.smyl_procedure_performances[\s\S]{0,900}from public\.smyl_appointments/);
});
