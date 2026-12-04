// Simulador · fase 3 — análisis previo de la foto: validador del servidor, contrato con la Edge Function y cliente.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import * as CA from '../supabase/functions/_shared/case-analysis.mjs';
import { filaGeneracion, LIMITES } from '../supabase/functions/_shared/simulation-history.mjs';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
const index = read('supabase/functions/claude/index.ts');
const bundle = read('docs/bundles/claude.single-file.ts');

const el = (state = 'not_observed', confidence = 0.9, extra = {}) => ({ state, confidence, ...extra });
const valido = (over = {}) => ({
  photo: { usable: 'yes', problem: 'none', confidence: 0.95 }, view: 'frontal_smile',
  upper_front_teeth_visible: { count: 6, confidence: 0.9 },
  orthodontic_appliance: el('detected', 0.9, { type: 'brackets_metal' }),
  spaces_or_possible_missing: el(), single_dark_tooth: el(), possible_restorations: el(), gum_appearance_concern: el(), possible_child_dentition: el(),
  crowding: el('detected', 0.7, { level: 'mild' }), ...over,
});

// ── Validador / normalizador ─────────────────────────────────────────────────────────────────────────────────────────────
test('normalizarAnalisis: un análisis válido pasa sin cambios y solo conserva las claves del contrato', () => {
  const entrada = { ...valido(), extra: 'x', photo: { usable: 'yes', problem: 'none', confidence: 0.95, note: 'texto libre' } };
  const salida = CA.normalizarAnalisis(entrada);
  assert.deepEqual(salida, valido());
  assert.deepEqual(Object.keys(salida).sort(), ['crowding', 'gum_appearance_concern', 'orthodontic_appliance', 'photo', 'possible_child_dentition', 'possible_restorations', 'single_dark_tooth', 'spaces_or_possible_missing', 'upper_front_teeth_visible', 'view']);
  assert.ok(!JSON.stringify(salida).includes('texto libre'));
});

test('normalizarAnalisis: valores fuera de lista se llevan al lado prudente, no se rechazan', () => {
  const s = CA.normalizarAnalisis(valido({
    photo: { usable: 'tal vez', problem: 'rarísimo', confidence: 3 }, view: 'cenital',
    orthodontic_appliance: { state: 'seguro', type: 'oro', confidence: -4 },
    spaces_or_possible_missing: { state: 'quizás', confidence: 'alta' }, crowding: { state: 'detected', level: 'enorme', confidence: 0.5 },
  }));
  assert.deepEqual(s.photo, { usable: 'uncertain', problem: 'other', confidence: 1 });
  assert.equal(s.view, 'other');
  assert.deepEqual(s.orthodontic_appliance, { state: 'uncertain', type: 'unknown', confidence: 0 });
  assert.deepEqual(s.spaces_or_possible_missing, { state: 'uncertain', confidence: 0 });
  assert.deepEqual(s.crowding, { state: 'detected', level: 'unknown', confidence: 0.5 });
});

test('normalizarAnalisis: números acotados (confianza 0..1, dientes 0..6 enteros) y coherencia del aparato', () => {
  const n = (count, confidence) => CA.normalizarAnalisis(valido({ upper_front_teeth_visible: { count, confidence } })).upper_front_teeth_visible;
  assert.deepEqual(n(99, 0.123456), { count: 6, confidence: 0.12 });
  assert.deepEqual(n(-3, 2), { count: 0, confidence: 1 });
  assert.deepEqual(n(3.6, 0.5), { count: 4, confidence: 0.5 });
  assert.deepEqual(n('6', 0.9), { count: 0, confidence: 0 }); // no numérico: no se inventa
  assert.deepEqual(n(NaN, 0.9), { count: 0, confidence: 0 });
  assert.equal(CA.normalizarAnalisis(valido({ photo: { usable: 'yes', problem: 'none', confidence: null } })).photo.confidence, 0);
  // «not_observed» no puede traer un tipo de aparato; «detected» no puede decir «none».
  assert.equal(CA.normalizarAnalisis(valido({ orthodontic_appliance: el('not_observed', 0.9, { type: 'brackets_metal' }) })).orthodontic_appliance.type, 'none');
  assert.equal(CA.normalizarAnalisis(valido({ orthodontic_appliance: el('detected', 0.9, { type: 'none' }) })).orthodontic_appliance.type, 'unknown');
});

test('normalizarAnalisis: formas que no son el contrato devuelven null', () => {
  for (const malo of [null, undefined, 'texto', 7, [], {}, { photo: {} }]) assert.equal(CA.normalizarAnalisis(malo), null);
  for (const clave of Object.keys(valido())) {
    const sin = valido(); delete sin[clave];
    assert.equal(CA.normalizarAnalisis(sin), null, `falta ${clave}`);
  }
  assert.equal(CA.normalizarAnalisis(valido({ photo: 'yes' })), null);
  assert.equal(CA.normalizarAnalisis(valido({ possible_child_dentition: [] })), null);
});

test('esquema: json_schema estricto, todos los objetos con additionalProperties:false y required completo; sin minimum/maximum', () => {
  const visitar = (nodo, ruta) => {
    if (!nodo || typeof nodo !== 'object') return;
    if (nodo.type === 'object') {
      assert.equal(nodo.additionalProperties, false, ruta);
      assert.deepEqual([...nodo.required].sort(), Object.keys(nodo.properties).sort(), ruta);
      for (const [k, v] of Object.entries(nodo.properties)) visitar(v, ruta + '.' + k);
    }
    assert.ok(!('minimum' in nodo) && !('maximum' in nodo), ruta);
  };
  visitar(CA.CASE_ANALYSIS_SCHEMA, '$');
  assert.deepEqual(CA.CASE_ANALYSIS_SCHEMA.properties.orthodontic_appliance.properties.type.enum, ['none', 'brackets_metal', 'brackets_ceramic', 'aligners', 'retainer', 'lingual', 'unknown']);
  assert.deepEqual(CA.CASE_ANALYSIS_SCHEMA.properties.view.enum, ['frontal_smile', 'intraoral_retracted', 'lateral', 'other']);
  assert.deepEqual(CA.CASE_ANALYSIS_SCHEMA.properties.crowding.properties.level.enum, ['none', 'mild', 'marked', 'unknown']);
  // Lo que valida el esquema es lo que normaliza el servidor: un análisis válido lo cumple clave por clave.
  assert.deepEqual(Object.keys(CA.normalizarAnalisis(valido())).sort(), CA.CASE_ANALYSIS_SCHEMA.required.slice().sort());
});

test('cuerpoAnalisis: salida estructurada, esfuerzo bajo, fallback; sin tool_choice, thinking ni temperature', () => {
  const c = CA.cuerpoAnalisis('claude-opus-5-5', 'image/png', 'QUJD');
  assert.equal(c.model, 'claude-opus-5-5');
  assert.equal(c.max_tokens, 2000);
  assert.deepEqual(c.output_config, { effort: 'low', format: { type: 'json_schema', schema: CA.CASE_ANALYSIS_SCHEMA } });
  assert.equal(c.fallbacks, 'default');
  for (const prohibido of ['tool_choice', 'tools', 'thinking', 'temperature']) assert.ok(!(prohibido in c), prohibido);
  assert.equal(c.messages[0].content[0].source.data, 'QUJD');
  assert.equal(c.messages[0].content[0].source.media_type, 'image/png');
  assert.match(c.system, /ONLY what is visible/);
  assert.match(c.system, /does not confirm a missing tooth/);
  assert.match(c.system, /does not confirm any treatment/);
  assert.match(c.system, /does not confirm the age/);
  assert.match(c.system, /uncertain/);
});

test('interpretarRespuestaAnalisis: refusal y max_tokens no inventan resultado; texto inválido tampoco', () => {
  const ok = { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(valido()) }], usage: {} };
  assert.deepEqual(CA.interpretarRespuestaAnalisis(ok), { analyzed: true, analysis: valido() });
  // El bloque de texto puede no ser el primero.
  assert.equal(CA.interpretarRespuestaAnalisis({ ...ok, content: [{ type: 'thinking', thinking: 'x' }, ok.content[0]] }).analyzed, true);
  assert.deepEqual(CA.interpretarRespuestaAnalisis({ ...ok, stop_reason: 'refusal' }), { analyzed: false, reason: 'refusal' });
  assert.deepEqual(CA.interpretarRespuestaAnalisis({ ...ok, stop_reason: 'max_tokens' }), { analyzed: false, reason: 'invalid' });
  assert.deepEqual(CA.interpretarRespuestaAnalisis({ ...ok, stop_reason: 'tool_use' }), { analyzed: false, reason: 'invalid' });
  assert.deepEqual(CA.interpretarRespuestaAnalisis({ ...ok, content: [{ type: 'text', text: 'no es json' }] }), { analyzed: false, reason: 'invalid' });
  assert.deepEqual(CA.interpretarRespuestaAnalisis({ ...ok, content: [{ type: 'text', text: '{"photo":{}}' }] }), { analyzed: false, reason: 'invalid' });
  assert.deepEqual(CA.interpretarRespuestaAnalisis({ ...ok, content: [] }), { analyzed: false, reason: 'invalid' });
  for (const x of [null, undefined, 'x']) assert.deepEqual(CA.interpretarRespuestaAnalisis(x), { analyzed: false, reason: 'error' });
});

test('modelo y tope diario por entorno', () => {
  const env = (m) => ({ get: (k) => m[k] ?? null });
  assert.equal(CA.modeloAnalisis(env({})), 'claude-opus-5-5');
  assert.equal(CA.modeloAnalisis(env({ SMYL_CASE_ANALYSIS_MODEL: ' claude-sonnet-4-6 ' })), 'claude-sonnet-4-6');
  assert.equal(CA.modeloAnalisis(env({ SMYL_CASE_ANALYSIS_MODEL: 'x y;z' })), 'claude-opus-5-5');
  assert.equal(CA.topeDiarioAnalisis(env({})), 300);
  assert.equal(CA.topeDiarioAnalisis(env({ SMYL_CASE_ANALYSIS_DAILY_CAP: '50' })), 50);
  assert.equal(CA.topeDiarioAnalisis(env({ SMYL_CASE_ANALYSIS_DAILY_CAP: '0' })), 0);
  for (const raro of ['-5', 'abc', '1.5', '']) assert.equal(CA.topeDiarioAnalisis(env({ SMYL_CASE_ANALYSIS_DAILY_CAP: raro })), 300, raro);
});

test('bitácora: la fila lleva el análisis y el id del análisis solo cuando existen', () => {
  const sin = filaGeneracion({ tenantId: 't', requestId: 'r', outcome: 'success' });
  assert.ok(!('analysis' in sin) && !('analysis_request_id' in sin), 'una generación normal no depende de la migración nueva');
  const con = filaGeneracion({ tenantId: 't', requestId: 'r', outcome: 'success', requestReason: 'analisis_previo', contractVersion: 'analyze_smile_case_v1', provider: 'anthropic', model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: 5 }, analysis: valido(), analysisRequestId: 'an-1' });
  assert.deepEqual(con.analysis, valido());
  assert.equal(con.analysis_request_id, 'an-1');
  assert.equal(con.request_reason, 'analisis_previo');
  assert.equal(con.contract_version, 'analyze_smile_case_v1');
  assert.equal(con.prompt, null);
  assert.equal(filaGeneracion({ tenantId: 't', requestId: 'r', outcome: 'success', analysisRequestId: 'x'.repeat(300) }).analysis_request_id.length, LIMITES.analysisRequestId);
  assert.ok(!('analysis' in filaGeneracion({ tenantId: 't', requestId: 'r', outcome: 'success', analysis: [1] })));
  assert.ok(!('analysis' in filaGeneracion({ tenantId: 't', requestId: 'r', outcome: 'success', analysis: { grande: 'x'.repeat(5000) } })));
});

// ── Edge Function (estático) ─────────────────────────────────────────────────────────────────────────────────────────────
test('Edge Function: la acción nueva exige sesión y verifica la firma ANTES del cupo', () => {
  assert.match(index, /body\?\.action === CASE_ANALYSIS_ACTION && \(!user \|\| tenantHeaderProspecto \|\| !tenantEfectivo\)/);
  const iAccion = index.indexOf('(body?.action === "generate_image" || body?.action === CASE_ANALYSIS_ACTION || body?.action === RESULT_VERIFIER_ACTION) && user && tenantEfectivo');
  const iCupo = index.indexOf('limitCheck = await checkLimitSinConsumir(tenantEfectivo, CORS);');
  const iConsume = index.indexOf('await checkAndConsumeLimit(req, tenantEfectivo, CORS)');
  assert.ok(iAccion > 0 && iCupo > iAccion && iConsume > iAccion, 'la firma se verifica antes de cualquier cupo');
  // El consentimiento de IA (aiConsent / permisoIA) aplica a la acción nueva: solo se excluye la de fotos clínicas.
  assert.match(index, /\} else if \(body\?\.action !== CLINICAL_PHOTO_ANALYSIS_ACTION\) \{/);
  // La acción nueva NO es «generate_image»: cae en checkLimitSinConsumir y no descuenta cupo de imágenes.
  assert.match(index, /const esGeneracionImagen = body\?\.action === "generate_image";/);
  const rama = index.slice(index.indexOf('if (body.action === CASE_ANALYSIS_ACTION) {'), index.indexOf('if (body.action === CLINICAL_PHOTO_ANALYSIS_ACTION) {\n      const { data: reservation'));
  assert.ok(rama.length > 1500);
  assert.ok(!/checkAndConsumeLimit/.test(rama));
});

test('Edge Function: llamada a Anthropic con salida estructurada, beta de fallback y revisión de stop_reason', () => {
  const rama = index.slice(index.indexOf('if (body.action === CASE_ANALYSIS_ACTION) {'), index.indexOf('if (body.action === CLINICAL_PHOTO_ANALYSIS_ACTION) {\n      const { data: reservation'));
  assert.match(rama, /fetchConTimeout\("https:\/\/api\.anthropic\.com\/v1\/messages"/);
  assert.match(rama, /"anthropic-version": "2023-06-01"/);
  assert.match(rama, /"anthropic-beta": CASE_ANALYSIS_BETA/);
  assert.match(rama, /cuerpoAnalisis\(modeloCaso, mimeCaso, imagenCaso\)/);
  assert.match(rama, /interpretarRespuestaAnalisis\(datosCaso\)/);
  assert.match(rama, /modeloAnalisis\(Deno\.env\)/);
  assert.ok(!/tool_choice|thinking|temperature/.test(rama));
  // Toda falla vuelve 200 con analyzed:false; nunca un 5xx que bloquee la simulación.
  assert.ok(!/status: 5\d\d/.test(rama));
  assert.equal((rama.match(/analyzed: false/g) || []).length >= 5, true);
  assert.match(rama, /respuestaAnalisis\(\{ model: modeloUsado, analysis: resultadoCaso\.analysis, analyzed: true \}\)/);
  assert.match(rama, /outcome: "success", usage: datosCaso\?\.usage, model: modeloUsado, analysis: resultadoCaso\.analysis/);
  assert.match(rama, /requestReason: CASE_ANALYSIS_REASON, contractVersion: CASE_ANALYSIS_CONTRACT, provider: "anthropic"/);
  // Constantes del módulo.
  assert.equal(CA.CASE_ANALYSIS_BETA, 'server-side-fallback-2026-07-01');
  assert.equal(CA.CASE_ANALYSIS_REASON, 'analisis_previo');
  assert.equal(CA.CASE_ANALYSIS_CONTRACT, 'analyze_smile_case_v1');
});

test('Edge Function: tope diario por clínica; si no se puede verificar no bloquea y se registra', () => {
  const rama = index.slice(index.indexOf('if (body.action === CASE_ANALYSIS_ACTION) {'), index.indexOf('if (body.action === CLINICAL_PHOTO_ANALYSIS_ACTION) {\n      const { data: reservation'));
  assert.match(rama, /topeDiarioAnalisis\(Deno\.env\)/);
  assert.match(rama, /\.eq\("contract_version", CASE_ANALYSIS_CONTRACT\)\.gte\("created_at", inicioDiaUTC\(new Date\(\)\)\)/);
  assert.match(rama, /event: "case_analysis_cap_unverified"/);
  assert.match(rama, /event: "case_analysis_cap_reached"/);
  assert.match(rama, /code: "analysis_daily_cap"/);
  assert.match(rama, /SMYL_CASE_ANALYSIS_DAILY_CAP|topeDiarioAnalisis/);
  assert.equal(CA.CASE_ANALYSIS_DEFAULT_DAILY_CAP, 300);
});

test('Edge Function: generate_image acepta caseAnalysisRequestId (≤120), lo verifica en la clínica y lo guarda en la fila', () => {
  assert.match(index, /typeof body\?\.caseAnalysisRequestId === "string"/);
  assert.match(index, /idAnalisis\.length > 120/);
  assert.match(index, /\.eq\("tenant_id", tenantEfectivo\)\.eq\("request_id", idAnalisis\)\s*\.eq\("contract_version", CASE_ANALYSIS_CONTRACT\)/);
  assert.match(index, /analysisRequestId: caseAnalysisRequestIdValido/);
  assert.match(index, /event: "case_analysis_link_not_found"/);
  // La fila del historial también se registra para la acción nueva (con sesión).
  assert.match(index, /\(body\?\.action !== "generate_image" && body\?\.action !== CASE_ANALYSIS_ACTION && body\?\.action !== RESULT_VERIFIER_ACTION\) \|\| !user/);
});

test('el paquete para pegar en el panel de Supabase está al día', () => {
  for (const marca of ['analyze_smile_case_v1', 'function cuerpoAnalisis(', 'function normalizarAnalisis(', 'function interpretarRespuestaAnalisis(', 'caseAnalysisRequestIdValido', 'case_analysis_cap_reached']) {
    assert.ok(bundle.includes(marca), marca);
  }
  assert.ok(!/from "\.\.\/_shared\/case-analysis\.mjs"/.test(bundle));
  assert.ok(!/\bimport\s*\{[^}]*\bas\b[^}]*\}/.test(read('supabase/functions/_shared/case-analysis.mjs')), 'sin «x as y» en imports');
});

// ── Cliente ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
const visual = read('visual-simulation.js');
const batch = read('smyl-photo-batch.js');
const html = read('simulacion-rapida.html');
const sw = read('sw.js');

test('cliente: el análisis ocurre después de autorizar y ANTES de generar; el bloqueo no genera', () => {
  const iRun = visual.indexOf('async function run(context)');
  const run = visual.slice(iRun);
  const iAutoriza = run.indexOf("const aiConsent=(context.batch&&context.batch.consentAt)||new Date().toISOString();");
  const iAnalisis = run.indexOf('caseResult=await caseStep(');
  const iGenera = run.indexOf('candidate=await request(');
  assert.ok(iAutoriza > 0 && iAnalisis > iAutoriza && iGenera > iAnalisis);
  assert.match(run, /caseAnalysisRequestId:caseResult\.requestId,promptFacts:caseResult\.facts,removeAppliance:caseResult\.removeAppliance,adultConfirmed:caseResult\.adultConfirmed,blockOverridden:caseResult\.blockOverridden/);
  assert.match(visual, /if\(context\.batch\|\|!await blockDialog\(decision\.block\.message\)\)throw caseError\(decision\.block\.message,decision\.block\.code\)/);
  assert.match(visual, /action:'analyze_smile_case_v1'/);
  assert.match(visual, /caseAnalysisRequestId:typeof caseAnalysisRequestId==='string'/);
  assert.match(visual, /simulationParams:simulationParams\(options,view,\{removeAppliance,adultConfirmed,blockOverridden\}\)/);
  assert.match(visual, /prompt:prompt\(options\)\+\(root\.SmylDentalReview[^\n]*promptFacts\.join\('\\n'\)/);
  // Solo en la primera generación de la foto, y solo si el módulo de reglas está cargado.
  assert.match(run, /if\(root\.SmylCaseRules&&!options\.materialOnly&&!options\.refineTargets\?\.length&&options\.stage!=='finishing'\)/);
  // El texto del servidor/analisis no se pone en pantalla con innerHTML en el diálogo nuevo.
  const dialogo = visual.slice(visual.indexOf('function caseDialog('), visual.indexOf('async function caseStep('));
  assert.ok(!/innerHTML/.test(dialogo));
  assert.match(dialogo, /Lo que vimos en la foto/);
  assert.match(dialogo, /Continuar/);
  assert.match(dialogo, /'Volver'/);
});

test('cliente: el HTML y el service worker cargan el módulo de reglas antes de visual-simulation.js y suben versiones', () => {
  assert.ok(html.indexOf('smyl-case-rules.js?v=5') > 0 && html.indexOf('smyl-case-rules.js?v=5') < html.indexOf('visual-simulation.js?v=44'));
  assert.ok(sw.includes("'/camila/smyl-case-rules.js?v=5'"));
  assert.match(sw, /const CACHE_VERSION = '[^']*-sim-fase3-consent-v2-sim-fase4-verificador-v2(?:-sim-fase5(?:-sim-fase5b-revision)?)?(?:-sim-fase6(?:-sim-fase6b(?:-fx(?:-fx2)?)?)?)?(?:-importar-expediente-v[0-9]+)?(?:-importar-propuestas-v1)?(?:-exploracion-bucal-v1)?(?:-seguridad-o0-v1)?(?:-exploracion-complementaria-v1)?(?:-denticion-temporal-v1)?';/);
  for (const [file, v] of [['visual-simulation.js', 44], ['visual-simulation.css', 9], ['smile-modes.js', 16], ['smyl-photo-batch.js', 10]]) {
    assert.ok(html.includes(`${file}?v=${v}`), `${file} en simulacion-rapida.html`);
    assert.ok(sw.includes(`/camila/${file}?v=${v}`), `${file} en sw.js`);
  }
  for (const f of ['smyl-case-rules.js', 'visual-simulation.js', 'visual-simulation.css', 'smile-modes.js', 'smyl-photo-batch.js', 'simulacion-rapida.html', 'sw.js']) assert.equal(read('mobile/www/' + f), read(f), `${f} igual en mobile/www`);
  assert.match(read('mobile/scripts/sync-web.js'), /smyl-case-rules\.js/);
  assert.ok(!read('simulacion.html').includes('smyl-case-rules'), 'la ruta con máscara no cambia');
});

test('smile-modes: las reglas de conservar siguen y el aparato declara su prioridad sobre ellas', () => {
  const modes = read('smile-modes.js');
  assert.match(modes, /erase disease signs\. If detail is unclear, preserve it\./);
  assert.match(modes, /The only exception is an explicit REMOVE ORTHODONTIC APPLIANCE instruction/);
});

test('texto de pantalla del diálogo nuevo ≥ 12 px', () => {
  const css = read('visual-simulation.css');
  const cola = css.slice(css.indexOf('.sv-case{'));
  assert.ok(cola.length > 200);
  for (const m of cola.matchAll(/font-size:(\d+)px/g)) assert.ok(Number(m[1]) >= 12, m[0]);
});

// Entorno mínimo para ejecutar visual-simulation.js sin navegador.
function entorno({ analyzeResult, dialogReply, fetchLog, options = {}, probe, analyzeFetch } = {}) {
  const calls = { analyze: 0, request: null, dialog: 0, probe: 0, analyzeFetch: [] };
  const win = { crypto: { randomUUID: () => 'uuid-' + Math.random().toString(16).slice(2) } };
  const documento = { activeElement: null, createElement: () => ({}) };
  const sandbox = { window: win, document: documento, console, fetch: async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.action === 'generate_image') { calls.request = body; return { ok: true, headers: { get: (k) => (k === 'content-type' ? 'application/json' : null) }, json: async () => ({ imageBase64: 'QQ==', generation: { requestId: body.requestId } }) }; }
    if (body.action === 'smile_case_capabilities') {
      calls.probe++;
      if (probe === 'throw') throw new Error('red');
      if (probe === 'old') return { ok: true, json: async () => ({ content: [{ type: 'text', text: 'respuesta genérica de un servidor viejo' }] }) };
      return { ok: probe !== 'fail', json: async () => ({ caseAnalysis: true, enabled: probe !== 'disabled' }) };
    }
    if (body.action === 'analyze_smile_case_v1') {
      calls.analyzeFetch.push(body);
      return { ok: true, json: async () => analyzeFetch };
    }
    throw new Error('fetch inesperado ' + body.action);
  }, AbortController, setTimeout, clearTimeout, Image: class {}, FileReader: class {}, globalThis: null };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('smile-modes.js'), sandbox);
  win.SmylCaseRules = require('../smyl-case-rules.js');
  vm.runInContext(visual, sandbox);
  const V = win.SmylVisualSimulation;
  const context = (extra = {}) => ({
    original: 'data:image/png;base64,QQ==', requestId: 'gen-1', view: 'frontal', endpoint: 'https://x.test/claude', headers: {},
    options: { mode: 'veneers', arch: 'upper', shade: 'A1', ...options },
    authorize: async () => {}, prepare: async () => ({ b64: 'QUJDREVGRw==', mimeType: 'image/png', dataUrl: 'data:image/png;base64,QUJDREVGRw==' }),
    cached: null, save() {}, compose: async () => 'after', discard() {}, accept() {}, onStatus() {}, onGenerated() {}, patientId: 'p-1',
    ...(analyzeResult !== undefined ? { analyze: async (params) => { calls.analyze++; calls.lastAnalyze = params; return typeof analyzeResult === 'function' ? analyzeResult(params) : analyzeResult; } } : {}),
    ...extra,
  });
  return { V, context, calls, sandbox };
}
const conAparato = () => valido({ orthodontic_appliance: el('detected', 0.9, { type: 'brackets_metal' }) });
const sinHallazgos = () => valido({ orthodontic_appliance: el('not_observed', 0.9, { type: 'none' }), crowding: el('not_observed', 0.9, { level: 'none' }) });

test('cliente (vm): foto bloqueada no genera ni pide imagen; el mensaje es el de la regla', async () => {
  const { V, context, calls } = entorno({ analyzeResult: { analyzed: true, requestId: 'an-1', analysis: valido({ photo: { usable: 'no', problem: 'too_dark', confidence: 0.9 } }) } });
  await assert.rejects(() => V.run(context({ batch: { isCurrent: () => true, consentAt: new Date().toISOString() } })), (error) => {
    assert.equal(error.message, 'Falta luz. Toma la foto frente a una ventana o con más luz.');
    assert.equal(error.caseBlocked, true);
    return true;
  });
  assert.equal(calls.analyze, 1);
  assert.equal(calls.request, null, 'no se pidió ninguna imagen');
});

test('cliente (vm): análisis con aparato en lote usa lo predeterminado (quitar) y manda id del análisis, frases fijas y removeAppliance', async () => {
  const { V, context, calls } = entorno({ analyzeResult: { analyzed: true, requestId: 'an-77', analysis: conAparato() } });
  const out = await V.run(context({ batch: { isCurrent: () => true, consentAt: new Date().toISOString(), shared: {} } }));
  assert.equal(typeof out.review, 'function');
  assert.equal(calls.request.caseAnalysisRequestId, 'an-77');
  assert.equal(calls.request.simulationParams.removeAppliance, true);
  assert.match(calls.request.prompt, /REMOVE ORTHODONTIC APPLIANCE: the brackets visible on the teeth are not patient anatomy\./);
  assert.match(calls.request.prompt, /If detail is unclear, preserve it\./); // las reglas generales siguen en el prompt
  assert.equal(calls.request.action, 'generate_image');
  assert.equal(calls.lastAnalyze.aiConsent.length > 10, true);
  assert.equal(calls.lastAnalyze.patientId, 'p-1');
});

test('cliente (vm): sin hallazgos sigue directo, sin frases extra; removeAppliance no se manda', async () => {
  const { V, context, calls } = entorno({ analyzeResult: { analyzed: true, requestId: 'an-2', analysis: sinHallazgos() } });
  await V.run(context({ batch: { isCurrent: () => true, consentAt: new Date().toISOString() } }));
  assert.equal(calls.request.caseAnalysisRequestId, 'an-2');
  assert.ok(!('removeAppliance' in calls.request.simulationParams));
  assert.ok(!/REMOVE ORTHODONTIC APPLIANCE: the/.test(calls.request.prompt));
});

test('cliente (vm): si el análisis falla sigue sin él (sin id, sin frases) y no bloquea', async () => {
  for (const analyzeResult of [{ analyzed: false, reason: 'refusal' }, { analyzed: false, reason: 'error' }, null, () => { throw new Error('red'); }]) {
    const { V, context, calls } = entorno({ analyzeResult });
    await V.run(context({ batch: { isCurrent: () => true, consentAt: new Date().toISOString() } }));
    assert.equal(calls.request.caseAnalysisRequestId, null);
    assert.ok(!('removeAppliance' in calls.request.simulationParams));
  }
});

test('cliente (vm): mismo recorte = una sola llamada de análisis (cache por firma); otra foto vuelve a analizar', async () => {
  const { V, context, calls } = entorno({ analyzeResult: { analyzed: true, requestId: 'an-9', analysis: sinHallazgos() } });
  const batchCtx = () => ({ batch: { isCurrent: () => true, consentAt: new Date().toISOString() } });
  await V.run(context(batchCtx()));
  await V.run(context(batchCtx()));
  assert.equal(calls.analyze, 1);
  assert.equal(calls.request.caseAnalysisRequestId, 'an-9');
  await V.run(context({ ...batchCtx(), prepare: async () => ({ b64: 'OTRAFOTO', mimeType: 'image/png', dataUrl: 'x' }) }));
  assert.equal(calls.analyze, 2);
  // Un análisis fallido no se guarda en la memoria: el siguiente intento vuelve a pedirlo.
  const fallo = entorno({ analyzeResult: { analyzed: false, reason: 'error' } });
  await fallo.V.run(fallo.context(batchCtx()));
  await fallo.V.run(fallo.context(batchCtx()));
  assert.equal(fallo.calls.analyze, 2);
});

test('cliente (vm): cambio solo de tono, corrección local y etapa de carillas no analizan', async () => {
  for (const options of [{ materialOnly: true }, { refineTargets: ['12'] }, { stage: 'finishing' }]) {
    const { V, context, calls } = entorno({ analyzeResult: { analyzed: true, requestId: 'a', analysis: valido({ photo: { usable: 'no', problem: 'blurry', confidence: 0.9 } }) }, options });
    await V.run(context({ batch: { isCurrent: () => true, consentAt: new Date().toISOString() } }));
    assert.equal(calls.analyze, 0, JSON.stringify(options));
    assert.ok(calls.request);
  }
});

// DOM mínimo: lo justo para que el diálogo «Lo que vimos en la foto» se construya y la persona «responda» desde la prueba.
function domFalso(respuesta) {
  const todos = [];
  const fabrica = (tag) => {
    const e = { tag, children: [], listeners: {}, dataset: {}, attrs: {}, className: '', textContent: '', checked: false, disabled: false, hidden: false };
    e.append = (...hijos) => { e.children.push(...hijos); };
    e.replaceChildren = (...hijos) => { e.children = hijos; };
    e.addEventListener = (tipo, fn) => { (e.listeners[tipo] ||= []).push(fn); };
    e.setAttribute = (k, v) => { e.attrs[k] = v; };
    e.focus = () => {}; e.close = () => {}; e.remove = () => {};
    e.querySelector = (sel) => { const m = /\[data-key="(.+)"\]/.exec(sel); const buscar = (n) => { for (const h of n.children) { if (h.dataset?.key === m[1]) return h; const r = buscar(h); if (r) return r; } return null; }; return buscar(e); };
    e.fire = (tipo) => (e.listeners[tipo] || []).forEach((fn) => fn({ preventDefault() {} }));
    e.showModal = () => respuesta(e, todos);
    todos.push(e);
    return e;
  };
  return { activeElement: null, body: { append() {} }, createElement: fabrica, todos };
}
const hallar = (nodo, pred) => { if (pred(nodo)) return nodo; for (const h of nodo.children || []) { const r = hallar(h, pred); if (r) return r; } return null; };

test('cliente (vm): posible menor en lote: se pide confirmar una vez; sin confirmar bloquea esa foto con el mensaje acordado', async () => {
  const analysis = valido({ possible_child_dentition: el('detected', 0.9) });
  // La persona toca «Volver».
  const a = entorno({ analyzeResult: { analyzed: true, requestId: 'a', analysis } });
  a.sandbox.document = a.sandbox.window.document = domFalso((dialogo) => hallar(dialogo, (n) => n.dataset?.action === 'cancel').fire('click'));
  const shared = {};
  await assert.rejects(() => a.V.run(a.context({ batch: { isCurrent: () => true, consentAt: new Date().toISOString(), shared } })), (error) => {
    assert.equal(error.message, 'Confirma la edad del paciente para simular esta foto');
    assert.equal(error.caseBlocked, true);
    return true;
  });
  assert.equal(a.calls.request, null);
  // La persona marca la casilla y continúa: el lote la recuerda y no vuelve a preguntar.
  const b = entorno({ analyzeResult: { analyzed: true, requestId: 'b', analysis } });
  let preguntas = 0;
  b.sandbox.document = domFalso((dialogo) => {
    preguntas++;
    const casilla = hallar(dialogo, (n) => n.dataset?.key === 'adult');
    assert.ok(casilla, 'hay casilla de mayoría de edad');
    assert.equal(hallar(dialogo, (n) => n.dataset?.action === 'accept').disabled, true, 'sin marcar no se puede continuar');
    casilla.checked = true; casilla.fire('change');
    hallar(dialogo, (n) => n.dataset?.action === 'accept').fire('click');
  });
  const compartido = {};
  const lote = () => ({ batch: { isCurrent: () => true, consentAt: new Date().toISOString(), shared: compartido } });
  await b.V.run(b.context(lote()));
  await b.V.run(b.context({ ...lote(), prepare: async () => ({ b64: 'OTRA', mimeType: 'image/png', dataUrl: 'x' }) }));
  assert.equal(preguntas, 1);
  assert.equal(compartido.adultConfirmed, true);
  assert.ok(b.calls.request);
});

test('cliente (vm): ruta individual con aviso: diálogo con interruptor, el estado del interruptor viaja y «Volver» no genera', async () => {
  const analysis = valido({ orthodontic_appliance: el('detected', 0.9, { type: 'brackets_metal' }), spaces_or_possible_missing: el('detected', 0.8), crowding: el('detected', 0.9, { level: 'marked' }) });
  const params = (extra) => ({ input: { b64: 'QUJD', mimeType: 'image/png' }, options: { mode: 'veneers', arch: 'upper' }, aiConsent: new Date().toISOString(), patientId: 'p-1', simulationConsentId: null, ...extra });
  // Apaga el interruptor y continúa.
  const a = entorno({ analyzeResult: { analyzed: true, requestId: 'ind-1', analysis } });
  a.sandbox.document = domFalso((dialogo) => {
    const textos = []; (function rec(n) { if (n.textContent) textos.push(n.textContent); n.children.forEach(rec); })(dialogo);
    const todo = textos.join('|');
    assert.match(todo, /Lo que vimos en la foto/);
    assert.match(todo, /Vimos un espacio entre los dientes/);
    assert.match(todo, /Mostrar la sonrisa sin brackets/);
    assert.match(todo, /Vista previa ilustrativa; no predice el resultado de tu tratamiento\./);
    assert.match(todo, /¿Quieres verlos también alineados\?/);
    const interruptor = hallar(dialogo, (n) => n.dataset?.key === 'toggle');
    assert.equal(interruptor.checked, true, 'encendido por defecto en carillas');
    interruptor.checked = false; interruptor.fire('change');
    hallar(dialogo, (n) => n.dataset?.action === 'accept').fire('click');
  });
  const r = await a.V.caseStep(a.context(), params());
  assert.equal(r.requestId, 'ind-1');
  assert.equal(r.removeAppliance, false);
  assert.ok(r.facts.some((f) => /^An orthodontic appliance is present; keep it exactly as photographed\.$/.test(f)));
  assert.ok(r.facts.some((f) => /Keep that gap exactly as photographed/.test(f)));
  assert.equal(r.options.mode, 'veneers');
  // Interruptor sin tocar: se quita el aparato.
  const d = entorno({ analyzeResult: { analyzed: true, requestId: 'ind-4', analysis } });
  d.sandbox.document = domFalso((dialogo) => hallar(dialogo, (n) => n.dataset?.action === 'accept').fire('click'));
  const rd = await d.V.caseStep(d.context(), params());
  assert.equal(rd.removeAppliance, true);
  assert.match(rd.facts[0], /^REMOVE ORTHODONTIC APPLIANCE/);
  // «Volver»: no se sigue.
  const b = entorno({ analyzeResult: { analyzed: true, requestId: 'ind-2', analysis } });
  b.sandbox.document = domFalso((dialogo) => hallar(dialogo, (n) => n.dataset?.action === 'cancel').fire('click'));
  await assert.rejects(() => b.V.caseStep(b.context(), params()), /Generación cancelada\. No se solicitó una imagen\./);
  // Sugerencia «¿Quieres verlos también alineados?»: cambia el objetivo a combinado.
  const c = entorno({ analyzeResult: { analyzed: true, requestId: 'ind-3', analysis } });
  let cambio = null;
  c.sandbox.document = domFalso((dialogo) => {
    hallar(dialogo, (n) => n.dataset?.key === 'suggest').fire('click');
    hallar(dialogo, (n) => n.dataset?.action === 'accept').fire('click');
  });
  const rc = await c.V.caseStep(c.context({ onObjectiveChange: (m) => { cambio = m; } }), params());
  assert.equal(cambio, 'combined');
  assert.equal(rc.options.mode, 'combined');
});

test('cliente (vm): aparato incierto en la ruta individual: pregunta «¿Tiene brackets o aparato?» y la respuesta decide', async () => {
  const analysis = valido({ orthodontic_appliance: el('uncertain', 0.4, { type: 'unknown' }), crowding: el('not_observed', 0.9, { level: 'none' }) });
  const params = { input: { b64: 'QUJD', mimeType: 'image/png' }, options: { mode: 'alignment', arch: 'upper' }, aiConsent: new Date().toISOString() };
  const e = entorno({ analyzeResult: { analyzed: true, requestId: 'q-1', analysis } });
  e.sandbox.document = domFalso((dialogo) => {
    const textos = []; (function rec(n) { if (n.textContent) textos.push(n.textContent); n.children.forEach(rec); })(dialogo);
    assert.ok(textos.includes('¿Tiene brackets o aparato?'));
    hallar(dialogo, (n) => n.dataset?.key === 'appliance-yes').fire('change');
    assert.ok(hallar(dialogo, (n) => n.dataset?.key === 'toggle'), 'al decir que sí aparece el interruptor');
    hallar(dialogo, (n) => n.dataset?.action === 'accept').fire('click');
  });
  const r = await e.V.caseStep(e.context(), params);
  assert.equal(r.removeAppliance, true);
  assert.match(r.facts[0], /^REMOVE ORTHODONTIC APPLIANCE/);
});

test('lote: comparte estado, marca la foto no apta con su mensaje y sigue con las demás', () => {
  assert.match(batch, /const shared=\{adultConfirmed:false\};/);
  assert.match(batch, /batch:\{isCurrent:current,key:row\.key,consentAt,shared\}/);
  assert.match(batch, /row\.status=error\.caseBlocked\?'blocked':'failed'/);
  assert.match(batch, /blocked:'Toma otra foto'/);
  assert.match(batch, /No se gastó ninguna imagen en ellas/);
});

test('rapida: el estado «analizando» y el cambio de objetivo sugerido llegan a la pantalla', () => {
  assert.match(html, /analyzing:'Mirando tu foto…'/);
  assert.match(html, /onObjectiveChange:function\(mode\)/);
});

// ── Correcciones de la revisión ──────────────────────────────────────────────────────────────────────────────────────────
const loteCtx = () => ({ batch: { isCurrent: () => true, consentAt: new Date().toISOString(), shared: {} } });

test('módulo puro: imagen del análisis (tamaño y tipo), bandera de apagado y límite de llamadas en curso', () => {
  const b64 = 'A'.repeat(100);
  assert.deepEqual(CA.imagenAnalisisValida(b64, 'image/png'), { ok: true, base64: b64, mimeType: 'image/png' });
  assert.equal(CA.imagenAnalisisValida('data:image/png;base64,' + b64, 'image/png').base64, b64);
  assert.equal(CA.imagenAnalisisValida(b64, undefined).mimeType, 'image/jpeg');
  assert.equal(CA.imagenAnalisisValida(b64, 'image/gif').ok, false);
  assert.equal(CA.imagenAnalisisValida(b64, 'application/pdf').ok, false);
  assert.equal(CA.imagenAnalisisValida('', 'image/png').ok, false);
  assert.equal(CA.imagenAnalisisValida(null, 'image/png').ok, false);
  assert.equal(CA.imagenAnalisisValida('no es base64!!', 'image/png').ok, false);
  assert.equal(CA.CASE_ANALYSIS_MAX_BASE64, 6900000);
  assert.ok(CA.CASE_ANALYSIS_MAX_BASE64 * 3 / 4 < 5 * 1024 * 1024, 'bajo el límite de 5 MB por imagen de Anthropic');
  assert.equal(CA.imagenAnalisisValida('A'.repeat(CA.CASE_ANALYSIS_MAX_BASE64), 'image/png').ok, true);
  assert.equal(CA.imagenAnalisisValida('A'.repeat(CA.CASE_ANALYSIS_MAX_BASE64 + 1), 'image/png').ok, false);
  const env = (m) => ({ get: (k) => m[k] ?? null });
  assert.equal(CA.analisisHabilitado(env({})), true);
  assert.equal(CA.analisisHabilitado(env({ SMYL_CASE_ANALYSIS_ENABLED: 'true' })), true);
  assert.equal(CA.analisisHabilitado(env({ SMYL_CASE_ANALYSIS_ENABLED: 'false' })), false);
  assert.equal(CA.analisisHabilitado(env({ SMYL_CASE_ANALYSIS_ENABLED: ' FALSE ' })), false);
  const lim = CA.crearLimitadorConcurrencia(3);
  assert.deepEqual([lim.tomar('a'), lim.tomar('a'), lim.tomar('a'), lim.tomar('a')], [true, true, true, false]);
  assert.equal(lim.tomar('b'), true, 'otra persona no se ve afectada');
  lim.soltar('a');
  assert.equal(lim.tomar('a'), true);
  for (let i = 0; i < 5; i++) lim.soltar('a');
  assert.equal(lim.enCurso('a'), 0);
  assert.equal(CA.CASE_ANALYSIS_MAX_CONCURRENT, 3);
});

test('bitácora: adultConfirmed y blockOverridden viajan en los parámetros (declaración del navegador)', async () => {
  const { parametrosSimulacion } = await import('../supabase/functions/_shared/simulation-history.mjs');
  assert.deepEqual(parametrosSimulacion({ mode: 'veneers', adultConfirmed: true, blockOverridden: true, removeAppliance: false }), { mode: 'veneers', adultConfirmed: true, blockOverridden: true, removeAppliance: false });
});

test('Edge Function: el análisis ignora el requestId del cliente y limita llamadas en curso y por minuto', () => {
  assert.match(index, /const requestId = body\?\.action !== CASE_ANALYSIS_ACTION && body\?\.action !== RESULT_VERIFIER_ACTION && typeof body\?\.requestId === "string"/);
  const rama = index.slice(index.indexOf('if (body.action === CASE_ANALYSIS_ACTION) {'), index.indexOf('if (body.action === CLINICAL_PHOTO_ANALYSIS_ACTION) {\n      const { data: reservation'));
  assert.ok(!/body\.requestId|body\?\.requestId/.test(rama), 'la rama no usa el requestId del cliente');
  assert.match(rama, /limitadorAnalisis\.tomar\(claveActor\)/);
  assert.match(rama, /\} finally \{\s+limitadorAnalisis\.soltar\(claveActor\);/);
  assert.match(rama, /reason: "busy"/);
  assert.match(rama, /\.eq\("actor_id", user!\.id\)/);
  assert.match(rama, /CASE_ANALYSIS_PER_MINUTE/);
  assert.equal(CA.CASE_ANALYSIS_PER_MINUTE, 10);
  // El tope diario sigue contando filas: ya no depende de un id repetido.
  assert.match(rama, /case_analysis_cap_reached/);
});

test('Edge Function: bandera de apagado, firma v2 y sonda de capacidades sin proveedor', () => {
  const rama = index.slice(index.indexOf('if (body.action === CASE_ANALYSIS_ACTION) {'), index.indexOf('if (body.action === CLINICAL_PHOTO_ANALYSIS_ACTION) {\n      const { data: reservation'));
  const iOff = rama.indexOf('reason: "disabled"'), iVersion = rama.indexOf('reason: "consent_version"'), iProveedor = rama.indexOf('api.anthropic.com');
  assert.ok(iOff > 0 && iVersion > iOff && iProveedor > iVersion, 'apagado y versión de la firma se revisan antes de llamar al proveedor');
  assert.match(rama, /!pacienteDelExpediente && simulationConsentId && firmaTextVersion !== CASE_ANALYSIS_CONSENT_VERSION/);
  assert.equal(CA.CASE_ANALYSIS_CONSENT_VERSION, 'sim-consent-v2');
  assert.match(index, /\.select\("id, patient_id, created_at, created_by, text_version"\)/);
  // La sonda: sin imagen, solo con sesión, antes de la verificación de consentimiento y sin proveedor.
  const iSonda = index.indexOf('if (body?.action === CASE_ANALYSIS_CAPABILITIES_ACTION) {');
  assert.ok(iSonda > 0 && iSonda < index.indexOf('Autorización de IA del paciente que consultó la fase 1'));
  const sonda = index.slice(iSonda, index.indexOf('\n  }\n', iSonda));
  assert.match(sonda, /caseAnalysis: true, enabled: analisisHabilitado\(Deno\.env\)/);
  assert.match(sonda, /status: 401/);
  assert.ok(!/fetch|anthropic|imageBase64/i.test(sonda));
  assert.equal(CA.CASE_ANALYSIS_CAPABILITIES_ACTION, 'smile_case_capabilities');
});

test('Edge Function: los 30 usos de la firma no cuentan los análisis previos', () => {
  assert.match(index, /\.eq\("consent_id", consentimientoDeclarado\)\s+\.or\(GENERATION_ROW_FILTER\)/);
});

test('Edge Function: comentario de analysis_request_id no promete «la misma foto»', () => {
  assert.match(index, /el análisis previo que declaró el cliente/);
  assert.ok(!/análisis previo de la foto \(misma clínica\)/.test(index));
});

test('texto firmado sim-consent-v2: nombra a Anthropic, v1 solo por compatibilidad y huella igual a la de la migración', async () => {
  const { createHash } = await import('node:crypto');
  const consent = read('smyl-sim-consent.js');
  const texto = consent.match(/const TEXT = '([^']*)';/)[1];
  assert.equal(texto, 'Autorizo a la clínica a procesar mi fotografía dental con inteligencia artificial mediante SMYL y sus proveedores (OpenAI y Anthropic, que procesan la imagen fuera de México) para crear una ilustración estética de cómo podría verse mi sonrisa. Entiendo que no es un diagnóstico, no indica tratamiento ni garantiza resultados. Si la clínica guarda la simulación, queda en mi perfil, aparte de mi expediente clínico.');
  const sha = createHash('sha256').update(texto, 'utf8').digest('hex');
  const mig = read('supabase/migrations/20261217112000_smyl_simulation_consent_v2.sql');
  assert.ok(mig.includes(`when 'sim-consent-v2' then '${sha}'`));
  assert.ok(mig.includes("when 'sim-consent-v1' then '8de4889b4f93e3b1ff8bd8c11f793794e63e44ab61889401fd075f999d1bad22'"));
  assert.match(consent, /const VERSION = 'sim-consent-v2';/);
  assert.match(consent, /const LEGACY_VERSION = 'sim-consent-v1';/);
  assert.match(read('scripts/migration-sentinels.mjs'), /'20261217112000': \{ sentinel: `select exists\(select 1 from pg_proc p where p\.pronamespace = 'public'::regnamespace and p\.proname = 'smyl_record_simulation_consent' and p\.prosrc like '%sim-consent-v2%'\) as ok` \}/);
  // Casillas sin firma: también nombran a Anthropic.
  for (const f of ['visual-simulation.js', 'smyl-photo-batch.js']) {
    const t = read(f);
    assert.ok(t.includes('(OpenAI y Anthropic, fuera de México)'), f);
    assert.ok(!t.includes('(OpenAI, fuera de México)'), f);
  }
  assert.ok(!read('mobile/www/smyl-sim-consent.js').includes("TEXT = 'x") && read('mobile/www/smyl-sim-consent.js') === consent);
});

test('cliente (vm): sonda de capacidades una vez por sesión, ANTES de enviar la primera foto; servidor viejo o apagado = sin análisis', async () => {
  const buenAnalisis = { analyzed: true, requestId: 'srv-1', analysis: sinHallazgos() };
  // Servidor nuevo: una sonda y luego el análisis (con el id que devuelve el servidor).
  const ok = entorno({ analyzeFetch: buenAnalisis });
  await ok.V.run(ok.context(loteCtx()));
  assert.equal(ok.calls.probe, 1);
  assert.equal(ok.calls.analyzeFetch.length, 1);
  assert.equal(ok.calls.request.caseAnalysisRequestId, 'srv-1');
  await ok.V.run(ok.context({ ...loteCtx(), prepare: async () => ({ b64: 'OTRAFOTO', mimeType: 'image/png', dataUrl: 'x' }) }));
  assert.equal(ok.calls.probe, 1, 'la sonda se cachea por sesión');
  assert.equal(ok.calls.analyzeFetch.length, 2);
  // Servidor viejo (responde otra cosa), apagado, falla o sin red: NO se manda la foto al análisis y la simulación sigue.
  for (const probe of ['old', 'disabled', 'fail', 'throw']) {
    const e = entorno({ analyzeFetch: buenAnalisis, probe });
    await e.V.run(e.context(loteCtx()));
    assert.equal(e.calls.probe, 1, probe);
    assert.equal(e.calls.analyzeFetch.length, 0, `${probe}: ninguna foto salió hacia el análisis`);
    assert.equal(e.calls.request.caseAnalysisRequestId, null, probe);
  }
  // La sonda no lleva imagen.
  assert.match(visual, /body:JSON\.stringify\(\{action:'smile_case_capabilities'\}\)/);
});

test('cliente: «Usar la foto de todos modos» tras un bloqueo; sin ese botón en lote, y el bloqueo no se guarda', async () => {
  const malo = () => ({ analyzed: true, requestId: 'b-1', analysis: valido({ photo: { usable: 'no', problem: 'blurry', confidence: 0.9 }, orthodontic_appliance: el('detected', 0.9, { type: 'brackets_metal' }) }) });
  const params = () => ({ input: { b64: 'QUJD', mimeType: 'image/png' }, options: { mode: 'veneers', arch: 'upper' }, aiConsent: new Date().toISOString() });
  // «Tomar otra foto»: se detiene con el mensaje de la regla.
  const a = entorno({ analyzeResult: malo() });
  let textos = [];
  a.sandbox.document = domFalso((d) => { textos = []; (function rec(n) { if (n.textContent) textos.push(n.textContent); n.children.forEach(rec); })(d); hallar(d, (n) => n.dataset?.action === 'cancel').fire('click'); });
  await assert.rejects(() => a.V.caseStep(a.context(), params()), (e) => e.caseBlocked === true && e.message === 'La foto salió movida. Tómala de nuevo con el teléfono quieto.');
  assert.ok(textos.includes('Usar la foto de todos modos') && textos.includes('Tomar otra foto'));
  // «Usar la foto de todos modos»: sigue, lo declara, y los avisos y frases fijas siguen aplicando (aparato).
  const b = entorno({ analyzeResult: malo() });
  b.sandbox.document = domFalso((d) => { const primero = hallar(d, (n) => n.dataset?.action === 'override'); if (primero) primero.fire('click'); else hallar(d, (n) => n.dataset?.action === 'accept').fire('click'); });
  const r = await b.V.caseStep(b.context(), params());
  assert.equal(r.blockOverridden, true);
  assert.equal(r.requestId, 'b-1');
  assert.match(r.facts[0], /^REMOVE ORTHODONTIC APPLIANCE/);
  // El análisis de una foto inservible no se guarda: reintentar vuelve a mirarla.
  await b.V.caseStep(b.context(), params());
  assert.equal(b.calls.analyze, 2);
  // En lote no hay diálogo: la foto queda bloqueada (se simula sola desde la ruta individual).
  const c = entorno({ analyzeResult: malo() });
  await assert.rejects(() => c.V.caseStep(c.context(loteCtx()), params()), (e) => e.caseBlocked === true);
  // La regla pura: con overrideBlock no bloquea y no repite el aviso de foto dudosa.
  const R = require('../smyl-case-rules.js');
  const d = R.decide(malo().analysis, 'veneers', { overrideBlock: true });
  assert.equal(d.block, null);
  assert.ok(!d.notices.some((n) => n.code === 'photo_uncertain'));
  assert.equal(R.decide(malo().analysis, 'veneers', {}).block.code, 'photo_blurry');
});

test('cliente (vm): la mayoría de edad confirmada viaja como adultConfirmed en simulationParams', async () => {
  const e = entorno({ analyzeResult: { analyzed: true, requestId: 'ad-1', analysis: valido({ possible_child_dentition: el('detected', 0.9) }) } });
  await e.V.run(e.context({ batch: { isCurrent: () => true, consentAt: new Date().toISOString(), shared: { adultConfirmed: true } } }));
  assert.equal(e.calls.request.simulationParams.adultConfirmed, true);
  const sin = entorno({ analyzeResult: { analyzed: true, requestId: 'ad-2', analysis: sinHallazgos() } });
  await sin.V.run(sin.context(loteCtx()));
  assert.ok(!('adultConfirmed' in sin.calls.request.simulationParams));
  assert.ok(!('blockOverridden' in sin.calls.request.simulationParams));
});
