// Registro idempotente de recordatorios de cobro (20270124100000): el chat puede repetir el registro de un envío
// restaurado sin duplicarlo; las llamadas sin llave siguen igual.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bootFullSchema, pglitePath } from './helpers/full-schema-pglite.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('la migración es aditiva, quita solo la firma anterior y registra su sentinel', () => {
  const sql = read('supabase/migrations/20270124100000_smyl_cobro_registro_idempotente.sql');
  assert.match(sql, /^begin;/m); assert.match(sql, /^commit;/m);
  assert.match(sql, /add column if not exists request_key uuid/);
  assert.match(sql, /create unique index if not exists smyl_collection_reminders_request_key_idx[\s\S]*where request_key is not null/);
  assert.match(sql, /drop function if exists public\.smyl_log_collection_reminder\(uuid, text, uuid\);/);
  assert.match(sql, /smyl_has_permission\(v_tenant, 'messages\.respond'\)/);
  assert.match(sql, /grant execute on function public\.smyl_log_collection_reminder\(uuid, text, uuid, uuid\) to authenticated/);
  assert.match(read('supabase/functions/_shared/migration-sentinels.mjs'), /'20270124100000'[^\n]*smyl:cobro-idempotente/);
});

const uA = '00000000-0000-4000-8000-000000000001', uB = '00000000-0000-4000-8000-000000000002';
const p1 = '10000000-0000-4000-8000-000000000001', p2 = '10000000-0000-4000-8000-000000000002', pB = '10000000-0000-4000-8000-000000000003';
const k1 = '20000000-0000-4000-8000-000000000001', k2 = '20000000-0000-4000-8000-000000000002';

test('PostgreSQL: la misma llave registra una sola vez; sin llave, como antes; otra clínica no la ve', { skip: pglitePath ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
  const db = await bootFullSchema();
  t.after(() => db.close());
  const adm = async (s, a) => { await db.exec('reset role'); return db.query(s, a); };
  const as = async (u) => { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [u || '']); await db.exec('set role ' + (u ? 'authenticated' : 'anon')); };
  const log = async (u, args) => { await as(u); return (await db.query(`select smyl_log_collection_reminder(${args}) as at`)).rows[0].at; };
  const count = async (where) => Number((await adm(`select count(*) from smyl_collection_reminders where ${where}`)).rows[0].count);

  await adm(`insert into auth.users(id,email,raw_user_meta_data) values ('${uA}','a@a.test','{"nombre":"Clinica A"}'),('${uB}','b@b.test','{"nombre":"Clinica B"}')`);
  await adm(`insert into camila_pacientes(id,tenant_id,nombre) values ('${p1}','${uA}','Paciente 1'),('${p2}','${uA}','Paciente 2'),('${pB}','${uB}','Paciente B')`);

  // Primer registro con llave y su repetición (el envío restaurado): una sola fila y la misma fecha.
  const first = await log(uA, `'${p1}','pago_pendiente_v1',null,'${k1}'`);
  const again = await log(uA, `'${p1}','pago_pendiente_v1',null,'${k1}'`);
  assert.equal(again.getTime(), first.getTime());
  assert.equal(await count(`request_key='${k1}'`), 1);

  // La misma llave con otro paciente u otra plantilla es un error, no un duplicado silencioso.
  await assert.rejects(log(uA, `'${p2}','pago_pendiente_v1',null,'${k1}'`), /otros datos/);
  await assert.rejects(log(uA, `'${p1}','otro_cobro_v1',null,'${k1}'`), /otros datos/);

  // Llamada de clientes anteriores (tres argumentos con nombre): sigue registrando cada vez, sin llave.
  await as(uA);
  await db.query(`select smyl_log_collection_reminder(p_patient_id => '${p1}', p_template => 'pago_pendiente_v1', p_conversation_id => null)`);
  await db.query(`select smyl_log_collection_reminder(p_patient_id => '${p1}', p_template => 'pago_pendiente_v1', p_conversation_id => null)`);
  assert.equal(await count(`patient_id='${p1}' and request_key is null`), 2);

  // La llave es por clínica: otra clínica con la misma llave registra lo suyo y no recibe la fecha ajena.
  await log(uB, `'${pB}','pago_pendiente_v1',null,'${k1}'`);
  assert.equal(await count(`request_key='${k1}'`), 2);
  // …y no puede registrar pacientes ajenos, con o sin llave.
  await assert.rejects(log(uB, `'${p1}','pago_pendiente_v1',null,'${k2}'`), /no existe en tu clínica/);
  // Sin sesión no hay registro.
  await assert.rejects(log(null, `'${p1}','pago_pendiente_v1',null,'${k2}'`));
  assert.equal(await count(`request_key='${k2}'`), 0);
  // Solo existe la firma nueva: no hay ambigüedad con la anterior.
  assert.equal(Number((await adm(`select count(*) from pg_proc where proname='smyl_log_collection_reminder'`)).rows[0].count), 1);
});
