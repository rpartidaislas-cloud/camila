// Vínculo chat ↔ paciente (camila_lana_handoffs y camila_lana_clinical_links): con la migración 20270205100000 la lectura
// exige el alcance sobre el paciente. Antes, la regla amplia `*_read` (solo messages.read, de 20261030110000) se sumaba a la
// regla con alcance y dejaba ver a qué paciente está ligado un chat a quien no tenía a ese paciente en su alcance.
// Postgres real (PGlite) con las reglas tal como están en producción; las funciones de permiso son dobles controlados por tabla.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID as uid } from 'node:crypto';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

// PGlite se busca en el proyecto o en SMYL_PGLITE_DIR (se omite si no está; falla con SMYL_REQUIRE_PGLITE=1).
async function loadPglite() {
  try { return await import('@electric-sql/pglite'); } catch (e) {}
  const dir = process.env.SMYL_PGLITE_DIR;
  if (!dir) return null;
  try { return await import(pathToFileURL(createRequire(path.join(dir, 'noop.js')).resolve('@electric-sql/pglite')).href); } catch (e) { return null; }
}
const pglite = await loadPglite();
if (!pglite && process.env.SMYL_REQUIRE_PGLITE === '1') throw new Error('SMYL_REQUIRE_PGLITE=1 pero @electric-sql/pglite no está disponible.');
const skip = pglite ? false : 'Instala @electric-sql/pglite o define SMYL_PGLITE_DIR para correr esta prueba.';

const MIGRATION = readFileSync(new URL('../supabase/migrations/20270205100000_smyl_lana_links_patient_scope_only.sql', import.meta.url), 'utf8');
const tenant = uid(), staff = uid(), patientA = uid(), patientB = uid(), convA = uid(), convB = uid();

// Esquema mínimo y reglas como en producción (pg_policies, 2026-12-12): amplia + con alcance + guardia restrictiva.
const SETUP = `
create role authenticated nologin;
create table public.grants(user_id uuid, permission text);
create table public.scope(user_id uuid, patient_id uuid);
create table public.visible_chats(user_id uuid, conversation_id uuid);
create function public.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create function public.smyl_has_permission(t uuid, p text) returns boolean language sql stable security definer as
  $$ select exists(select 1 from public.grants g where g.user_id = public.uid() and g.permission = p) $$;
create function public.smyl_can_access_patient(t uuid, p uuid, d text default 'patients') returns boolean language sql stable security definer as
  $$ select p is not null and exists(select 1 from public.scope s where s.user_id = public.uid() and s.patient_id = p) $$;
create function public.smyl_my_chat_visible(t uuid, c uuid) returns boolean language sql stable security definer as
  $$ select exists(select 1 from public.visible_chats v where v.user_id = public.uid() and v.conversation_id = c) $$;
create table public.camila_lana_handoffs(id uuid primary key default gen_random_uuid(), tenant_id uuid, patient_id uuid, lana_conversation_id uuid, lana_channel text);
create table public.camila_lana_clinical_links(id uuid primary key default gen_random_uuid(), tenant_id uuid, patient_id uuid, lana_conversation_id uuid);
grant select on public.camila_lana_handoffs, public.camila_lana_clinical_links to authenticated;
grant usage on schema public to authenticated;
alter table public.camila_lana_handoffs enable row level security;
alter table public.camila_lana_clinical_links enable row level security;
create policy camila_lana_handoffs_read on public.camila_lana_handoffs for select to authenticated using (public.smyl_has_permission(tenant_id, 'messages.read'));
create policy camila_lana_handoffs_scoped_read on public.camila_lana_handoffs for select to authenticated using (public.smyl_has_permission(tenant_id,'messages.read') and public.smyl_can_access_patient(tenant_id,patient_id,'messages'));
create policy smyl_chat_assignment_guard on public.camila_lana_handoffs as restrictive for all to authenticated using (public.smyl_my_chat_visible(tenant_id,lana_conversation_id)) with check (public.smyl_my_chat_visible(tenant_id,lana_conversation_id));
create policy camila_lana_clinical_links_read on public.camila_lana_clinical_links for select to authenticated using (public.smyl_has_permission(tenant_id, 'messages.read'));
create policy camila_lana_clinical_links_scoped_read on public.camila_lana_clinical_links for select to authenticated using (public.smyl_has_permission(tenant_id,'messages.read') and public.smyl_can_access_patient(tenant_id,patient_id,'messages'));
create policy smyl_chat_assignment_guard on public.camila_lana_clinical_links as restrictive for all to authenticated using (public.smyl_my_chat_visible(tenant_id,lana_conversation_id)) with check (public.smyl_my_chat_visible(tenant_id,lana_conversation_id));
insert into public.camila_lana_handoffs(tenant_id, patient_id, lana_conversation_id, lana_channel) values
  ('${tenant}','${patientA}','${convA}','whatsapp'), ('${tenant}','${patientB}','${convB}','whatsapp');
insert into public.camila_lana_clinical_links(tenant_id, patient_id, lana_conversation_id) values
  ('${tenant}','${patientA}','${convA}'), ('${tenant}','${patientB}','${convB}');
-- La persona tiene permiso de mensajes y ve los dos chats, pero su alcance solo incluye al paciente A.
insert into public.grants values ('${staff}','messages.read');
insert into public.scope values ('${staff}','${patientA}');
insert into public.visible_chats values ('${staff}','${convA}'), ('${staff}','${convB}');
`;

async function asStaff(db, sql) {
  await db.exec(`set role authenticated; select set_config('test.uid', '${staff}', false);`);
  try { return (await db.query(sql)).rows; } finally { await db.exec(`reset role; select set_config('test.uid', '', false);`); }
}
const patients = (rows) => rows.map((r) => r.patient_id).sort();

test('la liga chat ↔ paciente solo se lee con alcance sobre el paciente', { skip }, async (t) => {
  const db = new pglite.PGlite(); t.after(() => db.close());
  await db.exec(SETUP);

  // Antes: la regla amplia deja ver la liga del paciente B, fuera del alcance.
  assert.deepEqual(patients(await asStaff(db, 'select patient_id from public.camila_lana_handoffs')), [patientA, patientB].sort());
  assert.deepEqual(patients(await asStaff(db, 'select patient_id from public.camila_lana_clinical_links')), [patientA, patientB].sort());

  await db.exec(MIGRATION);
  await db.exec(MIGRATION); // idempotente

  assert.deepEqual(patients(await asStaff(db, 'select patient_id from public.camila_lana_handoffs')), [patientA], 'solo el paciente de su alcance');
  assert.deepEqual(patients(await asStaff(db, 'select patient_id from public.camila_lana_clinical_links')), [patientA], 'solo el paciente de su alcance');
  // Buscar por el chat del paciente B ya no revela al paciente (así lo hace la lista de espera).
  assert.deepEqual(await asStaff(db, `select patient_id from public.camila_lana_handoffs where lana_conversation_id = '${convB}'`), []);

  // Sin permiso de mensajes no se ve nada; la guardia de chats asignados sigue aplicando.
  await db.exec(`delete from public.grants`);
  assert.deepEqual(await asStaff(db, 'select patient_id from public.camila_lana_handoffs'), []);
  await db.exec(`insert into public.grants values ('${staff}','messages.read'); delete from public.visible_chats where conversation_id = '${convA}'`);
  assert.deepEqual(await asStaff(db, 'select patient_id from public.camila_lana_handoffs'), [], 'chat no asignado: no se ve aunque el paciente esté en su alcance');

  const policies = (await db.query(`select tablename, policyname, permissive from pg_policies where tablename in ('camila_lana_handoffs','camila_lana_clinical_links') order by 1, 2`)).rows;
  assert.deepEqual(policies.map((p) => p.tablename + ':' + p.policyname + ':' + p.permissive), [
    'camila_lana_clinical_links:camila_lana_clinical_links_scoped_read:PERMISSIVE',
    'camila_lana_clinical_links:smyl_chat_assignment_guard:RESTRICTIVE',
    'camila_lana_handoffs:camila_lana_handoffs_scoped_read:PERMISSIVE',
    'camila_lana_handoffs:smyl_chat_assignment_guard:RESTRICTIVE',
  ]);
});

test('la migración es aditiva salvo quitar las dos reglas amplias: begin/commit y nada de datos', () => {
  assert.match(MIGRATION, /^begin;$/m); assert.match(MIGRATION, /^commit;$/m);
  assert.doesNotMatch(MIGRATION, /\b(delete|update|insert|truncate|alter\s+table|drop\s+(table|function|column))\b/i);
  const drops = MIGRATION.match(/drop policy if exists \w+/g).map((d) => d.split(' ').pop()).sort();
  assert.deepEqual(drops, ['camila_lana_clinical_links_read', 'camila_lana_clinical_links_scoped_read', 'camila_lana_handoffs_read', 'camila_lana_handoffs_scoped_read']);
});
