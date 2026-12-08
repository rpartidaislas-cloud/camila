// Consola de la plataforma, fase 2 (platform.health y platform.errors): núcleo puro con deps falsos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { manejar, PLATFORM_SECRETS, HEALTH_NOTE } from '../supabase/functions/_shared/smyl-platform-core.mjs';
import { SENTINELAS } from '../supabase/functions/_shared/migration-sentinels.mjs';

const NOW = new Date('2026-12-10T15:00:00Z');
const SECRET = 's'.repeat(40);
const mk = ({ rpc, env } = {}) => {
  const calls = [];
  const headers = { authorization: `Bearer ${SECRET}`, 'x-smyl-platform-version': '1', 'x-smyl-platform-actor': 'ricardo@lana' };
  const deps = { rpc: async (n, a) => { calls.push([n, a]); return rpc ? rpc(n, a) : null; } };
  if (env) deps.env = env;
  return { calls, run: (body) => manejar({ method: 'POST', header: (n) => headers[n.toLowerCase()] ?? null, readBody: async () => JSON.stringify(body), secret: SECRET, now: NOW, deps }) };
};
const conSentinel = Object.keys(SENTINELAS).filter((v) => SENTINELAS[v].sentinel).sort();

test('platform.health: manda todas las sentinelas con sql, ordenadas, y cuenta por estado', async () => {
  const m = mk({
    rpc: (n, a) => a.p_checks.map((c, i) => ({ version: c.version, status: i === 0 ? 'pending' : i === 1 ? 'error' : i === 2 ? 'invalid' : 'applied' })),
    env: { has: (n) => n === 'OPENAI_API_KEY' },
  });
  const r = await m.run({ action: 'platform.health' });
  assert.equal(r.status, 200);
  assert.equal(m.calls.length, 1);
  assert.equal(m.calls[0][0], 'smyl_platform_check_sentinels');
  const sent = m.calls[0][1].p_checks;
  assert.deepEqual(sent.map((c) => c.version), conSentinel);
  for (const c of sent) assert.equal(c.sql, SENTINELAS[c.version].sentinel);
  const { migrations } = r.body;
  assert.equal(migrations.checked, conSentinel.length);
  assert.deepEqual([migrations.pending, migrations.errors, migrations.invalid, migrations.applied], [1, 1, 1, conSentinel.length - 3]);
  assert.equal(migrations.items.length, conSentinel.length);
  assert.deepEqual(r.body.notes, [HEALTH_NOTE]);
  assert.equal(r.body.contract_version, 1);
});

test('platform.health: estado desconocido o faltante cuenta como error; no inventa aplicadas', async () => {
  const m = mk({ rpc: () => [{ version: conSentinel[0], status: 'applied' }, { version: conSentinel[1], status: 'raro' }] });
  const r = await m.run({ action: 'platform.health' });
  assert.equal(r.body.migrations.applied, 1);
  assert.equal(r.body.migrations.errors, conSentinel.length - 1);
});

test('platform.health: secretos solo con nombre, área y configured; nunca valores; null sin deps.env', async () => {
  const valor = 'sk-valor-super-secreto-12345';
  process.env.OPENAI_API_KEY = valor;
  try {
    const m = mk({ rpc: () => [], env: { has: (n) => n === 'OPENAI_API_KEY' || n === 'STRIPE_SECRET_KEY' } });
    const r = await m.run({ action: 'platform.health' });
    assert.ok(!JSON.stringify(r.body).includes(valor));
    assert.equal(r.body.secrets.length, PLATFORM_SECRETS.length);
    for (const s of r.body.secrets) assert.deepEqual(Object.keys(s).sort(), ['area', 'configured', 'name']);
    assert.equal(r.body.secrets.find((s) => s.name === 'OPENAI_API_KEY').configured, true);
    assert.equal(r.body.secrets.find((s) => s.name === 'ANTHROPIC_API_KEY').configured, false);
    const sin = await mk({ rpc: () => [] }).run({ action: 'platform.health' });
    assert.ok(sin.body.secrets.every((s) => s.configured === null));
  } finally { delete process.env.OPENAI_API_KEY; }
});

test('lista de secretos: sin SUPABASE_/SB_, sin configuración no secreta y sin duplicados', () => {
  const nombres = PLATFORM_SECRETS.map((s) => s.name);
  assert.equal(new Set(nombres).size, nombres.length);
  for (const n of nombres) {
    assert.doesNotMatch(n, /^(SUPABASE_|SB_)/);
    assert.doesNotMatch(n, /(_LIMIT|_CAP|_URL|_MODEL|_HOSTS|_ENABLED|_ENFORCED)$|^APP_URL$/);
  }
  assert.ok(nombres.includes('SMYL_PLATFORM_ADMIN_SECRET'));
});

test('platform.errors: days por defecto 7, entero 1..30, valida antes de llamar a la base', async () => {
  const m = mk({ rpc: () => ({ since: 'x', total: 0, clinics: [], unknown_tenant: 0 }) });
  const r = await m.run({ action: 'platform.errors' });
  assert.equal(r.status, 200);
  assert.deepEqual(m.calls[0], ['smyl_platform_client_errors_summary', { p_days: 7 }]);
  assert.deepEqual(r.body, { since: 'x', total: 0, clinics: [], unknown_tenant: 0, contract_version: 1 });
  await m.run({ action: 'platform.errors', days: 30 });
  await m.run({ action: 'platform.errors', days: 1 });
  assert.deepEqual(m.calls.slice(1).map((c) => c[1].p_days), [30, 1]);
  const n = m.calls.length;
  for (const days of [0, 31, -1, 1.5, '7', true, [7]]) {
    const x = await m.run({ action: 'platform.errors', days });
    assert.equal(x.status, 400, String(days));
    assert.equal(x.body.code, 'invalid_days');
  }
  assert.equal(m.calls.length, n);
});

test('platform.errors: 22023 de la base se vuelve 400 invalid_request', async () => {
  const m = mk({ rpc: () => { throw Object.assign(new Error('x'), { code: '22023' }); } });
  const r = await m.run({ action: 'platform.errors', days: 3 });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'invalid_request');
});

test('platform.health y platform.errors: función ausente (42883 o PGRST202) → 503 migration_pending; otras acciones no', async () => {
  for (const code of ['42883', 'PGRST202']) for (const body of [{ action: 'platform.health' }, { action: 'platform.errors', days: 3 }]) {
    const r = await mk({ rpc: () => { throw Object.assign(new Error('x'), { code }); } }).run(body);
    assert.equal(r.status, 503);
    assert.equal(r.body.code, 'migration_pending');
    assert.equal(r.body.error, 'La migración 20270109100000 no está aplicada.');
  }
  const o = await mk({ rpc: () => { throw Object.assign(new Error('x'), { code: '42883' }); } }).run({ action: 'clinics.list' });
  assert.equal(o.status, 500);
});

test('lista de secretos incluye la llave anterior de LANA', () => {
  assert.ok(PLATFORM_SECRETS.some((s) => s.name === 'SMYL_LANA_ENCRYPTION_KEY_PREVIOUS' && s.area === 'lana'));
});
