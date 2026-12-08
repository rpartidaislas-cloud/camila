// Alcance por sucursal en cumplimiento, bitácora sanitaria, traslados de profesionales y vínculos de cotización (CR-05).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bootFullSchema, pglitePath } from './helpers/full-schema-pglite.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const migration = read('supabase/migrations/20261229130000_smyl_alcance_cumplimiento.sql');

test('la migración filtra las cinco RPC con los predicados de alcance', () => {
  for (const f of ['smyl_compliance_overview', 'smyl_daily_sanitation_overview', 'smyl_professional_travel_conflicts', 'smyl_appointment_quote_links_for', 'smyl_appointment_quote_candidates']) assert.match(migration, new RegExp('FUNCTION public\\.' + f));
  assert.ok((migration.match(/smyl_actor_in_branch\(/g) || []).length >= 8);
  assert.match(migration, /smyl_can_access_schedule_row\(/);
  assert.match(migration, /smyl_can_access_patient\(/);
  assert.match(read('supabase/functions/_shared/migration-sentinels.mjs'), /'20261229130000'/);
});

const U = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const ids = { uA: U(1), as1: U(13), as2: U(14), rec1: U(15), rec2: U(16) };
const P = { p1: '10000000-0000-4000-8000-000000000001', p2: '10000000-0000-4000-8000-000000000002' };

test('PostgreSQL: cada sucursal ve solo su esterilización, bitácora, traslados y vínculos de cotización', { skip: pglitePath ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
  const db = await bootFullSchema();
  t.after(() => db.close());
  const adm = async (s, a) => { await db.exec('reset role'); return db.query(s, a); };
  const as = async (u) => { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [u || '']); await db.exec('set role ' + (u ? 'authenticated' : 'anon')); };
  const rows = async (u, s) => { await as(u); return (await db.query(s)).rows; };
  const { uA } = ids;
  const keys = ['as1', 'as2', 'rec1', 'rec2'];

  await adm(`insert into auth.users(id,email,raw_user_meta_data) values ('${uA}','a@a.test','{"nombre":"Clinica A"}')`);
  await adm('alter table auth.users disable trigger camila_on_auth_user_created');
  for (const k of keys) await adm(`insert into auth.users(id,email) values ('${ids[k]}','${k}@x.test')`);
  await adm('alter table auth.users enable trigger camila_on_auth_user_created');
  for (const k of keys) await adm(`insert into camila_usuarios(id,tenant_id,rol,nombre,email,activo) values ('${ids[k]}','${uA}','staff','${k}','${k}@x.test',true)`);
  const b1 = (await adm(`select id from smyl_branches where tenant_id='${uA}' and is_default`)).rows[0].id;
  await as(uA);
  const b2 = (await db.query(`insert into smyl_branches(tenant_id,name,active) values ('${uA}','Norte',true) returning id`)).rows[0].id;
  const role = async (c) => (await adm(`select id from smyl_roles where code='${c}' and tenant_id='${uA}'`)).rows[0].id;
  for (const k of keys) { await as(uA); await db.query(`select smyl_set_member_role('${ids[k]}','${await role(k.startsWith('rec') ? 'recepcion' : 'asistente')}')`); }
  await adm(`delete from smyl_member_branches where tenant_id='${uA}' and user_id <> '${uA}'`);
  await adm(`insert into smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values ('${uA}','${ids.as1}','${b1}',true),('${uA}','${ids.as2}','${b2}',true),('${uA}','${ids.rec1}','${b1}',true),('${uA}','${ids.rec2}','${b2}',true)`);
  await adm(`insert into camila_pacientes(id,tenant_id,nombre,branch_id) values ('${P.p1}','${uA}','Paciente 1','${b1}'),('${P.p2}','${uA}','Paciente 2 Norte','${b2}')`);

  await adm('set session_replication_role=replica');
  await adm(`insert into smyl_sterilization_logs(tenant_id,branch_id,kind,indicator_ok) values ('${uA}','${b1}','cycle',true),('${uA}','${b2}','cycle',true),('${uA}','${b2}','cycle',true)`);
  const pro = (await adm(`insert into smyl_professionals(tenant_id,display_name) values ('${uA}','Dra. Móvil') returning id`)).rows[0].id;
  await adm(`insert into smyl_professional_hours(tenant_id,professional_id,branch_id,weekday,starts_at,ends_at) values ('${uA}','${pro}','${b1}',1,'09:00','13:00'),('${uA}','${pro}','${b2}',1,'13:10','18:00')`);
  const svc = (await adm(`insert into smyl_services(tenant_id,name) values ('${uA}','Consulta') returning id`)).rows[0].id;
  const appt = async (branch, patient, h) => (await adm(`insert into smyl_appointments(id,tenant_id,branch_id,patient_id,professional_id,service_id,starts_at,ends_at,created_by,updated_by) values (gen_random_uuid(),'${uA}','${branch}','${patient}','${pro}','${svc}',now()+interval '${h} hours',now()+interval '${h + 1} hours','${uA}','${uA}') returning id`)).rows[0].id;
  const a1 = await appt(b1, P.p1, 0);
  const a2 = await appt(b2, P.p2, 3);
  const prop = '50000000-0000-4000-8000-000000000001';
  for (const [a, p] of [[a1, P.p1], [a2, P.p2]]) await adm(`insert into smyl_appointment_quote_links(tenant_id,appointment_id,patient_id,proposal_id,proposal_revision,proposal_item_id) values ('${uA}','${a}','${p}','${prop}',1,'item-${a.slice(0, 4)}')`);
  await adm('set session_replication_role=origin');

  // Cumplimiento: cada sucursal cuenta solo sus ciclos; el propietario, todos
  const ciclos = async (u) => Number((await rows(u, `select (smyl_compliance_overview()->'sterilization'->>'cycles')::int c`))[0].c);
  assert.equal(await ciclos(ids.as1), 1);
  assert.equal(await ciclos(ids.as2), 2);
  assert.equal(await ciclos(uA), 3);

  // Bitácora sanitaria: pedir otra sucursal se rechaza; sin sucursal elige la propia
  await as(ids.as1);
  await assert.rejects(db.query(`select smyl_daily_sanitation_overview('${b2}', null)`), /acceso a esa sucursal/);
  assert.equal((await rows(ids.as2, `select smyl_daily_sanitation_overview(null, null)->'context'->>'branch_id' b`))[0].b, b2);

  // Traslados: el conflicto cruza dos sucursales; solo lo ve quien pertenece a ambas (propietario)
  assert.equal((await rows(ids.as1, `select * from smyl_professional_travel_conflicts()`)).length, 0);
  assert.equal((await rows(uA, `select * from smyl_professional_travel_conflicts()`)).length, 1);

  // Vínculos de cotización: cada quien solo las citas de su sucursal
  const vinc = async (u) => (await rows(u, `select appointment_id from smyl_appointment_quote_links_for(array['${a1}','${a2}']::uuid[])`)).map((r) => r.appointment_id);
  assert.deepEqual(await vinc(ids.rec1), [a1]);
  assert.deepEqual(await vinc(ids.rec2), [a2]);
  assert.deepEqual(await vinc(ids.as1), []); // asistente: alcance «propio», no ve citas de otros
  assert.equal((await vinc(uA)).length, 2);
  assert.deepEqual(await rows(ids.rec1, `select * from smyl_appointment_quote_candidates('${a2}')`), []);
});
