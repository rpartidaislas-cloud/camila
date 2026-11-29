// Revisión profesional fase 2 — evidencia ligada a la Atención (migración 20261206110000) en PostgreSQL en memoria (PGlite).
// Requiere @electric-sql/pglite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test <este archivo>   (se omite si no está; falla con SMYL_REQUIRE_PGLITE=1)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const read = file => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
async function loadPglite() {
  try { return await import('@electric-sql/pglite'); } catch (e) {}
  const dir = process.env.SMYL_PGLITE_DIR;
  if (!dir) return null;
  try { return await import(pathToFileURL(createRequire(path.join(dir, 'noop.js')).resolve('@electric-sql/pglite')).href); } catch (e) { return null; }
}
const pglite = await loadPglite();
if (!pglite && process.env.SMYL_REQUIRE_PGLITE === '1') throw new Error('SMYL_REQUIRE_PGLITE=1 pero @electric-sql/pglite no está disponible.');
const skip = pglite ? false : 'Instala @electric-sql/pglite o define SMYL_PGLITE_DIR para correr esta suite.';
const T = '11111111-1111-1111-1111-111111111111', P = 'c0000000-0000-0000-0000-000000000001', P2 = 'c0000000-0000-0000-0000-000000000002';
const U = 'a0000000-0000-0000-0000-000000000001', B = 'b0000000-0000-0000-0000-000000000001';
const E = 'e0000000-0000-0000-0000-000000000001', EC = 'e0000000-0000-0000-0000-000000000002';
const F1 = 'f0000000-0000-0000-0000-000000000001', F2 = 'f0000000-0000-0000-0000-000000000002', S1 = 'd0000000-0000-0000-0000-000000000001';
let db;
if (!skip) {
  db = new pglite.PGlite();
  await db.exec(`create role anon; create role authenticated;
create schema auth; create table auth.users(id uuid primary key); insert into auth.users values ('${U}');
create function auth.uid() returns uuid language sql as $$ select '${U}'::uuid $$;
create table perms(k text); insert into perms values ('clinical.read'),('clinical.write');
create function smyl_current_tenant() returns uuid language sql as $$ select '${T}'::uuid $$;
create function smyl_has_permission(t uuid,k text) returns boolean language sql as $$ select exists(select 1 from perms where perms.k=$2) $$;
create function smyl_can_access_patient(t uuid,p uuid,d text) returns boolean language sql as $$ select true $$;
create function smyl_can_access_schedule_row(t uuid,b uuid,pr uuid,p uuid) returns boolean language sql as $$ select true $$;
create table audit(x jsonb);
create function smyl_audit_row() returns trigger language plpgsql as $$ begin insert into audit values (to_jsonb(new)); return new; end $$;
create table camila_tenants(id uuid primary key);
create table camila_pacientes(id uuid, tenant_id uuid, primary key(tenant_id,id));
create table smyl_encounters(id uuid, tenant_id uuid, patient_id uuid, branch_id uuid, lead_professional_id uuid, status text, unique(tenant_id,id));
create table smyl_patient_files(id uuid, tenant_id uuid, patient_id uuid);
create table smyl_clinical_evidence_studies(id uuid, tenant_id uuid, patient_id uuid);
create table smyl_dental_records(patient_id uuid, tenant_id uuid, document jsonb);
insert into camila_tenants values ('${T}'); insert into camila_pacientes values ('${P}','${T}'),('${P2}','${T}');
insert into smyl_encounters values ('${E}','${T}','${P}','${B}',null,'open'),('${EC}','${T}','${P}','${B}',null,'closed');
insert into smyl_patient_files values ('f0000000-0000-0000-0000-000000000001','${T}','${P}'),('f0000000-0000-0000-0000-000000000002','${T}','${P2}');
insert into smyl_clinical_evidence_studies values ('d0000000-0000-0000-0000-000000000001','${T}','${P}');
insert into smyl_dental_records values ('${P}','${T}','{"studies":[{"id":"rx-1"}]}');`);
  const sql = read('supabase/migrations/20261206110000_smyl_encounter_evidence.sql');
  await db.exec(sql); await db.exec(sql);
}
const set = (enc, type, id, active = true) => db.query(`select smyl_set_encounter_evidence('${enc}','${type}','${id}',${active}) r`).then(r => r.rows[0].r);
const active = async () => (await db.query(`select count(*)::int n from smyl_encounter_evidence_links where revoked_at is null`)).rows[0].n;

test('liga las tres fuentes, es idempotente y no copia nada', { skip }, async () => {
  await set(E, 'patient_file', F1);
  await set(E, 'patient_file', F1);
  await set(E, 'clinical_photo_study', S1);
  await set(E, 'dental_record', 'rx-1');
  assert.equal(await active(), 3);
});

test('rechaza evidencia ajena, inexistente o de tipo inválido', { skip }, async () => {
  await assert.rejects(set(E, 'patient_file', F2), /no pertenece a este paciente/);
  await assert.rejects(set(E, 'dental_record', 'rx-9'), /no pertenece a este paciente/);
  await assert.rejects(set(E, 'otra', 'x'), /no es válida/);
});

test('una atención cerrada no cambia', { skip }, async () => {
  await assert.rejects(set(EC, 'dental_record', 'rx-1'), /está cerrada/);
});

test('quitar revoca (sin borrar) y queda auditado', { skip }, async () => {
  await set(E, 'dental_record', 'rx-1', false);
  assert.equal(await active(), 2);
  await set(E, 'dental_record', 'rx-1');
  assert.equal(await active(), 3);
  assert.equal((await db.query('select count(*)::int n from smyl_encounter_evidence_links')).rows[0].n, 4);
  await assert.rejects(db.exec('delete from smyl_encounter_evidence_links'), /no se borran/);
  await assert.rejects(db.exec(`update smyl_encounter_evidence_links set source_id='zz'`), /sólo puede quitarse una vez/);
  assert.ok((await db.query('select count(*)::int n from audit')).rows[0].n > 0);
});

test('sin clinical.write no se liga ni se quita', { skip }, async () => {
  await db.exec(`delete from perms where k='clinical.write'`);
  await assert.rejects(set(E, 'dental_record', 'rx-1', false), /No tienes permiso/);
});
