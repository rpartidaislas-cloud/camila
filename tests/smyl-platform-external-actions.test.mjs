// Consola de la plataforma, fase 1b: cancelar/reanudar renovación, reenviar acceso e invitar prospecto (núcleo puro, deps falsos).
import test from 'node:test';
import assert from 'node:assert/strict';
import { manejar, maskEmail } from '../supabase/functions/_shared/smyl-platform-core.mjs';

const NOW = new Date('2026-12-10T15:00:00Z');
const SECRET = 's'.repeat(40);
const TENANT = '22222222-2222-4222-8222-222222222222';
const LEAD = '33333333-3333-4333-8333-333333333333';
const USER = '44444444-4444-4444-8444-444444444444';
const OWNER_EMAIL = 'ricardo.titular@clinica-demo.example.test';
const mk = ({ rpc, billing, auth } = {}) => {
  const calls = [];
  const headers = { authorization: `Bearer ${SECRET}`, 'x-smyl-platform-version': '1', 'x-smyl-platform-actor': 'ricardo@lana' };
  const deps = {
    rpc: async (n, a) => { calls.push([n, a]); return rpc ? rpc(n, a) : null; },
    billing: billing === undefined ? undefined : billing && { ...billing, calls: undefined },
    auth,
  };
  return { calls, run: (body) => manejar({ method: 'POST', header: (n) => headers[n.toLowerCase()] ?? null, readBody: async () => JSON.stringify(body), secret: SECRET, now: NOW, deps }) };
};
const spy = (impl) => { const f = async (...a) => { f.calls.push(a); return impl ? impl(...a) : undefined; }; f.calls = []; return f; };
const ownerRpc = (extra = {}) => (n) => (n === 'smyl_platform_clinic_owner' ? { id: TENANT, email: OWNER_EMAIL, activo: true, internal: false, ...extra } : null);

test('maskEmail: enmascara y nunca deja el correo completo', () => {
  assert.equal(maskEmail('ricardo@demo.example.test'), 'r***@d***.test');
  assert.equal(maskEmail('a@b.mx'), 'a***@b***.mx');
  assert.equal(maskEmail('sin-arroba'), '***');
  assert.equal(maskEmail(null), '***');
});

for (const [action, method, flag, audit] of [['clinic.cancel_renewal', 'cancel', true, 'clinic_cancel_renewal'], ['clinic.resume_renewal', 'resume', false, 'clinic_resume_renewal']]) {
  test(`${action}: valida, comprueba clínica, llama a Openpay y registra después`, async () => {
    const op = spy(async () => ({ ok: true, status: 'active', cancel_at_period_end: flag, next_charge_date: '2027-01-15' }));
    const billing = { configured: true, cancel: method === 'cancel' ? op : spy(), resume: method === 'resume' ? op : spy() };
    const m = mk({ rpc: ownerRpc(), billing });
    const r = await m.run({ action, tenant_id: TENANT.toUpperCase(), motivo: '  La clínica lo pidió ' });
    assert.deepEqual(op.calls, [[TENANT]]);
    assert.deepEqual(r.body, { ok: true, cancel_at_period_end: flag, status: 'active', next_charge_date: '2027-01-15', contract_version: 1 });
    assert.deepEqual(m.calls.map((c) => c[0]), ['smyl_platform_clinic_owner', 'smyl_platform_log_action']);
    assert.deepEqual(m.calls[1][1], { p_action: audit, p_tenant: TENANT, p_lead: null, p_motivo: 'La clínica lo pidió', p_actor: 'ricardo@lana', p_after: { cancel_at_period_end: flag } });
  });
}

test('cancel_renewal: validación, 503 sin Openpay, 404 clínica o suscripción, 502 sin filtrar texto externo', async () => {
  const billing = { configured: true, cancel: spy(), resume: spy() };
  const v = mk({ rpc: ownerRpc(), billing });
  for (const b of [{ tenant_id: 'x', motivo: 'abc' }, { tenant_id: TENANT, motivo: 'ab' }, { tenant_id: TENANT, motivo: 'a'.repeat(501) }, { tenant_id: TENANT }])
    assert.equal((await v.run({ action: 'clinic.cancel_renewal', ...b })).status, 400);
  assert.equal(v.calls.length + billing.cancel.calls.length, 0);
  const body = { action: 'clinic.cancel_renewal', tenant_id: TENANT, motivo: 'abc' };
  for (const b of [undefined, { configured: false, cancel: spy(), resume: spy() }]) {
    const m = mk({ rpc: ownerRpc(), billing: b });
    const r = await m.run(body);
    assert.deepEqual([r.status, r.body.code], [503, 'billing_not_configured']);
    assert.equal(m.calls.length, 0);
  }
  const nope = { configured: true, cancel: spy(), resume: spy() };
  const m404 = mk({ rpc: () => { throw { code: 'P0002' }; }, billing: nope });
  assert.equal((await m404.run(body)).status, 404);
  assert.equal(nope.cancel.calls.length, 0, 'sin clínica no se llama a Openpay');
  assert.equal(m404.calls.length, 1, 'ni se registra bitácora');
  const nosub = mk({ rpc: ownerRpc(), billing: { configured: true, cancel: spy(async () => { throw Object.assign(new Error('No tienes una suscripción activa.'), { code: 'sin_suscripcion' }); }) } });
  const r404 = await nosub.run(body);
  assert.deepEqual([r404.status, r404.body.code, r404.body.error], [404, 'no_subscription', 'La clínica no tiene suscripción activa.']);
  assert.equal(nosub.calls.length, 1, 'sin bitácora');
  const boom = mk({ rpc: ownerRpc(), billing: { configured: true, cancel: spy(async () => { throw Object.assign(new Error('SECRETO openpay_3001 tarjeta 4111'), { code: 'openpay_3001' }); }) } });
  const r502 = await boom.run(body);
  assert.deepEqual([r502.status, r502.body.code], [502, 'billing_error']);
  assert.doesNotMatch(JSON.stringify(r502.body), /SECRETO|openpay_3001|4111/);
  assert.equal(boom.calls.length, 1, 'sin bitácora si falla');
});

test('cancel_renewal: si la bitácora falla después del cambio, responde 200 con aviso (no repite el cobro)', async () => {
  const m = mk({ rpc: (n) => { if (n === 'smyl_platform_log_action') throw { code: '22023' }; return {}; }, billing: { configured: true, cancel: spy(async () => ({ ok: true, status: 'active', cancel_at_period_end: true })) } });
  const r = await m.run({ action: 'clinic.cancel_renewal', tenant_id: TENANT, motivo: 'abc' });
  assert.deepEqual([r.status, r.body.ok, r.body.audit_logged], [200, true, false]);
});

test('clinic.send_access: correo enmascarado, sin enlace, bitácora solo tras éxito y sin correo completo', async () => {
  const auth = { sendRecovery: spy(async () => ({ action_link: 'https://enlace-secreto.example.test/x' })), inviteUser: spy() };
  const m = mk({ rpc: ownerRpc(), auth });
  const r = await m.run({ action: 'clinic.send_access', tenant_id: TENANT, motivo: 'No puede entrar' });
  assert.deepEqual(auth.sendRecovery.calls, [[OWNER_EMAIL]]);
  assert.deepEqual(r.body, { ok: true, sent_to: 'r***@c***.test', contract_version: 1 });
  assert.doesNotMatch(JSON.stringify(r.body), /enlace-secreto|ricardo\.titular/);
  const log = m.calls.find((c) => c[0] === 'smyl_platform_log_action')[1];
  assert.deepEqual(log, { p_action: 'clinic_send_access', p_tenant: TENANT, p_lead: null, p_motivo: 'No puede entrar', p_actor: 'ricardo@lana', p_after: { sent_to: 'r***@c***.test' } });
  assert.doesNotMatch(JSON.stringify(m.calls), /ricardo\.titular/, 'el correo completo solo viaja a get owner/auth, no a la bitácora');
  assert.equal(JSON.stringify(log).includes(OWNER_EMAIL), false);
});

test('clinic.send_access: validación, 404, 409 sin correo o .invalid, 502 fijo', async () => {
  const auth = { sendRecovery: spy(), inviteUser: spy() };
  const body = { action: 'clinic.send_access', tenant_id: TENANT, motivo: 'abc' };
  assert.equal((await mk({ rpc: ownerRpc(), auth }).run({ ...body, tenant_id: 'x' })).status, 400);
  assert.equal((await mk({ rpc: ownerRpc(), auth }).run({ ...body, motivo: '' })).body.code, 'invalid_motivo');
  assert.equal((await mk({ rpc: () => { throw { code: 'P0002' }; }, auth }).run(body)).status, 404);
  for (const email of [null, '', 'alguien@registro.invalid']) {
    const m = mk({ rpc: ownerRpc({ email }), auth });
    const r = await m.run(body);
    assert.deepEqual([r.status, r.body.code], [409, 'no_owner_email']);
    assert.equal(m.calls.length, 1, 'sin bitácora');
  }
  assert.equal(auth.sendRecovery.calls.length, 0, 'nunca se envió nada');
  const bad = mk({ rpc: ownerRpc(), auth: { sendRecovery: spy(async () => { throw new Error('smtp 550 ricardo.titular@clinica-demo.example.test'); }) } });
  const r = await bad.run(body);
  assert.deepEqual([r.status, r.body.code], [502, 'auth_error']);
  assert.doesNotMatch(JSON.stringify(r.body), /smtp|ricardo/);
  assert.equal(bad.calls.length, 1, 'sin bitácora si falla');
});

const leadRpc = (n) => (n === 'smyl_platform_lead_for_invite' ? { email: 'ana@sonrisas.example.test', nombre: 'Dra. Ana', clinica: 'Sonrisas', etapa: 'demo', tenant_id: null } : null);

test('lead.invite: invita con el nombre de la clínica, registra con el user_id y responde tenant_id', async () => {
  const auth = { sendRecovery: spy(), inviteUser: spy(async () => ({ user_id: USER })) };
  const m = mk({ rpc: leadRpc, auth });
  const r = await m.run({ action: 'lead.invite', lead_id: LEAD.toUpperCase(), motivo: 'Demo exitosa' });
  assert.deepEqual(auth.inviteUser.calls, [['ana@sonrisas.example.test', { nombre: 'Sonrisas' }]]);
  assert.deepEqual(r.body, { ok: true, tenant_id: USER, contract_version: 1 });
  assert.deepEqual(m.calls.map((c) => c[0]), ['smyl_platform_lead_for_invite', 'smyl_platform_clinic_owner', 'smyl_platform_log_action']);
  assert.deepEqual(m.calls[1][1], { p_tenant: USER }, 'confirma que el alta creó la clínica');
  assert.deepEqual(m.calls[2][1], { p_action: 'lead_invite', p_tenant: USER, p_lead: LEAD, p_motivo: 'Demo exitosa', p_actor: 'ricardo@lana', p_after: { invited: true } });
  // Sin clínica en el prospecto usa el nombre del contacto.
  const a2 = { inviteUser: spy(async () => ({})) };
  const m2 = mk({ rpc: (n) => (n === 'smyl_platform_lead_for_invite' ? { email: 'b@x.example.test', nombre: 'Dr. Beto', clinica: '', etapa: 'nuevo', tenant_id: null } : null), auth: a2 });
  const r2 = await m2.run({ action: 'lead.invite', lead_id: LEAD, motivo: 'abc' });
  assert.deepEqual(a2.inviteUser.calls[0][1], { nombre: 'Dr. Beto' });
  assert.deepEqual([r2.status, r2.body.tenant_id], [200, null]);
  // Si el id devuelto no es una clínica (p. ej. un usuario de personal), no se reporta ni se audita como clínica.
  const m3 = mk({ rpc: (n) => { if (n === 'smyl_platform_clinic_owner') throw { code: 'P0002' }; return leadRpc(n); }, auth: { inviteUser: spy(async () => ({ user_id: USER })) } });
  const r3 = await m3.run({ action: 'lead.invite', lead_id: LEAD, motivo: 'abc' });
  assert.deepEqual([r3.status, r3.body.tenant_id], [200, null]);
  assert.equal(m3.calls.at(-1)[1].p_tenant, null);
});

test('lead.invite: validación, no existe, no invitable, correo registrado, 502 fijo; sin auth ni bitácora en fallos', async () => {
  const auth = { sendRecovery: spy(), inviteUser: spy(async () => ({ user_id: USER })) };
  const body = { action: 'lead.invite', lead_id: LEAD, motivo: 'abc' };
  const v = mk({ rpc: leadRpc, auth });
  for (const b of [{ lead_id: 'x' }, { motivo: 'a' }, { lead_id: undefined }]) assert.equal((await v.run({ ...body, ...b })).status, 400);
  assert.equal(v.calls.length, 0);
  assert.equal((await mk({ rpc: () => { throw { code: 'P0002' }; }, auth }).run(body)).status, 404);
  const ni = mk({ rpc: () => { throw { code: 'P0001' }; }, auth });
  const r = await ni.run(body);
  assert.deepEqual([r.status, r.body.code], [409, 'lead_not_invitable']);
  assert.equal(auth.inviteUser.calls.length, 0);
  assert.equal(ni.calls.length, 1);
  assert.equal((await mk({ rpc: () => { throw { code: '08006' }; }, auth }).run(body)).status, 500);
  // El servidor detecta que el correo ya tiene usuario (titular, personal o invitación de personal pendiente): 409 sin invitar.
  const dup = await mk({ rpc: () => { throw { code: '23505' }; }, auth }).run(body);
  assert.deepEqual([dup.status, dup.body.code], [409, 'email_registered']);
  assert.equal(auth.inviteUser.calls.length, 0, 'no se invitó');
  const reg = mk({ rpc: leadRpc, auth: { inviteUser: spy(async () => { throw { code: 'already_registered' }; }) } });
  const rr = await reg.run(body);
  assert.deepEqual([rr.status, rr.body.code], [409, 'email_registered']);
  assert.equal(reg.calls.length, 1, 'sin bitácora');
  const bad = mk({ rpc: leadRpc, auth: { inviteUser: spy(async () => { throw new Error('smtp caído ana@sonrisas.example.test'); }) } });
  const rb = await bad.run(body);
  assert.deepEqual([rb.status, rb.body.code], [502, 'auth_error']);
  assert.doesNotMatch(JSON.stringify(rb.body), /smtp|ana@/);
  assert.equal(bad.calls.length, 1);
});
