// Humo de navegador del alta simple de Inventarios (maqueta con datos ficticios: tests/fixtures/smyl-inventory-simple-preview.html).
//   NODE_PATH=$(npm root -g) node tests/qa/inventario-simple-smoke.cjs      (requiere Playwright y Chromium; SHOT_DIR=carpeta guarda capturas)
// Comprueba: el alta pregunta nombre, cómo se usa, cuántos tienes y cuándo avisar; sugiere el modo por el nombre y lo cambia a mano; la unidad la fija el modo
// (envase / pieza, nunca gramos); lo demás vive en «Más opciones»; guarda con usage_mode, existencia inicial y aviso; «Productos típicos» crea varios de una vez.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.resolve(__dirname, '..', '..');
const shots = process.env.SHOT_DIR || os.tmpdir();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const f = path.join(root, decodeURIComponent(req.url.split('?')[0]));
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
});
server.listen(0, '127.0.0.1', async () => {
  const b = await chromium.launch();
  let failures = 0;
  const check = (c, m) => { console.log((c ? 'ok · ' : 'FALLA · ') + m); if (!c) failures += 1; };
  for (const [name, w, h] of [['escritorio', 1280, 900], ['celular', 390, 844]]) {
    const page = await b.newPage({ viewport: { width: w, height: h } }); const errs = [];
    page.on('pageerror', e => errs.push(e.message.slice(0, 200))); page.on('dialog', d => d.accept());
    await page.goto(`http://127.0.0.1:${server.address().port}/tests/fixtures/smyl-inventory-simple-preview.html`);
    await page.waitForFunction(() => document.querySelector('#p-inventario')?.getAttribute('aria-busy') === 'false', null, { timeout: 15000 });
    await page.evaluate(() => { window.__inventoryCalls.length = 0; });
    await page.click('#inventory-create-product'); await page.waitForSelector('#inventory-dialog [data-simple]');
    const dlg = page.locator('#inventory-dialog');
    check(await dlg.locator('input[name=simpleName]').isVisible() && await dlg.locator('input[name=have]').isVisible(), `${name}: el alta pregunta nombre y cuántos tienes`);
    check(await dlg.locator('input[name=usageMode]').count() === 3, `${name}: tres formas de usarlo`);
    check(!(await dlg.locator('input[name=sku]').isVisible()) && !(await dlg.locator('input[name=barcode]').isVisible()), `${name}: código, barras y demás quedan ocultos en «Más opciones»`);
    check(!(await dlg.locator('input[name=unit]').isVisible()) && !(await dlg.locator('input[name=min]').isVisible()), `${name}: la unidad y el mínimo no se preguntan`);
    await dlg.locator('input[name=simpleName]').fill('Resina compuesta A2');
    check(await dlg.locator('input[name=usageMode][value=container]').isChecked() && !(await dlg.locator('[data-mode-hint]').isHidden()), `${name}: el nombre sugiere «dura varios pacientes»`);
    check(/envases/.test(await dlg.locator('[data-have-unit]').innerText()) && !/gramo|\bml\b/i.test(await dlg.innerText()), `${name}: se cuenta en envases, sin gramos`);
    await dlg.locator('input[name=have]').fill('3'); await dlg.locator('input[name=alertAt]').fill('1');
    await page.screenshot({ path: path.join(shots, `inventario-simple-alta-${name}.png`) });
    await dlg.locator('details.inventory-more > summary').click();
    check(await dlg.locator('input[name=barcode]').isVisible(), `${name}: «Más opciones» muestra los campos avanzados`);
    await dlg.locator('details.inventory-more > summary').click();
    await dlg.locator('button.btn-primary').last().click();
    await page.waitForFunction(() => window.__inventoryCalls.some(c => c.rpc === 'smyl_create_inventory_item'), null, { timeout: 8000 }).catch(() => {});
    const call = await page.evaluate(() => window.__inventoryCalls.find(c => c.rpc === 'smyl_create_inventory_item'));
    check(call && call.args.p_item.usage_mode === 'container' && call.args.p_item.unit === 'envase' && call.args.p_item.name === 'Resina compuesta A2', `${name}: guarda como envase ${JSON.stringify(call && { m: call.args.p_item.usage_mode, u: call.args.p_item.unit })}`);
    check(call && call.args.p_setup.quantity === 3 && call.args.p_setup.minimum === 1 && call.args.p_setup.target === 2, `${name}: existencia 3, avisa al llegar a 1 (objetivo 2) ${JSON.stringify(call && call.args.p_setup)}`);
    // Una pieza elegida a mano, sin existencia ni aviso.
    await page.waitForTimeout(500);
    await page.evaluate(() => { window.__inventoryCalls.length = 0; });
    await page.click('#inventory-create-product'); await page.waitForSelector('#inventory-dialog [data-simple]');
    await dlg.locator('input[name=simpleName]').fill('Producto raro');
    check(await dlg.locator('input[name=usageMode][value=piece]').isChecked() && await dlg.locator('[data-mode-hint]').isHidden(), `${name}: sin sugerencia se queda en «se gasta completo»`);
    await dlg.locator('label.inventory-mode', { hasText: 'Instrumental' }).click();
    check(await dlg.locator('[data-alert-wrap]').isHidden(), `${name}: el instrumental no pide aviso`);
    await dlg.locator('input[name=simpleName]').fill('Fresas');
    check(await dlg.locator('input[name=usageMode][value=tool]').isChecked(), `${name}: lo elegido a mano no lo pisa la sugerencia`);
    await dlg.locator('input[name=simpleName]').fill('');
    await dlg.locator('button.btn-primary').last().click();
    check(/nombre/i.test(await dlg.locator('[data-form-error]').innerText()), `${name}: sin nombre avisa «Escribe el nombre del producto»`);
    await dlg.locator('[data-close]').first().click();
    check(!errs.filter(e => !/ERR_FAILED/.test(e)).length, `${name}: sin errores de página ${JSON.stringify(errs.slice(0, 2))}`);
    check(!(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), `${name}: sin scroll horizontal`);
    await page.close();
  }
  // Productos típicos
  const page = await b.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(`http://127.0.0.1:${server.address().port}/tests/fixtures/smyl-inventory-simple-preview.html`);
  await page.waitForFunction(() => document.querySelector('#p-inventario')?.getAttribute('aria-busy') === 'false', null, { timeout: 15000 });
  await page.evaluate(() => { window.__inventoryCalls.length = 0; });
  await page.evaluate(() => document.querySelector('[data-starter-menu]').click());
  await page.waitForSelector('#inventory-dialog .inventory-starter');
  const dlg = page.locator('#inventory-dialog');
  check(await dlg.locator('[data-pick]').count() >= 20 && await dlg.locator('[data-go]').isDisabled(), 'productos típicos: lista el catálogo y no deja agregar sin marcar');
  await dlg.locator('[data-pick]').nth(0).check(); await dlg.locator('[data-pick]').nth(17).check();
  await dlg.locator('[data-have]').nth(17).fill('2');
  check(/Agregar 2 productos/.test(await dlg.locator('[data-go]').innerText()), 'productos típicos: cuenta lo marcado');
  await page.screenshot({ path: path.join(shots, 'inventario-simple-tipicos-escritorio.png') });
  await dlg.locator('[data-go]').click();
  await page.waitForFunction(() => window.__inventoryCalls.filter(c => c.rpc === 'smyl_create_inventory_item').length >= 2, null, { timeout: 8000 }).catch(() => {});
  const calls = await page.evaluate(() => window.__inventoryCalls.filter(c => c.rpc === 'smyl_create_inventory_item').map(c => ({ n: c.args.p_item.name, m: c.args.p_item.usage_mode, u: c.args.p_item.unit, q: c.args.p_setup.quantity })));
  check(calls.length === 2 && calls.some(c => c.m === 'container' && c.u === 'envase' && c.q === 2), `productos típicos: crea los marcados con su modo y existencia ${JSON.stringify(calls)}`);
  // «Se acabó un producto» (fase 2): buscar, terminar un envase y dejar en cero, con confirmación en dos toques.
  for (const [name, w, h] of [['escritorio', 1280, 900], ['celular', 390, 844]]) {
    const pg = await b.newPage({ viewport: { width: w, height: h } }); const errs = [];
    pg.on('pageerror', e => errs.push(e.message.slice(0, 200))); pg.on('dialog', d => d.accept());
    await pg.goto(`http://127.0.0.1:${server.address().port}/tests/fixtures/smyl-inventory-simple-preview.html`);
    await pg.waitForFunction(() => document.querySelector('#p-inventario')?.getAttribute('aria-busy') === 'false', null, { timeout: 15000 });
    await pg.evaluate(async () => { const r = window.__inventoryDB.smyl_inventory_items.find(i => /Resina/.test(i.name)); r.usage_mode = 'container'; await window.SmylInventory.reload(); window.__inventoryCalls.length = 0; });
    await pg.evaluate(() => { window.SmylInventory.openRanOut(); });
    await pg.waitForSelector('#inventory-ranout [data-q]');
    const dlg = pg.locator('#inventory-ranout');
    check(await dlg.locator('[data-item]').count() >= 2, `se acabó (${name}): lista los productos`);
    await dlg.locator('[data-q]').fill('resina');
    check(await dlg.locator('[data-item]').count() === 1, `se acabó (${name}): el buscador filtra`);
    await dlg.locator('[data-item]').first().click();
    check(await dlg.locator('[data-finish]').isVisible() && await dlg.locator('[data-depleted]').isVisible(), `se acabó (${name}): ofrece «Abrí uno nuevo» y «Ya no hay más»`);
    await pg.screenshot({ path: path.join(shots, `inventario-se-acabo-detalle-${name}.png`) });
    await dlg.locator('[data-finish]').click();
    await pg.waitForFunction(() => window.__inventoryCalls.some(c => c.rpc === 'smyl_post_inventory_movement'), null, { timeout: 8000 }).catch(() => {});
    const fin = await pg.evaluate(() => window.__inventoryCalls.find(c => c.rpc === 'smyl_post_inventory_movement'));
    check(fin && fin.args.p_movement_type === 'consumption' && fin.args.p_patient_id === null && fin.args.p_reason === 'Se terminó un envase' && fin.args.p_lines[0].quantity === 1, `se acabó (${name}): «Abrí uno nuevo» registra un consumo de un envase sin paciente ${JSON.stringify(fin && { t: fin.args.p_movement_type, r: fin.args.p_reason, q: fin.args.p_lines[0].quantity })}`);
    await pg.waitForSelector('#inventory-ranout .inventory-ranout-done', { timeout: 8000 }).catch(() => {});
    check(await dlg.locator('.inventory-ranout-done').count() === 1, `se acabó (${name}): avisa que quedó registrado`);
    await pg.evaluate(() => { window.__inventoryCalls.length = 0; });
    await dlg.locator('[data-depleted]').click();
    check(/otra vez/i.test(await dlg.locator('[data-depleted]').innerText()) && await pg.evaluate(() => !window.__inventoryCalls.some(c => c.rpc === 'smyl_post_inventory_movement')), `se acabó (${name}): «Ya no hay más» pide un segundo toque antes de dejar en cero`);
    await dlg.locator('[data-depleted]').click();
    await pg.waitForFunction(() => window.__inventoryCalls.some(c => c.rpc === 'smyl_post_inventory_movement'), null, { timeout: 8000 }).catch(() => {});
    const dep = await pg.evaluate(() => window.__inventoryCalls.find(c => c.rpc === 'smyl_post_inventory_movement'));
    check(dep && dep.args.p_movement_type === 'adjustment_out' && dep.args.p_reason === 'Se agotó: ya no hay más', `se acabó (${name}): el segundo toque deja en cero con un ajuste de salida ${JSON.stringify(dep && { t: dep.args.p_movement_type, r: dep.args.p_reason })}`);
    check(!errs.filter(e => !/ERR_FAILED/.test(e)).length, `se acabó (${name}): sin errores de página ${JSON.stringify(errs.slice(0, 2))}`);
    check(!(await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)), `se acabó (${name}): sin scroll horizontal`);
    await pg.close();
  }
  // Fase 3: aviso «se acaba en N semanas» en la lista y «Cuándo se acaba» en la ficha (rendimiento con datos ficticios).
  for (const [name, w, h] of [['escritorio', 1280, 900], ['celular', 390, 844]]) {
    const pg = await b.newPage({ viewport: { width: w, height: h } }); const errs = [];
    pg.on('pageerror', e => errs.push(e.message.slice(0, 200))); pg.on('dialog', d => d.accept());
    await pg.addInitScript(() => {
      let real; Object.defineProperty(window, 'sb', { configurable: true, get: () => real, set: v => {
        real = v; const original = v.rpc.bind(v);
        v.rpc = (name, args) => {
          if (name !== 'smyl_inventory_movements_page') return original(name, args);
          const item = (window.__inventoryDB.smyl_inventory_items || []).find(i => /Resina/.test(i.name));
          const rows = item ? Array.from({ length: 30 }, (_, i) => ({ total_count: 30, id: 'm' + i, movement_type: 'consumption', reason: 'Se terminó un envase', occurred_at: new Date(Date.now() - (i + 1) * 86400000).toISOString(), reversed: false, lines: [{ item_id: item.id, quantity: 1 }] })) : [];
          return Promise.resolve({ data: rows, error: null });
        };
      } });
      window.__forecastSetup = true;
    });
    await pg.addInitScript(() => { document.addEventListener('DOMContentLoaded', () => { (window.__inventoryDB.smyl_inventory_items || []).forEach(i => { if (/Resina/.test(i.name)) { i.usage_mode = 'container'; i.created_at = new Date(Date.now() - 200 * 86400000).toISOString(); } }); }); });
    await pg.goto(`http://127.0.0.1:${server.address().port}/tests/fixtures/smyl-inventory-simple-preview.html`);
    await pg.waitForFunction(() => document.querySelector('#p-inventario')?.getAttribute('aria-busy') === 'false', null, { timeout: 15000 });
    await pg.waitForSelector('#p-inventario .inventory-forecast', { timeout: 8000 }).catch(() => {});
    const chip = await pg.evaluate(() => (document.querySelector('#p-inventario .inventory-forecast') || {}).textContent || '');
    check(/^Se acaba en (menos de una semana|una semana|unas \d+ semanas)$/.test(chip), `cuándo se acaba (${name}): la lista avisa en el producto de envase «${chip}»`);
    check(await pg.evaluate(() => document.querySelectorAll('#p-inventario .inventory-forecast').length === 1), `cuándo se acaba (${name}): solo en el producto que lo necesita`);
    await pg.screenshot({ path: path.join(shots, `inventario-se-acaba-lista-${name}.png`) });
    await pg.evaluate(() => window.SmylInventoryUx.openProduct(window.__inventoryDB.smyl_inventory_items.find(i => /Resina/.test(i.name)).id));
    await pg.waitForSelector('#inventory-dialog [data-ficha-forecast]:not([hidden])', { timeout: 8000 }).catch(() => {});
    const ficha = await pg.evaluate(() => (document.querySelector('#inventory-dialog [data-ficha-forecast]') || {}).innerText || '');
    check(/Cuándo se acaba/.test(ficha) && /Usas cerca de/.test(ficha), `cuándo se acaba (${name}): la ficha explica cuánto se usa «${ficha.replace(/\s+/g, ' ').slice(0, 120)}»`);
    await pg.screenshot({ path: path.join(shots, `inventario-se-acaba-ficha-${name}.png`) });
    check(!errs.filter(e => !/ERR_FAILED/.test(e)).length, `cuándo se acaba (${name}): sin errores de página ${JSON.stringify(errs.slice(0, 2))}`);
    await pg.close();
  }
  // Fase 4: al terminar una cita cuyo kit se gasta completo, el material se descuenta solo y se puede deshacer.
  {
    const pg = await b.newPage({ viewport: { width: 390, height: 844 } }); const errs = [];
    pg.on('pageerror', e => errs.push(e.message.slice(0, 200)));
    await pg.goto(`http://127.0.0.1:${server.address().port}/tests/fixtures/smyl-inventory-simple-preview.html`);
    await pg.waitForFunction(() => document.querySelector('#p-inventario')?.getAttribute('aria-busy') === 'false', null, { timeout: 15000 });
    const info = await pg.evaluate(async () => {
      const db = window.__inventoryDB, svc = db.smyl_services[0], loc = db.smyl_inventory_locations[0];
      db.smyl_inventory_locations = [loc];
      const pieces = db.smyl_inventory_items.filter(i => i.usage_mode === 'piece' && !i.track_lot && !i.track_expiry).slice(0, 1);
      db.smyl_service_materials = pieces.map(i => ({ tenant_id: window.tenantId, service_id: svc.id, item_id: i.id, expected_quantity: 1 }));
      const app = { id: 'cita-auto', tenant_id: window.tenantId, service_id: svc.id, patient_id: null, status: 'completed', starts_at: new Date().toISOString() };
      db.smyl_appointments = [app];
      const realRpc = window.sb.rpc.bind(window.sb); window.sb.rpc = async (n, p) => { const r = await realRpc(n, p); return n === 'smyl_post_inventory_movement' ? { data: p.p_id, error: null } : r; };
      await window.SmylInventory.reload(); window.__inventoryCalls.length = 0;
      window.dispatchEvent(new CustomEvent('smyl:appointment-completed', { detail: { appointment: app } }));
      return { n: pieces.length };
    });
    await pg.waitForSelector('#inventory-material-toast', { timeout: 8000 }).catch(() => {});
    const toast = await pg.evaluate(() => (document.querySelector('#inventory-material-toast') || {}).innerText || '');
    const posts = await pg.evaluate(() => window.__inventoryCalls.filter(c => c.rpc === 'smyl_post_inventory_movement').map(c => ({ reason: c.args.p_reason, lines: c.args.p_lines.length, app: c.args.p_appointment_id })));
    check(info.n >= 1 && /Material descontado/.test(toast), `descuento automático: aviso «${toast.replace(/\s+/g, ' ').slice(0, 90)}»`);
    check(posts.length === 1 && posts[0].reason === 'Descuento automático del kit' && posts[0].app === 'cita-auto' && posts[0].lines === info.n, `descuento automático: un solo movimiento ligado a la cita ${JSON.stringify(posts)}`);
    check(await pg.evaluate(() => !!document.querySelector('#inventory-material-toast [data-undo]')), 'descuento automático: ofrece «Deshacer»');
    check(!errs.filter(e => !/ERR_FAILED/.test(e)).length, `descuento automático: sin errores de página ${JSON.stringify(errs.slice(0, 2))}`);
    await pg.screenshot({ path: path.join(shots, 'inventario-descuento-automatico-celular.png') });
    await pg.close();
  }
  // Fase 5: conteo rápido semanal (aviso, una cifra por producto, solo diferencias).
  for (const [name, w, h] of [['escritorio', 1280, 900], ['celular', 390, 844]]) {
    const pg = await b.newPage({ viewport: { width: w, height: h } }); const errs = [];
    pg.on('pageerror', e => errs.push(e.message.slice(0, 200)));
    await pg.goto(`http://127.0.0.1:${server.address().port}/tests/fixtures/smyl-inventory-simple-preview.html`);
    await pg.waitForFunction(() => document.querySelector('#p-inventario')?.getAttribute('aria-busy') === 'false', null, { timeout: 15000 });
    await pg.evaluate(async () => {
      const db = window.__inventoryDB, loc = db.smyl_inventory_locations[0]; db.smyl_inventory_locations = [loc];
      const item = db.smyl_inventory_items.find(i => /Guantes/.test(i.name)), real = window.sb.rpc.bind(window.sb);
      window.sb.rpc = async (n, p) => { const r = await real(n, p); return n === 'smyl_inventory_lot_stock' && Array.isArray(r.data) ? { data: r.data.concat([{ location_id: loc.id, item_id: item.id, lot_id: null, lot_code: '', serial_number: '', expires_on: null, on_hand: 80 }]), error: null } : r; };
      await window.SmylInventory.reload();
    });
    await pg.waitForSelector('#inventory-weekly [data-quick-count]', { timeout: 8000 }).catch(() => {});
    const banner = await pg.evaluate(() => (document.querySelector('#inventory-weekly') || {}).innerText || '');
    check(/Toca contar tu inventario/.test(banner) && /Aún no has contado/.test(banner), `conteo rápido (${name}): avisa que toca contar «${banner.replace(/\s+/g, ' ').slice(0, 80)}»`);
    await pg.screenshot({ path: path.join(shots, `inventario-conteo-aviso-${name}.png`) });
    await pg.click('#inventory-weekly [data-quick-count]'); await pg.waitForSelector('#inventory-dialog .inventory-quick-row', { timeout: 8000 }).catch(() => {});
    const nrows = await pg.evaluate(() => document.querySelectorAll('#inventory-dialog .inventory-quick-row').length);
    check(nrows >= 1, `conteo rápido (${name}): una cifra por producto (${nrows})`);
    await pg.screenshot({ path: path.join(shots, `inventario-conteo-rapido-${name}.png`) });
    await pg.evaluate(() => window.__inventoryCalls.splice(0));
    await pg.fill('#inventory-dialog .inventory-quick-row input', '77');
    await pg.click('#inventory-dialog button[type=submit]');
    await pg.waitForSelector('#inventory-confirm[open] [data-confirm-yes]', { timeout: 8000 }).catch(() => {});
    await pg.click('#inventory-confirm [data-confirm-yes]').catch(() => {});
    await pg.waitForFunction(() => window.__inventoryCalls.some(c => c.rpc === 'smyl_post_inventory_count'), null, { timeout: 8000 }).catch(() => {});
    const call = await pg.evaluate(() => (window.__inventoryCalls.find(c => c.rpc === 'smyl_post_inventory_count') || {}).args || null);
    check(!!call && call.p_lines.length === 1 && call.p_lines[0].counted === 77 && /^Conteo rápido /.test(call.p_reason), `conteo rápido (${name}): guarda solo la diferencia ${JSON.stringify(call && call.p_lines)}`);
    await pg.waitForFunction(() => !document.querySelector('#inventory-weekly [data-quick-count]'), null, { timeout: 8000 }).catch(() => {});
    check(await pg.evaluate(() => !document.querySelector('#inventory-weekly [data-quick-count]')), `conteo rápido (${name}): el aviso desaparece al contar`);
    check(!errs.filter(e => !/ERR_FAILED/.test(e)).length, `conteo rápido (${name}): sin errores de página ${JSON.stringify(errs.slice(0, 2))}`);
    await pg.close();
  }
  await b.close(); server.close();
  console.log(failures ? failures + ' falla(s)' : 'Todo bien');
  process.exit(failures ? 1 : 0);
});
