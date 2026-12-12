// Radiografía ligada a piezas al guardarla (migración 20270203100000) en PostgreSQL en memoria (PGlite).
// Requiere @electric-sql/pglite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test <este archivo>   (se omite si no está; falla con SMYL_REQUIRE_PGLITE=1)
// Las funciones de permisos/alcance son sustitutos controlables; smyl_evidence_forbid_change es copia de la real (20261108120000).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
async function loadPglite() {
  try { return await import('@electric-sql/pglite'); } catch (e) {}
  const dir = process.env.SMYL_PGLITE_DIR;
  if (!dir) return null;
  try { return await import(pathToFileURL(createRequire(path.join(dir, 'noop.js')).resolve('@electric-sql/pglite')).href); } catch (e) { return null; }
}
const pglite = await loadPglite();
if (!pglite && process.env.SMYL_REQUIRE_PGLITE === '1') throw new Error('SMYL_REQUIRE_PGLITE=1 pero @electric-sql/pglite no está disponible.');
const skip = pglite ? false : 'Instala @electric-sql/pglite o define SMYL_PGLITE_DIR para correr esta suite.';

const PREV = read('supabase/migrations/20270202100000_smyl_consulta_tooth_evidence.sql');
const MIGRATION = read('supabase/migrations/20270203100000_smyl_dental_study_teeth.sql');
const T = '11111111-1111-1111-1111-111111111111', T2 = '22222222-2222-2222-2222-222222222222';
const U = 'a0000000-0000-0000-0000-000000000001';
const P = 'c0000000-0000-0000-0000-000000000001', PX = 'c0000000-0000-0000-0000-0000000000ff';
const RX1 = 'b0000000-0000-0000-0000-000000000001', RX2 = 'b0000000-0000-0000-0000-000000000002', RXA = 'b0000000-0000-0000-0000-00000000000a', RXNO = 'b0000000-0000-0000-0000-0000000000ee';

async function scenario(sql) {
  const db = new pglite.PGlite();
  await db.exec(`create role anon; create role authenticated;
create schema auth; create table auth.users(id uuid primary key); insert into auth.users values ('${U}');
create table ctl(uid uuid, tenant uuid, can_read boolean, can_write boolean, can_access boolean);
insert into ctl values ('${U}', '${T}', true, true, true);
grant select, update on ctl to authenticated, anon; grant usage on schema auth to authenticated, anon;
create function auth.uid() returns uuid language sql as $$ select uid from ctl $$;
create function smyl_current_tenant() returns uuid language sql as $$ select tenant from ctl $$;
create function smyl_has_permission(t uuid, k text) returns boolean language sql as $$ select case k when 'clinical.read' then can_read when 'clinical.write' then can_write else false end from ctl $$;
create function smyl_can_access_patient(t uuid, p uuid, d text) returns boolean language sql as $$ select can_access and d = 'clinical' from ctl $$;
create function smyl_evidence_fdi_valid(p_fdi text) returns boolean language sql immutable as $$ select p_fdi ~ '^(1[1-8]|2[1-8]|3[1-8]|4[1-8]|5[1-5]|6[1-5]|7[1-5]|8[1-5])$' $$;
create function smyl_evidence_forbid_change() returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then return old; end if;
  raise exception using errcode = '42501', message = format('%s es inmutable.', tg_table_name);
end; $$;
create table smyl_dental_study_archives(id uuid primary key default gen_random_uuid(), tenant_id uuid, patient_id uuid, study_id uuid, status text not null default 'archived', unique(tenant_id, patient_id, study_id));
create table camila_pacientes(id uuid, tenant_id uuid, primary key(tenant_id, id));
create table smyl_clinical_evidence_studies(id uuid primary key, tenant_id uuid, patient_id uuid, modality text, subtype text, display_name text, acquired_at timestamptz,
  region jsonb not null default '{}', status text not null default 'ready', created_at timestamptz not null default now());
create table smyl_clinical_evidence_anatomy_links(id uuid primary key default gen_random_uuid(), tenant_id uuid, patient_id uuid, study_id uuid, scope text, fdi text, revoked_at timestamptz);
create table smyl_clinical_evidence_findings(id uuid primary key, tenant_id uuid, patient_id uuid, study_id uuid, origin text, label text, anatomy jsonb, initial_state text, created_at timestamptz default now());
create table smyl_clinical_evidence_decisions(id uuid primary key default gen_random_uuid(), tenant_id uuid, patient_id uuid, study_id uuid, finding_id uuid, revision int, state text, correction jsonb not null default '{}');
create table smyl_dental_records(patient_id uuid primary key, tenant_id uuid, document jsonb);
create table smyl_radiograph_reviews(patient_id uuid, study_id text, tenant_id uuid, document jsonb, primary key(patient_id, study_id));
insert into camila_pacientes values ('${P}', '${T}'), ('${PX}', '${T2}');
insert into smyl_dental_records values ('${P}', '${T}', $j$${JSON.stringify({ schema: 1, teeth: {}, studies: [
    { id: RX1, type: 'periapical', label: 'Periapical', date: '2026-12-04', marks: [] },
    { id: RX2, type: 'panoramic', label: 'Panorámica', date: '2026-12-03', marks: [] },
    { id: RXA, type: 'periapical', label: 'Archivada', date: '2026-12-02', marks: [] }] })}$j$::jsonb);
insert into smyl_dental_records values ('${PX}', '${T2}', '{"studies":[{"id":"${RXNO}"}]}'::jsonb);`);
  await db.exec(sql);

  const set = async (patient, study, teeth) => (await db.query('select smyl_set_dental_study_teeth($1,$2,$3) r', [patient, study, teeth])).rows[0].r;
  const consulta = async (teeth) => (await db.query('select smyl_consulta_tooth_evidence($1,$2) r', [P, teeth])).rows[0].r;
  const withCtl = async (setSql, fn) => { await db.exec(`update ctl set ${setSql}`); try { return await fn(); } finally { await db.exec(`update ctl set uid='${U}', tenant='${T}', can_read=true, can_write=true, can_access=true`); } };
  const code = (c) => (e) => e.code === c;

  // Sin liga, el estudio no sale para la 36.
  assert.deepEqual((await consulta(['36'])).studies, []);
  // Set ok: piezas recortadas, distintas y ordenadas; aparece en la Consulta.
  assert.deepEqual(await set(P, RX1, [' 37', '36', '36 ']), { study_id: RX1, teeth: ['36', '37'], revision: 1 });
  const r36 = await consulta(['36']);
  assert.deepEqual(r36.studies.map((s) => [s.id, s.source, s.teeth, s.label]), [[RX1, 'radiograph', ['36'], 'Periapical']]);
  assert.deepEqual((await consulta(['37'])).studies.map((s) => s.id), [RX1]);
  assert.deepEqual((await consulta(['11'])).studies, []);
  // Segunda vez: revisión 2 y se reemplazan las piezas.
  assert.deepEqual(await set(P, RX1, ['46']), { study_id: RX1, teeth: ['46'], revision: 2 });
  assert.deepEqual((await consulta(['36'])).studies, []);
  assert.deepEqual((await consulta(['46'])).studies.map((s) => s.id), [RX1]);
  // Otro estudio no se mezcla.
  await set(P, RX2, ['36']);
  assert.deepEqual((await consulta(['36'])).studies.map((s) => s.id), [RX2]);

  // Vaciar quita la liga pero deja la fila y una versión con teeth vacío.
  assert.deepEqual(await set(P, RX1, []), { study_id: RX1, teeth: [], revision: 3 });
  assert.deepEqual((await consulta(['46'])).studies, []);
  assert.deepEqual((await db.query(`select teeth, revision from smyl_dental_study_teeth where study_id='${RX1}'`)).rows, [{ teeth: [], revision: 3 }]);
  assert.deepEqual((await db.query(`select revision, teeth from smyl_dental_study_teeth_versions where study_id='${RX1}' order by revision`)).rows,
    [{ revision: 1, teeth: ['36', '37'] }, { revision: 2, teeth: ['46'] }, { revision: 3, teeth: [] }]);

  // Historia append-only.
  await assert.rejects(db.exec(`update smyl_dental_study_teeth_versions set teeth='{11}'`), code('42501'));
  await assert.rejects(db.exec(`delete from smyl_dental_study_teeth_versions`), code('42501'));
  assert.equal((await db.query('select count(*)::int n from smyl_dental_study_teeth_versions')).rows[0].n, 4);

  // Sin escritura directa para authenticated; la lectura pasa por RLS.
  await db.exec('set role authenticated');
  await assert.rejects(db.exec(`insert into smyl_dental_study_teeth(tenant_id,patient_id,study_id,teeth,revision,updated_by) values ('${T}','${P}','${RX1}','{36}',9,'${U}')`), /permission denied/);
  await assert.rejects(db.exec(`update smyl_dental_study_teeth set teeth='{11}'`), /permission denied/);
  await assert.rejects(db.exec(`delete from smyl_dental_study_teeth`), /permission denied/);
  await assert.rejects(db.exec(`insert into smyl_dental_study_teeth_versions(tenant_id,patient_id,study_id,teeth,revision,updated_by) values ('${T}','${P}','${RX1}','{36}',9,'${U}')`), /permission denied/);
  assert.equal((await db.query('select count(*)::int n from smyl_dental_study_teeth')).rows[0].n, 2);
  await db.exec(`update ctl set can_access=false`);
  assert.equal((await db.query('select count(*)::int n from smyl_dental_study_teeth')).rows[0].n, 0, 'RLS: sin alcance no ve filas');
  await db.exec(`update ctl set can_access=true, can_read=false`);
  assert.equal((await db.query('select count(*)::int n from smyl_dental_study_teeth_versions')).rows[0].n, 0, 'RLS: sin clinical.read no ve historia');
  await db.exec(`update ctl set can_read=true`);
  await db.exec('reset role');
  await db.exec('set role anon');
  await assert.rejects(db.query('select * from smyl_dental_study_teeth'), /permission denied/);
  await db.exec('reset role');

  // Permisos y alcance.
  await withCtl('can_write=false', () => assert.rejects(set(P, RX1, ['36']), code('42501')));
  await withCtl('can_access=false', () => assert.rejects(set(P, RX1, ['36']), code('42501')));
  await withCtl('uid=null', () => assert.rejects(set(P, RX1, ['36']), code('42501')));
  await withCtl(`tenant='${T2}'`, () => assert.rejects(set(P, RX1, ['36']), code('42501')));
  await assert.rejects(set(PX, RXNO, ['36']), code('42501'), 'paciente de otra clínica');
  await assert.rejects(set('c0000000-0000-0000-0000-0000000000aa', RX1, ['36']), code('42501'), 'paciente inexistente');
  assert.equal((await db.query('select count(*)::int n from smyl_dental_study_teeth_versions')).rows[0].n, 4, 'los rechazos no escriben');

  // Estudio inexistente o de otro paciente; piezas inválidas.
  await assert.rejects(set(P, RXNO, ['36']), code('22023'));
  await assert.rejects(set(P, 'b0000000-0000-0000-0000-0000000000dd', ['36']), code('22023'));
  await assert.rejects(set(P, null, ['36']), code('22023'));
  await assert.rejects(set(P, RX1, null), code('22023'));
  await assert.rejects(set(P, RX1, ['99']), code('22023'));
  await assert.rejects(set(P, RX1, ['36', 'abc']), code('22023'));
  await assert.rejects(set(P, RX1, ['36', null]), code('22023'));
  await assert.rejects(set(P, RX1, Array.from({ length: 33 }, (_, i) => String(11 + i))), code('22023'));
  assert.deepEqual((await set(P, RX1, Array.from({ length: 32 }, (_, i) => String(11 + i) ).filter((t) => /^(1[1-8]|2[1-8]|3[1-8]|4[1-8])$/.test(t)))).revision, 4);
  await set(P, RX1, []);

  // Un estudio archivado no se puede ligar (22023); restaurado sí.
  await db.exec(`insert into smyl_dental_study_archives(tenant_id,patient_id,study_id,status) values ('${T}','${P}','${RXA}','archived')`);
  await assert.rejects(set(P, RXA, ['26']), code('22023'));
  assert.equal((await db.query(`select count(*)::int n from smyl_dental_study_teeth where study_id='${RXA}'`)).rows[0].n, 0);
  await db.exec(`update smyl_dental_study_archives set status='active'`);
  // Archivada después de ligada: no sale aunque tenga liga; restaurada vuelve.
  await set(P, RXA, ['26']);
  assert.deepEqual((await consulta(['26'])).studies.map((s) => s.id), [RXA]);
  await db.exec(`update smyl_dental_study_archives set status='archived'`);
  assert.deepEqual((await consulta(['26'])).studies, []);
  await db.exec(`update smyl_dental_study_archives set status='active'`);
  assert.deepEqual((await consulta(['26'])).studies.map((s) => s.id), [RXA]);
  // Un id de estudio que no es uuid en el documento no rompe la consulta.
  await db.exec(`update smyl_dental_records set document = jsonb_set(document,'{studies}', document->'studies' || '[{"id":"no-es-uuid","type":"x"}]'::jsonb) where patient_id='${P}'`);
  assert.ok((await consulta(['26'])).studies.length >= 1);

  // ACL de la función.
  const acl = (await db.query(`select has_function_privilege('anon','smyl_set_dental_study_teeth(uuid,uuid,text[])','execute') anon, has_function_privilege('authenticated','smyl_set_dental_study_teeth(uuid,uuid,text[])','execute') auth`)).rows[0];
  assert.deepEqual(acl, { anon: false, auth: true });
  await db.close();
}
const withPrev = (m) => PREV + '\n' + m;

test('la migración: transacción, security definer, permisos y alcance en el servidor, sin tocar el documento dental', () => {
  assert.match(MIGRATION, /^begin;[\s\S]*commit;\s*$/m);
  assert.match(MIGRATION, /function public\.smyl_set_dental_study_teeth[\s\S]*security definer set search_path = pg_catalog, public/);
  assert.match(MIGRATION, /smyl_has_permission\(v_tenant, 'clinical\.write'\)/);
  assert.match(MIGRATION, /smyl_can_access_patient\(v_tenant, p_patient_id, 'clinical'\)/);
  assert.match(MIGRATION, /revoke all on function public\.smyl_set_dental_study_teeth\(uuid, uuid, text\[\]\) from public, anon;/);
  assert.doesNotMatch(MIGRATION.replace(/^--.*$/gm, ''), /\b(update public\.smyl_dental_records|insert into public\.smyl_dental_records|smyl_save_dental_record|grant (insert|update|delete))/i);
  const sentinels = read('supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((sentinels.match(/'20270203100000'/g) || []).length, 1);
  assert.match(sentinels, /'20270203100000': \{ sentinel: .*smyl_set_dental_study_teeth/);
});

test('PostgreSQL: liga la radiografía a piezas, con alcance, historia inmutable y sin escritura directa', { skip }, async () => {
  await scenario(withPrev(MIGRATION));
});
test('PostgreSQL: la migración es idempotente (dos veces, y tras 20270202100000)', { skip }, async () => {
  await scenario(withPrev(MIGRATION) + '\n' + MIGRATION.replace(/^begin;|commit;\s*$/gm, ''));
});

// Mutaciones: si se quita un control, la prueba debe fallar.
const mutate = (from, to) => {
  assert.ok(MIGRATION.includes(from), 'la mutación aplica: ' + from);
  return withPrev(MIGRATION.replace(from, to));
};
test('mutación: sin chequeo de alcance sobre el paciente se detecta', { skip }, async () => {
  await assert.rejects(scenario(mutate("     or not public.smyl_can_access_patient(v_tenant, p_patient_id, 'clinical')\n", '')), /Missing expected rejection/);
});
test('mutación: sin chequeo de clinical.write se detecta', { skip }, async () => {
  await assert.rejects(scenario(mutate("not public.smyl_has_permission(v_tenant, 'clinical.write')", 'false')), /Missing expected rejection/);
});
test('mutación: sin validar piezas FDI se detecta', { skip }, async () => {
  await assert.rejects(scenario(mutate('where not public.smyl_evidence_fdi_valid(t)) then', 'where false) then')), /Missing expected rejection/);
});
test('mutación: sin comprobar que el estudio exista se detecta', { skip }, async () => {
  await assert.rejects(scenario(mutate("and s.value->>'id' = p_study_id::text", 'and true')), /Missing expected rejection/);
});
test('mutación: la Consulta sin la unión de piezas ligadas se detecta', { skip }, async () => {
  const m = withPrev(MIGRATION.replace(/              -- Piezas ligadas[\s\S]*?fdi_valid\(t\)\) q where t is not null\) as linked/, '              ) q where t is not null) as linked'));
  assert.notEqual(m, withPrev(MIGRATION));
  await assert.rejects(scenario(m), /strictly deep-equal|strictly equal|Expected values/);
});
test('mutación: la Consulta sin filtrar archivadas se detecta', { skip }, async () => {
  await assert.rejects(scenario(mutate("a.study_id::text = s.value->>'id' and a.status = 'archived')", "a.study_id::text = s.value->>'id' and a.status = 'nunca')")), /strictly deep-equal/);
});
test('mutación: ligar un estudio archivado se detecta', { skip }, async () => {
  await assert.rejects(scenario(mutate("and a.study_id = p_study_id and a.status = 'archived')", "and a.study_id = p_study_id and a.status = 'nunca')")), /Missing expected rejection/);
});
test('mutación: sin bloqueo for share del expediente se detecta (fuente)', () => {
  assert.match(MIGRATION, /from public\.smyl_dental_records where tenant_id = v_tenant and patient_id = p_patient_id for share;/);
});
test('mutación: sin bloquear la historia se detecta', { skip }, async () => {
  await assert.rejects(scenario(mutate('create trigger smyl_dental_study_teeth_versions_immutable before update or delete', 'create trigger smyl_dental_study_teeth_versions_immutable before update of tenant_id')), /Missing expected rejection/);
});
test('mutación: con escritura directa para authenticated se detecta', { skip }, async () => {
  await assert.rejects(scenario(mutate('grant select on public.smyl_dental_study_teeth to authenticated;', 'grant select, insert, update, delete on public.smyl_dental_study_teeth to authenticated;\ncreate policy smyl_dental_study_teeth_open on public.smyl_dental_study_teeth for all to authenticated using (true) with check (true);')), /Missing expected rejection|permission denied/);
});
test('mutación: la revisión que no avanza se detecta', { skip }, async () => {
  await assert.rejects(scenario(mutate("revision = public.smyl_dental_study_teeth.revision + 1,", 'revision = 1,')), /strictly deep-equal|Expected values|duplicate key/);
});
