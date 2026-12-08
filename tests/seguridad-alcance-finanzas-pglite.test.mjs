// Alcance por sucursal en Finanzas y lista de espera (CR-05 / CR-06): saldos, planes, crédito, recordatorios y lista de espera.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bootFullSchema, pglitePath } from './helpers/full-schema-pglite.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const migration = read('supabase/migrations/20261229110000_smyl_alcance_finanzas.sql');

test('la migración filtra las RPC y las políticas con los predicados de alcance', () => {
  for (const f of ['smyl_finance_account_balances', 'smyl_appointment_billing', 'smyl_patient_simulation_billing']) assert.match(migration, new RegExp('FUNCTION public\\.' + f));
  assert.ok((migration.match(/smyl_can_access_finance_patient\(/g) || []).length >= 8);
  for (const p of ['smyl_payment_plans_read', 'smyl_payment_plan_installments_read', 'smyl_finance_credit_applications_read', 'smyl_collection_reminders_read', 'smyl_collection_prefs_read', 'smyl_waitlist_entries_read']) assert.match(migration, new RegExp(p));
  assert.match(read('supabase/functions/_shared/migration-sentinels.mjs'), /'20261229110000'/);
});

const U = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const ids = { uA: U(1), fin1: U(13), fin2: U(14), rec1: U(15) };
const P = { p1: '10000000-0000-4000-8000-000000000001', p2: '10000000-0000-4000-8000-000000000002' };

test('PostgreSQL: Finanzas y Recepción de la sucursal 1 no ven montos ni notas de la sucursal 2', { skip: pglitePath ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
  const db = await bootFullSchema();
  t.after(() => db.close());
  const adm = async (s, a) => { await db.exec('reset role'); return db.query(s, a); };
  const as = async (u) => { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [u || '']); await db.exec('set role ' + (u ? 'authenticated' : 'anon')); };
  const rows = async (u, s) => { await as(u); return (await db.query(s)).rows; };
  const { uA } = ids;

  await adm(`insert into auth.users(id,email,raw_user_meta_data) values ('${uA}','a@a.test','{"nombre":"Clinica A"}')`);
  await adm('alter table auth.users disable trigger camila_on_auth_user_created');
  for (const k of ['fin1', 'fin2', 'rec1']) await adm(`insert into auth.users(id,email) values ('${ids[k]}','${k}@x.test')`);
  await adm('alter table auth.users enable trigger camila_on_auth_user_created');
  for (const k of ['fin1', 'fin2', 'rec1']) await adm(`insert into camila_usuarios(id,tenant_id,rol,nombre,email,activo) values ('${ids[k]}','${uA}','staff','${k}','${k}@x.test',true)`);
  const b1 = (await adm(`select id from smyl_branches where tenant_id='${uA}' and is_default`)).rows[0].id;
  await as(uA);
  const b2 = (await db.query(`insert into smyl_branches(tenant_id,name,active) values ('${uA}','Norte',true) returning id`)).rows[0].id;
  const role = async (c) => (await adm(`select id from smyl_roles where code='${c}' and tenant_id='${uA}'`)).rows[0].id;
  for (const [u, c] of [['fin1', 'finanzas'], ['fin2', 'finanzas'], ['rec1', 'recepcion']]) { await as(uA); await db.query(`select smyl_set_member_role('${ids[u]}','${await role(c)}')`); }
  await adm(`delete from smyl_member_branches where tenant_id='${uA}' and user_id <> '${uA}'`);
  await adm(`insert into smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values ('${uA}','${ids.fin1}','${b1}',true),('${uA}','${ids.rec1}','${b1}',true),('${uA}','${ids.fin2}','${b2}',true)`);
  await adm(`insert into camila_pacientes(id,tenant_id,nombre,branch_id) values ('${P.p1}','${uA}','Paciente 1','${b1}'),('${P.p2}','${uA}','Paciente 2 Norte','${b2}')`);
  await as(uA);
  await db.query(`select (smyl_post_charge(gen_random_uuid(),gen_random_uuid(),'${P.p1}','${b1}',null,null,null,'Limpieza P1',1,1500,0,0,null)).id`);
  await db.query(`select (smyl_post_charge(gen_random_uuid(),gen_random_uuid(),'${P.p2}','${b2}',null,null,null,'Ortodoncia P2',1,98000,0,0,null)).id`);
  await adm(`select set_config('request.jwt.claim.sub','${uA}',false)`);
  await adm('set session_replication_role=replica');
  const svc = (await adm(`insert into smyl_services(tenant_id,name) values ('${uA}','Consulta') returning id`)).rows[0].id;
  const plan = '40000000-0000-4000-8000-000000000002';
  await adm(`insert into smyl_payment_plans(id,tenant_id,patient_id,batch_id,frequency,installment_count,base_amount,first_due_on,created_by,updated_by) values ('${plan}','${uA}','${P.p2}',gen_random_uuid(),'monthly',6,98000,current_date,'${uA}','${uA}')`);
  await adm(`insert into smyl_payment_plan_installments(tenant_id,plan_id,n,due_on,amount) values ('${uA}','${plan}',1,current_date,16333)`);
  await adm(`insert into smyl_waitlist_entries(tenant_id,patient_id,service_id,branch_id,note) values ('${uA}','${P.p2}','${svc}','${b2}','dolor fuerte, urgente (paciente Norte)'),('${uA}','${P.p1}','${svc}','${b1}','limpieza')`);
  await adm(`insert into smyl_finance_credit_applications(id,tenant_id,idempotency_key,patient_id,charge_id,amount,created_by) values (gen_random_uuid(),'${uA}',gen_random_uuid(),'${P.p2}',(select id from smyl_finance_charges where patient_id='${P.p2}' limit 1),500,'${uA}')`);
  await adm(`insert into smyl_collection_reminders(tenant_id,patient_id,template_name) values ('${uA}','${P.p1}','recordatorio'),('${uA}','${P.p2}','recordatorio')`);
  await adm('set session_replication_role=origin');

  // Saldos (RPC security definer): fin1 solo ve al paciente de su sucursal; fin2 solo al del Norte; el propietario a los dos
  const saldos = async (u) => (await rows(u, `select patient_id, total_amount from smyl_finance_account_balances(null, current_date)`)).map((r) => r.patient_id).sort();
  assert.deepEqual(await saldos(ids.fin1), [P.p1]);
  assert.deepEqual(await saldos(ids.fin2), [P.p2]);
  assert.deepEqual(await saldos(uA), [P.p1, P.p2].sort());
  // Pedir directamente el saldo de un paciente ajeno devuelve vacío, no el monto
  assert.equal((await rows(ids.fin1, `select 1 from smyl_finance_account_balances('${P.p2}', current_date)`)).length, 0);
  // Cobro de simulaciones del paciente ajeno
  const sim = (await rows(ids.fin1, `select smyl_patient_simulation_billing('${P.p2}') r`))[0].r;
  assert.equal((sim.charges || []).length, 0);
  // Tablas operativas
  assert.equal((await rows(ids.fin1, `select 1 from smyl_payment_plans`)).length, 0);
  assert.equal((await rows(ids.fin1, `select 1 from smyl_payment_plan_installments`)).length, 0);
  assert.equal((await rows(ids.fin1, `select 1 from smyl_finance_credit_applications`)).length, 0);
  assert.deepEqual((await rows(ids.fin1, `select patient_id from smyl_collection_reminders`)).map((r) => r.patient_id), [P.p1]);
  assert.equal((await rows(ids.fin2, `select 1 from smyl_payment_plans`)).length, 1);
  assert.equal((await rows(ids.fin2, `select 1 from smyl_payment_plan_installments`)).length, 1);
  assert.equal((await rows(uA, `select 1 from smyl_payment_plans`)).length, 1);
  // Lista de espera: Recepción de la sucursal 1 ve la suya y no la nota del Norte
  const notas = (await rows(ids.rec1, `select note from smyl_waitlist_entries`)).map((r) => r.note);
  assert.deepEqual(notas, ['limpieza']);
  assert.equal((await rows(uA, `select 1 from smyl_waitlist_entries`)).length, 2);
});
