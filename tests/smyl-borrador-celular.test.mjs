// En el teléfono el pie de «Antes de firmar» (con «Guardar borrador») solo se ve en la etapa Cierre. La barra fija de «Siguiente»
// de las etapas Servicio y Nota lleva también «Guardar borrador»; en escritorio esa copia se oculta (el pie ya está a la vista).
// SMYL_MUTATE=<nombre> rompe el código; la prueba debe caer. Mutaciones: sin_boton_celular | visible_en_escritorio | no_guarda | visible_con_hoja_de_firma
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const read = (f) => readFileSync(root + f, 'utf8');
const chromium = (() => { try { return require('playwright').chromium; } catch { return null; } })();
const skip = !chromium && 'Playwright no está instalado';
const FIXTURE = pathToFileURL(root + 'tests/fixtures/smyl-consulta-procedimiento-preview.html').href;

const MUTATE = process.env.SMYL_MUTATE || '';
let js = read('smyl-protocol-checklist.js'), css = read('smyl-protocol-checklist.css');
const mutJs = (from, to) => { assert.ok(js.includes(from), 'mutación no aplicable: ' + from); js = js.replace(from, to); };
const mutCss = (from, to) => { assert.ok(css.includes(from), 'mutación no aplicable: ' + from); css = css.replace(from, to); };
const MUTATIONS = {
  sin_boton_celular: () => mutJs('if (n < 3) {\n        var d = btn(', 'if (false) {\n        var d = btn('),
  visible_en_escritorio: () => mutCss('.pc-wrap .nt-next-draft,.nt-next-saved{display:none}', ''),
  no_guarda: () => mutJs("var d = btn('Guardar borrador', 'pc-btn nt-link nt-next-draft', function () { runSave(false); })", "var d = btn('Guardar borrador', 'pc-btn nt-link pc-draft nt-next-draft', function () {})"),
  visible_con_hoja_de_firma: () => mutJs('d.hidden = lock || signOpen;', 'd.hidden = lock;')
};
if (MUTATE) { assert.ok(MUTATIONS[MUTATE], 'mutación desconocida: ' + MUTATE); MUTATIONS[MUTATE](); }

async function abrir(browser, viewport) {
  const page = await browser.newPage({ viewport }); page.setDefaultTimeout(5000);
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  if (MUTATE) {
    await page.route('**/smyl-protocol-checklist.js', (r) => r.fulfill({ contentType: 'application/javascript', body: js }));
    await page.route('**/smyl-protocol-checklist.css*', (r) => r.fulfill({ contentType: 'text/css', body: css }));
  }
  await page.goto(FIXTURE + '?confirmado=1&auto=1&servicio=' + encodeURIComponent('Limpieza dental'));
  await page.waitForSelector('.pc-wrap'); await page.waitForTimeout(150);
  await page.evaluate(() => { window.SmylAuthGuard = { reauthenticate: () => Promise.resolve(true) }; });
  return { page, errs };
}
const visibles = (page, sel) => page.locator(sel + ':visible').count();

test('la prueba carga la fuente real (las mutaciones son aplicables)', () => { assert.ok(js.includes('nt-next-draft') && css.includes('nt-next-draft')); });

test('celular: «Guardar borrador» en la barra de Servicio y de Nota; guarda sin firmar y avisa la hora', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, { width: 390, height: 844 });
    await page.click('.nt-stage >> nth=0'); await page.waitForTimeout(100);
    assert.equal(await page.getAttribute('.nt-live', 'data-view'), '1');
    assert.equal(await visibles(page, '.nt-foot .pc-draft'), 0, 'el pie sigue oculto fuera de Cierre');
    const signs0 = await page.evaluate(() => window.__signs.length), saves0 = await page.evaluate(() => window.__saves.length);
    const d1 = page.locator('.nt-next-draft:visible'); assert.equal(await d1.count(), 1, 'Servicio: hay «Guardar borrador»');
    assert.equal(await d1.textContent(), 'Guardar borrador');
    await d1.click(); await page.waitForTimeout(150);
    const saves = await page.evaluate((n) => window.__saves.slice(n).map((x) => !!(x.flags && x.flags.complete)), saves0);
    assert.equal(saves.length, 1, 'guardó una vez'); assert.equal(saves[0], false, 'como borrador, sin firmar');
    assert.equal(await page.evaluate(() => window.__signs.length), signs0, 'no firmó');
    assert.match(await page.locator('.nt-next-saved:visible').textContent(), /^Borrador guardado · \d\d:\d\d$/);
    await page.click('[data-next="1"]'); await page.waitForTimeout(100);
    assert.equal(await page.getAttribute('.nt-live', 'data-view'), '2');
    assert.equal(await visibles(page, '.nt-next-draft'), 1, 'Nota: hay «Guardar borrador»');
    const bar = await page.evaluate(() => { const r = document.querySelector('.nt-next-draft:not([hidden])'); const all = [...document.querySelectorAll('.nt-next-draft')].filter((x) => x.offsetParent); const b = all[0].getBoundingClientRect(); return { h: b.height, dentro: b.right <= innerWidth && b.left >= 0, fijo: getComputedStyle(all[0].closest('.nt-next-w')).position, ok: !!r }; });
    assert.equal(bar.fijo, 'fixed'); assert.ok(bar.dentro, 'no se sale de la pantalla'); assert.ok(bar.h >= 44, 'objetivo táctil de 44 px');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'sin desplazamiento lateral');
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('escritorio: la copia de la barra no se ve; el pie conserva su «Guardar borrador»', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, { width: 1100, height: 900 });
    assert.equal(await visibles(page, '.nt-next-draft'), 0);
    assert.equal(await visibles(page, '.nt-foot .pc-draft'), 1);
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('celular: con la hoja de firma abierta, la barra no ofrece «Guardar borrador» (igual que el pie)', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page } = await abrir(browser, { width: 390, height: 844 });
    await page.click('.nt-stage >> nth=1'); await page.waitForTimeout(100);
    await page.click('[data-blank="placa"]'); await page.click('.nt-opt:text-is("Moderada")');
    await page.click('.nt-stage >> nth=2'); await page.waitForTimeout(100);
    await page.click('.pc-save'); await page.waitForSelector('.nt-sign:not([hidden])');
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.nt-next-draft')].map((x) => x.hidden)), [true, true]);
    assert.equal(await page.evaluate(() => document.querySelector('.nt-foot').hidden), true, 'el pie también se oculta');
  } finally { await browser.close(); }
});
