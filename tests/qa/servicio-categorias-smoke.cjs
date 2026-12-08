// Humo de navegador: categorías propias de servicios en la app real (datos sintéticos). Con SMYL_SHOTS=/carpeta toma capturas.
//   NODE_PATH=$(npm root -g) node tests/qa/servicio-categorias-smoke.cjs
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..', '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/app.html'; const f = path.join(root, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res); });
const handler = `rpc:async(name,args)=>{window.__calls.push(['rpc',name,args]);
if(name==='smyl_patients_needing_quote'){return {data:[{patient_id:'p2000000-0000-4000-8000-000000000002',patient_name:'Rich',plan_revision:1,reviewed_at:new Date().toISOString(),concepts:['Implante 36','Corona 36']}],error:null};}
`;
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch(); let fails = 0; const errs = [];
  const check = (c, m) => { if (!c) { console.log('FALLA ·', m); fails++; } else console.log('ok ·', m); };
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1400, height: 1000 } }); const page = await ctx.newPage();
  page.on('pageerror', e => errs.push(e.message.slice(0, 200))); page.on('dialog', d => d.accept());
  const source = fs.readFileSync(path.join(__dirname, 'fake-supabase-agenda.js'), 'utf8').replace("rpc:async(name,args)=>{window.__calls.push(['rpc',name,args]);", handler);
  await page.route('**/*', r => { const u = r.request().url(); if (u.includes('@supabase/supabase-js') || u.includes('/vendor/supabase-js-')) return r.fulfill({ status: 200, contentType: 'text/javascript', body: source }); return u.startsWith('http://127.0.0.1') ? r.continue() : r.abort(); });
  await page.goto(`http://127.0.0.1:${server.address().port}/app.html`, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(3500);
  await page.evaluate(() => { window.miRolEquipo = 'dueño'; window.__db.smyl_proposals = []; window.__db.smyl_proposal_events = []; });
  const SH = process.env.SMYL_SHOTS, dialogs = []; page.removeAllListeners('dialog'); page.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
  await page.evaluate(() => { window.miRolEquipo = 'dueño'; const T = window.__db.camila_pacientes[0].tenant_id; const mk = (id, name, extra) => Object.assign({ id, tenant_id: T, name, patient_name: name, category: 'diagnostic', specialty: 'diagnostic', scope_type: 'session', pricing_mode: 'fixed', duration_minutes: 30, reference_price: 800, currency: 'MXN', fiscal_status: 'pending', tax_treatment: 'pending', active: true, template_key: null, description: '', prep_instructions: '', consulta_tipo: null, en_consulta: false }, extra);
    window.__db.smyl_services = [mk('s1', 'Consulta inicial', {}), mk('s2', 'Limpieza dental', { category: 'preventive' }), mk('s3', 'Blanqueamiento', { category: 'preventive' })]; window.__db.smyl_service_categories = []; window.__fakeWrites = true; });
  const shot = async (n, sel) => { if (SH) await page.locator(sel || 'body').first().screenshot({ path: path.join(SH, n + '.png') }); };
  await page.evaluate(() => ir('precios')); await page.waitForTimeout(2200);
  const hdrs = () => page.evaluate(() => [...document.querySelectorAll('#p-precios details.catalog-group > summary > span')].map(s => s.textContent));
  const calls = () => page.evaluate(() => window.__calls.filter(c => c[0] === 'write'));
  let h = await hdrs();
  check(h.length === 2 && h.includes('Valoración y diagnóstico') && h.includes('Prevención y limpieza'), 'solo se ven categorías con servicios activos: ' + h.join(', '));
  check(await page.evaluate(() => !document.querySelector('#catalog-cats-open').hidden), 'botón «Categorías» visible para quien administra');
  await page.check('#catalog-show-empty'); await page.waitForTimeout(200);
  h = await hdrs(); check(h.length === 14, '«Mostrar vacías» muestra las 14 categorías: ' + h.length);
  await page.uncheck('#catalog-show-empty');
  await shot('servicios-1440', '#p-precios');
  // menú ⋯ y mover
  await page.evaluate(() => document.querySelector('[data-svc-menu="s2"]').click()); await page.waitForTimeout(150);
  check(await page.evaluate(() => /Editar/.test(document.querySelector('#catalog-menu').textContent) && /Mover a/.test(document.querySelector('#catalog-menu').textContent)), 'menú ⋯ con Editar y Mover a…');
  await page.click('#catalog-menu [data-k=move]'); await page.waitForTimeout(150); await shot('servicios-menu-mover', '#catalog-menu');
  await page.click('#catalog-menu [data-k="m:orthodontic"]'); await page.waitForTimeout(500);
  let w = await calls(); const mv = w.find(c => c[2] === 'update' && c[3] && c[3].category === 'orthodontic');
  check(!!mv, 'mover guarda la categoría del servicio');
  check(await page.evaluate(() => /Movido a/.test(document.querySelector('#catalog-toast').textContent) && !document.querySelector('#catalog-toast').hidden), 'aviso «Movido a …» con Deshacer');
  await shot('servicios-toast', '#catalog-toast');
  await page.click('#catalog-toast button'); await page.waitForTimeout(500);
  check(await page.evaluate(() => window.__db.smyl_services.find(s => s.id === 's2').category) === 'preventive', 'Deshacer devuelve el servicio a su categoría');
  // arrastrar fila a encabezado
  await page.evaluate(() => { const dt = new DataTransfer(); const row = document.querySelector('[data-drag="s3"]'); row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt })); const sum = document.querySelector('details.catalog-group[data-cat="diagnostic"] > summary'); sum.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })); sum.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })); });
  await page.waitForTimeout(500);
  check(await page.evaluate(() => window.__db.smyl_services.find(s => s.id === 's3').category) === 'diagnostic', 'arrastrar una fila a otra categoría la mueve');
  // permisos parciales: el servidor devuelve menos filas de las pedidas
  await page.evaluate(() => { window.__denyIds = ['s3']; document.querySelector('[data-svc-menu="s3"]').click(); });
  await page.click('#catalog-menu [data-k=move]'); await page.click('#catalog-menu [data-k="m:emergency"]'); await page.waitForTimeout(500);
  check(await page.evaluate(() => /No se pudo mover 1 servicio\. Revisa tus permisos\./.test(document.querySelector('#catalog-feedback').textContent) && document.querySelector('[data-drag="s3"]').closest('details').dataset.cat !== 'emergency' && !/Urgencias/.test(document.querySelector('#catalog-toast') ? document.querySelector('#catalog-toast').textContent : '')), 'si el servidor no movió el servicio, no se afirma «Movido» y la fila no cambia');
  await page.evaluate(() => { window.__denyIds = []; });
  // en bloque
  await page.click('#catalog-bulk-toggle'); await page.waitForTimeout(200);
  await page.evaluate(() => { document.querySelector('#catalog-bulkbar [data-bulk-all]').click(); }); await page.waitForTimeout(200);
  await page.click('#catalog-bulkbar [data-bulk-do=move]'); await page.waitForTimeout(250);
  check(await page.evaluate(() => /Los planes o propuestas en borrador con estos servicios pedirán recargar\./.test(document.querySelector('#catalog-bulk-dialog').textContent)), 'mover en bloque avisa que los borradores pedirán recargar');
  await page.click('#catalog-bulk-dialog [data-pick="surgery"]').catch(() => {}); await page.waitForTimeout(500);
  check(await page.evaluate(() => window.__db.smyl_services.every(s => s.category === 'surgery')), 'en bloque: «Mover a categoría…» mueve todos los elegidos');
  await page.click('#catalog-bulk-toggle'); await page.waitForTimeout(200);
  // Categorías: renombrar, ocultar, agregar, reordenar
  await page.click('#catalog-cats-open'); await page.waitForTimeout(400); await shot('categorias-dialogo-1440', '#catalog-cat-dialog');
  const rows0 = await page.evaluate(() => document.querySelectorAll('#catalog-cat-dialog .cat-row').length);
  check(rows0 === 14, 'el diálogo lista las 14 categorías: ' + rows0);
  await page.fill('#catalog-cat-dialog li[data-key="surgery"] .cat-name', 'Cirugía y exodoncia');
  await page.click('#catalog-cat-dialog li[data-key="diagnostic"] .cat-vis'); await page.waitForTimeout(100);
  await page.click('#catalog-cat-dialog li[data-key="diagnostic"] [data-down]'); await page.waitForTimeout(100);
  check(await page.evaluate(() => document.querySelector('#catalog-cat-dialog li[data-key="diagnostic"]').previousElementSibling !== null), 'flecha ↓ reordena');
  await page.click('#catalog-cat-dialog [data-cat-add]'); await page.waitForTimeout(150);
  await page.evaluate(() => { const i = [...document.querySelectorAll('#catalog-cat-dialog .cat-name')].pop(); i.value = 'Ortopedia'; i.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.evaluate(() => { window.__calls.length = 0; });
  await page.click('#catalog-cat-dialog [type=submit]'); await page.waitForTimeout(700);
  w = await calls(); const up = w.find(c => c[1] === 'smyl_service_categories' && c[2] === 'upsert');
  check(!!up && up[3].some(r => r.key === 'surgery' && r.name === 'Cirugía y exodoncia') && up[3].some(r => r.key === 'diagnostic' && r.hidden === true) && up[3].some(r => /^c_/.test(r.key) && r.name === 'Ortopedia'), 'Guardar: upsert con renombre, oculta y categoría propia ' + JSON.stringify(up && up[3].map(r => [r.key, r.sort_order])));
  h = await hdrs(); check(h.includes('Cirugía y exodoncia'), 'el nuevo nombre aparece en la lista');
  // borrar propia vacía
  await page.click('#catalog-cats-open'); await page.waitForTimeout(300);
  check(await page.evaluate(() => !document.querySelector('#catalog-cat-dialog li[data-key="surgery"] [data-del]') && !!document.querySelector('#catalog-cat-dialog [data-del]')), 'solo las propias vacías tienen «Borrar»');
  await page.click('#catalog-cat-dialog [data-del]'); await page.click('#catalog-cat-dialog [type=submit]'); await page.waitForTimeout(600);
  check(await page.evaluate(() => window.__db.smyl_service_categories.every(r => !/^c_/.test(r.key))), 'borrar categoría propia vacía la elimina');
  // + Agregar servicio aquí
  check(await page.evaluate(() => !!document.querySelector('[data-add-in]')), 'cada grupo tiene «+ Agregar servicio aquí»');
  await page.evaluate(() => document.querySelector('[data-add-in="surgery"]').click()); await page.waitForTimeout(600);
  check(await page.evaluate(() => document.querySelector('#catalog-dialog [name=category]').value) === 'surgery', 'Agregar aquí abre el editor con esa categoría');
  // + Nueva categoría… en el editor
  await page.selectOption('#catalog-dialog [name=category]', '__new__'); await page.waitForTimeout(300);
  check(await page.evaluate(() => document.querySelector('#catalog-bulk-dialog').open && /Nueva categoría/.test(document.querySelector('#catalog-bulk-dialog h2').textContent)), 'elegir «+ Nueva categoría…» pide el nombre');
  await page.fill('#catalog-bulk-dialog [name=newname]', 'Ortopedia funcional'); await shot('editar-servicio-nueva-categoria', '#catalog-bulk-dialog');
  await page.click('#catalog-bulk-dialog [type=submit]'); await page.waitForTimeout(600);
  check(await page.evaluate(() => { const o = document.querySelector('#catalog-dialog [name=category]'); return /Ortopedia funcional/.test(o.selectedOptions[0].textContent) && /^c_/.test(o.value); }), 'la categoría creada queda elegida en el servicio');
  await shot('editar-servicio-categoria-1440', '#catalog-dialog');
  await page.evaluate(() => { document.querySelector('#catalog-dialog [data-close]').click(); });
  await page.waitForTimeout(300);
  // celular
  await page.evaluate(() => { document.querySelector('#catalog-dialog [data-close]') && document.querySelector('#catalog-dialog').open && document.querySelector('#catalog-dialog [data-close]').click(); });
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(400);
  await page.evaluate(() => ir('precios')); await page.waitForTimeout(600);
  await shot('servicios-390', '#p-precios');
  await page.click('#catalog-cats-open'); await page.waitForTimeout(400); await shot('categorias-dialogo-390', '#catalog-cat-dialog');
  check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'celular: sin desplazamiento horizontal');
  const small = await page.evaluate(() => [...document.querySelectorAll('#catalog-cat-dialog .cat-arrows button, #catalog-cat-dialog .cat-del, #catalog-cat-dialog .cat-vis')].map(x => Math.round(x.getBoundingClientRect().height)));
  check(small.every(x => x >= 40), 'celular: botones de categorías de 40 px o más ' + small.slice(0, 6).join(','));
  await page.click('#catalog-cat-dialog [data-close]'); await page.waitForTimeout(200);
  // Consulta: pestañas con categorías propias
  const tabs = await page.evaluate(async () => { const M = window.SmylServiceCatalogModel; return M.mergeCategories(window.__db.smyl_service_categories).map(c => [c.key, c.name, c.hidden]); });
  check(tabs[0][0] === 'preventive' && tabs.find(t => t[0] === 'diagnostic')[2] === true, 'orden y oculta llegan al modelo que usa la Consulta');
  // tabla ausente: todo sigue con las categorías de siempre
  const p2 = await ctx.newPage(); p2.on('pageerror', e => errs.push(e.message.slice(0, 200)));
  await p2.addInitScript(() => { window.__missing = ['smyl_service_categories']; });
  await p2.route('**/*', r => { const u = r.request().url(); if (u.includes('@supabase/supabase-js') || u.includes('/vendor/supabase-js-')) return r.fulfill({ status: 200, contentType: 'text/javascript', body: source }); return r.continue(); });
  await p2.setViewportSize({ width: 1400, height: 1000 });
  await p2.goto(`http://127.0.0.1:${server.address().port}/app.html`, { waitUntil: 'domcontentloaded' }); await p2.waitForTimeout(3500);
  await p2.evaluate(() => { window.miRolEquipo = 'dueño'; const T = window.__db.camila_pacientes[0].tenant_id; window.__fakeWrites = true; window.__db.smyl_services = [{ id: 'm1', tenant_id: T, name: 'Limpieza dental', patient_name: 'Limpieza dental', category: 'preventive', specialty: 'preventive', scope_type: 'session', pricing_mode: 'fixed', duration_minutes: 30, reference_price: 800, currency: 'MXN', fiscal_status: 'pending', tax_treatment: 'pending', active: true, template_key: null, description: '', prep_instructions: '', consulta_tipo: null, en_consulta: false }]; });
  await p2.evaluate(() => ir('precios')); await p2.waitForTimeout(2200);
  check(await p2.evaluate(() => document.querySelector('#catalog-cats-open').hidden), 'sin la tabla: el botón «Categorías» no se muestra');
  check(await p2.evaluate(() => document.querySelectorAll('#p-precios details.catalog-group').length) >= 1, 'sin la tabla: la lista sigue con las categorías de siempre');
  await p2.evaluate(() => document.querySelector('[data-svc-menu="m1"]').click()); await p2.click('#catalog-menu [data-k=move]'); await p2.waitForTimeout(150);
  check(await p2.evaluate(() => !document.querySelector('#catalog-menu [data-k=new]')), 'sin la tabla: el menú no ofrece crear categorías');
  await p2.click('#catalog-menu [data-k="m:surgery"]'); await p2.waitForTimeout(500);
  check(await p2.evaluate(() => window.__db.smyl_services[0].category) === 'surgery', 'sin la tabla: mover un servicio sigue funcionando');
  // error distinto de «tabla ausente»: se avisa y se muestran las de siempre, sin botón «Categorías»
  const p3 = await ctx.newPage(); p3.on('pageerror', e => errs.push(e.message.slice(0, 200)));
  await p3.addInitScript(() => { window.__failing = ['smyl_service_categories']; });
  await p3.route('**/*', r => { const u = r.request().url(); if (u.includes('@supabase/supabase-js') || u.includes('/vendor/supabase-js-')) return r.fulfill({ status: 200, contentType: 'text/javascript', body: source }); return r.continue(); });
  await p3.setViewportSize({ width: 1400, height: 1000 });
  await p3.goto(`http://127.0.0.1:${server.address().port}/app.html`, { waitUntil: 'domcontentloaded' }); await p3.waitForTimeout(3500);
  await p3.evaluate(() => { window.miRolEquipo = 'dueño'; const T = window.__db.camila_pacientes[0].tenant_id; window.__db.smyl_services = [{ id: 'm1', tenant_id: T, name: 'Limpieza dental', patient_name: 'Limpieza dental', category: 'preventive', specialty: 'preventive', scope_type: 'session', pricing_mode: 'fixed', duration_minutes: 30, reference_price: 800, currency: 'MXN', fiscal_status: 'pending', tax_treatment: 'pending', active: true, template_key: null, description: '', prep_instructions: '', consulta_tipo: null, en_consulta: false }]; });
  await p3.evaluate(() => ir('precios')); await p3.waitForTimeout(2200);
  check(await p3.evaluate(() => /No se pudieron cargar las categorías/.test(document.querySelector('#catalog-feedback').textContent) && document.querySelector('#catalog-cats-open').hidden && document.querySelectorAll('#p-precios details.catalog-group').length >= 1), 'error distinto de tabla ausente: aviso «No se pudieron cargar las categorías», sin botón y con las de siempre');
  check(await p2.evaluate(() => !/No se pudieron cargar/.test(document.querySelector('#catalog-feedback').textContent)), 'tabla ausente: sin aviso de error');
  check(errs.length === 0, 'sin errores de página ' + errs.join(' | '));
  await browser.close(); server.close(); process.exit(fails ? 1 : 0);
})();
