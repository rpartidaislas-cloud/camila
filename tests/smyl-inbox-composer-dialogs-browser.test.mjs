import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
// La página se sirve por HTTP local y no como file://: en Windows, Chromium no deja que la página lea el catálogo
// de emoji (assets/emoji/catalog-es-v1.json) con fetch desde file://, y la ventana mostraba «No se pudo cargar el catálogo.».
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  const file = path.resolve(root, '.' + decodeURIComponent(req.url.split('?')[0]));
  if (!file.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (error, body) => {
    if (error) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' }); res.end(body);
  });
});
let fixture;
const sizes = [[1440, 960], [1024, 900], [390, 844]];
let browser;
let skipReason;

before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  fixture = new URL('http://127.0.0.1:' + server.address().port + '/tests/fixtures/smyl-inbox-stage7-preview.html?focus=1&composer-tools=1');
  try {
    browser = await require('playwright').chromium.launch({
      executablePath: process.env.SMYL_CHROMIUM,
      args: ['--allow-file-access-from-files'],
    });
  } catch (error) {
    if (process.env.SMYL_CHROMIUM) throw error;
    skipReason = 'Se necesita Playwright con Chromium.';
  }
});
after(async () => { await browser?.close(); server.closeAllConnections?.(); await new Promise((resolve) => server.close(resolve)); });

async function openTool(page, name) {
  await page.locator('[data-compose-more]').click();
  await page.locator('[data-compose-' + name + ']').click();
}

async function checkLayout(page, dialog, name, width) {
  const metrics = await dialog.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return {
      x: Math.round(r.left), y: Math.round(r.top),
      width: Math.round(r.width), height: Math.round(r.height),
      horizontalOverflow: el.scrollWidth - el.clientWidth,
      clipped: r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1,
      offCenter: Math.abs((r.left + r.right) / 2 - innerWidth / 2),
    };
  });
  assert.ok(!metrics.clipped && metrics.horizontalOverflow <= 1 && metrics.offCenter <= 2, JSON.stringify(metrics));
  if (process.env.SMYL_QA_SHOTS) {
    await page.screenshot({path:path.join(process.env.SMYL_QA_SHOTS, name + '-' + width + '.png')});
  }
  return metrics;
}

for (const [width, height] of sizes) {
  test('El equipo puede redactar una respuesta y buscar emoji en el chat a ' + width + ' px', async (t) => {
    if (!browser) return t.skip(skipReason);
    const page = await browser.newPage({viewport:{width, height}, hasTouch:width < 500});
    t.after(() => page.close());
    page.setDefaultTimeout(6500);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(fixture.href + (width < 500 ? '&mobile=1' : ''));
    await page.waitForSelector('html[data-preview-ready="true"]');
    const input = page.locator('#smyl-inbox-message');
    await input.fill('Texto final');
    await input.evaluate((el) => el.setSelectionRange(0, 5));
    await openTool(page, 'emoji');
    const emoji = page.locator('[data-emoji-dialog][open]');
    const next = emoji.getByRole('button', {name:'Siguiente', exact:true});
    // Si no aparece, la falla dice qué muestra la ventana (p. ej. «No se pudo cargar el catálogo.» si falla la carga del JSON).
    await next.waitFor().catch(async (error) => {
      const seen = await page.evaluate(() => {
        const d = document.querySelector('[data-emoji-dialog]');
        return { abierta: Boolean(d && d.open), estado: d?.querySelector('.smyl-emoji-status')?.textContent || null,
          botones: Array.from(d?.querySelectorAll('.smyl-emoji-footer button') || []).map((b) => b.textContent + (b.hidden ? ' (oculto)' : '')),
          emojis: d?.querySelectorAll('.smyl-emoji-item').length || 0 };
      });
      throw new Error('No apareció «Siguiente» en la ventana de emoji: ' + JSON.stringify(seen) + ' — ' + error.message.split('\n')[0]);
    });
    t.diagnostic('Catálogo ' + JSON.stringify(await checkLayout(page, emoji, 'catalogo', width)));
    const first = await emoji.locator('.smyl-emoji-item').first().textContent();
    await next.click();
    assert.notEqual(await emoji.locator('.smyl-emoji-item').first().textContent(), first);
    await emoji.locator('input[type="search"]').fill('diente');
    const tooth = emoji.getByRole('button', {name:'Insertar diente',exact:true});
    await tooth.waitFor();
    t.diagnostic('Emoji ' + JSON.stringify(await checkLayout(page, emoji, 'emoji', width)));
    await tooth.click();
    assert.equal(await input.inputValue(), '🦷 final');

    await openTool(page, 'quick');
    const quick = page.locator('[data-quick-dialog][open]');
    await quick.locator('[data-quick-new]').click();
    await quick.locator('[name="shortcut"]').fill('saludo');
    await quick.locator('[name="replyText"]').fill('Buen día');
    t.diagnostic('Redacción ' + JSON.stringify(await checkLayout(page, quick, 'respuesta', width)));
    await quick.locator('[data-quick-save]').click();
    const saved = quick.locator('.smyl-inbox-quick-row').filter({hasText:'Buen día'});
    await saved.waitFor();
    t.diagnostic('Biblioteca ' + JSON.stringify(await checkLayout(page, quick, 'respuesta-lista', width)));
    await saved.click();
    assert.equal(await input.inputValue(), '🦷Buen día final');
    await openTool(page, 'quick');
    await quick.locator('[data-quick-search]').fill('saludo');
    await quick.getByRole('button', {name:'Editar /saludo', exact:true}).click();
    await quick.locator('[name="replyText"]').fill('Hola de nuevo');
    await quick.locator('[data-quick-save]').click();
    await quick.locator('.smyl-inbox-quick-row').filter({hasText:'Hola de nuevo'}).waitFor();
    await page.keyboard.press('Escape');
    await quick.waitFor({state:'hidden'});
    await input.fill('/saludo');
    await quick.waitFor();
    t.diagnostic('Atajo ' + JSON.stringify(await checkLayout(page, quick, 'respuesta-atajo', width)));
    await quick.locator('.smyl-inbox-quick-row').filter({hasText:'Hola de nuevo'}).click();
    assert.equal(await input.inputValue(), 'Hola de nuevo');
    await openTool(page, 'quick');
    await quick.getByRole('button', {name:'Editar /saludo', exact:true}).click();
    page.once('dialog', (confirm) => confirm.accept());
    await quick.locator('[data-quick-delete]').click();
    await quick.locator('[data-quick-new]').waitFor();
    assert.equal(await quick.getByRole('button', {name:'Editar /saludo', exact:true}).count(), 0);
    await page.keyboard.press('Escape');
    await input.fill('hola, me gustaria conocer tus opciones me ayudas');
    await openTool(page, 'rewrite');
    await page.locator('[data-copilot-draft]').getByText('Texto corregido en la caja. Revísalo antes de enviar.').waitFor();
    assert.equal(await input.inputValue(), 'Hola, me gustaría conocer tus opciones. ¿Podrías ayudarme?');
    if (process.env.SMYL_QA_SHOTS) await page.screenshot({path:path.join(process.env.SMYL_QA_SHOTS, 'redaccion-aplicada-' + width + '.png')});
    await page.locator('[data-copilot-draft]').getByRole('button', {name:'Deshacer', exact:true}).click();
    assert.equal(await input.inputValue(), 'hola, me gustaria conocer tus opciones me ayudas');
    const composerMetrics = await page.locator('[data-compose-surface]').evaluate((el) => {
      const outer = el.parentElement.getBoundingClientRect();
      const inner = el.getBoundingClientRect();
      return {leftGap:Math.round(inner.left-outer.left), rightGap:Math.round(outer.right-inner.right), width:Math.round(inner.width)};
    });
    assert.ok(composerMetrics.leftGap <= 34 && composerMetrics.rightGap <= 34 && Math.abs(composerMetrics.leftGap-composerMetrics.rightGap) <= 1, JSON.stringify(composerMetrics));
    assert.doesNotMatch(await page.locator('[data-inbox-composer]').innerText(), /borrador/i);
    assert.deepEqual(errors, []);
  });
}

// Al terminar de cargar una fuente de respuestas, la lista se volvía a dibujar aunque no cambiara: si la pulsación caía en el
// botón viejo y la liberación en el nuevo, el clic se perdía y el atajo «/…» se quedaba en la caja (falla intermitente).
test('Respuestas rápidas: redibujar la lista sin cambios no pierde el clic en curso', async (t) => {
  if (!browser) return t.skip(skipReason);
  const page = await browser.newPage({viewport:{width:1024, height:900}});
  t.after(() => page.close());
  page.setDefaultTimeout(6500);
  await page.goto(fixture.href);
  await page.waitForSelector('html[data-preview-ready="true"]');
  const input = page.locator('#smyl-inbox-message');
  await input.fill('/valoracion');
  const quick = page.locator('[data-quick-dialog][open]');
  const row = quick.locator('.smyl-inbox-quick-row').filter({hasText:'/valoracion'});
  await row.waitFor();
  await page.waitForFunction(() => !/Actualizando/.test(document.querySelector('[data-quick-summary]').textContent));
  const handle = await row.elementHandle();
  const redraw = () => page.evaluate(() => document.querySelector('[data-quick-search]').dispatchEvent(new Event('input')));
  await redraw();
  assert.equal(await handle.evaluate((el) => el.isConnected), true, 'el botón sigue siendo el mismo');
  const box = await row.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await redraw();
  await page.mouse.up();
  await quick.waitFor({state:'hidden'});
  assert.match(await input.inputValue(), /^Hola, con gusto te ayudamos a agendar tu valoración dental\./);
});

// El evento close de <dialog> llega en una tarea aparte. Si la ventana de respuestas se volvía a abrir antes (escribiendo
// «/atajo» justo después de cerrarla), ese cierre atrasado soltaba la sesión nueva y elegir una respuesta no hacía nada.
test('Respuestas rápidas: reabrir la ventana antes de que llegue el cierre anterior conserva la sesión', async (t) => {
  if (!browser) return t.skip(skipReason);
  const page = await browser.newPage({viewport:{width:1024, height:900}});
  t.after(() => page.close());
  page.setDefaultTimeout(6500);
  await page.goto(fixture.href);
  await page.waitForSelector('html[data-preview-ready="true"]');
  const input = page.locator('#smyl-inbox-message');
  await input.fill('');
  await openTool(page, 'quick');
  const quick = page.locator('[data-quick-dialog][open]');
  await quick.locator('.smyl-inbox-quick-row').first().waitFor();
  await page.evaluate(() => {
    document.querySelector('[data-quick-dialog]').close();
    document.querySelector('[data-compose-quick]').click();
  });
  const row = quick.locator('.smyl-inbox-quick-row').filter({hasText:'/valoracion'});
  await row.waitFor();
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 50)));
  await row.click();
  await quick.waitFor({state:'hidden'});
  assert.match(await input.inputValue(), /^Hola, con gusto te ayudamos a agendar tu valoración dental\./);
});
