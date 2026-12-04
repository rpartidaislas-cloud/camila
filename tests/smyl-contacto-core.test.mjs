// Formulario público «Pide una demo»: núcleo puro de la Edge Function smyl-contacto + RPC con origen «sitio» en Postgres real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { manejarContacto, validateContacto, MAX_CONTACTO_BYTES, RATE_LIMIT_PER_HOUR } from '../supabase/functions/_shared/smyl-contacto-core.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
let pglite;
try { pglite = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [path.resolve(process.env.SMYL_PGLITE_DIR)] : []), path.resolve('.')] }); }
catch (e) { if (e.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw e; }

const buen = { nombre: 'Dra. Ana Prueba', clinica: 'Dental Prueba', telefono: '+52 55 1234 5678', email: 'Ana@Prueba.MX', ciudad: 'Guadalajara', mensaje: 'Quiero ver cómo funciona.' };
function armar({ allowed = true, rateError = null, saveError = null, ip = '203.0.113.9' } = {}) {
  const calls = [];
  const deps = { rpc: async (name, args) => {
    calls.push({ name, args });
    if (name === 'camila_anon_rate_check') { if (rateError) throw rateError; return allowed; }
    if (saveError) throw saveError;
    return { id: 'x' };
  } };
  const run = (body, extra = {}) => manejarContacto({ method: 'POST', ip, readBody: async () => (typeof body === 'string' ? body : JSON.stringify(body)), deps, ...extra });
  return { calls, run, saves: () => calls.filter((c) => c.name === 'smyl_platform_lead_save') };
}

test('camino feliz: guarda con origen sitio, etapa nuevo, acción fija y mensaje en notas', async () => {
  const t = armar();
  const r = await t.run(buen);
  assert.deepEqual(r, { status: 200, body: { ok: true } });
  assert.equal(t.saves().length, 1);
  assert.deepEqual(t.saves()[0].args, { p_actor: 'sitio web', p_lead: {
    nombre: 'Dra. Ana Prueba', clinica: 'Dental Prueba', telefono: '+52 55 1234 5678', email: 'ana@prueba.mx', ciudad: 'Guadalajara',
    origen: 'sitio', etapa: 'nuevo', siguiente_accion: 'Contactar al prospecto', notas: 'Mensaje del sitio: Quiero ver cómo funciona.' } });
  assert.deepEqual(t.calls[0], { name: 'camila_anon_rate_check', args: { p_ip: 'smyl-contacto:203.0.113.9', p_limite: RATE_LIMIT_PER_HOUR, p_ventana_seg: 3600 } });
});

test('solo con teléfono o solo con correo es válido; sin mensaje, notas vacías', async () => {
  for (const extra of [{ telefono: '5512345678' }, { email: 'a@b.mx' }]) {
    const t = armar();
    assert.equal((await t.run({ nombre: 'Luis', ...extra })).status, 200);
    assert.equal(t.saves()[0].args.p_lead.notas, '');
  }
});

test('honeypot: con texto responde 200 sin guardar; vacío no estorba', async () => {
  const t = armar();
  assert.deepEqual(await t.run({ ...buen, website: 'http://spam.example' }), { status: 200, body: { ok: true } });
  assert.deepEqual(await t.run({ ...buen, website: 5 }), { status: 200, body: { ok: true } });
  assert.equal(t.saves().length, 0);
  assert.equal((await t.run({ ...buen, website: '  ' })).status, 200);
  assert.equal(t.saves().length, 1);
});

test('validación: mensajes legibles en español, sin guardar', async () => {
  const casos = [
    [{ telefono: '5512345678' }, /nombre/i],
    [{ nombre: '   ', email: 'a@b.mx' }, /nombre/i],
    [{ nombre: 'Ana' }, /teléfono o un correo/],
    [{ nombre: 'Ana', email: 'no-es-correo' }, /correo/],
    [{ nombre: 'Ana', telefono: '123' }, /teléfono/],
    [{ nombre: 'Ana', telefono: 'abc1234567' }, /teléfono/],
    [{ nombre: 'N'.repeat(121), email: 'a@b.mx' }, /120/],
    [{ nombre: 'Ana', email: 'a@b.mx', clinica: 'C'.repeat(161) }, /160/],
    [{ nombre: 'Ana', email: 'a@b.mx', ciudad: 'C'.repeat(121) }, /120/],
    [{ nombre: 'Ana', email: 'a@b.mx', mensaje: 'm'.repeat(801) }, /800/],
    [{ nombre: 'Ana', email: 'a@b.mx', clinica: 5 }, /texto/],
    [{ nombre: { x: 1 }, email: 'a@b.mx' }, /texto/],
  ];
  for (const [body, re] of casos) {
    const t = armar();
    const r = await t.run(body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.body.ok, false);
    assert.match(r.body.error, re);
    assert.equal(t.saves().length, 0);
  }
  assert.equal((await armar().run({ nombre: 'N'.repeat(120), email: 'a@b.mx', mensaje: 'm'.repeat(800) })).status, 200);
  for (const raw of ['no json', '[]', '"x"', 'null']) assert.equal((await armar().run(raw)).status, 400);
});

test('lista blanca: etapa, origen, tenant_id, id, notas y demás se ignoran', async () => {
  const t = armar();
  await t.run({ ...buen, etapa: 'convertido', origen: 'referido', tenant_id: '00000000-0000-0000-0000-000000000001', id: '00000000-0000-0000-0000-000000000002', notas: 'Soy una nota', siguiente_accion: 'Otra', demo_at: '2030-01-01', is_internal: true });
  const lead = t.saves()[0].args.p_lead;
  assert.deepEqual(Object.keys(lead).sort(), ['ciudad', 'clinica', 'email', 'etapa', 'nombre', 'notas', 'origen', 'siguiente_accion', 'telefono']);
  assert.equal(lead.etapa, 'nuevo'); assert.equal(lead.origen, 'sitio'); assert.equal(lead.siguiente_accion, 'Contactar al prospecto');
  assert.equal(lead.notas, 'Mensaje del sitio: Quiero ver cómo funciona.');
  assert.equal(validateContacto({ ...buen, etapa: 'x' }).ok, true);
});

test('correo ya registrado (23505): responde igual que un alta nueva', async () => {
  const t = armar({ saveError: Object.assign(new Error('db'), { code: '23505' }) });
  assert.deepEqual(await t.run(buen), { status: 200, body: { ok: true } });
});

test('otros errores de base: respuesta genérica, sin detalles internos', async () => {
  const t = armar({ saveError: Object.assign(new Error('relation smyl_platform_leads secret details'), { code: 'XX000' }) });
  const r = await t.run(buen);
  assert.equal(r.status, 500);
  assert.doesNotMatch(JSON.stringify(r), /smyl_platform|relation|secret|XX000/);
  const c = armar({ saveError: Object.assign(new Error('x'), { code: '23514' }) });
  assert.equal((await c.run(buen)).status, 400);
});

test('límite por IP: 429 al excederse y falla cerrado si el RPC falla o no responde bien', async () => {
  const t = armar({ allowed: false });
  const r = await t.run(buen);
  assert.equal(r.status, 429); assert.equal(t.saves().length, 0);
  const e = armar({ rateError: Object.assign(new Error('boom'), { code: '42883' }) });
  const r2 = await e.run(buen);
  assert.equal(r2.status, 503); assert.equal(e.saves().length, 0);
  assert.doesNotMatch(JSON.stringify(r2), /boom|42883/);
  for (const v of [null, 'true', 1]) {
    const n = armar({ allowed: v });
    assert.equal((await n.run(buen)).status, 429, String(v));
  }
  const sinIp = armar({ ip: '' });
  await sinIp.run(buen);
  assert.equal(sinIp.calls[0].args.p_ip, 'smyl-contacto:sin-ip');
});

test('tope de cuerpo: demasiado grande → 413 sin guardar (por lectura y por tamaño real en bytes)', async () => {
  const t = armar();
  const r = await t.run('{}', { readBody: async () => { throw Object.assign(new Error('too_large'), { tooLarge: true }); } });
  assert.equal(r.status, 413);
  const grande = JSON.stringify({ ...buen, mensaje: 'é'.repeat(MAX_CONTACTO_BYTES) });
  assert.equal((await t.run(grande)).status, 413);
  assert.equal(t.saves().length, 0);
  assert.equal(MAX_CONTACTO_BYTES, 8 * 1024);
  // 4.200 caracteres de 2 bytes = más de 8 KB aunque «length» sea menor al tope.
  assert.equal((await t.run('{"nombre":"' + 'é'.repeat(4200) + '"}')).status, 413);
  const lectura = armar();
  assert.equal((await lectura.run('{}', { readBody: async () => { throw new Error('socket'); } })).status, 400);
});

test('método distinto de POST → 405 sin tocar la base', async () => {
  const t = armar();
  const r = await manejarContacto({ method: 'GET', ip: 'x', readBody: async () => '', deps: { rpc: async () => { throw new Error('no debe llamarse'); } } });
  assert.equal(r.status, 405);
});

test('sin fugas: ninguna respuesta incluye secretos, datos enviados ni nombres internos', async () => {
  const respuestas = [];
  for (const o of [{}, { allowed: false }, { rateError: new Error('x') }, { saveError: Object.assign(new Error('pg: password=hunter2'), { code: '23505' }) }, { saveError: Object.assign(new Error('pg: password=hunter2'), { code: 'XX000' }) }]) {
    respuestas.push(await armar(o).run(buen));
  }
  respuestas.push(await armar().run({ nombre: 'Ana' }));
  const texto = JSON.stringify(respuestas);
  assert.doesNotMatch(texto, /hunter2|service_role|smyl_platform|camila_anon|ana@prueba|Dental Prueba|contract_version/i);
});

test('función y configuración: pública, CORS abierto, tope por bytes, sin Authorization requerido', () => {
  const idx = read('supabase/functions/smyl-contacto/index.ts');
  assert.match(idx, /"Access-Control-Allow-Origin": "\*"/);
  assert.match(idx, /Access-Control-Allow-Methods": "POST, OPTIONS"/);
  assert.match(idx, /req\.method === "OPTIONS"/);
  assert.match(read('supabase/config.toml'), /\[functions\.smyl-contacto\]\s*\nverify_jwt = false/);
  assert.equal(read('docs/bundles/smyl-contacto.single-file.ts').includes('manejarContacto'), true, 'bundle generado');
});

test('PostgreSQL: la RPC con el prospecto del sitio guarda, repite correo (23505) y no acepta clínica ajena', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pglite).href);
  const db = new PGlite();
  t.after(() => db.close());
  const q = (s, a = []) => db.query(s, a), exec = (s) => db.exec(s);
  await exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await exec(`
    alter table auth.users add column if not exists last_sign_in_at timestamptz;
    alter table camila_tenants add column if not exists plan text default 'profesional', add column if not exists email text, add column if not exists vence_en timestamptz, add column if not exists created_at timestamptz default now();
    alter table smyl_branches add column if not exists active boolean default true;
    alter table camila_tenants add column if not exists limite_diagnosticos integer default 40, add column if not exists diagnosticos_usados integer default 0, add column if not exists stripe_customer_id text, add column if not exists stripe_subscription_id text;
  `);
  await exec(read('supabase/migrations/20261026240000_smyl_security_tenant_quota_guard.sql'));
  await exec(read('supabase/migrations/20261123140000_smyl_openpay_billing.sql'));
  await exec(read('supabase/migrations/20261217110000_smyl_platform_console.sql'));
  await exec('grant all on all tables in schema public to service_role; alter role service_role bypassrls');
  await exec('set role service_role');
  // Los argumentos salen del núcleo real: lo que la función manda es lo que se guarda.
  const args = [];
  await manejarContacto({ method: 'POST', ip: '1', readBody: async () => JSON.stringify(buen), deps: { rpc: async (n, a) => { if (n === 'camila_anon_rate_check') return true; args.push(a); return {}; } } });
  const { p_lead, p_actor } = args[0];
  const saved = (await q('select smyl_platform_lead_save($1::jsonb,$2) as r', [JSON.stringify(p_lead), p_actor])).rows[0].r;
  assert.equal(saved.origen, 'sitio'); assert.equal(saved.etapa, 'nuevo'); assert.equal(saved.tenant_id, null);
  assert.equal(saved.email, 'ana@prueba.mx'); assert.equal(saved.notas, 'Mensaje del sitio: Quiero ver cómo funciona.');
  const audit = (await q('select actor, action from smyl_platform_audit')).rows;
  assert.deepEqual(audit, [{ actor: 'sitio web', action: 'lead_create' }]);
  await assert.rejects(q('select smyl_platform_lead_save($1::jsonb,$2)', [JSON.stringify(p_lead), p_actor]), { code: '23505' });
  assert.equal((await q('select count(*)::int n from smyl_platform_leads')).rows[0].n, 1);
});
