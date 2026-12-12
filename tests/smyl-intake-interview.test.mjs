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
  // Diferencias a propósito (salud mental y casillas de enfermedades): la página del paciente reemplaza «conditions» por la lista de casillas.
  const NUEVAS = ['comfort_notes', 'condition_other', 'mental_health_other']; // las casillas se dibujan desde el script
  const sinEnfermedades = [...new Set(claves(form(phone)))].filter((k) => !['conditions', 'conditions_status'].includes(k));
  assert.deepEqual([...new Set(claves(form(page)))].sort(), sinEnfermedades.concat(NUEVAS).sort());
  const keysOf = (src) => src.slice(src.indexOf('function collectAnswers()'), src.indexOf('async function sendForm') > 0 ? src.indexOf('async function sendForm') : src.indexOf('function sendForm')).match(/(?<=[{,]\s*)[a-z_]+(?=:)/g).sort();
  assert.deepEqual(keysOf(page), keysOf(phone).concat(['comfort_notes', 'comfort_options', 'condition_checks', 'condition_none', 'condition_other', 'mental_health', 'mental_health_none', 'mental_health_other', 'mental_health_skip']).sort());
  const lists = (src) => [src.match(/var FORM_ALERTS=.*/)[0], src.match(/var FORM_HABITS=.*/)[0]];
  assert.deepEqual(lists(page), lists(phone));
});

test('entrevista-inicial: accesibilidad básica', () => {
  assert.match(page, /<html lang="es">/);
  assert.match(page, /aria-live="polite"/);
  assert.match(page, /role="alert"/);
  assert.match(page, /:focus-visible\{outline:3px/);
  assert.match(page, /min-height:48px/);
  for (const id of ['c-nombre', 'c-apellido', 'c-telefono', 'c-email', 'c-dia', 'c-genero']) assert.match(page, new RegExp('<label for="' + id + '"'));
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

test('panel fase 2: «Por revisar» usa las RPC de revisión, textContent y el editor de historia existente', () => {
  // Cada acción es una RPC con la sesión de la persona; permiso y alcance los decide Postgres.
  for (const fn of ['get', 'accept', 'reject', 'release']) assert.match(panel, new RegExp("rpc\\('smyl_interview_intake_" + fn + "'"));
  assert.match(panel, /p_force_new: !!force, p_link_existing: link \|\| null/);
  assert.match(panel, /Crear paciente con estas respuestas/);
  assert.match(panel, /Vincular a este paciente/);
  assert.match(panel, /Crear de todos modos/);
  assert.match(panel, /window\.confirm\('¿Descartar esta entrevista\?/);
  assert.match(panel, /window\.confirm\('¿Borrar las respuestas guardadas/);
  // un bloque sin acceso lo dice; nunca queda vacío
  assert.match(panel, /Sin acceso\. Tu rol o tu sucursal no permiten esta acción\./);
  assert.match(panel, /Sin acceso a las respuestas/);
  assert.match(panel, /Sin responder/);
  // las respuestas se aplican con el flujo existente: solo «Guardar historia» crea versión
  assert.match(panel, /api\.apply\(tenant, pid, a2, \{ interviewId: iid, consentAt: consentAt \}\)/);
  assert.match(panel, /api\.available\(tenant, pid\)/);
  assert.match(panel, /addEventListener\('smyl:mila-history-saved'/);
  assert.match(panel, /pendingRelease\[id\]/);
  // ES5 y sin almacenamiento ni HTML con datos del servidor
  assert.doesNotMatch(panel, /\?\.|\?\?|=>|\blet\b|\bconst\b/);
  assert.doesNotMatch(panel, /localStorage|sessionStorage|innerHTML|insertAdjacentHTML/);
  assert.doesNotMatch(panel, /catch\s*\(\s*\)/);
});

test('migración fase 2: el cliente no depende de columnas que la lista no devuelve', () => {
  const sql = read('supabase/migrations/20270103100000_smyl_interview_intake_review.sql');
  for (const key of ['has_answers', 'possible_duplicate', 'linked_patient_id', 'contact_name', 'submitted_at', 'branch_name']) {
    assert.ok(sql.includes("'" + key + "'"), key);
    assert.ok(panel.includes(key) || key === 'linked_patient_id', key);
  }
  for (const key of ['privacy_consent_at', 'privacy_notice_version', 'contact', 'answers']) assert.ok(sql.includes("'" + key + "'"), key);
});

test('panel: respuestas de salud ocultas dicen «Sin acceso» y no ofrecen abrir la historia', () => {
  assert.match(panel, /r\.answers_hidden === true\) sa\.appendChild\(el\('p', 'ii-empty', 'Sin acceso a las respuestas de salud\./);
  assert.match(panel, /'Las respuestas ya no están guardadas\.'/, 'texto distinto cuando ya no existen');
  assert.match(panel, /d\.data\.answers_hidden === true \? 'Sin acceso a las respuestas de salud/);
  assert.match(panel, /if \(hasAnswers\) \{\s*var hist = button\('Revisar historia con estas respuestas'/);
});

test('entrevista-inicial voz: acciones del contrato, consentimiento de voz separado y degradación al formulario', () => {
  for (const a of ['voice_consent', 'realtime', 'realtime_turn', 'realtime_alert', 'realtime_finish', 'tts']) {
    assert.match(page, new RegExp("action:'" + a + "'"), a);
  }
  // la voz se ofrece solo si el servidor la declara disponible y el navegador puede
  assert.match(page, /v\.available===true&&!st\.voiceBlocked&&window\.RTCPeerConnection&&navigator\.mediaDevices&&navigator\.mediaDevices\.getUserMedia/);
  assert.match(page, /st\.voice=p\.voice&&typeof p\.voice==='object'\?p\.voice:null/);
  // el consentimiento de voz es una pantalla aparte, posterior al aviso de privacidad, con el texto acordado
  assert.match(page, /<section class="card" id="v-vconsent" hidden>/);
  assert.match(page, /Su voz se procesa con inteligencia artificial de proveedores externos para convertir lo que dice en texto y para que MILA le conteste con voz\. Todo lo que diga durante la conversación se envía a esos proveedores: los datos que diga de usted o de la persona paciente \(nombre completo, teléfono celular, fecha de nacimiento y sexo, si los dice\) y las respuestas sobre su salud\. No se guarda el audio\. Antes de enviar sus respuestas a su clínica, usted revisa y corrige sus datos en la pantalla\. Si menciona una urgencia, la clínica la verá aunque no haya terminado\./);
  assert.match(page, /BORRADOR pendiente de revisión legal/);
  assert.doesNotMatch(page.slice(page.indexOf('<body>'), page.indexOf('<script')), /pendiente de revisión legal/i, 'el aviso de borrador va en comentario de código, no en pantalla');
  // ya consentida, la voz arranca directo solo si venimos de un toque (iOS habilita el audio así); si no, un botón «Hablar con MILA»
  assert.match(page, /if\(st\.voice&&st\.voice\.consent===true&&tap\)return showMicTest\(\)/);
  assert.match(page, /if\(st\.voice&&st\.voice\.consent===true\)\{b\.disabled=false;showMicTest\(\);return;\}/);
  // entre el consentimiento y la conversación hay una prueba de micrófono; al retomar tras un corte no se muestra
  assert.match(page, /<section class="card" id="v-mictest" hidden>/);
  assert.match(page, /function micBegin\(\)\{[^}]*stopMicTest\(\);newRt\(\);prepareVoice\(\);[^}]*connectVoice\(\);/);
  assert.match(page, /\$\('lost-resume'\)\.onclick=function\(\)\{[\s\S]*?afterSuspend\(\)\.then\(connectVoice\)/);
  assert.doesNotMatch(page.slice(page.indexOf("$('lost-resume')"), page.indexOf("$('lost-write')")), /showMicTest/);
  // la conversación solo arranca tras el consentimiento de voz y el audio nunca se guarda
  assert.ok(page.indexOf("action:'voice_consent'") < page.indexOf("action:'realtime',"));
  assert.doesNotMatch(page, /MediaRecorder|createScriptProcessor|createMediaStreamDestination|localStorage/); // AudioContext solo mide el nivel en la prueba de micrófono
  // roles del contrato y cierre
  assert.match(page, /role:role,text:text/);
  assert.match(page, /chat\('paciente'/);
  assert.match(page, /chat\('mila'/);
  assert.match(page, /keepalive:true/);
  assert.match(page, /addEventListener\('pagehide'/);
  assert.match(page, /quiet>=limit/);
  assert.match(page, /limit=rt\.muted\?300000:60000/);
  assert.match(page, /remaining_seconds/);
  // degradación: 503/429/409 y fallo del cierre abren el formulario escrito
  assert.match(page, /st\.voiceBlocked=true;showChoose\(NO_VOICE_MSG\)/);
  assert.match(page, /No pudimos procesar la conversación\. Conteste el formulario escrito\./);
  assert.match(page, /smyl-mila-rt-voice\.js\?v=4/);
  assert.match(page, /TTS_CODES=\{402:'tts_provider_quota',409:'tts_not_active',429:'tts_quota',503:'tts_not_configured'\}/);
  // lo que viene del servidor o de la conversación se pinta con textContent
  assert.match(page, /\$\('live-text'\)\.textContent=text/);
  assert.match(page, /\$\('live-who'\)|var who=\$\('live-who'\);who\.textContent=/);
  assert.match(page, /var err=\$\('choose-error'\);err\.textContent=msg/);
  assert.match(page, /var n=\$\('form-voice-note'\);n\.textContent=msg/);
  // ningún token ni dispositivo en almacenamiento persistente
  assert.doesNotMatch(page, /localStorage|indexedDB/);
  assert.doesNotMatch(page.split('\n').filter((l) => /sessionStorage\.setItem/.test(l)).join('\n'), /token|voice/i);
});

test('entrevista-inicial voz: JavaScript ES5 (sin ?., ??, flechas, let, const ni catch sin variable)', () => {
  const js = page.slice(page.indexOf('<script>', page.indexOf('smyl-mila-rt-voice')), page.lastIndexOf('</script>'));
  assert.doesNotMatch(js, /\?\.[a-zA-Z_(\[]|\?\?|=>|\blet\b|\bconst\b|\basync\b|\bawait\b|`/);
  assert.doesNotMatch(js, /catch\s*\(\s*\)|catch\s*\(\s*_\s*\)/);
  assert.doesNotMatch(js, /Object\.assign\(\{\},\s*\.\.\./);
});

test('entrevista-inicial voz: usa la misma biblioteca de voz que mila-movil y no cambia el flujo de contacto/consentimiento/envío', () => {
  assert.equal(read('mobile/www/smyl-mila-rt-voice.js'), read('smyl-mila-rt-voice.js'));
  assert.match(read('mila-movil.html'), /smyl-mila-rt-voice\.js\?v=4/);
  // orden: (elegir voz o escrito) → aviso → datos → voz o formulario; la voz nunca antes del aviso y los datos
  const nx = page.slice(page.indexOf('function next(tap){'), page.indexOf('function showContact(){'));
  assert.ok(nx.indexOf('showChoose') < nx.indexOf('showNotice') && nx.indexOf('showNotice') < nx.indexOf('showContact') && nx.indexOf('showContact') < nx.indexOf('voiceStep'), nx);
  assert.match(page, /\$\('choose-voice'\)\.onclick=function\(\)\{st\.mode='voice';next\(true\);\};/);
  assert.doesNotMatch(page, /full-only/, 'fecha de nacimiento y sexo se piden también con MILA');
  assert.match(page, /id="c-genero"[^>]*>.*?<option value="femenino">Mujer<\/option><option value="masculino">Hombre<\/option>/s);
  assert.match(page, /action:'contact',id:st\.id,device:st\.device,contact:c/);
  assert.match(page, /action:'submit',id:st\.id,device:st\.device,answers:answers/);
});

test('entrevista-inicial: diseño «Perla» igual al de MILA en el celular, sin cambiar ids ni comportamiento', () => {
  // la conversación es pantalla completa con la perla dibujada en canvas, pregunta en Fraunces y controles en píldora
  assert.match(page, /<section class="live" id="v-live" hidden aria-labelledby="live-title">/);
  assert.match(page, /<canvas id="orb" data-state="connecting" aria-hidden="true"><\/canvas>/);
  assert.match(page, /@font-face\{font-family:"Fraunces";src:url\("fonts\/fraunces-latin\.woff2"\)/);
  assert.match(page, /#live-text\[data-who="mila"\]\{font-family:"Fraunces"/);
  assert.match(page, /p\.setAttribute\('data-who',role==='mila'\?'mila':'patient'\)/);
  for (const id of ['live-title', 'live-state', 'live-timer', 'live-who', 'live-text', 'live-pause', 'live-end', 'mila-audio']) {
    assert.match(page, new RegExp(`id="${id}"`), id);
  }
  // pausar cambia solo la etiqueta (los íconos se quedan) y la perla se detiene al cerrar la conversación
  assert.match(page, /function pauseLabel\(t\)\{\$\('live-pause'\)\.querySelector\('\.lbl'\)\.textContent=t;\}/);
  assert.doesNotMatch(page, /\$\('live-pause'\)\.textContent=|this\.textContent=rt\.muted/);
  assert.match(page, /clearInterval\(rt\.timer\);rt\.active=false;stopOrb\(\);/);
  assert.match(page, /setOrb\('connecting'\);startOrb\(\);/);
  // botón principal perla, sello al terminar y perla en la cabecera
  assert.match(page, /\.btn-primary\{color:#0a1540;border:0;background:linear-gradient\(180deg,#fffdf8,#efe6d3\)/);
  assert.match(page, /<div class="seal" aria-hidden="true"><span class="perla"><\/span>/);
  assert.match(page, /<header class="top">\s*<span class="perla" aria-hidden="true"><\/span>/);
  assert.doesNotMatch(page, /done-mark|class="orb"/);
  // misma copia en mobile/www
  assert.equal(read('mobile/www/entrevista-inicial.html'), page);
});

test('entrevista-inicial voz: un corte (sin internet, audio caído, silencio o cerrar la pestaña) NO envía; se puede continuar', () => {
  assert.match(page, /ch\.onclose=function\(\)\{if\(rt\.channel===ch&&rt\.active\)lostVoice\('network'\);\};/);
  assert.match(page, /pc\.connectionState==='failed'\)lostVoice\('network'\)/);
  assert.match(page, /if\(rt\.downFor>=6\)\{lostVoice\('network'\);return;\}/);
  assert.match(page, /if\(quiet>=limit\)\{lostVoice\('quiet'\);return;\}/);
  assert.doesNotMatch(page, /onclose=function\(\)\{if\(rt\.active\)finishVoice/);
  assert.doesNotMatch(page, /quiet>=limit\)\{finishVoice/);
  // al cerrar la pestaña se suspende (no se envía) solo ESA conversación
  const ph = page.slice(page.indexOf("addEventListener('pagehide'"));
  assert.match(ph.slice(0, 600), /action:'realtime_suspend',id:st\.id,device:st\.device,started_at:rt\.startedAt/);
  assert.doesNotMatch(ph.slice(0, 600), /realtime_finish/);
  // continuar siempre pide al servidor cerrar la conversación cortada y seguir donde se quedó
  assert.match(page, /sdp:pc\.localDescription\.sdp,resume:true\}/);
  assert.match(page, /action:'realtime_suspend',id:st\.id,device:st\.device,started_at:started,usage:usage/);
  assert.match(page, /<section class="card" id="v-lost" hidden>/);
  for (const id of ['lost-resume', 'lost-send', 'lost-write']) assert.match(page, new RegExp(`id="${id}"`));
  // el tope de tiempo del enlace sí termina y envía
  assert.match(page, /if\(left<=0\)\{finishVoice\(\);return;\}/);
});

test('entrevista-inicial voz: el resumen escrito se revisa antes de enviar (review:true → v-review → realtime_confirm)', () => {
  // vista y textos
  assert.match(page, /<section class="card" id="v-review" hidden>/);
  assert.match(page, /<h2 id="review-title" tabindex="-1">Ya terminamos<\/h2>/);
  assert.match(page, /Esto es lo que MILA entendió\. Revise que esté bien y toque «Enviar a la clínica»\. Si algo está mal o falta, escríbalo abajo\. Todavía no se ha enviado\./);
  assert.match(page, /<label for="review-note">¿Algo que corregir o agregar\? \(opcional\)<\/label>\s*<textarea id="review-note" maxlength="300"><\/textarea>/);
  assert.match(page, /id="review-error" role="alert" hidden/);
  assert.match(page, /<button type="button" class="btn btn-primary" id="review-send">Enviar a la clínica<\/button>/);
  // pasos
  assert.match(page, /VIEWS=\[[^\]]*'v-lost','v-review','v-form'/);
  assert.match(page, /'v-review':'Preguntas de salud'/);
  assert.match(page, /'v-review':3/);
  // finishVoice y «Terminar y enviar lo que llevo» piden el resumen; un servidor viejo (sin resumen) sigue llevando a «Gracias»
  assert.equal((page.match(/action:'realtime_finish',id:st\.id,device:st\.device,usage:usage,review:true\}/g) || []).length, 2);
  assert.doesNotMatch(page, /action:'realtime_finish',id:st\.id,device:st\.device,usage:usage\}/);
  assert.equal((page.match(/if\(out&&out\.review&&out\.review\.sections\)showReview\(out\.review\);else showThanks\(\);/g) || []).length, 2);
  // envío: un solo envío a la vez, con la nota, y errores sin perder lo escrito
  assert.match(page, /\$\('review-send'\)\.onclick=function\(\)\{[\s\S]*?if\(btn\.disabled\)return;[\s\S]*?btn\.disabled=true;/);
  assert.match(page, /action:'realtime_confirm',id:st\.id,device:st\.device,correction:\$\('review-note'\)\.value/);
  const send = page.slice(page.indexOf("$('review-send').onclick"), page.indexOf('function finishVoice'));
  assert.match(send, /status===404\)\{clearSaved\(\);fail\('Enlace no disponible',GENERIC_INVALID\)/);
  assert.match(send, /status===409\)\{st\.voiceBlocked=true;setFormNote\([^)]*\);openForm\(\)/);
  assert.match(send, /btn\.disabled=false;btn\.textContent='Enviar a la clínica';\s*err\.textContent=userMessage\(e\);err\.hidden=false;/);
  // el texto del servidor va como texto
  const show = page.slice(page.indexOf('function showReview'), page.indexOf("$('review-send').onclick"));
  assert.match(show, /\.textContent=String\(sec\.title/);
  assert.doesNotMatch(show, /innerHTML/);
  // volver a abrir el enlace con un resumen pendiente lo muestra directo
  assert.match(page, /if\(p\.review&&p\.review\.sections&&p\.review\.sections\.length\)\{showReview\(p\.review\);return;\}\s*route\(true\);/);
  assert.doesNotMatch(page, /`/);
});

test('panel del personal: muestra la corrección de la persona al inicio de «Respuestas de salud» con textContent', () => {
  assert.match(panel, /if \(a\.patient_correction\) sa\.appendChild\(el\('p', 'ii-warn', 'Corrección de la persona: ' \+ txt\(a\.patient_correction\)\)\);\n\s*arr\(a\.needs_review\)/);
});

test('migración de revisión: sentinel registrado y archivos del cliente al día', () => {
  assert.match(read('supabase/functions/_shared/migration-sentinels.mjs'), /'20270106100000': \{ sentinel: `select \(exists\(select 1 from information_schema\.columns[^`]*voice_review/);
  assert.ok(fs.existsSync(new URL('../supabase/migrations/20270106100000_smyl_interview_intake_voice_review.sql', import.meta.url)));
  assert.match(sw, /-entrevista-resumen-v1(?:-[a-z0-9]+)*';/);
  assert.match(app, /smyl-interview-intake\.js\?v=18/);
});

test('entrevista-inicial: teléfono obligatorio y correo opcional (también lo exige el servidor)', () => {
  const html = page;
  assert.match(html, /<label for="c-telefono"><span id="c-telefono-lbl">Teléfono celular<\/span> <span class="req" aria-hidden="true">\*<\/span><\/label><input type="tel" id="c-telefono"[^>]* required/);
  assert.match(html, /<label for="c-email">Correo electrónico \(opcional\)<\/label>/);
  assert.match(html, /var phoneBad=!c\.telefono\|\|digits\.length<10,/);
  assert.doesNotMatch(html, /un teléfono o un correo/);
  const core = read('supabase/functions/_shared/smyl-intake-core.mjs');
  assert.match(core, /if \(!v\.telefono\) return \{ ok: false, message: "Escriba su teléfono/);
});

test('panel del personal: aviso de urgencia (consulta cada 60 s solo con la pestaña visible, textContent, tel:, «Ya la contactamos»)', () => {
  assert.match(panel, /URGENT_EVERY_MS = 60000/);
  assert.match(panel, /doc\.visibilityState === 'visible'\) pollUrgent\(\)/);
  assert.match(panel, /rpc\('smyl_interview_intake_urgent_list'/);
  assert.match(panel, /rpc\('smyl_interview_intake_urgent_ack', \{ p_id: it\.id \}\)/);
  assert.match(panel, /e\.status === 403 \|\| e\.status === 501\)\) \{ urgentStopped = true/);
  assert.match(panel, /a\.href = 'tel:' \+ tel/);
  assert.match(panel, /'Ya la contactamos'/);
  assert.match(panel, /'Lo que dijo: ' \+ txt\(it\.detalle\)/);
  assert.match(panel, /La persona mencionó un síntoma que podría ser urgente\. MILA le indicó llamar a la clínica o al 911\. Contáctala lo antes posible\./);
  assert.match(panel, /bar\.setAttribute\('role', 'alert'\)/);
  assert.match(panel, /bar\.setAttribute\('aria-live', 'assertive'\)/);
  assert.match(panel, /Urgencia en una entrevista inicial: /);
  assert.doesNotMatch(panel, /innerHTML|insertAdjacentHTML/);
  assert.match(app, /id="intake-urgent-badge"/);
  assert.match(sw, /smyl-interview-intake\.js\?v=18/);
  assert.match(sw, /-entrevista-urgencia-v1(?:-[a-z0-9]+)*';/);
  // la página pública no consulta urgencias
  assert.doesNotMatch(page, /urgent_list|urgent_ack/);
});

test('migración de urgencias: sentinel registrado', () => {
  assert.match(read('supabase/functions/_shared/migration-sentinels.mjs'), /'20270107110000': \{ sentinel: `select \(exists\(select 1 from information_schema\.columns[^`]*urgent_alert/);
  assert.ok(fs.existsSync(new URL('../supabase/migrations/20270107110000_smyl_interview_intake_urgent.sql', import.meta.url)));
});

test('panel: el aviso de urgencia solo se consulta ya dentro de la app (tras el segundo factor) y al volver a la pestaña', () => {
  assert.match(panel, /function appVisible\(\) \{ var l = doc\.querySelector\('\.layout'\); return !!\(l && l\.classList\.contains\('is-visible'\)\); \}/);
  assert.match(panel, /!\(a && a\.data && a\.data\.session\) \|\| !appVisible\(\)/);
  assert.match(panel, /addEventListener\('visibilitychange'/);
});

test('entrevista por voz: urgencia muestra un botón para marcar al 911 (MILA no llama por la persona)', () => {
  assert.match(page, /<div class="sos" id="live-sos" role="alert" hidden>/);
  assert.match(page, /<a class="sos-call" id="sos-call" href="tel:911">Llamar al 911<\/a>/);
  assert.match(page, /if\(args\.tipo==='urgencia'\)showSos\(\);/);
  const voice = read('supabase/functions/_shared/smyl-intake-voice.mjs');
  assert.match(voice, /llama primero a registrar_alerta con tipo «urgencia»[^\n]*botón rojo «Llamar al 911»[^\n]*Tú no puedes llamar por ella/);
  assert.match(read('docs/bundles/smyl-intake-interview.single-file.ts'), /botón rojo «Llamar al 911»/);
  assert.equal(read('mobile/www/entrevista-inicial.html'), page);
});

test('etapas: panel muestra aviso de etapa 2 sin contestar y la versión sube a v=7 en app, sw y copias móviles', () => {
  assert.match(panel, /a\.stage2 === 'skipped'/);
  assert.match(panel, /Etapa 2 sin contestar: la persona envió solo lo esencial\. Completa cirugías, antecedentes dentales, hábitos y contacto de emergencia en la cita\./);
  assert.match(sw, /-entrevista-etapas-v1[-';]/);
  assert.match(sw, /-entrevista-sin-terminar-v1(?:-[a-z0-9]+)*';/);
  assert.match(app, /smyl-interview-intake\.js\?v=18/);
  assert.match(sw, /smyl-interview-intake\.js\?v=18/);
  assert.match(page, /id="live-stage-choice"/);
  assert.match(page, /Seguir \(2 min\)/);
  assert.match(page, /stage2:'skipped'|b\.stage2='skipped'/);
  assert.match(page, /Las preguntas de la segunda parte quedaron pendientes\. Las podrá completar en su consulta\./);
  assert.match(page, /La persona tocó «Enviar así»: haz el resumen breve de lo contestado, confirma, despídete y llama a entrevista_completa\./);
});

test('panel: el dato se llama «Sexo» (Mujer / Hombre / Otro), igual que el formulario', () => {
  const js = read('smyl-interview-intake.js');
  assert.match(js, /fact\(dl, 'Sexo', GENERO\[c\.genero\]/);
  assert.match(js, /femenino: 'Mujer', masculino: 'Hombre', otro: 'Otro'/);
  assert.doesNotMatch(js, /'Género'/);
});

test('entrevista-inicial datos por voz: sin pantalla «Sus datos» en modo voz; tarjeta «Revise sus datos»; nada se envía sin datos confirmados', () => {
  // next(): solo escribir pasa por «Sus datos»; hablar con MILA va directo al aviso de voz
  assert.match(page, /var byVoice=st\.mode==='voice'&&canVoice\(\);\s*if\(!st\.contactDone&&!byVoice\)return showContact\(\);\s*if\(byVoice\)return voiceStep\(tap\);/);
  // la herramienta llega a la tarjeta y la respuesta a MILA se manda solo al confirmar
  assert.match(page, /name==='datos_contacto'/);
  assert.match(page, /openCard\(args,callId\)/);
  assert.match(page, /if\(card\)\{cardConfirmed\(c\);return;\}/);
  assert.match(page, /type:'function_call_output',call_id:last,output:JSON\.stringify\(\{ok:true,mensaje:'Datos confirmados\./);
  assert.match(page, /\$\('contact-title'\)\.textContent=card\?\(other\?'Revise los datos de la persona paciente':'Revise sus datos'\):\(other\?'Datos de la persona paciente':'Sus datos'\)/);
  assert.match(page, /\$\('contact-go'\)\.textContent=card\?'Son correctos':'Continuar'/);
  // la tarjeta reutiliza el mismo formulario y la misma validación; el servidor valida igual (acción contact)
  assert.equal((page.match(/function validateContact\(/g) || []).length, 1, 'una sola validación');
  assert.equal((page.match(/action:'contact'/g) || []).length, 1, 'una sola llamada a contact');
  // sin datos confirmados no se termina ni se envía: finishVoice y «enviar lo que llevo» piden primero «Sus datos»
  assert.match(page, /function finishVoice\(\)\{\s*if\(!rt\.active\|\|rt\.finishing\)return;[\s\S]{0,200}?if\(!st\.contactDone\)\{lostVoice\('data'\);return;\}/);
  assert.match(page, /\$\('lost-send'\)\.onclick=function\(\)\{\s*if\(!st\.contactDone\)\{askDataThen\(sendLost\);return;\}/);
  assert.match(page, /if\(reason==='data'\)\{askDataThen\(sendLost\);return;\}/);
  assert.match(page, /function sendLost\(\)\{[\s\S]*?action:'realtime_finish'/, 'el cierre tras un corte vive en sendLost');
  // el saludo no usa un nombre sin confirmar; la tarjeta no deja la conversación en silencio ni se queda al cambiar de pantalla
  assert.match(page, /var n=st\.contactDone\?pilaName\(\$\('c-nombre'\)\.value\):''/);
  assert.match(page, /rt\.state==='thinking'\|\|st\.card\.open\)rt\.last=now/);
  assert.match(page, /\$\('v-contact'\)\.classList\.remove\('sheet'\);st\.card\.open=false;/);
  // el servidor decide el pase; la página solo calcula la indicación de embarazo (sin mandar sexo ni edad)
  assert.doesNotMatch(page, /output:JSON\.stringify\(\{[^}]*(genero|sexo|edad)/);
  // texto del servidor en pantalla con textContent; sin backticks en el script
  const script = page.slice(page.lastIndexOf('<script>'));
  assert.ok(!script.includes('`'), 'sin backticks en el script inline');
  assert.doesNotMatch(script, /catch\s*\{/);
});
