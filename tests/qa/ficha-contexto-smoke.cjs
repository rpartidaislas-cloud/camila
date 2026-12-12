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
  db.smyl_services.push({id:'s9',tenant_id:T,name:'Aplicación de flúor',reference_price:300,active:true,en_consulta:true,fiscal_status:'reviewed',tax_treatment:'exempt',tax_rate:0},{id:'s10',tenant_id:T,name:'Resina clase II',reference_price:900,active:true,en_consulta:true,fiscal_status:'reviewed',tax_treatment:'exempt',tax_rate:0});
  db.smyl_branches=[{id:'b1',tenant_id:T,name:'Centro',is_default:true,active:true},{id:'b2',tenant_id:T,name:'Lomas Verdes',is_default:false,active:true}];
  db.smyl_professionals=[{id:'pr1',tenant_id:T,display_name:'Dra. Ana Torres',specialty:'General',color_token:'teal',active:true}];
  db.smyl_appointments.find(a=>a.id==='a6').branch_id='b2';
  // La visita de hoy (a3, «hace 5 h») no debe caer en el día anterior cuando la prueba corre de madrugada.
  {const a3=db.smyl_appointments.find(a=>a.id==='a3'),d0=new Date();d0.setHours(0,1,0,0);a3.starts_at=new Date(Math.max(d0.getTime(),Date.parse(a3.starts_at))).toISOString();}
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

// Cambio de servicio por el selector (servicios de prueba inventados en EXTRA): el formato de la nota sale del servicio.
async function cambiarServicio(page, nombre) {
  await page.click('[data-p360-protocol] [data-stage="1"]');   // «Una etapa a la vez»: el servicio está en la etapa 1
  const quitar = page.locator('[data-p360-protocol] .pc-svc-chip'); while (await quitar.count()) { await quitar.first().click(); await page.waitForTimeout(80); }
  await page.click('[data-p360-protocol] .nt-svc-change');   // sin servicio la lista no se abre sola: «Elegir servicio»
  const op = page.locator(`[data-p360-protocol] .nt-svc-opt:has(.nt-opt-n:text-is("${nombre}"))`);
  if (!(await op.count())) { await page.click('[data-p360-protocol] .nt-svc-tab-s'); await page.fill('[data-p360-protocol] .nt-svc-q', nombre); }   // la búsqueda llega a todas las categorías
  await op.first().click(); await page.waitForTimeout(250);
}
const P2 = 'p2000000-0000-4000-8000-000000000002', P3 = 'p3000000-0000-4000-8000-000000000003';
// Botones de acción de «Datos del paciente», por fila (rótulo <dt>). Se corre dentro de la página.
// tel / correo: textos de los botones de esa fila. agregarFueraDeContacto: botones «Agregar» en cualquier otra fila.
function datosRowButtons() {
  const rows = Array.from(document.querySelectorAll('.p360-datos-list dt')).map(dt => ({ label: dt.textContent.trim(), buttons: Array.from(dt.parentElement.querySelectorAll('dd button')) }));
  const of = re => { const r = rows.find(x => re.test(x.label)); return r ? r.buttons.map(b => b.textContent.trim()) : null; };
  const isContact = l => /^Teléfono|^Correo/.test(l);
  return { tel: of(/^Teléfono/), correo: of(/^Correo/), agregarFueraDeContacto: rows.filter(r => !isContact(r.label)).reduce((n, r) => n + r.buttons.filter(b => b.hasAttribute('data-p360-edit-patient') || /^Agregar$/.test(b.textContent.trim())).length, 0) };
}

// Los datos de prueba fechan las citas «hace N horas» (fake-supabase-agenda.js). Corrida de madrugada, la cita de hace 5 h caía
// en el día anterior y la Consulta quedaba sin la cita de hoy. Se fija una zona horaria (con el reloj real) en la que ahora son
// las 15:00, para que esas citas caigan siempre en el mismo día local sin importar la hora a la que se corra el humo.
function midAfternoonZone() {
  let off = 15 - new Date().getUTCHours();            // horas a sumar a UTC para que localmente sean las 15
  if (off > 14) off -= 24; if (off < -12) off += 24;  // rango válido de Etc/GMT
  return off === 0 ? 'Etc/GMT' : 'Etc/GMT' + (off > 0 ? '-' : '+') + Math.abs(off); // Etc/GMT invierte el signo
}
async function open(browser, who, size, patient) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: size || { width: 1500, height: 950 }, timezoneId: midAfternoonZone() }); const page = await ctx.newPage(); const errs = [];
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
    // Por fila: la de Sucursal tiene su propio botón («Asignar sucursal»), que no cuenta como «Agregar».
    const agregar = await page.evaluate(datosRowButtons);
    console.log('4) Datos del paciente, «Agregar»:', JSON.stringify(agregar));
    check(agregar.tel.join() === 'Agregar' && agregar.correo.join() === 'Agregar' && agregar.agregarFueraDeContacto === 0, 'sin teléfono ni correo, Datos del paciente debe ofrecer «Agregar» en ambas filas');
    await page.click('.p360-datos-list [data-p360-edit-patient]'); await page.waitForTimeout(300);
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
    await page.click('[data-p360-open-datos]'); await page.waitForTimeout(500);
    const tel = await page.evaluate(datosRowButtons);
    check(tel.tel.length === 0 && tel.correo.join() === 'Agregar' && tel.agregarFueraDeContacto === 0, 'con teléfono y sin correo debe ofrecer «Agregar» solo en el correo: ' + JSON.stringify(tel));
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
    const lista = await page.evaluate(() => { const h = document.querySelector('[data-p360-protocol]'); return { hay: !!(h && h.querySelector('.pc-wrap')), proc: h && h.querySelector('.nt-h') ? h.querySelector('.nt-h').textContent : '', conteoViejo: !!(h && (h.querySelector('.pc-bar, .pc-count, .pc-box') || /de 6 pasos/.test(h.textContent))), dictar: !!(h && [...h.querySelectorAll('button')].some((x) => /^Dictar$/.test(x.textContent))), firmar: !!(h && [...h.querySelectorAll('button')].some((x) => /^Firmar nota/.test(x.textContent))) }; });
    console.log('9) protocolo:', JSON.stringify(lista));
    check(lista.hay && lista.dictar && lista.firmar && /^Profilaxis/.test(lista.proc) && !lista.conteoViejo, 'Consulta debe mostrar la nota con espacios, «Dictar», «Firmar nota» y sin conteo de pasos');
    const medir = () => page.evaluate(() => { const w = document.querySelector('[data-p360-protocol] .pc-wrap'); return { alto: Math.round(w.getBoundingClientRect().height), pantalla: window.innerHeight, ancho: Math.round(w.getBoundingClientRect().width), sinScrollLateral: document.documentElement.scrollWidth <= window.innerWidth + 1 }; });
    // La cita es una limpieza: sin odontograma. Al cambiar a «Resina» y tocar la pieza aparece, en una ventana.
    check(await page.evaluate(() => !document.querySelector('.pc-map')), 'una limpieza no muestra el odontograma');
    await cambiarServicio(page, 'Resina clase II');
    check(await page.evaluate(() => !document.querySelector('.pc-map')), 'el odontograma solo aparece al tocar la pieza');
    await page.click('[data-p360-protocol] [data-stage="2"]'); await page.click('[data-p360-protocol] [data-blank="teeth"]'); await page.click('.nt-pop .pc-map [data-tooth="36"]'); await page.click('.nt-pop .pc-map [data-tooth="37"]');
    const pieza = await page.evaluate(() => ({ encabezado: document.querySelector('[data-p360-protocol] .nt-h').textContent, marcadas: [...document.querySelectorAll('.nt-pop .pc-map [aria-pressed=true]')].map((e) => e.dataset.tooth) }));
    console.log('9a) odontograma:', JSON.stringify(pieza));
    check(/piezas 36 y 37/.test(pieza.encabezado) && pieza.marcadas.join() === '36,37', 'elegir 36 y 37 en el odontograma llena la pieza de la nota');
    await page.keyboard.press('Escape');
    const conMapa = await medir(); console.log('9b) alto de la tarjeta (1366x768):', JSON.stringify(conMapa));
    check(conMapa.alto <= conMapa.pantalla * 3.2, 'la tarjeta cabe en 3.2 pantallas: ' + conMapa.alto);
    // Material del inventario.
    await page.click('[data-p360-protocol] [data-stage="1"]'); await page.click('[data-p360-protocol] .pc-add-mat'); await page.waitForTimeout(500);   // el material está en «Antes»
    const material = await page.evaluate(() => ({ filas: [...document.querySelectorAll('[data-p360-protocol] .pc-mname')].map((e) => e.textContent), aviso: document.querySelector('[data-p360-protocol] .pc-picker').textContent.slice(0, 120) }));
    console.log('9c) selector de material:', JSON.stringify(material));
    check(material.filas.join('|') === 'Articaína cartucho · 9 disponibles|Resina A2 · 14 disponibles', 'el selector muestra solo lo que tiene existencia, con su cantidad');
    await page.click('[data-p360-protocol] [aria-label="Más Resina A2"]');
    check(await page.evaluate(() => /Resina A2 ×1/.test(document.querySelector('[data-p360-protocol] [data-step="materials"] .pc-dat').textContent)), 'el material elegido aparece resumido en su línea');
    const conSelector = await medir(); console.log('9d) alto con selector (1366x768):', JSON.stringify(conSelector));
    check(conSelector.alto <= conSelector.pantalla * 3.2, 'la tarjeta con el selector abierto cabe en 3.2 pantallas: ' + conSelector.alto);
    if (process.env.SMYL_SHOTS) await page.screenshot({ path: path.join(process.env.SMYL_SHOTS, 'consulta-protocolo.png'), fullPage: true });
    // Cerrada: una pantalla en PC y en celular.
    await page.click('[data-p360-protocol] .nt-sheet-done'); await page.waitForTimeout(150);
    check(await page.evaluate(() => document.querySelector('[data-p360-protocol] .nt-more').hidden), '«Listo» cierra la ventana «Material de hoy»');
    const cerradaPc = await medir(); console.log('9e) alto cerrada (1366x768):', JSON.stringify(cerradaPc));
    check(cerradaPc.alto < cerradaPc.pantalla * 3.2 && cerradaPc.sinScrollLateral, 'la tarjeta cabe en 3.2 pantallas de PC sin scroll lateral: ' + cerradaPc.alto);
    await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300);
    const cerradaCel = await medir(); console.log('9f) alto cerrada (390 px):', JSON.stringify(cerradaCel));
    check(cerradaCel.alto < cerradaCel.pantalla * 4.5 && cerradaCel.sinScrollLateral, 'la tarjeta cabe en 4.5 pantallas de celular sin scroll lateral: ' + cerradaCel.alto);
    await page.click('[data-p360-protocol] [data-stage="2"]'); await page.click('[data-p360-protocol] [data-blank="teeth"]');
    const mapaCel = await medir(); console.log('9g) alto con la ventana del odontograma (390 px):', JSON.stringify(mapaCel));
    check(mapaCel.alto <= mapaCel.pantalla * 4.5 && mapaCel.sinScrollLateral, 'con el odontograma abierto cabe en 4.5 pantallas de celular: ' + mapaCel.alto);
    if (process.env.SMYL_SHOTS) await page.screenshot({ path: path.join(process.env.SMYL_SHOTS, 'consulta-protocolo-celular.png'), fullPage: true });
    await page.keyboard.press('Escape');
    // «Guardar borrador» guarda sin abrir ninguna ventana (el registro de procedimiento ya no se abre desde la tarjeta).
    await page.evaluate(() => [...document.querySelectorAll('[data-p360-protocol] button')].find((x) => x.textContent === 'Guardar borrador').click());
    await page.waitForTimeout(800);
    check(await page.evaluate(() => !document.querySelector('dialog.ps-dialog[open]')), '«Guardar borrador» no abre el registro de procedimiento');
    console.log('9h) «Guardar borrador» guarda sin ventana');
    check(errs.length === 0, 'errores de página: ' + JSON.stringify(errs));
    await ctx.close();
  }

  // ── Consulta: formato de la nota (una tipografía, espacios en línea, encabezado único, tarjeta compacta) y capturas ──
  for (const [ancho, alto, etiqueta] of [[1440, 900, 'escritorio'], [390, 844, 'celular']]) {
    const { ctx, page, errs } = await open(b, 'dueno', { width: ancho, height: alto }, P3);
    await page.click('[data-p360-tab="visits"]'); await page.waitForTimeout(400);
    const shot = (n, pre = 'v2') => process.env.SMYL_SHOTS ? page.locator('[data-p360-today-card]').screenshot({ path: path.join(process.env.SMYL_SHOTS, `${pre}-${n}-${etiqueta}.png`) }) : null;
    const tarjeta = () => page.evaluate(() => {
      const w = document.querySelector('[data-p360-protocol] .pc-wrap'), card = document.querySelector('[data-p360-today-card]'), r = (e) => Math.round(e.getBoundingClientRect().height);
      const fams = new Set([...w.querySelectorAll('.nt-paper, .nt-paper *, .nt-head *, .nt-proc *, .nt-close *, .nt-foot *, .nt-que-ta')].map((e) => getComputedStyle(e).fontFamily));
      const bl = [...w.querySelectorAll('.nt-bl')].filter((e) => e.offsetParent), paper = getComputedStyle(w.querySelector('.nt-paper'));
      return { alto: r(w), tarjeta: r(card), familias: [...fams], serif: [...fams].some((f) => /serif|georgia|source/i.test(f) && !/sans-serif/i.test(f.replace(/system-ui/g, ''))),
        notaPx: paper.fontSize, huecosPx: [...new Set(bl.map((e) => getComputedStyle(e).fontSize))], huecosConCaja: bl.some((e) => getComputedStyle(e).backgroundColor !== 'rgba(0, 0, 0, 0)' && !e.matches(':hover') && !e.classList.contains('is-proposed')),
        encabezados: document.querySelectorAll('[data-p360-today-card] .p360-section-head, [data-p360-today-card] .nt-head').length, titulos: [...document.querySelectorAll('[data-p360-today-card] .nt-kicker')].map((e) => e.textContent),
        estado: !!w.querySelector('.nt-status .p360-today-line'), otras: !!w.querySelector('.nt-head-a [data-p360-others-btn]'), sinScroll: document.documentElement.scrollWidth <= window.innerWidth + 1 };
    });
    // Limpieza (el servicio de la cita). La tarjeta abre en «Antes»; la nota está en «Durante».
    await page.click('[data-p360-protocol] [data-stage="2"]'); await page.waitForTimeout(150);
    const l = await tarjeta(); console.log(`9i) limpieza ${etiqueta}:`, JSON.stringify(l));
    if (ancho < 700) {
      // Celular: en Consulta se oculta la barra de la app y la barra «Firmar nota» queda a la vista; en otra pestaña la barra de la app vuelve.
      await page.click('[data-p360-protocol] [data-stage="3"]'); await page.waitForTimeout(150);   // la barra «Firmar nota» solo está en la etapa 3 (en las demás, «Siguiente»)
      const nav = () => page.evaluate(() => { const n = document.querySelector('.pro-mobile-nav'); return n ? getComputedStyle(n).display : 'sin barra'; });
      const barra = await page.evaluate(() => { const b = document.querySelector('[data-p360-protocol] .pc-save'), r = b.getBoundingClientRect(), x = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); const as = b.closest('.nt-aside'), anc = []; for (let e = as.parentElement; e; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.overflowY !== 'visible' || cs.overflowX !== 'visible') anc.push((e.id || e.className || e.tagName) + ':' + cs.overflowX + '/' + cs.overflowY); } return { dentro: r.top >= 0 && r.bottom <= window.innerHeight, encima: !!(x && (x === b || b.contains(x))), pos: getComputedStyle(as).position, top: Math.round(r.top), vh: window.innerHeight, encimaDe: x ? (x.className || x.tagName) : '', anc }; });
      console.log('9i) celular barra:', JSON.stringify({ nav: await nav(), barra }));
      check((await nav()) === 'none' && barra.dentro && barra.encima, 'celular: en Consulta la barra de la app se oculta y «Firmar nota» se ve sin nada encima');
      await page.click('[data-p360-tab="overview"]'); await page.waitForTimeout(200);
      check((await nav()) !== 'none', 'celular: fuera de Consulta la barra de la app vuelve');
      await page.click('[data-p360-tab="visits"]'); await page.waitForTimeout(300);
      if (process.env.SMYL_SHOTS) await page.screenshot({ path: path.join(process.env.SMYL_SHOTS, 'v5-consulta-celular-pantalla.png') });
    }
    check(l.encabezados === 1 && l.titulos.length === 0, 'un solo encabezado, sin el rótulo «Consulta de hoy»');
    check(l.otras, '«Otras notas» queda en la tarjeta');
    check(await page.evaluate(() => !/Sin consulta abierta|Abrir consulta de hoy|¿Qué hago hoy/.test(document.querySelector('#p-paciente-detalle').innerText)), 'sin «Sin consulta abierta», «Abrir consulta de hoy» ni la pregunta de la pestaña');
    check(!l.serif && l.familias.length === 1, 'una sola tipografía en la tarjeta: ' + l.familias.join(' | '));
    check(l.notaPx === '16px' && l.huecosPx.join() === '16px', 'la nota y sus espacios miden 16 px: ' + l.notaPx + ' / ' + l.huecosPx.join());
    check(!l.huecosConCaja && l.sinScroll, 'los espacios son texto, no cajas, y no hay scroll lateral');
    if (ancho >= 1000) check(l.alto <= 760, 'la limpieza cabe en 760 px de alto (etapas y panel «Para firmar»): ' + l.alto);
    await shot('limpieza');
    check(await page.evaluate(() => !/Procedimiento|Formato de nota/.test(document.querySelector('[data-p360-protocol]').textContent) && !document.querySelector('.nt-change')), 'no hay línea ni menú de «Procedimiento»');
    // Aplicación de flúor → limpieza.
    await cambiarServicio(page, 'Aplicación de flúor'); check(await page.evaluate(() => /^Profilaxis/.test(document.querySelector('[data-p360-protocol] .nt-h').textContent)), 'flúor da el formato de limpieza'); await shot('fluor'); await shot('servicio-elegido', 'v4');
    // Resina.
    await cambiarServicio(page, 'Resina clase II');
    console.log(`9i) resina ${etiqueta}:`, JSON.stringify(await tarjeta())); await shot('resina');
    // Sin servicio: formato libre «¿Qué se hizo?»; sin anestesia hasta que se agregue.
    await page.click('[data-p360-protocol] [data-stage="1"]'); { const q = page.locator('[data-p360-protocol] .pc-svc-chip'); while (await q.count()) { await q.first().click(); await page.waitForTimeout(80); } await page.waitForTimeout(200); }
    check(await page.evaluate(() => document.querySelector('.nt-svc-browser').hidden && /Elige el servicio/.test(document.querySelector('[data-p360-protocol] .nt-hint').textContent) && document.querySelector('[data-p360-protocol] .nt-svc-change').textContent === 'Elegir servicio'), 'sin servicio la lista queda cerrada con «Elegir servicio» y la pista'); await page.click('[data-p360-protocol] .nt-svc-change'); check(await page.evaluate(() => !document.querySelector('.nt-svc-browser').hidden && document.querySelectorAll('.nt-svc-opt').length >= 2), 'al tocar «Elegir servicio» se abre la lista por categorías'); await shot('sin-servicio'); await shot('servicios-abierto', 'v4'); await page.click('[data-p360-protocol] .nt-svc-tab-s'); await page.fill('[data-p360-protocol] .nt-svc-q', 'resi'); await page.waitForTimeout(200); await shot('buscar', 'v4'); await page.fill('[data-p360-protocol] .nt-svc-q', ''); await page.click('[data-p360-protocol] .nt-svc-tab:not(.nt-svc-tab-s)');
    await shot('sin-servicio', 'v4');
    const o = await page.evaluate(() => ({ cuadro: !!document.querySelector('[data-p360-protocol] .nt-que-ta') && !document.querySelector('[data-p360-protocol] .nt-que').hidden, anestesia: !!document.querySelector('[data-p360-protocol] [data-blank="agent"]'), agregar: (document.querySelector('[data-p360-protocol] .nt-add:not([hidden])') || {}).textContent, linea: document.querySelector('[data-p360-protocol] .nt-paper').textContent, chips: [...document.querySelectorAll('[data-p360-protocol] .nt-opt-chip')].map((e) => e.textContent) }));
    console.log(`9i) otro ${etiqueta}:`, JSON.stringify(o));
    check(o.cuadro && o.anestesia && !o.agregar && /^\s*Anestesia elegir\.\s*$/.test(o.linea) && o.chips.some((t) => /^\+ Pieza o zona$/.test(t)) && !/opcional/.test(o.linea), '«Otro»: cuadro «¿Qué se hizo?», zona como «+ Pieza o zona» y anestesia como espacio obligatorio (nunca «none» en silencio)');
    await page.click('[data-p360-protocol] [data-stage="2"]'); await page.fill('[data-p360-protocol] .nt-que-ta', 'Se aplicó barniz de flúor en ambas arcadas. Sin molestias.'); await page.waitForTimeout(150);
    console.log(`9i) otro con texto ${etiqueta}:`, JSON.stringify(await tarjeta())); await shot('otro');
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
