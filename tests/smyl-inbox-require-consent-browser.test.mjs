// Fase D: el chat manda `require_consent: 'marketing'` SOLO en el envío que lo pidió (p. ej. «Pedir reseña») y el texto del servidor se ve.
// Usa el inbox real (smyl-inbox.js) con el fixture sintético; se envuelve fetch para registrar los envíos.
// Hallazgo: el motivo del rechazo no se mostraba (el diálogo se cierra antes de enviar); ahora sale en el mensaje fallido.
// SMYL_MUTATE=consent_pegado (queda pegado al siguiente envío) | sin_consent (nunca viaja) debe tumbar la prueba.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const MUTATE = process.env.SMYL_MUTATE || '';
let source = fs.readFileSync(path.join(root, 'smyl-inbox.js'), 'utf8');
const mutate = (from, to) => { assert.ok(source.includes(from), 'mutación no aplicable: ' + from); source = source.replace(from, to); };
if (MUTATE === 'consent_pegado') mutate("var preset = state.templatePreset; state.templatePreset = null;\n    var key = uuid();", "var preset = state.templatePreset; state.templatePreset = null;\n    if (preset && preset.requireConsent) state.sticky = preset; if (state.sticky) preset = state.sticky; var key = uuid();");
else if (MUTATE === 'sin_consent') mutate("extra.require_consent = 'marketing';", "void 0;");
else if (MUTATE) assert.fail('mutación desconocida: ' + MUTATE);

const server = http.createServer((req, res) => {
  const rel = decodeURIComponent(req.url.split('?')[0]);
  const file = path.resolve(root, '.' + rel);
  if (!file.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
  if (MUTATE && rel === '/smyl-inbox.js') { res.writeHead(200, { 'content-type': MIME['.js'] }); return res.end(source); }
  fs.readFile(file, (error, body) => {
    if (error) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' }); res.end(body);
  });
});
let fixture, browser, skipReason;
before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  fixture = 'http://127.0.0.1:' + server.address().port + '/tests/fixtures/smyl-inbox-stage7-preview.html?focus=1';
  try { browser = await require('playwright').chromium.launch({ executablePath: process.env.SMYL_CHROMIUM, args: ['--allow-file-access-from-files'] }); }
  catch (error) { if (process.env.SMYL_CHROMIUM) throw error; skipReason = 'Se necesita Playwright con Chromium.'; }
});
after(async () => { await browser?.close(); server.closeAllConnections?.(); await new Promise((resolve) => server.close(resolve)); });

async function abrir(t) {
  const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  t.after(() => page.close()); page.setDefaultTimeout(6500);
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(fixture); await page.waitForSelector('html[data-preview-ready="true"]');
  await page.evaluate(() => {
    window.__sends = []; window.__sendFail = null; const real = window.fetch.bind(window);
    window.fetch = function (input, init) {
      let body = {}; try { body = init && typeof init.body === 'string' ? JSON.parse(init.body) : {}; } catch (_) {}
      if (body.action === 'send' && body.type === 'template') {
        window.__sends.push(body);
        const reply = window.__sendFail
          ? [window.__sendFail, 403]
          : [{ message: { id: crypto.randomUUID(), role: 'assistant', author_type: 'team', content: 'Hola', status: 'sent', created_at: new Date().toISOString() } }, 200];
        return Promise.resolve(new Response(JSON.stringify(reply[0]), { status: reply[1], headers: { 'Content-Type': 'application/json' } }));
      }
      return real(input, init);
    };
  });
  return { page, errors };
}
const abrirPlantilla = async (page, options) => {
  await page.evaluate((o) => window.SmylInbox.sendTemplate('c-preview', o), options);
  await page.waitForSelector('[data-template-dialog][open]');
};
const enviar = async (page) => { await page.locator('[data-template-dialog][open] button[type="submit"]').click(); await page.waitForFunction(() => !document.querySelector('[data-template-dialog][open]')); };

test('require_consent viaja solo en el envío que lo pidió y no se queda para el siguiente', async (t) => {
  if (!browser) return t.skip(skipReason);
  const { page, errors } = await abrir(t);
  const base = { preferred: ['recordatorio_valoracion'], variables: ['Ana', 'Clínica Demo'] };
  // 1) Con requireConsent: viaja.
  await abrirPlantilla(page, Object.assign({ requireConsent: 'marketing' }, base)); await enviar(page);
  await page.waitForFunction(() => window.__sends.length === 1);
  let sent = await page.evaluate(() => window.__sends[0]);
  assert.equal(sent.require_consent, 'marketing'); assert.equal(sent.template_id, 't1'); assert.deepEqual(sent.template_variables, ['Ana', 'Clínica Demo']);
  // 2) Se pidió, se canceló y se abrió otra vez sin pedirlo: no queda pegado.
  await abrirPlantilla(page, Object.assign({ requireConsent: 'marketing' }, base));
  await page.locator('[data-template-dialog][open] [data-template-cancel]').click();
  await abrirPlantilla(page, base); await enviar(page);
  await page.waitForFunction(() => window.__sends.length === 2);
  sent = await page.evaluate(() => window.__sends[1]);
  assert.equal(Object.hasOwn(sent, 'require_consent'), false, 'el siguiente envío no hereda la exigencia');
  // 3) Un envío normal posterior tampoco la lleva.
  await abrirPlantilla(page, base); await enviar(page);
  await page.waitForFunction(() => window.__sends.length === 3);
  assert.equal(Object.hasOwn(await page.evaluate(() => window.__sends[2]), 'require_consent'), false);
  // 4) Un valor distinto de 'marketing' no viaja.
  await abrirPlantilla(page, Object.assign({ requireConsent: 'otro' }, base)); await enviar(page);
  await page.waitForFunction(() => window.__sends.length === 4);
  assert.equal(Object.hasOwn(await page.evaluate(() => window.__sends[3]), 'require_consent'), false);
  assert.deepEqual(errors, []);
});

test('si el servidor rechaza por falta de permiso, el texto se ve en el chat y no queda como «dudoso»', async (t) => {
  if (!browser) return t.skip(skipReason);
  const { page, errors } = await abrir(t);
  const texto = 'El paciente retiró su permiso para recibir promociones.';
  await page.evaluate((m) => { window.__sendFail = { error: m, code: 'marketing_revoked' }; }, texto);
  await abrirPlantilla(page, { preferred: ['recordatorio_valoracion'], variables: ['Ana', 'Clínica Demo'], requireConsent: 'marketing' }); await enviar(page);
  await page.waitForFunction((m) => document.body.textContent.includes(m), texto);
  const why = page.locator('.smyl-inbox-message.has-error .smyl-inbox-message-blocked');
  assert.equal(await why.count(), 1);
  assert.equal(await why.textContent(), texto); assert.equal(await why.getAttribute('role'), 'alert');
  assert.equal(await page.locator('.smyl-inbox-message.has-error .smyl-inbox-message-status').textContent(), 'No se envió', 'queda como «No se envió», no como «Estado por confirmar»');
  assert.deepEqual(errors, []);
});

test('estático: el servidor responde con códigos marketing_* y el cliente no los trata como envío dudoso', () => {
  const src = fs.readFileSync(path.join(root, 'smyl-inbox.js'), 'utf8');
  assert.match(src, /\^marketing_/);
  assert.match(src, /node\('p', '', item\.error \|\| item\.content\)/);
});
