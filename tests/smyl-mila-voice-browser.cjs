// Voz de MILA en el navegador: ElevenLabs (función mila-tts simulada) con respaldo a la voz del navegador. Sin claves ni red reales.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
let playwright;
try { playwright = require('playwright'); } catch (error) {
  playwright = require(path.join(process.env.SMYL_NODE_MODULES || path.join(require('node:os').homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules'), 'playwright'));
}
const url = pathToFileURL(path.resolve(__dirname, 'fixtures/smyl-mila-voice-preview.html')).href;

async function pagina(t, mode) {
  const browser = await playwright.chromium.launch({ headless: true, channel: 'chrome', args: ['--autoplay-policy=no-user-gesture-required'] });
  t.after(() => browser.close());
  const page = await browser.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  if (mode) await page.addInitScript((m) => { window.__ttsMode = m; }, mode);
  await page.goto(url); return { page, errors };
}
const calls = (page, name) => page.evaluate((n) => window.__calls.filter((c) => c.name === n), name);

test('con ElevenLabs disponible habla con su audio, manda el paciente al servidor y no usa la voz del navegador', { timeout: 60000 }, async (t) => {
  const { page, errors } = await pagina(t, 'ok');
  const rec = await page.evaluate(() => window.say('Listo, preparé la cita.', { patientId: '11111111-1111-4111-8111-111111111111' }));
  assert.equal(rec.start, 'elevenlabs'); assert.equal(rec.ended, true);
  const inv = await calls(page, 'invoke:mila-tts'); assert.equal(inv.length, 1);
  assert.deepEqual(inv[0].body, { text: 'Listo, preparé la cita.', paciente_id: '11111111-1111-4111-8111-111111111111' });
  assert.equal((await calls(page, 'browser')).length, 0);
  assert.deepEqual(errors, []);
});

test('una frase repetida sale de la memoria: no vuelve a pedir audio (ahorra créditos)', { timeout: 60000 }, async (t) => {
  const { page } = await pagina(t, 'ok');
  await page.evaluate(() => window.say('Listo.')); await page.evaluate(() => window.say('Listo.'));
  assert.equal((await calls(page, 'invoke:mila-tts')).length, 1);
});

test('sin configurar o sin cupo: usa la voz del navegador y no insiste con ElevenLabs por un rato', { timeout: 60000 }, async (t) => {
  const { page } = await pagina(t, 'notconfigured');
  const rec = await page.evaluate(() => window.say('Hola uno.'));
  assert.equal(rec.start, 'browser'); assert.equal(rec.ended, true);
  await page.evaluate(() => window.say('Hola dos.'));
  assert.equal((await calls(page, 'invoke:mila-tts')).length, 1, 'la segunda frase ni siquiera intenta ElevenLabs');
  assert.deepEqual((await calls(page, 'browser')).map((c) => c.text), ['Hola uno.', 'Hola dos.']);
});

test('un fallo de red puntual usa la voz del navegador esta vez, pero la siguiente frase vuelve a intentar con ElevenLabs', { timeout: 60000 }, async (t) => {
  const { page } = await pagina(t, 'network');
  const rec = await page.evaluate(() => window.say('Primera.'));
  assert.equal(rec.start, 'browser');
  await page.evaluate(() => { window.__ttsMode = 'ok'; });
  const rec2 = await page.evaluate(() => window.say('Segunda.'));
  assert.equal(rec2.start, 'elevenlabs'); assert.equal((await calls(page, 'invoke:mila-tts')).length, 2);
});

test('cancelar corta el audio pendiente sin llamar a onend ni hablar con la voz del navegador; luego puede volver a hablar', { timeout: 60000 }, async (t) => {
  const { page } = await pagina(t, 'slow');
  const resultado = await page.evaluate(async () => {
    var rec = { start: null, ended: false };
    window.SmylMilaVoice.speak('Esto se corta.', { onstart: (p) => { rec.start = p; }, onend: () => { rec.ended = true; } });
    await new Promise((r) => setTimeout(r, 100)); window.SmylMilaVoice.cancel(); await new Promise((r) => setTimeout(r, 1800));
    return rec;
  });
  assert.equal(resultado.start, null); assert.equal(resultado.ended, false);
  assert.equal((await calls(page, 'browser')).length, 0);
  await page.evaluate(() => { window.__ttsMode = 'ok'; });
  const rec = await page.evaluate(() => window.say('Ahora sí.')); assert.equal(rec.start, 'elevenlabs');
});

test('otra frase interrumpe a la anterior: solo termina la última', { timeout: 60000 }, async (t) => {
  const { page } = await pagina(t, 'slow');
  const r = await page.evaluate(async () => {
    var a = { ended: false }, b = { ended: false, start: null };
    window.SmylMilaVoice.speak('Primera frase.', { onend: () => { a.ended = true; } });
    await new Promise((x) => setTimeout(x, 50)); window.__ttsMode = 'ok';
    window.SmylMilaVoice.speak('Segunda frase.', { onstart: (p) => { b.start = p; }, onend: () => { b.ended = true; } });
    await new Promise((x) => setTimeout(x, 2500)); return { a: a, b: b };
  });
  assert.equal(r.a.ended, false); assert.equal(r.b.start, 'elevenlabs'); assert.equal(r.b.ended, true);
});

test('al cerrar sesión se vacía la memoria de frases (pueden contener datos de pacientes) y se vuelve a intentar con ElevenLabs', { timeout: 60000 }, async (t) => {
  const { page } = await pagina(t, 'ok');
  await page.evaluate(() => window.say('Cita de prueba.')); await page.evaluate(() => window.say('Cita de prueba.'));
  assert.equal((await calls(page, 'invoke:mila-tts')).length, 1, 'la segunda salió de la memoria');
  await page.evaluate(() => window.__authCb('SIGNED_OUT'));
  assert.equal(await page.evaluate(() => window.SmylMilaVoice._state.cache.length), 0);
  await page.evaluate(() => window.say('Cita de prueba.'));
  assert.equal((await calls(page, 'invoke:mila-tts')).length, 2, 'tras cerrar sesión pide el audio de nuevo');
});
