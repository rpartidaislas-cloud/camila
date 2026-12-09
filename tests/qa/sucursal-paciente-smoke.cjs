// Humo de navegador de «Sucursal del paciente» (Ficha 360 del perfil → Datos del paciente): botón «Asignar sucursal» /
// «Cambiar», cuadro con solo sucursales activas, guardado con los ids correctos, error del servidor visible, foco y Escape.
// Datos sintéticos; Supabase simulado (tests/qa/fake-supabase-agenda.js ampliado aquí).
//   NODE_PATH=$(npm root -g) node tests/qa/sucursal-paciente-smoke.cjs      (requiere Playwright y Chromium)
// Sale con código 1 si algo falla. Ojo: MILA se muda dentro de cualquier <dialog> modal abierto, por eso los selectores usan .smyl-pbranch-form.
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

const P2 = 'p2000000-0000-4000-8000-000000000002', P3 = 'p3000000-0000-4000-8000-000000000003';
const EXTRA = `
  db.smyl_branches=[{id:'b1',tenant_id:T,name:'Centro',is_default:true,active:true},{id:'b2',tenant_id:T,name:'Lomas Verdes',is_default:false,active:true},{id:'b3',tenant_id:T,name:'Sede Archivada',is_default:false,active:false}];
  db.camila_pacientes.find(p=>p.id==='${P2}').branch_id='b1';
  window.__rpcs={
    smyl_patient_timeline:()=>Promise.resolve({data:[],error:null}),
    smyl_set_patient_branch:(a)=>{
      if(window.__setFail){return Promise.resolve({data:null,error:{code:'42501',message:window.__setFail}});}
      const row=db.camila_pacientes.find(p=>p.id===a.p_patient_id);const from=row.branch_id||null;row.branch_id=a.p_branch_id;
      return Promise.resolve({data:{ok:true,patient_id:a.p_patient_id,from:from,to:a.p_branch_id},error:null});
    }
  };
  `;

function fakeSource() {
  let src = fs.readFileSync(path.join(__dirname, 'fake-supabase-agenda.js'), 'utf8').replace(/\r\n/g, '\n');
  src = src.replace('window.__db=db;', EXTRA + 'window.__db=db;');
  src = src.replace('rpc:async(name,args)=>{', 'rpc:async(name,args)=>{if(window.__rpcs&&window.__rpcs[name]){window.__calls.push([\'rpc\',name,args]);return window.__rpcs[name](args);}');
  if (!src.includes('window.__rpcs[name]') || !src.includes('smyl_set_patient_branch')) throw new Error('No se pudo ampliar el doble de Supabase.');
  return src;
}

const scopeStub = (global) => `(function(){var all=[{branch_id:'b1',name:'Centro'},{branch_id:'b2',name:'Lomas Verdes'},{branch_id:'b3',name:'Sede Archivada'}];
  var mine=${global ? 'all' : "[{branch_id:'b1',name:'Centro'}]"};
  var s={ALL:'all',whenReady:function(){return Promise.resolve();},effectiveId:function(){return null;},scopeLabel:function(){return '';},
  isGlobal:function(){return ${global};},isAll:function(){return false;},get:function(){return null;},branches:function(){return mine.slice();},choose:function(){},install:function(){},init:function(){return Promise.resolve();},_state:{}};
  Object.defineProperty(window,'SmylBranchScope',{get:function(){return s;},set:function(){},configurable:true});})();`;

async function open(browser, { global, patient }) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(e.message.slice(0, 200)));
  const source = fakeSource();
  await page.route('**/*', (r) => {
    const u = r.request().url();
    if (u.includes('@supabase/supabase-js') || u.includes('/vendor/supabase-js-')) return r.fulfill({ status: 200, contentType: 'text/javascript', body: source });
    return u.startsWith('http://127.0.0.1') ? r.continue() : r.abort();
  });
  await page.addInitScript(scopeStub(!!global));
  await page.goto(`http://127.0.0.1:${server.address().port}/app.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4500);
  await page.evaluate((id) => verPaciente(id), patient); await page.waitForTimeout(3500);
  await page.click('[data-p360-open-datos]'); await page.waitForTimeout(700);
  return { ctx, page, errs };
}
const calls = (page, name) => page.evaluate((n) => window.__calls.filter((c) => c[0] === 'rpc' && c[1] === n).map((c) => c[2]), name);
const options = (page) => page.$$eval('.smyl-pbranch-form select option', (xs) => xs.map((x) => ({ value: x.value, text: x.textContent })));

server.listen(0, '127.0.0.1', async () => {
  const b = await chromium.launch({ executablePath: process.env.SMYL_CHROMIUM || undefined }); let fails = 0;
  const check = (cond, msg) => { if (!cond) { console.log('FALLA · ' + msg); fails++; } else console.log('ok · ' + msg); };
  try {
    // 1) Paciente SIN sucursal, perfil global: «Asignar sucursal» resaltado, solo sucursales activas, error visible, guardar.
    {
      const { ctx, page, errs } = await open(b, { global: true, patient: P3 });
      const btn = page.locator('[data-p360-branch]');
      check(await btn.count() === 1 && (await btn.innerText()).trim() === 'Asignar sucursal', 'sin sucursal: botón «Asignar sucursal»');
      check(await btn.evaluate((x) => x.classList.contains('is-warn')), 'sin sucursal: el botón se resalta como aviso');
      check(/Sin asignar/.test(await page.innerText('.p360-datos-list')), 'sin sucursal: la fila dice «Sin asignar»');
      await btn.click(); await page.waitForSelector('.smyl-pbranch-dialog[open]'); await page.waitForTimeout(400);
      check(/Asignar sucursal/.test(await page.innerText('.smyl-pbranch-dialog h2')), 'el cuadro se titula «Asignar sucursal»');
      const opts = await options(page);
      check(opts.map((o) => o.text).join('|') === 'Elige la sucursal…|Centro|Lomas Verdes', 'solo sucursales activas: ' + JSON.stringify(opts));
      check(await page.locator('.smyl-pbranch-form input').count() === 0, 'sin sucursal previa no pide motivo');
      check(/Solo cambia la sucursal de registro; no toca la historia clínica\./.test(await page.innerText('.smyl-pbranch-dialog')), 'texto aclaratorio visible');
      check(await page.locator('.smyl-pbranch-actions button[type=submit]').isDisabled(), 'Guardar espera a que se elija una sucursal');
      check(await page.evaluate(() => document.activeElement && document.activeElement.tagName === 'SELECT' && !!document.activeElement.closest('dialog')), 'el foco queda dentro del cuadro (en la lista)');
      // Tab no se sale del cuadro.
      for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
      check(await page.evaluate(() => !!document.activeElement.closest('.smyl-pbranch-dialog')), 'el foco sigue atrapado tras varios Tab');
      // Error del servidor: se muestra tal cual y el cuadro sigue abierto.
      await page.evaluate(() => { window.__setFail = 'Para asignar sucursal necesitas poder ver al paciente y pertenecer a esa sucursal.'; });
      await page.selectOption('.smyl-pbranch-form select', 'b2');
      await page.click('.smyl-pbranch-actions button[type=submit]'); await page.waitForTimeout(500);
      const msg = (await page.innerText('.smyl-pbranch-message')).trim();
      check(msg === 'Para asignar sucursal necesitas poder ver al paciente y pertenecer a esa sucursal.', 'error del servidor visible tal cual: ' + msg);
      check(await page.locator('.smyl-pbranch-dialog[open]').count() === 1, 'tras el error el cuadro sigue abierto');
      check(await page.locator('.smyl-pbranch-message[role=alert]').count() === 1, 'el error se anuncia (role=alert)');
      // Escape cierra y el foco vuelve al botón que abrió el cuadro.
      await page.keyboard.press('Escape'); await page.waitForTimeout(300);
      check(await page.locator('.smyl-pbranch-dialog').count() === 0, 'Escape cierra el cuadro');
      check(await page.evaluate(() => !!document.activeElement && document.activeElement.hasAttribute('data-p360-branch')), 'el foco vuelve a «Asignar sucursal»');
      check((await calls(page, 'smyl_set_patient_branch')).length === 1, 'solo hubo el intento fallido');
      // Guardar bien.
      await page.evaluate(() => { window.__setFail = ''; });
      await page.click('[data-p360-branch]'); await page.waitForSelector('.smyl-pbranch-dialog[open]'); await page.waitForTimeout(300);
      await page.selectOption('.smyl-pbranch-form select', 'b2');
      await page.click('.smyl-pbranch-actions button[type=submit]'); await page.waitForTimeout(900);
      const sets = await calls(page, 'smyl_set_patient_branch');
      const last = sets[sets.length - 1];
      check(sets.length === 2 && last.p_patient_id === P3 && last.p_branch_id === 'b2', 'guardar llama a la RPC con los ids correctos: ' + JSON.stringify(last));
      check(await page.locator('.smyl-pbranch-dialog').count() === 0, 'al guardar el cuadro se cierra');
      check(await page.evaluate(() => window.pacienteActual.branch_id) === 'b2', 'pacienteActual.branch_id se actualiza');
      const row = await page.innerText('.p360-datos-list');
      check(/Sucursal\s+Lomas Verdes/.test(row), 'Datos vuelve a pintarse con el nombre de la sucursal');
      check((await page.locator('[data-p360-branch]').innerText()).trim() === 'Cambiar', 'ahora el botón dice «Cambiar»');
      check(await page.locator('[data-p360-branch].is-warn').count() === 0, 'ya no se resalta como aviso');
      check(/Sucursal del paciente: Lomas Verdes/.test(await page.innerText('[data-p360-panel="datos"] > .p360-notice[role=status]')), 'aviso de éxito visible dentro de Datos');
      check(errs.length === 0, 'sin errores de página ' + JSON.stringify(errs));
      await ctx.close();
    }
    // 2) Paciente CON sucursal (traslado): excluye la actual, pide motivo opcional y avisa del efecto.
    {
      const { ctx, page, errs } = await open(b, { global: true, patient: P2 });
      const btn = page.locator('[data-p360-branch]');
      check(await btn.count() === 1 && (await btn.innerText()).trim() === 'Cambiar', 'con sucursal: botón «Cambiar»');
      check(/Centro/.test(await page.innerText('.p360-datos-list')), 'con sucursal: la fila muestra «Centro»');
      await btn.click(); await page.waitForSelector('.smyl-pbranch-dialog[open]'); await page.waitForTimeout(400);
      check(/Trasladar a otra sucursal/.test(await page.innerText('.smyl-pbranch-dialog h2')), 'el cuadro se titula «Trasladar a otra sucursal»');
      const opts = await options(page);
      check(opts.map((o) => o.text).join('|') === 'Elige la sucursal…|Lomas Verdes', 'excluye la actual y las archivadas: ' + JSON.stringify(opts));
      check(/dejará de verse en la sucursal anterior, salvo que se comparta/.test(await page.innerText('.smyl-pbranch-dialog')), 'avisa que dejará de verse en la anterior');
      check(await page.locator('.smyl-pbranch-actions button[type=submit]').innerText() === 'Trasladar', 'el botón dice «Trasladar»');
      await page.selectOption('.smyl-pbranch-form select', 'b2');
      await page.fill('.smyl-pbranch-form input[type=text]', 'Se mudó de zona');
      await page.click('.smyl-pbranch-actions button[type=submit]'); await page.waitForTimeout(900);
      const sets = await calls(page, 'smyl_set_patient_branch');
      check(sets.length === 1 && sets[0].p_patient_id === P2 && sets[0].p_branch_id === 'b2' && sets[0].p_reason === 'Se mudó de zona', 'el traslado envía ids y motivo: ' + JSON.stringify(sets));
      check(await page.evaluate(() => window.pacienteActual.branch_id) === 'b2', 'pacienteActual.branch_id queda en la nueva');
      check(errs.length === 0, 'sin errores de página ' + JSON.stringify(errs));
      await ctx.close();
    }
    // 3) Perfil que no es global: solo ve sus sucursales en la lista.
    {
      const { ctx, page } = await open(b, { global: false, patient: P3 });
      await page.click('[data-p360-branch]'); await page.waitForSelector('.smyl-pbranch-dialog[open]'); await page.waitForTimeout(400);
      const opts = await options(page);
      check(opts.map((o) => o.text).join('|') === 'Elige la sucursal…|Centro', 'no global: solo sus sucursales: ' + JSON.stringify(opts));
      await ctx.close();
    }
  } finally { await b.close(); server.close(); }
  if (fails) { console.log(fails + ' falla(s)'); process.exit(1); }
  console.log('Todo bien.');
});
