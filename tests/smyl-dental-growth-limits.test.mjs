// Límites de crecimiento del expediente dental (migración 20261210100000): 60 radiografías y 1000 eventos de hallazgos.
// El contrato en PostgreSQL usa PGlite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test <este archivo>.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import M from '../smyl-dental-model.js';

const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const patient = '11111111-1111-4111-8111-111111111111';
const patient2 = '33333333-3333-4333-8333-333333333333';
const read = file => readFile(new URL('../' + file, import.meta.url), 'utf8');
const hex = (n, width) => n.toString(16).padStart(width, '0');
const uuid = (prefix, n) => `${prefix}-0000-4000-8000-${hex(n, 12)}`;
const sha = n => hex(n, 64);
const study = n => ({
  id: uuid('5' + hex(n, 7), n), type: 'periapical', label: `Periapical ${n}`, date: '2026-11-20', notes: '', marks: [],
  asset: { path: `${owner}/${patient}/${uuid('5' + hex(n, 7), n)}/${sha(n)}.png`, sha256: sha(n), mime: 'image/png', bytes: 2048 }
});
const event = (n, supersedes = null, tooth = '16') => ({
  id: uuid('e' + hex(n, 7), n), tooth, surface: 'O', conditionCode: 'caries', condition: 'Caries', state: 'active', capture: 'touch', supersedes, sourceRef: null
});

test('el modelo del cliente usa los mismos límites que el servidor', () => {
  assert.equal(M.limits.studies, 60);
  assert.equal(M.limits.events, 1000);
  const doc = { ...M.empty(), studies: Array.from({ length: 60 }, (_, i) => study(i + 1)) };
  doc.studies.forEach(s => { s.asset.path = `${owner}/${patient}/${s.id}/${s.asset.sha256}.png`; });
  assert.equal(M.validate(doc, owner, patient), true);
  assert.equal(M.validate({ ...doc, studies: [...doc.studies, study(61)] }, owner, patient), false);
});

const require = createRequire(import.meta.url);
let pgliteEntry;
try {
  pgliteEntry = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [resolve(process.env.SMYL_PGLITE_DIR)] : []), resolve('.')] });
} catch (err) {
  if (err.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw err;
}

test('PostgreSQL: 60 radiografías y 1000 hallazgos; las demás reglas no cambian', {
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
  const migration = await read('supabase/migrations/20261210100000_smyl_dental_growth_limits.sql');
  await db.exec(migration); await db.exec(migration);
  for (let n = 1; n <= 61; n++) {
    const s = study(n);
    await db.query(`insert into storage.objects values ('smyl-radiographs', $1, $2::jsonb)`, [s.asset.path, JSON.stringify({ mimetype: 'image/png', size: 2048 })]);
  }
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [owner]);
  await db.exec('set role authenticated');
  const save = async (doc, rev) => (await db.query('select revision from public.smyl_save_dental_record($1,$2,$3::jsonb)', [patient, rev, JSON.stringify(doc)])).rows[0].revision;

  // Radiografías: la 21.ª ya no bloquea; la 61.ª sí, con un mensaje claro.
  const doc = { schema: 1, teeth: {}, studies: Array.from({ length: 21 }, (_, i) => study(i + 1)), findings: { schema: 2, events: [] } };
  assert.equal(await save(doc, 0), 1);
  doc.studies = Array.from({ length: 60 }, (_, i) => study(i + 1));
  assert.equal(await save(doc, 1), 2);
  await assert.rejects(save({ ...doc, studies: [...doc.studies, study(61)] }, 2), /máximo de 60 radiografías/);
  // Las originales siguen siendo inmutables.
  await assert.rejects(save({ ...doc, studies: doc.studies.slice(1) }, 2), /Original radiographs are immutable/);

  // Hallazgos: 1000 eventos con reemplazos encadenados se validan rápido; el 1001 se rechaza.
  const events = [event(1)];
  for (let n = 2; n <= 1000; n++) events.push(event(n, events[n - 2].id));
  const started = Date.now();
  assert.equal(await save({ ...doc, findings: { schema: 2, events } }, 2), 3);
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 15000, `la validación de 1000 eventos tardó ${elapsed} ms`);
  await assert.rejects(save({ ...doc, findings: { schema: 2, events: [...events, event(1001)] } }, 3), /máximo de 1000 registros/);

  // Reglas de reemplazo intactas (otro paciente, pocos eventos): id repetido, doble reemplazo, otra pieza y sólo de alta.
  await db.exec('reset role');
  await db.exec(`insert into public.camila_pacientes(id, tenant_id) values('${patient2}', '${owner}')`);
  await db.exec('set role authenticated');
  const save2 = async (events, rev) => (await db.query('select revision from public.smyl_save_dental_record($1,$2,$3::jsonb)', [patient2, rev, JSON.stringify({ schema: 1, teeth: {}, studies: [], findings: { schema: 2, events } })])).rows[0].revision;
  const e1 = event(2001);
  assert.equal(await save2([e1], 0), 1);
  await assert.rejects(save2([e1, e1], 1), /Invalid dental finding/);
  await assert.rejects(save2([e1, event(2002, e1.id), event(2003, e1.id)], 1), /Invalid superseded finding/);
  await assert.rejects(save2([e1, event(2004, e1.id, '17')], 1), /Invalid superseded finding target/);
  await assert.rejects(save2([e1, event(2005, uuid('e' + hex(9999, 7), 9999))], 1), /Invalid superseded finding/);
  await assert.rejects(save2([], 1), /append only/);
  assert.equal(await save2([e1, event(2006, e1.id)], 1), 2);
});
