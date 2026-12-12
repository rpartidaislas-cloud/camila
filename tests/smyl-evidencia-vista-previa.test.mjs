// «Agregar evidencia»: miniatura por imagen elegida y tipo de radiografía en botones (chips).
// Ejecuta el código REAL en jsdom (SMYL_JSDOM_DIR = carpeta con node_modules/jsdom; sin él se omiten las pruebas de pantalla).
// SMYL_MUTATE=<nombre> rompe el código en memoria; la prueba debe caer.
// Mutaciones: sin_revocar | alt_innerhtml | chip_sin_subtype | sin_panoramica | miniatura_en_pdf
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
let JSDOM = null;
try { ({ JSDOM } = require(require.resolve('jsdom', { paths: [...(process.env.SMYL_JSDOM_DIR ? [resolve(process.env.SMYL_JSDOM_DIR)] : []), resolve('.')] }))); } catch { /* sin jsdom */ }
const skip = JSDOM ? false : 'Define SMYL_JSDOM_DIR (carpeta con node_modules/jsdom) para ejecutar la pantalla.';

const MUTATE = process.env.SMYL_MUTATE || '';
const MUTATIONS = {
  sin_revocar: ["      (this.previewUrls || []).forEach(url => {", "      (this.previewUrls || []).slice(0, 0).forEach(url => {"],
  alt_innerhtml: ["image.alt = `Vista previa de ${entry.file.name || 'archivo'}`;", "thumb.innerHTML = `<img alt=\"Vista previa de ${entry.file.name}\">`;"],
  chip_sin_subtype: ["            entry.subtype = id; entry.auto = false;", "            entry.auto = false;"],
  sin_panoramica: ["image.naturalWidth / image.naturalHeight > 1.8", "image.naturalWidth / image.naturalHeight > 1e9"],
  miniatura_en_pdf: ["if (entry.file.type?.startsWith('image/') && global.URL?.createObjectURL)", "if (global.URL?.createObjectURL)"]
};
if (MUTATE) assert.ok(MUTATIONS[MUTATE], 'mutación desconocida: ' + MUTATE);
const read = (f) => {
  let s = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  if (MUTATE && f === 'smyl-evidence-center.js') {
    const [a, b] = MUTATIONS[MUTATE];
    assert.ok(s.includes(a), 'mutación no aplicable: ' + MUTATE);
    s = s.replace(a, b);
  }
  return s;
};

// Centro montado en jsdom, con URL.createObjectURL/revokeObjectURL falsos que cuentan.
function centro(t, { ancha = false } = {}) {
  const d = new JSDOM('<!doctype html><body></body>', { url: 'https://example.test/', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = d.window; t.after(() => w.close());
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new w.Event('close')); };
  const created = [], revoked = [];
  let n = 0;
  w.URL.createObjectURL = (file) => { const u = `blob:sintetico/${++n}`; created.push({ u, file }); return u; };
  w.URL.revokeObjectURL = (u) => { revoked.push(u); };
  // jsdom no decodifica imágenes: las dimensiones se declaran para probar la propuesta de panorámica.
  Object.defineProperty(w.HTMLImageElement.prototype, 'naturalWidth', { get: () => (ancha ? 2400 : 800) });
  Object.defineProperty(w.HTMLImageElement.prototype, 'naturalHeight', { get: () => 1000 });
  w.eval(read('smyl-evidence-center.js'));
  const root = w.document.createElement('div'); w.document.body.append(root);
  const payloads = [];
  const c = w.SmylEvidenceCenter.mount(root, { onCreate: async (p) => { payloads.push(p); } });
  const file = (name, type, size = 1200) => new w.File([new Uint8Array(size)], name, { type, lastModified: 1 });
  return { w, c, created, revoked, payloads, file, q: (s) => c.dialog.querySelector(s), qa: (s) => [...c.dialog.querySelectorAll(s)] };
}
const cargar = (w, c, files) => { c.addFiles(files, c.dialog.querySelector('.sec-inline-error')); c.dialog.querySelectorAll('img').forEach((i) => i.dispatchEvent(new w.Event('load'))); };

test('cada imagen muestra su miniatura; el PDF solo la etiqueta «PDF» y no crea URL', { skip }, (t) => {
  const { w, c, created, file, qa } = centro(t);
  c.openAdd('document');
  const foto = file('a.jpg', 'image/jpeg'), pdf = file('informe.pdf', 'application/pdf'), png = file('b.png', 'image/png');
  cargar(w, c, [foto, pdf, png]);
  const items = qa('.sec-quick-file');
  assert.equal(items.length, 3);
  assert.equal(items[0].querySelectorAll('.sec-quick-thumb img').length, 1);
  assert.equal(items[1].querySelectorAll('img').length, 0);
  assert.equal(items[1].querySelector('.sec-quick-thumb').textContent, 'PDF');
  assert.equal(items[2].querySelectorAll('.sec-quick-thumb img').length, 1);
  assert.equal(created.length, 2, 'solo las imágenes crean URL');
  assert.deepEqual(created.map((x) => x.file), [foto, png]);
  assert.equal(items[0].querySelector('img').getAttribute('src'), created[0].u);
  assert.equal(items[0].querySelector('img').alt, 'Vista previa de a.jpg');
});

test('el nombre del archivo es texto: no crea elementos ni ejecuta nada', { skip }, (t) => {
  const { w, c, file, qa } = centro(t);
  c.openAdd('photograph');
  const malo = '<img src=x onerror="window.__xss=1">.jpg';
  cargar(w, c, [file(malo, 'image/jpeg')]);
  assert.equal(qa('img').length, 1, 'solo la miniatura');
  assert.equal(qa('img')[0].alt, `Vista previa de ${malo}`);
  assert.equal(w.__xss, undefined);
});

test('se revocan las URL al quitar, al re-renderizar y al cerrar (sin fugas)', { skip }, (t) => {
  const { w, c, created, revoked, file, qa, q } = centro(t);
  c.openAdd('photograph');
  cargar(w, c, [file('a.jpg', 'image/jpeg'), file('b.jpg', 'image/jpeg')]);
  assert.equal(created.length, 2);
  assert.equal(revoked.length, 0);
  // Quitar: lo viejo se revoca y solo queda viva la del archivo que sigue.
  qa('.sec-quick-remove')[0].click();
  assert.equal(created.length, 3, 'se re-crea la miniatura del que queda');
  assert.deepEqual(revoked.slice(0, 2), [created[0].u, created[1].u]);
  assert.equal(qa('.sec-quick-file').length, 1);
  // Re-render por cambio de tipo de archivo.
  const vivas = () => created.map((x) => x.u).filter((u) => !revoked.includes(u));
  assert.equal(vivas().length, 1);
  q('.sec-seg-option[data-modality="document"]').click();
  assert.equal(vivas().length, 0, 'cambiar de tipo suelta todo');
  cargar(w, c, [file('c.png', 'image/png')]);
  assert.equal(vivas().length, 1);
  c.closeAdd();
  assert.equal(vivas().length, 0, 'cerrar suelta todo');
  assert.equal(new Set(revoked).size, revoked.length, 'ninguna se revoca dos veces');
});

test('al guardar con éxito también se revoca todo', { skip }, async (t) => {
  const { w, c, created, revoked, file, q } = centro(t);
  c.openAdd('photograph');
  cargar(w, c, [file('a.jpg', 'image/jpeg')]);
  await c.submitQuick(q('form'), q('.sec-inline-error'));
  assert.equal(created.map((x) => x.u).filter((u) => !revoked.includes(u)).length, 0);
});

test('Radiografía: tres botones en orden, panorámica propuesta en imagen ancha y aria-checked correcto', { skip }, (t) => {
  const { w, c, file, qa, q } = centro(t, { ancha: true });
  c.openAdd('radiograph_2d');
  cargar(w, c, [file('pano.jpg', 'image/jpeg')]);
  assert.equal(q('select.sec-quick-type'), null, 'ya no hay select de tipo en radiografía');
  const grupo = q('[role=radiogroup]');
  assert.ok(grupo);
  const chips = qa('[role=radio]');
  assert.deepEqual(chips.map((x) => x.textContent), ['Periapical', 'Aleta de mordida', 'Panorámica']);
  assert.deepEqual(chips.map((x) => x.getAttribute('aria-checked')), ['false', 'false', 'true']);
  assert.deepEqual(chips.map((x) => x.tabIndex), [-1, -1, 0]);
  assert.ok(chips.every((x) => x.type === 'button'));
});

test('Radiografía: una imagen normal queda en periapical; elegir otra cambia el subtype del payload y el archivo es el mismo objeto', { skip }, async (t) => {
  const { w, c, payloads, file, qa, q } = centro(t);
  c.openAdd('radiograph_2d');
  const f = file('rx.png', 'image/png');
  cargar(w, c, [f]);
  assert.deepEqual(qa('[role=radio]').map((x) => x.getAttribute('aria-checked')), ['true', 'false', 'false']);
  qa('[role=radio]')[1].click();
  assert.deepEqual(qa('[role=radio]').map((x) => x.getAttribute('aria-checked')), ['false', 'true', 'false']);
  await c.submitQuick(q('form'), q('.sec-inline-error'));
  assert.equal(payloads.length, 1);
  assert.equal(payloads[0].subtype, 'bitewing');
  assert.equal(payloads[0].modality, 'radiograph_2d');
  assert.strictEqual(payloads[0].file, f, 'el original se guarda tal cual, sin transcodificar');
  assert.equal(payloads[0].file.type, 'image/png');
});

test('Radiografía: las flechas mueven la selección entre botones', { skip }, async (t) => {
  const { w, c, payloads, file, qa, q } = centro(t);
  c.openAdd('radiograph_2d');
  cargar(w, c, [file('rx.jpg', 'image/jpeg')]);
  const key = (el, k) => el.dispatchEvent(new w.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  key(qa('[role=radio]')[0], 'ArrowRight');
  assert.equal(qa('[role=radio]')[1].getAttribute('aria-checked'), 'true');
  key(qa('[role=radio]')[1], 'ArrowRight');
  key(qa('[role=radio]')[2], 'ArrowRight');
  assert.equal(qa('[role=radio]')[0].getAttribute('aria-checked'), 'true', 'da la vuelta');
  key(qa('[role=radio]')[0], 'ArrowLeft');
  await c.submitQuick(q('form'), q('.sec-inline-error'));
  assert.equal(payloads[0].subtype, 'panoramic');
});

test('Fotografías y Documento conservan el select de tipo', { skip }, (t) => {
  const { w, c, file, q } = centro(t);
  c.openAdd('photograph');
  cargar(w, c, [file('a.jpg', 'image/jpeg')]);
  assert.ok(q('select.sec-quick-type'));
  assert.equal(q('[role=radiogroup]'), null);
  c.openAdd('document');
  cargar(w, c, [file('a.pdf', 'application/pdf')]);
  assert.ok(q('select.sec-quick-type'));
});

test('«Tomar foto», «Piezas FDI» y la línea de paciente siguen', { skip }, (t) => {
  const { c, q } = centro(t);
  c.openAdd('radiograph_2d', { patientName: 'Paciente Sintético', tooth: '36' });
  assert.equal(q('.sec-drop-camera').textContent, 'Tomar foto');
  assert.equal(q('input[name=teeth]').value, '36');
  assert.equal(q('.sec-dialog-patient').textContent, 'Paciente: Paciente Sintético');
});

test('CSS: miniatura fija de 72 px (también en móvil) y botones de al menos 44 px', () => {
  const css = readFileSync(new URL('../smyl-evidence-center.css', import.meta.url), 'utf8');
  assert.match(css, /\.sec-quick-thumb\{[^}]*width:72px;height:72px/);
  assert.match(css, /@media \(max-width:640px\)\{[\s\S]*\.sec-quick-thumb\{width:72px;height:72px\}/);
  assert.match(css, /\.sec-quick-radio\{min-height:44px/);
  assert.match(css, /\.sec-quick-thumb img\{[^}]*object-fit:cover/);
});
