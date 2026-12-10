// Fase B: en «Después», «Recordar saldo» y «Confirmar próxima cita» abren el chat de WhatsApp con el mensaje listo (nunca envían solos).
// Pantalla real (fixture sintético) con doble de window.SmylInbox. SMYL_MUTATE=<nombre> rompe el código; la prueba debe caer.
// Fase D: «Pedir reseña» (solo con permiso de promociones) y «Cotizar».
// Mutaciones: boton_sin_chat | sin_plantilla | sin_permiso_chat | otro_canal | sin_acceso_vacio | zona_del_navegador |
//             resena_sin_permiso | sin_require_consent | cotizar_siempre | permiso_sin_chat | rpc_sin_marketing_granted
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
  // «Pedir reseña» sale aunque el paciente no haya dado permiso de promociones.
  resena_sin_permiso: () => mutate("els.waReview.hidden = !(mkOn && mk.value === 'granted');", 'els.waReview.hidden = !ok;'),
  // El envío ya no le pide al servidor que compruebe el permiso de promociones.
  sin_require_consent: () => mutate("requireConsent: 'marketing', ", ''),
  // «Cotizar» aparece aunque el anfitrión no sepa cotizar.
  cotizar_siempre: () => mutate("if (typeof c.onOpenPlan === 'function' || typeof c.onQuote === 'function') rows.append(planRow());", 'rows.append(planRow());'),
  // El permiso de promociones se lee aunque no haya chat o no haya acceso.
  permiso_sin_chat: () => mutate('if (ok) loadMarketing();', 'loadMarketing();'),
  // Si falta la clave marketing se toma por concedido.
  rpc_sin_marketing_granted: () => mutate("if (!m) return 'unknown';", "if (!m) return 'granted';"),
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
      compose: (id, text, opts) => { window.__inbox.push(['compose', id, text, opts]); return Promise.resolve(true); },
      sendTemplate: (id, opts) => { window.__inbox.push(['sendTemplate', id, opts]); return Promise.resolve(); }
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

// ---------- Fase D: «Pedir reseña» y «Cotizar» ----------
test('«Pedir reseña» solo aparece con chat, acceso y permiso de promociones concedido', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    for (const [mk, visible] of [['granted', 1], ['revoked', 0], ['unknown', 0], ['error', 0], ['null', 0]]) {
      const { page, errs } = await abrir(browser, '&wa=ok&mk=' + mk);
      await page.waitForFunction(() => window.__mkReads === 1);
      await page.waitForTimeout(50);
      assert.equal(await page.locator('.nt-wa-review:visible').count(), visible, mk);
      assert.deepEqual(errs, []);
      await page.close();
    }
    // Sin chat: no se lee el permiso ni se ofrece.
    const none = await abrir(browser, '&wa=none&mk=granted');
    await none.page.waitForTimeout(150);
    assert.equal(await none.page.locator('.nt-wa-review:visible').count(), 0);
    assert.equal(await none.page.evaluate(() => window.__mkReads || 0), 0, 'sin chat no se lee el permiso');
    // Sin que el anfitrión pase marketingConsent: nunca hay botón ni aviso de reseña.
    const nohost = await abrir(browser, '&wa=ok');
    await nohost.page.waitForSelector('.nt-wa-collect:visible');
    assert.equal(await nohost.page.locator('.nt-wa-review:visible, .nt-wa-mk:visible').count(), 0);
  } finally { await browser.close(); }
});

test('«Pedir reseña» llama a Mensajes con la plantilla de reseña, [nombre, clínica] y requireConsent «marketing»', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, '&wa=ok&mk=granted');
    await page.waitForSelector('.nt-wa-review:visible');
    assert.deepEqual(await page.evaluate(() => window.__inbox), [], 'nada se prepara sin pulsar');
    assert.equal(await page.textContent('.nt-wa-review'), 'Pedir reseña');
    await page.click('.nt-wa-review');
    await page.waitForFunction(() => window.__inbox.length === 1);
    const [kind, id, opts] = await page.evaluate(() => window.__inbox[0]);
    assert.equal(kind, 'sendTemplate'); assert.equal(id, 'conv-demo');
    assert.deepEqual(opts.preferred, ['solicitud_resena_v1']);
    assert.deepEqual(opts.variables, ['Paciente', 'Clínica Demo']);
    assert.equal(opts.requireConsent, 'marketing');
    assert.equal(opts.missingText, 'No hay una plantilla de reseña aprobada todavía. Solicítala en Mensajería → Plantillas.');
    assert.equal(await page.evaluate(() => window.__mkReads), 1, 'el permiso se lee una sola vez por tarjeta');
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('sin permiso de promociones la fila lo explica (revocado, sin registrar, no se pudo leer)', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    for (const [mk, re] of [['revoked', /^Reseña: el paciente no acepta promociones\.$/], ['unknown', /^Reseña: falta su permiso para promociones \(regístralo en Privacidad\)\.$/], ['error', /^Reseña: no pudimos revisar su permiso para promociones\.$/], ['null', /^Reseña: no pudimos revisar/], ['noaccess', /^Reseña: sin acceso a la privacidad del paciente\.$/]]) {
      const { page, errs } = await abrir(browser, '&wa=ok&mk=' + mk);
      await page.waitForSelector('.nt-wa-mk:visible');
      assert.match(await page.textContent('.nt-wa-mk'), re, mk);
      assert.match(await page.textContent('.nt-wa-note'), /tú lo revisas y lo envías/, 'la nota del chat no se pisa');
      assert.deepEqual(errs, []);
      await page.close();
    }
    const ok = await abrir(browser, '&wa=ok&mk=granted');
    await ok.page.waitForSelector('.nt-wa-review:visible');
    assert.equal(await ok.page.locator('.nt-wa-mk:visible').count(), 0, 'con permiso no hay aviso');
  } finally { await browser.close(); }
});

test('sin acceso a Mensajes no se lee el permiso de promociones', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, '&wa=ok&mk=granted', false);
    await page.waitForTimeout(150);
    assert.equal(await page.textContent('.nt-wa-note'), 'Sin acceso a Mensajes.');
    assert.equal(await page.evaluate(() => window.__mkReads || 0), 0);
    assert.equal(await page.locator('.nt-wa-review:visible, .nt-wa-mk:visible').count(), 0);
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('«Cotizar» llama al anfitrión; sin callback no aparece; con y sin «Abrir plan» comparten la fila', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const a = await abrir(browser, '&cotizar=1');
    await a.page.waitForSelector('.nt-quote:visible');
    assert.equal(await a.page.locator('.nt-plan-open').count(), 0, 'sin onOpenPlan solo está «Cotizar»');
    assert.equal(await a.page.evaluate(() => window.__quote || 0), 0);
    await a.page.click('.nt-quote');
    assert.equal(await a.page.evaluate(() => window.__quote), 1);
    assert.deepEqual(a.errs, []);
    const b = await abrir(browser, '&cotizar=1&plan=1');
    await b.page.waitForSelector('.nt-plan-open:visible'); await b.page.waitForSelector('.nt-quote:visible');
    assert.equal(await b.page.locator('.nt-plan .nt-quote').count(), 1);
    const c = await abrir(browser, '&plan=1');
    await c.page.waitForSelector('.nt-plan-open:visible');
    assert.equal(await c.page.locator('.nt-quote').count(), 0);
    const d = await abrir(browser, '');
    assert.equal(await d.page.locator('.nt-quote, .nt-plan').count(), 0, 'sin ninguno de los dos callbacks no hay fila');
  } finally { await browser.close(); }
});

test('readMarketingConsent: lee la RPC del paciente y devuelve el estado; sin permiso (42501) → noaccess; otro error, sin RPC o sin la clave marketing → null', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, '');
    const r = await page.evaluate(async () => {
      const R = window.SmylProtocolChecklist.readMarketingConsent, calls = [], keep = window.sb, out = {};
      const mk = (resp) => ({ rpc: (n, a) => { calls.push([n, a]); return resp instanceof Error ? Promise.reject(resp) : Promise.resolve(resp); } });
      window.sb = mk({ data: { marketing: { state: 'granted' }, whatsapp: { state: 'revoked' } } }); out.granted = await R('p-1');
      window.sb = mk({ data: { marketing: { state: 'revoked' } } }); out.revoked = await R('p-1');
      window.sb = mk({ data: { marketing: { state: 'unknown' } } }); out.unknown = await R('p-1');
      window.sb = mk({ data: null, error: { code: '42501' } }); out.noaccess = await R('p-1');
      window.sb = mk({ data: null, error: { code: '500', message: 'boom' } }); out.error = await R('p-1');
      window.sb = mk(new Error('red')); out.rejected = await R('p-1');
      window.sb = mk({ data: { whatsapp: { state: 'granted' } } }); out.sinClave = await R('p-1');
      window.sb = mk({ data: { marketing: { state: 'raro' } } }); out.raro = await R('p-1');
      window.sb = {}; out.sinRpc = await R('p-1');
      window.sb = mk({ data: { marketing: { state: 'granted' } } }); out.sinPaciente = await R('');
      window.sb = keep; out.calls = calls; return out;
    });
    assert.equal(r.granted, 'granted'); assert.equal(r.revoked, 'revoked'); assert.equal(r.unknown, 'unknown');
    assert.equal(r.noaccess, 'noaccess'); assert.equal(r.error, null); assert.equal(r.rejected, null); assert.equal(r.sinRpc, null); assert.equal(r.sinPaciente, null);
    assert.equal(r.sinClave, null, 'sin la clave no se dice «falta su permiso»'); assert.equal(r.raro, 'unknown');
    assert.deepEqual(r.calls[0], ['smyl_patient_privacy_status', { p_patient_id: 'p-1' }]);
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});
