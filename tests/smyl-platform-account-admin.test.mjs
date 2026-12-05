// Consola de la plataforma, fase 1a: acciones de cuenta (detalle, vencimiento, plan, almacenamiento, notas) en el núcleo puro.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { manejar } from '../supabase/functions/_shared/smyl-platform-core.mjs';

const NOW = new Date('2026-12-10T15:00:00Z');
const SECRET = 's'.repeat(40);
const TENANT = '22222222-2222-4222-8222-222222222222';
const mk = (rpcImpl) => {
  const calls = [];
  const headers = { authorization: `Bearer ${SECRET}`, 'x-smyl-platform-version': '1', 'x-smyl-platform-actor': 'ricardo@lana' };
  return {
    calls,
    run: (body) => manejar({
      method: 'POST', header: (n) => headers[n.toLowerCase()] ?? null, readBody: async () => JSON.stringify(body),
      secret: SECRET, now: NOW, deps: { rpc: async (n, a) => { calls.push([n, a]); return rpcImpl ? rpcImpl(n, a) : null; } },
    }),
  };
};
const code = async (m, body) => (await m.run(body)).body.code;

test('clinic.detail: llama al rpc y responde { clinic }', async () => {
  const m = mk(() => ({ id: TENANT, nombre: 'Clínica Demo' }));
  const r = await m.run({ action: 'clinic.detail', tenant_id: TENANT.toUpperCase() });
  assert.deepEqual(m.calls, [['smyl_platform_clinic_detail', { p_tenant: TENANT }]]);
  assert.deepEqual({ status: r.status, clinic: r.body.clinic, v: r.body.contract_version }, { status: 200, clinic: { id: TENANT, nombre: 'Clínica Demo' }, v: 1 });
  const bad = mk();
  assert.equal(await code(bad, { action: 'clinic.detail', tenant_id: 'x' }), 'invalid_request');
  assert.equal(bad.calls.length, 0);
  assert.equal((await mk(() => { throw { code: 'P0002' }; }).run({ action: 'clinic.detail', tenant_id: TENANT })).status, 404);
});

test('clinic.set_expiry: valida fecha ISO con zona, rango y motivo; manda ISO UTC', async () => {
  const m = mk(() => ({ changed: true, vence_en: '2027-02-01T00:00:00+00:00' }));
  const r = await m.run({ action: 'clinic.set_expiry', tenant_id: TENANT, vence_en: '2027-01-31T18:00:00-06:00', motivo: '  Cortesía ' });
  assert.deepEqual(m.calls, [['smyl_platform_set_tenant_expiry', { p_tenant: TENANT, p_vence_en: '2027-02-01T00:00:00.000Z', p_motivo: 'Cortesía', p_actor: 'ricardo@lana' }]]);
  assert.deepEqual({ status: r.status, ok: r.body.ok, changed: r.body.changed }, { status: 200, ok: true, changed: true });
  const v = mk();
  const base = { action: 'clinic.set_expiry', tenant_id: TENANT, motivo: 'abc' };
  for (const vence_en of [undefined, null, 5, '', 'mañana', '2027-02-01', '2027-02-01T00:00:00', '2026-12-10T15:00:00Z', '2026-12-01T00:00:00Z', '2028-02-01T00:00:00Z', '2027-02-31T00:00:00Z'])
    assert.equal(await code(v, { ...base, vence_en }), 'invalid_expiry', String(vence_en));
  assert.equal((await v.run({ ...base, vence_en: '2026-12-10T15:00:01Z' })).status, 200, 'un segundo después de ahora es válido');
  v.calls.length = 0;
  assert.equal((await v.run({ ...base, vence_en: '2027-12-10T15:00:00Z' })).status, 200, 'justo 365 días');
  assert.equal(await code(v, { ...base, vence_en: '2028-01-14T15:00:01Z' }), 'invalid_expiry', 'pasa de 400 días');
  assert.equal(await code(v, { ...base, vence_en: '2027-02-01T00:00:00Z', motivo: 'ab' }), 'invalid_motivo');
  assert.equal(await code(v, { ...base, vence_en: '2027-02-01T00:00:00Z', tenant_id: 'x' }), 'invalid_request');
  assert.equal(v.calls.length, 1, 'solo el caso válido llegó a la base');
});

test('clinic.set_plan: solo planes del catálogo', async () => {
  const m = mk(() => ({ changed: true, plan: 'premium', limite_diagnosticos: 100, billing_plan_key: 'esencial', billing_mismatch: true }));
  const r = await m.run({ action: 'clinic.set_plan', tenant_id: TENANT, plan: 'premium', motivo: 'Mejora' });
  assert.deepEqual(m.calls, [['smyl_platform_set_tenant_plan', { p_tenant: TENANT, p_plan: 'premium', p_motivo: 'Mejora', p_actor: 'ricardo@lana' }]]);
  assert.deepEqual({ status: r.status, ok: r.body.ok, mismatch: r.body.billing_mismatch, key: r.body.billing_plan_key }, { status: 200, ok: true, mismatch: true, key: 'esencial' });
  const v = mk();
  for (const plan of [undefined, null, '', 'Premium', 'gratis', 'esencial ', 7]) assert.equal(await code(v, { action: 'clinic.set_plan', tenant_id: TENANT, plan, motivo: 'abc' }), 'invalid_plan', String(plan));
  assert.equal(await code(v, { action: 'clinic.set_plan', tenant_id: TENANT, plan: 'premium', motivo: '' }), 'invalid_motivo');
  assert.equal(v.calls.length, 0);
});

test('clinic.set_storage_limit: GB a bytes, null = sin límite, rechaza lo demás', async () => {
  const m = mk(() => ({ changed: true, limit_bytes: 1610612736 }));
  await m.run({ action: 'clinic.set_storage_limit', tenant_id: TENANT, limit_gb: 1.5, motivo: 'Ampliación' });
  assert.deepEqual(m.calls[0], ['smyl_platform_set_storage_limit', { p_tenant: TENANT, p_limit_bytes: 1610612736, p_motivo: 'Ampliación', p_actor: 'ricardo@lana' }]);
  const n = mk(() => ({ changed: true, limit_bytes: null }));
  const rn = await n.run({ action: 'clinic.set_storage_limit', tenant_id: TENANT, limit_gb: null, motivo: 'Sin límite' });
  assert.equal(n.calls[0][1].p_limit_bytes, null);
  assert.deepEqual({ ok: rn.body.ok, limit: rn.body.limit_bytes }, { ok: true, limit: null });
  const top = mk();
  await top.run({ action: 'clinic.set_storage_limit', tenant_id: TENANT, limit_gb: 10240, motivo: 'Tope' });
  assert.equal(top.calls[0][1].p_limit_bytes, 10995116277760);
  const v = mk();
  for (const limit_gb of [undefined, 0, -1, 10240.01, 20000, '5', true, 1e-12]) assert.equal(await code(v, { action: 'clinic.set_storage_limit', tenant_id: TENANT, limit_gb, motivo: 'abc' }), 'invalid_storage_limit', String(limit_gb));
  assert.equal(await code(v, { action: 'clinic.set_storage_limit', tenant_id: TENANT, limit_gb: 5, motivo: 'a' }), 'invalid_motivo');
  assert.equal(v.calls.length, 0);
});

test('clinic.note_add: recorta, valida 1..2000 y responde { note }', async () => {
  const m = mk(() => ({ id: 'n1', actor: 'ricardo@lana', nota: 'Llamó', created_at: 'x' }));
  const r = await m.run({ action: 'clinic.note_add', tenant_id: TENANT, nota: '  Llamó  ' });
  assert.deepEqual(m.calls, [['smyl_platform_note_add', { p_tenant: TENANT, p_nota: 'Llamó', p_actor: 'ricardo@lana' }]]);
  assert.deepEqual({ status: r.status, id: r.body.note.id }, { status: 200, id: 'n1' });
  const v = mk();
  for (const nota of [undefined, null, '', '   ', 'a'.repeat(2001), 5]) assert.equal(await code(v, { action: 'clinic.note_add', tenant_id: TENANT, nota }), 'invalid_note', String(nota).slice(0, 8));
  assert.equal(await code(v, { action: 'clinic.note_add', tenant_id: 'x', nota: 'hola' }), 'invalid_request');
  assert.equal(v.calls.length, 0);
  assert.equal((await v.run({ action: 'clinic.note_add', tenant_id: TENANT, nota: 'a'.repeat(2000) })).status, 200);
});

test('errores de la base en acciones nuevas: 404 / 400 fijos', async () => {
  const boom = (c) => () => { throw Object.assign(new Error('relation secret'), { code: c }); };
  for (const [c, status] of [['P0002', 404], ['22023', 400], ['XX000', 500]]) {
    const r = await mk(boom(c)).run({ action: 'clinic.set_plan', tenant_id: TENANT, plan: 'premium', motivo: 'abc' });
    assert.equal(r.status, status);
    assert.doesNotMatch(JSON.stringify(r.body), /secret|relation/);
  }
});

test('el bundle que se pega en el panel trae las acciones nuevas y la validación de día real', () => {
  const bundle = readFileSync(new URL('../docs/bundles/smyl-platform.single-file.ts', import.meta.url), 'utf8');
  for (const action of ['clinic.detail', 'clinic.set_expiry', 'clinic.set_plan', 'clinic.set_storage_limit', 'clinic.note_add']) assert.ok(bundle.includes(`"${action}"`), action);
  assert.ok(bundle.includes('realDay'), 'el bundle rechaza fechas inexistentes como el núcleo');
});
