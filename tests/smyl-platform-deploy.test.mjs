// Fase 3 de la consola: despliegue automático de smyl-platform con compuerta de migraciones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { PROJECT_REF, DEPLOY_ARGS, judgeProbe } from '../scripts/deploy-smyl-platform.mjs';
import { platformVersions, platformChecks, runGate, managementQuery, readMigrations } from '../scripts/smyl-platform-deploy-gate.mjs';
import { SENTINELAS } from '../supabase/functions/_shared/migration-sentinels.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const migrations = readMigrations();

test('la compuerta cubre todas las migraciones de la consola y cada una tiene sentinel', () => {
  const versions = platformVersions(migrations);
  for (const v of ['20261217110000', '20261228100000', '20261231200000', '20270107100000', '20270108100000', '20270109100000', '20270119100000', '20270120100000', '20270125100000']) assert.ok(versions.includes(v), v);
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

test('despliegue local: proyecto SMYL, sin JWT y sin GitHub Actions', () => {
  assert.equal(PROJECT_REF, 'rpxshsiwoxdbuevjjpfw');
  assert.deepEqual(DEPLOY_ARGS, ['functions', 'deploy', 'smyl-platform', '--project-ref', 'rpxshsiwoxdbuevjjpfw', '--no-verify-jwt']);
  const src = read('scripts/deploy-smyl-platform.mjs');
  assert.doesNotMatch(src, /lgjdzaqjrmmzyrenevfm/);
  const gate = src.indexOf('runGate(checks'), deploy = src.indexOf('spawnSync(');
  assert.ok(gate > 0 && deploy > gate, 'la compuerta va antes del despliegue');
  assert.doesNotMatch(src, /console\.\w+\([^\n]*\$\{token\}/, 'nunca imprime el token');
  assert.equal(existsSync(new URL('../.github/workflows/smyl-platform-deploy.yml', import.meta.url)), false, 'no se usa GitHub Actions');
});

test('verificación: solo el 401 «unauthorized» de la propia función cuenta como éxito', () => {
  assert.equal(judgeProbe(401, '{"ok":false,"error":{"code":"unauthorized"}}').ok, true);
  assert.equal(judgeProbe(401, '{"code":401,"message":"Missing authorization header"}').ok, false, 'el 401 del gateway no cuenta');
  assert.match(judgeProbe(503, '{}').message, /SMYL_PLATFORM_ADMIN_SECRET/);
  assert.equal(judgeProbe(200, '{}').ok, false);
});

test('token inválido: se detiene con mensaje claro, no reporta migraciones pendientes', async () => {
  const q = managementQuery('r', 't', async () => ({ ok: false, status: 401 }));
  await assert.rejects(runGate([{ version: 'a', sql: 'A' }], q), /token no es válido/);
  const q500 = managementQuery('r', 't', async () => ({ ok: false, status: 500 }));
  assert.deepEqual(await runGate([{ version: 'a', sql: 'A' }], q500), { ok: false, pending: ['a'] });
});
