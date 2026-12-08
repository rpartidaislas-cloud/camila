import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';

const require = createRequire(import.meta.url);
const fixture = new URL('./fixtures/smyl-inbox-stage7-preview.html', import.meta.url);
let browser;

before(async () => {
  try {
    browser = await require('playwright').chromium.launch({
      executablePath: process.env.SMYL_CHROMIUM,
      args: ['--allow-file-access-from-files'],
    });
  } catch (error) {
    if (process.env.SMYL_CHROMIUM) throw error;
  }
});
after(async () => browser?.close());

function preview(...flags) {
  const url = new URL(fixture);
  url.search = new URLSearchParams(flags.map(flag => [flag, '1'])).toString();
  return url.href;
}

test('entrar a la bandeja no lee automáticamente la primera conversación', async t => {
  if (!browser) return t.skip('Se necesita Chromium.');
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  t.after(() => page.close());
  await page.goto(preview('attention-no-auto-open', 'focus'));
  await page.waitForSelector('html[data-preview-ready=true]');
  const row = page.locator('[data-inbox-list] [data-conversation-id="c-preview"]');
  await row.waitFor();
  assert.deepEqual(await page.evaluate(() => window.previewReadCalls), []);
  assert.equal(await page.locator('[data-inbox-thread-empty]').isVisible(), true);
  assert.equal(await row.locator('.smyl-inbox-unread').innerText(), '2');

  await row.click();
  await page.locator('[data-thread-name]').getByText('Ana López').waitFor();
  await page.waitForFunction(() => window.previewReadCalls.length === 1);
  assert.deepEqual(await page.evaluate(() => window.previewReadCalls), ['c-preview']);
});

test('los filtros secundarios y de canal se pueden limpiar en un paso', async t => {
  if (!browser) return t.skip('Se necesita Chromium.');
  const page = await browser.newPage({ viewport: { width: 1024, height: 850 } });
  t.after(() => page.close());
  await page.goto(preview('attention-no-auto-open', 'focus'));
  await page.waitForSelector('html[data-preview-ready=true]');
  const row = page.locator('[data-inbox-list] [data-conversation-id="c-preview"]');
  await row.waitFor();
  await page.locator('[data-inbox-filter-more]').click();
  await page.locator('[data-inbox-filter="paused"]').click();
  await page.locator('[data-channel-value="instagram"]').click();
  await row.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('[data-channel-value="instagram"]').getAttribute('aria-pressed'), 'true');

  const clear = page.locator('[data-inbox-filter-clear]');
  assert.equal(await clear.isVisible(), true);
  assert.match(await clear.getAttribute('aria-label') || await clear.innerText(), /limpiar filtros/i);
  await clear.click();
  await row.waitFor({ state: 'visible' });
  assert.equal(await page.locator('[data-channel-value="instagram"]').getAttribute('aria-pressed'), 'false');
  assert.equal(await page.locator('[data-inbox-filter="all"]').first().getAttribute('aria-selected'), 'true');
});

test('Del equipo y su contador permanecen juntos al redimensionar la bandeja', async t => {
  if (!browser) return t.skip('Se necesita Chromium.');
  const page = await browser.newPage({ viewport: { width: 1200, height: 850 } });
  t.after(() => page.close());
  await page.goto(preview('attention-no-auto-open', 'focus'));
  await page.waitForSelector('html[data-preview-ready=true]');

  for (const width of [280, 320, 380]) {
    await page.evaluate(value => {
      document.querySelector('.smyl-inbox-workspace').style.gridTemplateColumns = `${value}px minmax(0, 1fr)`;
    }, width);
    const layout = await page.evaluate(() => {
      const tabs = [...document.querySelectorAll('.smyl-inbox-filters [role="tab"]')].filter(tab => !tab.hidden);
      const all = tabs.find(tab => tab.dataset.inboxFilter === 'all');
      const badge = all.querySelector('b');
      const box = all.getBoundingClientRect();
      const count = badge.getBoundingClientRect();
      return {
        allFits: all.scrollWidth <= all.clientWidth + 1,
        labelsFit: tabs.every(tab => {
          const label = tab.querySelector('span');
          return !label || label.scrollWidth <= label.clientWidth + 1;
        }),
        countInside: count.left >= box.left - 1 && count.right <= box.right + 1 && count.top >= box.top - 1 && count.bottom <= box.bottom + 1,
        collisions: tabs.some((tab, index) => tabs.slice(index + 1).some(next => {
          const a = tab.getBoundingClientRect(), b = next.getBoundingClientRect();
          return a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
        })),
      };
    });
    assert.equal(layout.allFits, true, `Del equipo debe caber con la bandeja de ${width} px`);
    assert.equal(layout.labelsFit, true, `Las etiquetas deben leerse completas a ${width} px`);
    assert.equal(layout.countInside, true, `El contador debe seguir dentro de Del equipo a ${width} px`);
    assert.equal(layout.collisions, false, `Las pestañas no deben encimarse a ${width} px`);
  }
});

for (const width of [1904, 1120, 390]) {
  test(`el historial y la respuesta aprovechan el ancho de la conversación a ${width} px`, async t => {
    if (!browser) return t.skip('Se necesita Chromium.');
    const mobile = width === 390;
    const page = await browser.newPage({ viewport: { width, height: 860 }, hasTouch: mobile });
    t.after(() => page.close());
    await page.goto(preview('focus', 'composer-tools', ...(mobile ? ['mobile'] : [])));
    await page.waitForSelector('html[data-preview-ready=true]');
    const input = page.locator('#smyl-inbox-message');
    await input.waitFor({ state: 'visible' });

    async function checkLayout() {
      const layout = await page.evaluate(() => {
        const rect = selector => document.querySelector(selector).getBoundingClientRect();
        const body = document.querySelector('[data-thread-body]');
        const rail = rect('[data-thread-messages]');
        const composer = rect('[data-compose-surface]');
        const panel = rect('[data-inbox-composer]');
        const left = body.getBoundingClientRect().left + body.clientLeft;
        const incoming = rect('.smyl-inbox-message.is-patient .smyl-inbox-bubble');
        const outgoing = rect('.smyl-inbox-message.is-assistant .smyl-inbox-bubble');
        return {
          width: rail.width,
          // El historial reserva espacio para la barra de desplazamiento en Windows.
          gaps: [rail.left - left, left + body.clientWidth - rail.right,
            composer.left - panel.left, panel.right - composer.right],
          incomingOffset: incoming.left - rail.left,
          outgoingOffset: rail.right - outgoing.right,
          bubbleWidth: Math.max(incoming.width, outgoing.width),
          overflow: body.scrollWidth > body.clientWidth + 1 || document.documentElement.scrollWidth > innerWidth + 1,
        };
      });
      const maximum = mobile ? 12 : 24;
      assert.ok(layout.gaps.every(gap => gap >= 11 && gap <= maximum + 1), `Márgenes: ${layout.gaps}`);
      assert.ok(Math.max(...layout.gaps) - Math.min(...layout.gaps) <= 2, 'historial y respuesta comparten márgenes');
      assert.ok(Math.abs(layout.incomingOffset) <= 1, 'el paciente queda a la izquierda');
      assert.ok(Math.abs(layout.outgoingOffset) <= 1, 'el asistente queda a la derecha');
      assert.ok(layout.bubbleWidth <= 621, 'las burbujas conservan un ancho de lectura cómodo');
      assert.equal(layout.overflow, false);
      return layout.width;
    }

    const initialWidth = await checkLayout();
    if (width === 1904) {
      await page.locator('.smyl-inbox-context-close').click();
      assert.ok(await checkLayout() > initialWidth + 250, 'al cerrar la ficha el chat recupera su espacio');
    }
    const initialHeight = (await input.boundingBox()).height;
    await input.fill('Hola\nTe confirmo el horario.\nEs mañana.\nNos vemos.\nGracias.');
    await page.waitForFunction(height => document.querySelector('#smyl-inbox-message').clientHeight > height + 8,
      initialHeight, { timeout: 3000 });
    await checkLayout();
  });
}

test('a 390 px se lee IA pausada sin depender de un punto de color', async t => {
  if (!browser) return t.skip('Se necesita Chromium.');
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  t.after(() => page.close());
  await page.goto(preview('attention-no-auto-open', 'focus', 'mobile'));
  await page.waitForSelector('html[data-preview-ready=true]');
  await page.locator('[data-inbox-list] [data-conversation-id="c-preview"]').click();
  const paused = page.locator('.smyl-inbox-mode-summary');
  await paused.waitFor({ state: 'visible', timeout: 7000 });
  assert.match(await paused.innerText(), /IA pausada/i);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
});

test('Pipeline oculta las columnas vacías de inicio y recuerda la elección', async t => {
  if (!browser) return t.skip('Se necesita Chromium.');
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  t.after(() => page.close());
  await page.goto(preview('pipeline-preview', 'pipeline-empty-stage', 'focus'));
  await page.waitForSelector('html[data-preview-ready=true]');
  await page.getByRole('tab', { name: 'Pipeline' }).click();
  const board = page.locator('[data-pipeline-board]');
  const toggle = page.locator('[data-pipeline-empty-toggle]');
  await board.locator('[data-pipeline-stage]').first().waitFor();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  assert.equal(await board.locator('.smyl-inbox-pipeline-column.is-empty').count(), 0);
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  assert.ok(await board.locator('.smyl-inbox-pipeline-column.is-empty').count() > 0);
  await page.reload();
  await page.waitForSelector('html[data-preview-ready=true]');
  await page.getByRole('tab', { name: 'Pipeline' }).click();
  assert.equal(await page.locator('[data-pipeline-empty-toggle]').getAttribute('aria-pressed'), 'false');
});

test('una falla de red ofrece reintentar y no pide reconectar canales', async t => {
  if (!browser) return t.skip('Se necesita Chromium.');
  const page = await browser.newPage({ viewport: { width: 1024, height: 850 } });
  t.after(() => page.close());
  await page.goto(preview('attention-network-failure', 'attention-no-auto-open', 'focus'));
  const error = page.locator('[data-inbox-offline]');
  await error.waitFor({ state: 'visible' });
  const message = await error.innerText();
  assert.doesNotMatch(message, /Conecta tus canales para atender mensajes aquí/i);
  assert.match(message, /sin conexión|no pudimos cargar|error de conexión/i);
  assert.equal(await error.getByRole('button', { name: /intentar de nuevo|reintentar/i }).isVisible(), true);
});

test('un chat por atender conserva una sola acción principal y deja cerrar en Opciones', async t => {
  if (!browser) return t.skip('Se necesita Chromium.');
  const page = await browser.newPage({ viewport: { width: 1024, height: 850 } });
  t.after(() => page.close());
  await page.goto(preview('focus'));
  await page.waitForSelector('html[data-preview-ready=true]');
  await page.locator('[data-thread-name]').getByText('Ana López').waitFor();

  const care = page.locator('[data-thread-carebar]');
  assert.equal(await care.locator('[data-thread-primary-action]').count(), 1);
  assert.equal(await care.locator('[data-thread-resolve]').count(), 0);
  const options = page.locator('[data-thread-options]');
  assert.equal(await options.isVisible(), true);
  await options.click();
  assert.equal(await page.locator('[data-thread-options-panel] [data-thread-resolve]').isVisible(), true);
});
