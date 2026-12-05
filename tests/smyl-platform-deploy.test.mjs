// Fase 3 de la consola: despliegue automático de smyl-platform con compuerta de migraciones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { platformVersions, platformChecks, runGate, managementQuery, readMigrations } from '../scripts/smyl-platform-deploy-gate.mjs';
import { SENTINELAS } from '../supabase/functions/_shared/migration-sentinels.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const migrations = readMigrations();

test('la compuerta cubre todas las migraciones de la consola y cada una tiene sentinel', () => {
  const versions = platformVersions(migrations);
  for (const v of ['20261217110000', '20261228100000', '20261231200000', '20270107100000', '20270108100000', '20270109100000']) assert.ok(versions.includes(v), v);
  assert.ok(!versions.includes('20261117200000'), 'facturapi_platform no es de la consola');
  const checks = platformChecks(migrations);
  assert.equal(checks.length, versions.length);
  for (const c of checks) assert.equal(c.sql, SENTINELAS[c.version].sentinel);
});

test('una migración de la consola sin sentinel rompe la compuerta (no se despliega a ciegas)', () => {
  assert.throws(() => platformChecks([{ name: '20990101000000_otro_nombre.sql', sql: 'create function public.smyl_platform_x() …' }], {}), /20990101000000 no tiene sentinel/);
  assert.throws(() => platformChecks([{ name: '20990101000000_smyl_platform_sin_uso.sql', sql: 'select 1' }], {}), /No se encontraron/);
});

test('runGate: solo ok:true cuenta como aplicada; errores y respuestas raras quedan pendientes', async () => {
  const checks = [{ version: 'a', sql: 'A' }, { version: 'b', sql: 'B' }, { version: 'c', sql: 'C' }, { version: 'd', sql: 'D' }];
  const answers = { A: [{ ok: true }], B: [{ ok: false }], C: 'boom', D: [] };
  const r = await runGate(checks, async (sql) => { if (answers[sql] === 'boom') throw new Error('x'); return answers[sql]; });
  assert.deepEqual(r, { ok: false, pending: ['b', 'c', 'd'] });
  assert.deepEqual(await runGate(checks.slice(0, 1), async () => [{ ok: true }]), { ok: true, pending: [] });
});

test('managementQuery: llama a la API de gestión con el token y falla ante HTTP no OK', async () => {
  const calls = [];
  const q = managementQuery('rpxshsiwoxdbuevjjpfw', 'tok', async (url, init) => { calls.push({ url, init }); return { ok: true, json: async () => [{ ok: true }] }; });
  assert.deepEqual(await q('select true as ok'), [{ ok: true }]);
  assert.equal(calls[0].url, 'https://api.supabase.com/v1/projects/rpxshsiwoxdbuevjjpfw/database/query');
  assert.equal(calls[0].init.headers.authorization, 'Bearer tok');
  assert.deepEqual(JSON.parse(calls[0].init.body), { query: 'select true as ok' });
  const bad = managementQuery('r', 't', async () => ({ ok: false, status: 403 }));
  await assert.rejects(bad('x'), /HTTP 403/);
});

test('workflow: compuerta antes de desplegar, sin JWT, proyecto SMYL y verificación de la respuesta propia', () => {
  const wf = read('.github/workflows/smyl-platform-deploy.yml');
  assert.match(wf, /branches: \[main\]/);
  assert.match(wf, /workflow_dispatch:/);
  assert.match(wf, /PROJECT_REF: rpxshsiwoxdbuevjjpfw/);
  assert.doesNotMatch(wf, /lgjdzaqjrmmzyrenevfm/);
  assert.match(wf, /permissions:\n  contents: read/);
  assert.match(wf, /cancel-in-progress: false/);
  const gate = wf.indexOf('node scripts/smyl-platform-deploy-gate.mjs');
  const deploy = wf.indexOf('supabase functions deploy smyl-platform');
  assert.ok(gate > 0 && deploy > gate, 'la compuerta va antes del despliegue');
  assert.match(wf, /deploy smyl-platform --project-ref "\$PROJECT_REF" --use-api --no-verify-jwt --yes/);
  assert.match(wf, /grep -q '"unauthorized"'/, 'distingue el 401 de la función del 401 del gateway');
  assert.doesNotMatch(wf, /SMYL_PLATFORM_ADMIN_SECRET \}\}|secrets\.SMYL_PLATFORM_ADMIN_SECRET/, 'el secreto de la consola no se usa en GitHub');
  for (const p of ['supabase/functions/smyl-platform/**', 'supabase/functions/_shared/smyl-platform-core.mjs', 'supabase/functions/_shared/migration-sentinels.mjs', 'supabase/functions/_shared/openpay-runtime.ts']) assert.ok(wf.includes(`'${p}'`), p);
});

test('los archivos que importa smyl-platform disparan el despliegue', () => {
  const wf = read('.github/workflows/smyl-platform-deploy.yml');
  const shared = new Set();
  const walk = (file) => {
    for (const m of read(file).matchAll(/from\s+["'](\.\.?\/[^"']+)["']/g)) {
      const rel = relative(ROOT, fileURLToPath(new URL(m[1], new URL('../' + file, import.meta.url)))).split(sep).join('/');
      if (shared.has(rel)) continue;
      shared.add(rel);
      walk(rel);
    }
  };
  walk('supabase/functions/smyl-platform/index.ts');
  assert.ok(shared.size >= 3, [...shared].join(','));
  for (const f of shared) assert.ok(wf.includes(`'${f}'`), `${f} debe estar en paths`);
});
