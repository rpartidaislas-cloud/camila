// Humo de navegador de Inicio con sucursal: el total del mes se rotula y se pide por la sucursal de la cuenta.
//   NODE_PATH=$(npm root -g) node tests/qa/inicio-sucursal-smoke.cjs      (requiere Playwright y Chromium)
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

const root = path.resolve(__dirname, '..', '..');
const origin = 'http://smyl.test';
const app = fs.readFileSync(path.join(root, 'app.html'), 'utf8');
const fixture = fs.readFileSync(path.join(root, 'tests/fixtures/smyl-daily-home-stage4-preview.html'), 'utf8');
const data = fixture.match(/<script id="dashboard-qa-data">([\s\S]*?)<\/script>/)[1];
const head = app.split('</head>')[0].replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
const shellStart = app.indexOf('<div class="layout">');
const shellEnd = app.indexOf('<div class="contenido">', shellStart);
const bodyClass = app.match(/<body class="([^"]+)"/)[1];
const shell = app.slice(shellStart, shellEnd).replace('class="layout"', 'class="layout is-visible"');

function pageFor(scope) {
  const stub = '<script>window.SmylBranchScope=' + scope + ';window.__rpcs=[];(function(){var rpc=window.sb.rpc;window.sb.rpc=function(n,a){window.__rpcs.push([n,a]);return rpc.apply(this,arguments);};})();</script>';
  return head + '</head><body class="' + bodyClass + '">' + shell + '<div class="contenido"><div class="pantalla activa" id="p-dashboard"></div></div></div></div>'
    + '<script>' + data + '</script>' + stub + '<script src="smyl-daily-home.js"></script></body></html>';
}

async function run(browser, name, scope, expectTitle, expectBranch) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, timezoneId: 'America/Mexico_City', locale: 'es-MX' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(6000);
  await page.clock.setFixedTime(new Date('2026-11-19T16:00:00Z'));
  const html = pageFor(scope);
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/app.html') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
    const file = path.resolve(root, '.' + decodeURIComponent(url.pathname));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return route.abort();
    return route.fulfill({ path: file });
  });
  await page.goto(origin + '/app.html?scenario=clinician');
  await page.waitForFunction(() => window.__rpcs && window.__rpcs.filter((r) => r[0] === 'smyl_executive_dashboard').length >= 2);
  const title = (await page.locator('[data-home-month-title]').innerText()).trim();
  const calls = await page.evaluate(() => window.__rpcs.filter((r) => r[0] === 'smyl_executive_dashboard').map((r) => r[1].p_branch_id));
  assert.equal(title, expectTitle, name + ': título del mes');
  assert.deepEqual(calls, [expectBranch, expectBranch], name + ': los dos tableros piden la misma sucursal');
  assert.deepEqual(errors, [], name + ': sin errores de página');
  console.log('ok', name, '→', title, JSON.stringify(calls));
  await page.close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    await run(browser, 'cuenta de una sucursal', "{whenReady:function(){return Promise.resolve();},effectiveId:function(){return 'b1';},scopeLabel:function(){return 'Sucursal Centro';},isGlobal:function(){return false;}}", 'Noviembre · Sucursal Centro', 'b1');
    await run(browser, 'perfil global con «Todas»', "{whenReady:function(){return Promise.resolve();},effectiveId:function(){return null;},scopeLabel:function(){return 'Todas las sucursales';},isGlobal:function(){return true;}}", 'Noviembre · Todas las sucursales', null);
    await run(browser, 'sin módulo de sucursal (sesión sin resolver)', 'undefined', 'Noviembre', null);
  } finally { await browser.close(); }
})().catch((e) => { console.error('FALLA', e.message); process.exit(1); });
