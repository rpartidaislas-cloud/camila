// Consulta por procedimiento: plantillas (lógica pura) y la pantalla que las usa. Las plantillas son una PROPUESTA pendiente
// del responsable clínico (docs/MATRIZ_CLINICA_PROCEDIMIENTOS.html): estas pruebas fijan el comportamiento del diseño, no una norma.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';

const require = createRequire(import.meta.url);
const T = require('../smyl-consulta-plantillas.js');
const C = require('../smyl-protocol-checklist.js');
const PS = require('../smyl-procedure-safety.js');
const root = fileURLToPath(new URL('../', import.meta.url));
const read = (f) => readFileSync(root + f, 'utf8');
const chromium = (() => { try { return require('playwright').chromium; } catch { return null; } })();
const skip = !chromium && 'Playwright no está instalado';
const SHOTS = process.env.SMYL_SHOTS || '';

test('hay cinco procedimientos con la forma pedida y las zonas de una limpieza son válidas para el registro', () => {
  assert.deepEqual(Object.keys(T.PROCEDURES), ['limpieza', 'resina', 'extraccion', 'endodoncia', 'otro']);
  assert.deepEqual(Object.values(T.PROCEDURES).map((p) => [p.site, p.anesthesia]), [['scope', 'optional'], ['teeth_surfaces', 'expected'], ['teeth', 'expected'], ['teeth', 'expected'], ['optional', 'expected']]);
  for (const p of Object.values(T.PROCEDURES)) for (const f of p.fields) assert.ok(['one', 'many', 'text'].includes(f.type) && f.key && f.label && Array.isArray(f.options), p.id + '.' + f.key);
  assert.deepEqual(T.PROCEDURES.limpieza.fields.map((f) => f.key), ['placa', 'sarro', 'sangrado', 'encias', 'hizo']);
  assert.deepEqual(T.PROCEDURES.endodoncia.fields.find((f) => f.key === 'conductos').options, ['1', '2', '3', '4']);
  assert.deepEqual([T.SCOPE_DEFAULT, ...T.SCOPES].sort(), [...PS.AREAS].sort(), 'mismas zonas que SmylProcedureSafety');
  for (const a of [T.SCOPE_DEFAULT, ...T.SCOPES]) assert.equal(PS.siteError(a), '', a);
});

test('guessProcedure: palabras clave sin acentos ni mayúsculas', () => {
  const g = T.guessProcedure;
  for (const n of ['Limpieza dental', 'PROFILAXIS', 'Detartraje']) assert.equal(g(n), 'limpieza', n);
  for (const n of ['Resina clase II', 'Obturación con resina', 'Restauración', 'RESTAURACIÓN directa']) assert.equal(g(n), 'resina', n);
  for (const n of ['Extracción simple', 'Exodoncia de tercer molar']) assert.equal(g(n), 'extraccion', n);
  for (const n of ['Endodoncia', 'Tratamiento de conductos', 'Limpieza de conductos']) assert.equal(g(n), 'endodoncia', n);
  for (const n of ['Consulta y valoración inicial', 'Blanqueamiento', '', null, undefined]) assert.equal(g(n), 'otro', String(n));
});

test('guessProcedure: flúor, barniz, selladores, profilaxis y detartraje caen en limpieza (sin acentos ni mayúsculas)', () => {
  for (const n of ['Aplicación de flúor', 'APLICACION DE FLUOR', 'Barniz de flúor', 'Sellador de fosetas y fisuras', 'Selladores', 'Profilaxis dental', 'Limpieza dental', 'Detartraje', 'Fluorización']) assert.equal(T.guessProcedure(n), 'limpieza', n);
  assert.equal(T.guessProcedure('Limpieza de conductos'), 'endodoncia', 'conductos manda sobre limpieza');
  assert.equal(T.procedureFor({ name: 'Aplicación de flúor' }), 'limpieza'); assert.equal(T.procedureFor({ name: 'Aplicación de flúor', consulta_tipo: 'otro' }), 'otro', 'lo que declara el servicio manda');
  assert.equal(T.guessProcedure('Consulta y valoración inicial'), 'otro');
});

// Modelo mínimo para escribir la oración (lo mismo que arma la tarjeta desde su estado).
const M = (o = {}) => ({ values: {}, teeth: [], area: '', surfaces: [], anesthesia: {}, anesShown: false, commentShown: false, ...o });
const ART = { agent: 'articaine', label: 'Articaína 4%', carts: 2 };

test('sentenceText: la nota con espacios se lee completa y omite lo que no se llenó', () => {
  const limp = T.sentenceText('limpieza', M({ area: 'Boca completa', values: { placa: 'Moderada', sarro: 'Supragingival', sangrado: 'Localizado', encias: 'Sanas', hizo: ['Ultrasonido', 'Pulido', 'Flúor', 'Instrucción de higiene'] } }));
  assert.equal(limp, 'Profilaxis · boca completa. Placa moderada, sarro supragingival, sangrado al sondeo localizado. Encías sanas. Se realizó ultrasonido, pulido y flúor. Se dio instrucción de higiene.');
  assert.equal(T.sentenceText('limpieza', M({ area: 'Boca completa', values: { placa: 'Escasa', sarro: 'No' } })), 'Profilaxis · boca completa. Placa escasa, sarro ausente.', 'sin encías, sin acciones: no se inventan');
  assert.equal(T.sentenceText('limpieza', M({ area: 'Arcada superior', values: { sarro: 'No' } })), 'Profilaxis · arcada superior. Sarro ausente.', 'si falta la primera cláusula, la siguiente abre la oración');
  assert.equal(T.sentenceText('limpieza', M({ values: { hizo: ['Instrucción de higiene'] } })), 'Profilaxis · boca completa. Se dio instrucción de higiene.', 'solo la instrucción: sin «Se realizó» vacío');
  const res = T.sentenceText('resina', M({ teeth: ['36'], surfaces: ['D', 'O'], anesShown: true, anesthesia: { ...ART, technique: 'Troncular' }, values: { aislamiento: 'Absoluto', profundidad: 'Media', proteccion: 'No', color: 'A2', oclusion: 'Ajustada y pulida' } }));
  assert.equal(res, 'Restauración con resina · pieza 36 caras O-D. Anestesia articaína 4% × 2 cartuchos, técnica troncular. Aislamiento absoluto. Profundidad media, protección pulpar ninguna. Color A2. Oclusión ajustada y pulida.');
  assert.equal(T.sentenceText('resina', M({ teeth: ['36', '37'], surfaces: ['O'], anesShown: true, anesthesia: { agent: 'lidocaine', label: 'Lidocaína 2%', carts: 1 }, values: { color: 'A3.5' } })), 'Restauración con resina · piezas 36 y 37 caras O. Anestesia lidocaína 2% × 1 cartucho. Color A3.5.', 'plural de piezas, singular de cartucho y sin técnica vacía');
  assert.equal(T.sentenceText('extraccion', M({ teeth: ['38'], anesShown: true, anesthesia: { none: true }, comment: 'Sin incidentes', commentShown: true, values: { tipo: 'Quirúrgica', hemostasia: 'Sutura', complicaciones: 'Ninguna', indicaciones: 'Sí' } })),
    'Extracción quirúrgica · pieza 38. Sin anestesia. Hemostasia sutura. Complicaciones ninguna. Indicaciones postoperatorias entregadas. Observaciones: Sin incidentes.');
  assert.equal(T.sentenceText('endodoncia', M({ teeth: ['46'], anesShown: true, anesthesia: { agent: 'lidocaine', label: 'Lidocaína 2%', carts: 1 }, values: { etapa: 'Instrumentación', conductos: '3', longitudes: 'MB 20, DB 19', irrigacion: ['Hipoclorito', 'EDTA'], medicacion: 'Hidróxido de calcio', provisional: 'Sí' } })),
    'Endodoncia · pieza 46. Anestesia lidocaína 2% × 1 cartucho. Etapa instrumentación. Conductos 3. Longitudes de trabajo MB 20, DB 19. Irrigación con hipoclorito y EDTA. Medicación intraconducto hidróxido de calcio. Obturación provisional colocada.');
  assert.equal(T.sentenceText('otro', M({ values: { que: 'Se realizó la apertura cameral.\nSegunda línea' }, teeth: ['16'], anesShown: true, anesthesia: { none: true } })), 'Se realizó la apertura cameral.\nSegunda línea. Pieza o zona: 16. Sin anestesia.', 'otro: el texto del doctor tal cual (con saltos de línea); se cierra con punto solo si hace falta');
  // Valores que no son opciones de la plantilla se ignoran (nada inventado ni inyectado).
  assert.equal(T.sentenceText('limpieza', M({ area: 'Boca completa', values: { placa: 'Inventada', hizo: ['Magia'] } })), 'Profilaxis · boca completa.');
  assert.equal(T.sentenceText('limpieza', M({ area: 'Boca completa', anesShown: false, anesthesia: ART })), 'Profilaxis · boca completa.', 'limpieza sin el renglón de anestesia no la escribe');
});

test('sentenceParts: cada espacio sabe si es obligatorio y se lee igual que se guarda', () => {
  const blanks = (id, m) => T.sentenceParts(id, M(m)).flatMap((pg) => pg.sentences.flatMap((s) => s.clauses.flatMap((c) => c.parts.filter((x) => typeof x === 'object'))));
  const r = blanks('resina', { anesShown: true });
  assert.deepEqual(r.filter((b) => b.required).map((b) => b.id), ['teeth', 'surfaces', 'agent'], 'resina: pieza, caras y anestesia');
  assert.ok(r.every((b) => !b.filled));
  assert.deepEqual(blanks('limpieza', {}).filter((b) => b.required), [], 'limpieza: la zona viene como «boca completa»; lo demás es opcional');
  assert.deepEqual(blanks('extraccion', { anesShown: true }).filter((b) => b.required).map((b) => b.id), ['tipo', 'teeth', 'agent']);
  assert.deepEqual(blanks('otro', { anesShown: true }).filter((b) => b.required).map((b) => b.id), ['que', 'agent']);
  const kinds = Object.fromEntries(blanks('resina', { anesShown: true, anesthesia: ART }).map((b) => [b.id, b.kind]));
  assert.deepEqual(kinds, { teeth: 'teeth', surfaces: 'surfaces', agent: 'agent', carts: 'carts', technique: 'technique', aislamiento: 'one', profundidad: 'one', proteccion: 'one', color: 'one', oclusion: 'one' });
});

test('blanksMissing: lo obligatorio según el procedimiento (las confirmaciones se piden al firmar)', () => {
  assert.deepEqual(T.blanksMissing('resina', M({ anesShown: true })), ['la pieza', 'la anestesia (o «Sin anestesia»)', 'algún dato de la nota (o un comentario)']);
  const r = M({ teeth: ['36'], anesShown: true, anesthesia: { none: true }, values: { color: 'A2' } });
  assert.deepEqual(T.blanksMissing('resina', r), ['las caras tratadas']);
  r.surfaces = ['O']; assert.deepEqual(T.blanksMissing('resina', r), []);
  assert.deepEqual(T.blanksMissing('limpieza', M({ area: 'Boca completa' })), ['algún dato de la nota (o un comentario)'], 'limpieza no exige anestesia');
  assert.deepEqual(T.blanksMissing('limpieza', M({ area: 'Boca completa', comment: 'Solo una nota', commentShown: true })), []);
  assert.deepEqual(T.blanksMissing('limpieza', M({ values: { placa: 'Escasa' }, anesShown: true, anesthesia: { agent: 'lidocaine', carts: null } })), ['los cartuchos de anestesia']);
  assert.deepEqual(T.blanksMissing('otro', M({ values: { que: 'x' }, anesShown: true, anesthesia: { none: true } })), [], 'otro: el sitio es opcional');
  assert.deepEqual(T.blanksMissing('otro', M({ anesShown: true, anesthesia: { none: true } })), ['qué se hizo']);
  assert.deepEqual(T.blanksMissing('extraccion', M({ teeth: ['38'], anesShown: true, anesthesia: { none: true }, values: { hemostasia: 'Sutura' } })), ['el tipo de extracción']);
  const e = M({ teeth: ['38'], anesShown: true, anesthesia: { none: true }, values: { tipo: 'Simple', complicaciones: 'Otra' } });
  assert.ok(T.blanksMissing('extraccion', e).includes('describir la complicación en el comentario'));
  e.comment = 'Fractura de tuberosidad'; assert.ok(!T.blanksMissing('extraccion', e).includes('describir la complicación en el comentario'));
});

test('estado: normalize acepta un estado v3 guardado sin perder el texto; la nota se deriva del procedimiento', () => {
  const v3 = JSON.parse(JSON.stringify(C.blank())); delete v3.proc; v3.did = { text: 'Apertura cameral realizada.', proposed: false }; v3.site.tooth = '36';
  const n = C.prefill(v3);
  assert.equal(n.did, 'Apertura cameral realizada. Pieza o zona: 36.', 'en «Otro» la pieza también se lee en la nota'); assert.equal(n.tooth, '36');
  assert.equal(C.stepStatus(v3, 'did'), 'done');
  // Un estado v3 vacío arranca sin procedimiento y la nota queda vacía.
  const vacio = JSON.parse(JSON.stringify(C.blank())); delete vacio.proc;
  assert.equal(C.prefill(vacio).did, undefined);
  // Nota editada a mano manda sobre la automática.
  const s = C.blank(); Object.assign(s.proc, { id: 'limpieza', auto: false, values: { placa: 'Escasa' } }); s.site.tooth = 'Boca completa';
  assert.equal(C.prefill(s).did, 'Profilaxis · boca completa. Placa escasa.', 'la nota que se guarda es la que se lee');
  s.proc.noteEdited = true; s.proc.note = 'Mi texto'; assert.equal(C.prefill(s).did, 'Profilaxis · boca completa. Placa escasa.', 'ya no hay «Editar texto»: la nota de una versión anterior no manda');
});

test('prefill: limpieza sin anestesia es «none», extracción quirúrgica es «surgery» y la simple sigue como anestesia', () => {
  const mk = (id, values) => { const s = C.blank(); Object.assign(s.proc, { id, auto: false, values }); s.allergies.done = true; return s; };
  const l = mk('limpieza', { placa: 'Escasa' }); l.site = { tooth: 'Boca completa', confirmed: true, at: 'x', proposed: false };
  const pl = C.prefill(l); assert.equal(pl.type, 'none'); assert.equal(pl.tooth, 'Boca completa'); assert.equal(pl.siteConfirmed, true); assert.equal(PS.siteError(pl.tooth), '');
  const e = mk('extraccion', { tipo: 'Quirúrgica' }); e.anesthesia = { agent: 'lidocaine', carts: 2, none: false, at: 'y', proposed: false };
  assert.equal(C.prefill(e).type, 'surgery'); assert.equal(C.prefill(e).agent, 'lidocaine');
  e.proc.values.tipo = 'Simple'; assert.equal(C.prefill(e).type, 'anesthesia');
  e.anesthesia = { agent: '', carts: null, none: true, at: 'y', proposed: false }; assert.equal(C.prefill(e).type, 'none');
  e.proc.values.tipo = 'Quirúrgica'; assert.equal(C.prefill(e).type, 'surgery', 'sin anestesia, una cirugía sigue siendo cirugía');
  // El registro de seguridad exige consentimiento y presión para ese tipo.
  assert.match(PS.build({ type: 'surgery', tooth: '38', siteConfirmed: true, allergiesReviewed: true }).error, /consentimiento/);
});

test('anestesia a medias y plantilla: cartuchos dictados en limpieza piden anestésico; Complicaciones «Otra» pide describirla', () => {
  const l = C.applyDictation((() => { const s = C.blank(); Object.assign(s.proc, { id: 'limpieza', auto: false, values: { placa: 'Escasa' } }); s.site.tooth = 'Boca completa'; return s; })(), C.parseDictation('dos cartuchos')).state;
  assert.equal(C.prefill(l).type, 'anesthesia', 'con cartuchos o propuesta de MILA no se manda «none»');
  assert.ok(T.blanksMissing('limpieza', C.noteModel(l)).includes('el anestésico'));
  const sola = C.blank(); Object.assign(sola.proc, { id: 'limpieza', auto: false }); assert.equal(C.prefill(sola).type, 'none');
  const e = C.blank(); Object.assign(e.proc, { id: 'extraccion', auto: false, values: { tipo: 'Simple', complicaciones: 'Otra' } }); Object.assign(e.site, { tooth: '38', confirmed: true }); e.anesthesia.none = true;
  assert.ok(T.blanksMissing('extraccion', C.noteModel(e)).includes('describir la complicación en el comentario'));
  e.proc.values.observaciones = 'Fractura de tuberosidad'; assert.ok(!T.blanksMissing('extraccion', C.noteModel(e)).includes('describir la complicación en el comentario'));
});

test('MILA: lo dictado va a «Observaciones» (o a «Qué se hizo» en «Otro») y la nota se redacta sola', () => {
  const s = C.blank(); Object.assign(s.proc, { id: 'limpieza', auto: false, values: { placa: 'Escasa' } }); s.site.tooth = 'Boca completa';
  const r = C.applyDictation(s, C.parseDictation('Paciente muy colaborador'));
  assert.equal(r.state.proc.values.observaciones, 'Paciente muy colaborador'); assert.equal(r.state.did.text, 'Profilaxis · boca completa. Placa escasa. Observaciones: Paciente muy colaborador.');
  assert.equal(C.stepStatus(r.state, 'did'), 'proposed');
  const o = C.applyDictation(C.blank(), { did: 'Hice una resina.' }); assert.equal(o.state.proc.id, 'otro'); assert.equal(o.state.proc.values.que, 'Hice una resina.');
  // En una limpieza la pieza dictada no pisa la zona.
  const t = C.applyDictation(s, { tooth: '36' }); assert.deepEqual(t.skipped.map((x) => x.key), ['site']); assert.equal(t.state.site.tooth, 'Boca completa');
});

test('revisión estática: sin innerHTML, copia idéntica, versiones y textos de pantalla', () => {
  for (const f of ['smyl-consulta-plantillas.js']) { assert.equal(read(f), read('mobile/www/' + f)); assert.doesNotMatch(read(f), /innerHTML|document\./); }
  const sw = read('sw.js'), app = read('app.html');
  assert.match(sw, /-servicio-tipo-consulta-v1(?:-[a-z0-9]+)*-nota-con-espacios-v1(?:-[a-z0-9]+)*-nota-formato-v2(?:-[a-z0-9]+)*-servicio-botones-v1(?:-[a-z0-9]+)*';/);
  assertAssetVersionAtLeast(sw, 'smyl-consulta-plantillas.js', 5, 'sw.js'); assertAssetVersionAtLeast(app, 'smyl-consulta-plantillas.js', 5, 'app.html');
  assert.ok(app.indexOf('smyl-consulta-plantillas.js') < app.indexOf('smyl-protocol-checklist.js'), 'las plantillas cargan antes de la lista');
  assert.match(read('smyl-consulta-plantillas.js'), /PROPUESTA/);
  const css = read('smyl-protocol-checklist.css');
  assert.match(css, /container-type:inline-size/); assert.match(css, /@container pcwrap/);
  assert.doesNotMatch(css, /(?<!sans-)serif|Georgia|Source Serif/i, 'una sola tipografía en la nota: la de la app');
  assert.match(css, /\.nt-paper\{[^}]*font-size:16px[^}]*line-height:1\.75/); assert.match(css, /\.nt-bl\{[^}]*text-decoration:underline dotted/, 'el espacio es texto con subrayado punteado, no una caja');
});

/* ---------- Pantalla ---------- */
async function abrir(browser, width, query, height = 900) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 }); page.setDefaultTimeout(5000);
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(pathToFileURL(root + 'tests/fixtures/smyl-consulta-procedimiento-preview.html').href + '?' + query);
  await page.waitForSelector('.pc-wrap'); await page.waitForTimeout(150);
  // La tarjeta abre en «Antes» (servicio, material y seguridad); estas pruebas trabajan sobre la nota, que está en «Durante».
  await page.click('[data-stage="2"]');
  return { page, errs };
}
const paper = (page) => page.$eval('.nt-paper', (e) => e.innerText.replace(/\s+/g, ' ').trim());
const shot = async (page, name) => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: SHOTS + '/' + name + '.png', fullPage: true }); };
const pick = async (page, blank, option) => { await page.click(`[data-blank="${blank}"]`); await page.click(`.nt-opt:text-is("${option}")`); };

test('limpieza: boca completa, sin odontograma, espacios que se tocan, nota con la zona y comentario o anestesia a pedido', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, 1100, 'servicio=' + encodeURIComponent('Limpieza dental'));
    const t = async (s) => page.locator(s).count();
    assert.equal(await t('.pc-map'), 0, 'sin odontograma'); assert.equal(await t('.pc-surf-b'), 0); assert.equal(await t('.nt-pop'), 0, 'ninguna ventana abierta al inicio');
    await page.click('[data-stage="1"]'); assert.match((await page.innerText('.nt-proc')).replace(/\s+/g, ' '), /Antes.*Limpieza dental.*Otro servicio/i); assert.equal(await t('.nt-svc-opt'), 0, 'con el servicio elegido la lista queda plegada'); assert.equal(await page.locator('.nt-change').count(), 0, 'no hay menú de procedimiento: el formato sale del servicio'); assert.doesNotMatch(await page.textContent('.pc-wrap'), /Procedimiento|Formato de nota/); await page.click('[data-stage="2"]');
    assert.equal(await t('[data-blank="agent"]'), 0, 'limpieza no lleva renglón de anestesia por omisión');
    assert.equal(await page.getAttribute('.pc-allergy', 'data-tone'), 'alert'); assert.match(await page.textContent('.pc-allergy'), /Penicilina/);
    assert.match(await page.textContent('.nt-who'), /Paciente de prueba.*Cita 10:30/);
    assert.equal(await page.textContent('.nt-h'), 'Profilaxis · boca completa.');
    assert.match(await page.textContent('.pc-missing'), /^Falta 2: confirmar paciente, sitio y alergias, algún dato de la nota/, 'el servicio de la cita ya llega elegido: no hay «confirmar el servicio»'); assert.equal(await page.locator('[data-step=services] .pc-accept:visible').count(), 0);
    assert.equal(await page.locator('.nt-paper [data-blank="placa"]').count(), 0, 'un espacio opcional vacío no va dentro de la oración');
    assert.equal(await page.textContent('.nt-opt-chip[data-blank="placa"]'), '+ Placa', 'se ofrece como ficha bajo la nota'); assert.doesNotMatch(await page.textContent('.pc-wrap'), /opcional/i, 'la palabra «opcional» ya no aparece');
    assert.match(await page.textContent('.nt-optrow'), /^Agregar si hizo falta:/);
    await page.click('[data-stage="2"]');
    // Un espacio se abre con un toque: ✓ en lo elegido, se cierra y el foco vuelve al espacio.
    await page.click('[data-blank="placa"]');
    assert.equal(await page.getAttribute('[data-blank="placa"]', 'aria-expanded'), 'true');
    assert.deepEqual(await page.locator('.nt-pop .nt-opt').allTextContents(), ['Escasa', 'Moderada', 'Abundante']);
    await page.click('.nt-opt:text-is("Moderada")');
    assert.equal(await t('.nt-pop'), 0); assert.equal(await page.textContent('[data-blank="placa"]'), 'moderada');
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('data-blank')), 'placa', 'el foco vuelve al espacio');
    assert.equal(await page.getAttribute('[data-blank="placa"]', 'aria-expanded'), 'false');
    await page.click('[data-blank="placa"]'); assert.equal(await page.getAttribute('.nt-opt.is-on', 'aria-selected'), 'true'); await page.keyboard.press('Escape'); assert.equal(await t('.nt-pop'), 0, 'Esc cierra');
    // Clic fuera cierra.
    await page.click('[data-blank="sarro"]'); await page.mouse.click(5, 5); assert.equal(await t('.nt-pop'), 0);
    for (const [k, v] of [['sarro', 'Supragingival'], ['sangrado', 'Localizado'], ['encias', 'Sanas']]) await pick(page, k, v);
    // Varias opciones: casillas, la ventana sigue abierta hasta «Listo».
    await page.click('[data-blank="hizo"]'); await page.click('.nt-opt:text-is("Ultrasonido")'); await page.click('.nt-opt:text-is("Pulido")'); assert.equal(await t('.nt-pop'), 1);
    await page.click('.nt-opt:text-is("Instrucción de higiene")'); await page.click('.nt-done'); assert.equal(await t('.nt-pop'), 0);
    // Zona: boca completa por omisión; cuadrantes y arcadas en la lista.
    await page.click('[data-blank="scope"]'); assert.equal(await page.locator('.nt-pop .nt-opt').count(), 7); assert.equal(await page.getAttribute('.nt-opt.is-on', 'aria-selected'), 'true');
    await page.click('.nt-opt:text-is("Arcada superior")');
    assert.equal(await paper(page), 'Profilaxis · arcada superior. Placa moderada, sarro supragingival, sangrado al sondeo localizado. Encías sanas. Se realizó ultrasonido y pulido. Se dio instrucción de higiene.');
    // Fichas «+ Anestesia» y «+ Comentario» bajo la nota (lo ya llenado ya no es ficha).
    assert.deepEqual(await page.locator('.nt-optrow .nt-opt-chip').allTextContents(), ['+ Anestesia', '+ Comentario']); assert.equal(await page.getAttribute('.nt-optrow', 'data-options'), 'Anestesia,Comentario');
    await page.click('.nt-opt-chip[data-add="Comentario"]'); await page.fill('.nt-pop textarea', 'Paciente colaborador'); await page.click('.nt-done');
    assert.match(await paper(page), /Observaciones: Paciente colaborador\.$/);
    await page.click('.nt-opt-chip[data-add="Anestesia"]'); assert.ok(await t('[data-blank="agent"].is-open') === 1 && await t('.nt-pop .nt-opt') > 0, '«+ Anestesia» agrega el renglón y abre la anestesia directo'); await page.keyboard.press('Escape');
    await shot(page, 'consulta-limpieza-llena-escritorio');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('resina: odontograma en una ventana (varias piezas y caras M O D V L/P), anestesia en la frase y nota con las caras', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, 1100, 'servicio=' + encodeURIComponent('Resina clase II'));
    assert.equal(await page.evaluate(() => window.__api.state().proc.id), 'resina');
    assert.equal(await page.locator('.pc-map').count(), 0, 'el odontograma solo aparece al tocar la pieza');
    assert.ok(await page.$eval('[data-blank="teeth"]', (b) => b.classList.contains('is-req')), 'la pieza falta: ámbar');
    await page.click('[data-blank="teeth"]');
    assert.equal(await page.locator('.nt-pop .pc-map .dr-tooth').count(), 32);
    assert.deepEqual(await page.locator('.nt-pop .pc-surf-b').allTextContents(), ['M', 'O', 'D', 'V', 'L/P']);
    await page.click('.pc-map [data-tooth="36"]'); await page.click('.pc-map [data-tooth="37"]');
    await page.click('.pc-surf-b:text-is("O")'); await page.click('.pc-surf-b:text-is("D")');
    assert.equal(await page.getAttribute('.pc-surf-b:text-is("O")', 'aria-pressed'), 'true');
    await page.keyboard.press('Escape');
    assert.equal(await page.textContent('.nt-h'), 'Restauración con resina · piezas 36 y 37 caras O-D.');
    await page.click('[data-blank="agent"]'); await page.click('.nt-opt:text-is("Articaína 4%")');
    assert.equal(await page.textContent('[data-pc-carts]'), '1'); await page.click('[aria-label="Más cartuchos"]'); assert.equal(await page.textContent('[data-pc-carts]'), '2'); await page.keyboard.press('Escape');
    await pick(page, 'technique', 'Troncular');
    for (const [k, v] of [['aislamiento', 'Absoluto'], ['color', 'A2']]) await pick(page, k, v);
    assert.equal(await paper(page), 'Restauración con resina · piezas 36 y 37 caras O-D. Anestesia articaína 4% × 2 cartuchos, técnica troncular. Aislamiento absoluto. Color A2.');
    assert.deepEqual(await page.locator('.nt-optrow .nt-opt-chip').allTextContents(), ['+ Profundidad', '+ Protección pulpar', '+ Oclusión', '+ Comentario'], 'lo que no se llenó no deja palabras sueltas: son fichas');
    // Cambiar a otro procedimiento: el menú manda y deja de seguir al servicio.
    await page.evaluate(() => window.__api.setFormat('endodoncia'));
    assert.equal(await page.locator('[data-blank="surfaces"]').count(), 0, 'endodoncia no pide caras'); assert.equal(await page.evaluate(() => window.__api.state().proc.id), 'endodoncia');
    await page.evaluate(() => window.__api.setFormat('limpieza')); assert.equal(await page.locator('[data-blank="teeth"]').count(), 0, 'al volver a limpieza no hay pieza');
    await page.click('[data-blank="scope"]'); assert.equal(await page.locator('.pc-map').count(), 0, 'limpieza: zonas, no odontograma');
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('capturas y medidas: escritorio y panel angosto (≈430 px) sin scroll horizontal; hoja inferior en celular', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    for (const [nombre, servicio] of [['limpieza', 'Limpieza dental'], ['resina', 'Resina clase II']]) {
      for (const [ancho, etiqueta] of [[1100, 'escritorio'], [430, 'panel']]) {
        const { page, errs } = await abrir(browser, ancho, 'servicio=' + encodeURIComponent(servicio) + '&alergia=unknown');
        const m = await page.evaluate(() => ({ sinScroll: document.documentElement.scrollWidth <= window.innerWidth, tono: document.querySelector('.pc-allergy').dataset.tone,
          minBtn: Math.min(...[...document.querySelectorAll('.pc-wrap button')].filter((b) => b.offsetParent && !b.classList.contains('nt-bl')).map((b) => b.getBoundingClientRect().height)),
          minBlank: Math.min(...[...document.querySelectorAll('.nt-bl')].map((b) => b.getBoundingClientRect().height)) }));
        assert.ok(m.sinScroll, `${nombre} ${etiqueta}: sin scroll horizontal`); assert.ok(m.minBtn >= (ancho < 640 ? 44 : 28), `${nombre} ${etiqueta}: botones ${m.minBtn}`); assert.ok(m.minBlank >= (ancho < 640 ? 44 : 22), `${nombre} ${etiqueta}: espacios de la nota (texto en línea) ${m.minBlank}`); assert.equal(m.tono, 'unknown');
        await page.click('[data-blank="' + (nombre === 'resina' ? 'teeth' : 'placa') + '"]');
        const pop = await page.$eval('.nt-pop', (e) => { const r = e.getBoundingClientRect(); return { sheet: e.classList.contains('is-sheet'), dentro: r.left >= 0 && r.right <= window.innerWidth, abajo: Math.abs(r.bottom - window.innerHeight) < 2 }; });
        assert.ok(pop.dentro, `${nombre} ${etiqueta}: la ventana cabe en pantalla`);
        if (ancho < 640) { assert.ok(pop.sheet && pop.abajo, 'en celular es una hoja desde abajo'); assert.equal(await page.locator('.nt-scrim').count(), 1); } else assert.ok(!pop.sheet);
        await page.keyboard.press('Escape'); assert.equal(await page.locator('.nt-scrim').count(), 0);
        await shot(page, `consulta-${nombre}-${etiqueta}`); assert.deepEqual(errs, []); await page.close();
      }
    }
  } finally { await browser.close(); }
});

test('la plantilla deja de seguir al servicio al escribir datos; cambiar de «Otro» no pierde el texto; bloqueo visible', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    let { page } = await abrir(browser, 1100, 'servicio=' + encodeURIComponent('Consulta y valoración'));
    assert.equal(await page.evaluate(() => window.__api.state().proc.id), 'otro');
    await page.fill('[data-que]', 'Se hizo algo importante');
    assert.equal(await page.evaluate(() => window.__api.state().proc.auto), false, 'escribir datos apaga el seguimiento del servicio');
    await page.evaluate(() => window.__api.setFormat('resina'));
    assert.equal(await page.evaluate(() => window.__api.state().proc.values.observaciones), 'Se hizo algo importante');
    assert.match(await page.textContent('.pc-msg'), /pasó a «Observaciones»/); assert.match(await paper(page), /Observaciones: Se hizo algo importante\./);
    await page.close();
    ({ page } = await abrir(browser, 1100, 'sinconfirmar=1&servicio=' + encodeURIComponent('Limpieza dental')));
    // Defensa (un estado viejo guardado con el servicio «por confirmar»): «Revisar y guardar» avisa y el foco va a «Confirmar servicio».
    assert.match(await page.textContent('.pc-missing'), /^Falta \d: confirmar el servicio, /);
    await page.click('.pc-save'); assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Confirmar servicio');
    assert.equal(await page.locator('.nt-sign:visible').count(), 0, 'sin servicio confirmado no se abre la firma');
    await page.close();
  } finally { await browser.close(); }
});

test('«Otro»: cuadro «¿Qué se hizo?» que crece, zona opcional y anestesia obligatoria con «Sin anestesia» como primera opción; la técnica vacía no deja palabras colgando', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, 1100, 'servicio=' + encodeURIComponent('Consulta y valoración'));
    assert.equal(await page.evaluate(() => window.__api.state().proc.id), 'otro');
    assert.equal(await page.getAttribute('[data-que]', 'placeholder'), '¿Qué se hizo?'); assert.equal(await page.locator('[data-blank="que"]').count(), 0, 'ya no es un espacio en la oración');
    assert.equal(await paper(page), 'Anestesia elegir.', 'la anestesia es un espacio obligatorio, sin «+ Anestesia»'); assert.deepEqual(await page.locator('.nt-optrow .nt-opt-chip').allTextContents(), ['+ Pieza o zona']);
    assert.ok(await page.$eval('[data-blank="agent"]', (b) => b.classList.contains('is-req')));
    assert.equal(await page.locator('[data-add]').count(), 0);
    assert.match(await page.textContent('.pc-missing'), /qué se hizo.*la anestesia \(o «Sin anestesia»\)/);
    const h0 = await page.$eval('[data-que]', (e) => e.getBoundingClientRect().height);
    await page.fill('[data-que]', 'Línea 1\nLínea 2\nLínea 3\nLínea 4\nLínea 5\nLínea 6'); const h1 = await page.$eval('[data-que]', (e) => e.getBoundingClientRect().height);
    assert.ok(h1 > h0 + 40, 'el cuadro crece con el texto: ' + h0 + ' → ' + h1);
    assert.equal(await page.evaluate(() => document.activeElement.hasAttribute('data-que')), true, 'escribir no pierde el foco');
    // Una «Otro» sin tocar la anestesia NUNCA se manda como «none»: se pide ASA/presión como en cualquier anestesia.
    assert.equal(await page.evaluate(() => window.SmylProtocolChecklist.prefill(window.__api.state()).type), 'anesthesia');
    await page.click('[data-blank="agent"]'); assert.equal(await page.locator('.nt-pop .nt-opt').first().textContent(), 'Sin anestesia', '«Sin anestesia» es la primera opción');
    await page.click('.nt-opt:text-is("Articaína 4%")'); await page.keyboard.press('Escape');
    assert.equal(await paper(page), 'Anestesia articaína 4% × 1 cartucho.'); assert.equal(await page.textContent('.nt-opt-chip[data-blank="technique"]'), '+ Técnica de anestesia');
    await page.click('[data-blank="technique"]'); await page.click('.nt-opt:text-is("Troncular")');
    assert.equal(await paper(page), 'Anestesia articaína 4% × 1 cartucho, técnica troncular.');
    assert.equal(await page.evaluate(() => window.__api.state().did.text), 'Línea 1\nLínea 2\nLínea 3\nLínea 4\nLínea 5\nLínea 6. Anestesia articaína 4% × 1 cartucho, técnica troncular.');
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('al cambiar de servicio no se pierde nada: caras de resina → «Otro», zona de limpieza → resina, y texto largo no se recorta', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    // Resina con caras → sin servicio («Otro»): las caras pasan al texto.
    let { page, errs } = await abrir(browser, 1100, 'servicio=' + encodeURIComponent('Resina clase II') + '&confirmado=1');
    await page.click('[data-blank="teeth"]'); await page.click('.pc-map [data-tooth="36"]'); await page.click('.pc-surf-b:text-is("O")'); await page.click('.pc-surf-b:text-is("D")'); await page.keyboard.press('Escape');
    await pick(page, 'color', 'A2');
    await page.click('[data-stage="1"]'); await page.click('.pc-svc-chip');
    let s = await page.evaluate(() => window.__api.state()); assert.equal(s.proc.id, 'otro'); assert.match(s.proc.values.que, /Color: A2/); assert.match(s.proc.values.que, /Caras: O-D/); assert.equal(s.site.tooth, '36', 'la pieza se conserva');
    assert.match(await page.textContent('.pc-msg'), /pasó a «¿Qué se hizo\?»/);
    await page.close();
    // Limpieza con zona → Resina: la zona pasa a Observaciones (setProc vacía el sitio).
    ({ page, errs } = await abrir(browser, 1100, 'servicio=' + encodeURIComponent('Limpieza dental') + '&confirmado=1'));
    await page.click('[data-blank="scope"]'); await page.click('.nt-opt:text-is("Arcada superior")');
    await page.click('[data-stage="1"]'); await page.click('.pc-svc-chip'); await page.click('.nt-svc-change'); await page.click('.nt-svc-opt:has(.nt-opt-n:text-is("Resina clase II"))');
    s = await page.evaluate(() => window.__api.state()); assert.equal(s.proc.id, 'resina'); assert.match(s.proc.values.observaciones, /Zona: Arcada superior/); assert.match(await page.textContent('.pc-msg'), /pasó a «Observaciones»/);
    await page.close();
    // Resina en pieza 36 → Limpieza: la pieza pasa a Observaciones (setProc la reemplaza por la zona).
    ({ page, errs } = await abrir(browser, 1100, 'servicio=' + encodeURIComponent('Resina clase II') + '&confirmado=1'));
    await page.click('[data-blank="teeth"]'); await page.click('.pc-map [data-tooth="36"]'); await page.keyboard.press('Escape');
    await pick(page, 'color', 'A2');
    await page.click('[data-stage="1"]'); await page.click('.pc-svc-chip'); await page.click('.nt-svc-change'); await page.click('.nt-svc-opt:has(.nt-opt-n:text-is("Limpieza dental"))');
    s = await page.evaluate(() => window.__api.state()); assert.equal(s.proc.id, 'limpieza'); assert.match(s.proc.values.observaciones, /Pieza: 36/); assert.match(s.proc.values.observaciones, /Color: A2/);
    await page.close();
    // Texto largo: si no cabe, no se corta nada y el formato no cambia (se avisa).
    ({ page, errs } = await abrir(browser, 1100, 'servicio=' + encodeURIComponent('Resina clase II') + '&confirmado=1'));
    const largo = 'x'.repeat(995); await pick(page, 'color', 'A2'); await page.evaluate((t) => { window.__api.state().proc.values.observaciones = t; }, largo);
    await page.click('[data-stage="1"]'); await page.click('.pc-svc-chip');
    s = await page.evaluate(() => window.__api.state()); assert.equal(s.proc.id, 'resina', 'no cambia si lo capturado no cabe'); assert.equal(s.proc.values.observaciones, largo, 'el texto queda completo'); assert.equal(s.proc.values.color, 'A2'); assert.match(await page.textContent('.pc-msg'), /no cambió con el servicio/);
    assert.deepEqual(errs, []); await page.close();
  } finally { await browser.close(); }
});

test('mientras se firma no se mueve el formato: quitar el servicio no hace nada', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, 1100, 'servicio=' + encodeURIComponent('Limpieza dental') + '&confirmado=1');
    await pick(page, 'placa', 'Moderada'); await page.click('[data-stage="1"]'); await page.check('.nt-safety input[type=checkbox]'); await page.click('.pc-save'); await page.click('.pc-sign-go');
    await page.waitForFunction(() => window.__saves.length === 1 || document.querySelector('.pc-sign-go').disabled);
    assert.equal(await page.evaluate(() => document.querySelector('.pc-sign-go').disabled), true, 'se está firmando');
    const antes = await page.evaluate(() => JSON.stringify([window.__api.state().proc, window.__api.state().service.items]));
    assert.equal(await page.isDisabled('.pc-svc-chip'), true); assert.equal(await page.isDisabled('.nt-svc-change'), true);
    await page.click('[data-stage="1"]'); await page.click('.pc-svc-chip', { force: true });
    assert.equal(await page.evaluate(() => JSON.stringify([window.__api.state().proc, window.__api.state().service.items])), antes);
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('«Otro» sin tocar: prefill es «anesthesia» (nunca «none») y falta la anestesia; elegir «Sin anestesia» sí la decide', () => {
  const o = C.blank(); Object.assign(o.proc, { id: 'otro', auto: false, values: { que: 'Algo' } });
  assert.equal(C.prefill(o).type, 'anesthesia'); assert.ok(T.blanksMissing('otro', C.noteModel(o)).includes('la anestesia (o «Sin anestesia»)'));
  o.anesthesia.none = true; assert.equal(C.prefill(o).type, 'none'); assert.ok(!T.blanksMissing('otro', C.noteModel(o)).includes('la anestesia (o «Sin anestesia»)'));
});

test('el formato sigue al servicio aunque ya se haya tocado la nota: sin menú de procedimiento, lo capturado nunca se pierde', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, 1100, 'servicio=' + encodeURIComponent('Limpieza dental') + '&confirmado=1');
    const st = () => page.evaluate(() => { const s = window.__api.state(); return { id: s.proc.id, auto: s.proc.auto, values: s.proc.values, did: s.did.text }; });
    await pick(page, 'placa', 'Moderada'); assert.equal((await st()).auto, false, 'tocar la nota apaga el seguimiento automático');
    // Quitar el servicio → «Otro»; lo capturado pasa a «¿Qué se hizo?».
    await page.click('[data-stage="1"]'); await page.click('.pc-svc-chip'); let e = await st(); assert.equal(e.id, 'otro'); assert.match(e.values.que, /Placa: Moderada/); assert.match(await page.textContent('.pc-msg'), /cambió con el servicio/);
    assert.equal(await page.inputValue('[data-que]'), e.values.que);
    // Servicio sin tipo declarado y sin pista en el nombre → «Otro»; «Extracción de muela» declara «extraccion» → plantilla de extracción.
    assert.equal(await page.locator('.nt-svc-opt').count(), 0, 'sin servicio la lista queda cerrada'); assert.equal(await page.textContent('.nt-svc-change'), 'Elegir servicio'); await page.click('.nt-svc-change'); assert.ok(await page.locator('.nt-svc-opt').count() > 0, 'al tocar «Elegir servicio» se abre la lista');
    await page.click('.nt-svc-opt:has(.nt-opt-n:text-is("Extracción de muela"))'); await page.waitForTimeout(100);
    e = await st(); assert.equal(e.id, 'extraccion'); assert.match(e.values.observaciones, /Placa: Moderada/);
    // Extracción «Quirúrgica» → ruta de cirugía (consentimiento y presión).
    await page.click('[data-stage="2"]'); await pick(page, 'tipo', 'Quirúrgica'); assert.equal(await page.evaluate(() => window.SmylProtocolChecklist.prefill(window.__api.state()).type), 'surgery');
    // Cambiar a Resina: la plantilla sigue al servicio y la pieza elegida se conserva.
    await page.click('[data-stage="2"]'); await page.click('[data-blank="teeth"]'); await page.click('.pc-map [data-tooth="38"]'); await page.keyboard.press('Escape');
    await page.click('[data-stage="1"]'); await page.click('.pc-svc-chip'); await page.click('.nt-svc-change'); await page.click('.nt-svc-opt:has(.nt-opt-n:text-is("Resina clase II"))');
    e = await st(); assert.equal(e.id, 'resina'); assert.equal(await page.evaluate(() => window.__api.state().site.tooth), '38');
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('formato de la nota: una sola tipografía, 16 px, espacios en línea (texto azul punteado) y puntuación pegada', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, 1100, 'servicio=' + encodeURIComponent('Aplicación de flúor'));
    assert.equal(await page.evaluate(() => window.__api.state().proc.id), 'limpieza', 'flúor es una limpieza, no «Otro»');
    await pick(page, 'placa', 'Moderada');   // un espacio vacío es ficha; ya llenado es texto en línea
    const m = await page.evaluate(() => {
      const paper = document.querySelector('.nt-paper'), bl = document.querySelector('.nt-paper [data-blank="placa"]'), cs = getComputedStyle(bl), ps = getComputedStyle(paper);
      return { fam: [...new Set([paper, bl, document.querySelector('.nt-h'), document.querySelector('.nt-close'), document.querySelector('.nt-foot')].map((e) => getComputedStyle(e).fontFamily))].length, paperPx: ps.fontSize, blPx: cs.fontSize, lh: ps.lineHeight, bg: cs.backgroundColor, deco: cs.textDecorationLine + ' ' + cs.textDecorationStyle, padY: cs.paddingTop + cs.paddingBottom, borde: cs.borderTopWidth };
    });
    assert.equal(m.fam, 1, 'una sola familia en la tarjeta'); assert.equal(m.paperPx, '16px'); assert.equal(m.blPx, '16px'); assert.equal(m.lh, '28px');
    assert.equal(m.bg, 'rgba(0, 0, 0, 0)', 'sin caja'); assert.equal(m.deco, 'underline dotted'); assert.equal(m.padY, '0px0px'); assert.equal(m.borde, '0px');
    const fam = await page.$eval('.nt-paper', (e) => getComputedStyle(e).fontFamily); assert.doesNotMatch(fam, /Source|Georgia/);
    // Puntuación pegada: el texto de la nota no deja espacio antes de «.» ni de «,».
    assert.doesNotMatch(await paper(page), / [.,]/);
    assert.match(await page.textContent('.nt-head .nt-who b'), /Paciente de prueba/); assert.equal(await page.locator('.nt-kicker').count(), 0, 'sin el rótulo «Consulta de hoy»');
    await shot(page, 'consulta-flúor-escritorio');
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('alergias nunca en blanco: sin lectura dice «No se pudo cargar»', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page } = await abrir(browser, 430, 'alergia=error');
    assert.equal(await page.textContent('.pc-allergy-text'), 'Alergias: No se pudo cargar'); assert.equal(await page.getAttribute('.pc-allergy', 'data-tone'), 'error');
  } finally { await browser.close(); }
});

test('limpieza: la zona siempre es válida para el registro (boca completa por omisión)', () => {
  const s = C.blank(); Object.assign(s.proc, { id: 'limpieza', auto: false, values: { placa: 'Escasa' } }); s.site.tooth = 'Boca completa';
  assert.equal(PS.siteError(C.prefill(s).tooth), '');
  assert.deepEqual(T.blanksMissing('limpieza', C.noteModel(s)), []);
});
