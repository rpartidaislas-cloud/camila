// Simulador · fase 6 — «cerrar espacios» vs «conservar espacios»: el bloque CONTACT CLOSURE se omite con un espacio detectado,
// la pregunta del diálogo («Lo que vimos») y el caso whitening. Sin red ni navegador (vm).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
const R = require('../smyl-case-rules.js');
const visual = read('visual-simulation.js');

const el = (state = 'not_observed', confidence = 0.9, extra = {}) => ({ state, confidence, ...extra });
const valido = (over = {}) => ({
  photo: { usable: 'yes', problem: 'none', confidence: 0.95 }, view: 'frontal_smile',
  upper_front_teeth_visible: { count: 6, confidence: 0.9 },
  orthodontic_appliance: el('not_observed', 0.9, { type: 'none' }),
  spaces_or_possible_missing: el(), single_dark_tooth: el(), possible_restorations: el(), gum_appearance_concern: el(), possible_child_dentition: el(),
  crowding: el('not_observed', 0.9, { level: 'none' }), ...over,
});
const conEspacio = () => valido({ spaces_or_possible_missing: el('detected', 0.85) });
const CHIP = 'Cerrar todos los espacios visibles sin fusionar las piezas.';
const KEEP = /Keep that gap exactly as photographed/;
const ILLUSTRATION = /ONLY as an illustration of the person's own preference; it is NOT a clinical indication/;

function cargar() {
  const sandbox = { window: {}, document: {}, console, AbortController, setTimeout, clearTimeout, Image: class {}, FileReader: class {}, globalThis: null };
  sandbox.globalThis = sandbox; vm.createContext(sandbox);
  vm.runInContext(read('smile-modes.js'), sandbox);
  sandbox.window.SmylCaseRules = R;
  vm.runInContext(visual, sandbox);
  return sandbox;
}
const prompt = (options) => cargar().window.SmylVisualSimulation.prompt(options);

test('reglas: con espacio detectado el bloque se omite y se conserva, para todos los objetivos', () => {
  for (const goal of R.OBJECTIVES) {
    const d = R.decide(conEspacio(), goal, {});
    assert.equal(d.contactClosure, 'omit', goal);
    assert.equal(d.askCloseSpaces, false, goal);
    assert.ok(d.promptFacts.some((f) => KEEP.test(f)), goal);
    assert.ok(d.notices.some((n) => n.code === 'space'), goal);
  }
  // Sin espacio: nada cambia (comportamiento anterior).
  for (const goal of R.OBJECTIVES) {
    const d = R.decide(valido(), goal, { wantsClosure: true });
    assert.equal(d.contactClosure, 'default', goal);
    assert.equal(d.askCloseSpaces, false, goal);
    assert.ok(!d.promptFacts.some((f) => KEEP.test(f) || ILLUSTRATION.test(f)), goal);
  }
  // Un espacio con poca confianza no cuenta como detectado.
  assert.equal(R.decide(valido({ spaces_or_possible_missing: el('detected', 0.3) }), 'veneers', { wantsClosure: true }).contactClosure, 'default');
  // La persona confirma un espacio que el análisis no marcó.
  assert.equal(R.decide(valido(), 'veneers', { hasSpace: true }).contactClosure, 'omit');
});

test('reglas: con el chip de cerrar y un espacio detectado se pregunta; por defecto «Conservar»; solo al elegir cerrar se manda la orden', () => {
  for (const goal of ['veneers', 'alignment', 'combined']) {
    const base = R.decide(conEspacio(), goal, { wantsClosure: true });
    assert.equal(base.askCloseSpaces, true, goal);
    assert.equal(base.contactClosure, 'omit', 'sin respuesta = conservar');
    assert.ok(base.promptFacts.some((f) => KEEP.test(f)));
    assert.equal(R.needsDialog(base), true);
    const conservar = R.decide(conEspacio(), goal, { wantsClosure: true, closeSpaces: false });
    assert.equal(conservar.contactClosure, 'omit');
    const cerrar = R.decide(conEspacio(), goal, { wantsClosure: true, closeSpaces: true });
    assert.equal(cerrar.contactClosure, 'illustration');
    assert.ok(cerrar.promptFacts.some((f) => ILLUSTRATION.test(f)), 'ilustración de la preferencia, no indicación clínica');
    assert.ok(!cerrar.promptFacts.some((f) => KEEP.test(f)), 'ya no se manda la frase de conservar');
    assert.deepEqual(cerrar.notices.map((n) => n.code), ['space_closed']);
    assert.match(R.resultNote('space_closed'), /ilustración de tu preferencia; no es una indicación clínica/);
  }
  // closeSpaces sin el chip no hace nada: la orden de cerrar solo nace de la preferencia de la persona.
  assert.equal(R.decide(conEspacio(), 'veneers', { closeSpaces: true }).contactClosure, 'omit');
});

test('reglas: en aclarar y color nunca se pregunta ni se cierra nada, aunque venga el chip y la confirmación', () => {
  for (const goal of ['whitening', 'color']) {
    const d = R.decide(conEspacio(), goal, { wantsClosure: true, closeSpaces: true });
    assert.equal(d.askCloseSpaces, false, goal);
    assert.equal(d.contactClosure, 'omit', goal);
    assert.ok(d.promptFacts.some((f) => KEEP.test(f)), goal);
    assert.ok(!d.promptFacts.some((f) => ILLUSTRATION.test(f)), goal);
  }
});

test('indicación: se reconoce y se quita la frase del chip sin tocar el resto', () => {
  assert.equal(R.wantsClosure(CHIP), true);
  assert.equal(R.wantsClosure('Quiero que cierres todo'), false);
  assert.equal(R.wantsClosure(''), false);
  assert.equal(R.wantsClosure(undefined), false);
  assert.equal(R.stripClosure('Acabado natural. ' + CHIP + ' Conservar tamaño.'), 'Acabado natural. Conservar tamaño.');
  assert.equal(R.stripClosure(CHIP), '');
});

test('prompt: por defecto lleva CONTACT CLOSURE; con contactClosure «omit» el bloque NO se envía (frontal y oblicua)', () => {
  for (const options of [{ mode: 'veneers', arch: 'upper', shade: 'A1' }, { mode: 'combined', arch: 'upper', shade: 'A1', alignmentStyle: 'complete' }, { mode: 'veneers', arch: 'upper', shade: 'A1', targetView: 'left' }]) {
    const normal = prompt(options);
    assert.match(normal, /CONTACT CLOSURE — REQUIRED/, JSON.stringify(options));
    const omitido = prompt({ ...options, contactClosure: 'omit' });
    assert.ok(!/CONTACT CLOSURE/.test(omitido), JSON.stringify(options));
    assert.ok(!/close every visible diastema|no visible diastema|must close any original diastema/.test(omitido), 'ninguna frase que empuje a cerrar');
    assert.ok(!/Ignore requests to keep or create diastemas/.test(omitido), 'tampoco la que descarta conservar');
    assert.match(omitido, /Ignore requests to change another arch, face, tissue, tooth count or clinical status/, 'lo demás se conserva');
    assert.match(omitido, /FINISHED PORCELAIN|OBLIQUE DENTAL PHOTO EDIT|ALIGNMENT/i);
  }
  // «illustration» y los demás valores no omiten nada (la aclaración viaja en las frases fijas).
  assert.match(prompt({ mode: 'veneers', arch: 'upper', shade: 'A1', contactClosure: 'illustration' }), /CONTACT CLOSURE — REQUIRED/);
  assert.match(prompt({ mode: 'veneers', arch: 'upper', shade: 'A1', contactClosure: 'otro' }), /CONTACT CLOSURE — REQUIRED/);
});

test('prompt: aclarar nunca cierra ni abre espacios, con o sin la marca de cierre', () => {
  for (const contactClosure of [undefined, 'omit', 'illustration']) {
    const p = prompt({ mode: 'whitening', arch: 'upper', shade: 'A1', shadeGuide: 'classical', instructions: '', contactClosure });
    assert.ok(!/CONTACT CLOSURE|diastema/.test(p), String(contactClosure));
    assert.match(p, /TOOTH WHITENING ONLY/);
    assert.match(p, /FORBIDDEN: any change to tooth shape[^\n]*spacing or contacts/);
    assert.match(p, /missing teeth stay missing/);
  }
});

// ── Diálogo «Lo que vimos» (vm con DOM mínimo) ────────────────────────────────────────
function domFalso(respuesta) {
  const fabrica = (tag) => {
    const e = { tag, children: [], listeners: {}, dataset: {}, attrs: {}, className: '', textContent: '', checked: false, disabled: false, hidden: false };
    e.append = (...h) => { e.children.push(...h); };
    e.replaceChildren = (...h) => { e.children = h; };
    e.addEventListener = (t, fn) => { (e.listeners[t] ||= []).push(fn); };
    e.setAttribute = (k, v) => { e.attrs[k] = v; };
    e.focus = () => {}; e.close = () => {}; e.remove = () => {};
    e.querySelector = (sel) => { const m = /\[data-key="(.+)"\]/.exec(sel); const buscar = (n) => { for (const h of n.children) { if (h.dataset?.key === m[1]) return h; const r = buscar(h); if (r) return r; } return null; }; return buscar(e); };
    e.fire = (t) => (e.listeners[t] || []).forEach((fn) => fn({ preventDefault() {} }));
    e.showModal = () => respuesta(e);
    return e;
  };
  return { activeElement: null, body: { append() {} }, createElement: fabrica };
}
const hallar = (n, pred) => { if (pred(n)) return n; for (const h of n.children || []) { const r = hallar(h, pred); if (r) return r; } return null; };
const textos = (n) => { const t = []; (function rec(x) { if (x.textContent) t.push(x.textContent); x.children.forEach(rec); })(n); return t; };

function paso(analysis, respuesta, instructions) {
  const sandbox = { window: {}, document: null, console, fetch: async () => { throw new Error('sin red'); }, AbortController, setTimeout, clearTimeout, Image: class {}, FileReader: class {}, globalThis: null };
  sandbox.globalThis = sandbox; vm.createContext(sandbox);
  vm.runInContext(read('smile-modes.js'), sandbox);
  sandbox.window.SmylCaseRules = R;
  vm.runInContext(visual, sandbox);
  let dialogos = 0;
  sandbox.document = domFalso((d) => { dialogos++; respuesta(d); });
  const context = { requestId: 'g', view: 'frontal', endpoint: 'https://x.test', headers: {}, patientId: 'p', analyze: async () => ({ analyzed: true, requestId: 'an-1', analysis }) };
  const params = { input: { b64: 'QUJD', mimeType: 'image/png' }, options: { mode: 'veneers', arch: 'upper', shade: 'A1', instructions }, aiConsent: new Date().toISOString() };
  return { run: () => sandbox.window.SmylVisualSimulation.caseStep(context, params), dialogos: () => dialogos };
}

test('diálogo: con chip y espacio muestra la pregunta con «Conservar» marcado y, al continuar, no manda cerrar', async () => {
  const p = paso(conEspacio(), (d) => {
    assert.ok(textos(d).includes('Vimos un espacio entre tus dientes. Por defecto lo conservamos. ¿Quieres verlo cerrado en la ilustración?'));
    assert.equal(hallar(d, (n) => n.dataset?.key === 'close-keep').checked, true);
    assert.equal(hallar(d, (n) => n.dataset?.key === 'close-close').checked, false);
    hallar(d, (n) => n.dataset?.action === 'accept').fire('click');
  }, 'Acabado natural. ' + CHIP);
  const r = await p.run();
  assert.equal(p.dialogos(), 1);
  assert.equal(r.options.contactClosure, 'omit');
  assert.ok(r.facts.some((f) => KEEP.test(f)));
  assert.ok(!/cerrar todos los espacios/i.test(r.options.instructions), 'la frase de cerrar no viaja');
  assert.equal(r.options.instructions, 'Acabado natural.', 'el resto de la indicación se conserva');
  assert.ok(!/CONTACT CLOSURE/.test(cargar().window.SmylVisualSimulation.prompt(r.options)));
});

test('diálogo: al elegir «cerrar» se manda la orden como ilustración de la preferencia', async () => {
  const p = paso(conEspacio(), (d) => {
    hallar(d, (n) => n.dataset?.key === 'close-close').fire('change');
    assert.equal(hallar(d, (n) => n.dataset?.key === 'close-close').checked, true, 'el diálogo se vuelve a dibujar con la elección');
    assert.ok(textos(d).some((t) => /Pedimos mostrar el espacio cerrado solo como ilustración de tu preferencia; no es una indicación clínica/.test(t)));
    hallar(d, (n) => n.dataset?.action === 'accept').fire('click');
  }, CHIP);
  const r = await p.run();
  assert.equal(r.options.contactClosure, 'illustration');
  assert.ok(r.facts.some((f) => ILLUSTRATION.test(f)));
  assert.ok(!r.facts.some((f) => KEEP.test(f)));
  assert.ok(r.noticeCodes.includes('space_closed'));
  assert.match(r.options.instructions, /Cerrar todos los espacios visibles/, 'la preferencia de la persona se conserva');
  assert.match(cargar().window.SmylVisualSimulation.prompt(r.options), /CONTACT CLOSURE — REQUIRED/);
});

test('diálogo: sin chip no hay pregunta, y con espacio solo el aviso fijo; el bloque se omite igual', async () => {
  const p = paso(conEspacio(), (d) => {
    assert.ok(!hallar(d, (n) => n.dataset?.key === 'close-keep'), 'sin pregunta');
    assert.ok(textos(d).some((t) => /La simulación lo conserva/.test(t)));
    hallar(d, (n) => n.dataset?.action === 'accept').fire('click');
  }, 'Acabado natural.');
  const r = await p.run();
  assert.equal(r.options.contactClosure, 'omit');
  assert.equal(r.options.instructions, 'Acabado natural.');
});

test('diálogo: con chip pero sin espacio detectado no pregunta ni cambia nada', async () => {
  const p = paso(valido(), () => assert.fail('no debe abrir diálogo'), CHIP);
  const r = await p.run();
  assert.equal(p.dialogos(), 0);
  assert.equal(r.options.contactClosure, undefined);
  assert.equal(r.options.instructions, CHIP);
  assert.deepEqual(r.facts, []);
});

test('diálogo: «Volver» no genera', async () => {
  const p = paso(conEspacio(), (d) => hallar(d, (n) => n.dataset?.action === 'cancel').fire('click'), CHIP);
  await assert.rejects(p.run, /Generación cancelada\. No se solicitó una imagen\./);
});

test('estático: el diálogo usa textContent y la pregunta no viene del modelo', () => {
  const dialogo = visual.slice(visual.indexOf('function caseDialog('), visual.indexOf('async function caseStep('));
  assert.ok(!/innerHTML/.test(dialogo));
  assert.match(dialogo, /rules\.MESSAGES\.spaceQuestion/);
  assert.match(read('smyl-case-rules.js'), /spaceQuestion: 'Vimos un espacio entre tus dientes\. Por defecto lo conservamos\. ¿Quieres verlo cerrado en la ilustración\?'/);
});
