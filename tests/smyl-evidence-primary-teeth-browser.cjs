// Fotos y radiografías con piezas temporales (Fase 3c) en un navegador real, con la página de QA de datos inventados.
// Uso: PLAYWRIGHT_MODULE=/ruta/node_modules/playwright SMYL_SHOTS_DIR=/ruta/capturas node tests/smyl-evidence-primary-teeth-browser.cjs
// No hay red ni datos reales: los archivos se sirven desde el repositorio con page.route.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
const shots = process.env.SMYL_SHOTS_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'smyl-evidencia-temporales-'));
fs.mkdirSync(shots, { recursive: true });
const page0 = 'http://fixture.test/tests/fixtures/smyl-evidence-primary-preview.html';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
async function serve(ctx) {
  await ctx.route('http://fixture.test/**', route => {
    const f = path.join(root, decodeURIComponent(new URL(route.request().url()).pathname));
    if (!f.startsWith(root) || !fs.existsSync(f)) return route.fulfill({ status: 404, body: '' });
    route.fulfill({ status: 200, contentType: types[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) });
  });
}

(async () => {
  const browser = await chromium.launch();
  try {
    for (const [w, h] of [[1280, 900], [390, 844]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } });
      await serve(ctx);
      const p = await ctx.newPage();
      const errors = [];
      p.on('pageerror', e => errors.push(e.message));
      // Fotografía: la pieza 55 asignada se ve en la fila temporal y el selector ofrece el grupo «Dientes temporales».
      await p.goto(page0 + '?m=photo'); await p.waitForTimeout(400);
      assert.equal(await p.evaluate(() => document.querySelector('.pr-map')?.dataset.dentition), 'mixed');
      assert.equal(await p.locator('.pr-map .dr-tooth[data-tooth-set="primary"]').count(), 20);
      assert.equal(await p.locator('.pr-map .dr-tooth[data-tooth="55"].pr-tooth-pending').count(), 1, 'la 55 aparece «por revisar» en la fila temporal');
      assert.match(await p.locator('.pr-map-panel .pr-help').first().innerText(), /Dentición mixta/);
      await p.locator('.pr-finding.pr-pending').first().click(); await p.waitForTimeout(250);
      const select = p.locator('select[id$="-tooth"]');
      assert.equal(await select.inputValue(), '55');
      assert.equal(await select.locator('optgroup[label="Dientes temporales"] option').count(), 20);
      assert.equal(await select.locator('option').count(), 1 + 32 + 20);
      await select.evaluate(s => { s.size = 14; }); await select.scrollIntoViewIfNeeded();
      await p.screenshot({ path: path.join(shots, `foto-selector-${w}.png`) });
      await select.evaluate(s => s.removeAttribute('size'));
      await select.selectOption('85'); await p.waitForTimeout(250);
      assert.equal(await p.locator('.pr-map .dr-tooth[data-tooth="85"].pr-tooth-pending').count(), 1, 'al cambiar a 85 la marca se mueve');
      await p.evaluate(() => window.scrollTo(0, 0)); await p.screenshot({ path: path.join(shots, `foto-mapa-${w}.png`) });
      // Radiografía: el selector de la señal activa ofrece los 20 temporales y elegir uno actualiza la pieza.
      await p.goto(page0 + '?m=rx'); await p.waitForTimeout(300);
      await p.click('#open'); await p.waitForTimeout(800);
      await p.getByRole('button', { name: /Revisar 2 señales/ }).click(); await p.waitForTimeout(400);
      const trigger = p.locator('[data-rr-tooth-trigger]').first();
      assert.match(await trigger.innerText(), /Pieza FDI 75/);
      await trigger.click(); await p.waitForTimeout(250);
      const primary = p.locator('.rr-tooth-primary select');
      assert.equal(await primary.locator('option').count(), 21);
      assert.equal(await primary.inputValue(), '75');
      await p.locator('.rr-tooth-dock').scrollIntoViewIfNeeded();
      assert.ok(await primary.isVisible(), 'el selector de temporales es visible sin recortarse');
      await p.screenshot({ path: path.join(shots, `rx-selector-${w}.png`) });
      await primary.selectOption('85'); await p.waitForTimeout(300);
      assert.match(await p.locator('[data-rr-tooth-trigger]').first().innerText(), /Pieza FDI 85/);
      assert.deepEqual(errors, []);
      await ctx.close();
    }
    console.log('OK · capturas en ' + shots);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
