import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
let chromium = null;
try { ({ chromium } = require('playwright')); } catch (_) {}
const fixture = pathToFileURL(fileURLToPath(new URL('./fixtures/smyl-gmail-preview.html', import.meta.url))).href;

test('Correo se mantiene legible y sin desborde en escritorio, tablet y celular', { skip: !chromium && 'sin Playwright', timeout: 120000 }, async () => {
  const browser = await chromium.launch();
  try {
    for (const viewport of [{ width: 1280, height: 850 }, { width: 820, height: 900 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewportSize: viewport });
      const errors = []; page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(fixture); await page.waitForSelector('.gmail-settings[data-state="ready"]');
      assert.equal(await page.locator('.gmail-settings').isVisible(), true);
      assert.equal(await page.getByText('Correo conectado y verificado').isVisible(), true);
      assert.equal(await page.getByText('Envíos recientes').isVisible(), true);
      const dimensions = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, viewport: innerWidth }));
      assert.ok(dimensions.width <= dimensions.viewport + 1, `${viewport.width}px: ${dimensions.width}px de contenido`);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});
