import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { filaGeneracion, parametrosSimulacion, sha256Hex, esUuid, LIMITES } from '../supabase/functions/_shared/simulation-history.mjs';

// Fase 2 del rediseño del simulador: historial de generaciones y consentimiento firmado.
const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const server = read('supabase/functions/claude/index.ts');
const visual = read('visual-simulation.js');
const batch = read('smyl-photo-batch.js');
const consentJs = read('smyl-sim-consent.js');
const html = read('simulacion-rapida.html');
const sw = read('sw.js');
const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

// ── Módulo puro del servidor ─────────────────────────────────────────────────────────────────────────────────────────────────
test('filaGeneracion: recorta a los límites de la tabla y calcula estado según el resultado', () => {
  const fila = filaGeneracion({
    tenantId: TENANT, actorId: TENANT, requestId: 'r'.repeat(300), requestReason: 'x'.repeat(200), contractVersion: 'v'.repeat(99),
    prompt: 'p'.repeat(30000), provider: 'openai', model: 'gpt-image-2', quality: 'high', providerRequestId: 'q'.repeat(300),
    elapsedMs: 1234.6, usage: { total_tokens: 10 }, inputBytes: 10, outputBytes: 20, outcome: 'success', patientAiPermission: 'allowed',
    consentAttestedAt: '2026-12-01T10:00:00-06:00', params: { mode: 'veneers' },
  });
  assert.equal(fila.request_id.length, LIMITES.requestId);
  assert.equal(fila.request_reason.length, 80);
  assert.equal(fila.contract_version.length, 40);
  assert.equal(fila.prompt.length, 20000);
  assert.equal(fila.provider_request_id.length, 120);
  assert.equal(fila.elapsed_ms, 1235);
  assert.deepEqual([fila.outcome, fila.status, fila.error_code], ['success', 'generated', null]);
  assert.equal(fila.patient_ai_permission, 'allowed');
  assert.equal(fila.consent_attested_at, '2026-12-01T16:00:00.000Z');
  assert.equal(fila.patient_id, null);
  assert.deepEqual(fila.params, { mode: 'veneers' });
});

test('filaGeneracion: un error queda como failed con código; valores raros se vuelven null', () => {
  const fila = filaGeneracion({ tenantId: TENANT, requestId: ' abc ', outcome: 'error', patientAiPermission: 'otra', consentAttestedAt: 'no es fecha', elapsedMs: null, inputBytes: -4, patientId: 'x', consentId: 'y', usage: 'texto' });
  assert.deepEqual([fila.outcome, fila.status, fila.error_code], ['error', 'failed', 'unknown']);
  assert.equal(fila.request_id, 'abc');
  assert.deepEqual([fila.patient_ai_permission, fila.consent_attested_at, fila.elapsed_ms, fila.input_bytes, fila.patient_id, fila.consent_id, fila.usage, fila.prompt], [null, null, null, null, null, null, null, null]);
  assert.equal(filaGeneracion({ outcome: 'error', errorCode: 'openai_429' }).error_code, 'openai_429');
});

test('parametrosSimulacion: solo objeto plano de valores simples y máximo 4 KB', () => {
  assert.deepEqual(parametrosSimulacion({ mode: 'veneers', arch: 'upper', shade: 'A2', n: 3, ok: true, nada: null }), { mode: 'veneers', arch: 'upper', shade: 'A2', n: 3, ok: true, nada: null });
  for (const malo of [null, 'texto', [1], { a: { b: 1 } }, { a: [1] }, { 'clave mala': 1 }, { a: Infinity }]) assert.deepEqual(parametrosSimulacion(malo), {});
  assert.deepEqual(parametrosSimulacion(Object.fromEntries(Array.from({ length: 41 }, (_, i) => ['k' + i, 1]))), {});
  assert.equal(parametrosSimulacion({ a: 'z'.repeat(500) }).a.length, 200);
  const grande = Object.fromEntries(Array.from({ length: 40 }, (_, i) => ['k' + i, 'z'.repeat(150)]));
  assert.deepEqual(parametrosSimulacion(grande), {}); // 40 × ~160 B supera 4 KB
});

test('sha256Hex y esUuid', async () => {
  assert.equal(await sha256Hex('hola'), createHash('sha256').update('hola').digest('hex'));
  assert.ok(esUuid(TENANT));
  assert.ok(!esUuid('no') && !esUuid(null) && !esUuid(TENANT + 'x'));
});

// ── Servidor ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('servidor: la firma se verifica ANTES de consumir cupo, con las reglas de vigencia, clínica y paciente', () => {
  const verify = server.indexOf('let simulationConsentId: string | null = null;');
  const quota = server.indexOf('limitCheck = tenantHeaderProspecto');
  assert.ok(verify > 0 && quota > verify, 'la verificación va antes del cupo');
  const block = server.slice(verify, verify + 4600);
  assert.match(block, /\(body\?\.action === "generate_image" \|\| body\?\.action === CASE_ANALYSIS_ACTION \|\| body\?\.action === RESULT_VERIFIER_ACTION\) && user && tenantEfectivo/); // fase 3: la misma verificación aplica al análisis previo
  assert.match(block, /\.from\("smyl_simulation_consents"\)/);
  assert.match(block, /\.eq\("id", consentimientoDeclarado\)\.eq\("tenant_id", tenantEfectivo\)/);
  assert.match(block, /24 \* 60 \* 60 \* 1000/);
  assert.match(block, /!pacienteDelExpediente \|\| !firma\.patient_id \|\| firma\.patient_id === pacienteDelExpediente/);
  assert.match(block, /!pacienteDelExpediente && !simulationConsentId && Deno\.env\.get\("SMYL_REQUIRE_SIM_AI_CONSENT"\) === "true"/);
  assert.match(block, /code: "patient_ai_consent_missing"/);
  assert.match(block, /firma\.created_by === user\.id/); // solo quien la registró
  assert.match(block, /USOS_MAXIMOS_POR_FIRMA = 30/);
  assert.match(block, /\.eq\("consent_id", consentimientoDeclarado\)/);
  assert.match(block, /Pide una nueva firma al paciente\./);
  assert.match(block, /!== "true"\) simulationConsentId = consentimientoDeclarado/); // con la bandera apagada solo se registra
  assert.match(block, /status: 403/);
  // Con paciente ligado sigue la regla de la fase 1 (permisoIA) y su resultado se guarda.
  assert.match(server, /permisoIASimulacion = permiso;/);
});

test('servidor: una fila por solicitud en cada éxito y error, sin bloquear la respuesta', () => {
  const helper = server.indexOf('const registrarGeneracion =');
  assert.ok(helper > 0 && helper < server.indexOf('console.log("Llamada de:"'), 'el ayudante existe antes del try principal');
  const body = server.slice(helper, helper + 2300);
  assert.match(body, /!user \|\| !tenantEfectivo \|\| tenantHeaderProspecto/); // solo con sesión
  assert.match(body, /\.upsert\(fila, \{ onConflict: "tenant_id,request_id", ignoreDuplicates: true \}\)/); // un reintento no duplica
  assert.match(body, /catch \(e: any\) \{\s*console\.warn\("No se registró la generación/); // no rompe la respuesta
  assert.match(body, /EdgeRuntime\?\.waitUntil\?\.\(tarea\)/);
  for (const campo of ['consentId: simulationConsentId', 'consentAttestedAt', 'patientAiPermission: permisoIASimulacion', 'params: paramsSimulacion', 'contractVersion: simulationContract', 'requestReason', 'promptSha256']) assert.ok(body.includes(campo), campo);
  const exitos = (server.match(/registrarGeneracion\([^;]*?outcome: "success"/gs) || []).length;
  const errores = (server.match(/registrarGeneracion\([^;]*?outcome: "error"/gs) || []).length;
  assert.ok(exitos >= 3, 'éxito: stream, no-stream y Gemini (' + exitos + ')');
  assert.ok(errores >= 6, 'errores: OpenAI (4+), Gemini y excepción general (' + errores + ')');
  assert.match(server, /prompt: promptOpenAI/); // el prompt realmente enviado a OpenAI
  assert.match(server, /promptGeminiEnviado = String\(inputParts\[inputParts\.length - 1\]\.text/);
  assert.match(server, /providerRequestId, elapsedMs, usage:|providerRequestId, elapsedMs, usage,/);
});

test('servidor: un upsert ignorado por duplicado se registra en el log sin romper la respuesta', () => {
  assert.match(server, /\.select\("id"\);\s*if \(error\) console\.warn\("No se registró la generación en el historial:", error\.message\);\s*else if \(!data \|\| data\.length === 0\) console\.log\(JSON\.stringify\(\{ event: "simulation_history_duplicate", requestId \}\)\)/);
});

test('filaGeneracion: usage solo si es objeto y no arreglo', () => {
  assert.deepEqual(filaGeneracion({ outcome: 'success', usage: [1, 2] }).usage, null);
  assert.deepEqual(filaGeneracion({ outcome: 'success', usage: { a: 1 } }).usage, { a: 1 });
});

test('el paquete de la función incluye el módulo y el registro', () => {
  const bundle = read('docs/bundles/claude.single-file.ts');
  assert.match(bundle, /function filaGeneracion\(/);
  assert.match(bundle, /const registrarGeneracion = /);
  assert.match(bundle, /simulationConsentId/);
});

// ── Cliente ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('cliente: cada generación manda la firma vigente y los parámetros; aceptar y descartar avisan al historial', () => {
  assert.match(visual, /simulationConsentId:typeof simulationConsentId==='string'&&simulationConsentId\?simulationConsentId:null/);
  assert.match(visual, /simulationParams:simulationParams\(options,view,\{removeAppliance,adultConfirmed,blockOverridden\}\)/);
  for (const key of ['mode', 'arch', 'alignmentStyle', 'stage', 'shade', 'shadeGuide', 'finish', 'view']) assert.match(visual, new RegExp(key + ':'), key);
  assert.doesNotMatch(visual.slice(visual.indexOf('function simulationParams'), visual.indexOf('function notify')), /instructions/); // sin texto libre
  assert.match(visual, /candidate=await request\(\{\.\.\.context,input,options,aiConsent,patientId:linkedPatient,simulationConsentId:signed\?signed\.id:null,caseAnalysisRequestId:caseResult\.requestId,promptFacts:caseResult\.facts,removeAppliance:caseResult\.removeAppliance,adultConfirmed:caseResult\.adultConfirmed,blockOverridden:caseResult\.blockOverridden\}\)/);
  assert.match(visual, /context\.discard\(\);notify\(context,candidate,\{status:'discarded'\}\)/);
  assert.match(visual, /context\.accept\(candidate\.meta,after,candidate,input\);\s*notify\(context,candidate,\{status:'accepted'\}\)/);
  assert.match(visual, /Promise\.resolve\(context\.feedback\(id,payload\)\)\.catch\(\(\)=>\{\}\)/); // no bloquea
  assert.match(html, /sbAuth\.rpc\('smyl_simulation_generation_feedback'/);
  assert.match(html, /requestId:requestId,view:view,/);
});

test('cliente: «¿Cómo salió?» con 👍 / 👎 y motivos sencillos; si falla, desaparece sin mostrar error', () => {
  assert.match(visual, /'¿Cómo salió\?'/);
  for (const text of ['No quitó el aparato', 'Cambió la encía', 'Cambió la cara', 'Tono incorrecto', 'Dientes alterados', 'Casi no cambió', 'Otro']) assert.ok(visual.includes(text), text);
  for (const reason of ['no_quito_aparato', 'cambio_encia', 'cambio_rostro', 'tono_incorrecto', 'dientes_alterados', 'poco_cambio', 'otro']) assert.ok(visual.includes(reason), reason);
  assert.match(visual, /if\(!ok\)\{rate\.remove\(\);return;\}/);
  assert.match(visual, /if\(!consent&&!rejected&&typeof feedback==='function'\)/); // no aparece en el diálogo de autorización
});

test('cliente: sin paciente ligado se pide firma (diálogo individual y lote); con paciente ligado no', () => {
  assert.match(visual, /const needsSignature=!linkedPatient&&!!signedConsent&&signedConsent\.enabled\(\)&&!signedConsent\.current\(\);/);
  assert.match(visual, /signature:needsSignature/);
  assert.match(visual, /root\.SmylSimConsent\.record\(signSection\)/);
  assert.match(batch, /!linked&&signed&&signed\.enabled\(\)&&!signed\.current\(\)/);
  assert.match(batch, /signed\.record\(sign\)/);
  assert.match(html, /<script src="smyl-sim-consent\.js\?v=3"><\/script>/);
  assert.match(html, /CFG\.consultorioPatientId \|\| ''/); // la firma se descarta al cambiar de paciente, caso o fotos
  assert.doesNotMatch(consentJs, /localStorage|sessionStorage|indexedDB/);
});

test('texto sim-consent-v2 definido una sola vez (v1 solo como compatibilidad), con lo que debe decir', () => {
  assert.equal((consentJs.match(/const VERSION = 'sim-consent-v2'/g) || []).length, 1);
  assert.equal((consentJs.match(/const LEGACY_VERSION = 'sim-consent-v1'/g) || []).length, 1);
  assert.equal((consentJs.match(/const TEXT = '/g) || []).length, 1);
  for (const frase of ['Autorizo a la clínica a procesar mi fotografía dental con inteligencia artificial mediante SMYL y sus proveedores (OpenAI y Anthropic, que procesan la imagen fuera de México)', 'no es un diagnóstico, no indica tratamiento ni garantiza resultados. Si la clínica guarda la simulación, queda en mi perfil, aparte de mi expediente clínico.']) assert.ok(consentJs.includes(frase), frase);
  assert.doesNotMatch(consentJs, /revocar/); // no se promete un mecanismo que no existe
  const texto = consentJs.match(/const TEXT = '([^']*)';/)[1];
  assert.equal(createHash('sha256').update(texto, 'utf8').digest('hex'), '181ef761b29a57a1302b6fab66b94ef4de0a92191d359085b900d614d888273a');
  const viejo = consentJs.match(/const LEGACY_TEXT = '([^']*)';/)[1];
  assert.equal(createHash('sha256').update(viejo, 'utf8').digest('hex'), '8de4889b4f93e3b1ff8bd8c11f793794e63e44ab61889401fd075f999d1bad22');
  assert.ok(read('supabase/migrations/20261217112000_smyl_simulation_consent_v2.sql').includes("when 'sim-consent-v2' then '181ef761b29a57a1302b6fab66b94ef4de0a92191d359085b900d614d888273a'"));
  // La migración fija la misma huella para sim-consent-v1.
  assert.ok(read('supabase/migrations/20261216100000_smyl_simulation_history.sql').includes("when 'sim-consent-v1' then '8de4889b4f93e3b1ff8bd8c11f793794e63e44ab61889401fd075f999d1bad22'"));
  assert.match(consentJs, /Falta aplicar la actualización de la base de datos para guardar la firma\./);
  assert.match(consentJs, /Nombre de quien firma/);
  assert.match(consentJs, /Madre, padre o tutor/);
  assert.doesNotMatch(visual + batch, /sim-consent-v[12]/); // el texto vive solo en smyl-sim-consent.js
});

test('SmylSimConsent.record: calcula las huellas, llama la función, recuerda la firma en memoria y la descarta al cambiar de alcance', async () => {
  const context = { window: undefined, console, crypto: globalThis.crypto, atob, TextEncoder, Date, Promise, Math, String, Number, Array, Uint8Array, JSON };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(consentJs, context);
  const C = context.SmylSimConsent;
  assert.equal(C.enabled(), false);
  let scope = 'paciente-a';
  const calls = [];
  const png = 'data:image/png;base64,' + Buffer.from('PNG-de-prueba').toString('base64');
  C.configure({ scope: () => scope, rpc: async (name, args) => { calls.push([name, args]); return { data: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', error: null }; } });
  const section = { valid: () => true, values: () => ({ name: 'Ana Pérez', role: 'tutor', png }) };
  const done = await C.record(section);
  assert.equal(done.id, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  const [name, args] = calls[0];
  assert.equal(name, 'smyl_record_simulation_consent');
  assert.equal(args.p_text_version, 'sim-consent-v2');
  assert.equal(args.p_document_sha256, createHash('sha256').update(C.TEXT).digest('hex'));
  assert.equal(args.p_signature_sha256, createHash('sha256').update(Buffer.from('PNG-de-prueba')).digest('hex'));
  assert.equal(args.p_patient_id, null);
  assert.equal(C.current().signer, 'Ana Pérez');
  scope = 'paciente-b'; // cambió de paciente o de fotos
  assert.equal(C.current(), null);
  // Migración sin aplicar.
  C.configure({ scope: () => scope, rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.smyl_record_simulation_consent' } }) });
  await assert.rejects(() => C.record(section), /Falta aplicar la actualización de la base de datos para guardar la firma/);
  assert.equal(C.current(), null);
  // Sin permiso.
  C.configure({ scope: () => scope, rpc: async () => ({ data: null, error: { code: '42501', message: 'x' } }) });
  await assert.rejects(() => C.record(section), /No tienes permiso/);
});

test('versiones: archivos del simulador con ?v= nuevo en la página y en sw.js, y sufijo en CACHE_VERSION', () => {
  for (const [file, v] of [['visual-simulation.js', 44], ['visual-simulation.css', 9], ['smyl-photo-batch.js', 10], ['smyl-sim-consent.js', 3]]) {
    assert.ok(html.includes(`${file}?v=${v}`), `${file} en simulacion-rapida.html`);
    assert.ok(sw.includes(`/camila/${file}?v=${v}`), `${file} en sw.js`);
  }
  assert.match(sw, /const CACHE_VERSION = '[^']*-sim-fase1-sim-fase2-firma-v2-sim-fase3-consent-v2-sim-fase4-verificador-v2(?:-sim-fase5(?:-sim-fase5b-revision)?)?(?:-sim-fase6(?:-sim-fase6b(?:-fx(?:-fx2)?)?)?)?(?:-importar-expediente-v[0-9]+)?(?:-importar-propuestas-v1)?(?:-exploracion-bucal-v1)?(?:-seguridad-o0-v1)?(?:-exploracion-complementaria-v1)?(?:-denticion-temporal-v1)?';/);
  for (const file of ['smyl-sim-consent.js', 'visual-simulation.js', 'visual-simulation.css', 'smyl-photo-batch.js', 'simulacion-rapida.html', 'sw.js']) assert.equal(read('mobile/www/' + file), read(file), `${file} igual en mobile/www`);
  assert.match(read('mobile/scripts/sync-web.js'), /smyl-sim-consent\.js/);
});

test('texto de pantalla mínimo 12 px en la firma y la calificación', () => {
  const css = read('visual-simulation.css');
  const tail = css.slice(css.indexOf('Simulador fase 2'));
  for (const m of tail.matchAll(/font-size:(\d+)px/g)) assert.ok(Number(m[1]) >= 12, m[0]);
});

test('respaldo: si la función de firma no existe, se desactiva la firma, se avisa una sola vez y se vuelve a la casilla de la fase 1', async () => {
  const context = { console, crypto: globalThis.crypto, atob, TextEncoder, Date, Promise, Math, String, Number, Array, Uint8Array, JSON };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(consentJs, context);
  const C = context.SmylSimConsent;
  const png = 'data:image/png;base64,' + Buffer.from('x').toString('base64');
  const section = { valid: () => true, values: () => ({ name: 'Ana Pérez', role: 'paciente', png }) };
  C.configure({ scope: () => 'a', rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }) });
  assert.equal(C.enabled(), true);
  const first = await C.record(section).catch((e) => e);
  assert.equal(first.fallback, true);
  assert.equal(first.notice, 'La firma del paciente estará disponible cuando se aplique la actualización de la base de datos.');
  assert.equal(C.enabled(), false); // visual-simulation.js y smyl-photo-batch.js ya no piden firma
  assert.equal(C.current(), null);
  C.configure({ scope: () => 'a', rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'x' } }) });
  const second = await C.record(section).catch((e) => e);
  assert.equal(second.notice, ''); // el aviso sale una sola vez
  // Otros errores (tope por hora, validación) muestran su mensaje y NO activan el respaldo.
  C.configure({ scope: () => 'a', rpc: async () => ({ data: null, error: { code: '54000', message: 'Demasiadas firmas en poco tiempo. Espera unos minutos.' } }) });
  const limit = await C.record(section).catch((e) => e);
  assert.equal(limit.fallback, undefined);
  assert.match(limit.message, /Demasiadas firmas/);
  assert.equal(C.enabled(), true);
  // Cableado en los diálogos: vuelve la casilla, sin firma y sin bloquear.
  assert.match(visual, /if\(error\.fallback\)\{signSection\.el\.remove\(\);signSection=null;authorization\.hidden=false;check\.checked=false;yes\.disabled=true;/);
  assert.match(batch, /if\(error\.fallback\)\{sign\.el\.remove\(\);sign=null;consent\.hidden=false;check\.checked=false;start\.disabled=true;/);
  assert.match(visual, /signedConsent\.enabled\(\)/); // sin firma activa solo viaja aiConsent
});
