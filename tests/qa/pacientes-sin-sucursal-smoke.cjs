// Humo de navegador de «Pacientes sin sucursal» (Mi clínica → Sucursales): la tarjeta solo la ve el perfil global,
// muestra resumen y lista, asigna las sugeridas tras confirmar, asigna a mano y ofrece «Reintentar» si falla la revisión.
// Datos sintéticos; Supabase simulado (tests/qa/fake-supabase-agenda.js ampliado aquí).
//   NODE_PATH=$(npm root -g) node tests/qa/pacientes-sin-sucursal-smoke.cjs      (requiere Playwright y Chromium)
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
  const mkRows=(n)=>Array.from({length:n},(_,i)=>({patient_id:'q'+i,patient_name:'Paciente Sintético '+i,proposed_branch_id:null,proposed_branch_name:null,basis:'sin_evidencia',appointments:0,firm:false}));
  window.__orphans=[
    {patient_id:'f1',patient_name:'Ana Prueba <b>x</b>',proposed_branch_id:'b1',proposed_branch_name:'Centro',basis:'citas',appointments:3,firm:true},
    {patient_id:'f2',patient_name:'Beto Prueba',proposed_branch_id:'b1',proposed_branch_name:'Centro',basis:'citas',appointments:1,firm:true},
    {patient_id:'r1',patient_name:'Carla Prueba',proposed_branch_id:'b2',proposed_branch_name:'Lomas Verdes',basis:'ultima_cita',appointments:4,firm:false}
  ].concat(mkRows(120));
  window.__rpcs={
    smyl_patient_branch_backfill_preview:()=>{
      if(window.__previewFail){return Promise.resolve({data:null,error:{message:'Failed to fetch'}});}
      return Promise.resolve({data:window.__orphans.map(r=>({...r})),error:null});
    },
    smyl_patient_branch_backfill_apply:(a)=>{
      const ids=a.p_patient_ids;
      const hit=window.__orphans.filter(r=>ids?ids.includes(r.patient_id):r.firm);
      window.__orphans=window.__orphans.filter(r=>!hit.includes(r));
      return Promise.resolve({data:{ok:true,assigned:hit.length},error:null});
    },
    smyl_transfer_patient_branch:(a)=>{
      window.__orphans=window.__orphans.filter(r=>r.patient_id!==a.p_patient_id);
      return Promise.resolve({data:{ok:true},error:null});
    }
  };
  `;

function fakeSource() {
  let src = fs.readFileSync(path.join(__dirname, 'fake-supabase-agenda.js'), 'utf8').replace(/\r\n/g, '\n');
  src = src.replace('window.__db=db;', EXTRA + 'window.__db=db;');
  src = src.replace('rpc:async(name,args)=>{', 'rpc:async(name,args)=>{if(window.__rpcs&&window.__rpcs[name]){window.__calls.push([\'rpc\',name,args]);return window.__rpcs[name](args);}');
  if (!src.includes('window.__rpcs[name]') || !src.includes('window.__orphans=')) throw new Error('No se pudo ampliar el doble de Supabase.');
  return src;
}

const scopeStub = (global) => `(function(){var s={ALL:'all',whenReady:function(){return Promise.resolve();},effectiveId:function(){return null;},scopeLabel:function(){return '';},
  isGlobal:function(){return ${global};},isAll:function(){return false;},get:function(){return null;},branches:function(){return [];},choose:function(){},install:function(){},init:function(){return Promise.resolve();},_state:{}};
  Object.defineProperty(window,'SmylBranchScope',{get:function(){return s;},set:function(){},configurable:true});})();`;

async function open(browser, { global, previewFail, size }) {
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
  if (previewFail) await page.addInitScript('window.__previewFail=true;');
  await page.goto(`http://127.0.0.1:${server.address().port}/app.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4500);
  await page.evaluate(() => ir('clinica'));
  await page.waitForTimeout(1800);
  return { ctx, page, errs };
}
const calls = (page, name) => page.evaluate((n) => window.__calls.filter((c) => c[0] === 'rpc' && c[1] === n).map((c) => c[2]), name);

server.listen(0, '127.0.0.1', async () => {
  const b = await chromium.launch({ executablePath: process.env.SMYL_CHROMIUM || undefined }); let fails = 0;
  const check = (cond, msg) => { if (!cond) { console.log('FALLA · ' + msg); fails++; } else console.log('ok · ' + msg); };
  try {
    // 1) Cuenta que no es global: la tarjeta no existe a la vista y no se pide nada al servidor.
    {
      const { ctx, page, errs } = await open(b, { global: false });
      check(await page.evaluate(() => document.getElementById('clinic-admin-orphans').hidden), 'no global: la tarjeta está oculta');
      check((await calls(page, 'smyl_patient_branch_backfill_preview')).length === 0, 'no global: no se pide la vista previa');
      check(errs.length === 0, 'no global: sin errores de página ' + JSON.stringify(errs));
      await ctx.close();
    }
    // 2) Perfil global: resumen, lista de 100, mostrar más, asignar sugeridas con confirmación, asignar a mano.
    {
      const { ctx, page, errs } = await open(b, { global: true, size: { width: 390, height: 844 } });
      check(await page.evaluate(() => !document.getElementById('clinic-admin-orphans').hidden), 'global: la tarjeta se ve');
      const summary = (await page.innerText('#clinic-admin-orphans-summary')).trim();
      check(summary === '123 pacientes sin sucursal: 2 con propuesta firme, 1 por revisar, 120 sin evidencia', 'resumen correcto: ' + summary);
      check(await page.getAttribute('#clinic-admin-orphans-summary', 'aria-live') === 'polite', 'el resumen es aria-live');
      check(await page.locator('.clinic-admin-orphan').count() === 100, 'se muestran 100 filas como máximo');
      check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'a 390 px no hay desborde horizontal');
      const first = await page.evaluate(() => { const li = document.querySelector('.clinic-admin-orphan'); return { text: li.innerText, bold: li.querySelectorAll('b').length, sel: li.querySelector('select').value }; });
      check(/Ana Prueba <b>x<\/b>/.test(first.text) && first.bold === 0, 'el nombre del servidor se pinta como texto, no como HTML');
      check(/Todas sus citas son en Centro \(3 citas\)/.test(first.text), 'motivo en español: ' + first.text.replace(/\s+/g, ' '));
      check(first.sel === 'b1', 'preselecciona la sucursal propuesta');
      const more = await page.getByRole('button', { name: /Mostrar más/ });
      check(await more.count() === 1, 'hay botón «Mostrar más»');
      await more.click();
      check(await page.locator('.clinic-admin-orphan').count() === 123, '«Mostrar más» muestra el resto');
      // Sugeridas: cancelar no llama; aceptar llama apply con null.
      await page.getByRole('button', { name: 'Asignar las 2 sugeridas' }).click();
      await page.waitForSelector('#clinic-admin-confirm[open]');
      check(/no toca historia clínica/.test(await page.innerText('#clinic-admin-confirm')) && /registro de quién lo hizo/.test(await page.innerText('#clinic-admin-confirm')), 'la confirmación explica el alcance');
      await page.click('#clinic-admin-confirm .btn-secondary'); await page.waitForTimeout(300);
      check((await calls(page, 'smyl_patient_branch_backfill_apply')).length === 0, 'cancelar no llama a apply');
      await page.getByRole('button', { name: 'Asignar las 2 sugeridas' }).click();
      await page.waitForSelector('#clinic-admin-confirm[open]');
      await page.click('#clinic-admin-confirm .btn-primary'); await page.waitForTimeout(1200);
      const applies = await calls(page, 'smyl_patient_branch_backfill_apply');
      check(applies.length === 1 && applies[0].p_patient_ids === null, 'confirmar llama a apply con p_patient_ids = null: ' + JSON.stringify(applies));
      check(/Se asignó sucursal a 2 pacientes/.test(await page.innerText('#clinic-admin-feedback')), 'avisa de éxito');
      check(/121 pacientes sin sucursal: 0 con propuesta firme, 1 por revisar, 120 sin evidencia/.test(await page.innerText('#clinic-admin-orphans-summary')), 'recarga la vista previa');
      check(await page.getByRole('button', { name: /sugeridas/ }).count() === 0, 'sin firmes ya no hay botón de sugeridas');
      // A mano: «sin evidencia» exige elegir sucursal y usa el traslado.
      const row = page.locator('.clinic-admin-orphan', { hasText: 'Paciente Sintético 0' });
      check(await row.locator('button').isDisabled(), 'sin evidencia: «Asignar» espera a que se elija sucursal');
      await row.locator('select').selectOption('b2');
      await row.locator('button').click(); await page.waitForTimeout(1200);
      const tr = await calls(page, 'smyl_transfer_patient_branch');
      check(tr.length === 1 && tr[0].p_patient_id === 'q0' && tr[0].p_to_branch === 'b2', 'asignar a mano usa smyl_transfer_patient_branch: ' + JSON.stringify(tr));
      // Por revisar con su propuesta: apply con la lista de un paciente.
      await page.locator('.clinic-admin-orphan', { hasText: 'Carla Prueba' }).locator('button').click(); await page.waitForTimeout(1200);
      const one = (await calls(page, 'smyl_patient_branch_backfill_apply')).filter((a) => a.p_patient_ids);
      check(one.length === 1 && one[0].p_patient_ids[0] === 'r1', 'por revisar con su propuesta usa apply con ese paciente: ' + JSON.stringify(one));
      check(errs.length === 0, 'global: sin errores de página ' + JSON.stringify(errs));
      await ctx.close();
    }
    // 3) Falla la revisión: mensaje visible y «Reintentar» que vuelve a pedir.
    {
      const { ctx, page } = await open(b, { global: true, previewFail: true });
      const text = (await page.innerText('#clinic-admin-orphans')).replace(/\s+/g, ' ');
      check(/No se pudo revisar la lista de pacientes sin sucursal/.test(text) && /Reintentar/.test(text), 'error de carga visible con «Reintentar»: ' + text);
      await page.evaluate(() => { window.__previewFail = false; });
      await page.locator('#clinic-admin-orphans').getByRole('button', { name: 'Reintentar' }).click(); await page.waitForTimeout(800);
      check(/pacientes sin sucursal: 2 con propuesta firme/.test(await page.innerText('#clinic-admin-orphans-summary')), '«Reintentar» recupera la lista');
      await ctx.close();
    }
  } finally { await b.close(); server.close(); }
  if (fails) { console.log(fails + ' falla(s)'); process.exit(1); }
  console.log('Todo bien.');
});
