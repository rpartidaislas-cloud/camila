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
let browser = null, server = null, base = '', reason = '', pngBuffer = null;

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
const run = async (page) => { await page.click('#start'); await page.waitForFunction(() => !document.getElementById('start').disabled); };
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);

test('explica qué falta, exige imagen y las dos casillas, envía un JPEG reducido y muestra el texto del servidor literal', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page, external, errors } = await open();
  const calls = []; await route(page, calls, () => ({ body: PILOT_OUT }));
  try {
    assert.match(await page.locator('#hint').textContent(), /Falta: elegir una imagen; confirmar que es una imagen de prueba; confirmar que entiendes/);
    await page.click('#start'); assert.match(await page.locator('#msg').textContent(), /Antes de describir: elegir una imagen/); assert.equal(calls.length, 0);
    await load(page);
    await page.click('#start'); assert.equal(calls.length, 0, 'sin casillas no se envía');
    await page.check('#test'); await page.click('#start'); assert.equal(calls.length, 0, 'con una sola casilla no se envía');
    assert.match(await page.locator('#hint').textContent(), /confirmar que entiendes/);
    assert.equal(await page.locator('#privacy-pill').getAttribute('class'), 'pill');
    await page.uncheck('#test'); await page.check('#external'); await page.click('#start'); assert.equal(calls.length, 0, 'tampoco con la otra sola');
    await page.check('#test'); await page.selectOption('#modality', 'periapical');
    assert.equal((await page.locator('#hint').textContent()).trim(), 'Listo');
    assert.deepEqual(await page.locator('#modality option').allTextContents(), ['Panorámica', 'Periapical', 'Aleta de mordida']);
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
    assert.equal(await page.locator('#privacy-text').textContent(), 'Esta sesión envió una imagen a un servicio externo (Anthropic)');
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
    await load(page); await page.check('#test'); await page.check('#external');
    const go = async (m) => { mode = m; await page.check('#test'); await page.check('#external'); await run(page); await page.waitForSelector('#out:not([hidden])'); };
    await go('base');
    const li = page.locator('#list li'), st = (i) => li.nth(i).locator('[data-spec-state]'), rev = (i) => li.nth(i).getByRole('button', { name: 'Ya la revisé' }), dis = (i) => li.nth(i).getByRole('button', { name: 'Descartar' });
    assert.equal(await st(0).textContent(), 'Pendiente');
    assert.deepEqual([await rev(0).getAttribute('aria-pressed'), await dis(0).getAttribute('aria-pressed')], ['false', 'false']);
    await rev(0).click(); assert.equal(await st(0).textContent(), 'Marcada como revisada'); assert.equal(await rev(0).getAttribute('aria-pressed'), 'true');
    await dis(0).click(); assert.equal(await st(0).textContent(), 'Marcada como descartada'); assert.deepEqual([await rev(0).getAttribute('aria-pressed'), await dis(0).getAttribute('aria-pressed')], ['false', 'true']);
    assert.equal(await li.nth(0).isVisible(), true); assert.notEqual(await li.nth(0).evaluate((e) => getComputedStyle(e).opacity), '1', 'descartada se atenúa');
    await dis(0).click(); assert.equal(await st(0).textContent(), 'Pendiente'); assert.equal(await st(1).textContent(), 'Pendiente');
    assert.match(await page.locator('#extra').textContent(), /Estas marcas son solo para tu revisión en pantalla: no se guardan/);
    assert.equal(await page.locator('#extra summary').textContent(), '¿Qué significan estas palabras?');
    const g = await page.locator('#extra details').textContent();
    assert.match(g, /Radiolúcida \/ radiolucidez.*zona más oscura/s); assert.match(g, /Valorable/); assert.match(g, /superposición/);
    assert.doesNotMatch(g, /Periapical|Cresta|Sínfisis|Cóndilo|Interproximal|Radiopaca/);
    await rev(0).click(); await go('base'); assert.equal(await st(0).textContent(), 'Pendiente', 'las marcas no persisten');
    await go('plain'); assert.equal(await page.locator('#extra details').count(), 0); assert.equal(await li.count(), 2);
    await go('seven'); assert.equal(await li.count(), 5);
    assert.match(await page.locator('#extra').textContent(), /Se muestran 5 de 7 puntos; los otros 2 no aparecen aquí y no se revisaron/);
    assert.equal(await page.locator('#list').getByText('zona 6').count(), 0);
    await go('gloss');
    const g2 = await page.locator('#extra details').textContent();
    for (const w of ['Radiolúcida', 'Cresta ósea', 'Ápice / apical', 'Periapical', 'Lámina dura', 'Sínfisis', 'Cóndilo', 'Valorable']) assert.ok(g2.includes(w), w);
    assert.doesNotMatch(g2, /Interproximal|Plano oclusal|Conducto/);
    // Analizar otra imagen: limpia todo.
    await page.click('#again');
    assert.equal(await page.locator('#out').isVisible(), false);
    assert.equal(await page.locator('#test').isChecked(), false); assert.equal(await page.locator('#external').isChecked(), false);
    assert.match(await page.locator('#hint').textContent(), /Falta: elegir una imagen/); assert.equal(await page.locator('#list li').count(), 0);
    assert.equal(await page.locator('#msg').textContent(), '');
    assert.match(await page.locator('#privacy-pill').getAttribute('class'), /sent/, 'la franja de envío sigue: la sesión ya envió una imagen');
    const before = calls.length; await page.click('#start'); assert.equal(calls.length, before, 'tras reiniciar no se envía nada');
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
      assert.equal(await overflow(page), false, 'sin resultado a ' + width);
      await load(page); await page.check('#test'); await page.check('#external'); await run(page); await page.waitForSelector('#out:not([hidden])');
      assert.equal(await overflow(page), false, 'con resultado a ' + width);
      const small = await page.evaluate(() => [...document.querySelectorAll('button,select,.check')].filter((e) => e.offsetParent).filter((e) => e.getBoundingClientRect().height < 44).length);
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
    await go('403'); assert.match(await msg(), /no tiene acceso al piloto/); assert.match(await cls(), /sent/, '403: la imagen sí llegó al servidor de SMYL'); assert.match(await page.locator('#privacy-text').textContent(), /se envió al servidor de SMYL y fue rechazada antes de llegar al servicio externo/);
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
  assert.equal((js.match(/fetch\(/g) || []).length, 1); assert.match(js, /radiograph-specialist-pilot/);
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
    assert.match(await page.locator('#out-notice').textContent(), /Descripción automática de una imagen de prueba\. No es un informe ni un diagnóstico; confírmala tú en la imagen original\./);
    assert.equal(await page.locator('#out-notice').isVisible(), true);
    await page.click('#zoom'); assert.match(await page.locator('#zoom-hint').textContent(), /^Imagen de prueba\. Toca la imagen para cerrarla\./);
    assert.match(await page.locator('h2', { hasText: 'Límites de esta descripción' }).textContent(), /descripción/);
  } finally { await context.close(); }
});
