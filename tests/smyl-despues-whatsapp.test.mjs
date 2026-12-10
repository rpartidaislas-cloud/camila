// Fase B: en «Después», «Recordar saldo» y «Confirmar próxima cita» abren el chat de WhatsApp con el mensaje listo (nunca envían solos).
// Pantalla real (fixture sintético) con doble de window.SmylInbox. SMYL_MUTATE=<nombre> rompe el código; la prueba debe caer.
// Mutaciones: boton_sin_chat | sin_plantilla | sin_permiso_chat | otro_canal | sin_acceso_vacio | zona_del_navegador
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const read = (f) => readFileSync(root + f, 'utf8');
const chromium = (() => { try { return require('playwright').chromium; } catch { return null; } })();
const skip = !chromium && 'Playwright no está instalado';
const FIXTURE = pathToFileURL(root + 'tests/fixtures/smyl-consulta-procedimiento-preview.html').href;

const MUTATE = process.env.SMYL_MUTATE || '';
let source = read('smyl-protocol-checklist.js');
const mutate = (from, to) => { assert.ok(source.includes(from), 'mutación no aplicable: ' + from); source = source.replace(from, to); };
const MUTATIONS = {
  // «Recordar saldo» se ofrece aunque el paciente no tenga chat vinculado.
  boton_sin_chat: () => mutate('els.waCollect.hidden = !ok;', 'els.waCollect.hidden = false;'),
  // La confirmación se prepara sin la plantilla aprobada (fuera de las 24 h no saldría).
  sin_plantilla: () => mutate("{ template: { names: ['cita_confirmada_v1'], variables: [m.name, m.clinic, m.fecha, m.hora] } }", '{}'),
  // Se busca el chat aunque el usuario no tenga acceso a Mensajes.
  sin_permiso_chat: () => mutate('typeof I.canAccess !== \'function\' || !I.canAccess() || ', ''),
  // Se toma el primer chat vinculado aunque no sea de WhatsApp.
  otro_canal: () => mutate("x && x.lana_channel === 'whatsapp' && x.lana_conversation_id", 'x && x.lana_conversation_id'),
  // Sin permiso de Mensajes se muestra «sin chat» en vez de «Sin acceso».
  sin_acceso_vacio: () => mutate("!access ? 'Sin acceso a Mensajes.' : ", ''),
  // La fecha del mensaje sale en la zona del navegador y no en la de la sucursal.
  zona_del_navegador: () => { mutate("weekday: 'long', day: 'numeric', month: 'long', timeZone: tz })", "weekday: 'long', day: 'numeric', month: 'long' })"); mutate("hour12: true, timeZone: tz })", 'hour12: true })'); }
};
if (MUTATE) { assert.ok(MUTATIONS[MUTATE], 'mutación desconocida: ' + MUTATE); MUTATIONS[MUTATE](); }

// El navegador va en UTC a propósito: la fecha del mensaje debe salir en la zona de la sucursal.
async function abrir(browser, query, access = true) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, timezoneId: 'UTC', locale: 'es-MX' }); page.setDefaultTimeout(5000);
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  if (MUTATE) await page.route('**/smyl-protocol-checklist.js', (r) => r.fulfill({ contentType: 'application/javascript', body: source }));
  await page.addInitScript((access) => {
    window.__access = access; window.__inbox = [];
    window.tenantData = { nombre: 'Clínica Demo', config: {} };
    window.SmylInbox = {
      canAccess: () => window.__access,
      collect: (id) => { window.__inbox.push(['collect', id]); return Promise.resolve(); },
      compose: (id, text, opts) => { window.__inbox.push(['compose', id, text, opts]); return Promise.resolve(true); }
    };
  }, access);
  await page.goto(FIXTURE + '?confirmado=1&auto=1&servicio=' + encodeURIComponent('Limpieza dental') + query); await page.waitForSelector('.pc-wrap');
  await page.click('[data-stage="3"]'); await page.waitForTimeout(100);
  return { page, errs };
}

test('si el fixture carga la fuente real (sin mutación) la mutación es aplicable', () => { assert.ok(source.includes('nt-wa-collect')); });

test('sin findChat del anfitrión, «Después» no muestra WhatsApp', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, '&haycita=1');
    assert.equal(await page.locator('.nt-wa:visible').count(), 0);
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('con chat y próxima cita: los dos botones abren el chat con el mensaje listo y no envían nada solos', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, '&wa=ok&haycita=1&tz=America/Mexico_City');
    await page.waitForSelector('.nt-wa-collect:visible');
    assert.match(await page.textContent('.nt-wa-note'), /tú lo revisas y lo envías/);
    assert.deepEqual(await page.evaluate(() => window.__inbox), [], 'nada se prepara sin pulsar');
    await page.click('.nt-wa-collect');
    await page.waitForFunction(() => window.__inbox.length === 1);
    assert.deepEqual(await page.evaluate(() => window.__inbox[0]), ['collect', 'conv-demo']);
    await page.click('.nt-wa-confirm');
    await page.waitForFunction(() => window.__inbox.length === 2);
    const [kind, id, text, opts] = await page.evaluate(() => window.__inbox[1]);
    assert.equal(kind, 'compose'); assert.equal(id, 'conv-demo');
    assert.equal(text, 'Hola Paciente, tu próxima cita en Clínica Demo quedó para el jueves 24 de diciembre a las 10:30 am. Si necesitas cambiarla, responde a este mensaje.');
    assert.deepEqual(opts.template.names, ['cita_confirmada_v1']);
    assert.equal(opts.template.variables[0], 'Paciente'); assert.equal(opts.template.variables[1], 'Clínica Demo');
    assert.deepEqual(opts.template.variables.slice(2), ['jueves 24 de diciembre', '10:30 am'], 'hora de la sucursal, no la del navegador (UTC)');
    assert.equal(await page.evaluate(() => window.__chatLookups), 1, 'el chat se busca una sola vez');
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('con chat pero sin próxima cita: solo «Recordar saldo»', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, '&wa=ok');
    await page.waitForSelector('.nt-wa-collect:visible');
    assert.equal(await page.locator('.nt-wa-confirm:visible').count(), 0);
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('sin chat vinculado o con error: lo dice y no ofrece botones', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    for (const [wa, re] of [['none', /Sin chat de WhatsApp vinculado/], ['error', /No pudimos revisar su chat/]]) {
      const { page, errs } = await abrir(browser, '&haycita=1&wa=' + wa);
      await page.waitForFunction((r) => new RegExp(r).test(document.querySelector('.nt-wa-note').textContent), re.source);
      assert.equal(await page.locator('.nt-wa-collect:visible, .nt-wa-confirm:visible').count(), 0, wa);
      assert.deepEqual(errs, []);
      await page.close();
    }
  } finally { await browser.close(); }
});

test('findWhatsappChat: solo con acceso a Mensajes, filtra clínica y paciente, y toma el chat de WhatsApp', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, '');
    const r = await page.evaluate(async () => {
      const calls = [];
      const rows = [{ lana_conversation_id: 'ig-1', lana_channel: 'instagram' }, { lana_conversation_id: 'wa-1', lana_channel: 'whatsapp' }];
      const chain = { select: () => chain, eq: (k, v) => { calls.push([k, v]); return chain; }, order: () => chain, limit: () => Promise.resolve({ data: rows }) };
      const keep = window.sb; window.sb = { from: (t) => { calls.push(['from', t]); return chain; } };
      const F = window.SmylProtocolChecklist.findWhatsappChat;
      const found = await F('t-1', 'p-1');
      window.SmylInbox.canAccess = () => false; const noAccess = await F('t-1', 'p-1');
      window.SmylInbox.canAccess = () => true; const noArgs = await F('', 'p-1');
      window.sb = keep;
      return { found, noAccess, noArgs, calls };
    });
    assert.equal(r.found, 'wa-1');
    assert.equal(r.noAccess, null); assert.equal(r.noArgs, null);
    assert.deepEqual(r.calls, [['from', 'camila_lana_handoffs'], ['tenant_id', 't-1'], ['patient_id', 'p-1']], 'solo consulta con acceso y con clínica y paciente');
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('sin zona de la sucursal usa America/Mexico_City (no la del navegador)', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, '&wa=ok&haycita=1');
    await page.click('.nt-wa-confirm');
    await page.waitForFunction(() => window.__inbox.length === 1);
    assert.deepEqual((await page.evaluate(() => window.__inbox[0]))[3].template.variables.slice(2), ['jueves 24 de diciembre', '10:30 am']);
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('sin acceso a Mensajes dice «Sin acceso a Mensajes.», no busca el chat y reintenta al llegar el permiso', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, '&wa=ok&haycita=1', false);
    assert.equal(await page.textContent('.nt-wa-note'), 'Sin acceso a Mensajes.');
    assert.equal(await page.locator('.nt-wa-collect:visible, .nt-wa-confirm:visible').count(), 0);
    assert.equal(await page.evaluate(() => window.__chatLookups || 0), 0, 'sin permiso no se busca');
    await page.evaluate(() => { window.__access = true; window.dispatchEvent(new CustomEvent('smyl:inbox-access', { detail: { mode: 'agent' } })); });
    await page.waitForSelector('.nt-wa-collect:visible');
    assert.equal(await page.evaluate(() => window.__chatLookups), 1);
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});
