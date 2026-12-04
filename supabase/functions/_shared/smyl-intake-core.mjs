// SMYL · Entrevista inicial SIN paciente (fase 1): núcleo puro (sin Deno ni red) de la Edge Function `smyl-intake-interview`.
// Dos mundos en una sola función:
//   · Clínica (sesión de usuario; la autentica deps.authenticate): create / list / revoke. El permiso y el alcance por sucursal
//     se vuelven a validar en Postgres (RPC con la sesión de la persona), nunca por lo que diga el navegador.
//   · Público (sin sesión; capacidad = token del enlace y luego secreto de dispositivo): pair / contact / consent / submit.
// Protecciones: límite por IP ANTES de leer el cuerpo (falla cerrado), tope de bytes, lista blanca de acciones y campos, intentos de
// token inválido limitados, respuestas genéricas (no revelan si un enlace existe) y nunca se devuelve token/hash/dispositivo ajeno.
// (Parámetros sin desestructurar: el empaquetador anota tipos.)
import { validateLead } from "./smyl-platform-core.mjs";
import { buildFromForm } from "./mila-interview-contract.mjs";

export const MAX_INTAKE_BYTES = 64 * 1024;
export const MAX_ANSWERS_CHARS = 30000;
export const RATE_LIMIT_PER_HOUR = 240; // por IP; una clínica comparte conexión entre varias personas
export const BAD_TOKEN_LIMIT_PER_HOUR = 10; // intentos de enlace inválido por IP
export const RATE_WINDOW_SEC = 3600;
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

const MSG_LINK = "Este enlace ya no es válido. Pide a tu clínica que te envíe uno nuevo.";
const MSG_BUSY = "No pudimos procesar tu solicitud en este momento. Intenta de nuevo en unos minutos.";

const reply = (status, body) => ({ status, body });
const fail = (status, error) => reply(status, { ok: false, error });
const codeOf = (error) => String((error && error.code) || "");

// Clínica: errores de base de datos → texto fijo en español (nunca el mensaje crudo de Postgres).
function mapClinicError(error, action) {
  const code = codeOf(error);
  if (code === "42501") return fail(403, "No tienes permiso o acceso a esa sucursal para esta acción.");
  if (code === "P0002") return fail(404, "La entrevista no existe o no tienes acceso.");
  if (code === "54000") return fail(409, "Hay demasiadas entrevistas pendientes. Revisa o revoca algunas antes de crear otra.");
  if (code === "23514") return fail(409, action === "revoke" ? "Esta entrevista ya fue enviada; revísala en la bandeja." : "La acción no se puede realizar con el estado actual.");
  if (code === "22023") return fail(400, action === "create" ? "No se pudo crear el enlace. Elige la sucursal e intenta de nuevo." : "Los datos enviados no son válidos.");
  return fail(500, "No pudimos completar la acción. Intenta de nuevo en unos minutos.");
}

// Público: igual, sin detalles internos.
function mapPublicError(error) {
  const code = codeOf(error);
  if (code === "23514") return fail(409, "Faltan tus datos o aceptar el aviso de privacidad.");
  if (code === "22023") return fail(400, "No pudimos validar tus datos. Revísalos e intenta de nuevo.");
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
    if (!isText(raw)) return { ok: false, message: "Revisa tus datos: todos deben ser texto." };
    v[key] = raw.trim();
  }
  if (v.nombre.length < 1) return { ok: false, message: "Escribe tu nombre." };
  if (v.nombre.length > 150) return { ok: false, message: "El nombre admite hasta 150 caracteres." };
  if (v.apellido.length > 150) return { ok: false, message: "El apellido admite hasta 150 caracteres." };
  if (!v.telefono && !v.email) return { ok: false, message: "Déjanos un teléfono o un correo." };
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
  if (!isText(versionRaw) || !NOTICE_VERSIONS.includes(versionRaw.trim())) return { ok: false, message: "La versión del aviso de privacidad no es válida. Recarga la página e intenta de nuevo." };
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
  // Límite por IP ANTES de leer nada más; si no se puede verificar, se rechaza (falla cerrado).
  try {
    const allowed = await deps.rpc("camila_anon_rate_check", { p_ip: "smyl-intake:" + (req.ip || "sin-ip"), p_limite: RATE_LIMIT_PER_HOUR, p_ventana_seg: RATE_WINDOW_SEC });
    if (allowed !== true) return fail(429, "Hay demasiadas solicitudes desde esta conexión. Intenta de nuevo en un rato.");
  } catch {
    return fail(503, MSG_BUSY);
  }
  let raw;
  try { raw = await req.readBody(); } catch (error) { return error && error.tooLarge ? fail(413, "La solicitud es demasiado grande.") : fail(400, "No se pudo leer la solicitud."); }
  if (typeof raw !== "string" || new TextEncoder().encode(raw).length > MAX_INTAKE_BYTES) return fail(413, "La solicitud es demasiado grande.");
  let body;
  try { body = JSON.parse(raw); } catch { return fail(400, "Los datos enviados no son válidos."); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return fail(400, "Los datos enviados no son válidos.");
  const action = body.action;
  if (CLINIC_ACTIONS.includes(action)) return manejarClinica(action, body, deps);
  if (PUBLIC_ACTIONS.includes(action)) return manejarPublico(action, body, req);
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
      if (allowed !== true) return fail(429, "Demasiados intentos con enlaces no válidos. Intenta de nuevo más tarde.");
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
      return reply(200, {
        ok: true, id: r.id, device, clinic_name: r.clinic_name || "", branch_name: r.branch_name || "", status: r.status, expires_at: r.expires_at,
        notice_version: NOTICE_VERSION_VIGENTE, contact: r.contact && typeof r.contact === "object" ? r.contact : null, consent: r.consent === true,
      });
    }
    if (!isText(body.id) || !UUID.test(body.id) || !isText(body.device) || !SECRET.test(body.device.trim())) return await enlaceInvalido();
    const id = body.id.toLowerCase();
    const deviceHash = await deps.sha256(body.device.trim());
    let r;
    if (action === "contact") {
      const v = validateContact(body.contact, deps.now ? deps.now() : Date.now());
      if (!v.ok) return fail(400, v.message);
      r = await deps.rpc("smyl_interview_intake_contact", { p_id: id, p_device_hash: deviceHash, p_contact: v.contact });
    } else if (action === "consent") {
      const v = validateNoticeConsent(body.notice_version, body.notice_sha256);
      if (!v.ok) return fail(400, v.message);
      r = await deps.rpc("smyl_interview_intake_consent", { p_id: id, p_device_hash: deviceHash, p_notice_version: v.version, p_notice_sha256: v.sha256 });
    } else {
      const nowIso = new Date(deps.now ? deps.now() : Date.now()).toISOString();
      const a = buildAnswers(body.answers, nowIso);
      if (!a.ok) return fail(a.status, a.message);
      r = await deps.rpc("smyl_interview_intake_submit", { p_id: id, p_device_hash: deviceHash, p_answers: a.history });
    }
    if (!r || r.ok !== true) return await enlaceInvalido();
    return reply(200, { ok: true });
  } catch (error) {
    return mapPublicError(error);
  }
}
