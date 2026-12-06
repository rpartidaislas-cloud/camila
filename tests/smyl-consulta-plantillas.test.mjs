// Consulta por procedimiento: plantillas (lógica pura) y la pantalla que las usa. Las plantillas son una PROPUESTA pendiente
// del responsable clínico (docs/MATRIZ_CLINICA_PROCEDIMIENTOS.html): estas pruebas fijan el comportamiento del diseño, no una norma.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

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

test('noteText: redacta con lo marcado y omite lo que no se llenó', () => {
  const limp = T.noteText('limpieza', { placa: 'Moderada', sarro: 'Supragingival', sangrado: 'Localizado', encias: 'Sanas', hizo: ['Ultrasonido', 'Pulido', 'Flúor', 'Instrucción de higiene'] }, { site: 'boca completa' });
  assert.equal(limp, 'Profilaxis, boca completa. Placa moderada, sarro supragingival, sangrado al sondeo localizado. Encías sanas. Se realizó ultrasonido, pulido y flúor. Se dio instrucción de higiene.');
  assert.equal(T.noteText('limpieza', { placa: 'Escasa', sarro: 'No' }, { site: 'boca completa' }), 'Profilaxis, boca completa. Placa escasa, sin sarro.', 'sin encías, sin acciones: no se inventan');
  const res = T.noteText('resina', { aislamiento: 'Absoluto', profundidad: 'Media', proteccion: 'No', color: 'A2', oclusion: 'Ajustada y pulida' }, { site: 'pieza 36', surfaces: ['O', 'D'], anesthesiaText: 'Articaína 4%, 2 cartuchos' });
  assert.equal(res, 'Restauración con resina, pieza 36, caras O-D. Anestesia: Articaína 4%, 2 cartuchos. Aislamiento absoluto. Cavidad de profundidad media, sin protección pulpar. Resina color A2. Oclusión ajustada y pulida.');
  assert.equal(T.noteText('resina', { color: 'A3.5' }, { site: 'pieza 16' }), 'Restauración con resina, pieza 16. Resina color A3.5.');
  assert.equal(T.noteText('extraccion', { tipo: 'Quirúrgica', hemostasia: 'Sutura', complicaciones: 'Ninguna', indicaciones: 'Sí' }, { site: 'pieza 38', anesthesiaText: 'Sin anestesia', observaciones: 'Sin incidentes' }),
    'Extracción quirúrgica, pieza 38. Sin anestesia. Hemostasia con sutura. Sin complicaciones. Se entregaron indicaciones postoperatorias. Observaciones: Sin incidentes.');
  assert.equal(T.noteText('endodoncia', { etapa: 'Instrumentación', conductos: '3', longitudes: 'MB 20, DB 19', irrigacion: ['Hipoclorito', 'EDTA'], medicacion: 'Hidróxido de calcio', provisional: 'Sí' }, { site: 'pieza 46' }),
    'Endodoncia, pieza 46. Etapa: instrumentación. Conductos: 3. Longitudes de trabajo: MB 20, DB 19. Irrigación con hipoclorito y EDTA. Medicación intraconducto con hidróxido de calcio. Se colocó obturación provisional.');
  assert.equal(T.noteText('otro', { que: 'Se realizó la apertura cameral.\nSegunda línea' }, { observaciones: 'Ojo' }), 'Se realizó la apertura cameral.\nSegunda línea Observaciones: Ojo.', 'otro: el texto del doctor tal cual');
  // Valores que no son opciones de la plantilla se ignoran (nada inventado ni inyectado).
  assert.equal(T.noteText('limpieza', { placa: 'Inventada', hizo: ['Magia'] }, { site: 'boca completa' }), 'Profilaxis, boca completa.');
  assert.deepEqual(T.siteLabel('resina', { teeth: ['36', '37'], surfaces: ['D', 'O'] }), { site: 'piezas 36 y 37', surfaces: 'O-D' });
  assert.deepEqual(T.siteLabel('limpieza', { scope: 'Arcada superior' }), { site: 'arcada superior', surfaces: '' });
});

test('missing: avisa de sitio, contenido y anestesia según el procedimiento', () => {
  const base = () => ({ proc: { values: {}, surfaces: [] }, site: { tooth: '', confirmed: false }, anesthesia: { agent: '', carts: null, none: false }, allergies: { done: false } });
  assert.deepEqual(T.missing('resina', base()), ['la pieza', 'qué se hizo (al menos un dato o una observación)', 'la anestesia (o «Sin anestesia»)', 'revisar las alergias']);
  const r = base(); r.site = { tooth: '36', confirmed: false }; r.proc.values.color = 'A2'; r.anesthesia.none = true; r.allergies.done = true;
  assert.deepEqual(T.missing('resina', r), ['confirmar la pieza', 'las caras tratadas']);
  r.site.confirmed = true; r.proc.surfaces = ['O']; assert.deepEqual(T.missing('resina', r), []);
  const l = base(); l.site = { tooth: 'Boca completa', confirmed: false }; l.allergies.done = true;
  assert.deepEqual(T.missing('limpieza', l), ['confirmar la zona', 'qué se hizo (al menos un dato o una observación)'], 'limpieza no exige anestesia');
  l.proc.values.observaciones = 'Solo una nota'; l.site.confirmed = true; assert.deepEqual(T.missing('limpieza', l), []);
  l.anesthesia.agent = 'lidocaine'; assert.deepEqual(T.missing('limpieza', l), ['los cartuchos de anestesia']);
  const o = base(); o.proc.values.que = 'x'; o.allergies.done = true; o.anesthesia.none = true; assert.deepEqual(T.missing('otro', o), [], 'otro: el sitio es opcional');
});

test('estado: normalize acepta un estado v3 guardado sin perder el texto; la nota se deriva del procedimiento', () => {
  const v3 = JSON.parse(JSON.stringify(C.blank())); delete v3.proc; v3.did = { text: 'Apertura cameral realizada.', proposed: false }; v3.site.tooth = '36';
  const n = C.prefill(v3);
  assert.equal(n.did, 'Apertura cameral realizada.'); assert.equal(n.tooth, '36');
  assert.equal(C.stepStatus(v3, 'did'), 'done');
  // Un estado v3 vacío arranca sin procedimiento y la nota queda vacía.
  const vacio = JSON.parse(JSON.stringify(C.blank())); delete vacio.proc;
  assert.equal(C.prefill(vacio).did, undefined);
  // Nota editada a mano manda sobre la automática.
  const s = C.blank(); Object.assign(s.proc, { id: 'limpieza', auto: false, values: { placa: 'Escasa' } }); s.site.tooth = 'Boca completa';
  assert.equal(C.prefill(s).did, 'Profilaxis, boca completa. Placa escasa.');
  s.proc.noteEdited = true; s.proc.note = 'Mi texto'; assert.equal(C.prefill(s).did, 'Mi texto');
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
  assert.ok(T.missing('limpieza', l).includes('el anestésico'));
  const sola = C.blank(); Object.assign(sola.proc, { id: 'limpieza', auto: false }); assert.equal(C.prefill(sola).type, 'none');
  const e = { proc: { values: { complicaciones: 'Otra' }, surfaces: [] }, site: { tooth: '38', confirmed: true }, anesthesia: { none: true }, allergies: { done: true } };
  assert.ok(T.missing('extraccion', e).includes('describir la complicación en observaciones'));
  e.proc.values.observaciones = 'Fractura de tuberosidad'; assert.ok(!T.missing('extraccion', e).includes('describir la complicación en observaciones'));
});

test('MILA: lo dictado va a «Observaciones» (o a «Qué se hizo» en «Otro») y la nota se redacta sola', () => {
  const s = C.blank(); Object.assign(s.proc, { id: 'limpieza', auto: false, values: { placa: 'Escasa' } }); s.site.tooth = 'Boca completa';
  const r = C.applyDictation(s, C.parseDictation('Paciente muy colaborador'));
  assert.equal(r.state.proc.values.observaciones, 'Paciente muy colaborador'); assert.equal(r.state.did.text, 'Profilaxis, boca completa. Placa escasa. Observaciones: Paciente muy colaborador.');
  assert.equal(C.stepStatus(r.state, 'did'), 'proposed');
  const o = C.applyDictation(C.blank(), { did: 'Hice una resina.' }); assert.equal(o.state.proc.id, 'otro'); assert.equal(o.state.proc.values.que, 'Hice una resina.');
  // En una limpieza la pieza dictada no pisa la zona.
  const t = C.applyDictation(s, { tooth: '36' }); assert.deepEqual(t.skipped.map((x) => x.key), ['site']); assert.equal(t.state.site.tooth, 'Boca completa');
});

test('revisión estática: sin innerHTML, copia idéntica, versiones y textos de pantalla', () => {
  for (const f of ['smyl-consulta-plantillas.js']) { assert.equal(read(f), read('mobile/www/' + f)); assert.doesNotMatch(read(f), /innerHTML|document\./); }
  const sw = read('sw.js'), app = read('app.html');
  assert.match(sw, /-consulta-procedimiento-v1';/); assert.match(sw, /\/camila\/smyl-consulta-plantillas\.js\?v=1/); assert.match(app, /smyl-consulta-plantillas\.js\?v=1/);
  assert.ok(app.indexOf('smyl-consulta-plantillas.js') < app.indexOf('smyl-protocol-checklist.js'), 'las plantillas cargan antes de la lista');
  assert.match(read('smyl-consulta-plantillas.js'), /PROPUESTA/);
  const css = read('smyl-protocol-checklist.css');
  assert.match(css, /container-type:inline-size/); assert.match(css, /@container pcwrap/);
});

/* ---------- Pantalla ---------- */
async function abrir(browser, width, query, height = 900) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 }); page.setDefaultTimeout(5000);
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(pathToFileURL(root + 'tests/fixtures/smyl-consulta-procedimiento-preview.html').href + '?' + query);
  await page.waitForSelector('.pc-wrap'); await page.waitForTimeout(150);
  return { page, errs };
}
const paper = (page) => page.$$eval('.pc-paper p', (a) => a.map((e) => e.textContent).join(' '));
const shot = async (page, name) => { if (!SHOTS) return; mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: SHOTS + '/' + name + '.png', fullPage: true }); };

test('limpieza: boca completa, sin odontograma, anestesia plegada, nota en vivo y «Confirmé la zona»', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, 1100, 'servicio=' + encodeURIComponent('Limpieza dental'));
    const t = async (s) => page.locator(s).count();
    assert.equal(await t('.pc-map'), 0, 'sin odontograma'); assert.equal(await t('.pc-surf'), 0);
    assert.match(await page.textContent('[data-step=anesthesia]'), /No aplica para limpieza/);
    assert.match(await page.textContent('.pc-proc'), /Tomado de la cita: Limpieza dental/);
    assert.equal(await page.textContent('.pc-segbtn[aria-pressed=true]'), 'Limpieza');
    assert.equal(await page.getAttribute('.pc-allergy', 'data-tone'), 'alert'); assert.match(await page.textContent('.pc-allergy'), /Penicilina/);
    assert.match(await page.textContent('.pc-missing'), /confirmar la zona/);
    for (const o of ['Moderada', 'Supragingival', 'Localizado', 'Sanas', 'Ultrasonido', 'Pulido']) await page.click(`.pc-opt:text-is("${o}")`);
    await page.click('.pc-step-btn:text-is("Confirmé la zona")');
    assert.match(await paper(page), /Profilaxis, boca completa\./);
    assert.match(await paper(page), /Placa moderada, sarro supragingival, sangrado al sondeo localizado\./);
    // Por cuadrante: cambia la zona y vuelve a pedir confirmación.
    await page.click('.pc-opt:text-is("Por cuadrante")'); await page.click('.pc-opt:text-is("Arcada superior")');
    assert.match(await paper(page), /Profilaxis, arcada superior\./); assert.match(await page.textContent('.pc-missing'), /confirmar la zona/);
    await page.click('.pc-step-btn:text-is("Confirmé la zona")'); await page.click('.pc-allergy-btn');
    await page.click('[data-step=services] .pc-accept'); await page.click('.pc-save'); const pre = await page.evaluate(() => window.__saves[0].prefill);
    assert.deepEqual([pre.type, pre.tooth, pre.siteConfirmed, pre.allergiesReviewed], ['none', 'Arcada superior', true, true]);
    assert.match(pre.did, /^Profilaxis, arcada superior\. Placa moderada/);
    // Editar texto y volver al automático.
    await page.click('.pc-edit-note'); await page.fill('.pc-note-ta', 'Texto escrito por el doctor'); await page.click('.pc-edit-note');
    assert.equal(await paper(page), 'Texto escrito por el doctor'); assert.ok(await page.isVisible('.pc-auto-note'));
    await page.click('.pc-auto-note'); assert.match(await paper(page), /Profilaxis/); assert.ok(!(await page.isVisible('.pc-auto-note')));
    await shot(page, 'consulta-limpieza-llena-escritorio');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('resina: odontograma con varias piezas, caras M O D V L/P, anestesia esperada y nota con las caras', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errs } = await abrir(browser, 1100, 'servicio=' + encodeURIComponent('Resina clase II'));
    assert.equal(await page.textContent('.pc-segbtn[aria-pressed=true]'), 'Resina');
    assert.equal(await page.locator('.pc-map .dr-tooth').count(), 32);
    assert.deepEqual(await page.locator('.pc-surf-b').allTextContents(), ['V', 'M', 'O', 'D', 'L/P']);
    await page.click('.pc-map [data-tooth="36"]'); await page.click('.pc-map [data-tooth="37"]');
    await page.click('.pc-surf-b:text-is("O")'); await page.click('.pc-surf-b:text-is("D")');
    assert.equal(await page.getAttribute('.pc-surf-b:text-is("O")', 'aria-pressed'), 'true');
    await page.click('.pc-opt:text-is("Absoluto")'); await page.click('.pc-opt:text-is("A2")');
    await page.click('[data-step=anesthesia] .pc-chip:text-is("Articaína 4%")');
    assert.equal(await page.textContent('.pc-paper-h'), 'Restauración con resina, piezas 36 y 37, caras O-D.');
    assert.match(await paper(page), /Anestesia: Articaína 4%, 1 cartucho\. Aislamiento absoluto\. Resina color A2\./);
    assert.match(await page.textContent('.pc-missing'), /confirmar la pieza/);
    await page.click('[data-step=site] .pc-step-btn[aria-pressed]'); assert.equal(await page.getAttribute('[data-step=site]', 'data-state'), 'done');
    // Cambiar a otro procedimiento a mano: el control manda y deja de seguir al servicio.
    await page.click('.pc-segbtn:text-is("Endodoncia")');
    assert.equal(await page.locator('.pc-surf').count(), 0, 'endodoncia no pide caras'); assert.equal(await page.locator('.pc-map .dr-tooth').count(), 32);
    await page.click('.pc-segbtn:text-is("Extracción")'); await page.click('.pc-opt:text-is("Quirúrgica")');
    assert.ok(await page.isVisible('.pc-surgery'));
    await page.click('[data-step=services] .pc-accept'); await page.click('.pc-save'); assert.equal(await page.evaluate(() => window.__saves[0].prefill.type), 'surgery');
    await page.click('.pc-segbtn:text-is("Limpieza")'); assert.equal(await page.locator('.pc-map').count(), 0, 'al volver a limpieza desaparece el odontograma');
    assert.deepEqual(errs, []);
  } finally { await browser.close(); }
});

test('capturas y medidas: escritorio y panel angosto (≈430 px) sin scroll horizontal, botones de 44 px y nota debajo en el panel', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    for (const [nombre, servicio] of [['limpieza', 'Limpieza dental'], ['resina', 'Resina clase II']]) {
      for (const [ancho, etiqueta] of [[1100, 'escritorio'], [430, 'panel']]) {
        const { page, errs } = await abrir(browser, ancho, 'servicio=' + encodeURIComponent(servicio) + '&alergia=unknown');
        const m = await page.evaluate(() => {
          const form = document.querySelector('.pc-form').getBoundingClientRect(), side = document.querySelector('.pc-side').getBoundingClientRect();
          return { sinScroll: document.documentElement.scrollWidth <= window.innerWidth, lado: side.left >= form.right - 1, debajo: side.top >= form.bottom - 1,
            minBtn: Math.min(...[...document.querySelectorAll('.pc-wrap button')].filter((b) => b.offsetParent && !b.classList.contains('dr-tooth')).map((b) => b.getBoundingClientRect().height)),
            tono: document.querySelector('.pc-allergy').dataset.tone };
        });
        assert.ok(m.sinScroll, `${nombre} ${etiqueta}: sin scroll horizontal`); assert.ok(m.minBtn >= 44, `${nombre} ${etiqueta}: botones ${m.minBtn}`); assert.equal(m.tono, 'unknown');
        if (ancho >= 1000) assert.ok(m.lado, 'en escritorio la nota va a la derecha'); else assert.ok(m.debajo, 'en el panel la nota va debajo del formulario');
        await shot(page, `consulta-${nombre}-${etiqueta}`); assert.deepEqual(errs, []); await page.close();
      }
    }
  } finally { await browser.close(); }
});

test('la plantilla deja de seguir al servicio al escribir datos; cambiar de «Otro» no pierde el texto; «Por cuadrante» quita la confirmación; bloqueo visible', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    let { page, errs } = await abrir(browser, 1100, 'servicio=' + encodeURIComponent('Consulta y valoración'));
    assert.equal(await page.textContent('.pc-segbtn[aria-pressed=true]'), 'Otro');
    await page.fill('[data-step=did] textarea >> nth=0', 'Se hizo algo importante');
    assert.equal(await page.evaluate(() => window.__api.state().proc.auto), false, 'escribir datos apaga el seguimiento del servicio');
    await page.click('.pc-segbtn:text-is("Resina")');
    assert.equal(await page.evaluate(() => window.__api.state().proc.values.observaciones), 'Se hizo algo importante');
    assert.match(await page.textContent('.pc-msg'), /pasó a «Observaciones»/); assert.match(await paper(page), /Observaciones: Se hizo algo importante\./);
    await page.close();
    ({ page } = await abrir(browser, 1100, 'servicio=' + encodeURIComponent('Limpieza dental')));
    await page.click('.pc-step-btn:text-is("Confirmé la zona")'); await page.click('.pc-opt:text-is("Por cuadrante")');
    const st = await page.evaluate(() => [window.__api.state().site.confirmed, window.__api.state().site.tooth]); assert.deepEqual(st, [false, '']);
    assert.doesNotMatch(await paper(page), /boca completa/);
    // «Revisar y guardar» con el servicio sin confirmar: se avisa junto al botón y el foco va a «Confirmar servicio».
    assert.match(await page.textContent('.pc-missing'), /^Para guardar falta: confirmar el servicio, /);
    await page.click('.pc-save'); assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Confirmar servicio');
    await page.close();
  } finally { await browser.close(); }
});

test('alergias nunca en blanco: sin lectura dice «No se pudo cargar»', { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page } = await abrir(browser, 430, 'alergia=error');
    assert.equal(await page.textContent('.pc-allergy-text'), 'Alergias: No se pudo cargar'); assert.equal(await page.getAttribute('.pc-allergy', 'data-tone'), 'error');
  } finally { await browser.close(); }
});

test('limpieza «Por cuadrante» sin zona: pide elegir la zona antes que confirmarla', () => {
  const T = require('../smyl-consulta-plantillas.js');
  const m = T.missing('limpieza', { site: { tooth: '', confirmed: false }, proc: { values: {} }, anesthesia: {}, allergies: { done: true } });
  assert.ok(m.includes('elegir la zona'), m.join(', '));
  assert.ok(!m.includes('confirmar la zona'), m.join(', '));
});
