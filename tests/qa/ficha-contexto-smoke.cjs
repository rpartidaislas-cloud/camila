// Humo de navegador de la Ficha del paciente: encabezado sin contacto repetido, sin barra de acciones encima,
// «Contexto del paciente» en el Resumen (saldo, próxima cita, última visita y recorrido de citas) y «Agregar» en Datos del paciente.
// Usa tests/qa/fake-supabase-agenda.js con un doble de consultas más completo.
//   NODE_PATH=$(npm root -g) node tests/qa/ficha-contexto-smoke.cjs      (requiere Playwright y Chromium)
// Sale con código 1 si algo falla. Con SMYL_SHOTS=/carpeta toma capturas.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..', '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/app.html';
  const f = path.join(root, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
});

const CHAIN = `function chain(table){
    const q={table,filters:[],single:false,op:'select',payload:null,cols:''};
    const api=new Proxy(function(){},{
      get(_,prop){
        if(prop==='then'){return (res,rej)=>{
          db[table]=db[table]||[];
          const match=r=>q.filters.every(f=>f[2]==='in'?f[1].includes(r[f[0]]):r[f[0]]===f[1]);
          let out;
          if(q.op==='insert'){const arr=[].concat(q.payload).map(r=>Object.assign({id:'n'+Math.random().toString(36).slice(2,8)},r));db[table].push(...arr);window.__calls.push(['insert',table,q.payload]);out={data:q.single?arr[0]:arr,error:null};}
          else if(q.op==='upsert'){const keys=String(q.conflict||'id').split(',');const arr=[].concat(q.payload);arr.forEach(r=>{const hit=db[table].find(x=>keys.every(k=>x[k]===r[k]));if(hit)Object.assign(hit,r);else db[table].push(Object.assign({id:'n'+Math.random().toString(36).slice(2,8)},r));});window.__calls.push(['upsert',table,q.payload]);out={data:arr,error:null};}
          else if(q.op==='update'){const hit=db[table].filter(match);hit.forEach(r=>Object.assign(r,q.payload));window.__calls.push(['update',table,q.payload]);out={data:q.single?(hit[0]||null):hit,error:null};}
          else if(q.op==='delete'){const keep=[],gone=[];db[table].forEach(r=>(match(r)?gone:keep).push(r));db[table]=keep;window.__calls.push(['delete',table]);out={data:gone,error:null};}
          else{const rows=db[table].filter(match);out={data:q.single?(rows[0]||null):rows,error:null,count:rows.length};window.__calls.push(['from',table]);
            if(window.__noPhone&&table==='smyl_professionals'&&/phone/.test(q.cols))out={data:null,error:{message:'column smyl_professionals.phone does not exist',code:'42703'}};
            if(window.__failTables&&window.__failTables[table])out={data:null,error:window.__failTables[table]};
            if(table==='smyl_schedule_rules'&&window.__noRules)out={data:null,error:{message:'relation does not exist',code:'42P01'}};}
          return Promise.resolve(out).then(res,rej);
        };}
        if(prop==='in'){return (c,v)=>{q.filters.push([c,v,'in']);return api;};}
        if(prop==='eq'){return (c,v)=>{q.filters.push([c,v]);return api;};}
        if(prop==='select'){return (c)=>{if(q.op==='select')q.cols=String(c||'');return api;};}
        if(prop==='insert'){return (p)=>{q.op='insert';q.payload=p;return api;};}
        if(prop==='upsert'){return (p,o)=>{q.op='upsert';q.payload=p;q.conflict=o&&o.onConflict;return api;};}
        if(prop==='update'){return (p)=>{q.op='update';q.payload=p;return api;};}
        if(prop==='delete'){return ()=>{q.op='delete';return api;};}
        if(prop==='maybeSingle'||prop==='single'){return ()=>{q.single=true;return api;};}
        return ()=>api;
      }
    });
    return api;
  }
  const rpcData`;

const EXTRA = `
  db.smyl_branches=[{id:'b1',tenant_id:T,name:'Centro',is_default:true,active:true},{id:'b2',tenant_id:T,name:'Lomas Verdes',is_default:false,active:true}];
  db.smyl_professionals=[{id:'pr1',tenant_id:T,display_name:'Dra. Ana Torres',specialty:'General',color_token:'teal',active:true}];
  db.smyl_appointments.find(a=>a.id==='a6').branch_id='b2';
  db.camila_usuarios=[{id:T,tenant_id:T,rol:'dueño',nombre:'Dd',email:'dd@clinica.mx',activo:true,created_at:now},{id:'u3',tenant_id:T,rol:'staff',nombre:'Recepción',email:'r@clinica.mx',activo:true,created_at:now}];
  db.smyl_roles=[{id:'r-rec',tenant_id:T,code:'recepcion',name:'Recepción',active:true}];
  db.smyl_role_permissions=[{tenant_id:T,role_id:'r-rec',permission_key:'clinical.read'}];
  db.smyl_member_roles=[{tenant_id:T,user_id:'u3',role_id:'r-rec'}];
  window.__rpcs={smyl_patient_timeline:()=>Promise.resolve({data:[],error:null})};
  `;

function fakeSource(who) {
  let src = fs.readFileSync(path.join(__dirname, 'fake-supabase-agenda.js'), 'utf8');
  src = src.replace(/function chain\(table\)\{[\s\S]*?\n  \}\n  const rpcData/, CHAIN);
  src = src.replace('window.__db=db;', EXTRA + 'window.__db=db;');
  src = src.replace('rpc:async(name,args)=>{', 'rpc:async(name,args)=>{if(window.__rpcs&&window.__rpcs[name])return window.__rpcs[name](args);');
  if (who === 'lectura') src = src.replace("const user={id:T,email:'dd@clinica.mx',user_metadata:{},is_anonymous:false};", "const user={id:'u3',email:'r@clinica.mx',user_metadata:{},is_anonymous:false};");
  if (!src.includes('window.__rpcs[name]')) throw new Error('No se pudo ampliar el doble de Supabase.');
  return src;
}

const P2 = 'p2000000-0000-4000-8000-000000000002', P3 = 'p3000000-0000-4000-8000-000000000003';
async function open(browser, who, size, patient) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: size || { width: 1500, height: 950 } }); const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', e => errs.push(e.message.slice(0, 200))); page.on('dialog', d => d.dismiss());
  const source = fakeSource(who);
  await page.route('**/*', r => {
    const u = r.request().url();
    if (u.includes('@supabase/supabase-js') || u.includes('/vendor/supabase-js-')) return r.fulfill({ status: 200, contentType: 'text/javascript', body: source });
    return u.startsWith('http://127.0.0.1') ? r.continue() : r.abort();
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/app.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4500);
  await page.evaluate(id => verPaciente(id), patient); await page.waitForTimeout(3500);
  return { ctx, page, errs };
}
const ctxCards = page => page.$$eval('.p360-context-card', cards => cards.map(c => ({ kind: c.dataset.context, text: c.innerText.replace(/\s+/g, ' ').trim(), button: (c.querySelector('button') || {}).textContent || '' })));

server.listen(0, '127.0.0.1', async () => {
  const b = await chromium.launch(); let fails = 0;
  const check = (cond, msg) => { if (!cond) { console.log('FALLA · ' + msg); fails++; } };

  // ── Paciente con cita próxima, visita terminada e inasistencia (dueño) ──
  {
    const { ctx, page, errs } = await open(b, 'dueno', null, P3);
    const head = await page.evaluate(() => ({
      contacto: !!document.querySelector('.p360-contact-line'), textoContacto: /Agregar teléfono o correo/.test(document.querySelector('.p360-root').innerText),
      banderas: !!document.querySelector('[data-p360-flags]'), datos: !!document.querySelector('[data-p360-open-datos]'),
      barra: Array.from(document.querySelectorAll('.pro-patient-workbar button')).map(x => x.textContent)
    }));
    console.log('1) encabezado y barra:', JSON.stringify(head));
    check(!head.contacto && !head.textoContacto, 'el encabezado no debe repetir el contacto ni ofrecer «Agregar teléfono o correo»');
    check(head.banderas && head.datos, 'el encabezado conserva las banderas y «Datos del paciente»');
    check(head.barra.length === 0, 'ya no hay barra de acciones encima de la ficha (etapa 2): ' + JSON.stringify(head.barra));

    const cards = await ctxCards(page);
    console.log('2) contexto:', JSON.stringify(cards));
    check(cards.length === 3 && cards.map(c => c.kind).join() === 'balance,next,last', 'debe haber tres tarjetas: saldo, próxima cita y última visita');
    const next = cards.find(c => c.kind === 'next'), last = cards.find(c => c.kind === 'last'), bal = cards.find(c => c.kind === 'balance');
    check(next && /Confirmada/.test(next.text) && /Limpieza dental/.test(next.text) && /Dra\. Ana Torres/.test(next.text) && /Lomas Verdes/.test(next.text), 'la próxima cita debe mostrar estado, servicio, profesional y sede: ' + (next && next.text));
    check(last && /1 visita terminada/.test(last.text) && /1 inasistencia/.test(last.text), 'la última visita debe contar visitas e inasistencias: ' + (last && last.text));
    check(bal && !/Consultando/.test(bal.text) && /Sin cargos|Al corriente|por cobrar|a favor/.test(bal.text), 'el saldo debe cargar: ' + (bal && bal.text));

    const visitas = await page.evaluate(() => Array.from(document.querySelectorAll('.p360-visits-card')).map(c => ({ titulo: c.querySelector('h3').innerText.replace(/\s+/g, ' '), filas: Array.from(c.querySelectorAll('li')).map(li => li.innerText.replace(/\s+/g, ' ')) })));
    console.log('3) citas y visitas:', JSON.stringify(visitas));
    check(visitas.length === 2 && /Próximas 1/.test(visitas[0].titulo) && visitas[0].filas.length === 1, 'Próximas debe tener 1 cita');
    check(/Anteriores 2/.test(visitas[1].titulo) && visitas[1].filas.some(f => /No vino/.test(f)) && visitas[1].filas.some(f => /Terminada/.test(f)), 'Anteriores debe incluir la terminada y la inasistencia');

    // Agendar desde la tarjeta cuando no hay próxima: se prueba más abajo con otro paciente. Aquí: Datos del paciente ofrece «Agregar».
    await page.click('[data-p360-open-datos]'); await page.waitForTimeout(600);
    const agregar = await page.$$eval('.p360-datos-list .p360-inline-link', xs => xs.map(x => x.textContent));
    console.log('4) Datos del paciente, «Agregar»:', JSON.stringify(agregar));
    check(agregar.length === 2, 'sin teléfono ni correo, Datos del paciente debe ofrecer «Agregar» en ambas filas');
    await page.click('.p360-datos-list .p360-inline-link'); await page.waitForTimeout(300);
    const edicion = await page.evaluate(() => ({ titulo: (document.getElementById('modal-pac-title') || {}).textContent, abierto: !!document.querySelector('#modal-paciente.open, #modal-paciente.activo, #modal-paciente.show, #modal-paciente[open]') }));
    check(edicion.titulo === 'Editar paciente', '«Agregar» debe abrir el formulario «Editar paciente»: ' + JSON.stringify(edicion));
    check(errs.length === 0, 'errores de página: ' + JSON.stringify(errs));
    if (process.env.SMYL_SHOTS) { await page.keyboard.press('Escape'); await page.waitForTimeout(300); await page.screenshot({ path: path.join(process.env.SMYL_SHOTS, 'ficha-resumen-escritorio.png'), fullPage: true }); }
    await ctx.close();
  }

  // ── Paciente sin cita próxima ──
  {
    const { ctx, page, errs } = await open(b, 'dueno', null, P2);
    const cards = await ctxCards(page);
    const next = cards.find(c => c.kind === 'next');
    console.log('5) sin cita próxima:', JSON.stringify(next));
    check(next && /Sin cita próxima/.test(next.text) && next.button === 'Agendar cita', 'sin cita próxima debe ofrecer «Agendar cita»');
    const tel = await page.evaluate(async () => { document.querySelector('[data-p360-open-datos]').click(); await new Promise(r => setTimeout(r, 500)); return Array.from(document.querySelectorAll('.p360-datos-list .p360-inline-link')).length; });
    check(tel === 1, 'con teléfono y sin correo debe ofrecer «Agregar» solo en el correo: ' + tel);
    check(errs.length === 0, 'errores de página: ' + JSON.stringify(errs));
    await ctx.close();
  }

  // ── Quien no ve Cobros no ve el saldo ──
  {
    const { ctx, page, errs } = await open(b, 'lectura', null, P3);
    const cards = await ctxCards(page);
    console.log('6) sin permiso de Cobros:', cards.map(c => c.kind).join());
    check(cards.map(c => c.kind).join() === 'next,last', 'sin finance.read no debe haber tarjeta de saldo');
    check(errs.length === 0, 'errores de página: ' + JSON.stringify(errs));
    await ctx.close();
  }

  // ── Etapa 4 (opción B): Consentimientos en Tratamiento y Privacidad en «Datos del paciente», ya no en Historia ──
  {
    const { ctx, page, errs } = await open(b, 'dueno', null, P3);
    await page.waitForTimeout(800);
    const where = await page.evaluate(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms)), vis = (el) => !!el && !el.closest('[hidden]') && el.getClientRects().length > 0;
      const hist = document.querySelector('[data-p360-panel="history"]');
      document.querySelector('[data-p360-tab="treatment"]').click(); await wait(300);
      const c = document.querySelector('.p360-treatment-consents #p360-hc-consents');
      const enTratamiento = vis(c);
      document.querySelector('[data-p360-tab="overview"]').click(); await wait(200);
      const ocultoEnResumen = !vis(document.querySelector('.p360-treatment-consents #p360-hc-consents'));
      document.querySelector('[data-p360-open-datos]').click(); await wait(500);
      const privacidad = vis(document.querySelector('dialog.p360-drawer .p360-datos-privacy #p360-hc-privacy'));
      return { historiaSinConsent: !hist.querySelector('#p360-hc-consents'), historiaSinPrivacidad: !hist.querySelector('#p360-hc-privacy'), enTratamiento, ocultoEnResumen, privacidad };
    });
    console.log('8) consentimientos y privacidad:', JSON.stringify(where));
    check(where.historiaSinConsent && where.historiaSinPrivacidad, 'Historia ya no lleva Consentimientos ni Privacidad');
    check(where.enTratamiento, 'Consentimientos se ve en Tratamiento');
    check(where.ocultoEnResumen, 'Consentimientos no se ve fuera de Tratamiento');
    check(where.privacidad, 'Privacidad se ve en «Datos del paciente»');
    if (process.env.SMYL_SHOTS) await page.screenshot({ path: path.join(process.env.SMYL_SHOTS, 'ficha-datos-privacidad.png') });
    check(errs.length === 0, 'errores de página: ' + JSON.stringify(errs));
    await ctx.close();
  }

  // ── Consulta: lista del protocolo (tarjeta compacta, odontograma y material del inventario) ──
  {
    const { ctx, page, errs } = await open(b, 'dueno', { width: 1366, height: 768 }, P3);
    await page.click('[data-p360-tab="visits"]'); await page.waitForTimeout(400);
    // Inventario de prueba (datos inventados): una ubicación y tres productos.
    await page.evaluate(() => {
      const T = (window.__db.camila_usuarios[0] || {}).tenant_id;
      window.__db.smyl_inventory_locations = [{ id: 'loc-1', tenant_id: T, name: 'Consultorio 1', branch_id: 'b1', active: true }];
      window.__db.smyl_inventory_items = [{ id: 'it-1', tenant_id: T, track_lot: false }, { id: 'it-2', tenant_id: T, track_lot: true }];
      Object.assign(window.__rpcs, {
        smyl_inventory_snapshot: () => Promise.resolve({ data: [{ item_id: 'it-1', item_name: 'Resina A2', unit: 'jeringa', on_hand: 14, usable_on_hand: 14 }, { item_id: 'it-2', item_name: 'Articaína cartucho', unit: 'cartucho', on_hand: 9, usable_on_hand: 9 }, { item_id: 'it-3', item_name: 'Sin existencia', unit: 'pieza', on_hand: 0, usable_on_hand: 0 }], error: null }),
        smyl_inventory_lot_stock: () => Promise.resolve({ data: [{ location_id: 'loc-1', item_id: 'it-1', lot_id: null, lot_code: '', expires_on: null, on_hand: 14 }, { location_id: 'loc-1', item_id: 'it-2', lot_id: 'l-1', lot_code: 'L1', expires_on: '2099-01-01', on_hand: 9 }], error: null })
      });
    });
    const lista = await page.evaluate(() => { const h = document.querySelector('[data-p360-protocol]'); return { hay: !!(h && h.querySelector('.pc-wrap')), proc: h && h.querySelector('.nt-procline') ? h.querySelector('.nt-procline').textContent : '', conteoViejo: !!(h && (h.querySelector('.pc-bar, .pc-count, .pc-box') || /de 6 pasos/.test(h.textContent))), dictar: !!(h && [...h.querySelectorAll('button')].some((x) => /^Dictar$/.test(x.textContent))), firmar: !!(h && [...h.querySelectorAll('button')].some((x) => x.textContent === 'Firmar nota')) }; });
    console.log('9) protocolo:', JSON.stringify(lista));
    check(lista.hay && lista.dictar && lista.firmar && /^Procedimiento:/.test(lista.proc) && !lista.conteoViejo, 'Consulta debe mostrar la nota con espacios, «Dictar», «Firmar nota» y sin conteo de pasos');
    const medir = () => page.evaluate(() => { const w = document.querySelector('[data-p360-protocol] .pc-wrap'); return { alto: Math.round(w.getBoundingClientRect().height), pantalla: window.innerHeight, ancho: Math.round(w.getBoundingClientRect().width), sinScrollLateral: document.documentElement.scrollWidth <= window.innerWidth + 1 }; });
    // La cita es una limpieza: sin odontograma. Al cambiar a «Resina» y tocar la pieza aparece, en una ventana.
    check(await page.evaluate(() => !document.querySelector('.pc-map')), 'una limpieza no muestra el odontograma');
    await page.click('[data-p360-protocol] .nt-change'); await page.click('.nt-opt:text-is("Resina")'); await page.waitForTimeout(300);
    check(await page.evaluate(() => !document.querySelector('.pc-map')), 'el odontograma solo aparece al tocar la pieza');
    await page.click('[data-p360-protocol] [data-blank="teeth"]'); await page.click('.nt-pop .pc-map [data-tooth="36"]'); await page.click('.nt-pop .pc-map [data-tooth="37"]');
    const pieza = await page.evaluate(() => ({ encabezado: document.querySelector('[data-p360-protocol] .nt-h').textContent, marcadas: [...document.querySelectorAll('.nt-pop .pc-map [aria-pressed=true]')].map((e) => e.dataset.tooth) }));
    console.log('9a) odontograma:', JSON.stringify(pieza));
    check(/piezas 36 y 37/.test(pieza.encabezado) && pieza.marcadas.join() === '36,37', 'elegir 36 y 37 en el odontograma llena la pieza de la nota');
    await page.keyboard.press('Escape');
    const conMapa = await medir(); console.log('9b) alto de la tarjeta (1366x768):', JSON.stringify(conMapa));
    check(conMapa.alto <= conMapa.pantalla * 3.2, 'la tarjeta cabe en 3.2 pantallas: ' + conMapa.alto);
    // Material del inventario.
    await page.click('[data-p360-protocol] .pc-add-mat'); await page.waitForTimeout(500);
    const material = await page.evaluate(() => ({ filas: [...document.querySelectorAll('[data-p360-protocol] .pc-mname')].map((e) => e.textContent), aviso: document.querySelector('[data-p360-protocol] .pc-picker').textContent.slice(0, 120) }));
    console.log('9c) selector de material:', JSON.stringify(material));
    check(material.filas.join('|') === 'Articaína cartucho · 9 disponibles|Resina A2 · 14 disponibles', 'el selector muestra solo lo que tiene existencia, con su cantidad');
    await page.click('[data-p360-protocol] [aria-label="Más Resina A2"]');
    check(await page.evaluate(() => /Resina A2 ×1/.test(document.querySelector('[data-p360-protocol] [data-step="materials"] .pc-dat').textContent)), 'el material elegido aparece resumido en su línea');
    const conSelector = await medir(); console.log('9d) alto con selector (1366x768):', JSON.stringify(conSelector));
    check(conSelector.alto <= conSelector.pantalla * 3.2, 'la tarjeta con el selector abierto cabe en 3.2 pantallas: ' + conSelector.alto);
    if (process.env.SMYL_SHOTS) await page.screenshot({ path: path.join(process.env.SMYL_SHOTS, 'consulta-protocolo.png'), fullPage: true });
    // Cerrada: una pantalla en PC y en celular.
    await page.evaluate(() => { document.querySelector('[data-p360-protocol] .nt-more').hidden = true; });
    const cerradaPc = await medir(); console.log('9e) alto cerrada (1366x768):', JSON.stringify(cerradaPc));
    check(cerradaPc.alto < cerradaPc.pantalla * 3.2 && cerradaPc.sinScrollLateral, 'la tarjeta cabe en 3.2 pantallas de PC sin scroll lateral: ' + cerradaPc.alto);
    await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300);
    const cerradaCel = await medir(); console.log('9f) alto cerrada (390 px):', JSON.stringify(cerradaCel));
    check(cerradaCel.alto < cerradaCel.pantalla * 4.5 && cerradaCel.sinScrollLateral, 'la tarjeta cabe en 4.5 pantallas de celular sin scroll lateral: ' + cerradaCel.alto);
    await page.click('[data-p360-protocol] [data-blank="teeth"]');
    const mapaCel = await medir(); console.log('9g) alto con la ventana del odontograma (390 px):', JSON.stringify(mapaCel));
    check(mapaCel.alto <= mapaCel.pantalla * 4.5 && mapaCel.sinScrollLateral, 'con el odontograma abierto cabe en 4.5 pantallas de celular: ' + mapaCel.alto);
    if (process.env.SMYL_SHOTS) await page.screenshot({ path: path.join(process.env.SMYL_SHOTS, 'consulta-protocolo-celular.png'), fullPage: true });
    await page.keyboard.press('Escape');
    await page.evaluate(() => { const a = document.querySelector('[data-p360-protocol] [data-step=services] .pc-accept'); if (a && !a.closest('[data-step]').matches('[data-state=done]')) a.click(); });   // el servicio de la cita se confirma antes de guardar
    // «Guardar borrador» guarda sin abrir ninguna ventana (el registro de procedimiento ya no se abre desde la tarjeta).
    await page.evaluate(() => [...document.querySelectorAll('[data-p360-protocol] button')].find((x) => x.textContent === 'Guardar borrador').click());
    await page.waitForTimeout(800);
    check(await page.evaluate(() => !document.querySelector('dialog.ps-dialog[open]')), '«Guardar borrador» no abre el registro de procedimiento');
    console.log('9h) «Guardar borrador» guarda sin ventana');
    check(errs.length === 0, 'errores de página: ' + JSON.stringify(errs));
    await ctx.close();
  }

  // ── Celular ──
  {
    const { ctx, page, errs } = await open(b, 'dueno', { width: 390, height: 844 }, P3);
    const m = await page.evaluate(() => ({ sinScroll: document.documentElement.scrollWidth <= window.innerWidth + 1, tarjetas: document.querySelectorAll('.p360-context-card').length }));
    console.log('7) celular:', JSON.stringify(m));
    check(m.sinScroll, 'no debe haber desplazamiento horizontal en el celular');
    check(m.tarjetas === 3, 'las tres tarjetas deben verse en el celular');
    if (process.env.SMYL_SHOTS) await page.screenshot({ path: path.join(process.env.SMYL_SHOTS, 'ficha-resumen-celular.png'), fullPage: true });
    check(errs.length === 0, 'errores de página: ' + JSON.stringify(errs));
    await ctx.close();
  }

  await b.close(); server.close(); console.log(fails ? `\n${fails} falla(s)` : '\nTodo bien'); process.exit(fails ? 1 : 0);
});
