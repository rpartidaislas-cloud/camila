// Medicamentos etapa 2b: pantalla pública (foto de la caja o la receta) y bandeja de la clínica, con datos sintéticos, en jsdom.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webcrypto, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
let JSDOM = null, VirtualConsole = null;
try { ({ JSDOM, VirtualConsole } = require(require.resolve('jsdom', { paths: [...(process.env.SMYL_JSDOM_DIR ? [resolve(process.env.SMYL_JSDOM_DIR)] : []), resolve('.')] }))); } catch { /* sin jsdom */ }
const pantalla = { skip: JSDOM ? false : 'Define SMYL_JSDOM_DIR (carpeta con node_modules/jsdom) para ejecutar la pantalla.' };
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const page = read('entrevista-inicial.html');
const inbox = read('smyl-interview-intake.js');
const ID = '3f2b8f0e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- contrato estático
test('estático: copias idénticas en mobile/www, versión v19 y sufijo de caché, ES5 y sin innerHTML en el bloque de fotos', () => {
  for (const f of ['entrevista-inicial.html', 'smyl-interview-intake.js', 'smyl-interview-intake.css', 'app.html', 'sw.js']) assert.equal(read('mobile/www/' + f), read(f), f);
  assert.match(read('app.html'), /smyl-interview-intake\.js\?v=19/);
  assert.match(read('app.html'), /smyl-interview-intake\.css\?v=6/);
  assert.match(read('sw.js'), /smyl-interview-intake\.js\?v=19/);
  assert.match(read('sw.js'), /smyl-interview-intake\.css\?v=6/);
  assert.match(read('sw.js').split('\n')[2], /-medicamentos-foto-v1';$/);
  const block = page.slice(page.indexOf('// ---- fotos de la caja o la receta'), page.indexOf('function openForm()'));
  assert.ok(block.length > 1500);
  assert.doesNotMatch(block, /=>|\?\.|\?\?|\.\.\.|innerHTML|\blet\b|\bconst\b/);
  assert.match(page, /<input type="file" id="med-photo-input" accept="image\/\*" capture="environment" hidden>/);
  assert.match(page, /Opcional\. Solo la verá el equipo de la clínica\. No se guarda en su expediente; se borra después de que la clínica termine de revisar sus respuestas\./);
  assert.match(page, /Tomar o elegir foto de la caja o la receta/);
  const bandeja = inbox.slice(inbox.indexOf('function loadPhotos'), inbox.indexOf('function focusDetail'));
  assert.doesNotMatch(bandeja, /innerHTML/);
  assert.match(bandeja, /rel = 'noopener'/);
});

// ---------------------------------------------------------------- página pública
function pagina(t, { list = [], photoError = null } = {}) {
  let html = page.replace('<script src="smyl-privacy-notice.js?v=3"></script>', () => '<script>' + read('smyl-privacy-notice.js') + '</script>').replace('<script src="smyl-mila-rt-voice.js?v=4"></script>', '');
  const sent = [], canvas = { widths: [], qualities: [] };
  const device = randomBytes(32).toString('base64url');
  let seq = 0;
  const vc = new VirtualConsole(); vc.on('jsdomError', (e) => { console.error('JSDOMERR', e.message); });
  const dom = new JSDOM(html, {
    virtualConsole: vc, url: 'https://example.test/entrevista-inicial.html#t=' + 'a'.repeat(43), runScripts: 'dangerously', pretendToBeVisual: true,
    beforeParse(w) {
      w.scrollTo = () => {}; w.Element.prototype.scrollIntoView = () => {};
      Object.defineProperty(w, 'crypto', { value: webcrypto, configurable: true });
      w.TextEncoder = TextEncoder;
      // Canvas e imagen sintéticos: foto de 4000x3000; el JPEG pesa 2 MB con calidad ≥ 0.7 y 1000 bytes con menos.
      w.Image = class { set src(v) { this._s = v; setTimeout(() => this.onload && this.onload(), 0); } get src() { return this._s; } get naturalWidth() { return 4000; } get naturalHeight() { return 3000; } };
      w.HTMLCanvasElement.prototype.getContext = function () { return { fillRect() {}, drawImage() {}, fillStyle: '' }; };
      w.HTMLCanvasElement.prototype.toBlob = function (cb, type, q) {
        canvas.widths.push(this.width); canvas.qualities.push(q);
        const bytes = new Uint8Array(q >= 0.7 ? 2 * 1024 * 1024 : 1000); bytes[0] = 0xff; bytes[1] = 0xd8;
        setTimeout(() => cb(new w.Blob([bytes], { type })), 0);
      };
      w.fetch = async (url, init) => {
        const b = JSON.parse(init.body); sent.push(b);
        let out = { ok: true }, status = 200;
        if (b.action === 'pair') out = { ok: true, id: ID, device, clinic_name: 'Clínica de prueba', branch_name: '', status: 'sent', expires_at: '2027-01-01T00:00:00Z', notice_version: 'smyl-integral-2026-11-v3', contact: null, consent: false, voice: { available: false } };
        else if (b.action === 'photo') { if (photoError) { out = { ok: false, error: photoError }; status = 400; } else out = { ok: true, photo_id: '00000000-0000-4000-8000-' + String(++seq).padStart(12, '0') }; }
        else if (b.action === 'photo_list') out = { ok: true, photos: list };
        return { ok: status < 400, status, json: async () => out };
      };
    },
  });
  t.after(() => dom.window.close());
  const w = dom.window, d = w.document, $ = (id) => d.getElementById(id);
  const until = async (fn, what) => { for (let i = 0; i < 300; i++) { if (fn()) return; await sleep(5); } throw new Error('no llegó: ' + what); };
  const visible = () => [...d.querySelectorAll('main > section')].filter((s) => !s.hidden).map((s) => s.id);
  const fire = (el, type = 'change') => el.dispatchEvent(new w.Event(type, { bubbles: true, cancelable: true }));
  const radio = (name, value) => { const el = d.querySelector(`#pv-form-el [name="${name}"][value="${value}"]`); el.checked = true; fire(el); };
  const pick = (name = 'caja.jpg') => { const input = $('med-photo-input'); Object.defineProperty(input, 'files', { value: [new w.File([new Uint8Array([1, 2, 3])], name, { type: 'image/jpeg' })], configurable: true }); fire(input); };
  const items = () => [...d.querySelectorAll('#med-photo-list li')].map((li) => li.textContent);
  return { w, d, $, sent, canvas, until, visible, fire, radio, pick, items };
}
async function alFormulario(p) {
  await p.until(() => p.visible().join() === 'v-welcome', 'bienvenida');
  p.$('welcome-go').click(); p.$('who-self').click();
  p.$('notice-check').checked = true; p.fire(p.$('notice-check'));
  p.$('notice-go').click();
  await p.until(() => p.visible().join() === 'v-contact', 'datos');
  p.$('c-nombre').value = 'Marisol'; p.$('c-telefono').value = '55 1234 5678';
  p.$('contact-form').dispatchEvent(new p.w.Event('submit', { cancelable: true }));
  await p.until(() => p.visible().join() === 'v-form', 'formulario');
  const f = p.$('pv-form-el');
  for (const n of ['reason', 'notes']) if (!f[n]) Object.defineProperty(f, n, { value: f.querySelector(`[name="${n}"]`) });
  p.radio('allergies_status', 'no');
}
const enviar = async (p) => { p.$('pv-form-el').dispatchEvent(new p.w.Event('submit', { cancelable: true })); await p.until(() => p.sent.some((b) => b.action === 'submit') || !p.$('form-error').hidden, 'envío'); };

test('página: el botón de foto solo aparece con medicamentos = Sí y trae el texto de privacidad', pantalla, async (t) => {
  const p = pagina(t); await alFormulario(p);
  assert.equal(p.$('med-photos').hidden, true);
  p.radio('medications_status', 'yes');
  assert.equal(p.$('med-photos').hidden, false);
  assert.equal(p.$('med-photo-btn').textContent, 'Tomar o elegir foto de la caja o la receta');
  assert.equal(p.$('med-photo-input').accept, 'image/*'); assert.equal(p.$('med-photo-input').getAttribute('capture'), 'environment');
  assert.match(p.$('med-photos').textContent, /Opcional\. Solo la verá el equipo de la clínica\. No se guarda en su expediente; se borra después de que la clínica termine de revisar sus respuestas\./);
  p.radio('medications_status', 'no'); assert.equal(p.$('med-photos').hidden, true);
  p.radio('medications_status', 'unknown'); assert.equal(p.$('med-photos').hidden, true);
  assert.equal(p.sent.filter((b) => b.action === 'photo').length, 0);
});

test('página: re-codifica con canvas (≤ 1600 px, baja la calidad si pesa), sube y muestra «Foto 1 · Quitar»; quitar llama photo_remove', pantalla, async (t) => {
  const p = pagina(t); await alFormulario(p);
  p.radio('medications_status', 'yes');
  p.pick();
  await p.until(() => p.items().length === 1, 'foto 1');
  assert.deepEqual(p.items(), ['Foto 1 · Quitar']);
  assert.deepEqual(p.canvas.widths, [1600, 1600]);
  assert.deepEqual(p.canvas.qualities, [0.8, 0.65], 'si pasa de 1.9 MB baja la calidad');
  const up = p.sent.find((b) => b.action === 'photo');
  assert.equal(up.id, ID); assert.ok(up.device);
  assert.equal(Buffer.from(up.image, 'base64').length, 1000);
  assert.deepEqual(Object.keys(up).sort(), ['action', 'device', 'id', 'image']);
  p.pick('otra.jpg'); await p.until(() => p.items().length === 2, 'foto 2');
  assert.deepEqual(p.items(), ['Foto 1 · Quitar', 'Foto 2 · Quitar']);
  p.d.querySelector('#med-photo-list li button').click();
  await p.until(() => p.items().length === 1, 'quitada');
  const rm = p.sent.find((b) => b.action === 'photo_remove');
  assert.equal(rm.photo_id, '00000000-0000-4000-8000-000000000001');
  assert.deepEqual(p.items(), ['Foto 1 · Quitar'], 'se renumera');
});

test('página: tope de 4 fotos; el botón se apaga y una quinta no se envía', pantalla, async (t) => {
  const p = pagina(t); await alFormulario(p);
  p.radio('medications_status', 'yes');
  for (let i = 1; i <= 4; i++) { p.pick(); await p.until(() => p.items().length === i, 'foto ' + i); }
  assert.equal(p.$('med-photo-btn').disabled, true);
  p.pick(); await sleep(60);
  assert.equal(p.sent.filter((b) => b.action === 'photo').length, 4);
  assert.equal(p.items().length, 4);
});

test('página: al volver muestra las fotos ya enviadas (sin miniatura) y un error del servidor se pinta como texto', pantalla, async (t) => {
  const p = pagina(t, { list: [{ id: '00000000-0000-4000-8000-0000000000aa' }, { id: '00000000-0000-4000-8000-0000000000bb' }], photoError: 'No sirve <b>esta</b> foto' }); await alFormulario(p);
  p.radio('medications_status', 'yes');
  await p.until(() => p.items().length === 2, 'lista');
  assert.deepEqual(p.items(), ['Foto 1 · Quitar', 'Foto 2 · Quitar']);
  assert.equal(p.d.querySelectorAll('#med-photo-list img').length, 0);
  assert.equal(p.sent.filter((b) => b.action === 'photo_list').length, 1);
  p.pick();
  await p.until(() => !p.$('med-photo-error').hidden, 'error');
  assert.equal(p.$('med-photo-error').textContent, 'No sirve <b>esta</b> foto');
  assert.equal(p.$('med-photo-error').querySelector('b'), null);
  assert.equal(p.items().length, 2);
});

test('página: las fotos son opcionales (enviar sin fotos funciona) y, si cambia a «No», se quitan antes de enviar', pantalla, async (t) => {
  const sin = pagina(t); await alFormulario(sin);
  sin.radio('medications_status', 'no');
  await enviar(sin);
  assert.ok(sin.sent.some((b) => b.action === 'submit'));
  assert.equal(sin.sent.filter((b) => b.action.startsWith('photo')).length, 0);
  const p = pagina(t); await alFormulario(p);
  p.radio('medications_status', 'yes');
  p.pick(); await p.until(() => p.items().length === 1, 'foto');
  p.radio('medications_status', 'no');
  await enviar(p);
  const acts = p.sent.map((b) => b.action);
  assert.ok(acts.indexOf('photo_remove') > acts.indexOf('photo') && acts.indexOf('photo_remove') < acts.indexOf('submit'), acts.join());
});

// ---------------------------------------------------------------- bandeja de la clínica
async function bandeja(t, photosRpc, { sign } = {}) {
  const vc = new VirtualConsole(); vc.on('jsdomError', (e) => { console.error('JSDOMERR', e.message); });
  const dom = new JSDOM('<body><div class="layout is-visible"></div></body>', { virtualConsole: vc, url: 'https://example.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  t.after(() => dom.window.close());
  const w = dom.window, d = w.document;
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new w.Event('close')); };
  const calls = [], signed = [];
  w.SUPA_URL = 'https://x.example.test'; w.SUPA_KEY = 'k'; w.tenantId = 'T';
  w.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true, items: [{ id: ID, status: 'submitted', contact_name: 'Persona de Prueba', branch_name: 'Centro', submitted_at: '2026-12-10T12:00:00Z' }] }) });
  w.sb = {
    auth: { getSession: async () => ({ data: { session: { access_token: 'token-de-prueba' } } }) },
    rpc: async (name, args) => {
      calls.push(name);
      if (name === 'smyl_interview_intake_get') return { data: { ok: true, id: ID, status: 'submitted', contact: { nombre: 'Persona', apellido: 'de Prueba', telefono: '+52 55 0000 0000' }, answers: { document: {}, coverage: {} }, answers_hidden: false, branch_name: 'Centro' } };
      if (name === 'smyl_interview_intake_photos') return photosRpc(args);
      return { data: [] };
    },
    storage: { from: (bucket) => ({ createSignedUrl: async (path, secs) => { signed.push([bucket, path, secs]); return sign ? sign(path) : { data: { signedUrl: 'https://x.example.test/sign/' + path + '?token=t' } }; } }) },
  };
  w.eval(inbox);
  assert.equal(w.SmylIntakeInterview.open({ tab: 'review' }), true);
  const until = async (fn, what) => { for (let i = 0; i < 300; i++) { if (fn()) return; await sleep(5); } throw new Error('no llegó: ' + what); };
  await until(() => d.querySelector('.ii-review'), 'lista');
  d.querySelector('.ii-review').click();
  await until(() => d.querySelector('.ii-detail h4'), 'detalle');
  return { w, d, calls, signed, until };
}

test('bandeja: miniaturas con URL firmada de 10 minutos que abren en pestaña nueva con rel noopener', pantalla, async (t) => {
  const paths = [`T/${ID}/p1.jpg`, `T/${ID}/p2.jpg`];
  const b = await bandeja(t, () => ({ data: { ok: true, photos_hidden: false, photos: paths.map((path, i) => ({ id: 'p' + i, path, created_at: '2026-12-10T12:00:00Z' })) } }));
  await b.until(() => b.d.querySelectorAll('.ii-photos img').length === 2, 'miniaturas');
  assert.match(b.d.querySelector('.ii-photos h4').textContent, /^Fotos de la caja o la receta \(enviadas por la persona; SMYL no las lee; se borran al guardar la historia o descartar la entrevista\)$/);
  assert.deepEqual(b.signed, paths.map((p) => ['smyl-intake-photos', p, 600]));
  const links = [...b.d.querySelectorAll('.ii-photos a')];
  assert.equal(links.length, 2);
  for (const a of links) { assert.equal(a.target, '_blank'); assert.equal(a.rel, 'noopener'); assert.match(a.href, /^https:\/\/x\.example\.test\/sign\//); assert.equal(a.querySelector('img').src, a.href); }
  assert.ok(b.calls.includes('smyl_interview_intake_photos'));
});

test('bandeja: «Sin acceso» cuando la base oculta las fotos; la foto con firma fallida dice que no se pudo cargar', pantalla, async (t) => {
  const h = await bandeja(t, () => ({ data: { ok: true, photos: null, photos_hidden: true } }));
  await h.until(() => h.d.querySelector('.ii-photos'), 'bloque');
  assert.equal(h.d.querySelector('.ii-photos p').textContent, 'Sin acceso. Tu rol no permite ver las fotos de medicamentos.');
  assert.equal(h.d.querySelectorAll('.ii-photos img').length, 0);
  assert.equal(h.signed.length, 0);
  const f = await bandeja(t, () => ({ data: { ok: true, photos_hidden: false, photos: [{ id: 'a', path: 'T/x/a.jpg' }, { id: 'b', path: 'T/x/b.jpg' }] } }), { sign: (path) => (path.endsWith('a.jpg') ? { error: { message: 'x' } } : { data: { signedUrl: 'https://x.example.test/ok' } }) });
  await f.until(() => f.d.querySelectorAll('.ii-photos img').length === 1 && /No se pudo cargar la foto\./.test(f.d.querySelector('.ii-photos').textContent), 'una falla');
  assert.equal(f.d.querySelectorAll('.ii-photos p').length, 1);
});

test('bandeja: si la función no existe (migración sin aplicar) o no hay fotos, no se muestra nada y la entrevista se ve', pantalla, async (t) => {
  for (const r of [{ error: { code: 'PGRST202', message: 'x' } }, { error: { code: '42883', message: 'x' } }, { data: { ok: true, photos: [], photos_hidden: false } }, { data: { ok: true, photos: [] } }]) {
    const b = await bandeja(t, () => r);
    await b.until(() => b.calls.includes('smyl_interview_intake_photos'), 'consulta'); await sleep(30);
    assert.equal(b.d.querySelector('.ii-photos'), null, JSON.stringify(r));
    assert.ok(b.d.querySelector('[data-ii-accept]'), 'el detalle sigue completo');
  }
  const caida = await bandeja(t, () => Promise.reject(new Error('red')));
  await caida.until(() => caida.d.querySelector('.ii-photos'), 'error');
  assert.equal(caida.d.querySelector('.ii-photos p').textContent, 'No se pudieron cargar las fotos.');
  assert.ok(caida.d.querySelector('[data-ii-accept]'));
});
