import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
// fileURLToPath y no URL.pathname: en Windows pathname da «/C:/…» y deja los espacios como %20 (la página no cargaba).
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let chromium = null;
try { ({ chromium } = require('playwright')); } catch (e) { chromium = null; }
const shots = process.env.SMYL_QA_SHOTS || '';
if (shots) fs.mkdirSync(shots, { recursive: true });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };

test('Inventario: identidad de operaciones, conteo, existencia utilizable, historial, importación y ficha', { skip: chromium ? false : 'Playwright/Chromium no disponible', timeout: 180000 }, async (t) => {
  const server = http.createServer((req, res) => {
    const file = path.resolve(root, '.' + decodeURIComponent(req.url.split('?')[0]));
    if (!file.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
    try { const body = fs.readFileSync(file); res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' }); res.end(body); } catch (e) { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise((r) => { server.close(r); if (server.closeAllConnections) server.closeAllConnections(); }));
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(8000);
  const url = 'http://127.0.0.1:' + server.address().port + '/tests/fixtures/smyl-inventory-accuracy-preview.html';
  const busy = () => page.waitForFunction(() => document.querySelector('#p-inventario')?.getAttribute('aria-busy') === 'false');
  const acc = (fn, arg) => page.evaluate(fn, arg);
  const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, name + '.png'), fullPage: true }); };
  await page.goto(url);
  await busy();
  const dialog = page.locator('#inventory-dialog');
  const stock = page.locator('[data-inventory-panel="stock"]');
  const plainItem = await page.evaluate(() => window.__inventoryIDs.I);

  await t.test('existencia física y utilizable se distinguen y el aviso de reposición usa la utilizable', async () => {
    const resin = stock.locator('.inventory-product').filter({ hasText: 'Resina compuesta A2' });
    const text = await resin.first().innerText();
    assert.match(text, /utilizables/);
    assert.match(text, /vencidas/);
    assert.match(text, /Por reponer/);
    await resin.first().locator('summary').click();
    assert.match(await resin.first().innerText(), /vencidas, no cuentan/);
    await shot('productos-utilizable-1440');
  });

  await t.test('preparación guiada y contexto de sucursal/almacén', async () => {
    const card = page.locator('.inventory-readiness');
    assert.equal(await card.count(), 1);
    assert.match(await card.innerText(), /Preparación del inventario/);
    await card.locator('summary').click();
    assert.match(await card.innerText(), /Proveedores/);
    assert.match(await card.innerText(), /Mínimos/);
    assert.match(await page.locator('#inventory-context').innerText(), /Viendo/);
    await stock.locator('[data-section="catalog"][data-focus="inventory-locations"]').first().waitFor({ state: 'visible' });
    assert.equal(await stock.locator('[data-section="catalog"][data-focus="inventory-kits"]').first().isVisible(), true, 'Almacenes y Kits son visibles para quien administra');
  });

  await t.test('doble clic en «Confirmar materiales» guarda una sola operación', async () => {
    await page.getByRole('tab', { name: 'Movimientos', exact: true }).click();
    await page.locator('#inventory-use-material').click();
    await dialog.locator('select[name="source"]').selectOption({ index: 1 });
    await dialog.locator('[data-field="item"]').first().selectOption(plainItem);
    await dialog.locator('[data-field="quantity"]').first().fill('2');
    await dialog.locator('[name="reason"]').fill('Prueba de doble clic');
    await dialog.getByRole('button', { name: /Confirmar/ }).last().dblclick();
    await dialog.waitFor({ state: 'hidden' });
    await busy();
    const state = await acc(() => ({ posts: window.__acc.posts.length, movements: window.__acc.movements.length }));
    assert.deepEqual(state, { posts: 1, movements: 1 });
  });

  await t.test('respuesta perdida: se consulta el resultado antes de repetir y no se duplica', async () => {
    await acc(() => { window.__acc.posts.length = 0; window.__acc.loseNext = true; });
    const before = await acc(() => window.__acc.movements.length);
    await page.locator('#inventory-use-material').click();
    await dialog.locator('select[name="source"]').selectOption({ index: 1 });
    await dialog.locator('[data-field="item"]').first().selectOption(plainItem);
    await dialog.locator('[data-field="quantity"]').first().fill('1');
    await dialog.locator('[name="reason"]').fill('Prueba de respuesta perdida');
    await dialog.getByRole('button', { name: /Confirmar/ }).last().click();
    await dialog.waitFor({ state: 'hidden' });
    await busy();
    const after = await acc(() => ({ movements: window.__acc.movements.length, posts: window.__acc.posts.length }));
    assert.equal(after.movements, before + 1, 'el servidor recibió la operación una sola vez');
    assert.equal(after.posts, 1, 'no hubo un segundo envío: primero se consultó el resultado');
  });

  await t.test('sin poder confirmar el resultado, el reintento usa la MISMA clave y el diálogo conserva los datos', async () => {
    await acc(() => { window.__acc.posts.length = 0; window.__acc.loseNext = true; window.__acc.statusFails = true; });
    const before = await acc(() => window.__acc.movements.length);
    await page.locator('#inventory-use-material').click();
    await dialog.locator('select[name="source"]').selectOption({ index: 1 });
    await dialog.locator('[data-field="item"]').first().selectOption(plainItem);
    await dialog.locator('[data-field="quantity"]').first().fill('3');
    await dialog.locator('[name="reason"]').fill('Prueba de reintento');
    const confirm = dialog.getByRole('button', { name: /Confirmar/ }).last();
    await confirm.click();
    await dialog.locator('[data-dialog-error]').waitFor({ state: 'visible' });
    assert.ok(await dialog.isVisible(), 'el formulario no se cierra ni se pierde');
    assert.equal(await dialog.locator('[name="reason"]').inputValue(), 'Prueba de reintento');
    await acc(() => { window.__acc.statusFails = false; });
    await confirm.click();
    await dialog.waitFor({ state: 'hidden' });
    await busy();
    const state = await acc(() => ({ keys: [...new Set(window.__acc.posts.map((x) => x.p_idempotency_key))].length, posts: window.__acc.posts.length, movements: window.__acc.movements.length }));
    assert.equal(state.posts, 2, 'dos envíos');
    assert.equal(state.keys, 1, 'con la misma clave de idempotencia');
    assert.equal(state.movements, before + 1, 'un solo movimiento en el servidor');
  });

  await t.test('conteo físico: si cambió el inventario mientras se contaba, no guarda y marca las líneas', async () => {
    await page.getByRole('tab', { name: 'Movimientos', exact: true }).click();
    await page.locator('#inventory-count').click();
    await dialog.locator('select[name="loc"]').selectOption({ index: 1 });
    await dialog.locator('input[data-k]').first().waitFor();
    const key = await dialog.locator('input[data-k]').first().getAttribute('data-k');
    const [itemId, lotId] = key.split('|');
    await dialog.locator('input[data-k]').first().fill('1');
    await acc(([i, l]) => { window.__acc.countConflict = [{ item_id: i, lot_id: l || null, expected: 2, current: 1 }]; }, [itemId, lotId]);
    await dialog.getByRole('button', { name: 'Registrar ajustes' }).click();
    await page.locator('#inventory-confirm [data-confirm-yes]').click();
    await dialog.locator('[data-dialog-error]').waitFor({ state: 'visible' });
    assert.match(await dialog.locator('[data-dialog-error]').innerText(), /cambió mientras contabas/);
    assert.ok(await dialog.locator('.inventory-count-changed').count() >= 1, 'la línea cambiada queda marcada');
    assert.equal(await dialog.locator('input[data-k]').first().inputValue(), '', 'se pide volver a contar esa línea');
    await shot('conteo-conflicto-1440');
    await acc(() => { window.__acc.countConflict = null; });
    await dialog.locator('input[data-k]').first().fill('1');
    await dialog.getByRole('button', { name: 'Registrar ajustes' }).click();
    await page.locator('#inventory-confirm [data-confirm-yes]').click();
    await dialog.waitFor({ state: 'hidden' });
    const counts = await acc(() => window.__acc.counts.map((c) => ({ key: c.p_idempotency_key, lines: c.p_lines.length })));
    assert.equal(counts.length, 2);
    assert.notEqual(counts[0].key, counts[1].key, 'tras un conflicto el conteo nuevo es una operación nueva');
  });

  await t.test('historial: paginación, búsqueda y filtros en servidor; estado vacío con «Limpiar filtros»', async () => {
    await busy();
    await page.getByRole('tab', { name: 'Movimientos', exact: true }).click();
    const list = page.locator('#inventory-movements .inventory-movement');
    await list.first().waitFor();
    assert.equal(await list.count(), 50);
    assert.match(await page.locator('#inventory-history-summary').innerText(), /Mostrando 50 de 130/);
    await page.locator('[data-history-more]').click();
    await page.waitForFunction(() => document.querySelectorAll('#inventory-movements .inventory-movement').length === 100);
    await page.locator('#inventory-history-q').fill('prueba 77');
    await page.waitForFunction(() => document.querySelectorAll('#inventory-movements .inventory-movement').length === 1);
    assert.equal((await acc(() => window.__acc.historyCalls.at(-1))).p_search, 'prueba 77');
    await page.locator('#inventory-history-q').fill('no existe jamás');
    await page.locator('[data-history-clear]').first().waitFor();
    assert.match(await page.locator('#inventory-movements').innerText(), /Ningún movimiento coincide/);
    await page.locator('#inventory-movements [data-history-clear]').click();
    await page.waitForFunction(() => document.querySelectorAll('#inventory-movements .inventory-movement').length === 50);
    await shot('historial-1440');
  });

  await t.test('importación CSV: controles configurables, revisión y envío atómico', async () => {
    await page.getByRole('tab', { name: 'Productos', exact: true }).click();
    await page.locator('.inventory-product-tools summary').click();
    await page.getByRole('button', { name: 'Administrar catálogo' }).click();
    await page.getByRole('button', { name: 'Importar CSV' }).click();
    const csv = 'sku,nombre,categoria,unidad,existencia,controla_caducidad,lote,caducidad\nANE-1,Anestesia,medicamento,cartucho,10,sí,L-1,2027-06-30\nSED-1,Seda dental,material,pieza,5,no,,\nIMP-1,Implante,implante,pieza,,,,';
    await dialog.locator('input[type=file]').setInputFiles({ name: 'insumos.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await dialog.locator('.inventory-import-review').waitFor();
    const review = await dialog.locator('.inventory-import-review').innerText();
    assert.match(review, /Anestesia[\s\S]*Lote · Caducidad/);
    assert.match(review, /Seda dental[\s\S]*Sin controles/);
    await dialog.locator('input[name="dTrace"]').check();
    assert.match(await dialog.locator('.inventory-import-review').innerText(), /Implante[\s\S]*Lote · Paciente/, 'los valores por omisión se aplican a las filas sin columna');
    await dialog.locator('select[name="loc"]').selectOption({ index: 1 });
    await dialog.getByRole('button', { name: 'Importar' }).click();
    await dialog.waitFor({ state: 'hidden' });
    const sent = await acc(() => window.__acc.imports[0]);
    const rows = Object.fromEntries(sent.p_rows.map((r) => [r.sku, r]));
    assert.equal(rows['ANE-1'].track_expiry, true); assert.equal(rows['ANE-1'].track_lot, true); assert.equal(rows['ANE-1'].lot_code, 'L-1'); assert.equal(rows['ANE-1'].expires_on, '2027-06-30');
    assert.equal(rows['SED-1'].track_lot, true, 'el valor por omisión «paciente» exige lote'); assert.equal(rows['IMP-1'].requires_patient_trace, true);
  });

  await t.test('ficha de producto con acciones en contexto', async () => {
    await busy();
    await page.getByRole('tab', { name: 'Productos', exact: true }).click();
    await stock.locator('.inventory-product-name').first().click();
    await dialog.locator('.inventory-ficha').waitFor();
    const text = await dialog.locator('.inventory-ficha').innerText();
    for (const part of ['Existencias', 'Proveedores y precios', 'Precio de referencia', 'Última compra', 'Costo histórico', 'Últimos movimientos']) assert.match(text, new RegExp(part));
    await dialog.locator('[data-ficha-moves] li').first().waitFor();
    await shot('ficha-1440');
    await dialog.locator('[data-act="use"]').click();
    assert.ok(await dialog.locator('[data-field="item"]').first().inputValue(), 'Registrar uso abre con el producto ya elegido');
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
  });

  await t.test('un error de consulta no se presenta como cero existencias', async () => {
    await acc(() => { window.__acc.snapshotFails = true; });
    await page.evaluate(() => window.SmylInventory.reload());
    await page.locator('#inventory-stock [data-state="error"]').waitFor();
    const text = await page.locator('#inventory-stock').innerText();
    assert.match(text, /No pudimos consultar el inventario/);
    assert.doesNotMatch(text, /Agrega tu primer producto|Sin productos/);
    await shot('error-consulta-1440');
    await acc(() => { window.__acc.snapshotFails = false; });
    await page.locator('[data-inventory-retry]').click();
    await busy();
    await stock.locator('.inventory-product').first().waitFor();
  });

  await t.test('filtro sin resultados ofrece «Ver todos»', async () => {
    await page.locator('#inventory-search').fill('zzzz-no-existe');
    await page.locator('[data-clear-filters]').first().waitFor();
    assert.match(await stock.innerText(), /Sin productos en este filtro/);
    await page.locator('[data-clear-filters]').first().click();
    assert.ok(await stock.locator('.inventory-product').count() > 0);
  });

  await t.test('computadora, tableta y celular sin desbordes', async () => {
    for (const [label, width] of [['desktop', 1440], ['tablet', 834], ['mobile', 390]]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'sin scroll horizontal en ' + label);
      await shot('productos-' + label);
    }
    await page.setViewportSize({ width: 390, height: 900 });
    await stock.locator('.inventory-product-name').first().click();
    await dialog.locator('.inventory-ficha').waitFor();
    assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth + 1), 'la ficha cabe en el celular');
    const heights = await dialog.locator('.inventory-ficha-actions .btn').evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().height));
    assert.ok(heights.every((h) => h >= 40), 'acciones táctiles de al menos 40 px');
    await shot('ficha-mobile');
    await dialog.getByRole('button', { name: 'Cerrar' }).last().click();
  });

  assert.deepEqual(errors, [], 'sin errores de JavaScript en la página');
});
