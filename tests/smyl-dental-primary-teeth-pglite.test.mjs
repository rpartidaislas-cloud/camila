// Dentición temporal en el odontograma (migración 20261230100000, Fase 3a).
// PGlite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test tests/smyl-dental-primary-teeth-pglite.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const patient = '11111111-1111-4111-8111-111111111111';
const read = file => readFile(new URL('../' + file, import.meta.url), 'utf8');
const OLD = 'supabase/migrations/20261210100000_smyl_dental_growth_limits.sql';
const NEW = 'supabase/migrations/20261230100000_smyl_dental_primary_teeth.sql';
const ev = (n, tooth, surface = 'O') => ({
  id: `e${n.toString(16).padStart(7, '0')}-0000-4000-8000-${n.toString(16).padStart(12, '0')}`,
  tooth, surface, conditionCode: 'caries', condition: 'Caries', state: 'active', capture: 'touch', supersedes: null, sourceRef: null
});
const docWith = (extra = {}, events = [], teeth = {}) => ({ schema: 1, teeth, studies: [], findings: { schema: 2, events }, ...extra });

test('la migración solo cambia lo previsto: mismo cuerpo, firma, permisos y límites', async () => {
  const body = s => s.slice(s.indexOf('create or replace function'));
  const old = body(await read(OLD));
  const nuevo = body(await read(NEW));
  const revertido = nuevo
    .replace("'periodontogram','dentition']<>'{}'::jsonb\n or (p_document ? 'dentition' and (jsonb_typeof(p_document->'dentition') is distinct from 'string'\n   or p_document->>'dentition' not in ('permanent','mixed','primary')))", "'periodontogram']<>'{}'::jsonb")
    .replace("if k !~ '^([1-4][1-8]|[5-8][1-5])$'", () => "if k !~ '^[1-4][1-8]$'")
    .replace("coalesce(finding_event->>'tooth','') !~ '^([1-4][1-8]|[5-8][1-5])$'", () => "coalesce(finding_event->>'tooth','') !~ '^[1-4][1-8]$'");
  assert.equal(revertido, old, 'al revertir los tres cambios previstos queda idéntica a 20261210100000');
  const sql = await read(NEW);
  assert.match(sql, /\nbegin;[\s\S]*commit;\s*$/);
  assert.match(sql, /revoke all on function public\.smyl_save_dental_record\(uuid,integer,jsonb\) from public,anon;/);
  assert.match(sql, /grant execute on function public\.smyl_save_dental_record\(uuid,integer,jsonb\) to authenticated;/);
  assert.match(sql, /security definer set search_path = pg_catalog, public/);
  assert.doesNotMatch(sql, /smyl_validate_periodontal_exam\(\s*\)\s*returns|create or replace function public\.smyl_validate_periodontal_exam/);
  assert.match(sql, /length\(finding_event->>'condition'\)>180|>1000|jsonb_array_length\(p_document->'findings'->'events'\)>1000/);
  const sentinels = await read('supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((sentinels.match(/'20261230100000'/g) || []).length, 1);
  assert.match(sentinels, /'20261230100000': \{ sentinel: `select exists\(.*smyl_save_dental_record.*\[5-8\]\[1-5\].*dentition/);
});

const require = createRequire(import.meta.url);
let pgliteEntry;
try {
  pgliteEntry = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [resolve(process.env.SMYL_PGLITE_DIR)] : []), resolve('.')] });
} catch (err) {
  if (err.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw err;
}

test('PostgreSQL: temporales y dentition se guardan; lo inválido y el periodontograma siguen igual', {
  skip: pgliteEntry ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato en PostgreSQL.'
}, async t => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(await read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await db.exec(`
    drop table public.smyl_dental_versions;
    create table public.smyl_dental_versions (like public.smyl_dental_records, primary key(patient_id, revision));
    create schema storage;
    create table storage.objects(bucket_id text, name text, metadata jsonb);
    create table public.smyl_clinical_evidence_findings(id uuid, tenant_id uuid, patient_id uuid);
    insert into auth.users(id) values('${owner}');
    insert into public.camila_tenants(id) values('${owner}');
    insert into public.camila_usuarios(id, tenant_id, rol, nombre) values('${owner}', '${owner}', 'dueño', 'owner@example.invalid');
    insert into public.camila_pacientes(id, tenant_id) values('${patient}', '${owner}');
  `);
  await db.exec(await read('supabase/migrations/20261122140000_smyl_periodontal_exams.sql'));
  await db.exec(await read(OLD));
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [owner]);
  await db.exec('set role authenticated');
  const save = async (doc, rev) => (await db.query('select revision from public.smyl_save_dental_record($1,$2,$3::jsonb)', [patient, rev, JSON.stringify(doc)])).rows[0].revision;

  // Antes de la migración: una pieza temporal se rechaza (es el motivo de esta fase).
  await assert.rejects(save(docWith({}, [ev(1, '55')]), 0), /Invalid dental finding/);
  // Un documento antiguo sin dentition se guarda.
  assert.equal(await save(docWith({}, [ev(2, '16')]), 0), 1);

  await db.exec('reset role');
  const migration = await read(NEW);
  await db.exec(migration); await db.exec(migration); // idempotente
  const src = (await db.query("select prosrc from pg_proc where proname='smyl_save_dental_record'")).rows;
  assert.equal(src.length, 1, 'una sola función');
  assert.match(src[0].prosrc, /\[5-8\]\[1-5\]/);
  assert.match(src[0].prosrc, /dentition/);
  await db.exec('set role authenticated');

  // Documento antiguo sin dentition sigue guardando (revisión 1 -> 2).
  assert.equal(await save(docWith({}, [ev(2, '16'), ev(3, '26')]), 1), 2);

  // Mixta con hallazgos en 55 y 75 y notas por pieza temporal.
  const mixed = docWith({ dentition: 'mixed' }, [ev(2, '16'), ev(3, '26'), ev(4, '55'), ev(5, '75'), ev(6, '51', 'I'), ev(7, '85', 'M')], { '65': { observation: 'Molar temporal', action: '', status: 'pending' } });
  assert.equal(await save(mixed, 2), 3);
  await db.exec('reset role');
  const row = (await db.query('select document from public.smyl_dental_records where patient_id=$1', [patient])).rows[0].document;
  await db.exec('set role authenticated');
  assert.equal(row.dentition, 'mixed');
  assert.equal(row.findings.events.length, 6);
  // Idempotente: mismo documento y revisión esperada anterior devuelve el mismo registro.
  assert.equal(await save(mixed, 2), 3);

  // Piezas fuera de rango.
  for (const tooth of ['56', '19', '59', '90', '50', '86', '10', '5', '155']) {
    await assert.rejects(save(docWith({ dentition: 'mixed' }, [...mixed.findings.events, ev(20, tooth)], mixed.teeth), 3), /Invalid dental finding/, `hallazgo ${tooth}`);
    await assert.rejects(save(docWith({ dentition: 'mixed' }, mixed.findings.events, { ...mixed.teeth, [tooth]: { observation: '', action: '', status: 'pending' } }), 3), /Invalid tooth note/, `nota ${tooth}`);
  }
  // Superficies: en temporales 1-3 son incisales, 4-5 oclusales.
  await assert.rejects(save(docWith({ dentition: 'mixed' }, [...mixed.findings.events, ev(21, '52', 'O')], mixed.teeth), 3), /Invalid occlusal surface/);
  await assert.rejects(save(docWith({ dentition: 'mixed' }, [...mixed.findings.events, ev(22, '54', 'I')], mixed.teeth), 3), /Invalid incisal surface/);

  // dentition inválido.
  for (const value of ['Mixed', 'adult', '', null, 1, ['mixed'], { a: 1 }, 'primary ']) {
    await assert.rejects(save(docWith({ dentition: value }, mixed.findings.events, mixed.teeth), 3), /Invalid dental record/, JSON.stringify(value));
  }
  // Claves desconocidas siguen rechazadas.
  await assert.rejects(save(docWith({ dentition: 'mixed', extra: 1 }, mixed.findings.events, mixed.teeth), 3), /Invalid dental record/);
  // Temporal pura.
  assert.equal(await save(docWith({ dentition: 'primary' }, mixed.findings.events, mixed.teeth), 3), 4);
  // Los hallazgos siguen siendo de solo alta: no se puede quitar un evento.
  await assert.rejects(save(docWith({ dentition: 'permanent' }, mixed.findings.events.slice(0, 5), mixed.teeth), 4), /append only/);
  // Volver a permanente conserva todos los eventos (no se borra nada).
  assert.equal(await save(docWith({ dentition: 'permanent' }, mixed.findings.events, mixed.teeth), 4), 5);

  // Periodontograma: sigue solo permanentes.
  const perio = teeth => ({ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', date: '2026-12-01', status: 'draft', summary: '', teeth });
  const sites = { MB: { depth: 3, margin: 0, bleeding: false } };
  await assert.rejects(save(docWith({ dentition: 'mixed', periodontogram: perio({ '55': sites }) }, mixed.findings.events, mixed.teeth), 5), /Invalid periodontal/);
  assert.equal(await save(docWith({ dentition: 'mixed', periodontogram: perio({ '16': sites }) }, mixed.findings.events, mixed.teeth), 5), 6);

  // Permisos intactos: sin sesión no ejecuta.
  await db.exec('reset role'); await db.exec('set role anon');
  await assert.rejects(db.query('select * from public.smyl_save_dental_record($1,0,$2::jsonb)', [patient, '{}']), /permission denied/);
  await db.exec('reset role');
  const acl = (await db.query("select has_function_privilege('authenticated','public.smyl_save_dental_record(uuid,integer,jsonb)','execute') a, has_function_privilege('anon','public.smyl_save_dental_record(uuid,integer,jsonb)','execute') n")).rows[0];
  assert.deepEqual(acl, { a: true, n: false });
});
