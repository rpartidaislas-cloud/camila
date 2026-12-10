// Página «Descripción de radiografías con IA (piloto)» en Chromium real. Imagen 100 % sintética; la función remota se simula. Se omite sin Playwright.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
let browser = null, server = null, base = '', reason = '', pngBuffer = null, masks = {};

before(async () => {
  try {
    const { chromium } = require('playwright');
    browser = await chromium.launch(process.env.SMYL_CHROMIUM ? { executablePath: process.env.SMYL_CHROMIUM } : {});
  } catch (error) { reason = 'Playwright o Chromium no disponibles: ' + String(error.message).split('\n')[0]; return; }
  server = http.createServer((req, res) => {
    const file = path.join(root, decodeURIComponent(req.url.split('?')[0]));
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }); fs.createReadStream(file).pipe(res);
  }).listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
  const page = await browser.newPage();
  const dataUrl = await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 1200; c.height = 600; const x = c.getContext('2d');
    x.fillStyle = '#3c3c3c'; x.fillRect(0, 0, 1200, 600); x.fillStyle = '#c8c8c8';
    for (let i = 0; i < 12; i++) { x.beginPath(); x.ellipse(130 + i * 85, 300, 28, 70, 0, 0, Math.PI * 2); x.fill(); }
    return c.toDataURL('image/png');
  });
  pngBuffer = Buffer.from(dataUrl.split(',')[1], 'base64');
  // Máscaras sintéticas (PNG base64, blanco sobre transparente) del mismo tamaño que la imagen enviada (1200 × 600).
  masks = await page.evaluate(() => {
    const mk = (draw) => { const c = document.createElement('canvas'); c.width = 1200; c.height = 600; const x = c.getContext('2d'); x.fillStyle = '#fff'; draw(x); return c.toDataURL('image/png').split(',')[1]; };
    const ell = (cx) => mk((x) => { x.beginPath(); x.ellipse(cx, 300, 28, 70, 0, 0, Math.PI * 2); x.fill(); });
    return { a: ell(215), b: ell(385), c: ell(555), huge: mk((x) => x.fillRect(0, 0, 1200, 600)), tiny: mk((x) => x.fillRect(10, 10, 4, 4)), empty: mk(() => {}) };
  });
  await page.close();
});
after(async () => { if (browser) await browser.close(); if (server) server.close(); });

const CORS_OK = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info', 'access-control-allow-methods': 'POST, OPTIONS' };
const SESSION = { access_token: 'token-de-prueba', refresh_token: 'r', token_type: 'bearer', expires_in: 3600, user: { id: 'u1', aud: 'authenticated' } };
const PILOT_OUT = { ok: true, schema: 1, modality: 'panoramica', imageQuality: 'limited', qualityNote: 'Contraste bajo.', observations: [{ id: 'r1', location: '36', seen: 'Radiolucidez aparente <b>x</b> entre 36 y 37.', toConfirm: 'Revisar en la imagen original.' }, { id: 'r2', location: 'región posterior', seen: 'Zona no valorable por superposición.', toConfirm: 'Revisar la imagen original.' }], limitations: ['Imagen de prueba reducida.'], notice: 'x', pilot: true };

async function open(width = 1440, withSession = true) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage();
  const external = [], errors = [];
  page.on('request', (r) => { if (!r.url().startsWith(base) && !r.url().startsWith('blob:') && !r.url().startsWith('data:')) external.push(r.url()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/descripcion-radiografia.html`);
  if (withSession) await page.evaluate((s) => localStorage.setItem('sb-rpxshsiwoxdbuevjjpfw-auth-token', JSON.stringify({ ...s, expires_at: Math.floor(Date.now() / 1000) + 3600 })), SESSION);
  return { context, page, external, errors };
}
async function route(page, calls, reply) {
  await page.route('**/functions/v1/radiograph-specialist-pilot', async (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS_OK });
    calls.push({ auth: r.request().headers().authorization, body: JSON.parse(r.request().postData()) });
    const x = reply(calls.length);
    return r.fulfill({ status: x.status || 200, contentType: 'application/json', headers: CORS_OK, body: JSON.stringify(x.body) });
  });
}
async function load(page) { await page.setInputFiles('#file', { name: 'caso-real-nombre-paciente.png', mimeType: 'image/png', buffer: pngBuffer }); await page.waitForFunction(() => /Imagen lista/.test(document.getElementById('picked').textContent)); }
async function samRoute(page, calls, { list = ['a', 'b', 'c'], failStart = null, finalStatus = 'succeeded', hold = false } = {}) {
  await page.addInitScript(() => { const st = window.setTimeout; window.setTimeout = (f, ms, ...a) => st(f, ms === 2500 ? 15 : ms, ...a); });
  let polls = 0;
  await page.route('**/functions/v1/radiograph-sam-lab', async (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS_OK });
    const body = JSON.parse(r.request().postData()); calls.push(body);
    const send = (status, b) => r.fulfill({ status, contentType: 'application/json', headers: CORS_OK, body: JSON.stringify(b) });
    if (body.action === 'start') return failStart ? send(failStart, { error: 'RAW_SAM <b>x</b> trace' }) : send(200, { predictionId: 'p1', ticket: 't1', version: 'v' });
    if (body.action === 'cancel') return send(200, { ok: true });
    polls++;
    if (hold || polls < 2) return send(200, { status: 'processing', raw: '<b>x</b>' });
    if (finalStatus !== 'succeeded') return send(200, { status: finalStatus, error: 'RAW_SAM_FAIL' });
    return send(200, { status: 'succeeded', masks: list.map((k) => ({ png: masks[k] })) });
  });
}
const run = async (page) => { await page.click('#start'); await page.waitForFunction(() => !document.getElementById('start').disabled); };
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);

test('explica qué falta, exige imagen y las dos casillas, envía un JPEG reducido y muestra el texto del servidor literal', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page, external, errors } = await open();
  const calls = []; await route(page, calls, () => ({ body: PILOT_OUT }));
  try {
    assert.match(await page.locator('#hint').textContent(), /Falta: elegir una imagen; confirmar que es una imagen de prueba; confirmar que entiendes/);
    assert.equal(await page.locator('#start').isVisible(), false, 'sin imagen el botón de analizar no se ve');
    await page.evaluate(() => document.getElementById('start').click()); assert.match(await page.locator('#msg').textContent(), /Antes de describir: elegir una imagen/); assert.equal(calls.length, 0);
    await load(page);
    await page.click('#start'); assert.equal(calls.length, 0, 'sin casillas no se envía');
    await page.check('#test'); await page.click('#start'); assert.equal(calls.length, 0, 'con una sola casilla no se envía');
    assert.match(await page.locator('#hint').textContent(), /confirmar que entiendes/);
    assert.equal(await page.locator('#privacy-pill').getAttribute('class'), 'pill');
    await page.uncheck('#test'); await page.check('#external'); await page.click('#start'); assert.equal(calls.length, 0, 'tampoco con la otra sola');
    await page.check('#test'); await page.check('input[name=modality][value=periapical]');
    assert.equal((await page.locator('#hint').textContent()).trim(), 'Listo');
    assert.deepEqual(await page.locator('#kind .seg').allTextContents(), ['Panorámica', 'Periapical', 'Aleta de mordida']);
    assert.equal(await page.locator('#kind').getAttribute('role'), 'radiogroup');
    await page.click('#start');
    await page.waitForFunction(() => document.querySelectorAll('#list li').length === 2);
    assert.equal(calls[0].auth, 'Bearer token-de-prueba');
    assert.deepEqual(Object.keys(calls[0].body).sort(), ['imageBase64', 'mime', 'modality', 'testImageConfirmed']);
    assert.deepEqual([calls[0].body.modality, calls[0].body.mime, calls[0].body.testImageConfirmed], ['periapical', 'image/jpeg', true]);
    const bytes = Buffer.from(calls[0].body.imageBase64, 'base64'); assert.deepEqual([...bytes.subarray(0, 3)], [0xff, 0xd8, 0xff]);
    assert.ok(!JSON.stringify(calls[0].body).includes('caso-real-nombre-paciente'));
    assert.match(await page.locator('#quality').textContent(), /limitada\. Contraste bajo/);
    const first = await page.locator('#list li').first().textContent();
    assert.match(first, /36/); assert.match(first, /Qué se ve:.*<b>x<\/b>.*Qué revisar tú:/);
    assert.equal(await page.locator('#list b:text-is("x")').count(), 0, 'nada del servidor se interpreta como HTML');
    assert.match(await page.locator('#limits').textContent(), /Imagen de prueba reducida/);
    assert.match(await page.locator('#privacy-pill').getAttribute('class'), /sent/);
    assert.equal(await page.locator('#privacy-text').textContent(), 'Esta sesión envió una imagen a un servicio externo (Claude · Anthropic)');
    assert.ok(external.length > 0 && external.every((u) => u.endsWith('/functions/v1/radiograph-specialist-pilot')), 'la única salida es la función del piloto (simulada)');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('estados de cada punto, glosario con solo los términos presentes, máximo 5 de N y reinicio al analizar otra imagen', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page, errors } = await open();
  const calls = []; let mode = 'base';
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ id: 's' + (i + 1), location: 'zona ' + (i + 1), seen: 'Trazo <b>x</b> en la región ' + (i + 1) + '.', toConfirm: 'Revisar en la imagen original.' }));
  await route(page, calls, () => ({ body: { base: PILOT_OUT, plain: { ...PILOT_OUT, observations: mk(2), limitations: [] }, seven: { ...PILOT_OUT, qualityNote: '', observations: mk(7), limitations: [] },
    gloss: { ...PILOT_OUT, qualityNote: '', observations: [{ id: 'g1', location: 'Región periapical del 46', seen: 'Zona RADIOLÚCIDA junto a la cresta ósea y el ápice.', toConfirm: 'Zona valorable junto a la lámina dura.' }], limitations: ['Sínfisis y cóndilo parcialmente fuera de cuadro.'] } }[mode] }));
  try {
    const go = async (m) => { mode = m; if (await page.locator('#out').isVisible()) await page.click('#again'); await load(page); await page.check('#test'); await page.check('#external'); await run(page); await page.waitForSelector('#out:not([hidden])'); };
    await go('base');
    const li = page.locator('#list li'), st = (i) => li.nth(i).locator('[data-spec-state]'), rev = (i) => li.nth(i).getByRole('button', { name: 'Ya la revisé' }), dis = (i) => li.nth(i).getByRole('button', { name: 'Descartar' });
    assert.equal(await st(0).textContent(), 'Pendiente');
    assert.deepEqual([await rev(0).getAttribute('aria-pressed'), await dis(0).getAttribute('aria-pressed')], ['false', 'false']);
    await rev(0).click(); assert.equal(await st(0).textContent(), 'Marcada como revisada'); assert.equal(await rev(0).getAttribute('aria-pressed'), 'true');
    await dis(0).click(); assert.equal(await st(0).textContent(), 'Marcada como descartada'); assert.deepEqual([await rev(0).getAttribute('aria-pressed'), await dis(0).getAttribute('aria-pressed')], ['false', 'true']);
    assert.equal(await li.nth(0).isVisible(), true); assert.notEqual(await li.nth(0).evaluate((e) => getComputedStyle(e).opacity), '1', 'descartada se atenúa');
    await dis(0).click(); assert.equal(await st(0).textContent(), 'Pendiente'); assert.equal(await st(1).textContent(), 'Pendiente');
    assert.match(await page.locator('#extra').textContent(), /Estas marcas son solo para tu revisión en pantalla: no se guardan/);
    assert.equal(await page.locator('#glossary summary').textContent(), '¿Qué significan estas palabras?');
    const g = await page.locator('#glossary details').textContent();
    assert.match(g, /Radiolúcida \/ radiolucidez.*zona más oscura/s); assert.match(g, /Valorable/); assert.match(g, /superposición/);
    assert.doesNotMatch(g, /Periapical|Cresta|Sínfisis|Cóndilo|Interproximal|Radiopaca/);
    await rev(0).click(); await go('base'); assert.equal(await st(0).textContent(), 'Pendiente', 'las marcas no persisten');
    await go('plain'); assert.equal(await page.locator('#glossary details').count(), 0); assert.equal(await li.count(), 2);
    await go('seven'); assert.equal(await li.count(), 5);
    assert.match(await page.locator('#extra').textContent(), /Se muestran 5 de 7 puntos; los otros 2 no aparecen aquí y no se revisaron/);
    assert.equal(await page.locator('#list').getByText('zona 6').count(), 0);
    await go('gloss');
    const g2 = await page.locator('#glossary details').textContent();
    for (const w of ['Radiolúcida', 'Cresta ósea', 'Ápice / apical', 'Periapical', 'Lámina dura', 'Sínfisis', 'Cóndilo', 'Valorable']) assert.ok(g2.includes(w), w);
    assert.doesNotMatch(g2, /Interproximal|Plano oclusal|Conducto/);
    // Analizar otra imagen: limpia todo.
    await page.click('#again');
    assert.equal(await page.locator('#out').isVisible(), false);
    assert.equal(await page.locator('#test').isChecked(), false); assert.equal(await page.locator('#external').isChecked(), false);
    assert.match(await page.locator('#hint').textContent(), /Falta: elegir una imagen/); assert.equal(await page.locator('#list li').count(), 0);
    assert.equal(await page.locator('#msg').textContent(), '');
    assert.match(await page.locator('#privacy-pill').getAttribute('class'), /sent/, 'la franja de envío sigue: la sesión ya envió una imagen');
    const before = calls.length; await page.evaluate(() => document.getElementById('start').click()); assert.equal(calls.length, before, 'tras reiniciar no se envía nada');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('la imagen queda visible junto a la descripción y se puede ampliar', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page } = await open();
  const calls = []; await route(page, calls, () => ({ body: PILOT_OUT }));
  try {
    await load(page); await page.check('#test'); await page.check('#external'); await run(page); await page.waitForSelector('#out:not([hidden])');
    const img = await page.locator('#result-img').boundingBox(), list = await page.locator('#list').boundingBox();
    assert.ok(img.width > 200 && img.height > 50 && img.x + img.width <= list.x + 1, 'escritorio: imagen a la izquierda de la descripción');
    assert.ok(Math.abs(img.y - list.y) < 600);
    await page.setViewportSize({ width: 390, height: 900 });
    const i2 = await page.locator('#result-img').boundingBox(), l2 = await page.locator('#list').boundingBox();
    assert.ok(i2.y + i2.height <= l2.y + 1 && i2.width > 300, 'celular: imagen arriba, descripción abajo');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.click('#zoom'); assert.match(await page.locator('#figure').getAttribute('class'), /big/);
    const big = await page.locator('#result-img').boundingBox(); assert.ok(big.width > 1000, 'ampliada');
    await page.keyboard.press('Escape'); assert.doesNotMatch(await page.locator('#figure').getAttribute('class'), /big/);
  } finally { await context.close(); }
});

test('sin desbordes a 1440, 820, 390 y 320 px; controles grandes y texto de 16 px', async (t) => {
  if (!browser) return t.skip(reason);
  const calls = [];
  for (const width of [1440, 820, 390, 320]) {
    const { context, page } = await open(width);
    await route(page, calls, () => ({ body: { ...PILOT_OUT, observations: Array.from({ length: 5 }, (_, i) => ({ id: 'a' + i, location: 'Región periapical muy_larga_sin_espacios_' + 'x'.repeat(60), seen: 'Texto '.repeat(40) + '<b>x</b>', toConfirm: 'Revisar.' })) } }));
    try {
      assert.equal(await overflow(page), false, 'sin imagen a ' + width);
      await load(page); assert.equal(await overflow(page), false, 'con imagen a ' + width);
       await page.check('#test'); await page.check('#external'); await run(page); await page.waitForSelector('#out:not([hidden])');
      assert.equal(await overflow(page), false, 'con resultado a ' + width);
      const small = await page.evaluate(() => [...document.querySelectorAll('button,select,.check,.seg,summary')].filter((e) => e.offsetParent).filter((e) => e.getBoundingClientRect().height < 44).length);
      assert.equal(small, 0, 'controles bajos a ' + width);
      assert.equal(await page.evaluate(() => getComputedStyle(document.body).fontSize), '16px');
    } finally { await context.close(); }
  }
});

test('errores del servidor se explican en lenguaje humano sin texto crudo; solo cuenta como «enviada» lo que pudo salir', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page, errors } = await open();
  const calls = []; let mode = 'x';
  await route(page, calls, () => ({ 403: { status: 403, body: { error: 'RAW_403 stack trace pg_error' } }, 429: { status: 429, body: { error: 'RAW_429 limit' } }, 503: { status: 503, body: { error: 'RAW_503' } }, 500: { status: 500, body: { error: 'RAW_500 Internal at line 42' } },
    rejected: { body: { ok: false, code: 'output_rejected', message: 'RAW_MSG', category: 'normalidad', token: 'sano' } }, bad: { body: { ok: true, observations: 'x' } } }[mode]));
  try {
    await load(page); await page.check('#test'); await page.check('#external');
    const go = async (m) => { mode = m; await page.check('#test'); await page.check('#external'); await run(page); };
    const msg = () => page.locator('#msg').textContent(), cls = () => page.locator('#privacy-pill').getAttribute('class');
    await go('403'); assert.match(await msg(), /no tiene acceso al piloto/); assert.match(await cls(), /sent/, '403: la imagen sí llegó al servidor de SMYL'); assert.match(await page.locator('#privacy-text').textContent(), /se envió al servidor de SMYL y fue rechazada antes de salir hacia servicios externos/);
    await go('503'); assert.match(await msg(), /no está disponible por ahora/); assert.match(await cls(), /sent/);
    assert.equal(await page.locator('#out').isVisible(), false);
    await go('429'); assert.match(await msg(), /ocupado o se alcanzó el límite por hora/); assert.match(await cls(), /sent/, '429 es ambiguo: se marca por prudencia');
    await page.evaluate(() => document.getElementById('privacy-pill').classList.remove('sent'));
    await go('500'); assert.match(await msg(), /No se pudo completar el análisis/);
    await page.evaluate(() => document.getElementById('privacy-pill').classList.remove('sent'));
    await go('rejected'); assert.match(await msg(), /no pasó las reglas de lenguaje del piloto y no se muestra/); assert.equal(await page.locator('#out').isVisible(), false); assert.match(await cls(), /sent/);
    await go('bad'); assert.match(await msg(), /formato esperado/); assert.equal(await page.locator('#out').isVisible(), false);
    const all = await page.evaluate(() => document.body.innerText); assert.doesNotMatch(all, /RAW_|stack trace|Internal|normalidad|sano/);
    assert.equal(await page.locator('#start').isDisabled(), false, 'se puede reintentar'); assert.equal(calls.length, 6); assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('sin sesión no se envía nada y se pide iniciar sesión', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page } = await open(1440, false);
  const calls = []; await route(page, calls, () => ({ body: PILOT_OUT }));
  try {
    await load(page); await page.check('#test'); await page.check('#external'); await run(page);
    assert.match(await page.locator('#msg').textContent(), /Inicia sesión en SMYL/); assert.equal(calls.length, 0); assert.equal(await page.locator('#privacy-pill').getAttribute('class'), 'pill');
  } finally { await context.close(); }
});

test('textos fijos y código: sin almacenamiento, sin innerHTML, sin lenguaje de diagnóstico ni cumplimiento', async () => {
  const html = fs.readFileSync(path.join(root, 'descripcion-radiografia.html'), 'utf8'), js = fs.readFileSync(path.join(root, 'descripcion-radiografia.js'), 'utf8');
  assert.match(html, /noindex/); assert.match(html, /object-src 'none'/); assert.match(html, /connect-src 'self' https:\/\/rpxshsiwoxdbuevjjpfw\.supabase\.co;/);
  assert.match(html, /Solo imágenes de prueba\.<\/strong> Esta herramienta describe lo que se ve en la imagen y propone puntos para que los revises tú\. No diagnostica, no genera informe y no sustituye tu criterio\. Piloto sin aprobación clínica ni regulatoria: no lo uses con imágenes de pacientes ni para decisiones clínicas\./);
  assert.doesNotMatch(js, /localStorage|sessionStorage|indexedDB|XMLHttpRequest|sendBeacon|innerHTML/);
  assert.equal((js.match(/fetch\(/g) || []).length, 1, 'una sola salida de red'); assert.match(js, /radiograph-specialist-pilot/); assert.match(js, /radiograph-sam-lab/);
  assert.doesNotMatch(js, /huggingface|new Worker|Worker\(|wasm|onnx|transformers/i, 'sin motor SAM local');
  assert.match(html, /segmentacion-rx-core\.js\?v=3/); assert.match(html, /descripcion-radiografia\.js\?v=4/);
  assert.match(html, /<input type="checkbox" id="sam"><span>Dibujar también contornos automáticos con SAM 3 \(la imagen se envía además a otro servicio externo: Replicate\)<\/span>/);
  assert.doesNotMatch(html, /id="sam"[^>]*checked/);
  assert.match(html, /connect-src 'self' https:\/\/rpxshsiwoxdbuevjjpfw\.supabase\.co; img-src 'self' data: blob:;/);
  const fixed = (html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->|<meta[^>]*>/g, ' ') + ' ' + (js.match(/'[^']{12,}'/g) || []).join(' ')).replace(/<[^>]+>/g, ' ');
  assert.doesNotMatch(fixed.replace(/ni un diagnóstico/g, ' '), /\bNOM\b|cumple la norma|certificad|diagnóstico|pronóstico|urgente|tratamiento|\bnormal(idad)?\b|\bsano\b/i);
});

test('tras enviar se desmarcan las casillas y el resultado lleva su aviso propio', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page } = await open();
  const calls = []; await route(page, calls, () => ({ body: PILOT_OUT }));
  try {
    await load(page); await page.check('#test'); await page.check('#external'); await run(page);
    await page.waitForSelector('#out:not([hidden])');
    assert.equal(await page.locator('#test').isChecked(), false); assert.equal(await page.locator('#external').isChecked(), false);
    assert.match(await page.locator('#out-notice').textContent(), /Resultado automático de una imagen de prueba\. No es un informe ni un diagnóstico; confírmalo tú en la imagen original\./);
    assert.equal(await page.locator('#out-notice').isVisible(), true);
    await page.click('#zoom'); assert.match(await page.locator('#zoom-hint').textContent(), /^Imagen de prueba\. No es un informe ni un diagnóstico\. Toca la imagen para cerrarla\.$/);
    assert.match(await page.locator('summary', { hasText: 'Límites de esta descripción' }).textContent(), /descripción/);
  } finally { await context.close(); }
});

const SAM_COUNT = /^SAM dibujó (\d+) contornos? candidatos?\. No es un conteo de piezas: no numeran ni identifican dientes, pueden dejar dientes fuera o incluir otras zonas, y una zona sin contorno no significa que falte una pieza\. Revísalos en la imagen\.$/;
const goSam = async (page) => { await page.check('#test'); await page.check('#external'); await page.check('#sam'); await page.click('#start'); await page.waitForFunction(() => !document.getElementById('start').disabled, null, { timeout: 15000 }); };

test('sin la tercera casilla no se llama a SAM y la página se comporta como antes', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page, external, errors } = await open();
  const calls = [], sam = []; await route(page, calls, () => ({ body: PILOT_OUT })); await samRoute(page, sam);
  try {
    await load(page);
    assert.equal(await page.locator('#sam').isChecked(), false, 'desmarcada por omisión');
    assert.equal((await page.locator('#start').textContent()).trim(), 'Describir con IA');
    await page.check('#test'); await page.check('#external'); assert.equal((await page.locator('#hint').textContent()).trim(), 'Listo', 'la tercera casilla no es obligatoria');
    await run(page); await page.waitForSelector('#out:not([hidden])');
    assert.equal(sam.length, 0); assert.equal(calls.length, 1);
    assert.equal(await page.locator('#sam-block').isVisible(), false); assert.equal(await page.locator('#contours polygon').count(), 0);
    assert.equal(await page.locator('#privacy-text').textContent(), 'Esta sesión envió una imagen a un servicio externo (Claude · Anthropic)');
    assert.ok(external.every((u) => u.endsWith('/radiograph-specialist-pilot')));
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('con la tercera casilla se llaman ambas funciones, se dibujan y se alternan los contornos, y la franja nombra a los dos', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page, errors } = await open();
  const calls = [], sam = []; await route(page, calls, () => ({ body: PILOT_OUT })); await samRoute(page, sam);
  try {
    await load(page); await page.check('#sam');
    assert.equal((await page.locator('#start').textContent()).trim(), 'Describir y dibujar contornos');
    await goSam(page); await page.waitForSelector('#out:not([hidden])');
    await page.waitForFunction(() => /^SAM dibujó/.test(document.getElementById('sam-note').textContent), null, { timeout: 15000 });
    assert.deepEqual(sam.map((x) => x.action), ['start', 'status', 'status']);
    assert.deepEqual(Object.keys(sam[0]).sort(), ['action', 'confirm', 'imageBase64', 'mime', 'prompt', 'threshold']);
    assert.deepEqual([sam[0].confirm, sam[0].mime, sam[0].prompt, sam[0].threshold], [true, 'image/jpeg', 'teeth', 0.15]);
    assert.deepEqual([...Buffer.from(sam[0].imageBase64, 'base64').subarray(0, 3)], [0xff, 0xd8, 0xff]);
    assert.deepEqual([sam[1].predictionId, sam[1].ticket], ['p1', 't1']);
    assert.equal(calls.length, 1); assert.deepEqual(Object.keys(calls[0].body).sort(), ['imageBase64', 'mime', 'modality', 'testImageConfirmed'], 'a la IA no le llega nada de SAM');
    assert.ok(!JSON.stringify(calls[0].body).includes('predictionId'));
    const note = await page.locator('#sam-note').textContent(); assert.match(note, SAM_COUNT); assert.equal(note.match(SAM_COUNT)[1], '3');
    assert.equal(await page.locator('#contours polygon').count(), 3);
    assert.equal(await page.locator('#list li').count(), 2, 'la descripción sigue completa');
    assert.match(await page.locator('#sam-block').textContent(), /La descripción de la IA y los contornos de SAM son análisis independientes\./);
    // Los contornos están sobre la imagen, con trazo fino y visibles.
    const box = await page.locator('#result-img').boundingBox(), sb = await page.locator('#contours').boundingBox();
    assert.ok(Math.abs(box.x - sb.x) < 1.5 && Math.abs(box.width - sb.width) < 1.5 && Math.abs(box.height - sb.height) < 1.5, 'el SVG cubre la imagen');
    const stroke = await page.locator('#contours polygon').first().evaluate((e) => { const c = getComputedStyle(e); return [c.fill, c.strokeWidth, e.getBBox().width > 20]; });
    assert.deepEqual([stroke[0], stroke[1], stroke[2]], ['none', '1.5px', true]);
    const pb = await page.locator('#contours polygon').first().boundingBox(); assert.ok(pb.x >= box.x && pb.x + pb.width <= box.x + box.width + 1, 'dentro de la imagen');
    // Alternar.
    const tg = page.getByRole('button', { name: 'Mostrar/ocultar contornos de SAM' });
    assert.equal(await tg.getAttribute('aria-pressed'), 'true'); await tg.click();
    assert.equal(await tg.getAttribute('aria-pressed'), 'false'); assert.equal(await page.locator('#contours').isVisible(), false);
    await tg.click(); assert.equal(await page.locator('#contours').isVisible(), true);
    // Ampliar: los contornos acompañan a la imagen.
    await page.click('#zoom'); const big = await page.locator('#result-img').boundingBox(), bs = await page.locator('#contours').boundingBox();
    assert.ok(big.width > 1000 && Math.abs(big.width - bs.width) < 1.5 && Math.abs(big.height - bs.height) < 1.5, 'ampliados juntos');
    await page.keyboard.press('Escape');
    // Franja y casillas.
    assert.equal(await page.locator('#privacy-text').textContent(), 'Esta sesión envió una imagen a servicios externos (SAM 3 · Replicate y Claude · Anthropic)');
    for (const id of ['#test', '#external', '#sam']) assert.equal(await page.locator(id).isChecked(), false, id);
    assert.equal(await page.locator('#sam-cancel').isVisible(), false);
    // Analizar otra imagen limpia todo, incluida la casilla y los contornos.
    await page.click('#again'); assert.equal(await page.locator('#contours polygon').count(), 0); assert.equal(await page.locator('#sam').isChecked(), false); assert.equal(await page.locator('#sam-block').isVisible(), false);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('máscaras fuera de rango o repetidas se descartan; si no queda nada se dice', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page } = await open();
  const calls = [], sam = []; await route(page, calls, () => ({ body: PILOT_OUT })); await samRoute(page, sam, { list: ['a', 'a', 'huge', 'tiny', 'empty', 'b'] });
  try {
    await load(page); await goSam(page);
    await page.waitForFunction(() => /^SAM dibujó/.test(document.getElementById('sam-note').textContent), null, { timeout: 15000 });
    assert.equal((await page.locator('#sam-note').textContent()).match(SAM_COUNT)[1], '2'); assert.equal(await page.locator('#contours polygon').count(), 2);
    await page.click('#again'); sam.length = 0;
    await page.unroute('**/functions/v1/radiograph-sam-lab'); await samRoute(page, sam, { list: ['huge', 'tiny'] });
    await load(page); await goSam(page);
    await page.waitForFunction(() => /^SAM no dibujó/.test(document.getElementById('sam-note').textContent), null, { timeout: 15000 });
    assert.equal(await page.locator('#sam-note').textContent(), 'SAM no dibujó contornos en esta imagen. Esto no indica nada sobre las piezas.');
    assert.equal(await page.locator('#contours polygon').count(), 0); assert.equal(await page.locator('#sam-toggle').isVisible(), false);
    assert.equal(await page.locator('#list li').count(), 2, 'la descripción no depende de SAM'); assert.equal(await page.locator('#out').isVisible(), true);
  } finally { await context.close(); }
});

test('un error de SAM no oculta la descripción y un error de la IA no oculta los contornos; sin texto crudo del servidor', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page, errors } = await open();
  const calls = [], sam = []; let pilot = 'ok';
  await route(page, calls, () => (pilot === 'ok' ? { body: PILOT_OUT } : { status: 500, body: { error: 'RAW_500 <b>x</b>' } }));
  await samRoute(page, sam, { finalStatus: 'failed' });
  try {
    await load(page); await goSam(page); await page.waitForSelector('#out:not([hidden])');
    await page.waitForFunction(() => /no pudo procesar/.test(document.getElementById('sam-note').textContent), null, { timeout: 15000 });
    assert.equal(await page.locator('#sam-note').textContent(), 'SAM 3 no pudo procesar la imagen.');
    assert.equal(await page.locator('#list li').count(), 2, 'descripción intacta'); assert.equal(await page.locator('#contours polygon').count(), 0);
    assert.equal(await page.locator('#sam-toggle').isVisible(), false);
    // Ahora al revés: la IA falla y SAM sale bien.
    await page.click('#again'); pilot = 'bad'; sam.length = 0; await page.unroute('**/functions/v1/radiograph-sam-lab'); await samRoute(page, sam);
    await load(page); await goSam(page);
    await page.waitForFunction(() => /^SAM dibujó/.test(document.getElementById('sam-note').textContent), null, { timeout: 15000 });
    assert.equal(await page.locator('#out').isVisible(), true); assert.equal(await page.locator('#contours polygon').count(), 3);
    assert.match(await page.locator('#spec-error').textContent(), /No se pudo completar el análisis/); assert.equal(await page.locator('#spec-body').isVisible(), false);
    assert.match(await page.locator('#msg').textContent(), /No se pudo completar el análisis/);
    // Ambas fallan: no hay resultado y los dos estados se explican por separado.
    await page.click('#again'); sam.length = 0; await page.unroute('**/functions/v1/radiograph-sam-lab'); await samRoute(page, sam, { failStart: 503 });
    await load(page); await goSam(page);
    assert.equal(await page.locator('#out').isVisible(), false);
    assert.match(await page.locator('#sam-note').textContent(), /SAM 3 no está disponible por ahora/); assert.match(await page.locator('#msg').textContent(), /No se pudo completar el análisis/);
    assert.doesNotMatch(await page.evaluate(() => document.body.innerText), /RAW_|trace|<b>x<\/b>/);
    assert.equal(await page.locator('#list b').count(), 0); assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('sin sesión no sale nada: ni IA ni SAM, y la franja no cambia', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page } = await open(1440, false);
  const calls = [], sam = []; await route(page, calls, () => ({ body: PILOT_OUT })); await samRoute(page, sam);
  try {
    await load(page); await goSam(page);
    assert.equal(calls.length + sam.length, 0); assert.equal(await page.locator('#privacy-pill').getAttribute('class'), 'pill');
    assert.match(await page.locator('#sam-note').textContent(), /Inicia sesión en SMYL/); assert.equal(await page.locator('#sam').isChecked(), true, 'no se desmarca si nada salió');
  } finally { await context.close(); }
});

test('«Cancelar SAM» llama a cancel, detiene el sondeo y deja la descripción', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page } = await open();
  const calls = [], sam = []; await route(page, calls, () => ({ body: PILOT_OUT })); await samRoute(page, sam, { hold: true });
  try {
    await load(page); await page.check('#test'); await page.check('#external'); await page.check('#sam'); await page.click('#start');
    await page.waitForSelector('#out:not([hidden])');
    await page.waitForFunction(() => /^SAM 3 está procesando… \d+ s$/.test(document.getElementById('sam-note').textContent));
    assert.equal(await page.locator('#start').isDisabled(), true); assert.match(await page.locator('#hint').textContent(), /Esperando a SAM 3/);
    await page.getByRole('button', { name: 'Cancelar SAM' }).click();
    await page.waitForFunction(() => document.getElementById('start').disabled === false);
    assert.ok(sam.some((x) => x.action === 'cancel' && x.predictionId === 'p1' && x.ticket === 't1'));
    assert.equal(await page.locator('#sam-note').textContent(), 'SAM 3 se canceló.'); assert.equal(await page.locator('#sam-cancel').isVisible(), false);
    const n = sam.length; await page.waitForTimeout(300); assert.equal(sam.length, n, 'sin más sondeos');
    assert.equal(await page.locator('#list li').count(), 2); assert.equal(await page.locator('#contours polygon').count(), 0);
    assert.match(await page.locator('#privacy-text').textContent(), /SAM 3 · Replicate y Claude · Anthropic/, 'la imagen ya había salido');
  } finally { await context.close(); }
});

test('sin desbordes con contornos a 1440, 820, 390 y 320 px', async (t) => {
  if (!browser) return t.skip(reason);
  for (const width of [1440, 820, 390, 320]) {
    const { context, page } = await open(width);
    const calls = [], sam = []; await route(page, calls, () => ({ body: { ...PILOT_OUT, observations: [{ id: 'a', location: 'Región muy_larga_sin_espacios_' + 'x'.repeat(60), seen: 'Texto '.repeat(40) + '<b>x</b>', toConfirm: 'Revisar.' }] } })); await samRoute(page, sam);
    try {
      await load(page); await page.check('#sam'); await goSam(page);
      await page.waitForFunction(() => /^SAM dibujó/.test(document.getElementById('sam-note').textContent), null, { timeout: 15000 });
      assert.equal(await overflow(page), false, 'con contornos a ' + width);
      const small = await page.evaluate(() => [...document.querySelectorAll('button,select,.check,.seg,summary')].filter((e) => e.offsetParent).filter((e) => e.getBoundingClientRect().height < 44).length);
      assert.equal(small, 0, 'controles bajos a ' + width);
      await page.click('#zoom'); assert.equal(await overflow(page), false, 'ampliada a ' + width);
    } finally { await context.close(); }
  }
});

test('la franja solo nombra a SAM si la imagen pudo llegar a Replicate', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page } = await open();
  const calls = [], sam = []; await route(page, calls, () => ({ body: PILOT_OUT })); await samRoute(page, sam, { failStart: 403 });
  try {
    await load(page); await goSam(page); await page.waitForSelector('#out:not([hidden])');
    assert.equal(await page.locator('#privacy-text').textContent(), 'Esta sesión envió una imagen a un servicio externo (Claude · Anthropic)', 'SAM rechazado en el servidor de SMYL no cuenta');
    assert.equal(await page.locator('#sam-note').textContent(), 'Esta cuenta no tiene acceso a SAM 3.'); assert.equal(await page.locator('#list li').count(), 2);
  } finally { await context.close(); }
});

const vis = (page, sel) => page.locator(sel).isVisible();
const stage = (page) => page.locator('#app').getAttribute('data-stage');

test('tres estados en una pantalla: qué se ve en cada uno, sin imagen no se analiza, glosario y límites vienen plegados', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page, errors } = await open();
  const calls = []; await route(page, calls, () => ({ body: { ...PILOT_OUT, observations: [{ id: 'g1', location: 'Región periapical del 46', seen: 'Zona RADIOLÚCIDA.', toConfirm: 'Revisar en la imagen original.' }] } }));
  try {
    // 1. Sin imagen: solo «Elige una radiografía» y el tipo de imagen.
    assert.equal(await stage(page), 'empty');
    assert.equal((await page.locator('#pick').textContent()).trim(), 'Elige una radiografía');
    for (const id of ['#pick', '#kind', '#msg']) assert.equal(await page.locator(id).count(), 1);
    assert.equal(await vis(page, '#pick'), true); assert.equal(await vis(page, '#kind'), true);
    for (const id of ['#figure', '#confirm', '#test', '#external', '#sam', '#start', '#change', '#out', '#sam-block', '#hint']) assert.equal(await vis(page, id), false, id + ' oculto sin imagen');
    assert.equal(await page.locator('#kind input:checked').getAttribute('value'), 'panoramica');
    // Teclado: el segmentado es un grupo de radios (flechas cambian la opción).
    await page.focus('#kind input:checked'); await page.keyboard.press('ArrowRight'); assert.equal(await page.locator('#kind input:checked').getAttribute('value'), 'periapical');
    await page.evaluate(() => document.getElementById('start').click()); assert.equal(calls.length, 0, 'sin imagen no se puede analizar');
    // 2. Imagen elegida (soltando el archivo en el bloque central): imagen + panel con tipo, confirma, botón, estado y cambiar.
    await page.evaluate(async (b64) => {
      const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const dt = new DataTransfer(); dt.items.add(new File([u], 'x.png', { type: 'image/png' }));
      document.getElementById('drop').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, pngBuffer.toString('base64'));
    await page.waitForFunction(() => /Imagen lista/.test(document.getElementById('picked').textContent));
    assert.equal(await stage(page), 'ready');
    for (const id of ['#figure', '#kind', '#confirm', '#test', '#external', '#sam', '#start', '#hint', '#change']) assert.equal(await vis(page, id), true, id + ' visible con imagen');
    for (const id of ['#pick', '#out', '#sam-block']) assert.equal(await vis(page, id), false, id + ' oculto con imagen y sin resultado');
    assert.match(await page.locator('#confirm legend').textContent(), /Confirma/); assert.match(await page.locator('#confirm-opt legend').textContent(), /Opcional/);
    const ys = await Promise.all(['#kind', '#confirm', '#start', '#hint', '#change'].map(async (s) => (await page.locator(s).boundingBox()).y));
    assert.deepEqual([...ys].sort((a, b) => a - b), ys, 'orden: tipo, confirma, botón, estado, cambiar imagen');
    // Tabulación lógica: tipo → casillas → botón → cambiar imagen.
    const order = await page.evaluate(() => [...document.querySelectorAll('input[name=modality]:checked,#test,#external,#sam,#start,#change')].map((e) => e.id || e.name));
    assert.deepEqual(order, ['modality', 'test', 'external', 'sam', 'start', 'change']);
    await page.click('#start'); assert.equal(calls.length, 0, 'sin las dos casillas no sale nada');
    // 3. Resultado.
    await page.check('#test'); await page.check('#external'); await run(page); await page.waitForSelector('#out:not([hidden])');
    assert.equal(await stage(page), 'result'); assert.equal(calls.length, 1);
    for (const id of ['#figure', '#out', '#out-notice', '#again', '#quality', '#list']) assert.equal(await vis(page, id), true, id + ' visible con resultado');
    for (const id of ['#confirm', '#test', '#start', '#change', '#kind', '#pick']) assert.equal(await vis(page, id), false, id + ' oculto en resultado');
    assert.equal(await page.locator('text=Resultado automático de una imagen de prueba').count(), 1, 'el aviso del resultado aparece una sola vez');
    // Aviso arriba, luego calidad, luego puntos; «Analizar otra imagen» arriba a la derecha del panel.
    const by = async (s) => await page.locator(s).boundingBox();
    const [again, notice, quality, list, panel] = [await by('#again'), await by('#out-notice'), await by('#quality'), await by('#list'), await by('#out')];
    assert.ok(again.y < notice.y && notice.y < quality.y && quality.y < list.y, 'orden del panel de resultado');
    assert.ok(again.x + again.width > panel.x + panel.width - 4, 'botón a la derecha');
    // Plegados: glosario y límites.
    const closed = await page.evaluate(() => [...document.querySelectorAll('#glossary details, #limits-box')].map((d) => [d.tagName, d.open]));
    assert.equal(closed.length, 2); assert.ok(closed.every((c) => c[1] === false), 'vienen plegados');
    assert.equal(await vis(page, '#limits'), false); assert.equal(await vis(page, '#glossary dl'), false);
    await page.click('#limits-box summary'); assert.equal(await vis(page, '#limits'), true);
    await page.click('#glossary summary'); assert.equal(await vis(page, '#glossary dl'), true);
    // Analizar otra imagen vuelve al estado 1.
    await page.click('#again'); assert.equal(await stage(page), 'empty'); assert.equal(await vis(page, '#pick'), true); assert.equal(await vis(page, '#out'), false);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('«Cambiar imagen» pide otro archivo y vuelve a empezar la confirmación', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page } = await open();
  try {
    await load(page); await page.check('#test'); await page.check('#external');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#change')]);
    await chooser.setFiles({ name: 'otra.png', mimeType: 'image/png', buffer: pngBuffer });
    await page.waitForFunction(() => /Imagen lista/.test(document.getElementById('picked').textContent));
    assert.equal(await stage(page), 'ready'); assert.equal(await page.locator('#test').isChecked(), false); assert.equal(await page.locator('#external').isChecked(), false);
  } finally { await context.close(); }
});

test('imagen ampliada con contornos: el pie lleva el aviso y que los contornos son candidatos', async (t) => {
  if (!browser) return t.skip(reason);
  const html = fs.readFileSync(path.join(root, 'descripcion-radiografia.js'), 'utf8');
  assert.match(html, /Contornos automáticos de SAM: candidatos que no identifican piezas\./);
  assert.match(html, /Imagen de prueba\. No es un informe ni un diagnóstico\./);
});
