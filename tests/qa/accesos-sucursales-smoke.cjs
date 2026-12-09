// Humo de navegador de «Accesos entre sucursales» (Mi clínica → Sucursales): la tarjeta solo la ve el perfil global,
// lista los accesos (50 y «Mostrar más»), cambia de periodo, muestra vacío y error con «Reintentar», y pinta nombres como texto.
// Datos sintéticos; Supabase simulado (tests/qa/fake-supabase-agenda.js ampliado aquí).
//   NODE_PATH=$(npm root -g) node tests/qa/accesos-sucursales-smoke.cjs      (requiere Playwright y Chromium)
// Sale con código 1 si algo falla.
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

const EXTRA = `
  db.smyl_branches=[{id:'b1',tenant_id:T,name:'Centro',is_default:true,active:true},{id:'b2',tenant_id:T,name:'Lomas Verdes',is_default:false,active:true}];
  const mk=(n,days)=>Array.from({length:n},(_,i)=>({accessed_at:new Date(Date.now()-(i+1)*3600*1000).toISOString(),actor_id:'u'+i,actor_name:i===0?'Dra. <b>Prueba</b>':'Persona Sintética '+i,
    patient_id:'p'+i,patient_name:i===1?'Paciente <i>x</i> Uno':'Paciente Sintético '+i,home_branch_id:'b2',home_branch_name:'Lomas Verdes',via:i%2?'chat':'ficha'}));
  window.__accessRows=mk(120);
  window.__rpcs={
    smyl_cross_branch_access_report:(a)=>{
      if(window.__reportFail){return Promise.resolve({data:null,error:{message:'Failed to fetch'}});}
      return Promise.resolve({data:window.__accessRows.slice(0,a.p_limit).map(r=>({...r})),error:null});
    },
    smyl_patient_branch_backfill_preview:()=>Promise.resolve({data:[],error:null})
  };
  `;

function fakeSource() {
  let src = fs.readFileSync(path.join(__dirname, 'fake-supabase-agenda.js'), 'utf8').replace(/\r\n/g, '\n');
  src = src.replace('window.__db=db;', EXTRA + 'window.__db=db;');
  src = src.replace('rpc:async(name,args)=>{', 'rpc:async(name,args)=>{if(window.__rpcs&&window.__rpcs[name]){window.__calls.push([\'rpc\',name,args]);return window.__rpcs[name](args);}');
  if (!src.includes('window.__rpcs[name]') || !src.includes('window.__accessRows=')) throw new Error('No se pudo ampliar el doble de Supabase.');
  return src;
}

const scopeStub = (global) => `(function(){var s={ALL:'all',whenReady:function(){return Promise.resolve();},effectiveId:function(){return null;},scopeLabel:function(){return '';},
  isGlobal:function(){return ${global};},isAll:function(){return false;},get:function(){return null;},branches:function(){return [];},choose:function(){},install:function(){},init:function(){return Promise.resolve();},_state:{}};
  Object.defineProperty(window,'SmylBranchScope',{get:function(){return s;},set:function(){},configurable:true});})();`;

async function open(browser, { global, fail, empty, size }) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: size || { width: 1280, height: 900 } });
  const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(e.message.slice(0, 200)));
  const source = fakeSource();
  await page.route('**/*', (r) => {
    const u = r.request().url();
    if (u.includes('@supabase/supabase-js') || u.includes('/vendor/supabase-js-')) return r.fulfill({ status: 200, contentType: 'text/javascript', body: source });
    return u.startsWith('http://127.0.0.1') ? r.continue() : r.abort();
  });
  await page.addInitScript(scopeStub(!!global));
  if (fail) await page.addInitScript('window.__reportFailInit=true;');
  await page.addInitScript(`Object.defineProperty(window,'__reportFail',{get:function(){return window.__reportFailInit===true;},set:function(v){window.__reportFailInit=!!v;},configurable:true});`);
  await page.goto(`http://127.0.0.1:${server.address().port}/app.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4500);
  if (empty) await page.evaluate(() => { window.__accessRows = []; });
  await page.evaluate(() => ir('clinica'));
  await page.waitForTimeout(1800);
  return { ctx, page, errs };
}
const calls = (page, name) => page.evaluate((n) => window.__calls.filter((c) => c[0] === 'rpc' && c[1] === n).map((c) => c[2]), name);

server.listen(0, '127.0.0.1', async () => {
  const b = await chromium.launch({ executablePath: process.env.SMYL_CHROMIUM || undefined }); let fails = 0;
  const check = (cond, msg) => { if (!cond) { console.log('FALLA · ' + msg); fails++; } else console.log('ok · ' + msg); };
  try {
    // 1) Cuenta que no es global: la tarjeta está oculta y no se pide el reporte.
    {
      const { ctx, page, errs } = await open(b, { global: false });
      check(await page.evaluate(() => document.getElementById('clinic-admin-access').hidden), 'no global: la tarjeta está oculta');
      check((await calls(page, 'smyl_cross_branch_access_report')).length === 0, 'no global: no se pide el reporte');
      check(errs.length === 0, 'no global: sin errores de página ' + JSON.stringify(errs));
      await ctx.close();
    }
    // 2) Perfil global a 390 px: lista de 50, «Mostrar más», texto como texto, periodo, sin desborde.
    {
      const { ctx, page, errs } = await open(b, { global: true, size: { width: 390, height: 844 } });
      check(await page.evaluate(() => !document.getElementById('clinic-admin-access').hidden), 'global: la tarjeta se ve');
      const first = await calls(page, 'smyl_cross_branch_access_report');
      check(first.length === 1 && first[0].p_days === 30 && first[0].p_limit === 200, 'pide 30 días y 200 filas: ' + JSON.stringify(first));
      check(/Registra lo que se abre desde la app\. No sustituye los permisos de cada sucursal\./.test(await page.innerText('#clinic-admin-access')), 'texto fijo de honestidad');
      check(await page.locator('.clinic-admin-access-item').count() === 50, '50 accesos visibles');
      check(/120 accesos en los últimos 30 días \(se muestran 50\)/.test(await page.innerText('#clinic-admin-access-status')), 'resumen: ' + (await page.innerText('#clinic-admin-access-status')));
      check(await page.getAttribute('#clinic-admin-access-status', 'aria-live') === 'polite', 'el estado es aria-live');
      const firstItem = (await page.locator('.clinic-admin-access-item').first().innerText()).replace(/\s+/g, ' ');
      check(firstItem.includes('Dra. <b>Prueba</b> abrió a Paciente Sintético 0') && firstItem.includes('Paciente de la sucursal Lomas Verdes · desde la ficha'), 'primer renglón correcto: ' + firstItem);
      check(await page.locator('#clinic-admin-access b, #clinic-admin-access i').count() === 0, 'un nombre con <b> se pinta como texto, no como etiqueta');
      const second = (await page.locator('.clinic-admin-access-item').nth(1).innerText()).replace(/\s+/g, ' ');
      check(second.includes('desde el chat') && second.includes('Paciente <i>x</i> Uno'), 'segundo: desde el chat y nombre literal');
      check(/\d/.test(await page.locator('.clinic-admin-access-when').first().innerText()), 'muestra fecha y hora local');
      check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'a 390 px no hay desborde horizontal');
      check(await page.evaluate(() => { const c = document.getElementById('clinic-admin-access').getBoundingClientRect(); return c.right <= window.innerWidth + 1 && c.left >= -1; }), 'la tarjeta cabe en 390 px');
      await page.getByRole('button', { name: 'Mostrar más' }).click(); await page.waitForTimeout(200);
      check(await page.locator('.clinic-admin-access-item').count() === 100, '«Mostrar más» agrega 50');
      check(await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('clinic-admin-access-item')), 'el foco pasa al primer acceso nuevo');
      await page.getByRole('button', { name: 'Mostrar más' }).click(); await page.waitForTimeout(200);
      check(await page.locator('.clinic-admin-access-item').count() === 120 && await page.getByRole('button', { name: 'Mostrar más' }).count() === 0, 'al llegar al final desaparece «Mostrar más»');
      check((await calls(page, 'smyl_cross_branch_access_report')).length === 1, '«Mostrar más» no vuelve a pedir al servidor');
      // Periodo.
      for (const days of [7, 90]) {
        await page.selectOption('#clinic-admin-access-days', String(days)); await page.waitForTimeout(500);
        const all = await calls(page, 'smyl_cross_branch_access_report');
        check(all[all.length - 1].p_days === days, 'cambiar a ' + days + ' días llama con p_days=' + days);
        check(await page.locator('.clinic-admin-access-item').count() === 50, 'al cambiar de periodo vuelve a 50 visibles');
        check(new RegExp('en los últimos ' + days + ' días').test(await page.innerText('#clinic-admin-access-status')), 'el resumen dice ' + days + ' días');
      }
      check(errs.length === 0, 'global: sin errores de página ' + JSON.stringify(errs));
      await ctx.close();
    }
    // 3) Sin accesos: mensaje de vacío (no queda en blanco).
    {
      const { ctx, page } = await open(b, { global: true, empty: true });
      await page.selectOption('#clinic-admin-access-days', '30'); await page.waitForTimeout(500);
      check((await page.innerText('#clinic-admin-access-status')).trim() === 'Nadie ha abierto pacientes de otra sucursal en los últimos 30 días.', 'vacío: ' + (await page.innerText('#clinic-admin-access-status')));
      await ctx.close();
    }
    // 4) Falla el reporte: error visible con «Reintentar» que recupera la lista.
    {
      const { ctx, page } = await open(b, { global: true, fail: true });
      const text = (await page.innerText('#clinic-admin-access')).replace(/\s+/g, ' ');
      check(/No se pudo revisar los accesos entre sucursales\./.test(text) && /Reintentar/.test(text), 'error de carga visible con «Reintentar»: ' + text);
      check(await page.locator('.clinic-admin-access-item').count() === 0, 'con error no se pinta una lista vacía');
      await page.evaluate(() => { window.__reportFail = false; });
      await page.locator('#clinic-admin-access').getByRole('button', { name: 'Reintentar' }).click(); await page.waitForTimeout(800);
      check(await page.locator('.clinic-admin-access-item').count() === 50, '«Reintentar» recupera la lista');
      await ctx.close();
    }
  } finally { await b.close(); server.close(); }
  if (fails) { console.log(fails + ' falla(s)'); process.exit(1); }
  console.log('Todo bien.');
});
