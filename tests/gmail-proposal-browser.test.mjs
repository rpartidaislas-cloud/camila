import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { existsSync, mkdirSync } from 'node:fs';

const require = createRequire(import.meta.url);
let chromium = null;
try { ({ chromium } = require('playwright')); } catch (_) {}
const fixture = pathToFileURL(fileURLToPath(new URL('./fixtures/smyl-gmail-preview.html', import.meta.url))).href;
const systemChrome = ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync);
const visualDir = process.env.SMYL_VISUAL_DIR || '';

test('Correo se mantiene legible y sin desborde en escritorio, tablet y celular', { skip: !chromium && 'sin Playwright', timeout: 120000 }, async () => {
  const browser = await chromium.launch(systemChrome ? { executablePath: systemChrome } : {});
  try {
    for (const viewport of [{ width: 1280, height: 850 }, { width: 820, height: 900 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport });
      const errors = []; page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(fixture); await page.waitForSelector('.gmail-console[data-state="ready"]');
      assert.equal(await page.locator('.gmail-console').isVisible(), true);
      assert.equal(await page.getByText('Remitentes de la clínica').isVisible(), true);
      assert.equal(await page.getByText('2 cuentas listas').isVisible(), true);
      assert.equal(await page.getByText('Envíos recientes').isVisible(), true);
      assert.equal(await page.locator('.gmail-account-card').count(), 2);
      const dimensions = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, viewport: innerWidth }));
      assert.ok(dimensions.width <= dimensions.viewport + 1, `${viewport.width}px: ${dimensions.width}px de contenido`);
      assert.deepEqual(errors, []);
      if (visualDir) {
        mkdirSync(visualDir, { recursive: true });
        await page.screenshot({ path: `${visualDir}/correo-${viewport.width}.png`, fullPage: true });
      }
      await page.locator('.gmail-account-card').first().getByRole('button', { name: 'Administrar' }).click();
      const dialog = page.locator('.gmail-manage-dialog[open]');
      assert.equal(await dialog.isVisible(), true);
      const box = await dialog.boundingBox();
      assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width + 1 && box.y + box.height <= viewport.height + 1, `${viewport.width}px: diálogo dentro de la pantalla`);
      if (visualDir && viewport.width === 390) await page.screenshot({ path: `${visualDir}/correo-cuenta-390.png` });
      await dialog.getByRole('button', { name: 'Cerrar' }).click();
      await page.close();
    }
  } finally { await browser.close(); }
});
