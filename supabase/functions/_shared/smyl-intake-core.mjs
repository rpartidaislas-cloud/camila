// SMYL · Entrevista inicial SIN paciente (fase 1): núcleo puro (sin Deno ni red) de la Edge Function `smyl-intake-interview`.
// Dos mundos en una sola función:
//   · Clínica (sesión de usuario; la autentica deps.authenticate): create / list / revoke. El permiso y el alcance por sucursal
//     se vuelven a validar en Postgres (RPC con la sesión de la persona), nunca por lo que diga el navegador.
//   · Público (sin sesión; capacidad = token del enlace y luego secreto de dispositivo): pair / contact / consent / submit.
// Protecciones: límite por IP ANTES de leer el cuerpo (falla cerrado), tope de bytes, lista blanca de acciones y campos, intentos de
// token inválido limitados, respuestas genéricas (no revelan si un enlace existe) y nunca se devuelve token/hash/dispositivo ajeno.
// (Parámetros sin desestructurar: el empaquetador anota tipos.)
import { validateLead } from "./smyl-platform-core.mjs";
import { buildFromForm, ALERT_TYPES, conditionEditsNote, cleanInformant } from "./mila-interview-contract.mjs";
import { limpiarTextoVoz, contextoVoz } from "./mila-tts-core.mjs";
import {
  VOICE_CONSENT_VERSION, REALTIME_PER_HOUR_PER_IP, MAX_SDP_CHARS, MAX_TURN_CHARS, MAX_ALERT_CHARS, MIN_PATIENT_CHARS,
  voiceAvailable, cleanText, tokenCount, buildVoiceInstructions, openRealtimeCall, interpretWithRetry, reviewSections,
} from "./smyl-intake-voice.mjs";

export const MAX_INTAKE_BYTES = 64 * 1024;
// Solo la acción `photo` puede pasar de 64 KB (una foto de hasta 2 MB en base64 + JSON). Es el tope de LECTURA del cuerpo.
export const MAX_PHOTO_REQUEST_BYTES = Math.floor(2.9 * 1024 * 1024);
export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
export const PHOTO_PER_HOUR_PER_IP = 30;
export const MAX_ANSWERS_CHARS = 30000;
export const RATE_LIMIT_PER_HOUR = 240; // por IP; una clínica comparte conexión entre varias personas
export const BAD_TOKEN_LIMIT_PER_HOUR = 10; // intentos de enlace inválido por IP
export const RATE_WINDOW_SEC = 3600;
export const VOICE_IO_LIMIT_PER_HOUR = 1500; // por IP: turnos, alertas y voz de conversaciones en curso (aparte del general)
const VOICE_IO_ACTIONS = ["realtime_turn", "realtime_alert", "tts", "tts_screen"];
// Versiones del aviso de privacidad que el servidor acepta. Debe incluir la vigente de smyl-privacy-notice.js (hay una prueba que lo vigila).
export const NOTICE_VERSIONS = ["smyl-integral-2026-11-v3"];
export const NOTICE_VERSION_VIGENTE = "smyl-integral-2026-11-v3";
export const DEFAULT_APP_BASE = "https://app.smyldesign.ai";
export const LINK_PATH = "/entrevista-inicial.html";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SECRET = /^[A-Za-z0-9_-]{20,200}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const GENEROS = ["femenino", "masculino", "otro"];
const CONTACT_KEYS = ["nombre", "apellido", "telefono", "email", "fecha_nacimiento", "genero"];
const CLINIC_ACTIONS = ["create", "list", "revoke"];
const PUBLIC_ACTIONS = ["pair", "contact", "consent", "submit"];
const PHOTO_ACTIONS = ["photo", "photo_remove", "photo_list"];
const VOICE_ACTIONS = ["voice_consent", "realtime", "realtime_turn", "realtime_alert", "realtime_finish", "realtime_confirm", "realtime_suspend", "tts", "tts_screen"];

// Pantallas de la página que el botón «Escuchar» puede leer (ids de LISTEN_VIEWS en entrevista-inicial.html).
const SCREEN_IDS = ["v-welcome", "v-who", "v-choose", "v-notice", "v-contact", "v-vconsent", "v-mictest", "v-review", "v-thanks", "v-lost", "v-error"];

const MSG_LINK = "Este enlace ya no es válido. Pida a su clínica que le envíe uno nuevo.";
const MSG_VOICE_OFF = "La conversación con MILA no está disponible por ahora. Puede contestar con el formulario.";
const MSG_VOICE_FALLBACK = "No pudimos registrar su conversación con MILA. Conteste el formulario y listo.";
const MSG_NO_REVIEW = "No hay respuestas por enviar. Vuelva a abrir su enlace o conteste el formulario.";
const MSG_PHOTO = "No pudimos guardar la foto. Intente de nuevo; si no funciona, puede continuar sin ella.";
const MSG_PHOTO_MAX = "Ya alcanzó el máximo de fotos.";
const MSG_BUSY = "No pudimos procesar su solicitud en este momento. Intente de nuevo en unos minutos.";

const reply = (status, body) => ({ status, body });
const fail = (status, error) => reply(status, { ok: false, error });
const codeOf = (error) => String((error && error.code) || "");

// Clínica: errores de base de datos → texto fijo en español (nunca el mensaje crudo de Postgres).
function mapClinicError(error, action) {
  const code = codeOf(error);
  if (code === "42501") return fail(403, "No tienes permiso o acceso a esa sucursal para esta acción.");
  if (code === "P0002") return fail(404, "La entrevista no existe o no tienes acceso.");
  if (code === "55000") return fail(409, "Hay una urgencia sin atender en esta entrevista. Márcala «Ya la contactamos» en «Urgencias» y vuelve a intentarlo.");
  if (code === "54000") return fail(409, "Hay demasiadas entrevistas pendientes. Revisa o revoca algunas antes de crear otra.");
  if (code === "23514") return fail(409, action === "revoke" ? "Esta entrevista ya fue enviada; revísala en la bandeja." : "La acción no se puede realizar con el estado actual.");
  if (code === "22023") return fail(400, action === "create" ? "No se pudo crear el enlace. Elige la sucursal e intenta de nuevo." : "Los datos enviados no son válidos.");
  return fail(500, "No pudimos completar la acción. Intenta de nuevo en unos minutos.");
}

// Público: igual, sin detalles internos.
function mapPublicError(error) {
  const code = codeOf(error);
  if (code === "23514") return fail(409, "Faltan sus datos o aceptar el aviso de privacidad.");
  if (code === "22023") return fail(400, "No pudimos validar sus datos. Revíselos e intente de nuevo.");
  if (code === "54000") return fail(409, MSG_PHOTO_MAX);
  return fail(500, MSG_BUSY);
}

const isText = (v) => typeof v === "string";

// Devuelve { ok:true, contact } (solo claves de la lista blanca, normalizadas) o { ok:false, message }.
// Formatos de teléfono/correo: los mismos que validateLead (_shared/smyl-platform-core.mjs) y camila_pacientes.
export function validateContact(input, now) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, message: "Los datos de contacto no son válidos." };
  for (const key of Object.keys(input)) if (!CONTACT_KEYS.includes(key)) return { ok: false, message: "Los datos de contacto no son válidos." };
  const v = {};
  for (const key of CONTACT_KEYS) {
    const raw = input[key];
    if (raw === undefined || raw === null) { v[key] = ""; continue; }
    if (!isText(raw)) return { ok: false, message: "Revise sus datos: todos deben ser texto." };
    v[key] = raw.trim();
  }
  if (v.nombre.length < 1) return { ok: false, message: "Escriba su nombre." };
  if (v.nombre.length > 150) return { ok: false, message: "El nombre admite hasta 150 caracteres." };
  if (v.apellido.length > 150) return { ok: false, message: "El apellido admite hasta 150 caracteres." };
  // El teléfono es obligatorio (la clínica contacta por ahí); el correo es opcional.
  if (!v.telefono) return { ok: false, message: "Escriba su teléfono para que la clínica pueda contactarle." };
  const lead = validateLead({ nombre: "x", telefono: v.telefono, email: v.email, origen: "sitio", etapa: "nuevo" });
  if (!lead.ok) return { ok: false, message: lead.message };
  if (v.genero && !GENEROS.includes(v.genero)) return { ok: false, message: "El género no es válido." };
  if (v.fecha_nacimiento) {
    const bad = { ok: false, message: "La fecha de nacimiento no es válida." };
    if (!FECHA.test(v.fecha_nacimiento)) return bad;
    const d = new Date(v.fecha_nacimiento + "T00:00:00Z");
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v.fecha_nacimiento) return bad;
    const hoy = new Date(typeof now === "number" ? now : Date.now()).toISOString().slice(0, 10);
    if (v.fecha_nacimiento < "1900-01-01" || v.fecha_nacimiento > hoy) return bad;
  }
  const contact = { nombre: v.nombre };
  if (v.apellido) contact.apellido = v.apellido;
  if (lead.lead.telefono) contact.telefono = lead.lead.telefono;
  if (lead.lead.email) contact.email = lead.lead.email;
  if (v.fecha_nacimiento) contact.fecha_nacimiento = v.fecha_nacimiento;
  if (v.genero) contact.genero = v.genero;
  return { ok: true, contact };
}

export function validateNoticeConsent(versionRaw, shaRaw) {
  if (!isText(versionRaw) || !NOTICE_VERSIONS.includes(versionRaw.trim())) return { ok: false, message: "La versión del aviso de privacidad no es válida. Recargue la página e intente de nuevo." };
  if (!isText(shaRaw) || !HEX64.test(shaRaw.trim().toLowerCase())) return { ok: false, message: "No se pudo registrar la aceptación del aviso de privacidad." };
  return { ok: true, version: versionRaw.trim(), sha256: shaRaw.trim().toLowerCase() };
}

// Respuestas del formulario → borrador (mismo que la entrevista previa de MILA). Devuelve { ok, history } o { ok:false, status, message }.
export function buildAnswers(answers, nowIso) {
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) return { ok: false, status: 400, message: "Las respuestas no son válidas." };
  let size;
  try { size = JSON.stringify(answers).length; } catch { return { ok: false, status: 400, message: "Las respuestas no son válidas." }; }
  if (size > MAX_ANSWERS_CHARS) return { ok: false, status: 413, message: "Las respuestas son demasiado largas." };
  return { ok: true, history: { ...buildFromForm(answers), updated_at: nowIso } };
}

export function appLink(appBase, token) {
  const base = String(appBase || DEFAULT_APP_BASE).trim().replace(/\/+$/, "") || DEFAULT_APP_BASE;
  return `${base}${LINK_PATH}#t=${token}`;
}

// req: { method, ip, readBody() → Promise<string> (lanza { tooLarge:true } al pasar el tope),
//        deps: { rpc(name,args) (service_role), rpcUser(name,args) (sesión de la persona), authenticate() → {ok:true}|{ok:false,status,error},
//                sha256(texto) → hex, randomToken(bytes) → texto, appBase, now() } }
export async function manejarIntake(req) {
  if (req.method !== "POST") return fail(405, "Método no permitido.");
  const deps = req.deps;
  let raw;
  try { raw = await req.readBody(); } catch (error) { return error && error.tooLarge ? fail(413, "La solicitud es demasiado grande.") : fail(400, "No se pudo leer la solicitud."); }
  const rawBytes = typeof raw === "string" ? new TextEncoder().encode(raw).length : Infinity;
  if (rawBytes > MAX_PHOTO_REQUEST_BYTES) return fail(413, "La solicitud es demasiado grande.");
  let body;
  try { body = JSON.parse(raw); } catch { body = null; }
  // Solo `photo` puede pasar de 64 KB; cualquier otra acción (o cuerpo inválido) conserva el tope de siempre.
  if (rawBytes > MAX_INTAKE_BYTES && !(body && typeof body === "object" && !Array.isArray(body) && body.action === "photo")) return fail(413, "La solicitud es demasiado grande.");
  // Límite por IP ANTES de ejecutar nada (el cuerpo ya está acotado a 64 KB); si no se puede verificar, se rechaza (falla cerrado).
  // Los turnos, alertas y voz de una conversación en curso tienen su propio contador, amplio, para que varias personas en el mismo wifi
  // no agoten el límite general; todo lo demás (y cualquier cuerpo inválido) usa el general.
  const io = !!(body && typeof body === "object" && !Array.isArray(body) && VOICE_IO_ACTIONS.includes(body.action));
  try {
    const allowed = await deps.rpc("camila_anon_rate_check", io
      ? { p_ip: "smyl-intake-voice-io:" + (req.ip || "sin-ip"), p_limite: VOICE_IO_LIMIT_PER_HOUR, p_ventana_seg: RATE_WINDOW_SEC }
      : { p_ip: "smyl-intake:" + (req.ip || "sin-ip"), p_limite: RATE_LIMIT_PER_HOUR, p_ventana_seg: RATE_WINDOW_SEC });
    if (allowed !== true) return fail(429, "Hay demasiadas solicitudes desde esta conexión. Intente de nuevo en un rato.");
  } catch {
    return fail(503, MSG_BUSY);
  }
  if (!body) return fail(400, "Los datos enviados no son válidos.");
  if (typeof body !== "object" || Array.isArray(body)) return fail(400, "Los datos enviados no son válidos.");
  const action = body.action;
  if (CLINIC_ACTIONS.includes(action)) return manejarClinica(action, body, deps);
  if (PUBLIC_ACTIONS.includes(action) || VOICE_ACTIONS.includes(action) || PHOTO_ACTIONS.includes(action)) return manejarPublico(action, body, req);
  return fail(400, "Acción desconocida.");
}

async function manejarClinica(action, body, deps) {
  let auth;
  try { auth = await deps.authenticate(); } catch { return fail(503, "No se pudo verificar tu sesión. Intenta de nuevo."); }
  if (!auth || auth.ok !== true) return fail((auth && auth.status) || 401, (auth && auth.error) || "Necesitas iniciar sesión.");
  try {
    if (action === "create") {
      let branch = null;
      if (body.branch_id !== undefined && body.branch_id !== null && body.branch_id !== "") {
        if (!isText(body.branch_id) || !UUID.test(body.branch_id)) return fail(400, "La sucursal no es válida.");
        branch = body.branch_id.toLowerCase();
      }
      // El token se genera aquí (≥ 32 bytes aleatorios) y solo se guarda su sha256; el claro viaja una única vez, en esta respuesta.
      const token = deps.randomToken(32);
      const row = await deps.rpcUser("smyl_interview_intake_create", { p_branch: branch, p_token_hash: await deps.sha256(token) });
      if (!row || !row.id) return fail(500, "No pudimos crear el enlace. Intenta de nuevo.");
      return reply(200, { ok: true, id: row.id, link: appLink(deps.appBase, token), expires_at: row.expires_at, branch_id: row.branch_id });
    }
    if (action === "list") {
      const items = await deps.rpcUser("smyl_interview_intake_list", {});
      return reply(200, { ok: true, items: Array.isArray(items) ? items.slice(0, 100) : [] });
    }
    // revoke
    if (!isText(body.id) || !UUID.test(body.id)) return fail(400, "La entrevista no es válida.");
    await deps.rpcUser("smyl_interview_intake_revoke", { p_id: body.id.toLowerCase() });
    return reply(200, { ok: true });
  } catch (error) {
    return mapClinicError(error, action);
  }
}

async function manejarPublico(action, body, req) {
  const deps = req.deps;
  const ip = req.ip || "sin-ip";
  // Enlace inválido: respuesta genérica y cuenta del intento (límite por IP; si no se puede verificar, se rechaza).
  const enlaceInvalido = async () => {
    try {
      const allowed = await deps.rpc("camila_anon_rate_check", { p_ip: "smyl-intake-bad:" + ip, p_limite: BAD_TOKEN_LIMIT_PER_HOUR, p_ventana_seg: RATE_WINDOW_SEC });
      if (allowed !== true) return fail(429, "Demasiados intentos con enlaces no válidos. Intente de nuevo más tarde.");
    } catch {
      return fail(503, MSG_BUSY);
    }
    return fail(404, MSG_LINK);
  };
  try {
    if (action === "pair") {
      if (!isText(body.token) || !SECRET.test(body.token.trim())) return await enlaceInvalido();
      // El dispositivo es un secreto nuevo en cada entrada; el anterior deja de valer. En la base solo queda su sha256.
      const device = deps.randomToken(32);
      const r = await deps.rpc("smyl_interview_intake_pair", { p_token_hash: await deps.sha256(body.token.trim()), p_device_hash: await deps.sha256(device) });
      if (!r || r.ok !== true) return await enlaceInvalido();
      // Si la persona cerró la página antes de enviar, el resumen pendiente se le vuelve a mostrar. Si esto falla, el emparejamiento sigue.
      let review = null;
      try {
        const g = await deps.rpc("smyl_interview_intake_voice_review_get", { p_id: r.id, p_device_hash: await deps.sha256(device) });
        if (g && g.ok === true && g.review && typeof g.review === "object") review = { sections: reviewSections(g.review) };
      } catch { review = null; }
      return reply(200, {
        ...(review ? { review } : {}),
        ok: true, id: r.id, device, clinic_name: r.clinic_name || "", branch_name: r.branch_name || "", status: r.status, expires_at: r.expires_at,
        notice_version: NOTICE_VERSION_VIGENTE, contact: r.contact && typeof r.contact === "object" ? r.contact : null, consent: r.consent === true,
        // Estado de la voz, sin datos personales: available = interruptor global + IA configurada.
        voice: {
          available: voiceAvailable(deps.voice), screen_tts: voiceAvailable(deps.voice) && deps.voice.elevenlabs === true, consent: !!(r.voice && r.voice.consent === true),
          used_seconds: Math.max(0, Number(r.voice && r.voice.used_seconds) || 0), active: !!(r.voice && r.voice.active === true),
          limit_seconds: deps.voice ? deps.voice.linkSeconds : 0,
        },
      });
    }
    if (!isText(body.id) || !UUID.test(body.id) || !isText(body.device) || !SECRET.test(body.device.trim())) return await enlaceInvalido();
    const id = body.id.toLowerCase();
    const deviceHash = await deps.sha256(body.device.trim());
    if (VOICE_ACTIONS.includes(action)) return await manejarVoz(action, body, id, deviceHash, req, enlaceInvalido);
    if (PHOTO_ACTIONS.includes(action)) return await manejarFoto(action, body, id, deviceHash, req, enlaceInvalido);
    let r;
    if (action === "contact") {
      const v = validateContact(body.contact, deps.now ? deps.now() : Date.now());
      if (!v.ok) return fail(400, v.message);
      r = await deps.rpc("smyl_interview_intake_contact", { p_id: id, p_device_hash: deviceHash, p_contact: v.contact });
      if (r && r.ok === true) {
        // Permiso opcional de seguimiento: solo un `true` exacto autoriza. Si falla, el contacto ya guardado no se pierde.
        try { await deps.rpc("smyl_interview_intake_followup", { p_id: id, p_device_hash: deviceHash, p_ok: body.followup === true }); } catch (e) { /* sin permiso de seguimiento */ }
      }
    } else if (action === "consent") {
      const v = validateNoticeConsent(body.notice_version, body.notice_sha256);
      if (!v.ok) return fail(400, v.message);
      r = await deps.rpc("smyl_interview_intake_consent", { p_id: id, p_device_hash: deviceHash, p_notice_version: v.version, p_notice_sha256: v.sha256 });
    } else {
      const nowIso = new Date(deps.now ? deps.now() : Date.now()).toISOString();
      const a = buildAnswers(body.answers, nowIso);
      if (!a.ok) return fail(a.status, a.message);
      // Si al final dijo que NO toma medicamentos (o «No sé»), se quitan en el servidor las fotos que haya subido, aunque la página no las
      // conozca (otra pestaña, borrador perdido): la clínica no debe recibir fotos que contradicen la respuesta.
      // Se decide con la respuesta CRUDA de la persona (igual que la página): «Sí» sin nombre escrito queda «pending» en el documento,
      // y justo ahí la foto de la caja es más útil.
      const medsYes = body.answers.medications_status === "yes";
      if (!medsYes && (await quitarFotos(deps, id, deviceHash)) === false) return await enlaceInvalido();
      r = await deps.rpc("smyl_interview_intake_submit", { p_id: id, p_device_hash: deviceHash, p_answers: a.history });
    }
    if (!r || r.ok !== true) return await enlaceInvalido();
    return reply(200, { ok: true });
  } catch (error) {
    return mapPublicError(error);
  }
}

// Quita todas las fotos activas de la entrevista. Si la migración de fotos aún no está aplicada (la función no existe), no hay fotos.
// Devuelve false si el enlace o el dispositivo no valen: el envío se corta ahí (un solo intento fallido, no dos).
async function quitarFotos(deps, id, deviceHash) {
  let list;
  try { list = await deps.rpc("smyl_interview_intake_photo_list_public", { p_id: id, p_device_hash: deviceHash }); }
  catch (e) { const c = codeOf(e); if (c === "PGRST202" || c === "42883") return true; throw e; }
  if (!list || list.ok !== true) return false;
  const photos = Array.isArray(list.photos) ? list.photos : [];
  for (const p of photos) {
    if (p && isText(p.id) && UUID.test(p.id)) await deps.rpc("smyl_interview_intake_photo_remove", { p_id: id, p_device_hash: deviceHash, p_photo: p.id.toLowerCase() });
  }
}

// ---- Foto de la caja o la receta de medicamentos (etapa 2b) ------------------------------------------------------------------
// La IA NO lee las fotos. El cliente siempre re-codifica con canvas (JPEG sin EXIF); aquí se revisa de nuevo y se rechaza lo que traiga EXIF.
// Devuelve { ok:true, bytes: Uint8Array } o { ok:false, message }.
export function decodeJpegBase64(image) {
  const bad = { ok: false, message: "La foto no es válida. Intente con otra." };
  if (!isText(image) || image.length < 8 || image.length > MAX_PHOTO_REQUEST_BYTES) return bad;
  if (image.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) return bad;
  let bin;
  try { bin = atob(image); } catch { return bad; }
  if (bin.length > MAX_PHOTO_BYTES) return { ok: false, message: "La foto es demasiado pesada. Intente con otra." };
  const n = bin.length;
  const bytes = new Uint8Array(n);
  for (let i = 0; i < n; i++) bytes[i] = bin.charCodeAt(i);
  if (n < 20 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff || bytes[n - 2] !== 0xff || bytes[n - 1] !== 0xd9) return { ok: false, message: "La foto debe ser una imagen JPEG." };
  // Recorre los segmentos hasta el inicio de la imagen (SOS) buscando APP1 con «Exif\0\0» (puede traer ubicación GPS).
  let i = 2;
  while (i + 3 < n) {
    if (bytes[i] !== 0xff) return bad;
    const marker = bytes[i + 1];
    if (marker === 0xff) { i += 1; continue; }
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { i += 2; continue; }
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (len < 2 || i + 2 + len > n) return bad;
    // APP1 (EXIF o XMP), APP13 (IPTC) y comentarios pueden traer datos ocultos como la ubicación; canvas no los genera.
    if (marker === 0xe1 || marker === 0xed || marker === 0xfe) {
      return { ok: false, message: "La foto trae datos ocultos (por ejemplo, la ubicación). Tómela de nuevo desde esta página." };
    }
    i += 2 + len;
  }
  return { ok: true, bytes };
}

async function manejarFoto(action, body, id, deviceHash, req, enlaceInvalido) {
  const deps = req.deps;
  if (action === "photo_list") {
    const r = await deps.rpc("smyl_interview_intake_photo_list_public", { p_id: id, p_device_hash: deviceHash });
    if (!r || r.ok !== true) return await enlaceInvalido();
    const photos = Array.isArray(r.photos) ? r.photos.filter((p) => p && isText(p.id) && UUID.test(p.id)).slice(0, 12).map((p) => ({ id: p.id })) : [];
    return reply(200, { ok: true, photos });
  }
  if (action === "photo_remove") {
    if (!isText(body.photo_id) || !UUID.test(body.photo_id)) return fail(400, "La foto no es válida.");
    const r = await deps.rpc("smyl_interview_intake_photo_remove", { p_id: id, p_device_hash: deviceHash, p_photo: body.photo_id.toLowerCase() });
    if (!r || r.ok !== true) return await enlaceInvalido();
    return reply(200, { ok: true });
  }
  // photo
  try {
    const allowed = await deps.rpc("camila_anon_rate_check", { p_ip: "smyl-intake-photo:" + (req.ip || "sin-ip"), p_limite: PHOTO_PER_HOUR_PER_IP, p_ventana_seg: RATE_WINDOW_SEC });
    if (allowed !== true) return fail(429, "Ya envió muchas fotos desde esta conexión. Intente de nuevo en un rato.");
  } catch { return fail(503, MSG_BUSY); }
  const d = decodeJpegBase64(body.image);
  if (!d.ok) return fail(400, d.message);
  const reserved = await deps.rpc("smyl_interview_intake_photo_reserve", { p_id: id, p_device_hash: deviceHash });
  if (!reserved || reserved.ok !== true || !isText(reserved.photo_id) || !isText(reserved.path)) return await enlaceInvalido();
  const undo = async () => {
    try { await deps.rpc("smyl_interview_intake_photo_remove", { p_id: id, p_device_hash: deviceHash, p_photo: reserved.photo_id }); } catch { /* mejor esfuerzo */ }
  };
  try { await deps.storePhoto(reserved.path, d.bytes); } catch { await undo(); return fail(500, MSG_PHOTO); }
  let up;
  try { up = await deps.rpc("smyl_interview_intake_photo_uploaded", { p_id: id, p_device_hash: deviceHash, p_photo: reserved.photo_id, p_bytes: d.bytes.length }); } catch { await undo(); return fail(500, MSG_PHOTO); }
  if (!up || up.ok !== true) { await undo(); return fail(500, MSG_PHOTO); }
  return reply(200, { ok: true, photo_id: reserved.photo_id });
}

// ---- Voz de MILA (fase 4) -------------------------------------------------------------------------------------------------------
// Los segundos que se cuentan y se cobran los calcula la BASE (inicio → fin, con tope); lo que reporte el celular solo se anota como
// «no verificable». Sin interruptor global (SMYL_INTAKE_VOICE_ENABLED=true) o sin clave de IA: 503 con mensaje genérico (el cliente usa el formulario).
async function manejarVoz(action, body, id, deviceHash, req, enlaceInvalido) {
  const deps = req.deps;
  const cfg = deps.voice;
  const nowMs = () => (deps.now ? deps.now() : Date.now());
  if (action === "voice_consent" || action === "realtime" || action === "tts" || action === "tts_screen") {
    if (!voiceAvailable(cfg)) return fail(503, MSG_VOICE_OFF);
  } else if (action === "realtime_finish" || action === "realtime_suspend") {
    if (!cfg || !cfg.apiKey) return fail(503, MSG_VOICE_OFF);
  }
  const lim = { p_link_seconds: cfg ? cfg.linkSeconds : 900 };

  if (action === "voice_consent") {
    const r = await deps.rpc("smyl_interview_intake_voice_consent", { p_id: id, p_device_hash: deviceHash, p_version: VOICE_CONSENT_VERSION });
    if (!r || r.ok !== true) return await enlaceInvalido();
    return reply(200, { ok: true });
  }

  // Voz de ElevenLabs para UNA frase de MILA. Solo con conversación abierta, consentida y con proveedor elevenlabs (lo decide la base).
  // Los topes por hora de ESTA entrevista (claveUso "ii:<id>"), diario/mensual por clínica y el cobro de créditos los aplica deps.tts (generarVoz) y fallan cerrado.
  // ¿El enlace lo creó una cuenta de prueba (SMYL_INTAKE_VOICE_UNLIMITED_EMAILS)? La base compara el correo de quien lo creó; si no se
  // puede saber, NO está exento (los límites siguen).
  const exentoDePruebas = async () => {
    if (!cfg || !Array.isArray(cfg.unlimitedEmails) || cfg.unlimitedEmails.length === 0) return false;
    try { return (await deps.rpc("smyl_interview_intake_voice_exempt", { p_id: id, p_device_hash: deviceHash, p_emails: cfg.unlimitedEmails })) === true; }
    catch { return false; }
  };

  if (action === "tts") {
    const texto = limpiarTextoVoz(typeof body.text === "string" ? body.text : "");
    if (!texto) return fail(400, "No hay texto para decir.");
    const c = await deps.rpc("smyl_interview_intake_voice_tts_check", { p_id: id, p_device_hash: deviceHash, ...lim });
    if (c && c.ok === false && c.reason === "tts_not_active") return reply(409, { ok: false, error: "La voz de MILA no está activa en esta conversación.", code: "tts_not_active" });
    if (!c || c.ok !== true || !c.tenant_id) return await enlaceInvalido();
    if (!deps.tts) return fail(503, MSG_VOICE_OFF);
    // Tope diario propio de las entrevistas iniciales (por clínica, solo peticiones «ii:»); si no se puede contar, no se habla (falla cerrado).
    if (deps.ttsUsageToday) {
      let usadas;
      try { usadas = Number(await deps.ttsUsageToday(c.tenant_id)); } catch { return fail(503, MSG_VOICE_OFF); }
      if (!Number.isFinite(usadas)) return fail(503, MSG_VOICE_OFF);
      if (usadas >= cfg.ttsIntakeDaily && !(await exentoDePruebas())) return reply(429, { ok: false, error: "Se alcanzó el límite diario de voz de MILA. Sigo respondiendo por texto.", code: "tts_quota" });
    }
    const contexto = contextoVoz(body.prev, body.next);
    const resp = await deps.tts({ tenantId: c.tenant_id, texto, claveUso: `ii:${id}`, ...(contexto ? { contexto } : {}) });
    return { status: resp.status, body: null, passthrough: resp };
  }

  // Voz de ElevenLabs para «Escuchar» una PANTALLA de la página (no es una frase de la conversación). No exige conversación abierta.
  // Privacidad: las pantallas solo muestran textos fijos de la página y mensajes del sistema, sin datos del paciente; el texto del
  // formulario escrito nunca se manda. La única excepción es «v-review» (lo que MILA entendió de su salud): ahí se exige que la persona
  // haya dado el consentimiento de voz en esta entrevista; si no, 409 y el cliente lee con la voz local del navegador.
  // Clave de uso distinta («ii:<id>:p») para no gastar el tope por hora de la conversación; cuenta igual en el tope diario («ii:%») y por clínica.
  if (action === "tts_screen") {
    const texto = limpiarTextoVoz(typeof body.text === "string" ? body.text : "");
    if (!texto) return fail(400, "No hay texto para decir.");
    if (typeof body.screen !== "string" || !SCREEN_IDS.includes(body.screen)) return fail(400, "Los datos enviados no son válidos.");
    // Solo si el operador eligió ElevenLabs como voz de MILA (MILA_REALTIME_VOICE_PROVIDER): con otro proveedor no se manda texto a ElevenLabs.
    if (!cfg.elevenlabs) return reply(503, { ok: false, error: MSG_VOICE_OFF, code: "tts_not_configured" });
    const c = await deps.rpc("smyl_interview_intake_screen_tts_check", { p_id: id, p_device_hash: deviceHash });
    if (!c || c.ok !== true || !c.tenant_id) return await enlaceInvalido();
    if (body.screen === "v-review" && c.voice_consent !== true) return reply(409, { ok: false, error: "La voz de MILA no está activa en esta conversación.", code: "tts_not_active" });
    if (!deps.tts) return fail(503, MSG_VOICE_OFF);
    if (deps.ttsUsageToday) {
      let usadas;
      try { usadas = Number(await deps.ttsUsageToday(c.tenant_id)); } catch { return fail(503, MSG_VOICE_OFF); }
      if (!Number.isFinite(usadas)) return fail(503, MSG_VOICE_OFF);
      if (usadas >= cfg.ttsIntakeDaily && !(await exentoDePruebas())) return reply(429, { ok: false, error: "Se alcanzó el límite diario de voz de MILA. Sigo respondiendo por texto.", code: "tts_quota" });
    }
    const contexto = contextoVoz(body.prev, body.next);
    const resp = await deps.tts({ tenantId: c.tenant_id, texto, claveUso: `ii:${id}:p`, usuarioHora: cfg.ttsScreenHourly, ...(contexto ? { contexto } : {}) });
    return { status: resp.status, body: null, passthrough: resp };
  }

  if (action === "realtime_turn") {
    const text = cleanText(body.text, MAX_TURN_CHARS);
    if (!text) return reply(200, { ok: true });
    const r = await deps.rpc("smyl_interview_intake_voice_turn", { p_id: id, p_device_hash: deviceHash, p_role: body.role === "mila" ? "MILA" : "Paciente", p_text: text });
    if (r && r.ok === false && r.reason === "no_voice") return fail(409, "No hay una conversación con MILA abierta.");
    if (!r || r.ok !== true) return await enlaceInvalido();
    return reply(200, { ok: true });
  }

  if (action === "realtime_alert") {
    const tipo = ALERT_TYPES.includes(body.tipo) ? body.tipo : "otra";
    const r = await deps.rpc("smyl_interview_intake_voice_alert", { p_id: id, p_device_hash: deviceHash, p_tipo: tipo, p_detalle: cleanText(body.detalle, MAX_ALERT_CHARS) });
    if (r && r.ok === false && r.reason === "no_voice") return fail(409, "No hay una conversación con MILA abierta.");
    if (!r || r.ok !== true) return await enlaceInvalido();
    return reply(200, { ok: true });
  }

  // Cobro (idempotente por conversación: la clave incluye el inicio que fijó la base). Nunca bloquea al paciente: si falla, se anota.
  const charge = async (tenantId, startedMs, seconds, usage, abandoned, context) => {
    const key = `smyl-intake-voice:${id}:${startedMs}`;
    const tokens = { input_tokens: tokenCount(usage && usage.input_tokens), output_tokens: tokenCount(usage && usage.output_tokens) };
    let accepted = true;
    try {
      if (deps.consume) {
        accepted = await deps.consume({
          tenantId, key, seconds, model: cfg.realtimeModel,
          metadata: {
            context: context || (abandoned ? "smyl_intake_voice_abandoned" : "smyl_intake_voice"), extract_model: cfg.extractModel,
            token_usage: { ...tokens, total_tokens: tokens.input_tokens + tokens.output_tokens, usage_source: "client_reported_unverified" },
          },
        });
      }
      if (deps.logUsage) await deps.logUsage({ tenantId, requestId: key, model: cfg.realtimeModel, seconds, usage: tokens, outcome: "ok" });
    } catch { accepted = true; }
    return accepted !== false;
  };
  // Libera una conversación abierta que no llegó a conectar (sin cobro). Si se estaba retomando, se SUSPENDE para no perder lo ya dicho.
  const release = async (keepText) => {
    try {
      if (keepText) await deps.rpc("smyl_interview_intake_voice_suspend", { p_id: id, p_device_hash: deviceHash, ...lim, p_started_at: null });
      else await deps.rpc("smyl_interview_intake_voice_end", { p_id: id, p_device_hash: deviceHash, ...lim });
    } catch { /* se cierra sola al vencer */ }
  };

  // realtime_suspend: la conexión se cortó; se cierra la conversación SIN enviar y se conserva el texto para retomarla.
  if (action === "realtime_suspend") {
    const startedAt = typeof body.started_at === "string" && body.started_at.length <= 40 ? body.started_at : null;
    const r = await deps.rpc("smyl_interview_intake_voice_suspend", { p_id: id, p_device_hash: deviceHash, ...lim, p_started_at: startedAt });
    if (r && r.ok === false && r.reason === "no_voice") return fail(409, "No hay una conversación con MILA abierta.");
    if (!r || r.ok !== true) return await enlaceInvalido();
    const reported = body.usage && typeof body.usage === "object" && !Array.isArray(body.usage) ? body.usage : {};
    await charge(r.tenant_id, r.started_ms, Math.max(1, Number(r.seconds) || 1), reported, false, "smyl_intake_voice_suspended");
    return reply(200, { ok: true, suspended: true });
  }

  if (action === "realtime") {
    const sdp = body.sdp;
    if (!isText(sdp) || sdp.length < 20 || sdp.length > MAX_SDP_CHARS || !/^v=0/.test(sdp)) return fail(400, "No se pudo iniciar el audio. Revise el permiso del micrófono e intente de nuevo.");
    const exento = await exentoDePruebas();
    // Límite por IP de conversaciones nuevas; si no se puede verificar, se rechaza (falla cerrado). No aplica a enlaces de cuentas de prueba.
    if (!exento) {
      try {
        const allowed = await deps.rpc("camila_anon_rate_check", { p_ip: "smyl-intake-voice:" + (req.ip || "sin-ip"), p_limite: REALTIME_PER_HOUR_PER_IP, p_ventana_seg: RATE_WINDOW_SEC });
        if (allowed !== true) return fail(429, "Hay demasiados intentos de conversación desde esta conexión. Intente de nuevo en un rato o use el formulario.");
      } catch { return fail(503, MSG_BUSY); }
    }
    const s = await deps.rpc("smyl_interview_intake_voice_start", { p_id: id, p_device_hash: deviceHash, ...lim, p_daily_seconds: exento ? 86400 : cfg.dailySeconds, p_resume: body.resume === true });
    if (s && s.suspended && s.suspended.started_ms && Number(s.suspended.seconds) > 0) await charge(s.suspended.tenant_id, s.suspended.started_ms, Number(s.suspended.seconds) || 0, null, false, "smyl_intake_voice_suspended");
    if (s && s.abandoned && s.abandoned.started_ms && Number(s.abandoned.seconds) > 0) await charge(s.abandoned.tenant_id, s.abandoned.started_ms, Number(s.abandoned.seconds) || 0, null, true);
    if (!s || s.ok !== true) {
      const reason = s && s.reason;
      if (reason === "consent_required") return fail(409, "Antes de hablar con MILA necesitamos su aviso de privacidad y su autorización para la conversación de voz.");
      if (reason === "voice_busy") return fail(409, "Estamos registrando su conversación. Espere un momento.");
      if (reason === "voice_open") return fail(409, "Ya hay una conversación con MILA abierta en este enlace.");
      if (reason === "link_limit") return fail(409, "Ya usó el tiempo de la conversación con MILA. Puede completar lo que falte con el formulario.");
      if (reason === "daily_limit") return fail(503, "Por hoy ya no queda tiempo para conversar con MILA en esta clínica. Puede contestar con el formulario.");
      return await enlaceInvalido();
    }
    const resumeText = typeof s.resume_transcript === "string" ? s.resume_transcript : "";
    if (cfg.consumablesEnforced && deps.walletBalance) {
      let balance = 0;
      try { balance = Number(await deps.walletBalance(s.tenant_id)) || 0; } catch { balance = 0; }
      if (balance < 120) { await release(resumeText !== ""); return fail(503, MSG_VOICE_OFF); }
    }
    // Proveedor de la voz: ElevenLabs solo si está elegido y configurado (OpenAI responde con texto); si no, voz de OpenAI. Queda anotado en la base.
    const wantEleven = cfg.elevenlabs === true;
    try { await deps.rpc("smyl_interview_intake_voice_provider", { p_id: id, p_device_hash: deviceHash, p_provider: wantEleven ? "elevenlabs" : "openai" }); }
    catch { await release(resumeText !== ""); return fail(500, MSG_BUSY); }
    // Sexo y edad (calculada en la base) solo deciden si MILA pregunta por embarazo; si no se pueden leer, la conversación sigue sin perfil.
    let perfil = null;
    try {
      const pr = await deps.rpc("smyl_interview_intake_voice_profile", { p_id: id, p_device_hash: deviceHash });
      if (pr && pr.ok === true) perfil = { sexo: pr.sexo, edad: pr.edad };
    } catch { perfil = null; }
    let call;
    try { call = await openRealtimeCall(deps.fetch, cfg, sdp, buildVoiceInstructions(s.first_name, resumeText, perfil, !s.first_name, cleanInformant(body.informant)), wantEleven); } catch { call = null; }
    if (!call || !call.ok || !call.answer) { await release(resumeText !== ""); return fail(502, "No se pudo abrir la conversación de voz. Puede contestar con el formulario."); }
    const voice = wantEleven && call.textOnly ? "elevenlabs" : "openai";
    if (wantEleven && voice === "openai") { try { await deps.rpc("smyl_interview_intake_voice_provider", { p_id: id, p_device_hash: deviceHash, p_provider: "openai" }); } catch { /* sin voz de ElevenLabs de todos modos: la sesión habla con OpenAI */ } }
    return reply(200, { ok: true, answer_sdp: call.answer, started_at: s.started_at, remaining_seconds: Number(s.remaining_seconds) || 0, turn_control: "client", voice });
  }

  // realtime_confirm: la persona revisó el resumen y lo envía a la clínica, con una nota opcional. Sin cobro ni IA.
  if (action === "realtime_confirm") {
    const correction = body.correction === undefined || body.correction === null ? "" : body.correction;
    if (!isText(correction)) return fail(400, "La nota no es válida.");
    if (correction.length > 4000) return fail(400, "La nota es demasiado larga.");
    // Cambios a la lista de enfermedades al revisar (casillas): el servidor solo guarda una nota, así que viajan como una línea
    // legible que la clínica aplica al pre-llenado. Nada llega a la historia hasta que el equipo la revisa y la guarda.
    let correctionOut = correction;
    const ce = body.conditions;
    if (ce !== undefined && ce !== null) {
      if (typeof ce !== "object" || Array.isArray(ce) || !["removed", "added"].every((k) => ce[k] === undefined || (Array.isArray(ce[k]) && ce[k].length <= 20 && ce[k].every((x) => typeof x === "string" && x.length <= 200)))) return fail(400, "Las enfermedades marcadas no son válidas.");
      const line = conditionEditsNote({ removed: ce.removed, added: ce.added });
      if (line) correctionOut = correction.trim() ? `${line} Nota: ${correction.trim()}` : line;
      if (correctionOut.length > 1000) return fail(400, "La nota es demasiado larga.");
    }
    const r = await deps.rpc("smyl_interview_intake_voice_confirm", { p_id: id, p_device_hash: deviceHash, p_correction: correctionOut });
    if (r && r.ok === false && r.reason === "no_review") return fail(409, MSG_NO_REVIEW);
    if (r && r.ok === false && r.reason === "voice_open") return fail(409, "Tiene una conversación con MILA abierta. Termínela o espere unos minutos y vuelva a abrir su enlace.");
    if (!r || r.ok !== true) return await enlaceInvalido();
    return reply(200, { ok: true, submitted: true });
  }

  // realtime_finish: cierra (la base calcula los segundos), cobra, interpreta y guarda; si la IA falla, el enlace sigue abierto para el formulario.
  // Sin datos de contacto confirmados no se cierra ni se interpreta (no se paga a OpenAI por una conversación que no se puede guardar).
  const pf = await deps.rpc("smyl_interview_intake_voice_profile", { p_id: id, p_device_hash: deviceHash });
  if (pf && pf.ok === true && pf.has_contact === false) return fail(409, "Antes de terminar, confirme sus datos en la pantalla.");
  const e = await deps.rpc("smyl_interview_intake_voice_end", { p_id: id, p_device_hash: deviceHash, ...lim });
  if (e && e.ok === false && e.reason === "no_voice") return fail(409, "No hay una conversación con MILA en curso.");
  if (!e || e.ok !== true) return await enlaceInvalido();
  // Otra llamada ya está interpretando esta conversación: no se interpreta dos veces ni se cobra otra vez.
  if (e.busy === true) return fail(409, "Estamos registrando su conversación. Espere un momento.");
  const seconds = Math.max(1, Number(e.seconds) || 1);
  const reported = body.usage && typeof body.usage === "object" && !Array.isArray(body.usage) ? body.usage : {};
  if (!e.already) await charge(e.tenant_id, e.started_ms, seconds, reported, false);
  const transcript = String(e.transcript || "");
  let history = null;
  // Quién contestó (si no fue la persona paciente): dato descriptivo; si no es válido se ignora, nunca falla la solicitud.
  const informant = cleanInformant(body.informant);
  // Solo se interpreta si la PERSONA dijo algo (no basta con que haya hablado MILA).
  if (Number(e.patient_chars) >= MIN_PATIENT_CHARS) {
    try {
      // Hasta 2 intentos; cada fallo deja en el registro SOLO un código corto (nunca la transcripción ni datos de la persona).
      const out = await interpretWithRetry(deps.fetch, cfg, transcript, { now: nowMs, informant, onFail: (n, reason) => { if (deps.logError) deps.logError("interpretación", `intento ${n}: ${reason}`); } });
      history = { ...out.history, updated_at: new Date(nowMs()).toISOString() };
      if (deps.logUsage) { try { await deps.logUsage({ tenantId: e.tenant_id, requestId: `smyl-intake-voice:${id}:${e.started_ms}-int`, model: cfg.extractModel, seconds: 0, usage: out.usage, outcome: "ok" }); } catch { /* solo medición */ } }
    } catch (err) {
      history = null;
      if (deps.logError) deps.logError("interpretación", `sin resumen tras ${(err && err.reasons ? err.reasons.length : 1)} intento(s): ${(err && err.reason) || "error"}`);
    }
  } else if (deps.logError && transcript) {
    deps.logError("interpretación", `no se interpretó: la persona dijo ${Number(e.patient_chars) || 0} caracteres (mínimo ${MIN_PATIENT_CHARS})`);
  }
  // La persona eligió enviar sin la etapa 2: se marca en el borrador. Solo el valor exacto; cualquier otro se ignora.
  if (body.stage2 === "skipped" && history) history.stage2 = "skipped";
  if (informant && history && history.document && typeof history.document === "object") history.document.informant = informant;
  // Con `review: true` (estricto) no se envía: se guarda un borrador y la persona lo revisa y lo envía con realtime_confirm.
  if (body.review === true) {
    // Reintento de un cierre cuya respuesta se perdió: la conversación ya terminó y su resumen ya está guardado; se devuelve el mismo.
    if (e.already === true && !history && !String(e.transcript || "")) {
      let g = null;
      try { g = await deps.rpc("smyl_interview_intake_voice_review_get", { p_id: id, p_device_hash: deviceHash }); } catch { g = null; }
      if (g && g.ok === true && g.review && typeof g.review === "object") return reply(200, { ok: true, review: { sections: reviewSections(g.review) }, seconds });
    }
    const w = await deps.rpc("smyl_interview_intake_voice_review", { p_id: id, p_device_hash: deviceHash, p_history: history });
    if (w && w.ok === false && w.reason === "no_voice") return fail(409, "No hay una conversación con MILA en curso.");
    if (!w || w.ok !== true) return await enlaceInvalido();
    if (w.reviewing !== true) {
      if (deps.logError) deps.logError("interpretación", history ? "la base no guardó el resumen: ninguna respuesta útil" : "sin resumen: se abre el formulario");
      return reply(502, { ok: false, fallback: "form", submitted: false, error: MSG_VOICE_FALLBACK });
    }
    return reply(200, { ok: true, review: { sections: reviewSections(history) }, seconds });
  }
  const f = await deps.rpc("smyl_interview_intake_voice_finish", { p_id: id, p_device_hash: deviceHash, p_history: history });
  if (f && f.ok === false && f.reason === "no_voice") return fail(409, "No hay una conversación con MILA en curso.");
  if (!f || f.ok !== true) return await enlaceInvalido();
  if (f.submitted !== true) return reply(502, { ok: false, fallback: "form", submitted: false, error: MSG_VOICE_FALLBACK });
  return reply(200, { ok: true, submitted: true, seconds });
}
