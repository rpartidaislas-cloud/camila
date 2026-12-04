// Entrevista previa: ventana de contestación de 2 h, reanudación sin enviar, «por revisar» con retención y bandeja del doctor.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const fn = read('supabase/functions/mila-interview/index.ts');
const phone = read('mila-movil.html');
const ui = read('smyl-mila-interview.js');

test('la ventana para contestar es fija (2 h desde el envío) y ya no depende de la cita ni dura hasta 7 días', () => {
  assert.match(fn, /PREVISIT_ANSWER_MINUTES = Math\.max\(30, Math\.min\(24 \* 60, Number\(Deno\.env\.get\("MILA_PREVISIT_ANSWER_MINUTES"\)\) \|\| 120\)\)/);
  assert.match(fn, /const expires = new Date\(Date\.now\(\) \+ PREVISIT_ANSWER_MINUTES \* 60_000\)\.toISOString\(\)/);
  assert.doesNotMatch(fn, /7 \* 24 \* 3600_000/);
  assert.match(fn, /const SESSION_MINUTES = 90;/, 'la sesión de consultorio no cambia');
});

test('al enviarse (formulario, voz o cierre) la entrevista pasa a «por revisar» N días y deja de vencer con la ventana', () => {
  assert.match(fn, /PREVISIT_REVIEW_DAYS = Math\.max\(3, Math\.min\(90, Number\(Deno\.env\.get\("MILA_PREVISIT_REVIEW_DAYS"\)\) \|\| 30\)\)/);
  assert.equal((fn.match(/expires_at: reviewDeadline\(\)/g) || []).length, 3, 'form_submit, finish y realtime_finish');
  const f = fn.slice(fn.indexOf('if (action === "form_submit")'), fn.indexOf('if (action === "finish")'));
  assert.match(f, /submitted_at: now, updated_at: now, expires_at: reviewDeadline\(\)/);
});

test('volver a entrar (otro navegador o datos borrados) rota el dispositivo y pide de nuevo la fecha de nacimiento; una enviada no', () => {
  assert.match(fn, /const reentrada = row\.kind === "previsit" && !!row\.device_hash && !row\.submitted_at;/);
  assert.match(fn, /\.\.\.\(reentrada \? \{ identity_verified_at: null \} : \{\}\)/);
  assert.match(fn, /reentrada \? cambio\.eq\("device_hash", row\.device_hash\) : cambio\.is\("device_hash", null\)/, 'cambio atómico: solo gana quien vio el dispositivo actual');
  assert.match(fn, /if \(row\.device_hash && !reentrada\) return json\(409/);
  assert.match(fn, /resumed: reentrada/);
  assert.match(fn, /identity_attempts[\s\S]{0,200}>= 5/, 'el tope de intentos de fecha de nacimiento se conserva');
});

test('cerrar la ventana a media conversación la SUSPENDE (se cobra y se guarda lo dicho) y no la envía; se puede retomar con tope total de voz', () => {
  assert.match(fn, /action === "realtime_finish" \|\| \(action === "realtime_suspend" && row\.kind === "previsit"\)/);
  assert.match(fn, /\.\.\.\(row\.kind === "previsit" && !suspender \? \{ submitted_at: finishedAt, expires_at: reviewDeadline\(\) \} : \{\}\)/);
  assert.match(fn, /suspended: true/); assert.match(fn, /MAX_PREVISIT_TOTAL_VOICE_SECONDS = 25 \* 60/);
  assert.match(fn, /result\.realtime\?\.finished_at && !result\.realtime\?\.suspended/);
  assert.match(fn, /resumable: !!\(result\.realtime\?\.suspended && !row\.submitted_at/);
  assert.match(fn, /const gracia = row\?\.kind === "previsit" && !row\?\.submitted_at && \["form_submit", "realtime_finish"[^\]]*\]\.includes\(action\) \? 15 \* 60_000 : 0/, 'margen solo para ENVIAR lo ya contestado');
  assert.doesNotMatch(fn.slice(fn.indexOf('const gracia'), fn.indexOf('const gracia') + 400).replace(/"realtime"[^,]/, ''), /"realtime",|"pair"|"consent"/);
  // «contestada» en la agenda = enviada, no «tiene algo de historia»
  assert.match(fn, /const answered = !!iv\.submitted_at;/);
});

test('el celular guarda el avance, suspende al cerrar y retoma al abrir, y recuerda el formulario', () => {
  assert.match(phone, /localStorage\.setItem\('mila-movil'/); assert.match(phone, /function clearSaved\(\)/);
  assert.match(phone, /action:'realtime_suspend',id:st\.id,device:st\.device[\s\S]{0,80}keepalive|keepalive:true[\s\S]{0,260}action:'realtime_suspend'/);
  assert.match(phone, /if\(state\.realtime_active&&!st\.pv\)\{try\{var closed=await call\('realtime_finish'/, 'en consultorio sigue cerrando; en la previa ya no envía sola');
  assert.doesNotMatch(phone, /if\(state\.realtime_active\)return showThanks\(\)/);
  assert.match(phone, /async function afterVerify\(\)/); assert.match(phone, /Continuar con MILA/);
  assert.match(phone, /Tienes hasta las /); assert.match(phone, /localStorage\.setItem\('mila-form-'/);
  assert.match(phone, /function restoreDraft\(\)/); assert.match(phone, /localStorage\.removeItem\('mila-form-'/, 'se borra al enviar');
  assert.doesNotMatch(phone, /\w\?\.[A-Za-z_(\[]|\?\?[^.]/, 'sin encadenamiento opcional ni ?? en el cliente');
});

test('bandeja del doctor: acción pending_all con alcance por paciente decidido por la base, falla cerrada y acceso con contador', () => {
  const b = fn.slice(fn.indexOf('if (action === "pending_all")'), fn.indexOf('// Borradores de MILA de este paciente'));
  assert.match(b, /\.eq\("kind", "previsit"\)\.not\("submitted_at", "is", null\)/);
  assert.match(b, /const asUser = createClient\(SB_URL, SB_ANON_KEY/);
  assert.match(b, /asUser\.from\("camila_pacientes"\)[\s\S]{0,120}\.in\("id", ids\)/);
  assert.match(b, /if \(scopeError\) return json\(503/); assert.match(b, /filter\(\(r: Row\) => names\.has\(String\(r\.patient_id\)\)\)/);
  assert.match(fn, /\["create", "status", "close", "previsit_create", "pending", "pending_all"/, 'exige clinical.write como las demás');
  assert.match(ui, /openInbox:openInbox/); assert.match(ui, /Entrevistas por revisar/); assert.match(ui, /Revisar y validar/);
  const app = read('app.html');
  assert.match(app, /id="nav-mila-inbox"/); assert.match(app, /id="mila-inbox-badge"/);
  assert.doesNotMatch(ui, /\?\.[a-zA-Z(\[]|\?\?/, 'sin ?. ni ?? en el cliente');
});

test('sin fecha de nacimiento confirmada, state no devuelve lo contestado; una suspendida no se envía con finish; reentrada exige fecha en la ficha', () => {
  const s = fn.slice(fn.indexOf('if (action === "state")'), fn.indexOf('if (!row.consent_at) return json(409, { error: "Primero registra'));
  const pre = s.slice(0, s.indexOf('const pending = result.pending'));
  assert.match(pre, /row\.kind === "previsit" && !row\.identity_verified_at/);
  assert.match(pre, /history: null, exam: null, alerts: \[\], interpreting: false, tokens: \[\]/);
  const f = fn.slice(fn.indexOf('if (action === "finish")'), fn.indexOf('if (action === "state")'));
  assert.match(f, /row\.kind === "previsit" && result\.realtime\?\.suspended\) return json\(409/);
  const p = fn.slice(fn.indexOf('if (reentrada) {'), fn.indexOf('const device = randomToken();'));
  assert.match(p, /!p0\?\.fecha_nacimiento\) return json\(409/);
});
