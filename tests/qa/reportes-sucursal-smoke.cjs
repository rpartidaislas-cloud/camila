// Humo de navegador de Reportes con sucursal: el selector solo ofrece las sucursales de la cuenta (y «Todas» solo al perfil
// global), el tablero se pide con la sucursal elegida y el recorrido de toda la clínica no se muestra a una sola sucursal.
//   NODE_PATH=$(npm root -g) node tests/qa/reportes-sucursal-smoke.cjs      (requiere Playwright y Chromium)
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(__dirname, '..', '..');
const origin = 'http://smyl.test';

const DASH = { generated_at: '2026-11-19T16:00:00Z', period: {}, capabilities: { schedule: true, finance: true, inventory: false },
  metrics: { appointments: 4, completed: 3, no_show: 1, cancelled: 0, attendance_rate: 75, collected: 1000, billed: 1200, refunds: 0, outstanding: 0, low_stock: 0, expiring: 0, open_orders: 0, open_cash: 0 },
  daily: [], services: [], professionals: [], risks: {} };

function html(scope) {
  return '<!doctype html><html><head><meta charset="utf-8"></head><body><nav class="pro-primary-nav"></nav><div class="pro-mobile-nav"></div><div class="contenido"></div>'
    + '<script>window.TITULOS={};window.ir=function(r){document.querySelectorAll(".pantalla").forEach(function(p){p.classList.toggle("activa",p.id==="p-"+r);});};'
    + 'window.tenantId="t1";window.__calls=[];window.SmylSecurity={recordExport:async function(){}};window.SmylBranchScope=' + scope + ';'
    + 'var rows={smyl_branches:[{id:"b1",name:"Centro"},{id:"b2",name:"Norte"},{id:"b3",name:"Sur"}]};'
    + 'function chain(t){var q={then:function(res){res({data:rows[t]||[],error:null});}};["select","eq","order","limit","in","or","gte","lt"].forEach(function(m){q[m]=function(){return q;};});return q;}'
    + 'window.sb={from:chain,rpc:function(n,a){window.__calls.push([n,a]);var d=n==="smyl_executive_dashboard"?' + JSON.stringify(DASH) + ':{};return Promise.resolve({data:d,error:null});}};</script>'
    + '<script src="smyl-reports.js"></script></body></html>';
}

async function run(browser, name, scope, expectOptions, expectBranch, expectTreatment) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(6000);
  const body = html(scope);
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/app.html') return route.fulfill({ contentType: 'text/html; charset=utf-8', body });
    const file = path.resolve(root, '.' + decodeURIComponent(url.pathname));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return route.abort();
    return route.fulfill({ path: file });
  });
  await page.goto(origin + '/app.html');
  await page.evaluate(() => window.ir('reportes'));
  await page.waitForFunction(() => window.__calls.some((c) => c[0] === 'smyl_executive_dashboard'));
  const options = await page.$$eval('#reports-branch option', (o) => o.map((x) => x.textContent));
  const sent = await page.evaluate(() => window.__calls.filter((c) => c[0] === 'smyl_executive_dashboard').map((c) => c[1].p_branch_id));
  const treatment = await page.evaluate(() => !!document.getElementById('reports-treatment'));
  assert.deepEqual(options, expectOptions, name + ': opciones del selector');
  assert.equal(sent[0], expectBranch, name + ': sucursal pedida al tablero');
  assert.equal(treatment, expectTreatment, name + ': recorrido de tratamientos visible');
  assert.deepEqual(errors, [], name + ': sin errores de página');
  console.log('ok', name, JSON.stringify({ options, sent: sent[0], treatment }));
  await page.close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    const mine = "{whenReady:function(){return Promise.resolve();},effectiveId:function(){return 'b2';},isGlobal:function(){return false;},branches:function(){return [{branch_id:'b1'},{branch_id:'b2'}];}}";
    await run(browser, 'cuenta de dos sucursales', mine, ['Centro', 'Norte'], 'b2', false);
    const single = "{whenReady:function(){return Promise.resolve();},effectiveId:function(){return 'b1';},isGlobal:function(){return false;},branches:function(){return [{branch_id:'b1'}];}}";
    await run(browser, 'cuenta de una sucursal', single, ['Centro'], 'b1', false);
    const global = "{whenReady:function(){return Promise.resolve();},effectiveId:function(){return null;},isGlobal:function(){return true;},branches:function(){return [{branch_id:'b1'},{branch_id:'b2'},{branch_id:'b3'}];}}";
    await run(browser, 'perfil global con «Todas»', global, ['Todas las sucursales', 'Centro', 'Norte', 'Sur'], null, true);
  } finally { await browser.close(); }
})().catch((e) => { console.error('FALLA', e.message); process.exit(1); });
