// «Durante»: un solo botón para las horas. «Empezar ahora» pone el inicio; con inicio pasa a «Terminar ahora», que pone el fin.
// Las horas se corrigen a mano; se muestra la duración y se avisa si el fin queda antes del inicio.
// SMYL_MUTATE=<nombre> rompe el código; la prueba debe caer. Mutaciones: terminar_sin_fin | terminar_sin_inicio | terminar_sigue | sin_aviso
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const chromium = (() => { try { return require('playwright').chromium; } catch { return null; } })();
const skip = !chromium && 'Playwright no está instalado';
const FIXTURE = pathToFileURL(root + 'tests/fixtures/smyl-consulta-procedimiento-preview.html').href;
const BASE = 'confirmado=1&auto=1&valores=1&servicio=' + encodeURIComponent('Limpieza dental');

const MUTATE = process.env.SMYL_MUTATE || '';
let js = readFileSync(root + 'smyl-protocol-checklist.js', 'utf8');
const mutate = (from, to) => { assert.ok(js.includes(from), 'mutación no aplicable: ' + from); js = js.replace(from, to); };
const MUTATIONS = {
  terminar_sin_fin: () => mutate("st.reg.end = hhmm(); st.reg.endAuto = false; changed();", "changed();"),
  terminar_sin_inicio: () => mutate("els.regStop.hidden = !r.start || (!!r.end && !r.endAuto);", "els.regStop.hidden = !!r.end && !r.endAuto;"),
  terminar_sigue: () => mutate("els.regStop.hidden = !r.start || (!!r.end && !r.endAuto);", "els.regStop.hidden = !r.start;"),
  sin_aviso: () => mutate("warn = mins !== null && mins < 0;", "warn = false;")
};
if (MUTATE) { assert.ok(MUTATIONS[MUTATE], 'mutación desconocida: ' + MUTATE); MUTATIONS[MUTATE](); }

async function abrir(browser) {
  const page = await browser.newPage({ viewport: { width: 1300, height: 850 } }); page.setDefaultTimeout(5000);
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  if (MUTATE) await page.route('**/smyl-protocol-checklist.js', (r) => r.fulfill({ contentType: 'application/javascript', body: js }));
  await page.goto(FIXTURE + '?' + BASE); await page.waitForSelector('.pc-wrap'); await page.click('[data-stage="2"]'); await page.waitForTimeout(150);
  return { page, errs };
}
const botones = (page) => page.evaluate(() => [...document.querySelectorAll('.nt-reg .nt-reg-btn')].filter((x) => !x.hidden).map((x) => x.textContent));
const horas = (page) => page.evaluate(() => [...document.querySelectorAll('.nt-reg input[type=time]')].map((x) => x.value));
const info = (page) => page.evaluate(() => { const i = document.querySelector('.nt-reg-info'); return i.hidden ? null : { t: i.textContent, warn: i.dataset.warn }; });

test('la prueba carga la fuente real (las mutaciones son aplicables)', () => { assert.ok(js.includes('nt-reg-end')); });

test('un solo botón: «Empezar ahora» → «Terminar ahora» → ninguno; pone las horas del equipo', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser);
    assert.deepEqual(await botones(page), ['Empezar ahora'], 'sin inicio solo se ofrece empezar');
    assert.deepEqual(await horas(page), ['', '']);
    await page.click('.nt-reg-now');
    assert.deepEqual(await botones(page), ['Terminar ahora'], 'con inicio el mismo lugar ofrece terminar');
    const [ini] = await horas(page); assert.match(ini, /^\d\d:\d\d$/);
    await page.click('.nt-reg-end');
    const [, fin] = await horas(page); assert.match(fin, /^\d\d:\d\d$/);
    assert.deepEqual(await botones(page), [], 'con las dos horas ya no hay botón');
    assert.match((await info(page)).t, /^Duración: \d+ min$/);
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('a mano: se escriben o corrigen las horas; duración y aviso si el fin queda antes', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser);
    const [i, f] = [page.locator('.nt-reg input[type=time]').first(), page.locator('.nt-reg input[type=time]').nth(1)];
    await i.fill('10:05');
    assert.deepEqual(await botones(page), ['Terminar ahora']); assert.equal(await info(page), null);
    await f.fill('11:20');
    assert.deepEqual(await botones(page), []); assert.deepEqual(await info(page), { t: 'Duración: 1 h 15 min', warn: 'false' });
    await f.fill('09:50');
    assert.deepEqual(await info(page), { t: 'El fin queda antes del inicio: revisa las horas.', warn: 'true' });
    await i.fill('09:10');
    assert.deepEqual(await info(page), { t: 'Duración: 40 min', warn: 'false' });
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});
