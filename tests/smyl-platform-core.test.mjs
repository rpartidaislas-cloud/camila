// Consola de la plataforma: núcleo puro (clasificación, MRR estimado, validación de prospectos, autenticación y errores).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classifyClinic, enrichClinics, monthlyPriceMxn, validateLead, manejar, safeEqual, mapDbError } from '../supabase/functions/_shared/smyl-platform-core.mjs';

const NOW = new Date('2026-12-10T15:00:00Z');
const prod = (o = {}) => ({ environment: 'production', status: 'active', plan_key: 'profesional', periodo: 'mensual', next_charge_date: '2027-01-20', ...o });
const clinic = (o = {}) => ({ id: 'c1', activo: true, vence_en: '2026-12-20T00:00:00Z', billing: null, ...o });

test('segmentos: suspendida manda sobre todo, incluso con suscripción activa', () => {
  assert.deepEqual(classifyClinic(clinic({ activo: false, billing: prod() }), NOW), { segment: 'inactive', reason: 'suspended', payment_state: null, billing_active_while_suspended: true });
  const k = (o) => classifyClinic(clinic(o), NOW).billing_active_while_suspended;
  assert.equal(k({ activo: false, billing: prod({ status: 'past_due' }) }), true);
  assert.equal(k({ activo: false }), false);
  assert.equal(k({ activo: false, billing: prod({ status: 'cancelled' }) }), false);
  assert.equal(k({ activo: false, billing: prod({ environment: 'sandbox' }) }), false);
  assert.equal(k({ billing: prod() }), false, 'activa: no aplica');
});
test('segmentos: activa con pago ok / reintento (past_due) / renueva pronto', () => {
  assert.deepEqual(classifyClinic(clinic({ billing: prod() }), NOW), { segment: 'active', reason: null, payment_state: 'ok', billing_active_while_suspended: false });
  assert.equal(classifyClinic(clinic({ billing: prod({ status: 'past_due' }) }), NOW).payment_state, 'failed_grace');
  assert.equal(classifyClinic(clinic({ billing: prod({ next_charge_date: '2026-12-10' }) }), NOW).payment_state, 'renews_soon', 'hoy cuenta');
  assert.equal(classifyClinic(clinic({ billing: prod({ next_charge_date: '2026-12-15' }) }), NOW).payment_state, 'renews_soon', 'día 5 incluido');
  assert.equal(classifyClinic(clinic({ billing: prod({ next_charge_date: '2026-12-16' }) }), NOW).payment_state, 'ok', 'día 6 no');
  assert.equal(classifyClinic(clinic({ billing: prod({ next_charge_date: '2026-12-09' }) }), NOW).payment_state, 'ok', 'fecha pasada no es «pronto»');
  assert.equal(classifyClinic(clinic({ billing: prod({ next_charge_date: null }) }), NOW).payment_state, 'ok');
  assert.equal(classifyClinic(clinic({ billing: prod({ next_charge_date: '2026-12-11', cancel_at_period_end: true }) }), NOW).payment_state, 'cancels_at_period_end', 'cancelará: no «renueva pronto»');
  assert.equal(classifyClinic(clinic({ billing: prod({ status: 'past_due', cancel_at_period_end: true }) }), NOW).payment_state, 'failed_grace');
});
test('segmentos: vencida vs prueba, con el límite exacto', () => {
  assert.deepEqual(classifyClinic(clinic({ vence_en: '2026-12-10T14:59:59Z' }), NOW), { segment: 'inactive', reason: 'expired', payment_state: null, billing_active_while_suspended: false });
  assert.equal(classifyClinic(clinic({ vence_en: '2026-12-10T15:00:00Z' }), NOW).segment, 'trial', 'vence_en == ahora aún es prueba');
  assert.equal(classifyClinic(clinic({ vence_en: null }), NOW).segment, 'trial');
});
test('segmentos: suscripción cancelada, desconocida o de sandbox no cuenta como pago', () => {
  assert.equal(classifyClinic(clinic({ billing: prod({ status: 'cancelled' }) }), NOW).segment, 'trial');
  assert.equal(classifyClinic(clinic({ billing: prod({ status: 'cancelled' }), vence_en: '2026-01-01T00:00:00Z' }), NOW).reason, 'expired');
  assert.equal(classifyClinic(clinic({ billing: prod({ environment: 'sandbox' }) }), NOW).segment, 'trial');
  assert.equal(classifyClinic(clinic({ billing: prod({ status: 'unknown' }) }), NOW).segment, 'trial');
});

test('MRR estimado: mensual, anual/12 (incluido Premium con total anual), sin plan = sin precio', () => {
  assert.equal(monthlyPriceMxn({ plan_key: 'esencial', periodo: 'mensual' }), 299);
  assert.equal(monthlyPriceMxn({ plan_key: 'esencial', periodo: 'anual' }), 249.17);
  assert.equal(monthlyPriceMxn({ plan_key: 'premium', periodo: 'anual' }), 1249.17);
  assert.equal(monthlyPriceMxn({ plan_key: 'x', periodo: 'anual' }), null);
  assert.equal(monthlyPriceMxn(null), null);
});
test('totales y MRR solo cuentan el segmento activo', () => {
  const r = enrichClinics([
    clinic({ id: 'a', billing: prod() }),
    clinic({ id: 'b', billing: prod({ plan_key: 'esencial', periodo: 'anual', status: 'past_due' }) }),
    clinic({ id: 'c', billing: prod({ plan_key: null, periodo: null }) }),
    clinic({ id: 'd' }),
    clinic({ id: 'e', vence_en: '2026-01-01T00:00:00Z' }),
    clinic({ id: 'f', activo: false, billing: prod() }),
  ], NOW);
  assert.deepEqual(r.totals, { active: 3, inactive: 2, trial: 1, suspended: 1, expired: 1 });
  assert.equal(r.mrr_mxn, 899 + 249.17);
  assert.equal(r.mrr_unpriced, 1);
  assert.equal(r.mrr_estimate, true);
  assert.equal(r.clinics.find((c) => c.id === 'a').segment, 'active');
  assert.deepEqual(enrichClinics(null, NOW).totals, { active: 0, inactive: 0, trial: 0, suspended: 0, expired: 0 });
});

test('validateLead: lista blanca, tipos, enums, formato', () => {
  const ok = validateLead({ nombre: ' Ana ', email: ' ANA@Clinica.MX ', origen: 'sitio', etapa: 'demo', demo_at: '2026-12-12T10:00:00-06:00', hack: 'x', tenant_id: null });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.lead, { nombre: 'Ana', email: 'ana@clinica.mx', origen: 'sitio', etapa: 'demo', demo_at: '2026-12-12T16:00:00.000Z', tenant_id: null });
  assert.equal('hack' in ok.lead, false);
  const bad = (x) => assert.equal(validateLead(x).ok, false, JSON.stringify(x));
  bad(null); bad([]); bad('x');
  bad({ nombre: 'A' }); // sin contacto al crear
  bad({ nombre: '', email: 'a@b.mx' });
  bad({ nombre: 'A', email: 'sin-arroba' });
  bad({ nombre: 'A', telefono: '12ab' });
  bad({ nombre: 'A', telefono: '123' });
  bad({ nombre: 'A', email: 'a@b.mx', etapa: 'ganado' });
  bad({ nombre: 'A', email: 'a@b.mx', origen: 'tv' });
  bad({ nombre: 'A', email: 'a@b.mx', tenant_id: 'no-uuid' });
  bad({ nombre: 'A', email: 'a@b.mx', demo_at: 'mañana' });
  bad({ nombre: 'A', email: 'a@b.mx', notas: 'x'.repeat(2001) });
  bad({ nombre: 'A', email: 'a@b.mx', nombre2: 1, ciudad: 5 });
  bad({ id: 'abc', nombre: 'A' });
  assert.equal(validateLead({ nombre: 'A', telefono: '+52 (55) 1234-5678' }).ok, true);
  assert.equal(validateLead({ id: '11111111-1111-4111-8111-111111111111', etapa: 'prueba' }).ok, true, 'edición parcial sin contacto');
});

const SECRET = 's'.repeat(40);
const TENANT = '22222222-2222-4222-8222-222222222222';
const mk = (over = {}, rpcImpl) => {
  const calls = [], reads = { n: 0 };
  const headers = { authorization: `Bearer ${SECRET}`, 'x-smyl-platform-version': '1', 'x-smyl-platform-actor': 'ricardo@lana', ...(over.headers || {}) };
  return {
    calls, reads,
    run: (body) => manejar({
      method: 'POST', header: (n) => headers[n.toLowerCase()] ?? null, readBody: async () => { reads.n += 1; return typeof body === 'string' ? body : JSON.stringify(body); },
      secret: SECRET, now: NOW, ...over, deps: { rpc: async (n, a) => { calls.push([n, a]); return rpcImpl ? rpcImpl(n, a) : null; } },
    }),
  };
};

test('manejar: método, secreto, versión, actor, JSON', async () => {
  assert.equal((await mk({ method: 'GET' }).run({})).status, 405);
  assert.equal((await mk({ method: 'OPTIONS' }).run({})).status, 405, 'sin CORS');
  assert.equal((await mk({ secret: '' }).run({ action: 'clinics.list' })).status, 503);
  assert.equal((await mk({ secret: 'corto' }).run({ action: 'clinics.list' })).status, 503);
  assert.equal((await mk({ headers: { authorization: 'Bearer otro' } }).run({ action: 'clinics.list' })).status, 401);
  assert.equal((await mk({ headers: { authorization: SECRET } }).run({ action: 'clinics.list' })).status, 401);
  assert.equal((await mk({ headers: { authorization: null } }).run({ action: 'clinics.list' })).status, 401);
  const v = await mk({ headers: { 'x-smyl-platform-version': '2' } }).run({ action: 'clinics.list' });
  assert.equal(v.status, 400); assert.equal(v.body.code, 'unsupported_version');
  assert.equal((await mk({ headers: { 'x-smyl-platform-version': null } }).run({ action: 'clinics.list' })).status, 400);
  assert.equal((await mk({ headers: { 'x-smyl-platform-actor': '  ' } }).run({ action: 'clinics.list' })).body.code, 'invalid_actor');
  assert.equal((await mk({ headers: { 'x-smyl-platform-actor': 'x'.repeat(201) } }).run({ action: 'clinics.list' })).body.code, 'invalid_actor');
  assert.equal((await mk().run('{no json')).body.code, 'invalid_json');
  assert.equal((await mk().run({ action: 'nope' })).body.code, 'unknown_action');
  assert.equal((await mk().run([])).status, 400);
  assert.equal((await mk().run('x'.repeat(40000))).status, 413);
  assert.equal((await mk().run(JSON.stringify({ action: 'leads.list', notas: 'ñ'.repeat(20000) }))).status, 413, 'el tope cuenta BYTES (ñ = 2): 20000 caracteres = 40000 bytes');
  assert.equal((await mk().run(JSON.stringify({ action: 'nope', n: 'ñ'.repeat(10000) }))).status, 400, '20000 bytes caben');
  const tl = await manejar({ method: 'POST', header: (n) => ({ authorization: `Bearer ${SECRET}`, 'x-smyl-platform-version': '1', 'x-smyl-platform-actor': 'a' })[n.toLowerCase()] ?? null, readBody: async () => { throw Object.assign(new Error('x'), { tooLarge: true }); }, secret: SECRET, now: NOW, deps: { rpc: async () => null } });
  assert.equal(tl.status, 413);
  for (const over of [{ method: 'GET' }, { secret: '' }, { headers: { authorization: 'Bearer otro' } }, { headers: { authorization: null } }, { headers: { 'x-smyl-platform-version': '2' } }, { headers: { 'x-smyl-platform-actor': '' } }]) {
    const m = mk(over);
    await m.run({ action: 'clinics.list' });
    assert.equal(m.reads.n, 0, 'sin pasar método, secreto, versión y actor NO se lee el cuerpo: ' + JSON.stringify(over));
    assert.equal(m.calls.length, 0, 'ni se toca la base');
  }
  const okm = mk(); await okm.run({ action: 'clinics.list' }); assert.equal(okm.reads.n, 1);
  assert.equal(safeEqual('abc', 'abc'), true); assert.equal(safeEqual('abc', 'abd'), false); assert.equal(safeEqual('abc', 'ab'), false);
});

test('manejar: acciones llaman a su RPC con el actor del encabezado', async () => {
  const list = mk({}, () => [clinic({ id: 'a', billing: prod() })]);
  const r = await list.run({ action: 'clinics.list' });
  assert.equal(r.status, 200); assert.equal(r.body.contract_version, 1);
  assert.equal(r.body.totals.active, 1); assert.equal(r.body.clinics[0].segment, 'active');
  assert.deepEqual(list.calls, [['smyl_platform_clinics', {}]]);

  const s = mk({}, () => ({ changed: true, activo: false }));
  const rs = await s.run({ action: 'clinic.suspend', tenant_id: TENANT.toUpperCase(), motivo: '  Impago reiterado ' });
  assert.deepEqual(s.calls, [['smyl_platform_set_tenant_active', { p_tenant: TENANT, p_activo: false, p_motivo: 'Impago reiterado', p_actor: 'ricardo@lana' }]]);
  assert.equal(rs.body.changed, true);
  const re = mk({}, () => ({ changed: true, activo: true }));
  await re.run({ action: 'clinic.reactivate', tenant_id: TENANT, motivo: 'Pagó' });
  assert.equal(re.calls[0][1].p_activo, true);
  assert.equal((await mk().run({ action: 'clinic.suspend', tenant_id: 'x', motivo: 'abc' })).body.code, 'invalid_request');
  assert.equal((await mk().run({ action: 'clinic.suspend', tenant_id: TENANT, motivo: 'ab' })).body.code, 'invalid_motivo');
  assert.equal((await mk().run({ action: 'clinic.suspend', tenant_id: TENANT })).body.code, 'invalid_motivo');

  const ll = mk({}, () => [{ id: 'l' }]);
  assert.deepEqual((await ll.run({ action: 'leads.list' })).body.leads, [{ id: 'l' }]);

  const sv = mk({}, (n, a) => ({ id: 'l', ...a.p_lead }));
  const rl = await sv.run({ action: 'lead.save', lead: { nombre: 'Ana', telefono: '5512345678', hack: 1 } });
  assert.equal(rl.status, 200);
  assert.deepEqual(sv.calls[0], ['smyl_platform_lead_save', { p_lead: { nombre: 'Ana', telefono: '5512345678' }, p_actor: 'ricardo@lana' }]);
  const inv = mk();
  assert.equal((await inv.run({ action: 'lead.save', lead: { nombre: 'Ana' } })).body.code, 'invalid_lead');
  assert.equal(inv.calls.length, 0);
});

test('errores de la base: código fijo, nunca el texto interno', async () => {
  const boom = (code, message) => () => { throw Object.assign(new Error(message), { code }); };
  for (const [code, status] of [['22023', 400], ['P0002', 404], ['23505', 409], ['23514', 400], ['XX000', 500]]) {
    const r = await mk({}, boom(code, 'relation "secret_table" violates constraint X')).run({ action: 'leads.list' });
    assert.equal(r.status, status, code);
    assert.doesNotMatch(JSON.stringify(r.body), /secret_table|violates|relation/);
    assert.ok(r.body.error && r.body.code);
  }
  assert.equal(mapDbError(null).status, 500);
});

test('la Edge Function: sin CORS, verify_jwt=false, bundle generado', () => {
  const src = readFileSync(new URL('../supabase/functions/smyl-platform/index.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src.replace(/^\s*\/\/.*$/gm, ""), /Access-Control|OPTIONS/i);
  assert.match(readFileSync(new URL('../supabase/config.toml', import.meta.url), 'utf8'), /\[functions\.smyl-platform\]\s*\nverify_jwt = false/);
  assert.match(src, /Content-Length[\s\S]{0,200}MAX_BODY_BYTES/);
  assert.doesNotMatch(src, /req\.text\(\)/);
  const bundle = readFileSync(new URL('../docs/bundles/smyl-platform.single-file.ts', import.meta.url), 'utf8');
  assert.match(bundle, /clinic\.suspend/); assert.match(bundle, /SMYL_PLATFORM_ADMIN_SECRET/);
});
