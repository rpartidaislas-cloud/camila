import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHmac } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { acceptTrial, acceptReply, signedAction } from '../supabase/functions/_shared/lana-aftercare-core.mjs';
import { SENTINELAS } from '../supabase/functions/_shared/migration-sentinels.mjs';

const require = createRequire(path.resolve(process.env.SMYL_PGLITE_DIR || '.', 'loader.cjs'));
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (error) { if (process.env.SMYL_REQUIRE_PGLITE === '1') throw error; }
const read = f => readFileSync(new URL('../supabase/migrations/' + f, import.meta.url), 'utf8');
const base = read('20270123110000_smyl_posconsulta.sql');
const trial = read('20270124100000_smyl_posconsulta_ensayo.sql');
const tenant = randomUUID(), other = randomUUID(), lana = randomUUID(), service = randomUUID(), inactive = randomUUID();
const ev = n => String(n).repeat(64).slice(0, 64);

test('ensayo posconsulta • SQL real: genera, canjea una vez, vence y no sale de la clínica', { skip: !PGlite }, async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
  create schema auth;create schema storage;
  create role anon;create role authenticated;create role service_role bypassrls;
  create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('smyl.actor',true),'')::uuid $$;
  create function smyl_current_tenant() returns uuid language sql as $$ select '${tenant}'::uuid $$;
  create function smyl_tenant_active(uuid) returns boolean language sql as $$ select true $$;
  create function smyl_has_permission(uuid,text) returns boolean language sql as $$ select true $$;
  create function smyl_can_access_patient(uuid,uuid,text) returns boolean language sql as $$ select true $$;
  create function smyl_chat_visible(uuid,uuid,uuid) returns boolean language sql as $$ select true $$;
  create function smyl_auto_media_linked(uuid,uuid) returns boolean language sql as $$ select $1='${tenant}'::uuid and $2='${lana}'::uuid $$;
  create table storage.objects(name text,bucket_id text,metadata jsonb);
  create table storage.buckets(id text,public boolean);
  create table smyl_services(tenant_id uuid,id uuid,name text,active boolean);
  create table smyl_branches(tenant_id uuid,id uuid,name text,active boolean);
  create table smyl_professionals(tenant_id uuid,id uuid,user_id uuid,active boolean,display_name text,license_number text);
  create table smyl_appointments(id uuid,patient_id uuid,tenant_id uuid,branch_id uuid,service_id uuid);
  create table smyl_clinical_notes(id uuid,tenant_id uuid,patient_id uuid,professional_id uuid,appointment_id uuid,status text,signed_at timestamptz,signed_by uuid);
  create table camila_usuarios(id uuid,tenant_id uuid,activo boolean);
  create table smyl_member_roles(user_id uuid,role_id uuid,tenant_id uuid);
  create table smyl_roles(id uuid,tenant_id uuid,active boolean);
  create table smyl_role_permissions(tenant_id uuid,role_id uuid,permission_key text);
  create table camila_lana_handoffs(tenant_id uuid,patient_id uuid,lana_channel text,lana_conversation_id uuid);
  create table camila_pacientes(id uuid,tenant_id uuid,branch_id uuid,telefono text,consentimiento_whatsapp boolean);
  create table camila_tenants(id uuid,config jsonb);
  insert into smyl_services values('${tenant}','${service}','Extracción de ejemplo',true),('${tenant}','${inactive}','Sin protocolo',true);
  `);
  await db.exec(base);
  await db.exec(trial); await db.exec(trial); // idempotente
  await db.exec(`insert into smyl_aftercare_protocols(tenant_id,service_id,revision,enabled,instructions,followup_hours,updated_by)
    values('${tenant}','${service}',1,false,'Indicaciones de ejemplo para casa.',24,'${tenant}')`);

  const as = async (role, actor) => db.exec(`reset role; set smyl.actor='${actor || ''}'; set role ${role}`);
  const gen = async data => (await db.query('select smyl_aftercare_trial($1::jsonb) r', [JSON.stringify(data)])).rows[0].r;
  const redeem = async data => { await as('service_role'); return (await db.query('select smyl_aftercare_trial_redeem($1::jsonb) r', [JSON.stringify(data)])).rows[0].r; };

  // Solo la cuenta de la clínica genera códigos, y solo para su propio tenant.
  await as('authenticated', randomUUID());
  await assert.rejects(gen({ tenant_id: tenant, service_id: service }), /permission|privilege/i);
  await as('authenticated', tenant);
  await assert.rejects(gen({ tenant_id: other, service_id: service }), /permission|privilege/i);
  await assert.rejects(gen({ tenant_id: tenant, service_id: inactive }), /Guarda primero el protocolo/);
  const a = await gen({ tenant_id: tenant, service_id: service });
  assert.match(a.code, /^[0-9A-F]{6}$/);
  assert.equal(a.service_name, 'Extracción de ejemplo');
  // anon y authenticated no leen la tabla; authenticated no puede canjear.
  await assert.rejects(db.query('select * from smyl_aftercare_trials'), /permission/i);
  await assert.rejects(db.query('select smyl_aftercare_trial_redeem($1::jsonb)', ['{}']), /permission/i);

  // Canje válido, reintento del mismo evento y segundo uso.
  const req = { tenant_id: tenant, lana_tenant_id: lana, code: a.code, event_id: ev('a') };
  assert.deepEqual(await redeem(req), { status: 'valid', service_name: 'Extracción de ejemplo', instructions: 'Indicaciones de ejemplo para casa.' });
  assert.equal((await redeem(req)).status, 'valid', 'el mismo evento reintentado recibe lo mismo');
  assert.deepEqual(await redeem({ ...req, event_id: ev('b') }), { status: 'used' });
  assert.deepEqual(await redeem({ ...req, code: a.code.toLowerCase(), event_id: ev('c') }), { status: 'used' });

  // Otra cuenta de LANA, otra clínica, formatos inválidos o código inexistente: «unknown», sin pistas.
  await as('authenticated', tenant);
  const b = await gen({ tenant_id: tenant, service_id: service });
  for (const bad of [{ lana_tenant_id: randomUUID() }, { tenant_id: other }, { code: 'XYZ123' }, { event_id: 'no' }, { tenant_id: 'x' }, { code: b.code === '000000' ? '000001' : '000000' }])
    assert.deepEqual(await redeem({ tenant_id: tenant, lana_tenant_id: lana, code: b.code, event_id: ev('d'), ...bad }), { status: 'unknown' }, JSON.stringify(bad));
  assert.equal((await redeem({ tenant_id: tenant, lana_tenant_id: lana, code: b.code, event_id: ev('e') })).status, 'valid', 'los intentos fallidos no gastan el código');

  // Vencido.
  await as('authenticated', tenant);
  const c = await gen({ tenant_id: tenant, service_id: service });
  await db.exec(`reset role; update smyl_aftercare_trials set expires_at=now()-interval '1 second' where code='${c.code}'`);
  assert.deepEqual(await redeem({ tenant_id: tenant, lana_tenant_id: lana, code: c.code, event_id: ev('f') }), { status: 'expired' });

  // Tope de 10 códigos por hora.
  await as('authenticated', tenant);
  for (let i = 0; i < 7; i++) await gen({ tenant_id: tenant, service_id: service });
  await assert.rejects(gen({ tenant_id: tenant, service_id: service }), /muchos códigos/);

  // No toca nada del flujo real de posconsulta.
  await db.exec('reset role');
  assert.equal(Number((await db.query('select count(*) n from smyl_aftercare_jobs')).rows[0].n), 0);
});

test('ensayo posconsulta • sentinel registrado', () => {
  assert.match(SENTINELAS['20270124100000'].sentinel, /smyl:ensayo-posconsulta/);
  assert.match(trial, /smyl:ensayo-posconsulta[\s\S]*smyl:ensayo-posconsulta/);
});

test('ensayo posconsulta • lana-aftercare exige firma y solo devuelve estado y texto del protocolo', async () => {
  const secret = 's'.repeat(40);
  const sign = raw => 'sha256=' + createHmac('sha256', secret).update('smyl-aftercare:v1\n' + raw).digest('hex');
  const now = Date.now();
  const body = { version: 1, action: 'trial', tenant_id: tenant, lana_tenant_id: lana, code: '7988F4', event_id: ev('a'), at: now };
  const raw = JSON.stringify(body);
  const calls = [];
  const redeem = async d => { calls.push(d); return { status: 'valid', service_name: 'Extracción', instructions: ' Indicaciones. ', extra: 'no' }; };
  assert.equal(signedAction(raw), 'trial');
  assert.equal(signedAction('x'), null);
  assert.deepEqual(await acceptTrial(raw, sign(raw), secret, redeem, now),
    { status: 200, body: { ok: true, status: 'valid', service_name: 'Extracción', instructions: 'Indicaciones.' } });
  assert.deepEqual(calls, [{ tenant_id: tenant, lana_tenant_id: lana, code: '7988F4', event_id: ev('a') }]);
  assert.equal((await acceptTrial(raw, sign(raw + ' '), secret, redeem, now)).status, 401);
  assert.equal((await acceptTrial(raw, sign(raw), secret, redeem, now + 61000)).status, 400, 'firma vieja');
  for (const bad of [{ code: '7988f4' }, { code: 'PRUEBA' }, { action: 'reply' }, { tenant_id: 'x' }, { event_id: 'x' }]) {
    const r = JSON.stringify({ ...body, ...bad });
    assert.equal((await acceptTrial(r, sign(r), secret, redeem, now)).status, 400, JSON.stringify(bad));
  }
  for (const status of ['used', 'expired', 'unknown', 'raro']) {
    const r = await acceptTrial(raw, sign(raw), secret, async () => ({ status, instructions: 'no debe salir' }), now);
    assert.deepEqual(r, { status: 200, body: { ok: true, status: status === 'raro' ? 'unknown' : status } });
  }
  // Una firma de ensayo no sirve como respuesta de seguimiento real.
  assert.equal(await acceptReply(raw, sign(raw), secret, async () => ({ status: 'recorded' }), now), 400);
});
