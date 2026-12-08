const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'output', 'home-dashboard');
const origin = 'http://smyl-home.test';
const fixedTime = '2026-12-06T16:00:00Z';
const app = fs.readFileSync(path.join(root, 'app.html'), 'utf8');
const data = fs.readFileSync(path.join(__dirname, 'fixtures', 'smyl-home-dashboard-data.js'), 'utf8');
const head = app.split('</head>')[0].replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
const bodyClass = app.match(/<body class="([^"]+)"/)[1];
const prepaint = app.match(/<body\b[^>]*>\s*(<script\b[^>]*>[\s\S]*?<\/script>)/)[1];
const shellStart = app.indexOf('<div class="layout">');
const content = '<div class="contenido">';
const shellEnd = app.indexOf(content, shellStart);
const shell = app.slice(shellStart, shellEnd).replace('class="layout"', 'class="layout is-visible"');
const homeStart = app.indexOf('<div class="pantalla activa" id="p-dashboard">');
const homeEnd = app.indexOf('<div class="pantalla" id="p-pacientes">', homeStart);
const mobileNav = app.match(/<nav class="bottom-nav"[\s\S]*?<\/nav>/)[0];
// Real production styles, shell, legacy bootstrap and daily-home module. No remote requests.
const pageHTML = head + '</head><body class="' + bodyClass + '">' + prepaint + shell
  + content + app.slice(homeStart, homeEnd) + '</div></div></div>' + mobileNav
  + '<script>' + data + '</script><script src="smyl-panel.js"></script>'
  + '<script src="smyl-daily-home.js"></script><script src="smyl-clinic-setup.js"></script>'
  + '<script src="smyl-navigation.js"></script><script src="smyl-professional-v3.js"></script></body></html>';

async function open(browser, width, scenario = 'work') {
  const page = await browser.newPage({ viewport: { width, height: width < 500 ? 844 : 960 }, isMobile: width <= 1024, hasTouch: width <= 1024,
    timezoneId: 'America/Mexico_City', locale: 'es-MX', reducedMotion: 'no-preference' });
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.setFixedTime(new Date(fixedTime));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/app.html') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: pageHTML });
    const file = path.resolve(root, '.' + decodeURIComponent(url.pathname));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return route.abort();
    return route.fulfill({ path: file });
  });
  await page.goto(origin + '/app.html?scenario=' + scenario);
  const home = page.locator('#smyl-daily-home');
  await home.waitFor();
  await page.waitForFunction(() => {
    const status = document.querySelector('[data-home-updated]');
    return window.__homeQA && !window.__homeQA.pending && status && status.textContent && !/actualizando|cargando/i.test(status.textContent);
  });
  if (['work', 'clinician', 'chat-error', 'month-partial', 'arrived', 'upcoming'].includes(scenario)) await home.locator('[data-home-featured]').waitFor();
  if (!['clinician', 'no-permissions', 'chat-error'].includes(scenario)) await home.locator('[data-home-chats] button,.daily-home-chats .daily-home-empty').first().waitFor();
  assert.deepEqual(errors, []);
  return { page, home, errors };
}

function near(actual, expected, label, tolerance = 1) {
  assert(Math.abs(actual - expected) <= tolerance, `${label}: expected ${expected}, got ${actual}`);
}

async function screenshot(page, name) {
  await page.screenshot({ path: path.join(output, name + '-viewport.png') });
  await page.screenshot({ path: path.join(output, name + '.png'), fullPage: true });
}

async function layout(page, home, width) {
  const box = selector => home.locator(selector).boundingBox();
  const [heading, month, agenda, priorities, chats] = await Promise.all([
    box('.daily-home-bar'), box('.daily-home-month'), box('.daily-home-now-card'), box('.daily-home-priorities'), box('.daily-home-chats'),
  ]);
  for (const rect of [heading, month, agenda, priorities, chats]) {
    assert(rect && rect.x >= -1 && rect.x + rect.width <= width + 1, 'Panel remains within viewport ' + width + ': ' + JSON.stringify(rect));
  }
  assert(month.y >= heading.y + heading.height - 1, 'Monthly KPIs follow the heading');
  assert(month.y + month.height <= Math.min(agenda.y, priorities.y) + 1, 'Monthly KPIs precede the workbench');
  assert.equal(await home.locator('.daily-home-primary-column > .daily-home-now-card').count(), 1);
  assert.equal(await home.locator('.daily-home-primary-column > .daily-home-chats').count(), 0);
  assert.equal(await home.locator('.daily-home-secondary-column > .daily-home-chats').count(), 1);
  assert(priorities.y >= chats.y + chats.height - 1, 'Pending tasks follow conversations');
  assert.equal(await home.locator('.daily-home-secondary-column > section').first().getAttribute('aria-labelledby'), 'daily-home-chats-title', 'Conversations lead the right column in DOM and keyboard order');
  const rootBounds = await home.boundingBox();
  if (rootBounds.width > 760) {
    near(agenda.y, chats.y, 'Desktop columns align at the top');
    assert(chats.x >= agenda.x + agenda.width, 'Conversations appear to the right of agenda');
  } else {
    assert(agenda.y + agenda.height <= chats.y + 1, 'Mobile agenda comes before conversations');
    near(agenda.x, chats.x, 'Mobile panels share left gutter');
  }
  const tiles = await home.locator('[data-home-month] > button').evaluateAll(nodes => nodes.map(node => {
    const box = node.getBoundingClientRect(); return { x: box.x, y: box.y, width: box.width, right: box.right, bottom: box.bottom };
  }));
  assert.equal(tiles.length, 4, 'Four permitted KPIs');
  if (width <= 390) {
    near(tiles[0].y, tiles[1].y, 'Mobile first KPI pair aligns');
    near(tiles[2].y, tiles[3].y, 'Mobile second KPI pair aligns');
    assert(tiles[2].y >= tiles[0].bottom, 'Mobile KPIs use two rows');
    assert(tiles[1].x >= tiles[0].right, 'Mobile KPI pair never overlaps');
  }
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'No horizontal overflow');
  const badControls = await home.locator('button:visible').evaluateAll(buttons => buttons.filter(button => {
    const box = button.getBoundingClientRect();
    return box.x < -1 || box.right > innerWidth + 1 || (matchMedia('(pointer: coarse)').matches && box.height < 43.9);
  }).map(button => button.textContent.trim()));
  assert.deepEqual(badControls, [], 'Controls are fully visible and touch accessible');
  const updateText = await home.locator('[data-home-updated]').evaluate(node => {
    const range = document.createRange(); range.selectNodeContents(node);
    const box = range.getBoundingClientRect(); return { x: box.x, right: box.right };
  });
  assert(updateText.x >= 0 && updateText.right <= width + 1, 'Update status is fully readable');
  const upcoming = home.locator('.daily-home-upcoming-label > span');
  if (await upcoming.count() === 2) {
    const first = await upcoming.nth(0).boundingBox(), second = await upcoming.nth(1).boundingBox();
    assert(second.x >= first.x + first.width + 4 || second.y >= first.y + first.height, 'Upcoming section labels have clear separation');
  }
  const pendingCopy = await home.locator('[data-home-priorities]').innerText();
  assert.doesNotMatch(pendingCopy, /2 pacientes en clínica|2 conversaciones requieren respuesta/, 'Routine agenda and conversation summaries are not duplicated as tasks');
  assert.match(pendingCopy, /1 aviso sin enviar/, 'Actual messaging exceptions remain actionable');
  return { width, heading, month, agenda, priorities, chats, tiles };
}

async function assertMobileEnd(page, home, width) {
  const nav = page.locator('.pro-mobile-nav');
  await nav.waitFor();
  assert.equal(await nav.locator('[data-mobile-primary]').count(), 5);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const navBox = await nav.boundingBox();
  near(navBox.y + navBox.height, 844, 'Bottom navigation stays inside visible viewport');
  const last = home.locator('button:visible').last();
  const lastBox = await last.boundingBox();
  assert(lastBox.y + lastBox.height <= navBox.y + 1, 'Last home action remains above fixed navigation at page end');
  assert(lastBox.x >= 0 && lastBox.x + lastBox.width <= width);
  await page.screenshot({ path: path.join(output, 'home-' + width + '-end.png') });
}

async function scenarioChecks(browser) {
  const cases = [];
  for (const [scenario, expectedId, status] of [['work', 'active', 'in_progress'], ['arrived', 'arrived', 'arrived'], ['upcoming', 'next', 'confirmed']]) {
    const context = await open(browser, 1440, scenario);
    const featured = context.home.locator('[data-home-featured]');
    assert.equal(await featured.getAttribute('data-appointment-id'), expectedId, 'Feature priority: ' + scenario);
    assert.equal(await featured.getAttribute('data-status'), status);
    assert.equal(await context.home.locator('[data-appointment-id="' + expectedId + '"]').count(), 1, 'Featured appointment is not duplicated');
    await featured.focus();
    await context.page.keyboard.press('Enter');
    assert.equal(await context.page.locator('body').getAttribute('data-route'), 'agenda');
    await context.page.waitForFunction(() => !!window.__homeQA.focusedAppointment);
    assert.equal(await context.page.evaluate(() => window.__homeQA.writes), 0, 'Opening appointment context does not modify a clinical or booking record');
    assert.deepEqual(context.errors, []);
    cases.push(scenario);
    await context.page.close();
  }
  const empty = await open(browser, 390, 'empty');
  assert.equal(await empty.home.locator('[data-home-featured]').count(), 0);
  assert(await empty.home.locator('.daily-home-next-empty').isVisible());
  assert(await empty.home.getByText('Sin conversaciones recientes').isVisible());
  assert.match(await empty.home.locator('[data-home-month]').innerText(), /\$0/);
  await screenshot(empty.page, 'home-empty-390');
  await empty.page.close();
  const clinician = await open(browser, 390, 'clinician');
  assert(await clinician.home.locator('.daily-home-chats').isHidden());
  assert(await clinician.home.locator('[data-home-mine]').isHidden());
  assert.equal(await clinician.home.getAttribute('data-scope'), 'mine');
  assert.doesNotMatch(await clinician.home.innerText(), /Cobrado este mes|Por cobrar|Paciente Próximo|Paciente Tarde/);
  assert.equal(await clinician.page.evaluate(() => window.__homeQA.calls.chats || 0), 0);
  await screenshot(clinician.page, 'home-clinician-390');
  await clinician.page.close();
  const messages = await open(browser, 390, 'messages-only');
  assert(await messages.home.locator('.daily-home-now-card').isHidden());
  assert(await messages.home.locator('.daily-home-chats').isVisible());
  assert.doesNotMatch(await messages.home.innerText(), /Cobrado este mes|Por cobrar|Paciente En consulta/);
  await messages.home.locator('[data-home-chats] button').first().click();
  assert.equal(await messages.page.locator('body').getAttribute('data-chat'), 'c1');
  await screenshot(messages.page, 'home-messages-only-390');
  await messages.page.close();
  const denied = await open(browser, 1440, 'no-permissions');
  assert(await denied.home.locator('.daily-home-now-card').isHidden());
  assert(await denied.home.locator('.daily-home-chats').isHidden());
  assert(await denied.home.locator('[data-home-access-note]').isVisible(), 'Account without permissions receives an explanatory state');
  assert(await denied.home.locator('.daily-home-workbench').isHidden());
  assert.doesNotMatch(await denied.home.innerText(), /Cobrado este mes|Por cobrar|Paciente En consulta|Paciente de ejemplo/);
  assert.doesNotMatch(await denied.home.innerText(), /Todo al día|Agenda actualizada/, 'No access is not presented as successful verification');
  assert.equal(await denied.page.evaluate(() => window.__homeQA.calls.chats || 0), 0);
  await screenshot(denied.page, 'home-no-permissions-1440');
  await denied.page.close();
  const failedChats = await open(browser, 390, 'chat-error');
  const retry = failedChats.home.locator('.daily-home-chats').getByRole('button', { name: 'Reintentar' });
  await retry.waitFor();
  assert(await failedChats.home.locator('[data-home-featured]').isVisible(), 'Chat error does not hide agenda');
  await failedChats.page.evaluate(() => { window.__homeQA.failures.chats = false; });
  await retry.click();
  await failedChats.home.locator('[data-home-chats] .daily-home-chat').first().waitFor();
  await failedChats.page.close();
  const partial = await open(browser, 1440, 'month-partial');
  assert(await partial.home.locator('[data-home-featured]').isVisible());
  assert.match(await partial.home.locator('[data-home-month]').innerText(), /Pacientes nuevos/);
  assert.doesNotMatch(await partial.home.locator('[data-home-month]').innerText(), /\$0/, 'Unavailable finance is never presented as zero');
  assert(await partial.home.locator('[data-home-chart]').isHidden(), 'No synthetic chart when report data is unavailable');
  await screenshot(partial.page, 'home-month-partial-1440');
  await partial.page.close();
  const chart = await open(browser, 390, 'chart-gaps');
  await chart.home.locator('[data-home-chart]').waitFor();
  await chart.home.locator('.daily-home-chart-values summary').click();
  const dailyRows = chart.home.locator('.daily-home-chart-values tbody tr');
  assert.equal(await dailyRows.count(), 6, 'Chart detail keeps each returned day');
  assert.match(await dailyRows.nth(1).innerText(), /Sin dato/, 'Missing collection remains missing');
  assert.match(await dailyRows.nth(2).innerText(), /\$0/, 'A genuine zero remains zero');
  assert.match(await dailyRows.nth(3).innerText(), /-\$250/, 'Net refund values remain negative');
  assert.equal(await chart.home.locator('.daily-home-chart-bar.is-negative').count(), 1);
  await chart.home.locator('.daily-home-chart-values').scrollIntoViewIfNeeded();
  await screenshot(chart.page, 'home-chart-detail-390');
  await chart.page.close();
  const edges = await open(browser, 390, 'chart-null-edges');
  await edges.home.locator('[data-home-chart]').waitFor();
  assert.deepEqual(await edges.home.locator('.daily-home-chart-dates span').allTextContents(), ['01/12', '06/12'], 'Chart axis retains the complete returned date range, including missing endpoints');
  assert.equal(await edges.home.locator('.daily-home-chart-bar').count(), 4, 'Missing endpoint values do not become synthetic bars');
  await edges.home.locator('.daily-home-chart-values summary').click();
  const edgeRows = edges.home.locator('.daily-home-chart-values tbody tr');
  assert.match(await edgeRows.first().innerText(), /01\/12.*Sin dato/);
  assert.match(await edgeRows.last().innerText(), /06\/12.*Sin dato/);
  await edges.page.close();
  return cases.concat(['empty', 'clinician', 'messages-only', 'no-permissions', 'chat-error', 'month-partial', 'chart-gaps', 'chart-null-edges']);
}

async function refreshChecks(browser) {
  const { page, home, errors } = await open(browser, 1440);
  const before = await page.evaluate(() => window.__homeQA.calls['smyl_appointments:rows'] || 0);
  await page.evaluate(() => {
    window.__homeQA.setStatus('active', 'completed');
    for (let index = 0; index < 30; index++) dispatchEvent(new CustomEvent('smyl:appointments-changed', { detail: { appointmentId: 'active' } }));
  });
  await page.waitForFunction(() => document.querySelector('[data-home-featured]')?.dataset.appointmentId === 'arrived');
  await page.waitForFunction(() => !window.__homeQA.pending);
  assert.equal(await page.evaluate(() => window.__homeQA.calls['smyl_appointments:rows']), before + 1, 'A burst of appointment events causes one reload');
  const afterBurst = await page.evaluate(() => window.__homeQA.calls['smyl_appointments:rows']);
  await page.evaluate(() => {
    window.__qaVisibility = 'hidden';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => window.__qaVisibility });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__qaVisibility === 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    window.__homeQA.setStatus('arrived', 'completed');
  });
  await page.clock.setFixedTime(new Date('2026-12-06T16:00:45Z'));
  await page.evaluate(() => { window.__qaVisibility = 'visible'; for (let index = 0; index < 12; index++) document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForFunction(() => document.querySelector('[data-home-featured]')?.dataset.appointmentId === 'next');
  await page.waitForFunction(() => !window.__homeQA.pending);
  assert.equal(await page.evaluate(() => window.__homeQA.calls['smyl_appointments:rows']), afterBurst + 1, 'Returning visible refreshes stale data once');
  const beforeMinute = await home.locator('[data-home-updated]').innerText();
  const readsBeforeMinute = await page.evaluate(() => window.__homeQA.calls['smyl_appointments:rows']);
  await home.locator('[data-home-featured]').focus();
  await page.evaluate(() => { window.__qaFocusedAppointmentNode = document.activeElement; });
  await page.clock.setFixedTime(new Date('2026-12-06T16:01:45Z'));
  await page.evaluate(() => { if (!window.__homeQA.minuteCallbacks.length) throw new Error('Minute refresh callback missing'); window.__homeQA.minuteCallbacks.forEach(callback => callback()); });
  assert.equal(await home.locator('[data-home-updated]').innerText(), beforeMinute, 'Local clock refresh does not claim a newer data retrieval');
  assert.equal(await page.evaluate(() => window.__homeQA.calls['smyl_appointments:rows']), readsBeforeMinute, 'Same-day clock refresh does not fetch data again');
  assert(await page.evaluate(() => window.__qaFocusedAppointmentNode.isConnected && document.activeElement === window.__qaFocusedAppointmentNode), 'An unchanged agenda preserves the focused appointment on minute refresh');
  await page.context().setOffline(true);
  await page.waitForFunction(() => /Sin conexión/.test(document.querySelector('[data-home-updated]').textContent));
  await page.evaluate(() => { window.__homeQA.setStatus('next', 'completed'); for (let index = 0; index < 20; index++) dispatchEvent(new Event('smyl:appointments-changed')); });
  await page.waitForTimeout(260);
  assert.equal(await page.evaluate(() => window.__homeQA.calls['smyl_appointments:rows']), readsBeforeMinute, 'Offline updates remain queued');
  assert.match(await home.locator('[data-home-updated]').innerText(), /Última consulta/);
  await screenshot(page, 'home-offline-1440');
  await page.context().setOffline(false);
  await page.waitForFunction(() => document.querySelector('[data-home-featured]')?.dataset.appointmentId === 'later');
  assert.doesNotMatch(await home.locator('[data-home-updated]').innerText(), /Sin conexión/);
  assert.deepEqual(errors, []);
  await page.close();
}

async function run() {
  fs.mkdirSync(output, { recursive: true });
  const chrome = process.env.CHROME_PATH || process.env.SMYL_CHROMIUM || (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);
  const browser = await chromium.launch({ headless: true, executablePath: chrome });
  const report = [];
  try {
    for (const width of [1920, 1440, 1024, 390, 320]) {
      const { page, home, errors } = await open(browser, width);
      await home.locator('[data-home-month] > button').first().waitFor();
      report.push(await layout(page, home, width));
      await screenshot(page, 'home-' + width);
      if (width >= 1440) {
        const before = await home.boundingBox();
        await page.locator('.pro-sidebar-toggle').click();
        await page.waitForFunction(() => !document.body.classList.contains('smyl-sidebar-animating') && Math.abs(document.querySelector('.sidebar').getBoundingClientRect().width - 64) < 1);
        const after = await home.boundingBox();
        near(after.width - before.width, 152, 'Home expands with collapsed sidebar');
        await layout(page, home, width);
        await screenshot(page, 'home-' + width + '-collapsed');
      }
      if (width < 500) await assertMobileEnd(page, home, width);
      assert.deepEqual(errors, []);
      assert.equal(await page.evaluate(() => window.__homeQA.writes), 0);
      await page.close();
    }
    report.push({ scenarios: await scenarioChecks(browser) });
    await refreshChecks(browser);
    fs.writeFileSync(path.join(output, 'measurements.json'), JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
  console.log('Inicio verified at 1920/1440/1024/390/320: hierarchy, KPIs, appointment priority, role permissions, partial errors, chart detail, PWA end clearance and coalesced refresh. Captures: ' + output);
}

module.exports = { run, open };
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
