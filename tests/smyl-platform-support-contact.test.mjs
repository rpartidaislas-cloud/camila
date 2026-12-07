// WhatsApp de soporte: acciones de la consola (núcleo puro, deps falsos) y enlace del menú de la app. Números inventados.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { manejar, normalizeSupportWhatsapp } from '../supabase/functions/_shared/smyl-platform-core.mjs';

const SECRET = 's'.repeat(40);
const NOW = new Date('2026-12-10T15:00:00Z');
const mk = (rpc) => {
  const calls = [];
  const headers = { authorization: `Bearer ${SECRET}`, 'x-smyl-platform-version': '1', 'x-smyl-platform-actor': 'ricardo@lana' };
  return { calls, run: (body) => manejar({ method: 'POST', header: (n) => headers[n.toLowerCase()] ?? null, readBody: async () => JSON.stringify(body), secret: SECRET, now: NOW, deps: { rpc: async (n, a) => { calls.push([n, a]); return rpc ? rpc(n, a) : null; } } }) };
};
const set = (extra) => ({ action: 'platform.support.set', motivo: 'Número de soporte nuevo', ...extra });

test('normalizeSupportWhatsapp: 10 dígitos → 52, 11 a 15 se conservan, vacío borra, el resto es inválido', () => {
  assert.equal(normalizeSupportWhatsapp('55 1234-5678'), '525512345678');
  assert.equal(normalizeSupportWhatsapp('+52 1 55 1234 5678'), '5215512345678');
  assert.equal(normalizeSupportWhatsapp('12345678901'), '12345678901');
  assert.equal(normalizeSupportWhatsapp('123456789012345'), '123456789012345');
  assert.equal(normalizeSupportWhatsapp(null), null);
  assert.equal(normalizeSupportWhatsapp('  '), null);
  for (const bad of ['123456789', '1234567890123456', 'abc', 5512345678, {}, []]) assert.equal(normalizeSupportWhatsapp(bad), undefined, String(bad));
});

test('platform.support.get: devuelve whatsapp y updated_at; sin número, nulls', async () => {
  const a = await mk(() => ({ whatsapp: '525512345678', updated_at: '2027-01-25T10:00:00Z' })).run({ action: 'platform.support.get' });
  assert.deepEqual([a.status, a.body.whatsapp, a.body.updated_at], [200, '525512345678', '2027-01-25T10:00:00Z']);
  const b = await mk(() => ({ whatsapp: null, updated_at: null })).run({ action: 'platform.support.get' });
  assert.deepEqual([b.status, b.body.whatsapp, b.body.updated_at], [200, null, null]);
  const c = await mk(() => null).run({ action: 'platform.support.get' });
  assert.deepEqual([c.status, c.body.whatsapp, c.body.updated_at], [200, null, null]);
});

test('platform.support.set: normaliza, guarda con el actor y audita sin clínica', async () => {
  const m = mk();
  const r = await m.run(set({ whatsapp: '55 1234 5678', motivo: '  Número de soporte nuevo  ' }));
  assert.deepEqual([r.status, r.body.ok, r.body.whatsapp, r.body.audit_logged], [200, true, '525512345678', undefined]);
  assert.deepEqual(m.calls, [
    ['smyl_platform_support_set', { p_whatsapp: '525512345678', p_actor: 'ricardo@lana' }],
    ['smyl_platform_log_action', { p_action: 'platform_support_set', p_tenant: null, p_lead: null, p_motivo: 'Número de soporte nuevo', p_actor: 'ricardo@lana', p_after: { whatsapp: '525512345678' } }],
  ]);
  for (const v of [null, '']) {
    const x = mk(); const y = await x.run(set({ whatsapp: v }));
    assert.deepEqual([y.status, y.body.ok, y.body.whatsapp], [200, true, null]);
    assert.deepEqual(x.calls[0], ['smyl_platform_support_set', { p_whatsapp: null, p_actor: 'ricardo@lana' }]);
  }
});

test('platform.support.set: validaciones (motivo, número, clave ausente) no tocan la base', async () => {
  for (const motivo of [undefined, '', 'ab', '  a ', 'x'.repeat(501)]) {
    const m = mk(); const r = await m.run(set({ whatsapp: '5512345678', motivo }));
    assert.deepEqual([r.status, r.body.code], [400, 'invalid_motivo']); assert.equal(m.calls.length, 0);
  }
  for (const w of ['12345', '1234567890123456', 'abc', 5512345678, {}]) {
    const m = mk(); const r = await m.run(set({ whatsapp: w }));
    assert.deepEqual([r.status, r.body.code], [400, 'invalid_whatsapp']);
    assert.equal(r.body.error, 'El número debe tener 10 dígitos (México) o de 11 a 15 con la lada del país.'); assert.equal(m.calls.length, 0);
  }
  const m = mk(); const r = await m.run(set({}));
  assert.deepEqual([r.status, r.body.code], [400, 'invalid_whatsapp']); assert.equal(m.calls.length, 0, 'sin la clave no se borra el número');
});

test('platform.support.set: si falla la bitácora responde 200 con audit_logged:false', async () => {
  const r = await mk((n) => { if (n === 'smyl_platform_log_action') throw Object.assign(new Error('x'), { code: '08006' }); return null; }).run(set({ whatsapp: '5512345678' }));
  assert.deepEqual([r.status, r.body.ok, r.body.whatsapp, r.body.audit_logged], [200, true, '525512345678', false]);
});

test('ambas acciones: función ausente → 503 migration_pending 20270125100000; otro error → 500', async () => {
  for (const [body, code] of [[{ action: 'platform.support.get' }, '42883'], [set({ whatsapp: '5512345678' }), 'PGRST202']]) {
    const r = await mk(() => { throw Object.assign(new Error('x'), { code }); }).run(body);
    assert.deepEqual([r.status, r.body.code, r.body.error], [503, 'migration_pending', 'La migración 20270125100000 no está aplicada.']);
  }
  const r = await mk(() => { throw Object.assign(new Error('x'), { code: '08006' }); }).run({ action: 'platform.support.get' });
  assert.equal(r.status, 500);
});

const app = readFileSync(new URL('../app.html', import.meta.url), 'utf8');
const mobile = readFileSync(new URL('../mobile/www/app.html', import.meta.url), 'utf8');

test('app: «Escríbenos por WhatsApp» en el menú de escritorio y en el del celular, oculto por defecto y sobre «Cerrar sesión»', () => {
  assert.equal(mobile, app);
  assert.equal(readFileSync(new URL('../sw.js', import.meta.url), 'utf8'), readFileSync(new URL('../mobile/www/sw.js', import.meta.url), 'utf8'));
  const links = app.match(/<a class="[^"]*smyl-soporte-wa[^"]*"[^>]*>/g) || [];
  assert.equal(links.length, 2, 'barra lateral y menú del celular');
  for (const l of links) { assert.match(l, /\bhidden\b/); assert.doesNotMatch(l, /href=/, 'sin href hasta tener número'); assert.match(l, /rel="noopener noreferrer"/); }
  assert.equal((app.match(/Escríbenos por WhatsApp/g) || []).length, 2);
  assert.ok(app.indexOf('class="smyl-soporte-wa smyl-soporte-wa--sb"') < app.indexOf('class="btn-cerrar" onclick="cerrarSesion()"'));
  // smyl-navigation.js mueve el PRIMER .btn-cerrar de .sb-foot al menú de cuenta: el enlace no puede llevar esa clase,
  // o se movería él en lugar de «Cerrar sesión» y se vería sin número (la regla del menú gana a [hidden]).
  const foot = app.slice(app.indexOf('<div class="sb-foot"'), app.indexOf('</div>', app.indexOf('class="btn-cerrar" onclick="cerrarSesion()"')));
  assert.equal((foot.match(/class="[^"]*\bbtn-cerrar\b[^"]*"/g) || []).length, 1, 'un solo .btn-cerrar en .sb-foot: el de cerrar sesión');
  assert.match(readFileSync(new URL('../smyl-navigation.js', import.meta.url), 'utf8'), /foot\.querySelector\('\.btn-cerrar'\)/);
  assert.ok(app.indexOf('class="pam-logout smyl-soporte-wa"') < app.indexOf('class="pam-logout" onclick="cerrarSesion()"'));
  assert.match(app, /\.smyl-soporte-wa\[hidden\]\{display:none!important\}/);
  assert.match(app, /body\.smyl-sidebar-collapsed \.smyl-soporte-wa--sb\{justify-content:center;font-size:0;gap:0\}/);
});

test('app: el enlace se arma en JS solo con dígitos (sin HTML del servidor); oculto sin número o con error', () => {
  const fn = /function smylSoporteWhatsappHref[\s\S]*?\n}\n/.exec(app)[0];
  const href = new Function(fn + '; return smylSoporteWhatsappHref;')();
  assert.equal(href('525512345678', 'Clínica Demo'), 'https://wa.me/525512345678?text=' + encodeURIComponent('Hola, soy de Clínica Demo. Necesito ayuda con SMYL.'));
  assert.equal(href('+52 (55) 1234-5678', ''), 'https://wa.me/525512345678?text=' + encodeURIComponent('Hola, soy de mi clínica. Necesito ayuda con SMYL.'));
  // en las rutas de respaldo tenantData.nombre es el correo: no se pone en el mensaje
  assert.equal(href('525512345678', 'persona@ejemplo.test'), 'https://wa.me/525512345678?text=' + encodeURIComponent('Hola, soy de mi clínica. Necesito ayuda con SMYL.'));
  for (const v of [null, undefined, '', '5512345678', '1234567890123456', 'abc']) assert.equal(href(v, 'X'), '');
  assert.doesNotMatch(href('525512345678', 'A&b <x>'), /[<> ]/);
  const load = /async function cargarSoporteWhatsapp[\s\S]*?\n}\n/.exec(app)[0];
  assert.match(load, /rpc\('smyl_support_contact'\)/);
  assert.match(load, /if \(!href\) \{ ocultar\(\); return; \}/);
  assert.match(load, /catch \(e\) \{ ocultar\(\); \}/);
  assert.doesNotMatch(load, /innerHTML|outerHTML|insertAdjacentHTML/);
  assert.equal((app.match(/cargarSoporteWhatsapp\(\);/g) || []).length, 2, 'se carga una vez al entrar, en ambas rutas');
});
