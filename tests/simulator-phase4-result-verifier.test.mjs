// Simulador · fase 4 — verificador del resultado: contrato estático de la Edge Function, cliente (run) y versiones.
// Las pruebas con diálogo real usan jsdom si está disponible: SMYL_JSDOM_DIR=/ruta/con/node_modules (si no, se omiten).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import * as RV from '../supabase/functions/_shared/result-verifier.mjs';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
const index = read('supabase/functions/claude/index.ts');
const bundle = read('docs/bundles/claude.single-file.ts');
const visual = read('visual-simulation.js');
const batch = read('smyl-photo-batch.js');
const html = read('simulacion-rapida.html');
const sw = read('sw.js');

let JSDOM;
try { ({ JSDOM } = require(require.resolve('jsdom', { paths: [...(process.env.SMYL_JSDOM_DIR ? [resolve(process.env.SMYL_JSDOM_DIR)] : []), resolve('.')] }))); } catch { /* sin jsdom: se omiten las pruebas con diálogo */ }
const skipDom = JSDOM ? false : 'Define SMYL_JSDOM_DIR (carpeta con node_modules/jsdom) para ejecutar el diálogo real.';

// Rama del verificador dentro de la Edge Function.
const rama = index.slice(index.indexOf('if (body.action === RESULT_VERIFIER_ACTION) {'), index.indexOf('if (body.action === CLINICAL_PHOTO_ANALYSIS_ACTION) {\n      const { data: reservation'));

// ── Servidor (estático) ────────────────────────────────────────────────────────────────────────────────
test('servidor: la rama existe y está antes de la reserva de fotos clínicas y de la generación de imagen', () => {
  assert.ok(rama.length > 2000, 'rama del verificador encontrada');
  assert.ok(index.indexOf('if (body.action === RESULT_VERIFIER_ACTION) {') < index.indexOf('if (body.action === "generate_image") {\n      const imageStartedAt'));
});

test('servidor: exige sesión (401), igual que el análisis', () => {
  assert.match(index, /body\?\.action === RESULT_VERIFIER_ACTION && \(!user \|\| tenantHeaderProspecto \|\| !tenantEfectivo\)/);
  const i = index.indexOf('body?.action === RESULT_VERIFIER_ACTION && (!user');
  assert.match(index.slice(i, i + 400), /status: 401/);
  assert.match(index.slice(i, i + 400), /code: "session_required"/);
});

test('servidor: firma/consentimiento verificados ANTES del cupo y del proveedor, con las mismas compuertas que el análisis', () => {
  const iFirma = index.indexOf('(body?.action === "generate_image" || body?.action === CASE_ANALYSIS_ACTION || body?.action === RESULT_VERIFIER_ACTION) && user && tenantEfectivo');
  const iCupo = index.indexOf('limitCheck = await checkLimitSinConsumir(tenantEfectivo, CORS);');
  const iConsume = index.indexOf('await checkAndConsumeLimit(req, tenantEfectivo, CORS)');
  const iProveedor = index.indexOf('api.anthropic.com', index.indexOf('if (body.action === RESULT_VERIFIER_ACTION) {'));
  assert.ok(iFirma > 0 && iCupo > iFirma && iConsume > iFirma && iProveedor > iCupo);
  // aiConsent / permisoIA aplican (solo se excluye la acción de fotos clínicas).
  assert.match(index, /\} else if \(body\?\.action !== CLINICAL_PHOTO_ANALYSIS_ACTION\) \{/);
  // La firma de pantalla solo ampara si es sim-consent-v2, y se comprueba antes de llamar al proveedor.
  assert.equal(RV.RESULT_VERIFIER_CONSENT_VERSION, 'sim-consent-v2');
  const iVersion = rama.indexOf('firmaTextVersion !== RESULT_VERIFIER_CONSENT_VERSION');
  assert.ok(iVersion > 0 && iVersion < rama.indexOf('api.anthropic.com'));
  assert.match(rama, /!pacienteDelExpediente && simulationConsentId && firmaTextVersion !== RESULT_VERIFIER_CONSENT_VERSION/);
  assert.match(rama, /sinVerificar\("consent_version"\)/);
});

test('servidor: NO consume cupo de imágenes (solo checkLimitSinConsumir) y no usa el requestId del cliente', () => {
  assert.ok(!/checkAndConsumeLimit/.test(rama));
  assert.match(index, /const esGeneracionImagen = body\?\.action === "generate_image";/);
  assert.match(index, /const requestId = body\?\.action !== CASE_ANALYSIS_ACTION && body\?\.action !== RESULT_VERIFIER_ACTION && typeof body\?\.requestId === "string"/);
  assert.ok(!/body\.requestId|body\?\.requestId/.test(rama));
});

test('servidor: limitador por actor en curso (con finally) y por minuto; apagado; todo error vuelve 200', () => {
  assert.match(rama, /limitadorVerificador\.tomar\(claveVer\)/);
  assert.match(rama, /\} finally \{\s+limitadorVerificador\.soltar\(claveVer\);/);
  assert.match(rama, /RESULT_VERIFIER_PER_MINUTE/);
  assert.match(rama, /\.eq\("actor_id", user!\.id\)/);
  assert.match(index, /const limitadorVerificador = crearLimitadorConcurrencia\(RESULT_VERIFIER_MAX_CONCURRENT\)/);
  assert.equal(RV.RESULT_VERIFIER_MAX_CONCURRENT, 3);
  assert.equal(RV.RESULT_VERIFIER_PER_MINUTE, 10);
  assert.match(rama, /if \(!verificadorHabilitado\(Deno\.env\)\) return sinVerificar\("disabled"\)/);
  assert.ok(rama.indexOf('verificadorHabilitado(Deno.env)') < rama.indexOf('api.anthropic.com'));
  assert.ok(!/status: (4|5)\d\d/.test(rama), 'la rama responde siempre 200');
  assert.match(rama, /status: 200/);
  assert.match(rama, /verified: false, verdict: "no_verificado"/);
});

test('servidor: llamada a Anthropic igual que el análisis: fetch directo, beta de fallback, sin tool_choice/thinking/temperature, revisa stop_reason', () => {
  assert.match(rama, /"https:\/\/api\.anthropic\.com\/v1\/messages"/);
  assert.match(rama, /"anthropic-beta": RESULT_VERIFIER_BETA/);
  assert.equal(RV.RESULT_VERIFIER_BETA, 'server-side-fallback-2026-07-01');
  assert.match(rama, /cuerpoVerificacion\(modeloVer, imagenAntes, imagenDespues\)/);
  assert.match(rama, /modeloVerificador\(Deno\.env\)/);
  assert.ok(!/tool_choice|thinking|temperature/.test(rama));
  const modulo = read('supabase/functions/_shared/result-verifier.mjs');
  assert.ok(!/tool_choice\s*:|thinking\s*:|temperature\s*:/.test(modulo));
  assert.match(modulo, /fallbacks: 'default'/);
  assert.match(modulo, /stop_reason === 'refusal'/);
  assert.match(modulo, /stop_reason === 'max_tokens'/);
  assert.match(modulo, /SMYL_RESULT_VERIFIER_MODEL/);
  assert.match(modulo, /SMYL_RESULT_VERIFIER_ENABLED/);
  assert.match(rama, /interpretarRespuestaVerificacion\(datosVer, contexto\)/);
  assert.match(rama, /fetchConTimeout/);
});

test('servidor: valida las dos imágenes y el objetivo antes de llamar al proveedor (200 con motivo, no 400)', () => {
  assert.match(rama, /imagenVerificacionValida\(body\.beforeBase64, body\.beforeMimeType\)/);
  assert.match(rama, /imagenVerificacionValida\(body\.afterBase64, body\.afterMimeType\)/);
  assert.match(rama, /entradaVerificacion\(body\)/);
  assert.match(rama, /!entrada\.ok \|\| !imagenAntes\.ok \|\| !imagenDespues\.ok/);
  assert.ok(rama.indexOf('imagenVerificacionValida(body.afterBase64') < rama.indexOf('api.anthropic.com'));
});

test('servidor: la bitácora registra una fila por verificación con contrato, razón, padre, uso, tiempo y análisis normalizado', () => {
  assert.match(rama, /requestReason: RESULT_VERIFIER_REASON, contractVersion: RESULT_VERIFIER_CONTRACT, provider: "anthropic", model: modeloVer/);
  assert.match(rama, /parentRequestId: idGeneracion/);
  assert.match(rama, /elapsedMs: Math\.round\(performance\.now\(\) - inicioVer\)/);
  assert.match(rama, /usage: datosVer\?\.usage/);
  assert.match(rama, /analysis: resultadoVer\.checks, verdict: resultadoVer\.verdict/);
  assert.match(rama, /outcome: "error", errorCode/);
  assert.equal(RV.RESULT_VERIFIER_REASON, 'verificacion_resultado');
  assert.equal(RV.RESULT_VERIFIER_CONTRACT, 'verify_smile_result_v1');
  // registrarGeneracion acepta la acción.
  assert.match(index, /body\?\.action !== CASE_ANALYSIS_ACTION && body\?\.action !== RESULT_VERIFIER_ACTION\) \|\| !user/);
});

test('servidor: el veredicto se escribe en la generación original solo del mismo tenant y actor, una vez, y nunca un «no_verificado»', () => {
  assert.match(rama, /\.update\(\{ verdict: veredicto, verification: verificacion \}\)/);
  assert.match(rama, /\.eq\("tenant_id", tenantEfectivo as string\)\.eq\("actor_id", user!\.id\)\.eq\("request_id", idGeneracion\)/);
  assert.match(rama, /\.or\(GENERATION_ROW_FILTER\)\.is\("verdict", null\)/);
  assert.match(rama, /veredicto === "no_verificado"\) return/);
  assert.equal(RV.GENERATION_ROW_FILTER, 'contract_version.is.null,and(contract_version.neq.analyze_smile_case_v1,contract_version.neq.verify_smile_result_v1)');
  assert.match(rama, /resumenVerificacion\(resultadoVer\.checks/);
  // Los 30 usos de la firma no cuentan análisis ni verificaciones.
  assert.match(index, /\.eq\("consent_id", consentimientoDeclarado\)\s+\.or\(GENERATION_ROW_FILTER\)/);
});

test('servidor: el filtro PostgREST del veredicto en la fila original queda fijo (tenant, actor, request_id, tipo, verdict is null)', () => {
  const compacto = rama.replace(/\s+/g, ' ');
  assert.ok(compacto.includes('.from("smyl_simulation_generations") .update({ verdict: veredicto, verification: verificacion }) .eq("tenant_id", tenantEfectivo as string).eq("actor_id", user!.id).eq("request_id", idGeneracion) .or(GENERATION_ROW_FILTER).is("verdict", null) .select("id");'));
  // El «no_verificado» nunca se escribe y la escritura no usa ningún id del cliente salvo generationRequestId, ya acotado a ≤120.
  assert.match(rama, /if \(!idGeneracion \|\| veredicto === "no_verificado"\) return;/);
});

test('servidor: tope diario por clínica del verificador (300, SMYL_RESULT_VERIFIER_DAILY_CAP), sin bloquear si no se puede contar', () => {
  assert.match(rama, /topeDiarioVerificador\(Deno\.env\)/);
  assert.match(rama, /\.eq\("tenant_id", tenantEfectivo as string\)\s+\.eq\("contract_version", RESULT_VERIFIER_CONTRACT\)\.gte\("created_at", inicioDiaUTC\(new Date\(\)\)\)/);
  assert.match(rama, /\(usadosHoyVer \|\| 0\) >= topeVer/);
  assert.match(rama, /return sinVerificar\("error", \{ code: "verifier_daily_cap" \}\)/);
  assert.match(rama, /if \(errorTopeVer\) console\.warn\(JSON\.stringify\(\{ event: "result_verifier_cap_unverified"/);
  assert.ok(rama.indexOf('verifier_daily_cap') < rama.indexOf('api.anthropic.com'), 'el tope se revisa antes del proveedor');
  assert.match(read('supabase/functions/_shared/result-verifier.mjs'), /SMYL_RESULT_VERIFIER_DAILY_CAP/);
  assert.ok(bundle.includes('verifier_daily_cap') && bundle.includes('topeDiarioVerificador'));
});

test('servidor: la respuesta siempre trae verified, verdict, reasons y requestId; los motivos son códigos, nunca texto del modelo', () => {
  assert.match(rama, /JSON\.stringify\(\{ requestId, reasons: \[\], \.\.\.cuerpo \}\)/);
  // Fase 6: solo con simulationParams.bench === true se agregan además las señales normalizadas (estados y números, nunca texto del modelo).
  assert.match(rama, /respuestaVerificador\(\{ verified: true, verdict: resultadoVer\.verdict, reasons: resultadoVer\.reasons, model: modeloUsadoVer, \.\.\.\(esBancoVer \? \{ checks: resultadoVer\.checks \} : \{\}\) \}\)/);
  assert.ok(!/datosVer\.content|datosVer\?\.content|\.text\b/.test(rama), 'la rama no reenvía texto del proveedor');
});

test('servidor: la sonda dice resultVerifier:true y verifierEnabled según la bandera', () => {
  assert.match(index, /caseAnalysis: true, enabled: analisisHabilitado\(Deno\.env\), resultVerifier: true, verifierEnabled: verificadorHabilitado\(Deno\.env\)/);
});

test('el paquete para pegar en el panel de Supabase está al día y trae el verificador', () => {
  for (const pieza of ['RESULT_VERIFIER_ACTION', 'cuerpoVerificacion', 'decidirVeredicto', 'limitadorVerificador', 'resultVerifier: true', 'GENERATION_ROW_FILTER', 'parent_request_id']) assert.ok(bundle.includes(pieza), pieza);
  assert.ok(!/ as [A-Za-z_]+[,\s}]/.test(read('supabase/functions/_shared/result-verifier.mjs').replace(/\/\/.*$/gm, '')), 'sin `x as y`');
});

// ── Cliente (estático) ─────────────────────────────────────────────────────────────────────────────────
test('cliente: run() verifica entre compose y la revisión; la imagen cruda, no la mezcla; rechazado no llama a accept', () => {
  const run = visual.slice(visual.indexOf('async function run(context)'));
  const iCompose = run.indexOf('await context.compose(candidate.url');
  const iVerify = run.indexOf('await verifyResult(context');
  const iReview = run.indexOf('async function reviewResult()');
  assert.ok(iCompose > 0 && iVerify > iCompose && iReview > iVerify, 'compose → verificar → revisión');
  assert.match(visual, /after=await fitForVerifier\(params\.candidate\.url\)/);
  assert.match(visual, /before=params\.input&&params\.input\.b64/);
  assert.match(visual, /\.verifier\)return UNVERIFIED;\s+context\.onStatus\?\.\('verifying'\)/); // el aviso solo sale si se va a verificar
  assert.match(visual, /isRejected\)\{[\s\S]{0,400}error\.rejected=true;throw error;/);
  // accept solo después del bloque rechazado, que siempre lanza.
  const iRej = run.indexOf('if(isRejected)');
  const iAccept = run.indexOf('context.accept(candidate.meta');
  assert.ok(iRej > 0 && iAccept > iRej);
  assert.match(run, /candidate\.meta\.verdict=verification\.verdict;candidate\.meta\.verdictReasons=verification\.reasons/);
  assert.match(run, /if\(verification\.verdict==='rechazado'\)\{context\.discard\(\);notify\(context,candidate,\{status:'discarded'\}\);\}/);
});

test('cliente: la sonda exige resultVerifier y verifierEnabled; el dato del servidor se muestra con textContent, nunca innerHTML', () => {
  assert.match(visual, /data\.resultVerifier===true&&data\.verifierEnabled===true/);
  const bloque = visual.slice(visual.indexOf('if(shown&&shown.kind'), visual.indexOf('if(rejected){\n        dialog.querySelector'));
  assert.ok(!/innerHTML/.test(bloque));
  assert.match(bloque, /li\.textContent=text/);
  assert.match(visual, /\/\^\[a-z_\]\{1,48\}\$\//);
});

test('cliente: lote — una vista previa rechazada queda marcada y no entra a resultados', () => {
  assert.match(batch, /rejected:'Esta vista previa no salió bien · prueba otra versión'/);
  assert.match(batch, /row\.status=error\.rejected\?'rejected':error\.discarded\?'discarded':'failed'/);
  // Solo el camino «aceptada» escribe S.results (después de await row.candidate.review(), que lanza si fue rechazada).
  const iReview = batch.indexOf('const result=await row.candidate.review();');
  const iResults = batch.indexOf('S.results[row.photo.view]=result;');
  assert.ok(iReview > 0 && iResults > iReview);
  assert.ok(!/status==='rejected'.*S\.results/.test(batch));
});

test('cliente: guardar y compartir solo usan resultados aceptados (nada de la vista previa rechazada)', () => {
  const rapida = read('simulacion-rapida.html');
  const guardar = rapida.slice(rapida.indexOf('async function guardarCaso()'), rapida.indexOf('async function guardarCaso()') + 6000);
  assert.ok(!/pendingGeneratedByView|generatedImageUrl/.test(guardar), 'guardarCaso no lee propuestas pendientes');
  const compartir = rapida.slice(rapida.indexOf('function compartirConPaciente()'), rapida.indexOf('function compartirConPaciente()') + 3000);
  assert.ok(!/pendingGeneratedByView|generatedImageUrl/.test(compartir), 'compartirConPaciente no lee propuestas pendientes');
  // El módulo de modelo del caso solo toma resultados aceptados (comentario del propio módulo).
  assert.match(read('smyl-case-model.js'), /Only accepted, integrated results\. Never raw\/pendingGeneratedByView\./);
});

test('versiones: archivos con ?v= nuevo en la página y en sw.js, sufijo -sim-fase4 y copias idénticas en mobile/www', () => {
  for (const [file, v] of [['smyl-result-rules.js', 4], ['visual-simulation.js', 44], ['visual-simulation.css', 9], ['smyl-photo-batch.js', 10]]) {
    assert.ok(html.includes(`${file}?v=${v}`), `${file} en simulacion-rapida.html`);
    assert.ok(sw.includes(`/camila/${file}?v=${v}`), `${file} en sw.js`);
  }
  assert.ok(html.indexOf('smyl-result-rules.js?v=4') > 0 && html.indexOf('smyl-result-rules.js?v=4') < html.indexOf('visual-simulation.js?v=44'));
  assert.match(sw, /const CACHE_VERSION = '[^']*-sim-fase3-consent-v2-sim-fase4-verificador-v2(?:-sim-fase5(?:-sim-fase5b-revision)?)?(?:-sim-fase6(?:-sim-fase6b(?:-fx(?:-fx2)?)?)?)?(?:-importar-expediente-v[0-9]+)?(?:-importar-propuestas-v1)?(?:-exploracion-bucal-v1)?(?:-seguridad-o0-v1)?(?:-exploracion-complementaria-v1)?(?:-denticion-temporal-v1)?';/);
  for (const f of ['smyl-result-rules.js', 'visual-simulation.js', 'visual-simulation.css', 'smyl-photo-batch.js', 'simulacion-rapida.html', 'sw.js']) assert.equal(read('mobile/www/' + f), read(f), `${f} igual en mobile/www`);
  assert.match(read('mobile/scripts/sync-web.js'), /smyl-result-rules\.js/);
  assert.match(html, /verifying:'Revisando que el resultado salió bien…'/);
  assert.ok(!read('simulacion.html').includes('smyl-result-rules'), 'la ruta con máscara no cambia');
});

test('texto de pantalla del veredicto ≥ 12 px', () => {
  const css = read('visual-simulation.css');
  const cola = css.slice(css.indexOf('Simulador fase 4'));
  assert.ok(cola.length > 200);
  for (const m of cola.matchAll(/font(?:-size)?:(?:[0-9]+ )?(\d+)px/g)) assert.ok(Number(m[1]) >= 12, m[0]);
});

// ── Cliente con diálogo real (jsdom) ───────────────────────────────────────────────────────────────────
// Entorno: ventana jsdom con los módulos reales. `escenario.verify` = qué contesta el servidor al verificador.
const ventanas = [];
function entorno({ verify, probe = { caseAnalysis: true, enabled: false, resultVerifier: true, verifierEnabled: true }, acting = 'cancel', options = {}, rules = true, caseRules = false, analyze } = {}) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { runScripts: 'outside-only', url: 'https://x.test/' });
  const w = dom.window;
  ventanas.push(w);
  const log = { events: [], verifyBodies: [], generateBodies: [], probes: 0, accept: [], discard: 0, save: [], saveSnapshots: [], verdictAtDiscard: [], feedback: [], dialogs: [] };
  w.HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
    const dialog = this;
    setTimeout(() => {
      const visible = (n) => !n.hidden && !n.closest('[hidden]');
      log.dialogs.push({
        title: dialog.querySelector('h2').textContent,
        buttons: [...dialog.querySelectorAll('.sv-actions button')].filter(visible).map((b) => b.textContent),
        reasons: [...dialog.querySelectorAll('.sv-verdict li')].map((li) => li.textContent),
        note: dialog.querySelector('.sv-verdict-note')?.textContent || null,
        verdictBox: dialog.querySelector('.sv-verdict')?.className || null,
        acceptHidden: dialog.querySelector('[data-action=accept]').hidden,
        discardsAtOpen: log.discard,
      });
      if (acting === 'accept') {
        const check = dialog.querySelector('input');
        check.checked = true; check.dispatchEvent(new w.Event('change'));
        dialog.querySelector('[data-action=accept]').click();
      } else if (acting === 'force-accept') { // intenta aceptar aunque el botón esté oculto
        const check = dialog.querySelector('input');
        check.checked = true; check.dispatchEvent(new w.Event('change'));
        dialog.querySelector('[data-action=accept]').click();
        dialog.querySelector('[data-action=cancel]').click();
      } else dialog.querySelector('[data-action=cancel]').click();
    }, 0);
  };
  w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
  w.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.action === 'smile_case_capabilities') { log.probes++; if (probe === 'throw') throw new Error('red'); return { ok: probe !== 'fail', json: async () => probe }; }
    if (body.action === 'generate_image') {
      log.generateBodies.push(body); log.events.push('generate');
      return { ok: true, headers: { get: (k) => (k === 'content-type' ? 'application/json' : null) }, json: async () => ({ imageBase64: 'R0VOUkFX', mimeType: 'image/png', generation: { requestId: 'gen-srv-1' } }) };
    }
    if (body.action === 'verify_smile_result_v1') {
      log.verifyBodies.push(body); log.events.push('verify');
      if (verify === 'throw') throw new Error('red');
      if (verify === 'http500') return { ok: false, status: 500, json: async () => ({}) };
      return { ok: true, json: async () => verify };
    }
    throw new Error('fetch inesperado ' + body.action);
  };
  w.eval(read('smile-modes.js'));
  if (caseRules) w.eval(read('smyl-case-rules.js'));
  if (rules) w.eval(read('smyl-result-rules.js'));
  w.eval(visual);
  const V = w.SmylVisualSimulation;
  const context = (extra = {}) => ({
    original: 'data:image/png;base64,T1JJRw==', requestId: 'req-1', view: 'frontal', endpoint: 'https://x.test/claude-' + Math.random(), headers: {},
    options: { mode: 'veneers', arch: 'upper', shade: 'A1', ...options },
    authorize: async () => {}, prepare: async () => ({ b64: 'QUJDREVGRw==', mimeType: 'image/png', dataUrl: 'data:image/png;base64,QUJDREVGRw==' }),
    cached: null, patientId: 'p-1',
    save(candidate) { log.save.push(candidate); log.saveSnapshots.push(JSON.parse(JSON.stringify(candidate.meta))); }, compose: async () => { log.events.push('compose'); return 'data:image/png;base64,Q09NUE9TRQ=='; },
    discard() { log.discard++; log.verdictAtDiscard.push(log.save[0] ? log.save[0].meta.verdict : null); }, accept(meta, after) { log.accept.push({ meta, after }); log.events.push('accept'); },
    onStatus(s) { log.events.push('status:' + s); }, onGenerated() {},
    feedback: async (id, payload) => { log.feedback.push([id, payload]); return true; },
    batch: { isCurrent: () => true, consentAt: new Date().toISOString(), shared: {} },
    ...(analyze ? { analyze } : {}),
    ...extra,
  });
  // En lote, run() devuelve { review }: aquí se llama enseguida.
  const correr = async (extra) => { const out = await V.run(context(extra)); return out.review(); };
  return { V, context, log, correr, w };
}
// Las ventanas de jsdom mantienen vivo el proceso: se cierran al terminar.
test.after(() => { for (const w of ventanas) w.close(); });
const aceptable = { verified: true, verdict: 'aceptable', reasons: [], requestId: 'ver-1' };
const revision = { verified: true, verdict: 'requiere_revision', reasons: ['appliance_remaining', 'no_visible_change'], requestId: 'ver-2' };
const rechazado = { verified: true, verdict: 'rechazado', reasons: ['face_or_lips_changed', 'tooth_count_changed', 'teeth_fused_or_extra'], requestId: 'ver-3' };
const sinVerificar = { verified: false, verdict: 'no_verificado', reasons: [], reason: 'error', requestId: 'ver-4' };

test('cliente (jsdom): aceptable — verifica con la foto enviada y la imagen cruda, después de componer; flujo normal sin avisos', { skip: skipDom }, async () => {
  const e = entorno({ verify: aceptable, acting: 'accept', options: { mode: 'alignment' } });
  const resultado = await e.correr();
  assert.equal(resultado, 'data:image/png;base64,Q09NUE9TRQ==');
  assert.equal(e.log.verifyBodies.length, 1);
  const v = e.log.verifyBodies[0];
  assert.equal(v.action, 'verify_smile_result_v1');
  assert.equal(v.beforeBase64, 'QUJDREVGRw==', 'antes = el recorte enviado');
  assert.equal(v.afterBase64, 'R0VOUkFX', 'después = la imagen cruda generada, no la mezcla local');
  assert.notEqual(v.afterBase64, 'Q09NUE9TRQ==');
  assert.deepEqual([v.beforeMimeType, v.afterMimeType], ['image/png', 'image/png']);
  assert.equal(v.objective, 'alignment');
  assert.equal(v.removeAppliance, false);
  assert.equal(v.generationRequestId, 'gen-srv-1');
  assert.equal(v.patientId, 'p-1');
  assert.ok(typeof v.aiConsent === 'string' && v.aiConsent.length > 10);
  assert.ok('simulationConsentId' in v);
  assert.ok(!('requestId' in v), 'el id de la verificación lo genera el servidor');
  const ev = e.log.events;
  assert.ok(ev.indexOf('generate') < ev.indexOf('compose') && ev.indexOf('compose') < ev.indexOf('verify') && ev.indexOf('verify') < ev.indexOf('status:review'), ev.join(','));
  assert.ok(ev.includes('status:verifying'));
  assert.equal(e.log.dialogs[0].verdictBox, null);
  assert.equal(e.log.dialogs[0].note, null);
  assert.equal(e.log.accept.length, 1);
  assert.equal(e.log.accept[0].meta.verdict, 'aceptable');
  assert.deepEqual(e.log.accept[0].meta.verdictReasons, []);
  assert.equal(e.log.discard, 0);
});

test('cliente (jsdom): el objetivo viaja según el modo y las etapas que no deben mover dientes se verifican como carillas', { skip: skipDom }, async () => {
  for (const [options, esperado] of [[{ mode: 'veneers' }, 'veneers'], [{ mode: 'alignment' }, 'alignment'], [{ mode: 'combined' }, 'combined'], [{ mode: 'alignment', materialOnly: true }, 'veneers'], [{ mode: 'combined', stage: 'finishing' }, 'veneers']]) {
    const e = entorno({ verify: aceptable, acting: 'accept', options });
    await e.correr();
    assert.equal(e.log.verifyBodies[0].objective, esperado, JSON.stringify(options));
  }
});

test('cliente (jsdom): «quitar aparato» del análisis previo viaja al verificador', { skip: skipDom }, async () => {
  const el = (state, confidence, extra = {}) => ({ state, confidence, ...extra });
  const analysis = {
    photo: { usable: 'yes', problem: 'none', confidence: 0.95 }, view: 'frontal_smile', upper_front_teeth_visible: { count: 6, confidence: 0.9 },
    orthodontic_appliance: el('detected', 0.9, { type: 'brackets_metal' }), spaces_or_possible_missing: el('not_observed', 0.9), single_dark_tooth: el('not_observed', 0.9),
    possible_restorations: el('not_observed', 0.9), gum_appearance_concern: el('not_observed', 0.9), possible_child_dentition: el('not_observed', 0.9), crowding: el('not_observed', 0.9, { level: 'none' }),
  };
  const e = entorno({ verify: aceptable, acting: 'accept', caseRules: true, analyze: async () => ({ analyzed: true, requestId: 'an-1', analysis }) });
  await e.correr();
  assert.equal(e.log.generateBodies[0].simulationParams.removeAppliance, true);
  assert.equal(e.log.verifyBodies[0].removeAppliance, true);
});

test('cliente (jsdom): requiere revisión — aviso amarillo con motivos; «Probar otra versión» principal; usar la aproximación sigue disponible', { skip: skipDom }, async () => {
  const usar = entorno({ verify: revision, acting: 'accept' });
  await usar.correr();
  const d = usar.log.dialogs[0];
  assert.equal(d.verdictBox, 'sv-verdict sv-verdict-warn');
  assert.deepEqual(d.reasons, ['Todavía se ven partes de los brackets.', 'Casi no se nota el cambio.']);
  assert.ok(d.buttons.includes('Probar otra versión') && d.buttons.includes('Usar esta aproximación'));
  assert.equal(usar.log.accept.length, 1);
  assert.equal(usar.log.accept[0].meta.verdict, 'requiere_revision');
  assert.deepEqual(usar.log.accept[0].meta.verdictReasons, ['appliance_remaining', 'no_visible_change']);
  // «Probar otra versión»: vuelve a la selección sin generar otra imagen ni aceptar nada.
  const otra = entorno({ verify: revision, acting: 'cancel' });
  await assert.rejects(() => otra.correr(), (error) => { assert.equal(error.discarded, true); assert.ok(!error.rejected); return true; });
  assert.equal(otra.log.accept.length, 0);
  assert.equal(otra.log.generateBodies.length, 1, 'no se regenera sola');
  assert.deepEqual(JSON.parse(JSON.stringify(otra.log.feedback.at(-1)[1])), { status: 'discarded' });
});

test('cliente (jsdom): rechazado — se descarta antes del diálogo, no ofrece usarla, accept nunca se llama aunque se fuerce', { skip: skipDom }, async () => {
  for (const acting of ['cancel', 'force-accept']) {
    const e = entorno({ verify: rechazado, acting });
    await assert.rejects(() => e.correr(), (error) => {
      assert.equal(error.rejected, true);
      assert.equal(error.discarded, true);
      assert.match(error.message, /^Esta vista previa no salió bien\./);
      return true;
    });
    assert.equal(e.log.accept.length, 0, 'context.accept no se llama · ' + acting);
    const d = e.log.dialogs[0];
    assert.equal(d.title, 'Esta vista previa no salió bien');
    assert.equal(d.acceptHidden, true);
    assert.ok(!d.buttons.includes('Usar esta aproximación'));
    assert.deepEqual(d.buttons, ['Ver de todos modos (para el equipo)', 'Probar otra versión']);
    assert.deepEqual(d.reasons, ['La imagen cambió la cara o los labios.', 'Cambió el número o la forma de los dientes.']);
    assert.equal(d.verdictBox, 'sv-verdict sv-verdict-bad');
    assert.ok(d.discardsAtOpen >= 1, 'ya estaba descartada (y fuera de las propuestas pendientes) cuando se mostró');
    assert.deepEqual(JSON.parse(JSON.stringify(e.log.feedback[0])), ['gen-srv-1', { status: 'discarded' }]);
    assert.equal(e.log.save[0].meta.verdict, 'rechazado');
    assert.deepEqual(e.log.save[0].meta.verdictReasons, ['face_or_lips_changed', 'tooth_count_changed', 'teeth_fused_or_extra']);
    assert.equal(e.log.generateBodies.length, 1);
  }
});

test('cliente (jsdom): rechazado — «Ver de todos modos» muestra la imagen con la marca «No usar con el paciente» y sigue sin poder usarse', { skip: skipDom }, async () => {
  const e = entorno({ verify: rechazado });
  let marca = null, botones = null, figuras = null;
  const mostrar = e.w.HTMLDialogElement.prototype.showModal;
  e.w.HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
    const ver = [...this.querySelectorAll('.sv-actions button')].find((b) => b.textContent.startsWith('Ver de todos modos'));
    figuras = [...this.querySelectorAll('.sv-comparison figure')].filter((f) => !f.hidden).length;
    ver.click();
    marca = this.querySelector('.sv-mark-label')?.textContent;
    botones = [...this.querySelectorAll('.sv-actions button')].filter((b) => !b.hidden).map((b) => b.textContent);
    figuras = [figuras, [...this.querySelectorAll('.sv-comparison figure')].filter((f) => !f.hidden).length];
    this.querySelector('[data-action=cancel]').click();
  };
  void mostrar;
  await assert.rejects(() => e.correr(), (error) => error.rejected === true);
  assert.equal(marca, 'No usar con el paciente');
  assert.deepEqual(botones, ['Probar otra versión']);
  assert.deepEqual(figuras, [1, 2], 'antes de «ver» solo la foto original; después, las dos');
  assert.equal(e.log.accept.length, 0);
});

test('cliente (jsdom): no verificado (falla del servidor, de red, 500 o respuesta rara) continúa con la línea pequeña y no bloquea', { skip: skipDom }, async () => {
  for (const verify of [sinVerificar, 'throw', 'http500', { verified: true, verdict: 'raro', reasons: [] }, { verified: true }, null, { verified: false, verdict: 'aceptable', reasons: [] }]) {
    const e = entorno({ verify, acting: 'accept' });
    const resultado = await e.correr();
    assert.equal(resultado, 'data:image/png;base64,Q09NUE9TRQ==', JSON.stringify(verify));
    assert.equal(e.log.accept.length, 1);
    assert.equal(e.log.dialogs[0].note, 'No pudimos revisar el resultado automáticamente. Compáralo con cuidado.');
    assert.equal(e.log.dialogs[0].verdictBox, null);
    assert.equal(e.log.accept[0].meta.verdict, 'no_verificado');
    assert.equal(e.log.discard, 0);
  }
});

test('cliente (jsdom): sonda negativa u omitida (servidor viejo, apagado, sin respuesta, sin módulo de reglas) = no se llama al verificador y todo sigue', { skip: skipDom }, async () => {
  const casos = [
    { probe: { caseAnalysis: true, enabled: true } },                                                       // servidor de la fase 3: no conoce el verificador
    { probe: { caseAnalysis: true, enabled: true, resultVerifier: true, verifierEnabled: false } },        // apagado
    { probe: { caseAnalysis: true, enabled: true, resultVerifier: true } },
    { probe: { content: [{ type: 'text', text: 'respuesta genérica de un servidor viejo' }] } },
    { probe: 'fail' }, { probe: 'throw' },
    { rules: false },                                                                                        // sin smyl-result-rules.js
  ];
  for (const caso of casos) {
    const e = entorno({ verify: rechazado, acting: 'accept', ...caso });
    const resultado = await e.correr();
    assert.equal(e.log.verifyBodies.length, 0, JSON.stringify(caso));
    assert.equal(resultado, 'data:image/png;base64,Q09NUE9TRQ==');
    assert.equal(e.log.accept.length, 1);
    assert.ok(!e.log.events.includes('status:verifying'));
  }
});

const guardada = (meta = {}) => ({ url: 'data:image/png;base64,R0VOUkFX', meta: { requestId: 'gen-0', visualOptions: { mode: 'veneers' }, ...meta } });

test('cliente (jsdom): la propuesta se guarda marcada «pending» con su contexto ANTES de verificar; un rechazado nunca queda guardado como tal', { skip: skipDom }, async () => {
  const e = entorno({ verify: rechazado, options: { mode: 'alignment' } });
  await assert.rejects(() => e.correr(), (error) => error.rejected === true);
  assert.equal(e.log.saveSnapshots[0].verdict, 'pending', 'al guardar todavía no hay veredicto');
  assert.deepEqual(e.log.saveSnapshots[0].verifierContext, { objective: 'alignment', removeAppliance: false });
  assert.ok(typeof e.log.saveSnapshots[0].aiConsentAt === 'string');
  // Al descartar (quitarla de lo guardado) la marca seguía siendo «pending»: ningún guardado intermedio pudo ver «rechazado».
  assert.equal(e.log.verdictAtDiscard[0], 'pending');
  assert.equal(e.log.save[0].meta.verdict, 'rechazado', 'el veredicto se anota después (solo en memoria)');
});

test('cliente (jsdom): pestaña muerta durante la verificación — al reabrir una propuesta «pending» se verifica en ese momento y se aplica el veredicto', { skip: skipDom }, async () => {
  const contexto = { objective: 'alignment', removeAppliance: true };
  const rech = entorno({ verify: rechazado, acting: 'force-accept' });
  await assert.rejects(() => rech.correr({ cached: guardada({ verdict: 'pending', verifierContext: contexto, aiConsentAt: '2026-12-01T10:00:00.000Z' }), revalidate: true }), (error) => error.rejected === true);
  assert.equal(rech.log.verifyBodies.length, 1);
  assert.equal(rech.log.verifyBodies[0].objective, 'alignment', 'usa el contexto guardado, no el modo actual');
  assert.equal(rech.log.verifyBodies[0].removeAppliance, true);
  assert.equal(rech.log.verifyBodies[0].generationRequestId, 'gen-0');
  assert.equal(rech.log.accept.length, 0);
  assert.equal(rech.log.discard >= 1, true);
  const bien = entorno({ verify: aceptable, acting: 'accept' });
  await bien.correr({ cached: guardada({ verdict: 'pending', verifierContext: contexto }), revalidate: true });
  assert.equal(bien.log.verifyBodies.length, 1);
  assert.equal(bien.log.accept.length, 1);
  assert.equal(bien.log.accept[0].meta.verdict, 'aceptable');
});

test('cliente (jsdom): propuesta guardada SIN veredicto (de antes de la fase 4) también se verifica al reabrirla', { skip: skipDom }, async () => {
  const e = entorno({ verify: revision, acting: 'accept', options: { mode: 'veneers' } });
  await e.correr({ cached: guardada(), revalidate: true });
  assert.equal(e.log.verifyBodies.length, 1);
  assert.equal(e.log.verifyBodies[0].objective, 'veneers');
  assert.equal(e.log.dialogs[0].verdictBox, 'sv-verdict sv-verdict-warn');
  assert.equal(e.log.accept[0].meta.verdict, 'requiere_revision');
  const rech = entorno({ verify: rechazado, acting: 'force-accept' });
  await assert.rejects(() => rech.correr({ cached: guardada(), revalidate: true }), (error) => error.rejected === true);
  assert.equal(rech.log.accept.length, 0);
});

test('cliente (jsdom): propuesta guardada que no se puede verificar (sonda negativa, falla) = «no verificado» con la nota, nunca aceptable en silencio', { skip: skipDom }, async () => {
  for (const caso of [{ probe: { caseAnalysis: true, enabled: true } }, { verify: 'throw' }, { verify: sinVerificar }]) {
    for (const meta of [{}, { verdict: 'pending' }]) {
      const e = entorno({ verify: rechazado, acting: 'accept', ...caso });
      await e.correr({ cached: guardada(meta), revalidate: true });
      assert.equal(e.log.dialogs[0].note, 'No pudimos revisar el resultado automáticamente. Compáralo con cuidado.', JSON.stringify([caso, meta]));
      assert.equal(e.log.accept[0].meta.verdict, 'no_verificado');
    }
  }
});

test('cliente (jsdom): una propuesta guardada con veredicto final no se vuelve a verificar; si traía «rechazado», no se puede usar', { skip: skipDom }, async () => {
  const final = entorno({ verify: rechazado, acting: 'accept' });
  await final.correr({ cached: guardada({ verdict: 'aceptable', verdictReasons: [] }), revalidate: true });
  assert.equal(final.log.verifyBodies.length, 0);
  assert.equal(final.log.accept.length, 1);
  const rechazadaGuardada = entorno({ verify: aceptable, acting: 'force-accept' });
  await assert.rejects(() => rechazadaGuardada.correr({ cached: guardada({ verdict: 'rechazado', verdictReasons: ['image_artifacts'] }), revalidate: true }), (error) => error.rejected === true);
  assert.equal(rechazadaGuardada.log.accept.length, 0);
  assert.equal(rechazadaGuardada.log.verifyBodies.length, 0);
  assert.deepEqual(rechazadaGuardada.log.dialogs[0].reasons, ['Aparecieron marcas o deformaciones.']);
});

test('progreso del navegador: lo rechazado nunca se guarda ni se restaura (simulacion-rapida.html)', async () => {
  const fuente = html.slice(html.indexOf('function sinPropuestasRechazadas'), html.indexOf('function saveProgress(screenId)'));
  assert.ok(fuente.length > 100);
  const fn = new Function(fuente + '; return sinPropuestasRechazadas;')();
  const salida = fn({ frontal: { generation: { verdict: 'rechazado' } }, lateral: { generation: { verdict: 'pending' } }, sonrisa: { generation: {} }, otra: null });
  assert.deepEqual(Object.keys(salida).sort(), ['lateral', 'otra', 'sonrisa']);
  assert.deepEqual(fn(undefined), {});
  assert.match(html, /pendingGeneratedByView: sinPropuestasRechazadas\(S\.pendingGeneratedByView\),/);
  assert.match(html, /S\.pendingGeneratedByView = sinPropuestasRechazadas\(snap\.pendingGeneratedByView\);/);
});

test('cliente (jsdom): una imagen generada demasiado grande se omite sin bloquear (no se manda al servidor)', { skip: skipDom }, async () => {
  const e = entorno({ verify: aceptable, acting: 'accept' });
  const grande = 'A'.repeat(6600000);
  e.w.Image = class { set src(value) { void value; setTimeout(() => this.onerror && this.onerror(new Error('sin lienzo')), 0); } }; // no se puede reducir: se omite
  e.w.fetch = ((original) => async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.action === 'generate_image') return { ok: true, headers: { get: (k) => (k === 'content-type' ? 'application/json' : null) }, json: async () => ({ imageBase64: grande, mimeType: 'image/png', generation: { requestId: 'gen-srv-1' } }) };
    return original(url, init);
  })(e.w.fetch);
  await e.correr();
  assert.equal(e.log.verifyBodies.length, 0);
  assert.equal(e.log.accept.length, 1);
  assert.equal(e.log.accept[0].meta.verdict, 'no_verificado');
});

test('QA: la página con datos sintéticos recorre los cuatro veredictos con el diálogo real', { skip: skipDom }, async () => {
  const dom = await JSDOM.fromFile(new URL('./fixtures/simulator-verdict-preview.html', import.meta.url).pathname, {
    url: 'file://' + new URL('./fixtures/simulator-verdict-preview.html', import.meta.url).pathname + '#auto', runScripts: 'dangerously', resources: 'usable',
    beforeParse(w) { w.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); }; w.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); }; },
  });
  await new Promise((resolver, rechazar) => { const t0 = Date.now(); const t = setInterval(() => { if (dom.window.document.title === 'LISTO') { clearInterval(t); resolver(); } else if (Date.now() - t0 > 15000) { clearInterval(t); rechazar(new Error('la página de QA no terminó')); } }, 25); });
  const r = JSON.parse(dom.window.document.getElementById('out').textContent);
  dom.window.close();
  assert.equal(r['Aceptable'].resultado, true);
  assert.equal(r['Requiere revisión'].inicial.avisoClase, 'sv-verdict sv-verdict-warn');
  assert.equal(r['Requiere revisión'].inicial.principal, 'Probar otra versión');
  assert.equal(r['Rechazado'].inicial.titulo, 'Esta vista previa no salió bien');
  assert.equal(r['Rechazado'].inicial.aceptarOculto, true);
  assert.equal(r['Rechazado'].inicial.figurasVisibles, 1);
  assert.equal(r['Rechazado'].despuesDeVer.marca, 'No usar con el paciente');
  assert.equal(r['Rechazado'].cerroTrasForzarAceptar, false);
  assert.equal(r['Rechazado'].resultado, false);
  assert.equal(r['Rechazado sin motivo conocido'].inicial.motivos[0], 'La imagen no se parece lo suficiente a la foto original.');
  assert.equal(r['No verificado'].inicial.notaPequena, 'No pudimos revisar el resultado automáticamente. Compáralo con cuidado.');
  assert.equal(r['No verificado'].resultado, true);
});
