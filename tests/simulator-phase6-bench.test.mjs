// Simulador · fase 6 — banco de pruebas privado (banco-simulador.html). jsdom + un fake del endpoint; sin red, sin fotos reales.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { parametrosSimulacion } from '../supabase/functions/_shared/simulation-history.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
const Bench = require('../banco-simulador.js');
const Rules = require('../smyl-case-rules.js');
let JSDOM;
try { ({ JSDOM } = require(require.resolve('jsdom', { paths: [...(process.env.SMYL_JSDOM_DIR ? [resolve(process.env.SMYL_JSDOM_DIR)] : []), resolve('.')] }))); } catch { /* sin jsdom */ }
const skip = JSDOM ? false : 'Define SMYL_JSDOM_DIR para ejecutar la prueba de pantalla.';
const CONSENT_TEXT = 'Tengo la autorización de cada persona para enviar su foto a inteligencia artificial (OpenAI y Anthropic, fuera de México)';

const el = (state = 'not_observed', confidence = 0.9, extra = {}) => ({ state, confidence, ...extra });
const ANALISIS = {
  photo: { usable: 'yes', problem: 'none', confidence: 0.95 }, view: 'frontal_smile', upper_front_teeth_visible: { count: 6, confidence: 0.9 },
  orthodontic_appliance: el('detected', 0.9, { type: 'brackets_metal' }), spaces_or_possible_missing: el('detected', 0.85), single_dark_tooth: el(), possible_restorations: el(),
  gum_appearance_concern: el(), possible_child_dentition: el(), crowding: el('uncertain', 0.4, { level: 'mild' }),
};
const CHECKS = Object.fromEntries(['appliance_remaining', 'face_or_lips_changed', 'tooth_count_changed', 'teeth_fused_or_extra', 'gum_or_tissue_changed', 'tooth_positions_changed', 'visible_change', 'image_artifacts', 'identity_changed'].map((k) => [k, el()]));
CHECKS.face_or_lips_changed = el('detected', 0.82);
CHECKS.tooth_count_changed = el('detected', 0.7, { before_count: 8, after_count: 10 });

function pagina({ token = 'tok-123', server, consent, files } = {}) {
  const dom = new JSDOM(read('banco-simulador.html').replace(/<script[\s\S]*?<\/script>/g, ''));
  const doc = dom.window.document;
  const llamadas = [], descargas = [];
  const env = {
    document: doc, endpoint: 'https://x.test/functions/v1/claude', key: 'pub-key', getToken: () => token, now: (() => { let t = 0; return () => (t += 1500); })(),
    uuid: () => 'u' + llamadas.length, rules: Rules, consent,
    reduce: async () => ({ b64: 'QUJDREVG', mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,QUJDREVG', w: 1280, h: 960 }),
    fetch: async (url, init) => {
      const body = JSON.parse(init.body); llamadas.push({ url, headers: init.headers, body });
      const r = await server(body, llamadas.length);
      return { ok: (r.status || 200) < 400, status: r.status || 200, json: async () => r.json };
    },
    download: (blob, name) => descargas.push({ blob, name }),
  };
  const $ = (id) => doc.getElementById(id);
  const subir = (id, n) => { const input = $(id); Object.defineProperty(input, 'files', { value: Array.from({ length: n }, (_, i) => ({ name: 'IMG_' + (i + 1) + '_Maria_Lopez.jpg', size: 10 })), configurable: true }); input.dispatchEvent(new dom.window.Event('change')); };
  const esperar = async (cond, ms = 2000) => { const t0 = Date.now(); while (!cond()) { if (Date.now() - t0 > ms) throw new Error('tiempo agotado'); await new Promise((r) => setTimeout(r, 5)); } };
  const marcar = () => { const c = $('bench-consent'); c.checked = true; c.dispatchEvent(new dom.window.Event('change')); };
  return { dom, doc, $, env, llamadas, descargas, subir, esperar, marcar, iniciar: () => Bench.mount(env), texto: () => doc.body.textContent.replace(/\s+/g, ' ') };
}
const servidorNormal = (cuerpo) => {
  if (cuerpo.action === 'smile_case_capabilities') return { json: { caseAnalysis: true, enabled: true, resultVerifier: true, verifierEnabled: true } };
  if (cuerpo.action === 'analyze_smile_case_v1') return { json: { requestId: cuerpo.requestId, analyzed: true, analysis: ANALISIS } };
  if (cuerpo.action === 'verify_smile_result_v1') return { json: { verified: true, verdict: 'rechazado', reasons: ['face_or_lips_changed', 'tooth_count_changed'], model: 'claude-opus-5-5', checks: CHECKS } };
  throw new Error('acción inesperada ' + cuerpo.action);
};

test('estático: la página es solo de equipo, sin guardar fotos, con avisos y casilla exactos', () => {
  const html = read('banco-simulador.html'), js = read('banco-simulador.js');
  assert.match(html, /<meta name="robots" content="noindex,nofollow">/);
  assert.ok(html.includes(CONSENT_TEXT));
  assert.ok(html.includes('Esto gasta llamadas de IA (sin descontar cupo de imágenes).'));
  assert.ok(html.includes('Máximo 30 fotos por sesión'));
  assert.match(html, /1280 px/);
  assert.match(html, /no se pueden reutilizar aquí|no se puede reutilizar aquí/);
  assert.match(html, /Descargar resultados \(CSV\)/);
  assert.match(html, /smyl-case-rules\.js\?v=5/); assert.match(html, /smyl-sim-consent\.js\?v=3/); assert.match(html, /banco-simulador\.js\?v=2/);
  // Las fotos viven en memoria: ni Storage, ni almacenamiento del navegador, ni innerHTML.
  assert.ok(!/storage|localStorage|sessionStorage|indexedDB|innerHTML|insertAdjacentHTML|\.name\b/.test(js.replace(/Storage ni se guardan/g, '')), 'sin almacenamiento, sin innerHTML y sin leer nombres de archivo');
  assert.match(js, /simulationParams: \{ bench: true \}/);
  assert.match(js, /MAX_PHOTOS = 30/);
  // No hay enlaces a la página desde la app de pacientes: solo el estudio profesional (Opciones avanzadas) y el service worker.
  for (const f of ['app.html', 'simulacion-rapida.html', 'inicio.html', 'index.html', 'registro-paciente.html']) assert.ok(!read(f).includes('banco-simulador'), f);
  // Sin enlace en el estudio: solo se entra por la dirección directa.
  assert.ok(!/banco-simulador|benchLink/.test(read('smyl-studio.js')));
  assert.match(html, /Herramienta interna de calibración, sin enlace en la app/);
});

test('estático: sw.js, copia móvil, CACHE_VERSION y versiones', () => {
  const sw = read('sw.js');
  assert.ok(sw.includes("'/camila/banco-simulador.html'") && sw.includes("'/camila/banco-simulador.js?v=2'"));
  assert.match(sw, /const CACHE_VERSION = '[^']*-sim-fase5b-revision-sim-fase6-sim-fase6b-fx-fx2(?:-importar-expediente-v[0-9]+)?(?:-importar-propuestas-v1)?(?:-exploracion-bucal-v1)?(?:-seguridad-o0-v1)?(?:-exploracion-complementaria-v1)?(?:-denticion-temporal-v1)?';/);
  for (const f of ['banco-simulador.html', 'banco-simulador.js', 'smyl-case-rules.js', 'smyl-case-client.js', 'smyl-case-model.js', 'visual-simulation.js', 'smyl-studio.js', 'simulacion-rapida.html', 'app.html', 'sw.js']) assert.equal(read('mobile/www/' + f), read(f), f);
  const html = read('simulacion-rapida.html');
  for (const [file, v] of [['visual-simulation.js', 44], ['smyl-case-rules.js', 5], ['smyl-studio.js', 38], ['smyl-case-model.js', 5], ['smyl-case-client.js', 5]]) {
    assert.ok(html.includes(`${file}?v=${v}`) && sw.includes(`/camila/${file}?v=${v}`), file);
  }
  assert.match(read('mobile/scripts/sync-web.js'), /banco-simulador\.html/);
});

test('servidor: bench:true pasa por parametrosSimulacion y el verificador solo devuelve las señales con ese marcador', () => {
  assert.deepEqual(parametrosSimulacion({ bench: true }), { bench: true });
  assert.deepEqual(parametrosSimulacion({ bench: true, mode: 'veneers' }), { bench: true, mode: 'veneers' });
  for (const archivo of ['supabase/functions/claude/index.ts', 'docs/bundles/claude.single-file.ts']) {
    const src = read(archivo);
    assert.match(src, /const esBancoVer = body\?\.simulationParams\?\.bench === true;/, archivo);
    assert.match(src, /respuestaVerificador\(\{ verified: true, verdict: resultadoVer\.verdict, reasons: resultadoVer\.reasons, model: modeloUsadoVer, \.\.\.\(esBancoVer \? \{ checks: resultadoVer\.checks \} : \{\}\) \}\)/, archivo);
  }
});

test('análisis: sin casilla no se puede analizar; con ella se analiza foto por foto con la sesión, el consentimiento y bench:true', { skip }, async () => {
  const p = pagina({ server: servidorNormal });
  await p.iniciar();
  assert.match(p.$('bench-session').textContent, /Sesión activa/);
  p.subir('bench-files', 2); await p.esperar(() => p.doc.querySelectorAll('.bench-card').length === 2);
  assert.equal(p.$('bench-run-analysis').disabled, true, 'sin la casilla de autorización no hay envío');
  p.marcar();
  assert.equal(p.$('bench-run-analysis').disabled, false);
  p.$('bench-run-analysis').click();
  await p.esperar(() => /Listo\./.test(p.$('bench-status').textContent));
  assert.equal(p.llamadas[0].body.action, 'smile_case_capabilities', 'primero la sonda sin imagen');
  const analisis = p.llamadas.filter((l) => l.body.action === 'analyze_smile_case_v1');
  assert.equal(analisis.length, 2);
  for (const l of analisis) {
    assert.equal(l.headers.Authorization, 'Bearer tok-123');
    assert.equal(l.body.imageBase64, 'QUJDREVG'); assert.equal(l.body.mimeType, 'image/jpeg');
    assert.ok(!Number.isNaN(Date.parse(l.body.aiConsent)), 'fecha de la casilla');
    assert.equal(l.body.patientId, null); assert.equal(l.body.simulationConsentId, null);
    assert.deepEqual(l.body.simulationParams, { bench: true });
    assert.match(l.body.requestId, /^bench-/);
  }
  const t = p.texto();
  for (const s of ['foto 1', 'foto 2', 'Detectado', 'No observado', 'Incierto', '85%', 'brackets_metal', 'Lo que decidirían las reglas', 'Avisos: space', 'Opción «sin brackets»: sí · brackets_metal · activada por defecto', '1.5 s']) assert.ok(t.includes(s), s);
  assert.ok(!/IMG_|Maria|Lopez|\.jpg/.test(p.dom.window.document.documentElement.outerHTML.replace(/<style[\s\S]*?<\/style>/, '')), 'ningún nombre de archivo en pantalla');
  // Cambiar el objetivo vuelve a decidir sin otra llamada: en «Aclarar» el aparato se queda por defecto.
  const antes = p.llamadas.length;
  p.$('bench-objective').value = 'whitening'; p.$('bench-objective').dispatchEvent(new p.dom.window.Event('change'));
  assert.ok(p.texto().includes('apagada por defecto'));
  assert.equal(p.llamadas.length, antes);
});

test('análisis: un fallo del servidor se muestra solo como código; el CSV lleva estados y números, sin imágenes ni nombres', { skip }, async () => {
  const p = pagina({ server: (c, n) => c.action === 'analyze_smile_case_v1' && n === 3 ? { json: { analyzed: false, reason: 'busy', error: 'Texto libre que no debe verse' } } : servidorNormal(c) });
  await p.iniciar(); p.subir('bench-files', 2); await p.esperar(() => p.doc.querySelectorAll('.bench-card').length === 2); p.marcar();
  p.$('bench-run-analysis').click(); await p.esperar(() => /Listo\./.test(p.$('bench-status').textContent));
  assert.ok(p.texto().includes('motivo: busy'));
  assert.ok(!p.texto().includes('Texto libre'));
  const esperaba = p.doc.querySelectorAll('.bench-expected input');
  esperaba[0].value = '=HYPERLINK("x")'; esperaba[0].dispatchEvent(new p.dom.window.Event('input'));
  esperaba[1].value = 'espacio, sin aparato'; esperaba[1].dispatchEvent(new p.dom.window.Event('input'));
  assert.equal(p.$('bench-csv').disabled, false);
  p.$('bench-csv').click();
  assert.match(p.descargas[0].name, /^banco-simulador-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = await p.descargas[0].blob.text();
  const filas = csv.replace(/^﻿/, '').trim().split('\r\n');
  const cab = filas[0].split(',');
  for (const c of ['modo', 'foto', 'ms', 'foto_util', 'spaces_or_possible_missing_estado', 'spaces_or_possible_missing_conf', 'orthodontic_appliance_type', 'bloqueo', 'avisos', 'opcion_aparato', 'veredicto', 'esperaba']) assert.ok(cab.includes(c), c);
  assert.equal(filas.length, 3);
  const celda = (fila, col) => fila.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)[cab.indexOf(col)];
  assert.equal(celda(filas[1], 'foto'), 'foto 1');
  assert.equal(celda(filas[1], 'spaces_or_possible_missing_estado'), 'detected');
  assert.equal(celda(filas[1], 'spaces_or_possible_missing_conf'), '0.85');
  assert.equal(celda(filas[1], 'orthodontic_appliance_type'), 'brackets_metal');
  assert.equal(celda(filas[1], 'avisos'), 'space');
  assert.equal(celda(filas[1], 'cierre_espacios'), 'omit');
  assert.equal(celda(filas[1], 'esperaba'), '"\'=HYPERLINK(""x"")"', 'una fórmula escrita en «lo que esperaba» no se ejecuta al abrir el CSV');
  assert.equal(celda(filas[2], 'resultado'), 'sin_analisis');
  assert.equal(celda(filas[2], 'motivo'), 'busy');
  assert.equal(celda(filas[2], 'esperaba'), '"espacio, sin aparato"');
  assert.ok(!/QUJDREVG|IMG_|Maria|jpg|data:image|Texto libre/.test(csv), 'ni imágenes ni nombres ni texto del servidor');
});

test('límite: 30 fotos por sesión; la 31 se rechaza con aviso y quitar fotos no reinicia el contador', { skip }, async () => {
  const p = pagina({ server: servidorNormal });
  await p.iniciar(); p.subir('bench-files', 31);
  await p.esperar(() => p.doc.querySelectorAll('.bench-card').length === 30);
  assert.match(p.$('bench-count').textContent, /30 de 30/);
  assert.match(p.$('bench-status').textContent, /Llegaste al límite de 30 fotos/);
  assert.equal(p.$('bench-files').disabled, true);
  p.$('bench-clear').click();
  assert.equal(p.doc.querySelectorAll('.bench-card').length, 0);
  assert.match(p.$('bench-count').textContent, /30 de 30/);
  assert.equal(p.$('bench-files').disabled, true);
});

test('sin sesión no se puede enviar nada y se indica cómo entrar', { skip }, async () => {
  const p = pagina({ token: null, server: () => { throw new Error('no debe llamar'); } });
  await p.iniciar(); p.subir('bench-files', 1); await p.esperar(() => p.doc.querySelectorAll('.bench-card').length === 1); p.marcar();
  assert.match(p.$('bench-session').textContent, /Inicia sesión en SMYL/);
  assert.equal(p.$('bench-run-analysis').disabled, true);
  assert.equal(p.llamadas.length, 0);
});

test('servidor sin la función: avisa y no manda ninguna foto', { skip }, async () => {
  const p = pagina({ server: (c) => c.action === 'smile_case_capabilities' ? { json: { content: [{ type: 'text', text: 'respuesta genérica' }] } } : (() => { throw new Error('no debe mandar la foto'); })() });
  await p.iniciar(); p.subir('bench-files', 1); await p.esperar(() => p.doc.querySelectorAll('.bench-card').length === 1); p.marcar();
  p.$('bench-run-analysis').click(); await p.esperar(() => /no tiene activada esta prueba/.test(p.$('bench-status').textContent));
  assert.deepEqual(p.llamadas.map((l) => l.body.action), ['smile_case_capabilities']);
});

test('par antes/después: manda las dos fotos con el objetivo y muestra veredicto, motivos y señales como códigos', { skip }, async () => {
  const p = pagina({ server: servidorNormal });
  await p.iniciar();
  p.$('bench-tab-verify').click();
  assert.equal(p.$('bench-panel-verify').hidden, false); assert.equal(p.$('bench-panel-analysis').hidden, true);
  p.subir('bench-before', 1); await p.esperar(() => p.$('bench-before-info').textContent !== '');
  p.subir('bench-after', 1); await p.esperar(() => p.$('bench-after-info').textContent !== '');
  p.marcar();
  p.$('bench-verify-objective').value = 'whitening'; p.$('bench-remove-appliance').checked = true;
  p.$('bench-run-verify').click(); await p.esperar(() => /Listo\./.test(p.$('bench-status').textContent));
  const v = p.llamadas.find((l) => l.body.action === 'verify_smile_result_v1').body;
  assert.equal(v.objective, 'whitening'); assert.equal(v.removeAppliance, true);
  assert.equal(v.beforeBase64, 'QUJDREVG'); assert.equal(v.afterMimeType, 'image/jpeg');
  assert.deepEqual(v.simulationParams, { bench: true }); assert.equal(v.patientId, null); assert.ok(Date.parse(v.aiConsent));
  const t = p.texto();
  for (const s of ['Veredicto: Rechazado (rechazado)', 'Motivos: face_or_lips_changed, tooth_count_changed', 'Cambió la cara o los labios', 'Detectado', '82%', '8 → 10', 'par 1 (fotos 1 y 2)']) assert.ok(t.includes(s), s);
  // «Lo que esperaba» + CSV.
  const sel = p.doc.querySelector('.bench-expected select'); sel.value = 'requiere_revision'; sel.dispatchEvent(new p.dom.window.Event('change'));
  p.$('bench-csv').click();
  const csv = (await p.descargas[0].blob.text()).replace(/^﻿/, '').trim().split('\r\n'), cab = csv[0].split(',');
  assert.equal(csv[1].split(',')[cab.indexOf('modo')], 'verificador');
  assert.equal(csv[1].split(',')[cab.indexOf('veredicto')], 'rechazado');
  assert.equal(csv[1].split(',')[cab.indexOf('face_or_lips_changed_conf')], '0.82');
  assert.equal(csv[1].split(',')[cab.indexOf('dientes_antes')], '8');
  assert.equal(csv[1].split(',')[cab.indexOf('esperaba')], 'requiere_revision');
  assert.equal(csv[1].split(',')[cab.indexOf('quitar_aparato')], 'si');
});

test('par antes/después: un servidor que aún no devuelve las señales se avisa; un veredicto raro no se acepta', { skip }, async () => {
  const sinSenales = pagina({ server: (c) => c.action === 'verify_smile_result_v1' ? { json: { verified: true, verdict: 'aceptable', reasons: [] } } : servidorNormal(c) });
  await sinSenales.iniciar(); sinSenales.$('bench-tab-verify').click();
  sinSenales.subir('bench-before', 1); sinSenales.subir('bench-after', 1); await sinSenales.esperar(() => sinSenales.$('bench-after-info').textContent !== '' && sinSenales.$('bench-before-info').textContent !== ''); sinSenales.marcar();
  sinSenales.$('bench-run-verify').click(); await sinSenales.esperar(() => /Listo\./.test(sinSenales.$('bench-status').textContent));
  assert.ok(sinSenales.texto().includes('Veredicto: Aceptable (aceptable)') && sinSenales.texto().includes('no devolvió las señales'));
  const raro = pagina({ server: (c) => c.action === 'verify_smile_result_v1' ? { json: { verified: true, verdict: '<script>x</script>', reasons: ['<b>', 'ok_code'] } } : servidorNormal(c) });
  await raro.iniciar(); raro.$('bench-tab-verify').click();
  raro.subir('bench-before', 1); raro.subir('bench-after', 1); await raro.esperar(() => raro.$('bench-after-info').textContent !== '' && raro.$('bench-before-info').textContent !== ''); raro.marcar();
  raro.$('bench-run-verify').click(); await raro.esperar(() => /Listo\./.test(raro.$('bench-status').textContent));
  assert.ok(raro.texto().includes('Sin veredicto'));
  assert.equal(raro.doc.querySelector('script'), null);
});

test('firma: si el servidor la exige, se pide una vez, se guarda y se reintenta la misma foto con su id', { skip }, async () => {
  let firmada = false;
  const consent = {
    enabled: () => true,
    buildSection: () => { const el = (JSON.stringify, new JSDOM('').window.document.createElement('section')); return { el, onChange() {}, valid: () => true, error() {}, busy() {}, values: () => ({}) }; },
    record: async () => { firmada = true; return { id: '11111111-1111-4111-8111-111111111111' }; },
  };
  const p = pagina({ consent, server: (c) => c.action === 'analyze_smile_case_v1' && !c.simulationConsentId ? { status: 403, json: { code: 'patient_ai_consent_missing', error: 'texto' } } : servidorNormal(c) });
  await p.iniciar(); p.subir('bench-files', 1); await p.esperar(() => p.doc.querySelectorAll('.bench-card').length === 1); p.marcar();
  p.$('bench-run-analysis').click();
  await p.esperar(() => !p.$('bench-sign').hidden);
  assert.match(p.$('bench-sign').textContent, /El servidor pide la firma de autorización/);
  [...p.$('bench-sign').querySelectorAll('button')].find((b) => b.textContent === 'Guardar firma y continuar').click();
  await p.esperar(() => /Listo\./.test(p.$('bench-status').textContent));
  assert.equal(firmada, true);
  const envios = p.llamadas.filter((l) => l.body.action === 'analyze_smile_case_v1');
  assert.equal(envios.length, 2); assert.equal(envios[0].body.simulationConsentId, null); assert.equal(envios[1].body.simulationConsentId, '11111111-1111-4111-8111-111111111111');
  assert.equal(p.$('bench-sign').hidden, true);
  assert.ok(p.texto().includes('Detectado'));
});

test('firma: si la persona dice «Ahora no», la foto no se envía de nuevo y queda marcada', { skip }, async () => {
  const consent = { enabled: () => true, buildSection: () => ({ el: new JSDOM('').window.document.createElement('section'), onChange() {}, valid: () => false, error() {}, busy() {} }), record: async () => { throw new Error('no'); } };
  const p = pagina({ consent, server: (c) => c.action === 'analyze_smile_case_v1' ? { status: 403, json: { code: 'patient_ai_consent_missing' } } : servidorNormal(c) });
  await p.iniciar(); p.subir('bench-files', 1); await p.esperar(() => p.doc.querySelectorAll('.bench-card').length === 1); p.marcar();
  p.$('bench-run-analysis').click(); await p.esperar(() => !p.$('bench-sign').hidden);
  [...p.$('bench-sign').querySelectorAll('button')].find((b) => b.textContent === 'Ahora no').click();
  await p.esperar(() => /Listo\./.test(p.$('bench-status').textContent));
  assert.equal(p.llamadas.filter((l) => l.body.action === 'analyze_smile_case_v1').length, 1);
  assert.ok(p.texto().includes('motivo: sin_firma'));
});

test('CSV: encabezado fijo y celdas sin fórmulas ni comillas rotas', () => {
  assert.equal(Bench.csvCell("=1+1"), "'=1+1"); assert.equal(Bench.csvCell('-3'), '-3'); assert.equal(Bench.csvCell('a,b'), '"a,b"');
  assert.equal(Bench.csvCell(null), ''); assert.equal(Bench.csvCell(0.5), '0.5');
  const csv = Bench.buildCsv([{ modo: 'analisis', foto: 'foto 1' }]);
  assert.ok(csv.startsWith('﻿modo,foto,'));
  assert.ok(!/data:|base64/.test(Bench.HEADER.join(',')));
});

test('firma: no se reutiliza entre personas; cada foto pide la suya cuando el servidor lo exige', { skip }, async () => {
  let firmas = 0;
  const consent = {
    enabled: () => true,
    buildSection: () => ({ el: new JSDOM('').window.document.createElement('section'), onChange() {}, valid: () => true, error() {}, busy() {} }),
    record: async () => { firmas += 1; return { id: '1111111' + firmas + '-1111-4111-8111-111111111111' }; },
  };
  const p = pagina({ consent, server: (c) => c.action === 'analyze_smile_case_v1' && !c.simulationConsentId ? { status: 403, json: { code: 'patient_ai_consent_missing' } } : servidorNormal(c) });
  await p.iniciar(); p.subir('bench-files', 2); await p.esperar(() => p.doc.querySelectorAll('.bench-card').length === 2); p.marcar();
  p.$('bench-run-analysis').click();
  for (let i = 0; i < 2; i += 1) {
    await p.esperar(() => !p.$('bench-sign').hidden);
    [...p.$('bench-sign').querySelectorAll('button')].find((b) => b.textContent === 'Guardar firma y continuar').click();
    await p.esperar(() => firmas === i + 1);
  }
  await p.esperar(() => /Listo\./.test(p.$('bench-status').textContent));
  assert.equal(firmas, 2, 'una firma por foto');
  const envios = p.llamadas.filter((l) => l.body.action === 'analyze_smile_case_v1');
  assert.deepEqual(envios.map((e) => !!e.body.simulationConsentId), [false, true, false, true], 'la segunda foto parte sin la firma de la primera');
});
