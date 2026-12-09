// Laboratorio de segmentación en radiografías en Chromium real. Imagen 100 % sintética (generada aquí); sin red.
// El motor de práctica prueba la herramienta de punta a punta; un worker de reemplazo con el MISMO protocolo prueba la ruta de SAM
// (carga del modelo, codificar/decodificar, recorte «acercar» y consenso) sin descargar el modelo. Se omite sin Playwright.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const Contracts = require('../smyl-radiograph-contracts.js');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
let browser = null, server = null, base = '', reason = '', pngBuffer = null;
const TEETH = Array.from({ length: 12 }, (_, i) => ({ cx: 130 + i * 85, cy: 300, rx: 28, ry: 70 }));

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
  // Radiografía sintética: fondo oscuro con ruido suave y 12 «dientes» claros separados por huecos.
  const page = await browser.newPage();
  const dataUrl = await page.evaluate((teeth) => {
    const c = document.createElement('canvas'); c.width = 1200; c.height = 600; const x = c.getContext('2d');
    x.fillStyle = '#3c3c3c'; x.fillRect(0, 0, 1200, 600);
    for (let i = 0; i < 4000; i++) { x.fillStyle = `rgba(${60 + (i * 7) % 20},${60 + (i * 7) % 20},${60 + (i * 7) % 20},.5)`; x.fillRect((i * 97) % 1200, (i * 53) % 600, 2, 2); }
    x.fillStyle = '#c8c8c8'; teeth.forEach((t) => { x.beginPath(); x.ellipse(t.cx, t.cy, t.rx, t.ry, 0, 0, Math.PI * 2); x.fill(); });
    return c.toDataURL('image/png');
  }, TEETH);
  pngBuffer = Buffer.from(dataUrl.split(',')[1], 'base64');
  await page.close();
});
after(async () => { if (browser) await browser.close(); if (server) server.close(); });

async function openLab(t, query = '?motor=practica', width = 1440, stubWorker = null) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const external = [], errors = [];
  page.on('request', (r) => { if (!r.url().startsWith(base) && !r.url().startsWith('blob:') && !r.url().startsWith('data:')) external.push(r.url()); });
  page.on('pageerror', (e) => errors.push(e.message));
  if (stubWorker) await page.route('**/segmentacion-rx-worker.js', (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: stubWorker }));
  await page.goto(`${base}/segmentacion-rx-lab.html${query}`);
  return { context, page, external, errors };
}
const CORS_OK = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info', 'access-control-allow-methods': 'POST, OPTIONS' };
const toolButton = (page, tool) => page.locator(`[data-tool="${tool}"]`);
async function load(page) { await page.setInputFiles('#file', { name: 'caso-real-nombre-paciente.png', mimeType: 'image/png', buffer: pngBuffer }); await page.waitForFunction(() => /Imagen lista/.test(document.getElementById('status').textContent)); }
// Convierte coordenadas de la imagen (1200×600) a coordenadas de pantalla usando el recuadro del lienzo y la vista ajustada.
async function screenPoint(page, x, y) {
  const box = await page.locator('#canvas').boundingBox(), info = await page.evaluate(() => document.getElementById('image-info').textContent), m = /(\d+) × (\d+)/.exec(info);
  const w = Number(m[1]), h = Number(m[2]), s = Math.min(box.width / w, box.height / h) * 0.98, tx = (box.width - w * s) / 2, ty = (box.height - h * s) / 2;
  return { x: box.x + tx + x * s, y: box.y + ty + y * s };
}
const clickImage = async (page, x, y, options) => { const p = await screenPoint(page, x, y); await page.mouse.click(p.x, p.y, options); };
const waitProposal = (page) => page.waitForFunction(() => /Propuesta:/.test(document.getElementById('flags').textContent), null, { timeout: 15000 });
async function exportJson(page) { const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export-json')]); return { name: download.suggestedFilename(), data: JSON.parse(fs.readFileSync(await download.path(), 'utf8')) }; }

test('motor de práctica: clic, aprobar, exportar un contorno válido para el contrato de SMYL', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page, external, errors } = await openLab(t);
  try {
    await load(page);
    assert.equal(await page.locator('#export-json').isDisabled(), true, 'sin resultados no se exporta');
    await clickImage(page, TEETH[2].cx, TEETH[2].cy); await waitProposal(page);
    assert.equal(await page.locator('#approve').isDisabled(), false);
    await page.click('#approve');
    assert.equal(await page.locator('#results li').count(), 1);
    const { name, data } = await exportJson(page);
    assert.match(name, /^smyl-rx-lab-\d{14}\.json$/, 'el nombre no incluye el archivo original');
    assert.equal(data.schema, 'smyl-rx-lab/1');
    assert.equal(data.image.width, 1200); assert.equal(data.image.height, 600); assert.match(data.image.sha256, /^[0-9a-f]{64}$/);
    assert.doesNotMatch(JSON.stringify(data), /caso-real|nombre-paciente/);
    const geometry = data.contours[0].geometry;
    assert.equal(Contracts.isGeometry(geometry, false), true, 'el contrato real de SMYL acepta el polígono');
    assert.ok(geometry.points.length >= 3 && geometry.points.length <= 64);
    const cx = geometry.points.reduce((s, p) => s + p[0], 0) / geometry.points.length * 1200, cy = geometry.points.reduce((s, p) => s + p[1], 0) / geometry.points.length * 600;
    assert.ok(Math.abs(cx - TEETH[2].cx) < 8 && Math.abs(cy - TEETH[2].cy) < 12, `centro del contorno (${cx | 0},${cy | 0})`);
    assert.ok(data.contours[0].metrics.areaPct > 0.6 && data.contours[0].metrics.areaPct < 1.2, 'área ' + data.contours[0].metrics.areaPct);
    assert.ok(data.contours[0].prompts.positives.length === 1);
    assert.deepEqual(external, [], 'ninguna petición sale del dispositivo');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('caja y barrido de piezas: la numeración la pone el orden guiado, el traslape se bloquea y «omitir» no es «ausente»', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page, errors } = await openLab(t);
  try {
    await load(page);
    await toolButton(page, 'box').click();
    const a = await screenPoint(page, TEETH[0].cx - 45, TEETH[0].cy - 95), b = await screenPoint(page, TEETH[0].cx + 45, TEETH[0].cy + 95);
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2); await page.mouse.move(b.x, b.y); await page.mouse.up();
    await waitProposal(page); await page.fill('#label', 'lesión de prueba'); await page.click('#approve');
    assert.equal(await page.locator('#results li').count(), 1);

    await toolButton(page, 'sweep').click();
    assert.equal(await page.locator('#sweep-target').textContent(), '18');
    await clickImage(page, TEETH[1].cx, TEETH[1].cy); await waitProposal(page); await page.keyboard.press('Enter');
    assert.equal(await page.locator('#sweep-target').textContent(), '17', 'avanza a la siguiente pieza');
    // Mismo diente otra vez (lejos de su centro, que ya es exclusión): traslapa y se bloquea.
    await clickImage(page, TEETH[1].cx, TEETH[1].cy + 40); await waitProposal(page).catch(() => {});
    if (!(await page.locator('#approve').isDisabled())) { await page.click('#approve'); assert.match(await page.locator('#status').textContent(), /Traslapa/); }
    await page.click('#discard');
    await page.click('#sweep-skip');
    assert.equal(await page.locator('#sweep-target').textContent(), '16');
    const { data } = await exportJson(page);
    const byLabel = Object.fromEntries(data.contours.map((c) => [c.label, c]));
    assert.equal(byLabel['18'].state, 'aprobada');
    assert.equal(byLabel['17'].state, 'no_evaluable', 'la pieza omitida queda como no evaluable');
    assert.equal(byLabel['17'].geometry, null);
    assert.ok(!data.contours.some((c) => c.state === 'ausente'), 'nunca se registra «ausente»');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('referencia manual y proporción: Dice/IoU/distancia de contorno y pérdida ósea relativa', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page } = await openLab(t);
  try {
    await load(page);
    await clickImage(page, TEETH[3].cx, TEETH[3].cy); await waitProposal(page); await page.click('#approve');
    await toolButton(page, 'reference').click();
    const t3 = TEETH[3];
    for (let i = 0; i < 16; i++) { const angle = i * Math.PI / 8; await clickImage(page, t3.cx + t3.rx * Math.cos(angle), t3.cy + t3.ry * Math.sin(angle)); }
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => /Referencia: Dice/.test(document.getElementById('metrics').textContent));
    const text = await page.locator('#metrics').textContent();
    const dice = Number(/Dice ([0-9,]+)/.exec(text)[1].replace(',', '.'));
    assert.ok(dice > 0.9, 'Dice ' + dice);
    await toolButton(page, 'ratio').click();
    await clickImage(page, 300, 200); await clickImage(page, 300, 260); await clickImage(page, 300, 400);
    await page.waitForFunction(() => /Pérdida ósea relativa: \d+ %/.test(document.getElementById('measures').textContent));
    assert.match(await page.locator('#measures').textContent(), /30 %.*sin escala calibrada/);
    const { data } = await exportJson(page);
    assert.ok(data.contours[0].reference.dice > 0.9 && data.contours[0].reference.geometry.kind === 'polygon');
    assert.equal(data.measures[0].type, 'proporcion-perdida-osea');
  } finally { await context.close(); }
});

test('exportaciones CSV/PNG y «Borrar sesión»: no queda nada en memoria ni en el navegador', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page } = await openLab(t);
  try {
    await load(page);
    await clickImage(page, TEETH[4].cx, TEETH[4].cy); await waitProposal(page); await page.click('#approve');
    const [csv] = await Promise.all([page.waitForEvent('download'), page.click('#export-csv')]);
    const csvText = fs.readFileSync(await csv.path(), 'utf8');
    assert.match(csvText, /id,etiqueta,estado,modo,area_pct,vertices,consenso_iou,ms,alertas,dice_ref/);
    assert.equal(csvText.trim().split('\n').length, 2);
    for (const id of ['#export-overlay', '#export-labels']) {
      const [png] = await Promise.all([page.waitForEvent('download'), page.click(id)]);
      const bytes = fs.readFileSync(await png.path()); assert.equal(bytes.subarray(1, 4).toString(), 'PNG'); assert.ok(bytes.length > 1000);
    }
    const storage = await page.evaluate(async () => ({ local: localStorage.length, session: sessionStorage.length, caches: (await caches.keys()).length }));
    assert.deepEqual(storage, { local: 0, session: 0, caches: 0 }, 'no guarda nada en el navegador');
    await page.click('#clear-session');
    assert.equal(await page.locator('#results li').count(), 0);
    assert.equal(await page.locator('#export-json').isDisabled(), true);
    assert.equal(await page.locator('#empty').isVisible(), true);
  } finally { await context.close(); }
});

test('sin desbordes a 1440, 820, 390 y 320 px', async (t) => {
  if (!browser) return t.skip(reason);
  for (const width of [1440, 820, 390, 320]) {
    const { context, page } = await openLab(t, '?motor=practica', width);
    try {
      await load(page);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
      assert.equal(overflow, false, 'desborde a ' + width);
      const small = await page.evaluate(() => [...document.querySelectorAll('button,.upload,select,input[type=text]')].filter((e) => e.offsetParent).filter((e) => e.getBoundingClientRect().height < 30).length);
      assert.equal(small, 0, 'controles demasiado bajos a ' + width);
    } finally { await context.close(); }
  }
});

const STUB = `
import '/segmentacion-rx-core.js';
const C = self.SmylRxLabCore, images = new Map(), seen = [];
self.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'load') { if (m.modelId === 'Xenova/sam-vit-base') { self.postMessage({ type: 'error', requestId: m.requestId, data: { message: 'sin conexión' } }); return; } self.postMessage({ type: 'ready', requestId: m.requestId, data: { model: m.modelId } }); return; }
  if (m.type === 'encode') { const rgba = new Uint8ClampedArray(m.rgba), gray = new Uint8Array(m.width * m.height); for (let i = 0; i < gray.length; i++) gray[i] = rgba[i * 4]; images.set(m.key, { gray, w: m.width, h: m.height }); seen.push(m.key + ':' + m.width + 'x' + m.height); self.postMessage({ type: 'encoded', key: m.key, requestId: m.requestId, data: { elapsedMs: 1 } }); return; }
  if (m.type === 'decode') { const im = images.get(m.key); const mask = C.practiceSegment(im.gray, im.w, im.h, { positives: m.positives, negatives: m.negatives }); self.postMessage({ type: 'decoded', key: m.key, requestId: m.requestId, data: { mask: mask.buffer, width: im.w, height: im.h, scores: [0.9], chosen: 0, own: m.positives.length, foreign: 0, elapsedMs: 1, seen } }, [mask.buffer]); return; }
  self.postMessage({ type: m.type === 'drop' ? 'dropped' : 'reset_done', requestId: m.requestId });
};`;

test('ruta de SAM (worker de reemplazo): cargar modelo, acercar y consenso', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page, external, errors } = await openLab(t, '', 1440, STUB);
  try {
    await load(page);
    await clickImage(page, TEETH[5].cx, TEETH[5].cy);
    await page.waitForFunction(() => /Carga primero el modelo/.test(document.getElementById('status').textContent));
    await page.click('#load-model');
    await page.waitForFunction(() => /Modelo listo/.test(document.getElementById('status').textContent));
    await page.evaluate(() => { document.getElementById('advanced').open = true; }); await page.check('#opt-zoom'); await page.check('#opt-consensus');
    await clickImage(page, TEETH[5].cx, TEETH[5].cy); await waitProposal(page);
    const flags = await page.locator('#flags').textContent();
    assert.match(flags, /acuerdo entre variantes \d+ %/); assert.match(flags, /recorte ampliado/);
    await page.click('#approve');
    const { data } = await exportJson(page);
    assert.equal(data.tool.engine, 'sam'); assert.equal(data.tool.zoomCrop, true); assert.equal(data.tool.consensus, true);
    const agreement = data.contours[0].metrics.consensusIoU;
    assert.ok(agreement > 0 && agreement <= 1, 'consenso ' + agreement);
    // Con el motor de práctica la variante de contraste local cambia la imagen: un acuerdo bajo DEBE avisar (esa es la función del consenso).
    assert.equal(data.contours[0].metrics.flags.includes('inconsistente'), agreement < 0.8, 'la alerta aparece sólo si el acuerdo es bajo');
    assert.match(flags, agreement < 0.8 ? /no coinciden/ : /^(?!.*no coinciden)/s);
    const g = data.contours[0].geometry.points, cx = g.reduce((s, p) => s + p[0], 0) / g.length * 1200;
    assert.ok(Math.abs(cx - TEETH[5].cx) < 8, 'el contorno del recorte vuelve a las coordenadas de la imagen completa: ' + cx);
    assert.deepEqual(external, []); assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('si el modelo no se puede cargar, lo dice y deja usar el motor de práctica', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page } = await openLab(t, '', 1440, STUB);
  try {
    await page.evaluate(() => { document.getElementById('advanced').open = true; }); await page.selectOption('#model', 'Xenova/sam-vit-base');
    await page.click('#load-model');
    await page.waitForFunction(() => /No se pudo cargar el modelo/.test(document.getElementById('status').textContent));
    assert.match(await page.locator('#model-note').textContent(), /sin conexión.*motor de práctica/);
    await page.selectOption('#engine', 'practica');
    await load(page); await clickImage(page, TEETH[6].cx, TEETH[6].cy); await waitProposal(page);
    assert.equal(await page.locator('#approve').isDisabled(), false);
  } finally { await context.close(); }
});

test('motor remoto (SAM 3): exige confirmación, no envía nada antes, compara con lo aprobado y deja constancia de que salió la imagen', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page, external, errors } = await openLab(t);
  const calls = []; let polls = 0;
  await page.evaluate(() => localStorage.setItem('sb-rpxshsiwoxdbuevjjpfw-auth-token', JSON.stringify({ access_token: 'token-de-prueba', refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'u1', aud: 'authenticated' } })));
  // Máscara PNG del diente 5 (idéntica al contorno que aprobará la persona) y de un objeto desplazado.
  const maskPng = async (dx) => Buffer.from((await page.evaluate(({ tooth, dx }) => { const c = document.createElement('canvas'); c.width = 1200; c.height = 600; const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, 1200, 600); x.fillStyle = '#fff'; x.beginPath(); x.ellipse(tooth.cx + dx, tooth.cy, tooth.rx, tooth.ry, 0, 0, Math.PI * 2); x.fill(); return c.toDataURL('image/png').split(',')[1]; }, { tooth: TEETH[4], dx })), 'base64').toString('base64');
  await page.route('**/functions/v1/radiograph-sam-lab', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS_OK });
    const body = JSON.parse(route.request().postData()); calls.push({ action: body.action, auth: route.request().headers().authorization, body });
    const json = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', headers: CORS_OK, body: JSON.stringify(data) });
    if (body.action === 'start') return json({ predictionId: 'abcd1234efgh', ticket: 'firma-de-prueba', version: 'v'.repeat(64) });
    if (body.action === 'status') return ++polls < 2 ? json({ status: 'processing' }) : json({ status: 'succeeded', masks: [{ name: 'mask_1.png', png: await maskPng(0) }, { name: 'mask_2.png', png: await maskPng(120) }, { name: 'mask_3.png', png: await maskPng(0) }] });
    return json({ ok: true });
  });
  try {
    await load(page);
    await clickImage(page, TEETH[4].cx, TEETH[4].cy); await waitProposal(page); await page.click('#approve');
    await page.evaluate(() => { document.getElementById('remote-box').open = true; });
    await page.click('#remote-start');
    assert.match(await page.locator('#remote-status').textContent(), /Marca la casilla/); assert.match(await page.locator('#status').textContent(), /Marca la casilla/, 'el aviso también sale en la barra de estado visible');
    assert.equal(calls.length, 0); assert.deepEqual(external, [], 'antes de confirmar no hay ninguna petición externa');
    assert.equal(await page.locator('#privacy-pill').getAttribute('class'), 'pill');
    await page.evaluate(() => { document.getElementById('remote-advanced').open = true; }); await page.check('#remote-confirm'); await page.fill('#remote-prompt', 'teeth'); await page.fill('#remote-threshold', '0,1');
    await page.click('#remote-start');
    await page.waitForFunction(() => document.querySelectorAll('#remote-list li').length === 2, null, { timeout: 20000 });
    assert.equal(calls[0].action, 'start'); assert.equal(calls[0].auth, 'Bearer token-de-prueba');
    assert.ok(calls.filter((c) => c.action === 'status').every((c) => c.body.ticket === 'firma-de-prueba' && c.body.predictionId === 'abcd1234efgh'), 'status lleva la firma de start');
    assert.deepEqual([calls[0].body.confirm, calls[0].body.mime, calls[0].body.prompt, calls[0].body.threshold], [true, 'image/jpeg', 'teeth', 0.1]);
    assert.ok(calls[0].body.imageBase64.length > 100); assert.ok(!JSON.stringify(calls[0].body).includes('caso-real-nombre-paciente'), 'el nombre del archivo no viaja');
    assert.match(await page.locator('#privacy-pill').getAttribute('class'), /sent/); assert.match(await page.locator('#privacy-text').textContent(), /servicio externo/);
    assert.match(await page.locator('#status').textContent(), /2 candidato\(s\) \(de 3: se quitaron 1 repetidos/, 'el candidato repetido se quita y se informa');
    const items = await page.locator('#remote-list li').allTextContents();
    const first = Number(/IoU (\d+(?:,\d+)?)/.exec(items[0])[1].replace(',', '.')), second = Number(/IoU (\d+(?:,\d+)?)/.exec(items[1])[1].replace(',', '.'));
    assert.ok(first > 0.9, 'el candidato igual al contorno aprobado coincide: ' + first); assert.ok(second < 0.5, 'el desplazado casi no coincide: ' + second);
    await page.locator('#remote-list button').first().click();
    assert.match(await page.locator('#flags').textContent(), /SAM 3 \(remoto\)/);
    await page.fill('#label', 'remoto-1'); await page.click('#approve');
    const { data } = await exportJson(page);
    assert.equal(data.contours.at(-1).source, 'remoto'); assert.equal(data.contours[0].source, 'local');
    assert.equal(data.remote.used, true); assert.equal(data.remote.info.version, 'v'.repeat(64)); assert.equal(data.remote.candidates.length, 2); assert.equal(data.remote.info.prompt, 'teeth');
    assert.ok(Contracts.isGeometry(data.remote.candidates[0].geometry));
    await page.click('#clear-session');
    assert.equal(await page.locator('#remote-list li').count(), 0);
    assert.equal(await page.locator('#remote-confirm').isChecked(), false, 'la confirmación es por imagen');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('motor remoto: un error del servicio se muestra sin romper el laboratorio', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page, errors } = await openLab(t);
  await page.evaluate(() => localStorage.setItem('sb-rpxshsiwoxdbuevjjpfw-auth-token', JSON.stringify({ access_token: 't', refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'u1', aud: 'authenticated' } })));
  await page.route('**/functions/v1/radiograph-sam-lab', (route) => route.request().method() === 'OPTIONS' ? route.fulfill({ status: 204, headers: CORS_OK }) : route.fulfill({ status: 403, contentType: 'application/json', headers: CORS_OK, body: JSON.stringify({ error: 'Sólo la persona titular de la clínica puede usar este motor.' }) }));
  try {
    await load(page); await page.evaluate(() => { document.getElementById('remote-box').open = true; });
    await page.check('#remote-confirm'); await page.click('#remote-start');
    await page.waitForFunction(() => /Sólo la persona titular/.test(document.getElementById('remote-status').textContent));
    assert.equal(await page.locator('#remote-start').isDisabled(), false, 'se puede reintentar');
    assert.equal(await page.locator('#privacy-pill').getAttribute('class'), 'pill', 'un rechazo previo al envío no marca la imagen como enviada');
    await page.locator('#remote-start').scrollIntoViewIfNeeded(); await page.evaluate(() => window.scrollTo(0, 0));
    await clickImage(page, TEETH[2].cx, TEETH[2].cy); await waitProposal(page);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

/* ── Análisis por IA (piloto cerrado): función falsa enrutada; imagen sintética; sin red real ────────────────────────────────── */
const SESSION = { access_token: 'token-de-prueba', refresh_token: 'r', token_type: 'bearer', expires_in: 3600, user: { id: 'u1', aud: 'authenticated' } };
async function withSession(page) { await page.evaluate((s) => localStorage.setItem('sb-rpxshsiwoxdbuevjjpfw-auth-token', JSON.stringify({ ...s, expires_at: Math.floor(Date.now() / 1000) + 3600 })), SESSION); }
const PILOT_OUT = { ok: true, schema: 1, modality: 'panoramica', imageQuality: 'limited', qualityNote: 'Contraste bajo.', observations: [{ id: 'r1', location: '36', seen: 'Radiolucidez aparente <b>x</b> entre 36 y 37.', toConfirm: 'Revisar en la imagen original.' }, { id: 'r2', location: 'región posterior', seen: 'Zona no valorable por superposición.', toConfirm: 'Revisar la imagen original.' }], limitations: ['Imagen de prueba reducida.'], notice: 'Señales candidatas por confirmar por el profesional. No es un diagnóstico ni un informe clínico. Piloto cerrado sin aprobación clínica ni regulatoria; solo imágenes de prueba.', pilot: true };
async function routePilot(page, calls, reply) {
  await page.route('**/functions/v1/radiograph-specialist-pilot', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS_OK });
    calls.push({ auth: route.request().headers().authorization, body: JSON.parse(route.request().postData()) });
    const r = reply(calls.length);
    return route.fulfill({ status: r.status || 200, contentType: 'application/json', headers: CORS_OK, body: JSON.stringify(r.body) });
  });
}

test('análisis por IA (piloto): explica qué falta, exige las dos casillas, envía una imagen JPEG reducida y muestra el resultado con textContent', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page, errors } = await openLab(t);
  const calls = []; await withSession(page); await routePilot(page, calls, () => ({ body: PILOT_OUT }));
  try {
    assert.equal(await page.locator('#spec-start').isDisabled(), false, 'el botón nunca queda deshabilitado sin explicación');
    assert.match(await page.locator('#spec-why').textContent(), /falta: cargar una radiografía/);
    await page.click('#spec-start'); assert.match(await page.locator('#status').textContent(), /Antes de analizar: cargar una radiografía/, 'el aviso sale en la barra de estado visible'); assert.equal(calls.length, 0);
    await load(page);
    await page.click('#spec-start'); assert.match(await page.locator('#spec-status').textContent(), /marcar que es una imagen de prueba.*marcar que entiendes/); assert.equal(calls.length, 0);
    await page.check('#spec-test'); await page.click('#spec-start'); assert.match(await page.locator('#spec-status').textContent(), /servicio externo de IA \(Anthropic\)/); assert.equal(calls.length, 0);
    assert.equal(await page.locator('#privacy-pill').getAttribute('class'), 'pill', 'sin envío no hay franja ámbar');
    await page.check('#spec-external'); await page.selectOption('#spec-modality', 'periapical');
    assert.match(await page.locator('#spec-why').textContent(), /Listo: la imagen se reducirá a 1600 px/);
    await page.click('#spec-start');
    await page.waitForFunction(() => document.querySelectorAll('#spec-list li').length === 2);
    assert.equal(calls[0].auth, 'Bearer token-de-prueba');
    assert.deepEqual(Object.keys(calls[0].body).sort(), ['imageBase64', 'mime', 'modality', 'testImageConfirmed']);
    assert.deepEqual([calls[0].body.modality, calls[0].body.mime, calls[0].body.testImageConfirmed], ['periapical', 'image/jpeg', true]);
    const bytes = Buffer.from(calls[0].body.imageBase64, 'base64'); assert.deepEqual([...bytes.subarray(0, 3)], [0xff, 0xd8, 0xff], 'JPEG real');
    assert.ok(!JSON.stringify(calls[0].body).includes('caso-real-nombre-paciente'), 'el nombre del archivo no viaja');
    const dims = await page.evaluate((b64) => new Promise((resolve, reject) => { const im = new Image(); im.onload = () => resolve([im.naturalWidth, im.naturalHeight]); im.onerror = reject; im.src = 'data:image/jpeg;base64,' + b64; }), calls[0].body.imageBase64);
    assert.ok(Math.max(...dims) <= 1600 && dims[0] === 1200, 'una imagen de 1200 px no se agranda ni se recorta: ' + dims);
    assert.match(await page.locator('#spec-notice').textContent(), /^Señales candidatas por confirmar por el profesional\. No es un diagnóstico ni un informe clínico\. Piloto cerrado sin aprobación clínica ni regulatoria; solo imágenes de prueba\.$/);
    assert.match(await page.locator('#spec-quality').textContent(), /limitada\. Contraste bajo/);
    const first = await page.locator('#spec-list li').first().textContent(); assert.match(first, /r1 · 36/); assert.match(first, /Qué se ve:.*<b>x<\/b>.*Qué debe confirmar el profesional:.*imagen original/, 'el texto del servidor se muestra literal (textContent)');
    assert.equal(await page.locator('#spec-list b:text-is("x")').count(), 0, 'ninguna etiqueta del servidor se interpretó como HTML');
    assert.match(await page.locator('#spec-limits').textContent(), /Imagen de prueba reducida/);
    assert.match(await page.locator('#privacy-pill').getAttribute('class'), /sent/); assert.match(await page.locator('#privacy-text').textContent(), /Claude · Anthropic/);
    assert.equal(await page.locator('#spec-start').isDisabled(), false);
    await page.click('#clear-session');
    assert.equal(await page.locator('#spec-out').isVisible(), false); assert.equal(await page.locator('#spec-test').isChecked(), false, 'las confirmaciones son por imagen');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('análisis por IA (piloto): marcas por señal, estado textual, glosario solo con términos presentes y máximo 5 señales', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page, errors } = await openLab(t);
  const calls = []; let mode = 'base'; await withSession(page);
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ id: 's' + (i + 1), location: 'zona ' + (i + 1), seen: 'Imagen con trazo <b>x</b> en la región ' + (i + 1) + '.', toConfirm: 'Revisar en la imagen original.' }));
  await routePilot(page, calls, () => ({ body: {
    base: PILOT_OUT,
    plain: { ...PILOT_OUT, qualityNote: 'Contraste bajo.', observations: mk(2), limitations: ['Imagen de prueba reducida.'] },
    seven: { ...PILOT_OUT, qualityNote: '', observations: mk(7), limitations: [] },
    gloss: { ...PILOT_OUT, qualityNote: 'Proyección con ángulo irregular.', observations: [{ id: 'g1', location: 'Región periapical del 46', seen: 'Zona RADIOLÚCIDA junto a la cresta ósea y el ápice.', toConfirm: 'Zona valorable junto a la lámina dura.' }], limitations: ['Sínfisis y cóndilo parcialmente fuera de cuadro.'] }
  }[mode] }));
  try {
    await load(page); await page.check('#spec-test'); await page.check('#spec-external');
    const run = async (m) => { mode = m; await page.click('#spec-start'); await page.waitForFunction(() => !document.getElementById('spec-start').disabled); await page.waitForSelector('#spec-out:not([hidden])'); };
    await run('base');
    const li = page.locator('#spec-list li'), st = (i) => li.nth(i).locator('[data-spec-state]'), rev = (i) => li.nth(i).getByRole('button', { name: 'Ya la revisé' }), dis = (i) => li.nth(i).getByRole('button', { name: 'Descartar' });
    assert.equal(await st(0).textContent(), 'Pendiente', 'por omisión: pendiente');
    assert.equal(await rev(0).getAttribute('aria-pressed'), 'false'); assert.equal(await dis(0).getAttribute('aria-pressed'), 'false');
    assert.equal(await rev(0).getAttribute('type'), 'button');
    await rev(0).click(); assert.equal(await st(0).textContent(), 'Marcada como revisada'); assert.equal(await rev(0).getAttribute('aria-pressed'), 'true'); assert.equal(await dis(0).getAttribute('aria-pressed'), 'false');
    await dis(0).click(); assert.equal(await st(0).textContent(), 'Marcada como descartada'); assert.equal(await rev(0).getAttribute('aria-pressed'), 'false'); assert.equal(await dis(0).getAttribute('aria-pressed'), 'true', 'excluyentes');
    assert.equal(await li.nth(0).isVisible(), true, 'descartada no se oculta'); assert.notEqual(await li.nth(0).evaluate((e) => getComputedStyle(e).opacity), '1', 'se atenúa');
    await dis(0).click(); assert.equal(await st(0).textContent(), 'Pendiente', 'segundo clic vuelve a pendiente');
    assert.equal(await st(1).textContent(), 'Pendiente', 'las demás señales no cambian');
    assert.match(await page.locator('#spec-extra').textContent(), /Estas marcas son solo para tu revisión en pantalla: no se guardan/);
    assert.match(await li.first().textContent(), /Qué se ve:.*<b>x<\/b>/, 'texto del servidor literal');
    assert.equal(await page.locator('#spec-list b:text-is("x")').count(), 0);
    // Glosario: PILOT_OUT menciona radiolucidez, superposición y valorable.
    assert.equal(await page.locator('#spec-extra details').count(), 1);
    assert.equal(await page.locator('#spec-extra details summary').textContent(), 'Glosario de esta lectura');
    const g = await page.locator('#spec-extra details').textContent();
    assert.match(g, /Radiolúcida \/ radiolucidez:.*zona más oscura en la radiografía: deja pasar más rayos X/); assert.match(g, /Solapamiento \/ superposición:.*se ven como una sola/); assert.match(g, /Valorable:.*se puede leer con claridad/);
    assert.doesNotMatch(g, /Periapical|Cresta|Sínfisis|Cóndilo|Interproximal|Radiopaca/, 'solo términos presentes');
    // Repetir el análisis reinicia las marcas.
    await rev(0).click(); await run('base'); assert.equal(await st(0).textContent(), 'Pendiente', 'las marcas no persisten');
    // Sin términos: no hay <details>.
    await run('plain'); assert.equal(await page.locator('#spec-extra details').count(), 0); assert.equal(await li.count(), 2);
    // Límite de 5 señales.
    await run('seven'); assert.equal(await li.count(), 5);
    assert.match(await page.locator('#spec-extra').textContent(), /Se muestran 5 de 7 señales; las otras 2 no aparecen aquí y no se revisaron/); assert.equal(await page.locator('#spec-list').getByText('región 6').count(), 0);
    // Raíces con acentos/mayúsculas; «apical» no se confunde con «periapical».
    await run('gloss');
    const g2 = await page.locator('#spec-extra details').textContent();
    for (const w of ['Radiolúcida', 'Cresta ósea', 'Ápice / apical', 'Periapical', 'Lámina dura', 'Sínfisis', 'Cóndilo', 'Proyección', 'Valorable']) assert.ok(g2.includes(w), w);
    assert.doesNotMatch(g2, /Interproximal|Plano oclusal|Conducto/);
    assert.deepEqual(errors, []);
    for (const width of [320, 390, 820, 1440]) { await page.setViewportSize({ width, height: 900 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, 'desborde a ' + width); }
  } finally { await context.close(); }
});

test('análisis por IA (piloto): 403, 429, 503 y salida rechazada se explican; sólo cuenta como «enviada» lo que pudo salir', async (t) => {
  if (!browser) return t.skip(reason);
  const { context, page, errors } = await openLab(t);
  const calls = []; let mode = 'x'; await withSession(page);
  await routePilot(page, calls, () => ({ 403: { status: 403, body: { error: 'Esta cuenta no está autorizada para usar este piloto.' } }, 429: { status: 429, body: { error: 'Tu clínica alcanzó el límite de análisis por hora. Intenta de nuevo en un rato.' } }, 503: { status: 503, body: { error: 'Esta modalidad aún no está disponible en el piloto.' } },
    rejected: { body: { ok: false, code: 'output_rejected', message: 'La salida no cumplió las reglas de lenguaje y no se muestra.', category: 'normalidad' } }, bad: { body: { ok: true, observations: 'x' } } }[mode]));
  try {
    await load(page); await page.check('#spec-test'); await page.check('#spec-external');
    const run = async (m) => { mode = m; await page.click('#spec-start'); await page.waitForFunction(() => !document.getElementById('spec-start').disabled); };
    await run('403'); assert.match(await page.locator('#spec-status').textContent(), /no está autorizada/); assert.equal(await page.locator('#privacy-pill').getAttribute('class'), 'pill', '403: la imagen no salió');
    await run('503'); assert.match(await page.locator('#spec-status').textContent(), /aún no está disponible/); assert.equal(await page.locator('#privacy-pill').getAttribute('class'), 'pill', '503: no salió');
    assert.equal(await page.locator('#spec-out').isVisible(), false);
    await run('429'); assert.match(await page.locator('#spec-status').textContent(), /límite de análisis por hora/); assert.match(await page.locator('#privacy-pill').getAttribute('class'), /sent/, '429 es ambiguo (nuestro tope o el del proveedor): se marca por prudencia');
    await page.evaluate(() => document.getElementById('privacy-pill').classList.remove('sent'));
    await run('rejected'); assert.match(await page.locator('#spec-status').textContent(), /no cumplió las reglas de lenguaje y no se muestra \(regla: normalidad\)/); assert.equal(await page.locator('#spec-out').isVisible(), false, 'no se muestra nada');
    assert.match(await page.locator('#privacy-pill').getAttribute('class'), /sent/, 'con salida rechazada la imagen sí salió');
    await run('bad'); assert.match(await page.locator('#spec-status').textContent(), /formato esperado/); assert.equal(await page.locator('#spec-out').isVisible(), false);
    assert.equal(calls.length, 5); assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('el laboratorio no usa almacenamiento propio y sólo llama a las funciones remotas opcionales', async () => {
  const html = fs.readFileSync(path.join(root, 'segmentacion-rx-lab.html'), 'utf8'), js = fs.readFileSync(path.join(root, 'segmentacion-rx-lab.js'), 'utf8'), worker = fs.readFileSync(path.join(root, 'segmentacion-rx-worker.js'), 'utf8');
  assert.match(html, /connect-src 'self' https:\/\/rpxshsiwoxdbuevjjpfw\.supabase\.co https:\/\/cdn\.jsdelivr\.net https:\/\/huggingface\.co https:\/\/\*\.huggingface\.co https:\/\/\*\.hf\.co/);
  assert.match(html, /worker-src 'self' blob: https:\/\/cdn\.jsdelivr\.net;/, 'transformers.js crea un worker desde jsDelivr');
  assert.match(html, /noindex/); assert.match(html, /object-src 'none'/);
  for (const src of [js, worker]) { assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB|XMLHttpRequest|navigator\.sendBeacon/); }
  assert.equal((js.match(/fetch\(/g) || []).length, 2, 'las únicas peticiones propias son las del motor remoto opcional y las del piloto de análisis');
  assert.match(js, /radiograph-sam-lab/); assert.match(js, /radiograph-specialist-pilot/);
  assert.doesNotMatch(js, /innerHTML/, 'texto sólo con textContent');
});
