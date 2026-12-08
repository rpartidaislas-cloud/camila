import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const fixture = new URL('./fixtures/smyl-inbox-stage7-preview.html?focus=1&pipeline-preview=1', import.meta.url);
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

// El chat, el calendario y el motor de sugerencias son los de la aplicación.
// Solo se simulan la red y los datos de la clínica, sin enviar ni apartar nada.
async function openFixture(t, width, height, { useScheduleHours = false, patientText = '' } = {}) {
  const page = await browser.newPage({
    viewport: { width, height }, hasTouch: width <= 820, timezoneId: 'America/Mexico_City',
    offline: true, serviceWorkers: 'block',
  });
  t.after(() => page.close());
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.setFixedTime(new Date('2026-12-08T08:00:00-06:00'));
  await page.goto(fixture.href);
  await page.waitForSelector('html[data-preview-ready=true]');
  await page.evaluate(({ useScheduleHours, patientText }) => {
    if (patientText) window.demoThreads.get('c-mateo')[0].content = patientText;
    const catalog = {
      services: [
        { id: 'fluor', name: 'Aplicación de flúor', duration_minutes: 10 },
        { id: 'control', name: 'Control de ortodoncia', duration_minutes: 30 },
        { id: 'unassigned', name: 'Valoración inicial', duration_minutes: 30 },
      ],
      branches: [
        { id: 'lomas', name: 'Sucursal Lomas Verdes', timezone: 'America/Mexico_City' },
        { id: 'centro', name: 'Sucursal Centro', timezone: 'America/Mexico_City' },
      ],
      professionals: [
        { id: 'ro', display_name: 'Dr. Roberto Pérez Luna' },
        { id: 'lu', display_name: 'Dra. Lucía Morales' },
        { id: 've', display_name: 'Dra. Verónica Soto' },
      ],
      professional_services: [
        { professional_id: 'ro', service_id: 'fluor' },
        { professional_id: 'lu', service_id: 'fluor' },
        { professional_id: 've', service_id: 'control' },
      ],
      professional_branches: [
        { professional_id: 'ro', branch_id: 'lomas' },
        { professional_id: 'lu', branch_id: 'centro' },
        { professional_id: 've', branch_id: 'lomas' },
      ],
    };
    const slots = [];
    for (const { professional_id, service_id } of catalog.professional_services) {
      const { branch_id } = catalog.professional_branches.find(row => row.professional_id === professional_id);
      const branch_name = catalog.branches.find(row => row.id === branch_id).name;
      const professional_name = catalog.professionals.find(row => row.id === professional_id).display_name;
      const duration_minutes = catalog.services.find(row => row.id === service_id).duration_minutes;
      for (const day of [8, 9, 10, 11, 12, 14]) {
        for (const hour of [9, 11, 14, 16, 18]) {
          const start = new Date(2026, 11, day, hour, 15);
          slots.push({
            starts_at: start.toISOString(), ends_at: new Date(+start + duration_minutes * 60000).toISOString(),
            service_id, branch_id, branch_name, professional_id, professional_name, duration_minutes,
            timezone: 'America/Mexico_City',
          });
        }
      }
    }
    if (useScheduleHours) {
      const hours = catalog.professional_branches;
      delete catalog.professional_branches;
      window.sb.from = table => {
        if (table !== 'smyl_professional_hours') throw new Error('Tabla inesperada · ' + table);
        const filters = {};
        return {
          select() { return this; },
          eq(field, value) {
            filters[field] = value;
            return this;
          },
          then(resolve) {
            window.hoursFilters = filters;
            resolve({ data: hours, error: null });
          },
        };
      };
    }
    const fixtureFetch = window.fetch;
    window.availabilityQueries = [];
    window.forbiddenWrites = [];
    window.SmylSchedule = { dayAppointments: async () => [] };
    window.fetch = async (input, init) => {
      const query = Object.fromEntries(new URL(input, document.baseURI).searchParams);
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      const action = query.action || body.action;
      if (window.mockBooking && ['appointment_request', 'appointment_confirm'].includes(action)) {
        window.mockBooking.push(body);
        return Response.json(action === 'appointment_request'
          ? { request_id: 'ficticia', status: 'pending', message_sent: false }
          : { appointment_id: 'prueba', status: 'confirmed', message_sent: false });
      }
      if (['appointment_request', 'appointment_confirm', 'send'].includes(action)) {
        window.forbiddenWrites.push(action);
        throw new Error('Operación inesperada en la prueba');
      }
      if (action === 'availability_catalog') return Response.json({ ok: true, ...catalog });
      if (action !== 'availability') return fixtureFetch(input, init);
      window.availabilityQueries.push(query);
      if (window.noLongerAvailable) return Response.json({ ok: true, slots: [], holds_created: false });
      const matches = slots.filter(slot =>
        slot.service_id === query.service_id && (!query.branch_id || slot.branch_id === query.branch_id) &&
        (!query.professional_id || slot.professional_id === query.professional_id) &&
        Date.parse(slot.starts_at) >= Date.parse(query.from) && Date.parse(slot.starts_at) < Date.parse(query.to)
      );
      // Respuesta obsoleta del servidor. Ninguna de estas filas debería llegar al calendario.
      if (window.invalidSlots && matches.length) {
        const first = matches[0];
        matches.unshift(
          { ...first, professional_id: 've', professional_name: 'Sin asignación' },
          { ...first, branch_id: 'centro', branch_name: 'Fuera de sede' },
          { ...first, service_id: 'control', professional_name: 'Servicio equivocado' },
          { ...first, ends_at: new Date(Date.parse(first.starts_at) + 60000).toISOString(), professional_name: 'Tiempo insuficiente' },
        );
      }
      if (window.deferSuggestion && Date.parse(query.to) - Date.parse(query.from) > 86400000) {
        window.deferSuggestion = false;
        await new Promise(resolve => { window.releaseSuggestion = resolve; });
      }
      return Response.json({ ok: true, slots: matches.sort((a, b) => a.starts_at.localeCompare(b.starts_at)).slice(0, 30), holds_created: false });
    };
  }, { useScheduleHours, patientText });
  if (useScheduleHours) {
    // El fixture no monta la página de Agenda. Usa su consulta real sobre el cliente local simulado.
    const source = readFileSync(new URL('../smyl-schedule.js', import.meta.url), 'utf8');
    const start = source.indexOf('async function chatProfessionalHours()');
    const end = source.indexOf('\n  // Desde el chat', start);
    assert.ok(start >= 0 && end > start, 'Debe estar disponible la consulta de turnos de Agenda');
    await page.addScriptTag({ content: `(() => {
      ${source.slice(start, end)}
      window.SmylSchedule.chatProfessionalHours = chatProfessionalHours;
    })();` });
  }
  await page.evaluate(() => window.SmylInbox.open('c-mateo'));
  await page.locator('[data-thread-primary-action="schedule"]').click();
  await page.locator('[data-availability-dialog][open] [data-availability-service]:enabled').waitFor();
  return { page, errors };
}

async function capture(page, name) {
  if (process.env.SMYL_AGENDA_SCREENSHOTS) {
    await page.screenshot({ path: join(process.env.SMYL_AGENDA_SCREENSHOTS, name + '.png') });
  }
}

for (const [width, height] of [[1551, 941], [820, 950], [390, 844]]) {
  test(`Agendar desde el chat · servicio, profesional y calendario a ${width} px`, async t => {
    if (!browser) return t.skip('Se necesita Chromium.');
    const { page, errors } = await openFixture(t, width, height, { useScheduleHours: width === 820 });
    const dialog = page.locator('[data-availability-dialog]');
    const service = dialog.locator('[data-availability-service]');
    const branch = dialog.locator('[data-availability-branch]');
    const professional = dialog.locator('[data-availability-professional]');
    const run = dialog.locator('[data-availability-suggest-run]');
    const options = dialog.locator('.smyl-suggest-list li');
    const doctors = () => professional.evaluate(select => [...select.options].map(o => o.value).filter(Boolean).sort());
    await capture(page, `initial-${width}`);
    assert.equal(await service.inputValue(), '');
    assert.equal(await dialog.locator('.smyl-cal-slot').count(), 0);
    assert.deepEqual(await page.evaluate(() => window.availabilityQueries), []);
    await service.selectOption('fluor');
    if (width === 820) {
      assert.deepEqual(await page.evaluate(() => window.hoursFilters), { tenant_id: 'tenant-preview', active: true });
    }
    assert.deepEqual(await doctors(), ['lu', 'ro']);
    await branch.selectOption('lomas');
    assert.deepEqual(await doctors(), ['ro']);
    await page.evaluate(() => { window.invalidSlots = true; });
    await professional.selectOption('ro');
    await dialog.locator('.smyl-cal-slot').first().waitFor();
    const labels = await dialog.locator('.smyl-cal-slot').evaluateAll(slots => slots.map(slot => slot.getAttribute('aria-label')));
    assert.ok(labels.length && labels.every(label => /Roberto Pérez Luna.*Lomas Verdes/.test(label)));
    await run.click();
    await options.nth(2).waitFor();
    await capture(page, `suggestions-${width}`);
    assert.equal(await options.count(), 3);
    const shared = dialog.locator('.smyl-suggest-shared');
    const description = await shared.count() ? await shared.innerText() : '';
    for (const text of (await options.allTextContents()).map(item => description + ' ' + item)) {
      assert.match(text, /Roberto Pérez/);
      assert.match(text, /Lomas Verdes/);
    }
    const sizes = await dialog.evaluate(d => {
      const box = sel => d.querySelector(sel).getBoundingClientRect();
      const suggestions = box('.smyl-inbox-availability-suggest');
      const calendar = box('[data-availability-results]');
      return {
        overflow: d.scrollWidth - d.clientWidth,
        suggestions: Math.round(suggestions.height),
        calendar: Math.round(Math.min(calendar.bottom, d.getBoundingClientRect().bottom) - calendar.top),
      };
    });
    t.diagnostic(JSON.stringify(sizes));
    assert.ok(sizes.overflow <= 1, 'El diálogo debe caber sin desplazamiento horizontal');
    assert.ok(sizes.suggestions <= (width >= 1024 ? 125 : 235), 'Las sugerencias deben dejar espacio al calendario');
    assert.ok(sizes.calendar >= (width >= 1024 ? 425 : 245), 'El calendario queda visible');
    if (width === 390) {
      const toggle = dialog.locator('.smyl-cal-view-toggle');
      const visibleDays = dialog.locator('.smyl-cal-d:visible');
      assert.equal(await visibleDays.count(), 7);
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
      const slot = await dialog.locator('.smyl-cal-slot').first().boundingBox();
      assert.ok(slot && slot.y + slot.height <= height, 'Los horarios del día deben quedar a la vista en celular');
      await toggle.click();
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
      assert.ok(await visibleDays.count() >= 31);
      await capture(page, 'mobile-month');
      await toggle.click();
      assert.equal(await visibleDays.count(), 7);
      assert.equal(await options.count(), 3, 'Alternar la vista conserva las sugerencias');
    }
    await dialog.locator('.smyl-suggest-remove').first().click();
    assert.equal(await options.count(), 2);
    await page.evaluate(() => { window.invalidSlots = false; });
    await service.selectOption('control');
    assert.deepEqual(await doctors(), ['ve']);
    assert.notEqual(await professional.inputValue(), 'ro');
    assert.equal(await options.count(), 0);
    await dialog.locator('.smyl-cal-slot[aria-label*="Verónica"]').first().waitFor();
    await run.click();
    await options.nth(2).waitFor();
    assert.doesNotMatch(await dialog.locator('[data-availability-suggest-results]').innerText(), /Roberto|Lucía/);
    await dialog.locator('.smyl-suggest-remove').first().click();
    await dialog.locator('[data-availability-suggest-use]').click();
    await dialog.waitFor({ state: 'hidden' });
    const draft = await page.locator('#smyl-inbox-message').inputValue();
    assert.match(draft, /Control de ortodoncia/);
    assert.equal((draft.match(/Verónica/g) || []).length, 2);
    assert.doesNotMatch(draft, /Roberto|Lucía/);
    await page.evaluate(() => window.SmylInbox.offerSlots('c-elena'));
    await service.waitFor();
    assert.equal(await service.inputValue(), '');
    assert.equal(await professional.inputValue(), '');
    assert.equal(await options.count(), 0);
    assert.equal(await dialog.locator('.smyl-cal-slot').count(), 0);
    await service.selectOption('unassigned');
    assert.equal(await dialog.locator('.smyl-cal-slot').count(), 0);
    assert.equal(await page.evaluate(() => window.availabilityQueries.some(q => q.service_id === 'unassigned')), false);
    assert.deepEqual(await page.evaluate(() => window.forbiddenWrites), []);
    assert.deepEqual(errors, []);
  });
}

test('en la vista de lista una sede sin turno permite consultar otras sedes conservando el servicio', async t => {
  if (!browser) return t.skip('Se necesita Chromium.');
  const { page, errors } = await openFixture(t, 1280, 850);
  const dialog = page.locator('[data-availability-dialog]');
  const service = dialog.locator('[data-availability-service]');
  await dialog.locator('[data-availability-branch]').selectOption('centro');
  await service.selectOption('control');
  assert.equal(await dialog.locator('.smyl-cal-slot').count(), 0);
  assert.equal(await dialog.locator('[data-availability-suggest-run]').isDisabled(), true);
  await dialog.getByRole('button', { name: 'Ver otras sucursales' }).click();
  assert.equal(await service.inputValue(), 'control');
  await dialog.locator('[data-availability-mode="list"]').click();
  await dialog.locator('.smyl-inbox-availability-slot').first().waitFor();
  const rows = await dialog.locator('.smyl-inbox-availability-slot').allTextContents();
  assert.ok(rows.length && rows.every(text => /Verónica/.test(text) && /Lomas Verdes/.test(text)));
  await service.selectOption('');
  assert.equal(await dialog.locator('.smyl-inbox-availability-slot').count(), 0);
  assert.deepEqual(await page.evaluate(() => window.forbiddenWrites), []);
  assert.deepEqual(errors, []);
});

test('una búsqueda anterior no puede reemplazar las sugerencias del servicio actual', async t => {
  if (!browser) return t.skip('Se necesita Chromium.');
  const { page, errors } = await openFixture(t, 1366, 800);
  const service = page.locator('[data-availability-service]');
  const run = page.locator('[data-availability-suggest-run]');
  await service.selectOption('fluor');
  await page.locator('[data-availability-branch]').selectOption('lomas');
  await page.locator('.smyl-cal-slot').first().waitFor();
  await page.evaluate(() => { window.deferSuggestion = true; });
  await run.click();
  await page.waitForFunction(() => typeof window.releaseSuggestion === 'function');
  await service.selectOption('control');
  await page.locator('.smyl-cal-slot[aria-label*="Verónica"]').first().waitFor();
  await page.evaluate(() => window.releaseSuggestion());
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.locator('.smyl-suggest-list li').count(), 0);
  await run.click();
  const options = page.locator('.smyl-suggest-list li');
  await options.nth(2).waitFor();
  const results = await page.locator('[data-availability-suggest-results]').innerText();
  assert.match(results, /Verónica/);
  assert.doesNotMatch(results, /Roberto/);
  assert.deepEqual(errors, []);
});

test('desde la semana móvil se confirma únicamente la cita elegida en el servidor simulado', async t => {
  if (!browser) return t.skip('Se necesita Chromium.');
  const { page, errors } = await openFixture(t, 390, 844);
  const prompts = [];
  page.on('dialog', async d => {
    prompts.push(d.message());
    await d.accept();
  });
  await page.evaluate(() => { window.mockBooking = []; });
  await page.locator('[data-availability-service]').selectOption('control');
  await page.locator('[data-availability-branch]').selectOption('lomas');
  await page.getByRole('button', { name: 'Semana siguiente' }).click();
  await page.locator('.smyl-cal-d[data-day="2026-12-14"]').waitFor();
  await page.getByRole('button', { name: 'Semana anterior' }).click();
  await page.locator('.smyl-cal-d[data-day="2026-12-09"]').click();
  await page.locator('.smyl-cal-slot').first().click();
  await page.locator('[data-availability-book]').waitFor();
  await capture(page, 'mobile-selected');
  await page.locator('[data-availability-book]').click();
  await page.locator('[data-availability-dialog]').waitFor({ state: 'hidden' });
  const writes = await page.evaluate(() => window.mockBooking);
  assert.deepEqual(writes.map(row => row.action), ['appointment_request', 'appointment_confirm']);
  assert.equal(writes[0].conversation_id, 'c-mateo');
  assert.equal(writes[0].service_id, 'control');
  assert.equal(writes[0].professional_id, 've');
  assert.equal(writes[0].branch_id, 'lomas');
  assert.equal(writes[0].starts_at, '2026-12-09T15:15:00.000Z');
  assert.equal(writes[1].request_id, 'ficticia');
  assert.match(prompts[0], /Confirmar.*Verónica Soto.*Lomas Verdes/);
  assert.deepEqual(await page.evaluate(() => window.forbiddenWrites), []);
  assert.deepEqual(errors, []);
});

test('una petición explícita requiere confirmación y no pasa horarios vencidos al mensaje', async t => {
  if (!browser) return t.skip('Se necesita Chromium.');
  const { page, errors } = await openFixture(t, 1280, 860, {
    patientText: 'Quisiera una cita para control de ortodoncia después de las 5 pm.',
  });
  const service = page.locator('[data-availability-service]');
  const hint = page.locator('[data-availability-hint]');
  assert.equal(await service.inputValue(), '');
  assert.deepEqual(await page.evaluate(() => window.availabilityQueries), []);
  await hint.getByRole('button', { name: 'Usar este servicio' }).click();
  assert.equal(await service.inputValue(), 'control');
  await hint.getByRole('button', { name: 'Aplicar a sugerencias' }).click();
  const options = page.locator('.smyl-suggest-list li');
  await options.nth(2).waitFor();
  for (const text of await options.allTextContents()) assert.match(text, /(?:18|0?6):15/);
  await page.evaluate(() => { window.noLongerAvailable = true; });
  await page.locator('[data-availability-suggest-use]').click();
  await page.waitForFunction(() => window.availabilityQueries.some(q => q.professional_id === 've' && Date.parse(q.to) - Date.parse(q.from) < 3600000));
  await options.first().waitFor({ state: 'hidden' });
  assert.equal(await page.locator('[data-availability-dialog]').isVisible(), true);
  assert.equal(await page.locator('#smyl-inbox-message').inputValue(), '');
  assert.deepEqual(await page.evaluate(() => window.forbiddenWrites), []);
  assert.deepEqual(errors, []);
});
