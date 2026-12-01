// Simulador · texto de autorización sim-consent-v2 (OpenAI y Anthropic), en un Postgres real en memoria (PGlite).
// Requiere @electric-sql/pglite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test <este archivo>
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
let pgliteEntry;
try { pgliteEntry = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [resolve(process.env.SMYL_PGLITE_DIR)] : []), resolve('.')] }); }
catch (error) { if (error.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw error; }
const skip = pgliteEntry ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato en PostgreSQL.';

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WRITER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const sha = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
// Los textos exactamente como los define el cliente (UTF-8 de las constantes de smyl-sim-consent.js).
const consent = read('smyl-sim-consent.js');
const HASH_V2 = sha(consent.match(/const TEXT = '([^']*)';/)[1]);
const HASH_V1 = sha(consent.match(/const LEGACY_TEXT = '([^']*)';/)[1]);
const png = () => {
  const bytes = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000001e221bc330000000049454e44ae426082', 'hex'), Buffer.from(''.padEnd(260, 'x'))]);
  return { url: 'data:image/png;base64,' + bytes.toString('base64'), sha: sha(bytes) };
};

async function withDb(fn) {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = new PGlite();
  try {
    await db.exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
    await db.exec(`
      create or replace function public.camila_es_miembro(p_tenant_id uuid) returns boolean language sql security definer stable set search_path = public as $$
        select p_tenant_id = auth.uid() or exists (select 1 from public.camila_usuarios where tenant_id = p_tenant_id and id = auth.uid() and activo) $$;
      insert into auth.users(id) values ('${OWNER}'), ('${WRITER}');
      insert into public.camila_tenants(id, nombre) values ('${OWNER}', 'SMYL A');
      insert into public.camila_usuarios(id, tenant_id, rol, nombre, activo) values ('${WRITER}', '${OWNER}', 'staff', 'Escribe', true);`);
    await db.exec(read('supabase/migrations/20261124120000_smyl_provider_pricing.sql'));
    await db.exec(read('supabase/migrations/20261216100000_smyl_simulation_history.sql'));
    await db.exec(`revoke execute on function public.camila_es_miembro(uuid) from public; grant execute on function public.camila_es_miembro(uuid) to authenticated;`);
    await fn(db);
  } finally { await db.close(); }
}
const as = (db, uid) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
const call = (db, version, doc) => { const s = png(); return db.query(`select public.smyl_record_simulation_consent('Ana Pérez', 'paciente', '${version}', '${doc}', '${s.url}', '${s.sha}') as id`); };

test('antes de la migración v2 solo se acepta v1; con ella se acepta v2 con su huella y v1 sigue valiendo', { skip }, () => withDb(async (db) => {
  await as(db, WRITER);
  await assert.rejects(() => call(db, 'sim-consent-v2', HASH_V2), /no corresponde a una versión válida/);
  assert.ok((await call(db, 'sim-consent-v1', HASH_V1)).rows[0].id);
  await db.exec('reset role');
  const migration = read('supabase/migrations/20261217110000_smyl_simulation_consent_v2.sql');
  await db.exec(migration);
  await db.exec(migration); // idempotente
  await as(db, WRITER);
  assert.ok((await call(db, 'sim-consent-v2', HASH_V2)).rows[0].id);
  assert.ok((await call(db, 'sim-consent-v1', HASH_V1)).rows[0].id);
  // v2 con otra huella (incluida la de v1) se rechaza; v1 con la de v2 también.
  await assert.rejects(() => call(db, 'sim-consent-v2', '0'.repeat(64)), /no corresponde a una versión válida/);
  await assert.rejects(() => call(db, 'sim-consent-v2', HASH_V1), /no corresponde a una versión válida/);
  await assert.rejects(() => call(db, 'sim-consent-v1', HASH_V2), /no corresponde a una versión válida/);
  await assert.rejects(() => call(db, 'sim-consent-v3', HASH_V2), /no corresponde a una versión válida/);
  await db.exec('reset role');
  const versiones = (await db.query(`select text_version, count(*)::int n from public.smyl_simulation_consents group by 1 order by 1`)).rows;
  assert.deepEqual(versiones.map((v) => [v.text_version, v.n]), [['sim-consent-v1', 2], ['sim-consent-v2', 1]]);
}));

test('la función conserva firma, permisos y grants', { skip }, () => withDb(async (db) => {
  await db.exec(read('supabase/migrations/20261217110000_smyl_simulation_consent_v2.sql'));
  const r = (await db.query(`select pg_get_function_identity_arguments(p.oid) as args, p.prosecdef as definer, has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as auth, p.proconfig as cfg
    from pg_proc p where p.proname = 'smyl_record_simulation_consent' and p.pronamespace = 'public'::regnamespace`)).rows;
  assert.equal(r.length, 1);
  assert.equal(r[0].definer, true);
  assert.deepEqual([r[0].anon, r[0].auth], [false, true]);
  assert.match(String(r[0].cfg), /search_path/);
  // El cuerpo de la migración nueva es el de la vigente salvo la fila nueva de huellas.
  const viejo = read('supabase/migrations/20261216100000_smyl_simulation_history.sql');
  const nuevo = read('supabase/migrations/20261217110000_smyl_simulation_consent_v2.sql');
  const cuerpo = (t) => t.slice(t.indexOf('create or replace function public.smyl_record_simulation_consent('), t.indexOf('grant execute on function public.smyl_record_simulation_consent'));
  assert.equal(cuerpo(nuevo).replace(/    when 'sim-consent-v2' then '[a-f0-9]{64}'\n/, ''), cuerpo(viejo));
}));
