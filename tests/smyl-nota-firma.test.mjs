// «La nota se llena tocando»: guardar borrador y firmar desde la tarjeta, sin ventana. Pantalla real (fixture con datos sintéticos).
// La guarda de mentira la controla la prueba (window.__saves); la firma pasa por window.sb.rpc (window.__signs) y SmylAuthGuard (de mentira).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../', import.meta.url));
const read = (f) => readFileSync(root + f, 'utf8');
const chromium = (() => { try { return require('playwright').chromium; } catch { return null; } })();
const skip = !chromium && 'Playwright no está instalado';
const SHOTS = process.env.SMYL_SHOTS || '';
const FIXTURE = pathToFileURL(root + 'tests/fixtures/smyl-consulta-procedimiento-preview.html').href;

async function abrir(browser, query, width = 1100, height = 900) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 }); page.setDefaultTimeout(5000);
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(FIXTURE + '?' + query); await page.waitForSelector('.pc-wrap'); await page.waitForTimeout(150);
  return { page, errs };
}
const shot = async (page, name) => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: SHOTS + '/' + name + '.png', fullPage: true }); };
const signCalls = (page) => page.evaluate(() => window.__signs.filter((x) => x[0] === 'smyl_sign_clinical_note'));
const pick = async (page, blank, option) => { await page.click(`[data-blank="${blank}"]`); await page.click(`.nt-opt:text-is("${option}")`); };
// Una limpieza lista: servicio confirmado y el dato obligatorio tocado.
const limpiezaLista = async (browser, extra = '', width) => { const r = await abrir(browser, 'confirmado=1&servicio=' + encodeURIComponent('Limpieza dental') + extra, width); await pick(r.page, 'placa', 'Moderada'); return r; };

test('firmar: «Firmar nota» abre el bloque con UNA casilla; sin marcarla no se guarda; marcada confirma sitio y alergias, guarda, reautentica y firma con la revisión devuelta', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await limpiezaLista(browser, '&auto=1');
    await page.evaluate(() => { window.__reauth = []; window.SmylAuthGuard = { reauthenticate: (sb, why) => { window.__reauth.push(why); return Promise.resolve(true); } }; });
    assert.match(await page.textContent('.pc-missing'), /^Todo listo para firmar/);
    assert.equal(await page.locator('.nt-sign:visible').count(), 0, 'el bloque de confirmación no se ve antes de pedir la firma');
    await page.click('.pc-save');
    await page.waitForSelector('.nt-sign:visible');
    assert.equal(await page.locator('.nt-sign input[type=checkbox]').count(), 1, 'una sola casilla');
    assert.equal(await page.textContent('.nt-sign .nt-check b'), 'Confirmé paciente, sitio y alergias');
    assert.match(await page.textContent('.nt-sign .nt-check small'), /Paciente de prueba · .*boca completa.* · alergias: /i);
    assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('.nt-sign input[type=checkbox]')), true, 'el foco queda en la casilla');
    assert.equal(await page.locator('.nt-sign .pc-input').count(), 0, 'una limpieza sin anestesia no pide presión, peso ni consentimiento');
    await shot(page, 'nota-firmar');
    // Sin marcar la casilla: el servidor ni se llama.
    await page.click('.pc-sign-go');
    await page.waitForSelector('.nt-sign .pc-err:visible');
    assert.equal(await page.evaluate(() => window.__saves.length), 0, 'sin confirmar no se guarda nada');
    // Una casilla = sitio Y alergias.
    await page.check('.nt-sign input[type=checkbox]');
    const st = await page.evaluate(() => { const s = window.__api.state(); return [s.site.confirmed, !!s.site.at, s.allergies.done]; });
    assert.deepEqual(st, [true, true, true]);
    await page.click('.pc-sign-go');
    await page.waitForFunction(() => /Nota firmada/.test(document.querySelector('.pc-wrap').textContent));
    const g = await page.evaluate(() => window.__saves[0]);
    assert.equal(g.flags.complete, true); assert.equal(g.flags.silent, true);
    assert.equal(g.values.siteConfirmed, true); assert.equal(g.values.allergiesReviewed, true); assert.match(g.values.siteAt, /^20\d\d-/);
    assert.match(g.values.did, /^Profilaxis · boca completa\. Placa moderada\./);
    assert.deepEqual(await page.evaluate(() => window.__reauth), ['firmar la nota clínica']);
    const firmas = await signCalls(page);
    assert.equal(firmas.length, 1); assert.deepEqual(firmas[0][1], { p_id: g.flags.noteId, p_expected_revision: 1 });
    assert.deepEqual(await page.evaluate(() => window.__events), [{ signed: true }], 'la ficha se entera de que la nota quedó firmada');
    assert.match(await page.textContent('.pc-wrap'), /Nota firmada · Cuenta lista \(1 servicio\)\./, 'el motor corrió después de firmar: cuenta lista');
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('firmar: verificación de identidad cancelada o error al firmar → la nota queda guardada como borrador, el motor corre y el mensaje lo dice', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    for (const caso of ['cancela', 'falla']) {
      const { page, errs } = await limpiezaLista(browser, '&auto=1');
      await page.evaluate((c) => {
        if (c === 'cancela') window.SmylAuthGuard = { reauthenticate: () => Promise.resolve(false) };
        else { window.SmylAuthGuard = { reauthenticate: () => Promise.resolve(true) }; const rpc = window.sb.rpc; window.sb.rpc = (n, a) => n === 'smyl_sign_clinical_note' ? (window.__signs.push([n, a]), Promise.resolve({ data: null, error: { message: 'Registra tu cédula profesional en Equipo antes de firmar notas clínicas.' } })) : rpc(n, a); }
      }, caso);
      await page.click('.pc-save'); await page.check('.nt-sign input[type=checkbox]'); await page.click('.pc-sign-go');
      await page.waitForFunction(() => /La nota se guardó como borrador; fírmala desde Notas clínicas/.test(document.querySelector('.pc-wrap').textContent));
      const texto = await page.textContent('.pc-wrap');
      if (caso === 'cancela') { assert.match(texto, /Se canceló la verificación de identidad/); assert.equal((await signCalls(page)).length, 0, 'cancelar no llama a firmar'); }
      else assert.match(texto, /No se pudo firmar: Registra tu cédula profesional/);
      assert.equal(await page.evaluate(() => window.__saves.length), 1, 'la nota se guardó una sola vez');
      assert.deepEqual(await page.evaluate(() => window.__events), [{ signed: false }]);
      assert.match(texto, /Nota guardada · Cuenta lista \(1 servicio\)\./, 'el motor (cuenta) corrió aunque la firma no se hizo');
      assert.deepEqual(errs, []); await page.close();
    }
  } finally { await browser.close(); }
});

test('firmar: si no se pudo guardar nada, la tarjeta sigue abierta con el motivo y reintentar usa la MISMA nota (sin duplicar)', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page } = await limpiezaLista(browser);
    await page.evaluate(() => { window.SmylAuthGuard = { reauthenticate: () => Promise.resolve(true) }; });
    await page.click('.pc-save'); await page.check('.nt-sign input[type=checkbox]'); await page.click('.pc-sign-go');
    await page.waitForFunction(() => window.__saves.length === 1);
    assert.equal(await page.isDisabled('.pc-sign-go'), true, 'mientras se guarda no se puede pulsar otra vez');
    await page.evaluate(() => window.__saves[0].fail('Sin conexión.'));
    await page.waitForSelector('.nt-sign .pc-err:visible');
    assert.match(await page.textContent('.nt-sign .pc-err'), /Sin conexión/);
    assert.equal(await page.evaluate(() => window.__events.length), 0); assert.equal((await signCalls(page)).length, 0);
    assert.equal(await page.locator('.nt-sign:visible').count(), 1, 'sigue el bloque de firma para reintentar');
    await page.click('.pc-sign-go');
    await page.waitForFunction(() => window.__saves.length === 2);
    const ids = await page.evaluate(() => window.__saves.map((s) => s.flags.noteId));
    assert.ok(ids[0] && ids[0] === ids[1], 'el reintento reutiliza el id de la nota: el servidor no la duplica');
    await page.evaluate(() => window.__saves[1].done());
    await page.waitForFunction(() => /Nota firmada/.test(document.querySelector('.pc-wrap').textContent));
    const firmas = await signCalls(page); assert.equal(firmas.length, 1); assert.equal(firmas[0][1].p_id, ids[0]);
  } finally { await browser.close(); }
});

test('firmar: cirugía pide consentimiento y presión; con dosis pide el peso; sin ellos no se guarda', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page } = await abrir(browser, 'confirmado=1&auto=1&servicio=' + encodeURIComponent('Extracción'));
    await page.evaluate(() => { window.SmylAuthGuard = { reauthenticate: () => Promise.resolve(true) }; });
    await pick(page, 'tipo', 'Quirúrgica');
    await page.click('[data-blank="teeth"]'); await page.click('.nt-pop .pc-map [data-tooth="38"]'); await page.keyboard.press('Escape');
    await page.click('[data-blank="agent"]'); await page.click('.nt-opt:text-is("Lidocaína 2%")'); await page.keyboard.press('Escape');
    assert.equal(await page.locator('.pc-missing').textContent().then((x) => /^Todo listo/.test(x)), true);
    await page.click('.pc-save');
    await page.waitForSelector('.nt-sign:visible');
    assert.equal(await page.locator('.nt-sign select[aria-label="Consentimiento informado"]').count(), 1, 'cirugía: consentimiento');
    assert.equal(await page.locator('.nt-sign input[aria-label="Sistólica"]').count(), 1, 'cirugía: presión');
    assert.equal(await page.locator('.nt-sign input[aria-label="Peso del paciente en kilogramos"]').count(), 1, 'con anestésico y sin peso reciente: peso');
    await shot(page, 'nota-firmar-cirugia');
    await page.check('.nt-sign input[type=checkbox]'); await page.click('.pc-sign-go');
    await page.waitForSelector('.nt-sign .pc-err:visible');
    assert.equal(await page.evaluate(() => window.__saves.length), 0, 'sin consentimiento ni presión no se guarda');
    await page.selectOption('.nt-sign select', 'c-demo');
    await page.fill('.nt-sign input[aria-label="Sistólica"]', '120'); await page.fill('.nt-sign input[aria-label="Diastólica"]', '80'); await page.fill('.nt-sign input[aria-label="Peso del paciente en kilogramos"]', '70');
    await page.click('.pc-sign-go');
    await page.waitForFunction(() => window.__saves.length === 1);
    const v = await page.evaluate(() => window.__saves[0].values);
    assert.equal(v.type, 'surgery'); assert.equal(v.consentId, 'c-demo'); assert.equal(v.consentVerified, true); assert.equal(v.systolic, '120'); assert.equal(v.diastolic, '80'); assert.equal(v.weightKg, 70);
    assert.equal(v.siteConfirmed, true); assert.equal(v.allergiesReviewed, true);
  } finally { await browser.close(); }
});

test('borrador: «Guardar borrador» no pide casilla, no firma y deja la nota guardada con lo que se lee', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page } = await limpiezaLista(browser);
    await page.click('.pc-draft');
    await page.waitForFunction(() => window.__saves.length === 1);
    assert.equal(await page.textContent('.pc-draft'), 'Guardando…'); assert.equal(await page.isDisabled('.pc-draft'), true);
    await page.evaluate(() => window.__saves[0].done());
    await page.waitForFunction(() => /Nota guardada/.test(document.querySelector('.pc-wrap').textContent));
    const g = await page.evaluate(() => window.__saves[0]);
    assert.equal(g.flags.complete, false); assert.equal(g.values.siteConfirmed, false, 'un borrador no marca el sitio como confirmado'); assert.equal(g.values.allergiesReviewed, false);
    assert.equal((await signCalls(page)).length, 0); assert.match(await page.textContent('.pc-wrap'), /Revisa y firma la nota en «Por terminar»/);
  } finally { await browser.close(); }
});

test('lo que falta se dice y firmar sin completar lleva al primer espacio obligatorio', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page } = await abrir(browser, 'confirmado=1&servicio=' + encodeURIComponent('Limpieza dental'));
    assert.match(await page.textContent('.pc-missing'), /^Falta: algún dato del procedimiento/);
    await page.click('.pc-save');
    assert.match(await page.textContent('.nt-foot-err'), /Antes de firmar completa: algún dato del procedimiento/);
    assert.equal(await page.locator('.nt-sign:visible').count(), 0);
    assert.equal(await page.evaluate(() => window.__saves.length), 0);
  } finally { await browser.close(); }
});

test('lo guardado = lo que se lee: con todos los espacios llenos, el texto del plan es el de la pantalla más las líneas de «Cierre»', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page } = await limpiezaLista(browser, '&auto=1');
    for (const [k, v] of [['sarro', 'Supragingival'], ['sangrado', 'Localizado'], ['encias', 'Sanas']]) await pick(page, k, v);
    await page.click('[data-blank="hizo"]'); await page.click('.nt-opt:text-is("Ultrasonido")'); await page.click('.nt-opt:text-is("Pulido")'); await page.click('.nt-done');
    const leido = await page.$eval('.nt-paper', (e) => e.innerText.replace(/\s+/g, ' ').trim());
    assert.ok(!/elegir|escribir/.test(leido), 'sin espacios vacíos: ' + leido);
    await page.click('.pc-draft'); await page.waitForFunction(() => window.__saves.length === 1);
    const plan = await page.evaluate(() => window.__saves[0].values.plan);
    const [nota, ...lineas] = plan.split('\n');
    assert.equal(nota, leido, 'la nota guardada es la que se lee');
    assert.deepEqual(lineas, ['Servicios: Limpieza dental'], 'y se agregan las líneas de Cierre');
  } finally { await browser.close(); }
});

test('seguridad: sin poder leer el ASA, anestesia exige la presión de hoy; ASA I no; ASA II sí', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const casos = [['asa=I', false, null], ['asa=II', true, /ASA II/], ['asa=error', true, /No se pudo leer el ASA del paciente: registra la presión de hoy/], ['asa=rechazo', true, /No se pudo leer el ASA del paciente: registra la presión de hoy/]];
    for (const [q, pide, texto] of casos) {
      const { page } = await abrir(browser, 'confirmado=1&auto=1&' + q + '&servicio=' + encodeURIComponent('Resina clase II'));
      await page.evaluate(() => { window.SmylAuthGuard = { reauthenticate: () => Promise.resolve(true) }; });
      await page.click('[data-blank="teeth"]'); await page.click('.nt-pop .pc-map [data-tooth="36"]'); await page.click('.pc-surf-b:text-is("O")'); await page.keyboard.press('Escape');
      await page.click('[data-blank="agent"]'); await page.click('.nt-opt:text-is("Lidocaína 2%")'); await page.keyboard.press('Escape');
      for (const [k, v] of [['aislamiento', 'Absoluto'], ['profundidad', 'Media'], ['proteccion', 'No'], ['color', 'A2'], ['oclusion', 'Ajustada y pulida']]) await pick(page, k, v);
      await page.click('.pc-save'); await page.waitForSelector('.nt-sign:visible'); await page.waitForTimeout(200);
      assert.equal(await page.locator('.nt-sign input[aria-label="Sistólica"]').count(), pide ? 1 : 0, q);
      if (texto) assert.match(await page.textContent('.nt-sign'), texto, q);
      await page.check('.nt-sign input[type=checkbox]'); await page.click('.pc-sign-go'); await page.waitForTimeout(300);
      if (pide) {
        assert.equal(await page.evaluate(() => window.__saves.length), 0, q + ': sin presión no se guarda');
        assert.ok(!(await page.evaluate(() => window.__api.state().charge.apptFixed)), q + ': la cita no se fija si la validación no pasa');
        await page.fill('.nt-sign input[aria-label="Sistólica"]', '120'); await page.fill('.nt-sign input[aria-label="Diastólica"]', '80'); await page.click('.pc-sign-go');
      }
      await page.waitForFunction(() => window.__saves.length === 1);
      await page.close();
    }
  } finally { await browser.close(); }
});

test('resumen de firma real (Material y Cuenta) y nada se edita mientras se guarda', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    let { page } = await limpiezaLista(browser);
    await page.click('.pc-save'); await page.waitForSelector('.nt-sign:visible');
    const sum = () => page.$eval('.nt-sum', (e) => e.innerText.replace(/\s+/g, ' '));
    assert.match(await sum(), /Material Sin material/); assert.match(await sum(), /Cuenta Queda por cobrar: Limpieza dental/);
    await page.click('.nt-sign .pc-btn:text-is("Volver")');
    await page.click('.pc-add-mat'); await page.fill('[data-step=materials] input.pc-input', 'Resina A2');
    await page.click('.pc-save'); await page.waitForSelector('.nt-sign:visible');
    assert.match(await sum(), /Material Se anota pero no se descuenta \(tu rol no descuenta inventario\)/);
    await page.close();
    // Mientras se guarda: ni la casilla, ni «Cambiar», ni los espacios cambian la nota.
    ({ page } = await limpiezaLista(browser));
    await page.evaluate(() => { window.SmylAuthGuard = { reauthenticate: () => Promise.resolve(true) }; });
    await page.click('.pc-save'); await page.check('.nt-sign input[type=checkbox]'); await page.click('.pc-sign-go');
    await page.waitForFunction(() => window.__saves.length === 1);
    const antes = await page.evaluate(() => JSON.stringify(window.__api.state().proc));
    assert.equal(await page.isDisabled('.nt-sign input[type=checkbox]'), true);
    await page.click('.nt-change', { force: true }); assert.equal(await page.locator('.nt-pop').count(), 0, 'Cambiar no abre nada');
    await page.click('[data-blank="placa"]', { force: true }); assert.equal(await page.locator('.nt-pop').count(), 0, 'los espacios no abren ventana');
    assert.equal(await page.evaluate(() => JSON.stringify(window.__api.state().proc)), antes);
    await page.evaluate(() => window.__saves[0].fail('Sin conexión.'));
  } finally { await browser.close(); }
});
