// Simulador · fase 5 — tres pasos (Foto · ¿Qué quieres ver? · Resultado), modo «solo aclarar», tonos simples, lenguaje, marca y compartir.
// Sin red ni navegador: módulos puros + lectura de código fuente + el clasificador de errores real extraído de la página.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const html = read('simulacion-rapida.html');
const studio = read('smyl-studio.js');
const sw = read('sw.js');
let JSDOM;
try { ({ JSDOM } = require(require.resolve('jsdom', { paths: [...(process.env.SMYL_JSDOM_DIR ? [resolve(process.env.SMYL_JSDOM_DIR)] : []), resolve('.')] }))); } catch { /* sin jsdom: se omite la prueba del diálogo */ }

function loadBrowserGlobals(...files) {
  const ctx = { console };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of files) vm.runInContext(read(f), ctx, { filename: f });
  return ctx;
}
const run = (ctx, code) => vm.runInContext(code, ctx);

// ── 1. Modo whitening ──────────────────────────────────────────────────────────────────────────────────────────────────────────
test('whitening: normalize, label, change de color y los otros modos siguen igual', () => {
  const ctx = loadBrowserGlobals('smile-modes.js');
  const M = ctx.SmylSmileModes;
  assert.equal(M.normalize({ mode: 'whitening' }).mode, 'whitening');
  for (const mode of ['veneers', 'alignment', 'combined']) assert.equal(M.normalize({ mode }).mode, mode);
  assert.equal(M.normalize({ mode: 'otro' }).mode, 'veneers');
  assert.equal(M.normalize({}).arch, 'upper');
  assert.match(M.label({ mode: 'whitening', arch: 'upper' }), /^Aclarar el color · Dientes de arriba$/);
  assert.equal(M.whitening({ mode: 'whitening' }), true);
  assert.equal(M.alignment({ mode: 'whitening' }), false);
  // alineación y etapa de acabado no se activan con whitening
  assert.equal(M.changesColor({ mode: 'whitening' }), true);
  assert.equal(M.changesColor({ mode: 'veneers' }), true);
  assert.equal(M.changesColor({ mode: 'combined' }), true);
  assert.equal(M.changesColor({ mode: 'alignment' }), false);
});

test('whitening: el prompt solo cambia el color y prohíbe forma, posición, encía, aparato y número de dientes', () => {
  const ctx = loadBrowserGlobals('smile-modes.js', 'visual-simulation.js');
  const prompt = ctx.SmylVisualSimulation.prompt({ mode: 'whitening', arch: 'upper', shade: 'A1', shadeGuide: 'classical', instructions: '' });
  assert.match(prompt, /TOOTH WHITENING ONLY/);
  assert.match(prompt, /SCOPE:[\s\S]*ALLOWED:[\s\S]*FORBIDDEN:[\s\S]*CHECK BEFORE OUTPUT:/, 'alcance → permitido → prohibido → comprobación');
  for (const word of ['shape', 'position', 'gingiva', 'lips', 'orthodontic appliance', 'cracks', 'missing teeth', 'tooth count']) assert.ok(prompt.includes(word), word);
  assert.match(prompt, /TARGET SHADE — REQUIRED: approximate VITA Classical A1/);
  assert.match(prompt, /REMOVE ORTHODONTIC APPLIANCE/, 'conserva la excepción para quitar aparato');
  // no hereda el contrato de carillas ni de alineación
  assert.doesNotMatch(prompt, /FINISHED PORCELAIN|CONTACT CLOSURE|VENEER MORPHOLOGY|WHOLE-CROWN|COMPLETE NATURAL ALIGNMENT/);
  // 0M1 («Muy blanco») existe en el catálogo del motor y se usa como VITA Bleached
  const bleached = ctx.SmylVisualSimulation.prompt({ mode: 'whitening', arch: 'both', shade: '0M1', shadeGuide: 'bleached' });
  assert.match(bleached, /VITA Bleached Shades \/ Bleachedguide 3D-MASTER 0M1/);
  assert.match(bleached, /upper and lower|both arches/i);
  // los otros modos no cambiaron
  assert.match(ctx.SmylVisualSimulation.prompt({ mode: 'veneers', arch: 'upper', shade: 'A1' }), /FINISHED PORCELAIN VENEERS/);
  assert.match(ctx.SmylVisualSimulation.prompt({ mode: 'alignment', arch: 'upper', alignmentStyle: 'complete' }), /COMPLETE NATURAL ALIGNMENT/);
});

test('whitening: el verificador, la regla de aparato y el objetivo declarado lo admiten', () => {
  const rules = require('../smyl-case-rules.js');
  const results = require('../smyl-result-rules.js');
  assert.equal(results.objectiveFor({ mode: 'whitening' }), 'whitening');
  assert.equal(results.objectiveFor({ mode: 'whitening', stage: 'finishing' }), 'whitening');
  assert.equal(results.objectiveFor({ mode: 'combined' }), 'combined');
  const analysis = {
    photo: { usable: 'yes', problem: 'none', confidence: 0.95 }, upper_front_teeth_visible: { count: 6, confidence: 0.9 },
    orthodontic_appliance: { state: 'detected', confidence: 0.9, type: 'brackets_metal' },
    spaces_or_possible_missing: { state: 'not_observed', confidence: 0.9 }, single_dark_tooth: { state: 'not_observed', confidence: 0.9 }, possible_restorations: { state: 'not_observed', confidence: 0.9 },
    gum_appearance_concern: { state: 'not_observed', confidence: 0.9 }, possible_child_dentition: { state: 'not_observed', confidence: 0.9 }, crowding: { state: 'not_observed', confidence: 0.9, level: 'none' },
  };
  const whitening = rules.decide(analysis, 'whitening');
  assert.deepEqual(whitening.applianceOption, { type: 'brackets_metal', defaultOn: false }, 'visible pero desactivada por defecto');
  assert.match(whitening.promptFacts[0], /keep it exactly as photographed/);
  assert.equal(rules.decide(analysis, 'veneers').applianceOption.defaultOn, true);
  assert.equal(rules.decide(analysis, 'combined').applianceOption.defaultOn, true);
  // si la persona lo activa, se quita igual
  assert.match(rules.decide(analysis, 'whitening', { removeAppliance: true }).promptFacts[0], /REMOVE ORTHODONTIC APPLIANCE/);
  assert.ok(rules.OBJECTIVES.includes('whitening'));
});

test('whitening: desde la fase 6 el caso se guarda como mode whitening; el mapeo antiguo solo sirve de reintento (ver simulator-phase6-case-mode)', () => {
  const src = read('smyl-case-model.js');
  assert.match(src, /settings: \{ mode: design\.mode, arch/);
  assert.match(src, /alignmentStyle: design\.mode === 'whitening' \? 'whitening'/);
  assert.match(src, /function legacyDocument\(doc\)/);
});

// ── 2. Tonos simples ───────────────────────────────────────────────────────────────────────────────────────────────────────────
test('tonos simples: una sola constante editable; Natural → A2, Blanco → A1, Muy blanco → 0M1, y los tres existen en el catálogo', () => {
  const block = studio.match(/var SIMPLE_TONES=(\[[\s\S]*?\]);/);
  assert.ok(block, 'SIMPLE_TONES');
  assert.equal((studio.match(/var SIMPLE_TONES=/g) || []).length, 1, 'una sola definición');
  const tones = new Function('return ' + block[1])();
  assert.deepEqual(tones.map((t) => [t.label, t.code]), [['Natural', 'A2'], ['Blanco', 'A1'], ['Muy blanco', '0M1']]);
  assert.match(studio, /PENDIENTES de validarse visualmente con fotos reales/);
  const catalog = new Set([...html.matchAll(/\{code:'([^']+)'/g)].map((m) => m[1]));
  for (const t of tones) assert.ok(catalog.has(t.code), `${t.code} en el catálogo de la página`);
  assert.doesNotMatch(studio, /patientToneChoices/, 'se reutiliza la constante, no se duplica');
  // «Aclarar» y «Diseñar» usan el tono elegido; «alinear» no cambia el color
  assert.match(studio, /byId\('flow-color-section'\)\.hidden=!colorOn/);
});

test('nomenclatura: VITA Bleached = 0M1–0M3 e Ivoclar BL = BL1–BL4, nunca como equivalentes', () => {
  assert.match(studio, /VITA Bleached \(0M1–0M3\)/);
  assert.match(studio, /Ivoclar BL \(BL1–BL4\)/);
  assert.match(studio, /no son equivalentes/);
  assert.match(html, /<optgroup label="VITA Bleached \(0M1–0M3\)">/);
  assert.match(html, /<optgroup label="Ivoclar BL \(BL1–BL4\)">/);
  assert.doesNotMatch(html, /Bleaches · escala BL/);
  assert.match(html, /Ivoclar BL <small>BL1–BL4<\/small>/);
});

// ── 3. Tres pasos, sin pasos separados ─────────────────────────────────────────────────────────────────────────────────────────
test('flujo: Foto → ¿Qué quieres ver? → Resultado; un solo botón y la línea de confirmación; sin «Revisión» ni pasos Cambio/Zona/Claridad', () => {
  assert.match(studio, /Paso 1 de 3 · Foto/);
  assert.match(studio, /Paso 2 de 3 · ¿Qué quieres ver\?/);
  assert.match(studio, /\['Foto','¿Qué quieres ver\?','Resultado'\]/);
  assert.match(studio, /gen\.textContent='Ver mi nueva sonrisa'/);
  assert.match(studio, /flow-confirm-line/);
  assert.match(studio, /Aclarar mis dientes/); assert.match(studio, /Verlos alineados/); assert.match(studio, /Diseñar mi sonrisa/);
  assert.match(studio, /También alinear mis dientes/);
  assert.match(studio, /Solo el color/); assert.match(studio, /Posición de tus dientes/); assert.match(studio, /Forma y color/);
  assert.match(studio, /¿Qué tan blancos\?/);
  assert.match(studio, /Más tonos/);
  assert.match(studio, /Más opciones/);
  for (const gone of ['Paso 3 de 5', 'Paso 4 de 5', 'Paso 5 de 5', 'Revisa tu propuesta', 'Todo listo para comparar']) assert.ok(!studio.includes(gone), gone);
  // el modo por defecto NO fuerza alineación
  assert.match(html, /S\.smileDesign = \{mode:'whitening',arch:'upper'/);
  assert.match(studio, /mode:'whitening',arch:'upper'/);
  // zona: arriba / abajo / ambos, y sin la palabra «arcada» en la interfaz del paso 2
  assert.match(html, /data-quick-arch="upper"[^>]*>Dientes de arriba</);
  assert.match(html, /data-quick-arch="lower"[^>]*>Dientes de abajo</);
});

test('resultado: título, rótulos Hoy/Propuesta, «Lo que tomamos en cuenta» con frases fijas, acciones y una sola nota legal', () => {
  assert.match(studio, /Así podría verse tu sonrisa/);
  assert.match(studio, /Guardar en su perfil/); assert.match(studio, />Compartir</); assert.match(studio, /Probar otra variante/); assert.match(studio, /Cambiar color/);
  assert.match(studio, /Generar otra versión usa una simulación\./);
  assert.match(studio, /Lo que tomamos en cuenta/);
  assert.match(html, /<div class="ba-tag l">Hoy<\/div>/);
  assert.match(html, /id="ba-result-tag">Propuesta<\/div>/);
  assert.match(html, /resultTag\.textContent='Propuesta'/);
  assert.doesNotMatch(html, /ALINEACIÓN \+ CARILLAS/);
  assert.match(studio, /Ilustración\. No es diagnóstico ni promesa de resultado\./);
  const R = require('../smyl-result-rules.js'), C = require('../smyl-case-rules.js');
  const out = R.considerations({ mode: 'whitening', arch: 'upper', toneLabel: 'Blanco', notes: ['space', 'appliance_removed_brackets'].map(C.resultNote), verdict: 'requiere_revision', reasons: ['appliance_remaining', 'texto_libre_del_modelo'] });
  const texts = out.items.map((i) => i.text);
  assert.ok(texts.includes('Pedimos quitar los brackets en la imagen.'));
  assert.ok(texts.includes('Pedimos conservar el espacio entre tus dientes.'));
  assert.ok(texts.includes('Todavía se ven partes de los brackets.'));
  assert.ok(!texts.some((t) => /texto_libre/.test(t)), 'un código desconocido se ignora');
  assert.equal(out.legal, 'Es una ilustración: el resultado real depende de tu valoración, tus dientes y el tratamiento.');
  assert.equal(R.considerations({ mode: 'alignment', arch: 'upper', toneLabel: 'Blanco' }).items.some((i) => /Color elegido/.test(i.text)), false, 'alinear no muestra color');
  assert.equal(R.considerations({ mode: 'veneers', arch: 'both', verdict: 'rechazado' }).items.some((i) => i.kind === 'warn'), false);
});

test('paciente: sin puntaje ni inversión; solo el modo profesional los conserva', () => {
  assert.match(html, /function esModoProfesional\(\)/);
  assert.match(html, /if \(CFG\.modoProspecto \|\| !esModoProfesional\(\)\) \{\s*if \(reqBox\)/);
  assert.match(html, /if\(!tieneResultado\|\|!esModoProfesional\(\)\|\|veredictoVista==='requiere_revision'/);
  const patientMsg = html.slice(html.indexOf('function compartirConPaciente()'), html.indexOf('async function compartirResultadoGuardado()'));
  assert.match(patientMsg, /d && caso && esModoProfesional\(\)/, 'el mensaje con puntaje solo en modo profesional');
  assert.doesNotMatch(html, /ORIENTATIVO<\/span>/);
  assert.doesNotMatch(html, /Revisión visual automática/);
});

// ── 4. Lenguaje ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('lenguaje: ningún término prohibido en lo que ve la persona en el camino principal', () => {
  const forbidden = [/\barcadas?\b/i, /\bcroma\b/i, /Score est[eé]tico/i, /Motivo detectado/i, /Claridad/, /Igualar el tono/, /Recalcular dise/, /ORIENTATIVO/];
  const files = { 'smyl-studio.js': studio, 'smyl-case-rules.js': read('smyl-case-rules.js'), 'smyl-result-rules.js': read('smyl-result-rules.js'), 'smyl-share.js': read('smyl-share.js'), 'case-views.js': read('case-views.js') };
  for (const [name, src] of Object.entries(files)) {
    const visible = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const re of forbidden) assert.doesNotMatch(visible, re, `${name} ${re}`);
  }
  const stripped = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  // Solo lo que se lee: texto entre etiquetas y atributos visibles (placeholder, alt, aria-label, title), no ids ni nombres de funciones.
  const markup = [...stripped.matchAll(/>([^<>]+)</g)].map((m) => m[1]).concat([...stripped.matchAll(/\b(?:placeholder|alt|aria-label|title)="([^"]*)"/g)].map((m) => m[1])).join('\n');
  for (const re of [/\barcadas?\b/i, /\bcroma\b/i, /Claridad/, /Igualar el tono/, /Recalcular dise/, /ORIENTATIVO/, /Motivo detectado/]) assert.doesNotMatch(markup, re, `html ${re}`);
  assert.equal((markup.match(/Score Est[eé]tico/g) || []).length, 1, 'solo en el bloque profesional (#diag-content)');
  assert.ok(stripped.indexOf('Score Estético') > stripped.indexOf('id="diag-content"'));
  assert.doesNotMatch(markup, /Intraoral|Extraoral/);
  assert.match(read('case-views.js'), /Foto de cerca de los dientes/);
  assert.match(read('case-views.js'), /Foto de la cara/);
});

test('errores: español sencillo, por causa comprobada; un fallo interno de preparación no se traduce en «abre más la boca»', () => {
  const start = html.indexOf('function clasificarErrorParaUsuario(');
  const end = html.indexOf('window.onerror = function', start);
  const ctx = { };
  vm.createContext(ctx);
  vm.runInContext(html.slice(html.indexOf('var FOTO_CONSERVADA'), end), ctx);
  const classify = (message, extra) => ctx.clasificarErrorParaUsuario(Object.assign(new Error(message), extra || {}));
  const internal = [
    'La segmentación dental con GPT no produjo una máscara utilizable.',
    'No fue posible construir la región continua de sonrisa.',
    'La región protegida no coincide bilateralmente.',
    'Falló la cobertura bilateral de los dientes.',
    'No fue posible identificar con seguridad la arcada superior.',
  ];
  for (const message of internal) {
    const r = classify(message);
    assert.equal(r.titulo, 'No pudimos preparar tu foto', message);
    assert.equal(r.detalle, 'Tu foto se conservó: inténtalo de nuevo o toma otra.');
  }
  const everything = [
    ...internal, 'estado 500', 'Failed to fetch', 'timeout', 'Too many requests', 'Alcanzaste el límite de diagnósticos de tu plan en este periodo.', 'token expirado',
    'La simulación no superó el contrato visual v105: líneas rojizas.', 'La imagen modificó píxeles fuera de dientes y encía superior', 'algo raro',
    'La simulación no superó el contrato visual híbrido 2d: el backend no confirmó el contrato híbrido 2d.', 'Falló control de captura v104',
  ].map((m) => classify(m, /Too many/.test(m) ? { status: 429 } : {}));
  for (const r of everything) {
    const text = r.titulo + ' ' + r.detalle;
    assert.doesNotMatch(text, /boca|arcada|máscara|mascara|región|region|control local|segment|contrato|Motivo|v10\d/i, text);
    assert.ok(text.length < 200, text);
  }
  assert.equal(classify('algo raro').titulo, 'Algo no salió bien');
  // el detalle técnico va a la consola; en pantalla, como máximo, el código de soporte
  assert.doesNotMatch(html, /msg \+= ' Motivo detectado/);
  assert.match(html, /console\.info\('\[SMYL\] motivo técnico:'/);
  assert.match(html, /'Código de soporte: ' \+ codigo/);
});

// ── 5. Marca en la imagen y compartir ─────────────────────────────────────────────────────────────────────────────────────────
function fakeCtx() {
  const calls = [];
  const ctx = new Proxy({ font: '', fillStyle: '', textBaseline: '' }, {
    get(target, key) {
      if (key === 'measureText') return (text) => ({ width: String(text).length * (parseInt(target.font.match(/(\d+)px/)?.[1] || '10', 10) * 0.5) });
      if (key === 'fillText') return (text, x, y) => calls.push(['fillText', text, x, y, target.font]);
      if (key === 'drawImage') return (...args) => calls.push(['drawImage', ...args]);
      if (key === 'fillRect') return () => {};
      return target[key];
    },
    set(target, key, value) { target[key] = value; return true; },
  });
  return { ctx, calls };
}

test('exportación: dibuja «Simulación ilustrativa» del lado Propuesta, rótulos Hoy/Propuesta y el pie; texto ≥ 2.5 % del alto', () => {
  const S = require('../smyl-share.js');
  const measure = (text, px) => text.length * px * 0.5;
  const footer = S.footerText({ clinic: 'Clínica de prueba', responsible: null });
  const p = S.plan({ beforeW: 960, beforeH: 1200, afterW: 960, afterH: 1200, footer }, measure);
  assert.ok(p.font / p.H >= 0.025, `ratio ${p.font / p.H}`);
  const { ctx, calls } = fakeCtx();
  S.draw(ctx, p, { before: {}, after: {} });
  const drawn = calls.filter((c) => c[0] === 'fillText').map((c) => c[1]).join(' ');
  assert.ok(drawn.includes('Simulación ilustrativa') || p.markLines.join(' ') === S.MARK_TEXT);
  assert.equal(p.markLines.join(' '), 'Simulación ilustrativa · No es un resultado real');
  assert.ok(drawn.includes('Hoy') && drawn.includes('Propuesta'));
  assert.ok(p.footerLines.join(' ').startsWith('Imagen creada con apoyo de inteligencia artificial a partir de tu fotografía.'));
  // la marca va dentro del panel «Propuesta» (derecha)
  const markCall = calls.find((c) => c[0] === 'fillText' && S.MARK_TEXT.startsWith(c[1].slice(0, 12)));
  assert.ok(markCall && markCall[2] >= p.panels.after.x, 'marca del lado Propuesta');
});

test('pie: clínica y responsable SOLO si hay datos; nunca se inventan', () => {
  const S = require('../smyl-share.js');
  assert.equal(S.footerText({}).includes('Responsable'), false);
  assert.equal(S.footerText({ clinic: 'Clínica Sol' }).endsWith('Clínica Sol.'), true);
  assert.equal(S.responsibleOf({ nombre: 'Clínica Sol' }), null, 'la configuración actual solo trae el nombre de la clínica');
  const withData = S.footerText({ clinic: 'Clínica Sol', responsible: S.responsibleOf({ responsable: { nombre: 'Dra. Ana Ruiz', cedula: '1234567' } }) });
  assert.match(withData, /Clínica Sol · Responsable: Dra\. Ana Ruiz, Céd\. Prof\. 1234567\.$/);
  const noLicence = S.footerText({ clinic: 'Clínica Sol', responsible: { name: 'Dr. Luis', licence: '' } });
  assert.ok(noLicence.includes('Responsable: Dr. Luis.') && !noLicence.includes('Céd'));
});

test('mensaje de WhatsApp: el texto acordado, editable en un solo lugar', () => {
  const S = require('../smyl-share.js');
  assert.equal(S.whatsappText({ name: 'Mariana', clinic: 'Clínica Sol' }), 'Hola Mariana, te compartimos la simulación de sonrisa que hicimos en Clínica Sol. Es una ilustración: muestra una posible apariencia, no un resultado garantizado. En tu valoración te explicamos qué tratamiento haría falta y qué se puede lograr en tu caso. ¿Agendamos?');
  assert.match(S.whatsappText({}), /^Hola, te compartimos la simulación de sonrisa que hicimos en nuestra clínica\./);
  assert.equal((read('smyl-studio.js') + html).includes('te compartimos la simulación'), false, 'el texto vive solo en smyl-share.js');
  assert.equal(S.whatsappUrl('+52 33 1234 5678', 'hola'), 'https://wa.me/523312345678?text=hola');
  assert.equal(S.whatsappUrl('', 'hola'), 'https://wa.me/?text=hola');
});

test('compartir: archivo por el menú del sistema, descarga como respaldo, sin exigir guardar y nunca un rechazado', async () => {
  const S = require('../smyl-share.js');
  class FakeFile { constructor(parts, name, opts) { this.name = name; this.type = opts.type; } }
  const shared = [];
  const nav = { canShare: (d) => !!d.files, share: async (d) => { shared.push(d); } };
  assert.equal(await S.shareFile({}, 'texto', nav, FakeFile), 'shared');
  assert.equal(shared[0].files[0].name, 'simulacion-de-sonrisa.png');
  assert.equal(shared[0].text, 'texto');
  assert.equal(await S.shareFile({}, 't', { canShare: () => false, share: async () => {} }, FakeFile), 'unsupported');
  assert.equal(await S.shareFile({}, 't', {}, FakeFile), 'unsupported');
  assert.equal(await S.shareFile({}, 't', { canShare: () => true, share: async () => { const e = new Error('x'); e.name = 'AbortError'; throw e; } }, FakeFile), 'cancelled');
  assert.equal(S.canShare('rechazado'), false);
  for (const v of ['aceptable', 'requiere_revision', 'no_verificado', null, undefined]) assert.equal(S.canShare(v), true, String(v));
  // la acción de compartir no pasa por el guardado ni por el expediente
  const runShare = studio.slice(studio.indexOf('async function runShare()'), studio.indexOf('byId(\'flow-result-share\').onclick'));
  assert.doesNotMatch(runShare, /guardarCaso|_casoGuardado|abrirExpediente/);
  assert.match(runShare, /SmylShare\.canShare\(/);
  const prep = html.slice(html.indexOf('async function prepararImagenParaCompartir()'), html.indexOf('function compartirConPaciente()'));
  assert.match(prep, /canShare\(veredictoDeVista\(view\)\)\) return null/);
  assert.doesNotMatch(prep, /_casoGuardado/);
  assert.doesNotMatch(html.slice(html.indexOf('async function compartirResultadoGuardado()')), /Primero guarda el resultado/);
  // descarga con la misma marca
  assert.match(html, /async function dl\(\)[\s\S]*prepararImagenParaCompartir\(\)/);
});

// ── 6. Versiones y copias ─────────────────────────────────────────────────────────────────────────────────────────────────────
test('versiones: ?v= nuevo en la página y en sw.js, sufijo -sim-fase5 y copias idénticas en mobile/www', () => {
  for (const [file, v] of [['smile-modes.js', 16], ['smyl-case-rules.js', 5], ['smyl-result-rules.js', 4], ['smyl-share.js', 1], ['visual-simulation.js', 44], ['smyl-photo-batch.js', 10], ['smyl-studio.js', 38], ['smyl-studio.css', 33], ['case-views.js', 4], ['smyl-case-model.js', 5]]) {
    assert.ok(html.includes(`${file}?v=${v}`), `${file}?v=${v} en la página`);
    assert.ok(sw.includes(`/camila/${file}?v=${v}`), `${file}?v=${v} en sw.js`);
  }
  assert.ok(html.indexOf('smyl-share.js') > 0 && html.indexOf('smyl-share.js') < html.indexOf('smyl-studio.js'));
  assert.match(sw, /const CACHE_VERSION = '[^']*-sim-fase5-sim-fase5b-revision(?:-sim-fase6(?:-sim-fase6b(?:-fx(?:-fx2)?)?)?)?(?:-importar-expediente-v[0-9]+)?(?:-importar-propuestas-v1)?(?:-exploracion-bucal-v1)?(?:-seguridad-o0-v1)?(?:-exploracion-complementaria-v1)?(?:-denticion-temporal-v1)?';/);
  for (const f of ['smile-modes.js', 'smyl-case-rules.js', 'smyl-result-rules.js', 'smyl-share.js', 'visual-simulation.js', 'smyl-photo-batch.js', 'smyl-studio.js', 'smyl-studio.css', 'case-views.js', 'smyl-case-model.js', 'simulacion-rapida.html', 'sw.js']) assert.equal(read('mobile/www/' + f), read(f), `${f} igual en mobile/www`);
  assert.match(read('mobile/scripts/sync-web.js'), /smyl-share\.js/);
});

// ── 7. Revisión de código (fase 5, correcciones) ───────────────────────────────────────────────────────────────────────────────
test('«solo aclarar» nunca se convierte en el prompt de carillas, ni siquiera con materialOnly', () => {
  const ctx = loadBrowserGlobals('smile-modes.js', 'visual-simulation.js');
  for (const extra of [{ materialOnly: true }, { materialOnly: true, baseShade: 'A2' }, { materialOnly: true, targetView: 'left' }]) {
    const prompt = ctx.SmylVisualSimulation.prompt({ mode: 'whitening', arch: 'upper', shade: 'A1', shadeGuide: 'classical', ...extra });
    assert.match(prompt, /TOOTH WHITENING ONLY/);
    assert.doesNotMatch(prompt, /veneer|porcelain|MATERIAL-ONLY/i, JSON.stringify(extra));
  }
  const R = require('../smyl-result-rules.js');
  assert.equal(R.objectiveFor({ mode: 'whitening', materialOnly: true }), 'whitening');
  assert.equal(R.objectiveFor({ mode: 'whitening', stage: 'finishing', refineTargets: [1] }), 'whitening');
  assert.equal(R.objectiveFor({ mode: 'veneers', materialOnly: true }), 'veneers');
  // regenerarSimulacion: con «aclarar» parte de la foto original (sin materialOnly ni base alineada) y no transfiere un diseño aceptado
  const regen = html.slice(html.indexOf('async function regenerarSimulacion()'), html.indexOf('async function regenerarSimulacion()') + 3500);
  assert.match(regen, /var cambioSoloTono=!esAclarar&&/);
  assert.match(html, /if\(design\.mode==='whitening'&&masterReference&&masterReference\.role==='accepted-design'\)masterReference=null;/);
});

test('el diálogo de revisión en «aclarar» no habla de carillas, ni con materialOnly', { skip: JSDOM ? false : 'Define SMYL_JSDOM_DIR' }, async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x.test/' });
  const w = dom.window;
  w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  for (const f of ['smile-modes.js', 'smyl-result-rules.js', 'visual-simulation.js']) w.eval(read(f));
  const img = 'data:image/png;base64,iVBORw0KGgo=';
  for (const consent of [true, false]) {
    const p = w.SmylVisualSimulation.review({ before: img, after: img, consent, options: { mode: 'whitening', arch: 'upper', shade: 'A1', materialOnly: true, baseShade: 'A2' } });
    const d = w.document.querySelector('dialog');
    const text = d.textContent;
    assert.doesNotMatch(text, /carilla|cerámic|porcelana|diseño de carillas/i, `consent=${consent}: ${text.slice(0, 200)}`);
    assert.match(text, /color/i);
    d.querySelector('[data-action=cancel]').click();
    await p;
  }
  w.close();
});

test('«Lo que tomamos en cuenta»: usa la traza de la vista mostrada y dice lo que se pidió, no que se logró', () => {
  const seg = studio.slice(studio.indexOf('function renderConsiderations()'), studio.indexOf('function renderResultExperience()'));
  assert.match(seg, /S\.simulationQualityByView\?\.\[view\]\?\.metrics\?\.trace/);
  assert.doesNotMatch(seg, /lastGenerationMeta|void visual/);
  const R = require('../smyl-result-rules.js'), C = require('../smyl-case-rules.js');
  const all = [...Object.values(R.considerations({ mode: 'whitening', arch: 'both' }).items.map((i) => i.text)), ...Object.values(C.RESULT_NOTES),
    ...['veneers', 'alignment', 'combined'].flatMap((mode) => R.considerations({ mode, arch: 'lower' }).items.map((i) => i.text))];
  for (const text of all) assert.doesNotMatch(text, /^(Quitamos|Conservamos|Solo cambiamos|Mostramos|No cambiamos|Dejamos|Trabajamos)\b/, text);
  assert.equal(C.resultNote('appliance_removed_brackets'), 'Pedimos quitar los brackets en la imagen.');
  assert.equal(C.resultNote('space'), 'Pedimos conservar el espacio entre tus dientes.');
  assert.equal(C.resultNote('gums'), 'Pedimos no cambiar tus encías. Tu dentista las revisará.');
  assert.equal(R.considerations({ mode: 'whitening', arch: 'upper', verdict: 'no_verificado' }).items[0].text, 'Pedimos cambiar solo el color de tus dientes y conservar su forma y su posición.');
});

test('un avance sin objetivo vuelve al default nuevo (Aclarar), y app.html carga la versión vigente de smyl-case-model.js', () => {
  assert.match(html, /snap\.smileDesign \? \(window\.SmylSmileModes\?\.normalize\(snap\.smileDesign\)\|\|\{\}\) : \{mode:'whitening',arch:'upper'/);
  const app = read('app.html');
  const v = sw.match(/smyl-case-model\.js\?v=(\d+)/)[1];
  assert.ok(app.includes(`smyl-case-model.js?v=${v}`) && html.includes(`smyl-case-model.js?v=${v}`));
  assert.equal(read('mobile/www/app.html'), app);
});

test('renderDiagnostico: el texto del modelo entra como textContent, nunca como HTML', () => {
  const seg = html.slice(html.indexOf('function renderDiagnostico()'), html.indexOf('async function solicitarDiagnostico()'));
  assert.doesNotMatch(seg, /innerHTML/);
  assert.match(seg, /nodo\('div', 'h-txt', h && h\.texto\)/);
  assert.match(seg, /nodo\('div', 'plan-txt', p\)/);
  assert.match(seg, /nodo\('div', 'cot-name', c\.procedimiento\)/);
});

test('un solo aviso de revisión en el resultado: la tarjeta interna no repite lo que ya dice el verificador', () => {
  assert.match(html, /veredictoVista==='requiere_revision'\|\|veredictoVista==='rechazado'\)\{card\.style\.display='none'/);
});
