// Entrevista inicial sin paciente: núcleo puro de la Edge Function smyl-intake-interview (sin Deno ni red).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHash, randomBytes } from 'node:crypto';
import {
  manejarIntake, validateContact, validateNoticeConsent, buildAnswers, appLink,
  MAX_INTAKE_BYTES, RATE_LIMIT_PER_HOUR, BAD_TOKEN_LIMIT_PER_HOUR, NOTICE_VERSIONS, NOTICE_VERSION_VIGENTE,
} from '../supabase/functions/_shared/smyl-intake-core.mjs';

const require = createRequire(import.meta.url);
const sha = (s) => createHash('sha256').update(s).digest('hex');
const UUID_A = '3f2b8f0e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';
const NOW = Date.parse('2026-12-04T12:00:00Z');
const contacto = { nombre: 'Persona de Prueba', apellido: 'Ejemplo', telefono: '+52 55 1234 5678', email: 'Prueba@Ejemplo.MX', fecha_nacimiento: '1990-05-17', genero: 'femenino' };
const respuestas = { allergies_status: 'no', medications_status: 'no', alerts_status: 'no', reason: 'Limpieza', pain: 'no' };
const token = randomBytes(32).toString('base64url');
const device = randomBytes(32).toString('base64url');

function armar({ allowed = true, rateError = null, badAllowed = true, rpcResult = { ok: true }, rpcError = null, userError = null, userRow = null, auth = { ok: true }, appBase } = {}) {
  const calls = [];
  const deps = {
    rpc: async (name, args) => {
      calls.push({ who: 'service', name, args });
      if (name === 'camila_anon_rate_check') {
        if (rateError) throw rateError;
        return args.p_ip.startsWith('smyl-intake-bad:') ? badAllowed : allowed;
      }
      if (rpcError) throw rpcError;
      return typeof rpcResult === 'function' ? rpcResult(name, args) : rpcResult;
    },
    rpcUser: async (name, args) => {
      calls.push({ who: 'user', name, args });
      if (userError) throw userError;
      if (userRow !== null) return userRow;
      if (name === 'smyl_interview_intake_create') return { id: UUID_A, expires_at: '2026-12-11T12:00:00Z', branch_id: 'b1' };
      if (name === 'smyl_interview_intake_list') return [{ id: UUID_A, status: 'sent' }];
      return { ok: true };
    },
    authenticate: async () => auth,
    sha256: async (s) => sha(s),
    randomToken: (n) => randomBytes(n).toString('base64url'),
    appBase, now: () => NOW,
  };
  const run = (body, extra = {}) => manejarIntake({ method: 'POST', ip: '203.0.113.9', readBody: async () => (typeof body === 'string' ? body : JSON.stringify(body)), deps, ...extra });
  return { calls, run, by: (name) => calls.filter((c) => c.name === name) };
}
const dump = (r) => JSON.stringify(r);

test('aviso de privacidad: la constante vigente coincide con smyl-privacy-notice.js y está en la lista blanca', () => {
  const notice = require('../smyl-privacy-notice.js');
  assert.equal(NOTICE_VERSION_VIGENTE, notice.NOTICE.version, 'si cambia el aviso, actualiza NOTICE_VERSIONS en smyl-intake-core.mjs');
  assert.ok(NOTICE_VERSIONS.includes(notice.NOTICE.version));
  assert.equal(NOTICE_VERSIONS.length, new Set(NOTICE_VERSIONS).size);
});

test('create: token ≥ 32 bytes, solo se envía su sha256, el enlace lleva el token en el fragmento', async () => {
  const t = armar();
  const r = await t.run({ action: 'create', branch_id: UUID_A.toUpperCase() });
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.deepEqual(Object.keys(r.body).sort(), ['branch_id', 'expires_at', 'id', 'link', 'ok']);
  const m = r.body.link.match(/^https:\/\/app\.smyldesign\.ai\/entrevista-inicial\.html#t=([A-Za-z0-9_-]+)$/);
  assert.ok(m, r.body.link);
  assert.ok(Buffer.from(m[1], 'base64url').length >= 32);
  assert.ok(!r.body.link.includes('?'), 'el token nunca va en la query');
  const [call] = t.by('smyl_interview_intake_create');
  assert.equal(call.who, 'user', 'las acciones de clínica corren con la sesión de la persona');
  assert.deepEqual(call.args, { p_branch: UUID_A, p_token_hash: sha(m[1]) });
  assert.ok(!dump(t.calls).includes(m[1]), 'el token en claro no llega a ninguna RPC');
});

test('create: sin sucursal manda null; APP_BASE configurable; sucursal inválida se rechaza', async () => {
  const t = armar({ appBase: 'https://staging.example.com/' });
  const r = await t.run({ action: 'create' });
  assert.match(r.body.link, /^https:\/\/staging\.example\.com\/entrevista-inicial\.html#t=/);
  assert.equal(t.by('smyl_interview_intake_create')[0].args.p_branch, null);
  for (const bad of ['no-uuid', 5, {}, [UUID_A]]) {
    const x = armar();
    const rr = await x.run({ action: 'create', branch_id: bad });
    assert.equal(rr.status, 400); assert.equal(x.by('smyl_interview_intake_create').length, 0);
  }
  assert.equal(appLink('', 'abc'), 'https://app.smyldesign.ai/entrevista-inicial.html#t=abc');
});

test('clínica: sin sesión o sin permiso se niega sin tocar la base; list y revoke', async () => {
  for (const action of ['create', 'list', 'revoke']) {
    const t = armar({ auth: { ok: false, status: 403, error: 'Tu rol no tiene permiso para esta acción.' } });
    const r = await t.run({ action, id: UUID_A });
    assert.deepEqual(r, { status: 403, body: { ok: false, error: 'Tu rol no tiene permiso para esta acción.' } });
    assert.equal(t.calls.filter((c) => c.who === 'user').length, 0);
  }
  const l = armar();
  assert.deepEqual((await l.run({ action: 'list' })).body, { ok: true, items: [{ id: UUID_A, status: 'sent' }] });
  assert.deepEqual((await armar({ userRow: 'raro' }).run({ action: 'list' })).body, { ok: true, items: [] }, 'una respuesta inesperada no se reenvía');
  const many = armar({ userRow: Array.from({ length: 150 }, (_, i) => ({ id: String(i) })) });
  assert.equal((await many.run({ action: 'list' })).body.items.length, 100, 'máx. 100');
  const v = armar();
  assert.equal((await v.run({ action: 'revoke', id: 'x' })).status, 400);
  assert.deepEqual(await v.run({ action: 'revoke', id: UUID_A }), { status: 200, body: { ok: true } });
  assert.deepEqual(v.by('smyl_interview_intake_revoke')[0].args, { p_id: UUID_A });
});

test('clínica: errores de Postgres → texto fijo en español, sin eco del mensaje crudo', async () => {
  const casos = [
    ['42501', 'create', 403, /permiso|acceso/], ['P0002', 'revoke', 404, /no existe/], ['54000', 'create', 409, /demasiadas/],
    ['23514', 'revoke', 409, /enviada/], ['55000', 'revoke', 409, /urgencia sin atender.*Ya la contactamos/], ['22023', 'create', 400, /sucursal/], ['XX000', 'list', 500, /No pudimos/],
  ];
  for (const [code, action, status, re] of casos) {
    const t = armar({ userError: Object.assign(new Error('detalle interno SECRETO tabla smyl_interview_intakes'), { code }) });
    const r = await t.run({ action, id: UUID_A });
    assert.equal(r.status, status, code); assert.match(r.body.error, re);
    assert.ok(!dump(r).includes('SECRETO') && !dump(r).includes('smyl_interview'));
  }
});

test('pair: el servidor genera el dispositivo, guarda solo hashes y devuelve el contrato', async () => {
  const t = armar({ rpcResult: { ok: true, id: UUID_A, status: 'in_progress', expires_at: '2026-12-11T00:00:00Z', clinic_name: 'Clínica Prueba', branch_name: 'Lomas', contact: null, consent: false } });
  const r = await t.run({ action: 'pair', token });
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.body).sort(), ['branch_name', 'clinic_name', 'consent', 'contact', 'device', 'expires_at', 'id', 'notice_version', 'ok', 'status', 'voice']);
  assert.equal(r.body.notice_version, NOTICE_VERSION_VIGENTE);
  assert.equal(r.body.consent, false); assert.equal(r.body.contact, null);
  const [call] = t.by('smyl_interview_intake_pair');
  assert.equal(call.args.p_token_hash, sha(token));
  assert.equal(call.args.p_device_hash, sha(r.body.device));
  assert.ok(Buffer.from(r.body.device, 'base64url').length >= 32);
  assert.ok(!dump(call).includes(token) && !dump(call).includes(r.body.device), 'ni token ni dispositivo en claro hacia la base');
  // cada entrada rota el dispositivo
  const r2 = await t.run({ action: 'pair', token });
  assert.notEqual(r2.body.device, r.body.device);
});

test('pair: respuesta genérica ante token inexistente, vencido, consumido o mal formado (sin revelar existencia)', async () => {
  const a = armar({ rpcResult: { ok: false } });
  const ra = await a.run({ action: 'pair', token });
  const b = armar();
  const rb = await b.run({ action: 'pair', token: 'corto' });
  const c = armar();
  const rc = await c.run({ action: 'pair', token: 5 });
  for (const r of [ra, rb, rc]) {
    assert.equal(r.status, 404);
    assert.deepEqual(r.body, ra.body, 'mismo cuerpo siempre');
    assert.match(r.body.error, /ya no es válido/);
    assert.ok(!dump(r).includes(token));
  }
  assert.equal(b.by('smyl_interview_intake_pair').length, 0, 'un token mal formado ni llega a la base');
});

test('intentos de enlace inválido limitados por IP; sin verificación posible, falla cerrado', async () => {
  const t = armar({ rpcResult: { ok: false }, badAllowed: false });
  const r = await t.run({ action: 'pair', token });
  assert.equal(r.status, 429);
  const bad = t.by('camila_anon_rate_check').find((c) => c.args.p_ip === 'smyl-intake-bad:203.0.113.9');
  assert.deepEqual(bad.args, { p_ip: 'smyl-intake-bad:203.0.113.9', p_limite: BAD_TOKEN_LIMIT_PER_HOUR, p_ventana_seg: 3600 });
  // un enlace válido no consume el contador de inválidos
  const ok = armar({ rpcResult: { ok: true, id: UUID_A, status: 'in_progress', expires_at: 'x' }, badAllowed: false });
  assert.equal((await ok.run({ action: 'pair', token })).status, 200);
  assert.equal(ok.by('camila_anon_rate_check').filter((c) => c.args.p_ip.startsWith('smyl-intake-bad')).length, 0);
});

test('límite por IP antes de ejecutar nada; falla cerrado; solo POST', async () => {
  for (const opts of [{ allowed: false }, { rateError: new Error('caída') }]) {
    const t = armar(opts);
    const r = await t.run({ action: 'list' });
    assert.ok(r.status === 429 || r.status === 503);
    assert.equal(t.calls.filter((c) => c.name !== 'camila_anon_rate_check').length, 0);
  }
  const t = armar();
  await t.run({ action: 'list' });
  assert.deepEqual(t.calls[0].args, { p_ip: 'smyl-intake:203.0.113.9', p_limite: RATE_LIMIT_PER_HOUR, p_ventana_seg: 3600 });
  assert.equal((await armar().run({}, { method: 'GET' })).status, 405);
});

test('cuerpo: tope de bytes, JSON inválido, acción desconocida', async () => {
  const t = armar();
  assert.equal((await t.run('x'.repeat(MAX_INTAKE_BYTES + 1))).status, 413);
  assert.equal((await t.run('ñ'.repeat(MAX_INTAKE_BYTES / 2 + 1))).status, 413, 'se cuentan bytes, no caracteres');
  assert.equal((await t.run({}, { readBody: async () => { throw Object.assign(new Error('x'), { tooLarge: true }); } })).status, 413);
  assert.equal((await t.run({}, { readBody: async () => { throw new Error('x'); } })).status, 400);
  assert.equal((await t.run('{no es json')).status, 400);
  assert.equal((await t.run('[1]')).status, 400);
  for (const action of ['', 'delete', 'status', undefined, 7, 'PAIR']) assert.equal((await t.run({ action })).status, 400);
  assert.equal(t.calls.filter((c) => c.name !== 'camila_anon_rate_check').length, 0);
});

test('contact: valida y normaliza; manda solo la lista blanca', async () => {
  const t = armar();
  const r = await t.run({ action: 'contact', id: UUID_A, device, contact: contacto });
  assert.deepEqual(r, { status: 200, body: { ok: true } });
  const [call] = t.by('smyl_interview_intake_contact');
  assert.equal(call.args.p_device_hash, sha(device));
  assert.deepEqual(call.args.p_contact, { nombre: 'Persona de Prueba', apellido: 'Ejemplo', telefono: '+52 55 1234 5678', email: 'prueba@ejemplo.mx', fecha_nacimiento: '1990-05-17', genero: 'femenino' });
  assert.ok(!dump(call).includes(device));
});

test('contact: el permiso de seguimiento solo se manda en true con un true exacto', async () => {
  for (const [valor, esperado] of [[true, true], ['true', false], [1, false], [false, false], [null, false], [undefined, false]]) {
    const t = armar();
    const body = { action: 'contact', id: UUID_A, device, contact: contacto };
    if (valor !== undefined) body.followup = valor;
    const r = await t.run(body);
    assert.deepEqual(r, { status: 200, body: { ok: true } });
    const [f] = t.by('smyl_interview_intake_followup');
    assert.equal(f.args.p_ok, esperado, String(valor));
    assert.equal(f.args.p_device_hash, sha(device));
    assert.ok(!dump(f).includes(device));
  }
});

test('contact: si falla el permiso de seguimiento, el contacto guardado sigue ok; si el contacto no se guardó, no se pide', async () => {
  const t = armar({ rpcResult: (name) => { if (name === 'smyl_interview_intake_followup') throw new Error('boom'); return { ok: true }; } });
  assert.deepEqual(await t.run({ action: 'contact', id: UUID_A, device, contact: contacto, followup: true }), { status: 200, body: { ok: true } });
  const n = armar({ rpcResult: (name) => (name === 'smyl_interview_intake_contact' ? { ok: false } : { ok: true }) });
  const r = await n.run({ action: 'contact', id: UUID_A, device, contact: contacto, followup: true });
  assert.notEqual(r.status, 200);
  assert.equal(n.by('smyl_interview_intake_followup').length, 0);
});

test('aviso de privacidad: versión inválida responde en usted', () => {
  const r = validateNoticeConsent('x', 'a'.repeat(64));
  assert.equal(r.ok, false);
  assert.equal(r.message, 'La versión del aviso de privacidad no es válida. Recargue la página e intente de nuevo.');
});

test('validateContact: casos válidos e inválidos', () => {
  assert.equal(validateContact({ nombre: 'Luis', telefono: '5512345678' }, NOW).ok, true);
  assert.equal(validateContact({ nombre: 'Luis', telefono: '5512345678', email: 'a@b.mx' }, NOW).ok, true);
  assert.equal(validateContact({ nombre: 'Luis', telefono: '5512345678' }, NOW).ok, true, 'el correo es opcional');
  assert.equal(validateContact({ nombre: 'Luis', email: 'a@b.mx' }, NOW).ok, false, 'el teléfono es obligatorio');
  assert.deepEqual(validateContact({ nombre: ' Luis ', telefono: '5512345678', email: ' A@B.mx ', genero: '', apellido: '', fecha_nacimiento: null }, NOW).contact, { nombre: 'Luis', telefono: '5512345678', email: 'a@b.mx' });
  assert.equal(validateContact({ nombre: 'N'.repeat(150), telefono: '5512345678', email: 'a@b.mx' }, NOW).ok, true, '150 caracteres sí');
  const casos = [
    [null, /no son válidos/], [[], /no son válidos/], [{ telefono: '5512345678' }, /nombre/], [{ nombre: '  ', telefono: '5512345678', email: 'a@b.mx' }, /nombre/],
    [{ nombre: 'N'.repeat(151), telefono: '5512345678', email: 'a@b.mx' }, /150/], [{ nombre: 'Ana', apellido: 'A'.repeat(151), telefono: '5512345678', email: 'a@b.mx' }, /150/],
    [{ nombre: 'Ana' }, /teléfono/], [{ nombre: 'Ana', email: 'a@b.mx' }, /Escriba su teléfono/], [{ nombre: 'Ana', telefono: '5512345678', email: 'no-es-correo' }, /correo/], [{ nombre: 'Ana', telefono: '123' }, /teléfono/],
    [{ nombre: 'Ana', telefono: 'abc1234567' }, /teléfono/], [{ nombre: 'Ana', telefono: '5512345678', email: 'a@b.mx', genero: 'robot' }, /género/],
    [{ nombre: 'Ana', telefono: '5512345678', email: 'a@b.mx', fecha_nacimiento: '2026-12-05' }, /fecha/], [{ nombre: 'Ana', telefono: '5512345678', email: 'a@b.mx', fecha_nacimiento: '1899-12-31' }, /fecha/],
    [{ nombre: 'Ana', telefono: '5512345678', email: 'a@b.mx', fecha_nacimiento: '2020-02-30' }, /fecha/], [{ nombre: 'Ana', telefono: '5512345678', email: 'a@b.mx', fecha_nacimiento: '17/05/1990' }, /fecha/],
    [{ nombre: 'Ana', telefono: '5512345678', email: 'a@b.mx', rol: 'admin' }, /no son válidos/], [{ nombre: 'Ana', telefono: '5512345678', email: 'a@b.mx', branch_id: UUID_A }, /no son válidos/],
    [{ nombre: 5, telefono: '5512345678', email: 'a@b.mx' }, /texto/], [{ nombre: { x: 1 }, telefono: '5512345678', email: 'a@b.mx' }, /texto/],
  ];
  for (const [input, re] of casos) {
    const v = validateContact(input, NOW);
    assert.equal(v.ok, false, JSON.stringify(input)); assert.match(v.message, re, JSON.stringify(input));
  }
  assert.equal(validateContact({ nombre: 'Ana', telefono: '5512345678', email: 'a@b.mx', fecha_nacimiento: '2026-12-04' }, NOW).ok, true, 'hoy es válido');
});

test('contact con datos inválidos: 400 sin tocar la base', async () => {
  const t = armar();
  const r = await t.run({ action: 'contact', id: UUID_A, device, contact: { nombre: 'Ana' } });
  assert.equal(r.status, 400); assert.match(r.body.error, /teléfono/);
  assert.equal(t.by('smyl_interview_intake_contact').length, 0);
});

test('consent: solo versiones de la lista blanca y sha256 hex de 64', async () => {
  const sum = sha('aviso');
  const t = armar();
  assert.deepEqual(await t.run({ action: 'consent', id: UUID_A, device, notice_version: NOTICE_VERSION_VIGENTE, notice_sha256: sum.toUpperCase() }), { status: 200, body: { ok: true } });
  assert.deepEqual(t.by('smyl_interview_intake_consent')[0].args, { p_id: UUID_A, p_device_hash: sha(device), p_notice_version: NOTICE_VERSION_VIGENTE, p_notice_sha256: sum });
  for (const [v, h] of [['smyl-integral-2025-01-v1', sum], ['', sum], [null, sum], [NOTICE_VERSION_VIGENTE, 'abc'], [NOTICE_VERSION_VIGENTE, sum + 'a'], [NOTICE_VERSION_VIGENTE, 5], [NOTICE_VERSION_VIGENTE, 'g'.repeat(64)]]) {
    const x = armar();
    const r = await x.run({ action: 'consent', id: UUID_A, device, notice_version: v, notice_sha256: h });
    assert.equal(r.status, 400, `${v} ${h}`);
    assert.equal(x.by('smyl_interview_intake_consent').length, 0);
  }
  assert.equal(validateNoticeConsent(NOTICE_VERSION_VIGENTE, sum).ok, true);
});

test('submit: guarda el borrador de buildFromForm (source form, coverage), con tope de 30000 caracteres', async () => {
  const t = armar();
  const r = await t.run({ action: 'submit', id: UUID_A, device, answers: respuestas });
  assert.deepEqual(r, { status: 200, body: { ok: true } });
  const [call] = t.by('smyl_interview_intake_submit');
  assert.equal(call.args.p_device_hash, sha(device));
  const h = call.args.p_answers;
  assert.equal(h.source, 'form');
  assert.ok(h.coverage && typeof h.coverage === 'object' && h.coverage.allergies === 'no');
  assert.ok(h.document && Array.isArray(h.follow_ups));
  assert.equal(h.updated_at, '2026-12-04T12:00:00.000Z');
  // tope: respuestas largas → 413 sin base; no objeto → 400
  const big = armar();
  assert.equal((await big.run({ action: 'submit', id: UUID_A, device, answers: { notes: 'x'.repeat(30001) } })).status, 413);
  assert.equal((await armar().run({ action: 'submit', id: UUID_A, device, answers: { notes: 'x'.repeat(29000) } })).status, 200);
  for (const bad of [null, 'texto', [1], 5]) assert.equal((await armar().run({ action: 'submit', id: UUID_A, device, answers: bad })).status, 400);
  assert.equal(big.by('smyl_interview_intake_submit').length, 0);
  assert.equal(buildAnswers({}, 'x').ok, true);
});

test('contact/consent/submit: id o dispositivo mal formado o enlace ya consumido → respuesta genérica', async () => {
  const llamadas = [
    { action: 'contact', contact: contacto }, { action: 'consent', notice_version: NOTICE_VERSION_VIGENTE, notice_sha256: sha('a') }, { action: 'submit', answers: respuestas },
  ];
  for (const base of llamadas) {
    for (const extra of [{ id: 'no-uuid', device }, { id: UUID_A, device: 'corto' }, { id: UUID_A }, { device }]) {
      const t = armar();
      const r = await t.run({ ...base, ...extra });
      assert.equal(r.status, 404); assert.match(r.body.error, /ya no es válido/);
      assert.equal(t.calls.filter((c) => c.name.startsWith('smyl_interview')).length, 0);
    }
    const t = armar({ rpcResult: { ok: false } }); // consumido / dispositivo anterior / vencido / bloqueado
    const r = await t.run({ ...base, id: UUID_A, device });
    assert.equal(r.status, 404); assert.match(r.body.error, /ya no es válido/);
    assert.ok(!dump(r).includes(device));
  }
});

test('errores de base en el flujo público: 23514, 22023 y el resto, sin filtrar detalles', async () => {
  const mk = (code) => armar({ rpcError: Object.assign(new Error('fallo interno token_hash'), { code }) });
  let r = await mk('23514').run({ action: 'submit', id: UUID_A, device, answers: respuestas });
  assert.equal(r.status, 409); assert.match(r.body.error, /aviso de privacidad/);
  r = await mk('22023').run({ action: 'submit', id: UUID_A, device, answers: respuestas });
  assert.equal(r.status, 400);
  r = await mk('23505').run({ action: 'pair', token });
  assert.equal(r.status, 500); assert.ok(!dump(r).includes('token_hash'));
  assert.ok(!dump(r).includes(token));
});

test('sin fugas: ninguna respuesta contiene hashes, token ni dispositivo ajeno', async () => {
  const t = armar({ rpcResult: { ok: true, id: UUID_A, status: 'in_progress', expires_at: 'x', clinic_name: 'C', branch_name: 'B', contact: null, consent: false, token_hash: 'a'.repeat(64), device_hash: 'b'.repeat(64) } });
  const r = await t.run({ action: 'pair', token });
  assert.ok(!dump(r).includes('a'.repeat(64)) && !dump(r).includes('b'.repeat(64)) && !dump(r).includes('token_hash'));
});
