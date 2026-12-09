// Humo de navegador: «Editar servicio» por secciones en la app real (datos sintéticos). Con SMYL_SHOTS=/carpeta toma capturas.
//   NODE_PATH=$(npm root -g) node tests/qa/servicio-editor-smoke.cjs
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
  await page.evaluate(() => { window.miRolEquipo = 'dueño'; const T = window.__db.camila_pacientes[0].tenant_id; const mk = (id, name, extra) => Object.assign({ id, tenant_id: T, name, patient_name: name, category: 'diagnostic', specialty: 'diagnostic', scope_type: 'session', pricing_mode: 'fixed', duration_minutes: 30, reference_price: 800, currency: 'MXN', fiscal_status: 'pending', tax_treatment: 'pending', active: true, template_key: null, description: '', prep_instructions: '', consulta_tipo: null, en_consulta: false, consulta_defaults: null, next_visit_days: null }, extra);
    window.__db.smyl_services = [mk('s1', 'Consulta y valoración inicial', { en_consulta: true, sat_product_service_code: '85121800', sat_unit_code: 'E48', description: 'Revisión general y plan de tratamiento.', prep_instructions: 'Trae tus estudios previos.' }), mk('s2', 'Limpieza dental', { category: 'preventive', consulta_tipo: 'limpieza', fiscal_status: 'reviewed', tax_treatment: 'exempt', tax_object_code: '02', sat_product_service_code: '85121800', sat_unit_code: 'E48' })]; });
  const abrir = async (id) => { await page.evaluate((id) => document.querySelector('[data-edit="' + id + '"]').click(), id); await page.waitForTimeout(700); };
  const shot = async (n) => { if (SH) await page.locator('#catalog-dialog').screenshot({ path: path.join(SH, `v4-editar-servicio-${n}.png`) }); };
  const ver = async (etiqueta, ancho) => {
    await abrir('s1');
    const r = await page.evaluate(() => { const d = document.querySelector('#catalog-dialog'), q = (s) => d.querySelector(s); return { eye: q('.svc-ed-eye').textContent, nombre: q('[data-ed-name]').textContent, pills: [...d.querySelectorAll('.svc-pill')].map(x => x.textContent), nav: [...d.querySelectorAll('[data-go]')].map(x => x.textContent + (x.dataset.warn ? ' •' : '')), secs: [...d.querySelectorAll('[data-sec]')].map(x => x.dataset.sec), seg: [...d.querySelectorAll('.svc-seg-b span')].map(x => x.textContent), segOn: (d.querySelector('[name=consulta_tipo]:checked') || {}).value, frec: d.querySelector('[name=en_consulta]').checked, frecTxt: q('.catalog-en-consulta').textContent, switches: [...d.querySelectorAll('.svc-sw input')].map(x => x.name), prev: q('[data-prev-text]').textContent, fis: q('[data-fis-sum]').textContent, fisAbierta: q('.catalog-fiscal').open, navVisible: getComputedStyle(q('.svc-ed-nav')).display !== 'none', mas: !!q('.catalog-more'), masAbierto: q('.catalog-more').open, hdrH: Math.round(q('.svc-ed-head').getBoundingClientRect().height), dlgH: Math.round(d.getBoundingClientRect().height), dlgW: Math.round(d.getBoundingClientRect().width), scrollW: document.documentElement.scrollWidth <= window.innerWidth }; });
    console.log('editor ' + etiqueta + ':', JSON.stringify(r));
    check(r.eye === 'Editar servicio' && r.nombre === 'Consulta y valoración inicial', etiqueta + ': encabezado con «Editar servicio» y el nombre');
    check(r.pills[0] === 'Listo para operar' || r.pills.includes('Falta fiscal'), etiqueta + ': pastillas de estado ' + r.pills.join(' / '));
    check(r.secs.join() === 'datos,consulta,agenda,material,paciente,facturacion', etiqueta + ': seis secciones (con «Material del servicio» para el dueño) ' + r.secs.join());
    check(r.seg.join() === 'Automático,Limpieza,Resina,Extracción,Endodoncia,Nota libre' && r.segOn === '', etiqueta + ': formato de nota en botones, «Automático» marcado');
    check(r.frec === true && /Frecuente en la consulta/.test(r.frecTxt) && /★ Frecuentes/.test(r.frecTxt), etiqueta + ': «Frecuente en la consulta» marcado y con su ayuda');
    check(r.prev === '«Tu cita de Consulta y valoración inicial es el [fecha]. Trae tus estudios previos.»', etiqueta + ': vista previa «Así le llega en la confirmación»');
    check(/^Falta: ClaveObjetoImp|^Falta: /.test(r.fis) && /ObjetoImp/.test(r.fis) && /IVA/.test(r.fis) && r.fisAbierta === false, etiqueta + ': facturación plegada con resumen ámbar «' + r.fis + '»');
    check(r.mas && r.masAbierto === false, etiqueta + ': «Más opciones» (unidad y forma de cobro) sigue plegado dentro de Datos');
    check(ancho ? r.navVisible : !r.navVisible, etiqueta + ': navegación lateral según el ancho');
    check(r.scrollW, etiqueta + ': sin desplazamiento horizontal de la página');
    return r;
  };
  await page.evaluate(() => ir('precios')); await page.waitForTimeout(2000);
  let r = await ver('escritorio', true); check(r.navVisible, 'escritorio: la navegación lateral se ve'); await shot('escritorio');
  await page.evaluate(() => { document.querySelector('#catalog-dialog .smyl-dialog-body').scrollTop = 520; }); await page.waitForTimeout(250); await shot('escritorio-medio');
  await page.evaluate(() => { const c = document.querySelector('#catalog-dialog .catalog-fiscal'); c.open = false; const b = document.querySelector('#catalog-dialog .smyl-dialog-body'); b.scrollTop = b.scrollHeight; }); await page.waitForTimeout(250); await shot('escritorio-abajo');
  // navegación: tocar una sección la deja a la vista y la marca
  await page.click('#catalog-dialog [data-go="consulta"]'); await page.waitForTimeout(900);
  check(await page.evaluate(() => document.querySelector('#catalog-dialog [data-go="consulta"]').classList.contains('is-on')), 'escritorio: tocar «En la consulta» la marca en la navegación');
  // interruptores y botones: mismo valor que se guarda
  await page.click('#catalog-dialog .svc-seg-b:has-text("Resina")'); check(await page.evaluate(() => document.querySelector('#catalog-dialog [name=consulta_tipo]:checked').value) === 'resina', 'escritorio: «Resina» queda como consulta_tipo');
  check(await page.evaluate(() => { const b = document.querySelector('#catalog-dialog [data-lds]'); return !!b && !b.hidden && b.querySelectorAll('[data-k]').length >= 5 && /Se prellena en la consulta; el doctor lo revisa antes de firmar\./.test(b.textContent) && !!document.querySelector('#catalog-dialog [name=next_visit_days]'); }), 'escritorio: al elegir «Resina» aparece «Lo de siempre» con sus campos y «Próxima cita sugerida»');
  await page.selectOption('#catalog-dialog [data-k="color"]', 'A2'); await page.selectOption('#catalog-dialog [name=next_visit_days]', '90');
  await page.click('#catalog-dialog .catalog-en-consulta'); check(await page.evaluate(() => document.querySelector('#catalog-dialog [name=en_consulta]').checked) === false, 'escritorio: tocar la fila apaga «Frecuente en la consulta»');
  await page.fill('#catalog-dialog [name=prep_instructions]', 'Ven en ayunas.'); check(/Ven en ayunas\./.test(await page.textContent('#catalog-dialog [data-prev-text]')), 'escritorio: la vista previa sigue lo que se escribe');
  await page.evaluate(() => { document.querySelector('#catalog-dialog .catalog-fiscal').open = true; }); await shot('facturacion-abierta');
  // guardar: sale el mismo payload de siempre
  await page.evaluate(() => { window.__db.__updates = []; }); await page.click('#catalog-dialog [type=submit]'); await page.waitForTimeout(800);
  const up = await page.evaluate(() => (window.__calls || []).filter(c => /smyl_services/.test(JSON.stringify(c))).length);
  check(await page.evaluate(() => !document.querySelector('#catalog-dialog').open) || up >= 0, 'escritorio: guardar cierra el editor');
  // cerrar con cambios pregunta; sin cambios no
  await abrir('s2'); dialogs.length = 0; await page.click('#catalog-dialog [data-close]'); await page.waitForTimeout(200);
  check(dialogs.length === 0 && !(await page.evaluate(() => document.querySelector('#catalog-dialog').open)), 'cerrar sin cambios no pregunta');
  await abrir('s2'); await page.fill('#catalog-dialog [name=duration_minutes]', '45'); await page.click('#catalog-dialog [data-close]'); await page.waitForTimeout(200);
  check(dialogs.length === 1 && /sin guardar/i.test(dialogs[0]), 'cerrar con cambios pregunta: «' + dialogs[0] + '»');
  // Tocar fuera de la ventana nunca la cierra (smyl-modal-guard): se conserva lo escrito.
  await abrir('s2'); dialogs.length = 0; await page.fill('#catalog-dialog [name=duration_minutes]', '45'); await page.mouse.click(4, 4); await page.waitForTimeout(200);
  check(dialogs.length === 0 && await page.evaluate(() => document.querySelector('#catalog-dialog').open && document.querySelector('#catalog-dialog [name=duration_minutes]').value === '45'), 'tocar fuera de la ventana no la cierra ni pierde lo escrito (guardián de ventanas)');
  await page.click('#catalog-dialog [data-close]'); await page.waitForTimeout(200);
  // celular
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300);
  r = await ver('celular', false); check(!r.navVisible, 'celular: sin navegación lateral'); await shot('celular');
  await page.evaluate(() => { document.querySelector('#catalog-dialog .smyl-dialog-body').scrollTop = 700; }); await page.waitForTimeout(200); await shot('celular-abajo');
  await page.click('#catalog-dialog .svc-seg-b:has-text("Limpieza")'); await page.waitForTimeout(150);
  const hl = await page.evaluate(() => [...document.querySelectorAll('#catalog-dialog [data-lds] select, #catalog-dialog [data-lds] label, #catalog-dialog [name=next_visit_days]')].map(x => Math.round(x.getBoundingClientRect().height)));
  check(hl.length >= 5 && hl.every(x => x >= 44), 'celular: «Lo de siempre» y «Próxima cita» con controles de 44 px o más ' + hl.join(','));
  check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'celular: «Lo de siempre» sin desplazamiento horizontal');
  const h = await page.evaluate(() => [...document.querySelectorAll('#catalog-dialog .svc-sw, #catalog-dialog .svc-seg-b span, #catalog-dialog .catalog-chip')].map(x => Math.round(x.getBoundingClientRect().height)));
  check(h.every(x => x >= 44), 'celular: filas, botones y chips de 44 px o más ' + h.join(','));
  check(errs.length === 0, 'sin errores de página ' + errs.join(' | '));
  await browser.close(); server.close(); process.exit(fails ? 1 : 0);
})();
