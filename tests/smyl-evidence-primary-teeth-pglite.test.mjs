// Piezas temporales en fotografías, radiografías y marcas (migración 20270101100000, Fase 3c).
// Carga TODAS las migraciones salvo la nueva en PGlite (≈15 s):
//   SMYL_PGLITE_DIR=/ruta/con/node_modules node --test tests/smyl-evidence-primary-teeth-pglite.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url);
const read = (f) => readFileSync(new URL(f, root), 'utf8');
const require = createRequire(import.meta.url);
let pglite;
try { pglite = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [path.resolve(process.env.SMYL_PGLITE_DIR)] : []), path.resolve('.')] }); }
catch (e) { if (e.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw e; }

const VERSION = '20270101100000';
const NEW = `supabase/migrations/${VERSION}_smyl_evidence_primary_teeth.sql`;
const OLD = "'^[1-4][1-8]$'", NEWRE = "'^([1-4][1-8]|[5-8][1-5])$'";
// Función -> migración con su última definición anterior, cómo termina su bloque y cuántos patrones cambian.
const FUNCS = [
  ['smyl_validate_photo_analysis', '20261006000000_smyl_photo_analysis_workflow.sql', 'end;$$;', 1],
  ['smyl_save_photo_review', '20261014181000_smyl_security_lint_cleanup.sql', 'end;$$;', 1],
  ['smyl_validate_radiograph_review', '20261031140000_smyl_radiograph_item_box.sql', 'end;$$;', 2],
  ['smyl_store_clinical_photo_ai_analysis', '20261110120000_smyl_clinical_photo_analysis.sql', '\n$$;', 1],
  ['smyl_save_dental_record', '20261230100000_smyl_dental_primary_teeth.sql', '\n$$;', 1],
];
const block = (sql, name, endMarker) => {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} está definida`);
  const end = sql.indexOf(endMarker, start);
  assert.ok(end > start);
  return sql.slice(start, end + endMarker.length);
};
const migrationFiles = () => readdirSync(new URL('supabase/migrations/', root)).filter((f) => /^\d{14}_/.test(f)).sort();

test('la migración solo cambia el patrón de pieza: mismo cuerpo, firma, permisos y límites', () => {
  const sql = read(NEW);
  const previas = migrationFiles().filter((f) => f.slice(0, 14) < VERSION);
  for (const [name, file, endMarker, cuantos] of FUNCS) {
    // La migración indicada es de verdad la última anterior que define la función (con o sin `public.`).
    const definen = previas.filter((f) => new RegExp(`create (or replace )?function (public\\.)?${name}\\(`).test(read('supabase/migrations/' + f)));
    assert.equal(definen[definen.length - 1], file, `${name}: última definición anterior`);
    const anterior = block(read('supabase/migrations/' + file), name, endMarker);
    const nuevo = block(sql, name, endMarker);
    assert.notEqual(nuevo, anterior);
    const patrones = nuevo.split(NEWRE).length - 1;
    // save_dental_record ya traía el patrón nuevo en notas y hallazgos (Fase 3a): solo cambia el de marcas.
    const yaTenia = anterior.split(NEWRE).length - 1;
    assert.equal(patrones - yaTenia, cuantos, `${name}: patrones nuevos`);
    assert.equal(nuevo.split(NEWRE).join(OLD).split(OLD).length - 1, anterior.split(OLD).length - 1 + yaTenia, `${name}: conteo`);
    const revertido = nuevo.split(`mark->>'tooth' !~ ${NEWRE}`).join(`mark->>'tooth' !~ ${OLD}`);
    if (name === 'smyl_save_dental_record') assert.equal(revertido, anterior, `${name}: al revertir solo el patrón de marcas queda idéntica`);
    else assert.equal(nuevo.split(NEWRE).join(OLD), anterior, `${name}: al revertir el patrón queda idéntica a su última definición`);
    assert.match(nuevo, /security definer set search_path ?= ?('' |pg_catalog, public )as \$\$|returns void language plpgsql set search_path='' as \$\$/);
  }
  assert.match(sql, /\nbegin;[\s\S]*commit;\s*$/);
  assert.match(sql, /revoke all on function public\.smyl_validate_photo_analysis\(jsonb,text\[\],integer\) from public,anon,authenticated;/);
  assert.match(sql, /revoke all on function public\.smyl_validate_radiograph_review\(jsonb,jsonb\) from public,anon,authenticated;/);
  assert.match(sql, /revoke all on function public\.smyl_save_photo_review\(uuid,integer,jsonb\) from public,anon;\ngrant execute on function public\.smyl_save_photo_review\(uuid,integer,jsonb\) to authenticated;/);
  assert.match(sql, /revoke all on function public\.smyl_save_dental_record\(uuid,integer,jsonb\) from public,anon;\ngrant execute on function public\.smyl_save_dental_record\(uuid,integer,jsonb\) to authenticated;/);
  assert.match(sql, /grant execute on function public\.smyl_store_clinical_photo_ai_analysis\(uuid,uuid,text,text,text,jsonb\)\s+to service_role;/);
  assert.deepEqual([...sql.matchAll(/create or replace function public\.(\w+)\(/g)].map((m) => m[1]), FUNCS.map((f) => f[0]));
  const sentinels = read('supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((sentinels.match(new RegExp(`'${VERSION}'`, 'g')) || []).length, 1);
  assert.match(sentinels, new RegExp(`'${VERSION}': \\{ sentinel: .*smyl_save_photo_review.*smyl_validate_radiograph_review.*\\[5-8\\]\\[1-5\\]`));
  // Ninguna migración posterior redefine estas funciones (si no, esta prueba ya no describiría la última definición).
  for (const f of migrationFiles().filter((x) => x.slice(0, 14) > VERSION)) {
    for (const [name] of FUNCS) assert.doesNotMatch(read('supabase/migrations/' + f), new RegExp(`create (or replace )?function (public\\.)?${name}\\(`), `${f} redefine ${name}`);
  }
});

const U = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const uA = U(1), uB = U(2), P1 = '10000000-0000-4000-8000-000000000001';
const CASE = '30000000-0000-4000-8000-000000000001', STUDY = '40000000-0000-4000-8000-000000000001';
const SHA = 'a'.repeat(64), SHA2 = 'b'.repeat(64);
const uuid = (n) => `50000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TEMP_OK = ['51', '55', '61', '65', '71', '75', '81', '85'];
const BAD = ['56', '59', '19', '90', '50', '86', '49', '10', '5', '555', ' 55', '5a'];

test('PostgreSQL: fotos, radiografías y marcas aceptan temporales 51-85; lo demás se rechaza igual', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pglite).href);
  const dir = path.dirname(pglite);
  const { btree_gist } = await import(pathToFileURL(path.join(dir, 'contrib/btree_gist.js')).href);
  const { pgcrypto } = await import(pathToFileURL(path.join(dir, 'contrib/pgcrypto.js')).href);
  const db = new PGlite({ extensions: { pgcrypto, btree_gist } });
  t.after(() => db.close());
  await db.exec(`
create schema if not exists auth; create schema if not exists storage; create schema if not exists extensions; create schema if not exists cron; create schema if not exists net;
create table auth.users(id uuid primary key default gen_random_uuid(), email text, phone text, raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}', is_anonymous boolean not null default false, email_confirmed_at timestamptz, last_sign_in_at timestamptz, created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true),''),'anon') $$;
create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
create table storage.buckets(id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb, created_at timestamptz default now());
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name,'/') $$;
create function storage.filename(name text) returns text language sql immutable as $$ select (string_to_array(name,'/'))[array_length(string_to_array(name,'/'),1)] $$;
create function storage.extension(name text) returns text language sql immutable as $$ select '' $$;
create function cron.schedule(a text,b text,c text) returns bigint language sql as $$ select 1::bigint $$;
create function cron.schedule(a text,b text) returns bigint language sql as $$ select 1::bigint $$;
create function cron.unschedule(a text) returns boolean language sql as $$ select true $$;
create function cron.unschedule(a bigint) returns boolean language sql as $$ select true $$;
create schema if not exists vault; create table vault.decrypted_secrets(name text primary key, decrypted_secret text);
insert into vault.decrypted_secrets values ('smyl_reminders_cron_secret', repeat('x', 40)); -- secreto ficticio: 20270123111000 exige Vault
create function net.http_post(url text, headers jsonb default '{}', body jsonb default '{}', timeout_milliseconds integer default 5000) returns bigint language sql as $$ select 1::bigint $$;
create extension if not exists pgcrypto schema extensions;
create extension if not exists btree_gist schema extensions;
create table public.camila_casos(id uuid primary key default gen_random_uuid(), tenant_id text, user_id uuid, datos jsonb, created_at timestamptz default now());
do $$ begin create role authenticated nologin; create role anon nologin; create role service_role nologin; create role authenticator nologin; create role supabase_auth_admin nologin; end $$;
grant usage on schema public,auth,storage,extensions to authenticated,anon,service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;`);
  const first = ['camila_tenants.sql', 'camila_team.sql', 'camila_limits.sql', 'camila_prospecto.sql', 'camila_chat.sql', 'camila_tenant_provisioning.sql', 'stripe_billing.sql'];
  const previas = migrationFiles().filter((f) => !f.startsWith(VERSION + '_'));
  for (const f of [...first, ...previas]) await db.exec(read('supabase/migrations/' + f));

  // `adm` actúa como el rol de servicio (las pruebas de fixtures); `as` como una persona autenticada o anónima.
  const adm = async (s, a) => { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.role','service_role',false)"); return db.query(s, a); };
  const as = async (u) => { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claim.role',$2,false)", [u || '', u ? 'authenticated' : 'anon']); await db.exec('set role ' + (u ? 'authenticated' : 'anon')); };
  await adm(`insert into auth.users(id,email,raw_user_meta_data) values ('${uA}','a@a.test','{"nombre":"Clinica A"}'),('${uB}','b@b.test','{"nombre":"Clinica B"}')`);
  const b1 = (await adm(`select id from smyl_branches where tenant_id='${uA}' and is_default`)).rows[0].id;
  await adm(`insert into camila_pacientes(id,tenant_id,nombre,apellido,branch_id) values ('${P1}','${uA}','Paciente','Uno','${b1}')`);
  await adm(`insert into smyl_case_activation(tenant_id,enabled) values ('${uA}',true),('${uB}',true)`);
  // Los archivos privados nacen «pendientes de verificación»; la prueba los marca limpios (el escaneo real no es parte de esta migración).
  const clean = (bucket, p) => adm(`insert into smyl_file_security(bucket_id,object_path,tenant_id,status) values ($1,$2,'${uA}','clean') on conflict(bucket_id,object_path) do update set status='clean'`, [bucket, p]);
  const casePath = `${uA}/${CASE}/frontal-original.jpg`;
  await clean('smyl-case-photos', casePath);
  // Caso de fotos (archivo de simulación) con una vista original.
  await adm(`insert into smyl_patient_case_archive(id,tenant_id,patient_id,document,created_by) values ('${CASE}','${uA}','${P1}',$1::jsonb,'${uA}')`,
    [JSON.stringify({ views: [{ view: 'frontal', original: { sha256: SHA, path: casePath } }] })]);
  // Expediente dental con una radiografía (para la revisión de radiografías).
  const study = { id: STUDY, type: 'panoramic', label: 'Panorámica', date: '2026-12-01', asset: { path: `${uA}/${P1}/${STUDY}/${SHA2}.png`, sha256: SHA2, mime: 'image/png', bytes: 1000 }, notes: '', marks: [] };
  await adm(`insert into storage.objects(bucket_id,name,metadata) values ('smyl-radiographs',$1,$2::jsonb)`, [study.asset.path, JSON.stringify({ mimetype: 'image/png', size: 1000 })]);
  await clean('smyl-radiographs', study.asset.path);

  // ── Documentos de prueba ──
  const photoDoc = (tooth, { state = 'pending', analysis = null, sourceId = '' } = {}) => ({ schema: 1, photos: [{ view: 'frontal', sha256: SHA }], analysis, items: [{ id: uuid(1), sourceId, view: 'frontal', tooth, text: 'Nota de prueba', state }] });
  const analysisWith = (tooth) => ({ model: 'claude-sonnet-4-6', at: '2026-12-04T10:00:00Z', requestId: 'msg_prueba1', report: { schema: 1, images: [{ view: 'frontal', quality: 'usable', note: 'Imagen clara' }], findings: [{ id: 'f1', view: 'frontal', tooth, category: 'other', observation: 'Observación de prueba', evidence: 'Evidencia de prueba' }], limitations: [] } });
  const savePhoto = async (u, doc, rev = 0) => { await as(u); return (await db.query('select revision from public.smyl_save_photo_review($1,$2,$3::jsonb)', [CASE, rev, JSON.stringify(doc)])).rows[0].revision; };
  const rxStudy = { id: STUDY, type: 'panoramic', asset: { sha256: SHA2 } };
  const rxDoc = (observationTooth, itemTooth) => ({
    schema: 1, study: { id: STUDY, type: 'panoramic', sha256: SHA2 }, workflow: { state: 'completed', attempt: 1 },
    analysis: { model: 'claude-sonnet-4-6', at: '2026-12-04T10:00:00Z', requestId: 'msg_prueba2', report: { schema: 1, quality: 'usable', qualityNote: 'Calidad adecuada', observations: [{ id: 'r1', category: 'other', tooth: observationTooth, observation: 'Observación de prueba', evidence: 'Evidencia de prueba' }], limitations: [] } },
    items: [{ id: uuid(2), sourceId: 'r1', tooth: itemTooth, text: 'Nota de prueba', x: 0.5, y: 0.5, state: 'confirmed' }]
  });
  const valRx = async (doc) => { await adm('select 1'); return db.query('select public.smyl_validate_radiograph_review($1::jsonb,$2::jsonb)', [JSON.stringify(doc), JSON.stringify(rxStudy)]); };
  const valPhoto = async (analysis) => { await adm('select 1'); return db.query("select public.smyl_validate_photo_analysis($1::jsonb, array['frontal'], 32)", [JSON.stringify(analysis)]); };
  const dentalDoc = (tooth) => ({ schema: 1, teeth: {}, studies: [{ ...study, marks: [{ id: uuid(3), x: 0.4, y: 0.4, tooth, note: 'Marca de prueba' }] }], findings: { schema: 2, events: [] } });
  const saveDental = async (doc, rev) => { await as(uA); return (await db.query('select revision from public.smyl_save_dental_record($1,$2,$3::jsonb)', [P1, rev, JSON.stringify(doc)])).rows[0].revision; };
  // Un estudio fotográfico con su original para el almacén del análisis de IA.
  const FILE = '60000000-0000-4000-8000-000000000001', REQ = 'req-prueba-1';
  await clean('smyl-clinical-files', `${uA}/${P1}/foto-1.jpg`);
  await adm(`insert into smyl_patient_files(id,tenant_id,patient_id,category,display_name,storage_path,mime_type,size_bytes,sha256,created_by) values ('${FILE}','${uA}','${P1}','clinical_photo','Foto','${uA}/${P1}/foto-1.jpg','image/jpeg',1000,'${SHA}','${uA}')`);
  await adm(`insert into smyl_clinical_evidence_studies(id,tenant_id,patient_id,modality,subtype,display_name,status,created_by,updated_by) values ('${U(40)}','${uA}','${P1}','photograph','intraoral_frontal','Foto frontal','ready','${uA}','${uA}')`)
    .catch(async (e) => { throw new Error('fixture estudio: ' + e.message); });
  await adm(`insert into smyl_clinical_evidence_assets(id,tenant_id,patient_id,study_id,asset_role,patient_file_id,created_by) values ('${U(41)}','${uA}','${P1}','${U(40)}','original','${FILE}','${uA}')`);
  const reserve = async (id) => adm(`insert into smyl_clinical_photo_analysis_requests(tenant_id,request_id,patient_id,study_ids,actor_id,model,status,lease_until) values ('${uA}',$1,'${P1}',array['${U(40)}']::uuid[],'${uA}','claude-sonnet-4-6','processing',now()+interval '10 minutes')`, [id]);
  const storeReport = (tooth) => ({ schema: 1, images: [{ studyId: U(40), view: 'intraoral_frontal', quality: 'usable', note: 'Imagen clara' }], findings: [{ id: 'f1', studyId: U(40), view: 'intraoral_frontal', tooth, category: 'other', observation: 'Observación de prueba', evidence: 'Evidencia de prueba', confidence: 0.6 }], limitations: [] });
  const store = async (id, tooth) => { await adm('select 1'); return db.query('select public.smyl_store_clinical_photo_ai_analysis($1,$2,$3,$4,$5,$6::jsonb)', [uA, uA, id, 'anthropic', 'claude-sonnet-4-6', JSON.stringify(storeReport(tooth))]); };

  // ── Antes de la migración: una pieza temporal se rechaza (motivo de esta fase) ──
  await assert.rejects(savePhoto(uA, photoDoc('55')), /Invalid review item/);
  await assert.rejects(valRx(rxDoc(null, '75')), /Invalid reviewed radiograph item/);
  await assert.rejects(valRx(rxDoc('55', '16')), /Invalid radiograph observation/);
  await assert.rejects(valPhoto(analysisWith('55')), /Invalid suggestion/);
  await assert.rejects(saveDental(dentalDoc('55'), 0), /Invalid mark/);
  await reserve('req-a');
  await assert.rejects(store('req-a', '55'), /no corresponde a una fotografía utilizable/);

  await db.exec('reset role');
  await db.exec(read(NEW));
  await db.exec(read(NEW)); // idempotente
  const src = (await adm(`select proname, prosrc from pg_proc where pronamespace='public'::regnamespace and proname = any($1)`, [FUNCS.map((f) => f[0])])).rows;
  assert.equal(src.length, FUNCS.length, 'una sola definición de cada función');
  for (const r of src) assert.match(r.prosrc, /\[5-8\]\[1-5\]/, r.proname);

  // ── Revisión de fotografías (profesional asigna pieza) ──
  let rev = await savePhoto(uA, photoDoc('55'));
  assert.equal(rev, 1);
  // Mismo documento: idempotente. Un hallazgo confirmado en pieza temporal se guarda (exige pieza y texto).
  assert.equal(await savePhoto(uA, photoDoc('55')), 1);
  assert.equal(await savePhoto(uA, photoDoc('85', { state: 'confirmed' }), 1), 2);
  for (const tooth of [...TEMP_OK, '16', '48']) assert.equal(await savePhoto(uA, photoDoc(tooth, { state: 'confirmed' }), (await adm('select revision from smyl_photo_reviews where case_id=$1', [CASE])).rows[0].revision), (await adm('select revision from smyl_photo_reviews where case_id=$1', [CASE])).rows[0].revision, `foto ${tooth}`);
  const cur = async () => (await adm('select revision from smyl_photo_reviews where case_id=$1', [CASE])).rows[0].revision;
  for (const bad of BAD) await assert.rejects(savePhoto(uA, photoDoc(bad), await cur()), /Invalid review item/, `foto ${bad}`);
  await assert.rejects(savePhoto(uA, photoDoc('', { state: 'confirmed' }), await cur()), /Invalid review item/, 'confirmar exige pieza');
  // Análisis con una sugerencia en pieza temporal (si llegara): el validador la acepta.
  const photoCase2 = '30000000-0000-4000-8000-000000000002';
  await adm(`insert into smyl_patient_case_archive(id,tenant_id,patient_id,document,created_by) values ('${photoCase2}','${uA}','${P1}',$1::jsonb,'${uA}')`, [JSON.stringify({ views: [{ view: 'frontal', original: { sha256: SHA, path: casePath } }] })]);
  await as(uA);
  assert.equal((await db.query('select revision from public.smyl_save_photo_review($1,0,$2::jsonb)', [photoCase2, JSON.stringify(photoDoc('55', { analysis: analysisWith('55'), sourceId: 'f1' }))])).rows[0].revision, 1);
  await valPhoto(analysisWith('75'));
  await valPhoto(analysisWith('16'));
  await valPhoto(analysisWith(null));
  for (const bad of BAD) await assert.rejects(valPhoto(analysisWith(bad)), /Invalid suggestion/, `análisis foto ${bad}`);
  // Alcance: otra clínica no guarda sobre el caso ajeno; sin sesión no ejecuta.
  await assert.rejects(savePhoto(uB, photoDoc('55'), 0), /Foreign case/);
  await as(null);
  await assert.rejects(db.query('select * from public.smyl_save_photo_review($1,0,$2::jsonb)', [CASE, JSON.stringify(photoDoc('55'))]), /permission denied/);

  // ── Revisión de radiografías: el validador interno (la Edge/cliente la llaman vía smyl_save_radiograph_review) ──
  for (const tooth of [...TEMP_OK, '16', '48']) await valRx(rxDoc(null, tooth));
  for (const tooth of ['75', '16']) await valRx(rxDoc(tooth, tooth));
  await valRx(rxDoc(null, '')); // sin asignar sigue siendo válido en pendiente
  for (const bad of BAD) {
    await assert.rejects(valRx(rxDoc(null, bad)), /Invalid reviewed radiograph item/, `rx item ${bad}`);
    await assert.rejects(valRx(rxDoc(bad, '16')), /Invalid radiograph observation/, `rx observación ${bad}`);
  }
  // Guardar una revisión vacía (ready) por la función pública sigue exigiendo el expediente propio.
  const readyDoc = { schema: 1, study: { id: STUDY, type: 'panoramic', sha256: SHA2 }, workflow: { state: 'ready', attempt: 0 }, analysis: null, items: [] };
  await adm(`insert into smyl_dental_records(patient_id,tenant_id,revision,document,updated_by,updated_at) values ('${P1}','${uA}',1,$1::jsonb,'${uA}',now())`, [JSON.stringify({ schema: 1, teeth: {}, studies: [study], findings: { schema: 2, events: [] } })]);
  await as(uA);
  assert.equal((await db.query('select revision from public.smyl_save_radiograph_review($1,$2,0,$3::jsonb)', [P1, STUDY, JSON.stringify(readyDoc)])).rows[0].revision, 1);
  await as(uB);
  await assert.rejects(db.query('select * from public.smyl_save_radiograph_review($1,$2,0,$3::jsonb)', [P1, STUDY, JSON.stringify(readyDoc)]), /Foreign dental record/);
  await adm('delete from smyl_dental_records where patient_id=$1', [P1]).catch(() => {});

  // ── Marcas de radiografía en el registro dental ──
  assert.equal(await saveDental(dentalDoc('55'), 0), 1);
  let drev = 1;
  for (const tooth of [...TEMP_OK, '16', '48', '']) assert.equal(await saveDental(dentalDoc(tooth), drev), ++drev, `marca ${tooth || '(sin pieza)'}`);
  for (const bad of BAD) await assert.rejects(saveDental(dentalDoc(bad), drev), /Invalid mark/, `marca ${bad}`);
  await as(null);
  await assert.rejects(db.query('select * from public.smyl_save_dental_record($1,0,$2::jsonb)', [P1, '{}']), /permission denied/);

  // ── Almacén del análisis de fotos con IA (service_role): acepta la pieza temporal en vez de rechazar todo ──
  await reserve('req-b');
  await store('req-b', '75');
  const link = (await adm(`select anatomy from smyl_clinical_evidence_findings where study_id='${U(40)}' order by created_at desc limit 1`)).rows[0];
  assert.deepEqual(link.anatomy, { scope: 'tooth', fdi: '75' });
  for (const bad of BAD.filter((b) => b !== ' 55')) {
    await adm(`update smyl_clinical_evidence_studies set metadata='{}'::jsonb where id='${U(40)}'`); // la prueba anterior ya conservó un análisis
    await reserve('req-bad-' + bad);
    await assert.rejects(store('req-bad-' + bad, bad), /no corresponde a una fotografía utilizable/, `store ${bad}`);
  }
  // ACL intacta.
  await db.exec('reset role');
  const acl = (await db.query(`select
    has_function_privilege('authenticated','public.smyl_save_photo_review(uuid,integer,jsonb)','execute') save_photo,
    has_function_privilege('anon','public.smyl_save_photo_review(uuid,integer,jsonb)','execute') save_photo_anon,
    has_function_privilege('authenticated','public.smyl_validate_radiograph_review(jsonb,jsonb)','execute') rx_val,
    has_function_privilege('authenticated','public.smyl_validate_photo_analysis(jsonb,text[],integer)','execute') ph_val,
    has_function_privilege('authenticated','public.smyl_store_clinical_photo_ai_analysis(uuid,uuid,text,text,text,jsonb)','execute') store_auth,
    has_function_privilege('service_role','public.smyl_store_clinical_photo_ai_analysis(uuid,uuid,text,text,text,jsonb)','execute') store_srv,
    has_function_privilege('authenticated','public.smyl_save_dental_record(uuid,integer,jsonb)','execute') dental,
    has_function_privilege('anon','public.smyl_save_dental_record(uuid,integer,jsonb)','execute') dental_anon`)).rows[0];
  assert.deepEqual(acl, { save_photo: true, save_photo_anon: false, rx_val: false, ph_val: false, store_auth: false, store_srv: true, dental: true, dental_anon: false });
});
