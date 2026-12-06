const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'output', 'sidebar-fluid');
const origin = 'http://smyl.test';
const app = fs.readFileSync(path.join(root, 'app.html'), 'utf8');
const fixture = fs.readFileSync(path.join(__dirname, 'fixtures/smyl-daily-home-stage4-preview.html'), 'utf8');
const data = fixture.match(/<script id="dashboard-qa-data">([\s\S]*?)<\/script>/)[1];
const head = app.split('</head>')[0].replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
const bodyClass = app.match(/<body class="([^"]+)"/)[1];
const prepaint = app.match(/<body\b[^>]*>\s*(<script\b[^>]*>[\s\S]*?<\/script>)/)[1];
const shellStart = app.indexOf('<div class="layout">');
const content = '<div class="contenido">';
const shellEnd = app.indexOf(content, shellStart);
assert(shellStart >= 0 && shellEnd > shellStart);
const shell = app.slice(shellStart, shellEnd).replace('class="layout"', 'class="layout is-visible"');
const mobileNav = app.match(/<nav class="bottom-nav"[\s\S]*?<\/nav>/)[0];
const homeStart = app.indexOf('<div class="pantalla activa" id="p-dashboard">');
const homeEnd = app.indexOf('<div class="pantalla" id="p-pacientes">', homeStart);
const homeMarkup = app.slice(homeStart, homeEnd);
// Real shell/styles/initial preference with deterministic, local-only dashboard data.
const pageHTML = head + '</head><body class="' + bodyClass + '">' + prepaint + shell
  + content + homeMarkup + '</div></div></div>'
  + mobileNav + '<script>' + data + '</script>'
  + '<script src="smyl-branch-scope.js"></script><script>'
  + 'localStorage.setItem("smyl-active-branch:"+tenantId,"all");'
  + 'var originalFixtureRpc=sb.rpc;sb.rpc=function(name){if(name==="smyl_my_branches")return Promise.resolve({data:[{branch_id:"00000000-0000-0000-0000-000000000002",name:"Clínica Sonrisa Centro",can_all:true,is_primary:true},{branch_id:"00000000-0000-0000-0000-000000000003",name:"Clínica Sonrisa Norte",can_all:true}],error:null});return originalFixtureRpc.apply(this,arguments)};SmylBranchScope.init();</script>'
  + '<script src="smyl-panel.js"></script><script src="smyl-daily-home.js"></script><script src="smyl-clinic-setup.js"></script>'
  + '<script src="smyl-navigation.js"></script><script src="smyl-professional-v3.js"></script></body></html>';

async function open(browser, width, options = {}) {
  const page = await browser.newPage({
    viewport: { width, height: width < 500 ? 844 : 960 },
    isMobile: width <= 820, hasTouch: width <= 820,
    timezoneId: 'America/Mexico_City', locale: 'es-MX',
    reducedMotion: options.reducedMotion ? 'reduce' : 'no-preference',
  });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.setFixedTime(new Date('2026-11-19T16:00:00Z'));
  if (options.preference != null) {
    await page.addInitScript(preference => {
      if (!sessionStorage.getItem('shell-test-seeded')) {
        localStorage.setItem('smyl_sidebar_collapsed', preference);
        sessionStorage.setItem('shell-test-seeded', '1');
      }
    }, options.preference);
  }
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/app.html') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: pageHTML });
    const file = path.resolve(root, '.' + decodeURIComponent(url.pathname));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return route.abort();
    return route.fulfill({ path: file });
  });
  await page.goto(origin + '/app.html?scenario=work');
  await ready(page);
  assert.deepEqual(errors, []);
  return { page, errors };
}

async function ready(page) {
  await page.locator('#smyl-daily-home [data-home-next] button[data-status]').first().waitFor();
  await page.locator('#smyl-daily-home .daily-home-month').waitFor();
  await page.locator('.pro-sidebar-toggle').waitFor({ state: 'attached' });
  await page.locator('#sb-branch-select').waitFor({ state: 'attached' });
}

async function metrics(page) {
  return page.evaluate(() => {
    const rect = selector => {
      const box = document.querySelector(selector).getBoundingClientRect();
      return { x: box.x, width: box.width, right: box.right, y: box.y, bottom: box.bottom };
    };
    return {
      sidebar: rect('.sidebar'), main: rect('.main'), home: rect('#smyl-daily-home'),
      viewport: innerWidth, scrollWidth: document.documentElement.scrollWidth,
      collapsed: document.body.classList.contains('smyl-sidebar-collapsed'),
      animating: document.body.classList.contains('smyl-sidebar-animating'),
      preference: localStorage.getItem('smyl_sidebar_collapsed'),
    };
  });
}

function near(actual, expected, message, tolerance = 1) {
  assert(Math.abs(actual - expected) <= tolerance, `${message}: expected ${expected}, got ${actual}`);
}

async function checkDesktop(page, collapsed, width) {
  const state = await metrics(page);
  assert.equal(state.collapsed, collapsed);
  near(state.sidebar.width, collapsed ? 64 : 216, 'Sidebar width');
  assert(state.scrollWidth <= state.viewport + 1, 'No horizontal page overflow');
  assert(state.home.x >= state.sidebar.right && state.home.right <= state.viewport + 1);
  const toggle = page.locator('.pro-sidebar-toggle');
  assert.equal(await toggle.getAttribute('aria-expanded'), String(!collapsed));
  assert.match(await toggle.getAttribute('aria-label'), collapsed ? /Expandir/ : /Contraer/);
  assert.equal(await toggle.getAttribute('aria-controls'), await page.locator('.sidebar').getAttribute('id'));
  const branch = await page.locator('.sb-branch-field').boundingBox();
  assert(branch.x >= state.sidebar.x && branch.x + branch.width <= state.sidebar.right + 1, 'Branch selector fits both sidebar modes');
  const avatar = await page.locator('.sb-avatar').boundingBox();
  assert(avatar.x >= state.sidebar.x && avatar.x + avatar.width <= state.sidebar.right + 1, 'Account avatar fits both sidebar modes');
  const accountAction = await page.locator('.sb-user-more').boundingBox();
  const coarse = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
  assert(accountAction.width >= (coarse ? 44 : 32) && accountAction.height >= (coarse ? 44 : 32), 'Account action has the correct pointer target size');
  assert(accountAction.x >= state.sidebar.x && accountAction.x + accountAction.width <= state.sidebar.right + 1 && accountAction.y + accountAction.height <= state.sidebar.bottom + 1, 'Account action remains within sidebar');
  if (width === 1920) {
    near(state.home.x - state.sidebar.right, 32, 'Dashboard left gutter');
    near(state.main.right - state.home.right, 32, 'Dashboard right content gutter');
    near(state.viewport - state.home.right, 44, 'Dashboard right gutter including outer shell');
  }
  return state;
}

async function settle(page, collapsed) {
  await page.waitForFunction(expected => {
    const width = document.querySelector('.sidebar').getBoundingClientRect().width;
    return !document.body.classList.contains('smyl-sidebar-animating') && Math.abs(width - (expected ? 64 : 216)) <= 1;
  }, collapsed);
}

async function checkAnimatedCollapse(page) {
  // Sample real animation frames after the same click handler used by the UI.
  const samples = await page.evaluate(() => new Promise(resolve => {
    const values = [];
    const started = performance.now();
    function capture() {
      const avatar = document.querySelector('.sb-avatar').getBoundingClientRect();
      const logo = document.querySelector('.sb-logo').getBoundingClientRect();
      const foot = document.querySelector('.sb-foot').getBoundingClientRect();
      const groupIcon = document.querySelector('.sidebar .pro-nav-group-icon');
      const groupIconBox = groupIcon.getBoundingClientRect();
      const logoMark = getComputedStyle(document.querySelector('.sidebar .sb-logo'), '::before');
      const appearance = selector => {
        const node = document.querySelector(selector);
        return { display: getComputedStyle(node).display, width: node.getBoundingClientRect().width };
      };
      return { time: performance.now() - started,
        width: document.querySelector('.sidebar').getBoundingClientRect().width,
        main: document.querySelector('.main').getBoundingClientRect().x,
        avatar: { x: avatar.x, y: avatar.y, width: avatar.width },
        logo: { x: logo.x, y: logo.y, height: logo.height },
        foot: { x: foot.x, y: foot.y, height: foot.height },
        groupIcon: { display: getComputedStyle(groupIcon).display, width: groupIconBox.width },
        logoMark: { display: logoMark.display, width: parseFloat(logoMark.width) || 0 },
        logoWord: appearance('.sidebar .sb-logo > div'),
        branchChevron: appearance('.sidebar .sb-branch-chev'),
        quickKey: appearance('.sidebar .smyl-sidebar-quick-key'),
        groupLabel: appearance('.sidebar .pro-nav-group-label'),
        navLabelOpacity: Number(getComputedStyle(document.querySelector('.sidebar .pro-primary-nav .pro-nav-label')).opacity),
        overflow: document.documentElement.scrollWidth > innerWidth + 1,
        moving: document.body.classList.contains('smyl-sidebar-animating') };
    }
    values.push(capture());
    document.querySelector('.pro-sidebar-toggle').click();
    values.push(capture());
    function sample(now) {
      values.push(capture());
      if (now - started < 400) requestAnimationFrame(sample);
      else resolve(values);
    }
    requestAnimationFrame(sample);
  }));
  assert(samples.some(sample => sample.width > 66 && sample.width < 214 && sample.moving), 'Sidebar has intermediate animated widths');
  const firstHundred = samples.find(sample => sample.time >= 100);
  const firstHundredFifty = samples.find(sample => sample.time >= 150);
  const thirdHundred = samples.find(sample => sample.time >= 300);
  assert(firstHundred && firstHundred.width > 145, 'Collapse does not rush most of its travel in the first 100 ms');
  assert(firstHundredFifty && firstHundredFifty.width > 160 && firstHundredFifty.navLabelOpacity > .3,
    'Sidebar and its labels are still visibly moving after 150 ms');
  assert(thirdHundred && thirdHundred.width > 67, 'Collapse continues easing into its final position');
  near(samples[1].avatar.x, samples[0].avatar.x, 'Avatar does not jump horizontally when collapse starts');
  near(samples[1].avatar.y, samples[0].avatar.y, 'Avatar does not jump vertically when collapse starts');
  near(samples[1].foot.height, samples[0].foot.height, 'Account footer starts from its current height');
  assert.equal(samples[1].groupIcon.display, samples[0].groupIcon.display, 'Group icon stays in the layout when collapse starts');
  near(samples[1].groupIcon.width, samples[0].groupIcon.width, 'Group icon does not appear full width instantly');
  assert.equal(samples[1].logoMark.display, samples[0].logoMark.display, 'Compact logo mark stays in the layout when collapse starts');
  near(samples[1].logoMark.width, samples[0].logoMark.width, 'Compact logo mark grows instead of appearing instantly');
  for (const part of ['logoWord', 'branchChevron', 'quickKey', 'groupLabel']) {
    assert.equal(samples[1][part].display, samples[0][part].display, `${part} stays in the layout when collapse starts`);
    near(samples[1][part].width, samples[0][part].width, `${part} does not jump when collapse starts`, 3);
  }
  assert(samples.every(sample => !sample.overflow), 'Animation never creates page overflow');
  const middle = samples.filter(sample => sample.width > 66 && sample.width < 214);
  assert(middle.every(sample => Math.abs(sample.main - sample.width - 12) <= 1), 'Content follows the sidebar during motion');
  await settle(page, true);
  return samples;
}

async function checkRouteGeometry(browser) {
  const { page, errors } = await open(browser, 1920);
  const definitions = [
    ['pacientes', '', '<div class="patient-directory-v4"><header class="patient-directory-header"><h2>Directorio de pacientes</h2></header><div class="patient-directory-toolbar"><label>Buscar pacientes<input class="search-inp" placeholder="Nombre o teléfono"></label></div></div>'],
    ['caja', 'finance-page', '<header class="finance-page-head"><button class="btn btn-primary">Registrar cobro</button></header><div class="finance-card"><h2>Pagos recientes</h2><div class="finance-ledger"><article><span class="finance-ledger-icon">$</span><div><strong>Paciente de prueba</strong><p>Efectivo · Recibo 001</p></div><aside>$500.00</aside></article></div></div>'],
    ['agenda', 'schedule-page', '<header class="schedule-head"><h1>Agenda</h1></header><div class="schedule-toolbar"><div class="schedule-period-nav"><button>Hoy</button><strong>19 de noviembre</strong></div></div><div class="schedule-calendar"><div class="schedule-week-empty"><h3>Sin citas en este periodo</h3></div></div>'],
    ['configuracion', 'settings-hub', '<div class="settings-hub-layout"><aside class="settings-hub-aside"><div class="settings-hub-nav-label">AJUSTES</div><button class="settings-hub-nav-item">Clínica</button></aside><section class="settings-hub-panel"><header class="settings-hub-detail-heading"><h2>Datos de la clínica</h2></header><div class="settings-hub-embed"><div class="form-grid"><div class="fg"><label>Nombre</label><input value="Clínica de prueba"></div><div class="fg"><label>Teléfono</label><input value="3330000000"></div></div></div></section></div>'],
    ['inbox', 'smyl-inbox-page', '<div class="smyl-inbox-top"><h2>Conversaciones</h2></div><div class="smyl-inbox-workspace"><aside class="smyl-inbox-list-pane">Conversaciones del equipo</aside><section class="smyl-inbox-thread-pane"><div class="smyl-inbox-thread-body">Selecciona una conversación</div></section></div>'],
  ];
  const measurements = [];
  for (const [route, className, markup] of definitions) {
    await page.evaluate(({ route, className, markup }) => {
      document.querySelectorAll('.pantalla.activa').forEach(node => node.classList.remove('activa'));
      let target = document.getElementById('p-' + route);
      if (!target) { target = document.createElement('section'); target.id = 'p-' + route; document.querySelector('.contenido').append(target); }
      target.className = 'pantalla activa ' + className;
      target.innerHTML = markup;
    }, { route, className, markup });
    for (const collapsed of [false, true]) {
      if ((await metrics(page)).collapsed !== collapsed) {
        await page.locator('.pro-sidebar-toggle').click();
        await settle(page, collapsed);
      }
      const geometry = await page.evaluate(id => {
        const root = document.getElementById(id).getBoundingClientRect();
        const main = document.querySelector('.main').getBoundingClientRect();
        const content = document.querySelector('.contenido').getBoundingClientRect();
        const style = getComputedStyle(document.querySelector('.contenido'));
        return { root: { x: root.x, width: root.width, right: root.right }, main: { x: main.x, width: main.width, right: main.right },
          content: { x: content.x, width: content.width, right: content.right }, left: parseFloat(style.paddingLeft), right: parseFloat(style.paddingRight), overflow: document.documentElement.scrollWidth > innerWidth + 1 };
      }, 'p-' + route);
      assert.equal(geometry.overflow, false, route + ' has no horizontal overflow');
      if (route === 'inbox') {
        near(geometry.left, 0, 'Chat keeps its edge-to-edge workspace');
        near(geometry.root.width, geometry.main.width, 'Chat uses main width');
      } else {
        near(geometry.left, 32, route + ' gets shared left gutter');
        near(geometry.right, 32, route + ' gets shared right gutter');
        // The separately approved professional Agenda intentionally caps its calendar at 1440px.
        // Keep that centered composition, as with settings forms, while other workspaces remain fluid.
        const availableWidth = geometry.content.width - 64;
        const widthLimit = route === 'configuracion' ? 1280 : route === 'agenda' ? 1440 : Infinity;
        near(geometry.root.width, Math.min(widthLimit, availableWidth), route + ' content width');
        if (route === 'agenda') {
          near(geometry.root.x - geometry.main.x, geometry.main.right - geometry.root.right, 'Agenda stays centered as sidebar changes');
        }
      }
      measurements.push({ route, collapsed, geometry });
      if (!collapsed) await screenshot(page, 'route-' + route + '-1920');
    }
  }
  const agenda = measurements.filter(item => item.route === 'agenda');
  near(agenda[0].geometry.root.x - agenda[1].geometry.root.x, 76, 'Capped Agenda follows the center of the expanded workspace');
  assert.deepEqual(errors, []);
  await page.close();
  return measurements;
}

async function screenshot(page, name) {
  await page.screenshot({ path: path.join(output, name + '.png'), fullPage: true });
}

async function run() {
  fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' });
  const report = [];
  try {
    for (const width of [1920, 1440]) {
      const { page, errors } = await open(browser, width);
      const expanded = await checkDesktop(page, false, width);
      await screenshot(page, `dashboard-${width}-expanded`);
      if (width === 1440) {
        await page.locator('.pro-sidebar-toggle').click();
        await page.waitForTimeout(150);
        await page.screenshot({ path: path.join(output, 'dashboard-1440-mid-collapse.png') });
        await settle(page, true);
        await page.locator('.pro-sidebar-toggle').click();
        await settle(page, false);
      }
      const frames = await checkAnimatedCollapse(page);
      const collapsed = await checkDesktop(page, true, width);
      near(collapsed.main.width - expanded.main.width, 152, 'Main uses recovered sidebar space');
      near(collapsed.home.width - expanded.home.width, 152, 'Dashboard uses recovered sidebar space');
      assert.equal(collapsed.preference, '1');
      await screenshot(page, `dashboard-${width}-collapsed`);
      await page.reload();
      await ready(page);
      await checkDesktop(page, true, width);
      assert.equal((await metrics(page)).animating, false, 'Reload does not animate initial state');
      await page.locator('.pro-sidebar-toggle').focus();
      await page.keyboard.press('Space');
      await settle(page, false);
      await checkDesktop(page, false, width);
      assert.equal((await metrics(page)).preference, '0');
      await page.evaluate(() => new Promise(resolve => {
        const toggle = document.querySelector('.pro-sidebar-toggle');
        toggle.click();
        setTimeout(() => { toggle.click(); setTimeout(() => { toggle.click(); resolve(); }, 35); }, 35);
      }));
      await settle(page, true);
      await checkDesktop(page, true, width);
      assert.deepEqual(errors, []);
      report.push({ width, expanded, collapsed, frames });
      await page.close();
    }
    for (const width of [1024, 820]) {
      const { page, errors } = await open(browser, width);
      await checkDesktop(page, true, width);
      assert.equal((await metrics(page)).preference, null, 'Automatic compact mode does not overwrite a preference');
      await screenshot(page, `dashboard-${width}-automatic-compact`);
      await page.setViewportSize({ width: 1440, height: 960 });
      await settle(page, false);
      await checkDesktop(page, false, 1440);
      await page.setViewportSize({ width, height: 960 });
      await settle(page, true);
      await page.locator('.pro-sidebar-toggle').click();
      await settle(page, false);
      await checkDesktop(page, false, width);
      await page.reload();
      await ready(page);
      await checkDesktop(page, false, width);
      assert.deepEqual(errors, []);
      await page.close();
    }
    for (const width of [390, 320]) {
      const { page, errors } = await open(browser, width);
      assert(await page.locator('.sidebar').isHidden(), 'Mobile sidebar is hidden');
      const nav = page.locator('.pro-mobile-nav');
      await nav.waitFor();
      const buttons = nav.locator('[data-mobile-primary]');
      assert.equal(await buttons.count(), 5);
      const bounds = await buttons.evaluateAll(nodes => nodes.map(node => {
        const rect = node.getBoundingClientRect();
        return { width: rect.width, height: rect.height, x: rect.x, right: rect.right, bottom: rect.bottom, name: node.textContent.trim() };
      }));
      assert(bounds.every(box => box.width >= 44 && box.height >= 44 && box.x >= 0 && box.right <= width + 1 && box.bottom <= 844), 'All primary mobile actions are visible and touch accessible');
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.screenshot({ path: path.join(output, `dashboard-${width}-viewport.png`) });
      await screenshot(page, `dashboard-${width}-mobile`);
      await nav.locator('[data-route="pacientes"]').click();
      assert.equal(await page.locator('body').getAttribute('data-route'), 'pacientes');
      assert.deepEqual(errors, []);
      await page.close();
    }
    const reduced = await open(browser, 1440, { reducedMotion: true });
    const immediate = await reduced.page.evaluate(() => {
      document.querySelector('.pro-sidebar-toggle').click();
      return { width: document.querySelector('.sidebar').getBoundingClientRect().width, moving: document.body.classList.contains('smyl-sidebar-animating') };
    });
    near(immediate.width, 64, 'Reduced motion takes effect immediately');
    assert.equal(immediate.moving, false);
    await checkDesktop(reduced.page, true, 1440);
    assert.deepEqual(reduced.errors, []);
    await reduced.page.close();
    report.push({ routes: await checkRouteGeometry(browser) });
  } finally {
    await browser.close();
  }
  fs.writeFileSync(path.join(output, 'measurements.json'), JSON.stringify(report, null, 2));
  console.log('Sidebar verified: 1920/1440 animated and persisted, 1024/820 automatic compact, 390/320 mobile, reduced motion; patient/finance/schedule/settings/chat route geometry. Captures: ' + output);
}

run().catch(error => { console.error(error); process.exitCode = 1; });
