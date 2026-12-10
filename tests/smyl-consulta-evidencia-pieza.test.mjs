// Evidencia confirmada por pieza para la etapa «Antes» de la Consulta (migración 20270202100000) en PostgreSQL en memoria (PGlite).
// Requiere @electric-sql/pglite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test <este archivo>   (se omite si no está; falla con SMYL_REQUIRE_PGLITE=1)
// Las funciones de permisos/alcance son sustitutos controlables; las tablas llevan las columnas reales del centro de evidencia, el expediente dental y las revisiones de radiografía.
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

const FILE = 'supabase/migrations/20270202100000_smyl_consulta_tooth_evidence.sql';
const MIGRATION = read(FILE);
const T = '11111111-1111-1111-1111-111111111111', T2 = '22222222-2222-2222-2222-222222222222';
const U = 'a0000000-0000-0000-0000-000000000001';
const P = 'c0000000-0000-0000-0000-000000000001', PX = 'c0000000-0000-0000-0000-0000000000ff';
const id = (prefix, n) => `${prefix}0000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const PHOTO = id('d', 1), PHOTO_DRAFT = id('d', 2), PHOTO_QUAD = id('d', 3), PHOTO_LINK = id('d', 4), RX_EV = id('d', 5);
const RX5 = id('b', 5), RX1 = id('b', 1), RX2 = id('b', 2), RX3 = id('b', 3), RX4 = id('b', 4);

async function scenario(sql) {
  const db = new pglite.PGlite();
  await db.exec(`create role anon; create role authenticated;
create schema auth; create table auth.users(id uuid primary key); insert into auth.users values ('${U}');
create table ctl(uid uuid, tenant uuid, has_perm boolean, can_access boolean);
insert into ctl values ('${U}', '${T}', true, true);
create function auth.uid() returns uuid language sql as $$ select uid from ctl $$;
create function smyl_current_tenant() returns uuid language sql as $$ select tenant from ctl $$;
create function smyl_has_permission(t uuid, k text) returns boolean language sql as $$ select has_perm and k = 'clinical.read' from ctl $$;
create function smyl_can_access_patient(t uuid, p uuid, d text) returns boolean language sql as $$ select can_access and d = 'clinical' from ctl $$;
create function smyl_evidence_fdi_valid(p_fdi text) returns boolean language sql immutable as $$ select p_fdi ~ '^(1[1-8]|2[1-8]|3[1-8]|4[1-8]|5[1-5]|6[1-5]|7[1-5]|8[1-5])$' $$;
create table smyl_dental_study_archives(id uuid primary key default gen_random_uuid(), tenant_id uuid, patient_id uuid, study_id uuid, status text not null default 'archived', unique(tenant_id, patient_id, study_id));
create table camila_pacientes(id uuid, tenant_id uuid, primary key(tenant_id, id));
create table smyl_clinical_evidence_studies(id uuid primary key, tenant_id uuid, patient_id uuid, modality text, subtype text, display_name text, acquired_at timestamptz,
  region jsonb not null default '{}', status text not null default 'ready', created_at timestamptz not null default now());
create table smyl_clinical_evidence_anatomy_links(id uuid primary key default gen_random_uuid(), tenant_id uuid, patient_id uuid, study_id uuid, scope text, fdi text, revoked_at timestamptz);
create table smyl_clinical_evidence_findings(id uuid primary key, tenant_id uuid, patient_id uuid, study_id uuid, origin text, label text, anatomy jsonb, initial_state text, created_at timestamptz default now());
create table smyl_clinical_evidence_decisions(id uuid primary key default gen_random_uuid(), tenant_id uuid, patient_id uuid, study_id uuid, finding_id uuid, revision int, state text, correction jsonb not null default '{}');
create table smyl_dental_records(patient_id uuid primary key, tenant_id uuid, document jsonb);
create table smyl_radiograph_reviews(patient_id uuid, study_id text, tenant_id uuid, document jsonb, primary key(patient_id, study_id));
insert into camila_pacientes values ('${P}', '${T}'), ('${PX}', '${T2}');`);
  await db.exec(sql);

  const photo = (n, study, origin, label, anatomy, initial, at) => db.query(
    `insert into smyl_clinical_evidence_findings(id,tenant_id,patient_id,study_id,origin,label,anatomy,initial_state) values ($1,'${T}','${P}',$2,$3,$4,$5::jsonb,$6)`,
    [id('f', n), study, origin, label, JSON.stringify(anatomy), initial]);
  const decide = (n, rev, state, correction = {}) => db.query(
    `insert into smyl_clinical_evidence_decisions(tenant_id,patient_id,study_id,finding_id,revision,state,correction) select '${T}','${P}',study_id,id,$2,$3,$4::jsonb from smyl_clinical_evidence_findings where id=$1`,
    [id('f', n), rev, state, JSON.stringify(correction)]);
  const tooth = (fdi, surface) => (surface ? { scope: 'surface', fdi, surface } : { scope: 'tooth', fdi });
  await db.exec(`insert into smyl_clinical_evidence_studies(id,tenant_id,patient_id,modality,subtype,display_name,acquired_at,region,status) values
    ('${PHOTO}','${T}','${P}','photograph','intraoral_frontal','Foto frontal','2026-12-01T10:00:00Z','{"scope":"tooth","fdi":"36"}','ready'),
    ('${PHOTO_DRAFT}','${T}','${P}','photograph','intraoral_frontal','Foto en borrador','2026-12-05T10:00:00Z','{"scope":"tooth","fdi":"36"}','draft'),
    ('${PHOTO_QUAD}','${T}','${P}','photograph','intraoral_frontal','Foto de cuadrante','2026-12-02T10:00:00Z','{"scope":"quadrant","regionCode":"3"}','ready'),
    ('${PHOTO_LINK}','${T}','${P}','photograph','intraoral_frontal','Foto con vínculo','2026-11-20T10:00:00Z','{}','ready'),
    ('${RX_EV}','${T}','${P}','scan_model','x','Modelo','2026-12-03T10:00:00Z','{"scope":"tooth","fdi":"36"}','ready');
    insert into smyl_clinical_evidence_anatomy_links(tenant_id,patient_id,study_id,scope,fdi) values ('${T}','${P}','${PHOTO_LINK}','tooth','46');
    insert into smyl_clinical_evidence_anatomy_links(tenant_id,patient_id,study_id,scope,fdi,revoked_at) values ('${T}','${P}','${PHOTO_LINK}','tooth','47',now());`);
  await photo(1, PHOTO, 'ai', 'IA pendiente en 36', tooth('36'), 'pending');
  await photo(2, PHOTO, 'ai', 'IA confirmada en 36', tooth('36', 'O'), 'pending'); await decide(2, 1, 'confirmed');
  await photo(3, PHOTO, 'ai', 'IA rechazada en 36', tooth('36'), 'pending'); await decide(3, 1, 'rejected');
  await photo(4, PHOTO, 'ai', 'IA corregida original', tooth('16'), 'pending'); await decide(4, 1, 'corrected', { anatomy: tooth('36', 'M'), label: 'Texto corregido por el profesional' });
  await photo(5, PHOTO, 'professional', 'Profesional en 36', tooth('36'), 'confirmed');
  await photo(6, PHOTO, 'professional', 'Profesional rechazado después', tooth('36'), 'confirmed'); await decide(6, 1, 'rejected');
  await photo(7, PHOTO, 'ai', 'IA confirmada y luego rechazada', tooth('36'), 'pending'); await decide(7, 1, 'confirmed'); await decide(7, 2, 'rejected');
  await photo(8, PHOTO, 'ai', 'IA confirmada en 47', tooth('47'), 'pending'); await decide(8, 1, 'confirmed');
  await photo(9, PHOTO, 'imported', 'Importado sin confirmar en 36', tooth('36'), 'pending');
  await photo(10, PHOTO_DRAFT, 'professional', 'Hallazgo de estudio en borrador', tooth('36'), 'confirmed');
  await photo(12, PHOTO, 'ai', 'IA en 16 corregida sin pieza', tooth('16'), 'pending'); await decide(12, 1, 'corrected', { anatomy: { scope: 'tooth' } });
  await photo(11, PHOTO, 'ai', 'IA con pieza corregida a 16', tooth('36'), 'pending'); await decide(11, 1, 'corrected', { anatomy: tooth('16') });
  await db.exec(`insert into smyl_dental_records values ('${P}', '${T}', $j$${JSON.stringify({
    schema: 1, teeth: {},
    studies: [
      { id: RX1, type: 'panoramic', label: 'Panorámica', date: '2026-12-04', marks: [] },
      { id: RX2, type: 'periapical', label: 'Periapical 36', date: '2026-10-01', marks: [{ id: 'm1', x: 0.1, y: 0.2, tooth: '36', note: '' }] },
      { id: RX3, type: 'bitewing', label: 'Aleta sin relación', date: '2026-09-01', marks: [{ id: 'm2', x: 0.1, y: 0.2, tooth: '11', note: '' }] },
      { id: RX4, type: 'periapical', label: 'Periapical archivada', date: '2026-08-01', marks: [{ id: 'm3', x: 0.1, y: 0.2, tooth: '36', note: '' }] },
      { id: RX5, type: 'periapical', label: 'Periapical restaurada', date: '2026-07-01', marks: [{ id: 'm4', x: 0.1, y: 0.2, tooth: '36', note: '' }] }],
    findings: { schema: 2, events: [
      { id: 'e1', tooth: '36', surface: 'O', conditionCode: 'caries', condition: 'Caries oclusal', state: 'active', capture: 'touch', supersedes: null },
      { id: 'e2', tooth: '26', surface: 'M', conditionCode: 'caries', condition: 'Caries en 26', state: 'active', capture: 'touch', supersedes: null },
      { id: 'e3', tooth: '36', surface: 'D', conditionCode: 'caries', condition: 'Caries distal resuelta', state: 'resolved', capture: 'touch', supersedes: null },
      { id: 'e4', tooth: '36', surface: 'V', conditionCode: 'fractura', condition: 'Fractura vieja', state: 'active', capture: 'touch', supersedes: null },
      { id: 'e5', tooth: '36', surface: 'V', conditionCode: 'fractura', condition: 'Fractura corregida', state: 'following', capture: 'touch', supersedes: 'e4' }] } })}$j$::jsonb)`);
  const review = (study, items) => db.query(`insert into smyl_radiograph_reviews values ('${P}', $1, '${T}', $2::jsonb)`, [study, JSON.stringify({ items })]);
  await review(RX1, [
    { id: 'i1', sourceId: 's1', tooth: '36', text: 'Radiolucidez confirmada en 36', x: 0.5, y: 0.5, state: 'confirmed' },
    { id: 'i2', sourceId: 's2', tooth: '36', text: 'Sugerencia pendiente en 36', x: 0.5, y: 0.5, state: 'pending' },
    { id: 'i3', sourceId: 's3', tooth: '36', text: 'Sugerencia rechazada en 36', x: 0.5, y: 0.5, state: 'rejected' },
    { id: 'i4', sourceId: 's4', tooth: '21', text: 'Confirmada en 21', x: 0.5, y: 0.5, state: 'confirmed' }]);
  await review(RX3, [{ id: 'i5', sourceId: 's5', tooth: '36', text: 'Solo pendiente en otro estudio', x: 0.5, y: 0.5, state: 'pending' }]);

  await review(RX4, [{ id: 'i6', sourceId: 's6', tooth: '36', text: 'Nota de radiografía archivada', x: 0.5, y: 0.5, state: 'confirmed' }]);
  await db.exec(`insert into smyl_dental_study_archives(tenant_id,patient_id,study_id,status) values ('${T}','${P}','${RX4}','archived'),('${T}','${P}','${RX5}','active')`);

  const call = async (patient, teeth) => (await db.query('select smyl_consulta_tooth_evidence($1, $2) r', [patient, teeth])).rows[0].r;
  const withCtl = async (set, fn) => { await db.exec(`update ctl set ${set}`); try { return await fn(); } finally { await db.exec(`update ctl set uid='${U}', tenant='${T}', has_perm=true, can_access=true`); } };
  const texts = (r) => r.findings.map((f) => f.text).sort();

  // (a) fotos: pendiente, rechazada, rechazada tras confirmar, importada sin confirmar y borrador NO salen; el resto sí.
  const r36 = await call(P, ['36']);
  assert.deepEqual(r36.teeth, ['36']);
  const photoTexts = r36.findings.filter((f) => f.source === 'photo').map((f) => f.text).sort();
  assert.deepEqual(photoTexts, ['IA confirmada en 36', 'Profesional en 36', 'Texto corregido por el profesional'].sort());
  const corrected = r36.findings.find((f) => f.text === 'Texto corregido por el profesional');
  assert.deepEqual([corrected.tooth, corrected.surface, corrected.study_id, corrected.date], ['36', 'M', PHOTO, '2026-12-01']);
  assert.equal(r36.findings.find((f) => f.text === 'IA confirmada en 36').surface, 'O');
  for (const bad of ['IA pendiente en 36', 'IA rechazada en 36', 'IA corregida original', 'Profesional rechazado después', 'IA confirmada y luego rechazada', 'IA confirmada en 47', 'Importado sin confirmar en 36', 'Hallazgo de estudio en borrador', 'IA con pieza corregida a 16', 'IA en 16 corregida sin pieza']) assert.ok(!texts(r36).includes(bad), bad);
  // Estudios: la foto de la pieza sí; la de cuadrante, el borrador y el modelo 3D no.
  const photoStudies = r36.studies.filter((s) => s.source === 'photo');
  assert.deepEqual(photoStudies.map((s) => s.id), [PHOTO]);
  assert.deepEqual(photoStudies[0], { source: 'photo', id: PHOTO, type: 'intraoral_frontal', date: '2026-12-01', teeth: ['36'], label: 'Foto frontal' });
  // Vínculo anatómico vigente liga la foto; el revocado no.
  assert.deepEqual((await call(P, ['46'])).studies.map((s) => s.id), [PHOTO_LINK]);
  assert.deepEqual((await call(P, ['47'])).studies.map((s) => s.id), [PHOTO], 'el 47 solo aparece por su hallazgo confirmado, no por el vínculo revocado');

  // (b) radiografías: nota confirmada sí; pendiente y rechazada no; marcas ligan el estudio sin crear hallazgo.
  const rx = r36.findings.filter((f) => f.source === 'radiograph');
  assert.deepEqual(rx.map((f) => [f.text, f.tooth, f.date, f.study_id]), [['Radiolucidez confirmada en 36', '36', '2026-12-04', RX1]]);
  assert.deepEqual(r36.studies.filter((s) => s.source === 'radiograph').map((s) => s.id), [RX1, RX2, RX5]);
  assert.ok(!r36.studies.some((s) => s.id === RX4) && !texts(r36).includes('Nota de radiografía archivada'), 'archivada no sale ni sus notas; la restaurada sí');
  assert.ok(!r36.studies.some((s) => s.id === RX3));
  assert.deepEqual(r36.studies.find((s) => s.id === RX2), { source: 'radiograph', id: RX2, type: 'periapical', date: '2026-10-01', teeth: ['36'], label: 'Periapical 36' });

  // (c) odontograma: pieza pedida sí, otras no; resueltos y reemplazados no.
  const odo = r36.findings.filter((f) => f.source === 'odontogram');
  assert.deepEqual(odo.map((f) => [f.tooth, f.surface, f.text, f.date, f.study_id]).sort(), [['36', 'O', 'Caries oclusal', null, null], ['36', 'V', 'Fractura corregida', null, null]].sort());
  assert.ok(!texts(await call(P, ['16'])).includes('IA en 16 corregida sin pieza') && !texts(await call(P, ['16'])).includes('IA corregida original'), 'corregida sin pieza no sale en la original');
  assert.ok(!texts(await call(P, null)).includes('IA en 16 corregida sin pieza'));
  assert.ok(!texts(await call(P, ['36'])).includes('Caries en 26'));
  assert.deepEqual((await call(P, ['26'])).findings.map((f) => f.text), ['Caries en 26']);
  // Orden: lo más reciente primero (fecha nula al final) y dos piezas a la vez.
  const two = await call(P, [' 26 ', '36', '36', '']);
  assert.deepEqual(two.teeth, ['26', '36']);
  assert.ok(texts(two).includes('Caries en 26') && texts(two).includes('Caries oclusal'));
  assert.equal(r36.findings[r36.findings.length - 1].date, null);

  // (e) boca completa.
  for (const arg of [null, [], ['  ']]) {
    const all = await call(P, arg);
    assert.deepEqual(all.teeth, []);
    assert.deepEqual(all.studies.map((s) => s.id), [RX1, PHOTO_QUAD, PHOTO, PHOTO_LINK, RX2, RX3, RX5]);
    assert.ok(texts(all).includes('IA confirmada en 47') && texts(all).includes('Caries en 26') && texts(all).includes('Confirmada en 21'));
    assert.ok(!texts(all).includes('IA pendiente en 36'));
    assert.equal(all.truncated, false);
  }

  // (d) permisos y alcance.
  await withCtl('has_perm=false', () => assert.rejects(call(P, ['36']), (e) => e.code === '42501'));
  await withCtl('can_access=false', () => assert.rejects(call(P, ['36']), (e) => e.code === '42501'));
  await withCtl('uid=null', () => assert.rejects(call(P, ['36']), (e) => e.code === '42501'));
  await withCtl(`tenant='${T2}'`, () => assert.rejects(call(P, ['36']), (e) => e.code === '42501'));
  await assert.rejects(call(PX, ['36']), (e) => e.code === '42501', 'paciente de otra clínica');
  await assert.rejects(call(id('9', 1), ['36']), (e) => e.code === '42501', 'paciente inexistente');
  // Datos de otra clínica con el mismo paciente nunca salen: la sesión de la clínica 2 no ve nada de la clínica 1.
  await db.exec(`insert into camila_pacientes values ('${P}', '${T2}')`);
  await withCtl(`tenant='${T2}'`, async () => { const r = await call(P, null); assert.deepEqual([r.studies, r.findings], [[], []]); });

  // Validación de piezas.
  await assert.rejects(call(P, Array.from({ length: 33 }, (_, i) => String(11 + i))), (e) => e.code === '22023');
  await assert.rejects(call(P, ['123456789']), (e) => e.code === '22023');
  await assert.rejects(call(P, ['36', null]), (e) => e.code === '22023');
  assert.equal((await call(P, Array.from({ length: 32 }, (_, i) => String(11 + i)))).teeth.length, 32);

  // (f) truncado: más de 30 hallazgos y de 12 estudios.
  assert.equal((await call(P, ['36'])).truncated, false);
  for (let n = 100; n < 135; n++) await photo(n, PHOTO, 'professional', `Hallazgo extra ${n}`, tooth('36'), 'confirmed');
  const big = await call(P, ['36']);
  assert.equal(big.findings.length, 30);
  assert.equal(big.truncated, true);
  assert.ok(big.findings.every((f) => f.date === '2026-12-01' || f.source === 'radiograph'), 'los más recientes primero');
  for (let n = 0; n < 13; n++) await db.query(`insert into smyl_clinical_evidence_studies(id,tenant_id,patient_id,modality,subtype,display_name,acquired_at,region) values ($1,'${T}','${P}','photograph','intraoral_frontal','Foto extra',now() - ($2 || ' days')::interval,'{"scope":"tooth","fdi":"21"}')`, [id('e', n + 1), String(n + 1)]);
  const many = await call(P, ['21']);
  assert.equal(many.studies.length, 12);
  assert.equal(many.truncated, true);
  assert.equal((await call(P, null)).studies.length, 12);

  // Solo lectura: nada cambió.
  assert.equal((await db.query('select count(*)::int n from smyl_clinical_evidence_decisions')).rows[0].n, 9);
  // ACL.
  const acl = (await db.query(`select has_function_privilege('anon','smyl_consulta_tooth_evidence(uuid,text[])','execute') anon, has_function_privilege('authenticated','smyl_consulta_tooth_evidence(uuid,text[])','execute') auth`)).rows[0];
  assert.deepEqual(acl, { anon: false, auth: true });
  await db.close();
}

test('la migración es de solo lectura, con permisos y alcance en el servidor', () => {
  assert.match(MIGRATION, /^begin;[\s\S]*commit;\s*$/m);
  assert.match(MIGRATION, /language plpgsql stable security definer set search_path = pg_catalog, public/);
  assert.match(MIGRATION, /smyl_has_permission\(v_tenant, 'clinical\.read'\)/);
  assert.match(MIGRATION, /smyl_can_access_patient\(v_tenant, p_patient_id, 'clinical'\)/);
  assert.match(MIGRATION, /revoke all on function public\.smyl_consulta_tooth_evidence\(uuid, text\[\]\) from public, anon;/);
  assert.doesNotMatch(MIGRATION.replace(/^--.*$/gm, ''), /\b(insert into|update public|delete from|alter table|create table)\b/i);
  const sentinels = read('supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((sentinels.match(/'20270202100000'/g) || []).length, 1);
  assert.match(sentinels, /'20270202100000': \{ sentinel: .*smyl_consulta_tooth_evidence/);
});

test('PostgreSQL: solo evidencia confirmada de las piezas pedidas, con alcance y límites', { skip }, async () => {
  await scenario(MIGRATION);
  await scenario(MIGRATION + '\n' + MIGRATION.replace(/^begin;|commit;\s*$/gm, '')); // idempotente
});

// Mutaciones: si se quita un control, la prueba debe fallar.
const mutate = (from, to) => {
  assert.ok(MIGRATION.includes(from), 'la mutación aplica: ' + from);
  return MIGRATION.replace(from, to);
};
test('mutación: quitar el filtro de estado confirmado deja pasar IA pendiente y la prueba lo detecta', { skip }, async () => {
  await assert.rejects(scenario(mutate("from ev where eff in ('confirmed', 'corrected')", 'from ev where true')), /strictly deep-equal|IA pendiente en 36|IA rechazada/);
});
test('mutación: quitar el chequeo de alcance sobre el paciente se detecta', { skip }, async () => {
  await assert.rejects(scenario(mutate("     or not public.smyl_can_access_patient(v_tenant, p_patient_id, 'clinical')\n", '')), /Missing expected rejection/);
});
test('mutación sin_archivo: no excluir radiografías archivadas se detecta', { skip }, async () => {
  await assert.rejects(scenario(mutate("and a.status = 'archived')", "and a.status = 'nunca')")), /strictly deep-equal|strictly equal|archivada/);
});
test('mutación corregida_vuelve_original: volver a la anatomía original si la corrección no es válida se detecta', { skip }, async () => {
  await assert.rejects(scenario(mutate("jsonb_typeof(corr->'anatomy') = 'object' then", "jsonb_typeof(corr->'anatomy') = 'object' and public.smyl_evidence_fdi_valid(corr->'anatomy'->>'fdi') then")), /strictly deep-equal|strictly equal|corregida sin pieza/);
});
test('mutación: tomar la anatomía original en vez de la corregida se detecta', { skip }, async () => {
  await assert.rejects(scenario(mutate("then corr->'anatomy' else anatomy end as anat", 'then anatomy else anatomy end as anat')), /strictly deep-equal|strictly equal/);
});
test('mutación: no omitir los hallazgos resueltos del odontograma se detecta', { skip }, async () => {
  await assert.rejects(scenario(mutate("where coalesce(e.value->>'state', '') <> 'resolved'", 'where true')), /strictly deep-equal|strictly equal/);
});
