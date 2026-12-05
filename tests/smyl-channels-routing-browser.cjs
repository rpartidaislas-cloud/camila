const path = require('node:path');
const assert = require('node:assert/strict');

function loadPlaywright() {
  const candidates = [
    'playwright',
    path.resolve(__dirname, '..', '..', 'promodesk-smyl-stage4', 'node_modules', 'playwright'),
    path.resolve(__dirname, '..', '..', 'camila', 'mobile', 'node_modules', 'playwright')
  ];
  for (const candidate of candidates) {
    try { return require(candidate); } catch (error) { if (error && error.code !== 'MODULE_NOT_FOUND') throw error; }
  }
  throw new Error('No se encontró Playwright.');
}

const { chromium } = loadPlaywright();

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' });
  const base = `file:///${path.resolve(__dirname, 'fixtures', 'smyl-settings-channels-v2-preview.html').replace(/\\/g, '/')}`;

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addInitScript(() => {
    localStorage.setItem('smyl_connections_workspace:clinica-demo:titular-demo', 'instagram');
    localStorage.setItem('smyl_connections_workspace:otra-clinica:otro-usuario', 'lab');
  });
  const page = await context.newPage();
  await page.goto(`${base}?ir=conexiones&tab=whatsapp`);
  await page.waitForSelector('html[data-qa-ready="true"]');
  await page.waitForFunction(() => document.getElementById('p-conexiones')?.classList.contains('activa'));
  assert.equal(await page.locator('[data-connection-tab="whatsapp"]').getAttribute('aria-selected'), 'true', 'la URL tiene prioridad sobre el almacenamiento');

  await page.locator('[data-connection-tab="assistant"]').click();
  await page.waitForFunction(() => new URL(location.href).searchParams.get('tab') === 'assistant');
  await page.reload();
  await page.waitForSelector('html[data-qa-ready="true"]');
  assert.equal(await page.locator('[data-connection-tab="assistant"]').getAttribute('aria-selected'), 'true', 'recargar conserva la sección');

  await page.goBack();
  await page.waitForFunction(() => document.querySelector('[data-connection-tab="whatsapp"]')?.getAttribute('aria-selected') === 'true');
  await page.goForward();
  await page.waitForFunction(() => document.querySelector('[data-connection-tab="assistant"]')?.getAttribute('aria-selected') === 'true');

  await page.locator('[data-connections-back-settings]').click();
  await page.waitForFunction(() => document.getElementById('p-configuracion')?.classList.contains('activa'));
  assert.equal(new URL(page.url()).searchParams.has('ir'), false, 'volver limpia el enlace del Centro de canales');
  await page.goBack();
  await page.waitForFunction(() => document.getElementById('p-conexiones')?.classList.contains('activa'));

  const invalid = await context.newPage();
  await invalid.goto(`${base}?ir=conexiones&tab=no-existe`);
  await invalid.waitForSelector('html[data-qa-ready="true"]');
  assert.equal(await invalid.locator('[data-connection-tab="channels"]').getAttribute('aria-selected'), 'true', 'una sección inválida cae en Resumen');
  assert.equal(new URL(invalid.url()).searchParams.get('tab'), 'channels', 'la URL inválida se normaliza sin conservar una sección inexistente');
  await invalid.close();

  const returnToAgenda = await context.newPage();
  await returnToAgenda.goto(base);
  await returnToAgenda.waitForSelector('html[data-qa-ready="true"]');
  await returnToAgenda.evaluate(() => window.ir('agenda'));
  await returnToAgenda.waitForFunction(() => document.getElementById('p-agenda')?.classList.contains('activa'));
  await returnToAgenda.evaluate(() => document.querySelector('.pro-primary-nav [data-route="conexiones"]')?.click());
  await returnToAgenda.waitForFunction(() => document.getElementById('p-conexiones')?.classList.contains('activa'));
  await returnToAgenda.locator('[data-connection-tab="templates"]').click();
  await returnToAgenda.waitForFunction(() => new URL(location.href).searchParams.get('tab') === 'templates');
  await returnToAgenda.reload();
  await returnToAgenda.waitForSelector('html[data-qa-ready="true"]');
  assert.equal(await returnToAgenda.locator('[data-connection-tab="templates"]').getAttribute('aria-selected'), 'true');
  await returnToAgenda.goBack();
  await returnToAgenda.waitForFunction(() => document.getElementById('p-conexiones')?.classList.contains('activa'));
  await returnToAgenda.goBack();
  await returnToAgenda.waitForFunction(() => document.getElementById('p-agenda')?.classList.contains('activa'));
  assert.equal(new URL(returnToAgenda.url()).searchParams.has('ir'), false, 'la entrada previa conserva una URL limpia');
  await returnToAgenda.close();

  const scoped = await context.newPage();
  await scoped.goto(base);
  await scoped.waitForSelector('html[data-qa-ready="true"]');
  await scoped.evaluate(() => document.querySelector('.pro-primary-nav [data-route="conexiones"]')?.click());
  await scoped.waitForFunction(() => document.getElementById('p-conexiones')?.classList.contains('activa'));
  assert.equal(await scoped.locator('[data-connection-tab="instagram"]').getAttribute('aria-selected'), 'true', 'la preferencia se restaura solo para la clínica y usuario actuales');
  assert.equal(await scoped.locator('[data-connection-tab="lab"]').getAttribute('aria-selected'), 'false', 'la preferencia de otra clínica no se filtra');
  await scoped.close();

  await context.close();
  await browser.close();
  console.log('Centro de canales: enlaces directos, recarga, historial y almacenamiento aislado verificados.');
})().catch(error => { console.error(error); process.exitCode = 1; });
