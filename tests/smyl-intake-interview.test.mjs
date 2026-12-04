import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const page = read('entrevista-inicial.html');
const panel = read('smyl-interview-intake.js');
const app = read('app.html');
const sw = read('sw.js');

test('páginas y archivos nuevos tienen copia idéntica en mobile/www', () => {
  for (const f of ['entrevista-inicial.html', 'smyl-interview-intake.js', 'smyl-interview-intake.css', 'app.html', 'sw.js']) {
    assert.equal(read('mobile/www/' + f), read(f), f);
  }
});

test('entrevista-inicial: el token se lee solo del fragmento y se quita de la barra', () => {
  assert.match(page, /new URLSearchParams\(location\.hash\.replace\(\/\^#\/,''\)\)/);
  assert.match(page, /get\('t'\)/);
  assert.match(page, /history\.replaceState\(null,'',location\.pathname\+location\.search\)/);
  // el token nunca va a la URL de la petición, a query ni a almacenamiento
  assert.doesNotMatch(page, /location\.search\.[^;]*token|[?&]t=|[?&]token=/);
  assert.doesNotMatch(page, /localStorage/);
  const storeLines = page.split('\n').filter((l) => /sessionStorage\.setItem/.test(l)).join('\n');
  assert.doesNotMatch(storeLines, /token/i);
  assert.match(page, /fetch\(URL_FN,\{method:'POST'/);
  assert.match(page, /referrerPolicy:'no-referrer'/);
  assert.match(page, /name="referrer" content="no-referrer"/);
  assert.match(page, /name="robots" content="noindex,nofollow"/);
});

test('entrevista-inicial: ningún texto del servidor llega a innerHTML', () => {
  const lines = page.split('\n').filter((l) => /innerHTML|insertAdjacentHTML/.test(l));
  assert.ok(lines.length > 0);
  for (const l of lines) assert.doesNotMatch(l, /\b(p|data|res|e|x|err|st)\.(clinic|branch|message|error|contact|nombre)|paired|clinic_name|branch_name/, l);
  for (const field of ['clinic-title', 'welcome-text', 'welcome-expiry', 'error-msg', 'thanks-sub']) {
    assert.match(page, new RegExp("\\$\\('" + field + "'\\)\\.textContent"), field);
  }
  assert.match(page, /p\.textContent=t/); // el aviso se pinta por párrafos con textContent
});

test('entrevista-inicial: pasos, consentimiento con huella SHA-256 y contrato del servidor', () => {
  assert.match(page, /smyl-privacy-notice\.js\?v=3/);
  assert.match(page, /crypto\.subtle\.digest\('SHA-256'/);
  assert.match(page, /action:'consent',id:st\.id,device:st\.device,notice_version:st\.noticeVersion,notice_sha256:hex/);
  assert.match(page, /action:'pair',token:token/);
  assert.match(page, /action:'contact',id:st\.id,device:st\.device,contact:c/);
  assert.match(page, /action:'submit',id:st\.id,device:st\.device,answers:answers/);
  assert.match(page, /<input type="checkbox" id="notice-check">/);
  assert.match(page, /id="notice-go" disabled/);
  // reentrada: contacto o consentimiento ya hechos saltan pasos
  assert.match(page, /st\.contactDone=!!p\.contact;st\.consentDone=!!p\.consent/);
  // no afirma cumplimiento normativo
  assert.doesNotMatch(page, /cumple con|certificad|conforme a la NOM/i);
});

test('entrevista-inicial: mismas preguntas y misma forma de respuesta que el formulario de MILA móvil', () => {
  const phone = read('mila-movil.html');
  const claves = (src) => [...src.matchAll(/(?:name|data-yn|data-ynu|data-rows)="([a-z_]+)"/g)].map((m) => m[1]);
  const form = (src) => src.slice(src.indexOf('<form class="pv-form"'), src.indexOf('</form>', src.indexOf('<form class="pv-form"')));
  assert.deepEqual([...new Set(claves(form(page)))].sort(), [...new Set(claves(form(phone)))].sort());
  const keysOf = (src) => src.slice(src.indexOf('function collectAnswers()'), src.indexOf('async function sendForm') > 0 ? src.indexOf('async function sendForm') : src.indexOf('function sendForm')).match(/(?<=[{,]\s*)[a-z_]+(?=:)/g).sort();
  assert.deepEqual(keysOf(page), keysOf(phone));
  const lists = (src) => [src.match(/var FORM_ALERTS=.*/)[0], src.match(/var FORM_HABITS=.*/)[0]];
  assert.deepEqual(lists(page), lists(phone));
});

test('entrevista-inicial: accesibilidad básica', () => {
  assert.match(page, /<html lang="es">/);
  assert.match(page, /aria-live="polite"/);
  assert.match(page, /role="alert"/);
  assert.match(page, /:focus-visible\{outline:3px/);
  assert.match(page, /min-height:48px/);
  for (const id of ['c-nombre', 'c-apellido', 'c-telefono', 'c-email', 'c-fecha', 'c-genero']) assert.match(page, new RegExp('<label for="' + id + '"'));
});

test('panel: el enlace solo sale de la respuesta de create y nunca de la lista', () => {
  assert.match(panel, /action: 'create'/);
  assert.match(panel, /state\.created = \{ link: link/);
  assert.equal((panel.match(/\.link\b/g) || []).length, (panel.match(/c\.link/g) || []).length + (panel.match(/r\.link/g) || []).length);
  assert.doesNotMatch(panel, /it\.link|item\.link|items\[[^\]]*\]\.link/);
  assert.match(panel, /d\.addEventListener\('close', function \(\) \{ state\.created = null/);
  assert.match(panel, /se muestra una sola vez; vence en 7 días y solo sirve para una persona/);
  assert.doesNotMatch(panel, /localStorage|sessionStorage/);
  assert.doesNotMatch(panel, /innerHTML|insertAdjacentHTML|document\.write/);
  assert.match(panel, /Authorization: 'Bearer ' \+ token/);
  for (const s of ['Enviado', 'En curso', 'Respondida', 'Aceptada', 'Rechazada', 'Vencida', 'Revocada']) assert.ok(panel.includes("'" + s + "'"), s);
  assert.match(panel, /REVOCABLE = \{ sent: true, in_progress: true \}/);
  assert.match(panel, /window\.confirm\('¿Revocar este enlace\?/);
  assert.match(panel, /e\.status === 403/);
});

test('versiones: ?v= de app.html == sw.js y sufijo en CACHE_VERSION', () => {
  for (const f of ['smyl-interview-intake.js', 'smyl-interview-intake.css']) {
    const a = app.match(new RegExp(f.replace(/\./g, '\\.') + '\\?v=(\\d+)'));
    const s = sw.match(new RegExp('/camila/' + f.replace(/\./g, '\\.') + '\\?v=(\\d+)'));
    assert.ok(a && s, f);
    assert.equal(a[1], s[1], f);
  }
  assert.match(sw, /const CACHE_VERSION = '[^']*-denticion-avisos-v1-entrevista-inicial-v1(?:-[a-z0-9]+)*';/);
  assert.match(app, /id="nav-intake-interview"/);
  // la página pública no se precachea ni lleva ?v= (como mila-movil.html)
  assert.doesNotMatch(sw, /camila\/entrevista-inicial/);
  assert.doesNotMatch(app, /entrevista-inicial\.html\?v=/);
});
