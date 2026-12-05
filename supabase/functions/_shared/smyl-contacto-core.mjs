// SMYL · Formulario público «Pide una demo»: núcleo puro (sin Deno ni red) de la Edge Function `smyl-contacto`.
// Es PÚBLICA (la llama el navegador de cualquier visitante del sitio). Por eso: lista blanca estricta de campos, honeypot,
// tope de bytes, límite por IP que falla cerrado, y respuestas genéricas (no revela si un correo ya existe ni detalles internos).
// El prospecto siempre entra con origen «sitio», etapa «nuevo» y sin clínica vinculada; el cliente nunca decide esos valores.
// (Parámetros sin desestructurar: el empaquetador anota tipos.)
import { validateLead } from "./smyl-platform-core.mjs";

export const MAX_CONTACTO_BYTES = 8 * 1024;
export const RATE_LIMIT_PER_HOUR = 5;
export const RATE_WINDOW_SEC = 3600;
export const MAX_MENSAJE = 800;
export const MENSAJE_PREFIJO = "Mensaje del sitio: ";
export const SIGUIENTE_ACCION = "Contactar al prospecto";
export const ACTOR = "sitio web";
const TEXTOS = ["nombre", "clinica", "telefono", "email", "ciudad", "mensaje", "website"];

const reply = (status, body) => ({ status, body });
const fail = (status, error) => reply(status, { ok: false, error });
const OK = () => reply(200, { ok: true });

// Devuelve { ok:true, lead } (solo campos de la lista blanca, más los fijos) o { ok:false, message }.
export function validateContacto(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, message: "Los datos enviados no son válidos." };
  const v = {};
  for (const key of TEXTOS) {
    const raw = input[key];
    if (raw === undefined || raw === null) { v[key] = ""; continue; }
    if (typeof raw !== "string") return { ok: false, message: "Revisa los datos del formulario: todos deben ser texto." };
    v[key] = raw.trim();
  }
  if (!v.nombre) return { ok: false, message: "Escribe tu nombre." };
  if (!v.telefono && !v.email) return { ok: false, message: "Déjanos un teléfono o un correo para contactarte." };
  if (v.mensaje.length > MAX_MENSAJE) return { ok: false, message: `El mensaje admite hasta ${MAX_MENSAJE} caracteres.` };
  const candidate = {
    nombre: v.nombre, clinica: v.clinica, telefono: v.telefono, email: v.email, ciudad: v.ciudad,
    origen: "sitio", etapa: "nuevo", siguiente_accion: SIGUIENTE_ACCION,
    notas: v.mensaje ? MENSAJE_PREFIJO + v.mensaje : "",
  };
  const r = validateLead(candidate);
  if (!r.ok) return { ok: false, message: r.message };
  return { ok: true, lead: r.lead };
}

// req: { method, ip, readBody() → Promise<string> (lanza { tooLarge:true } al pasar el tope), deps: { rpc(name, args) → Promise<data> } }
export async function manejarContacto(req) {
  if (req.method !== "POST") return fail(405, "Método no permitido.");
  const rpc = req.deps.rpc;
  // Límite por IP ANTES de leer nada más; si no se puede verificar, se rechaza (falla cerrado).
  try {
    const allowed = await rpc("camila_anon_rate_check", { p_ip: "smyl-contacto:" + (req.ip || "sin-ip"), p_limite: RATE_LIMIT_PER_HOUR, p_ventana_seg: RATE_WINDOW_SEC });
    if (allowed !== true) return fail(429, "Has enviado varias solicitudes seguidas. Intenta de nuevo en un rato o escríbenos por correo.");
  } catch {
    return fail(503, "No pudimos recibir tu solicitud en este momento. Intenta de nuevo en unos minutos o escríbenos por correo.");
  }
  let raw;
  try { raw = await req.readBody(); } catch (error) { return error && error.tooLarge ? fail(413, "El mensaje es demasiado largo.") : fail(400, "No se pudo leer la solicitud."); }
  if (typeof raw !== "string" || new TextEncoder().encode(raw).length > MAX_CONTACTO_BYTES) return fail(413, "El mensaje es demasiado largo.");
  let body;
  try { body = JSON.parse(raw); } catch { return fail(400, "Los datos enviados no son válidos."); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return fail(400, "Los datos enviados no son válidos.");
  // Honeypot: un humano no ve este campo. Se responde igual que si todo saliera bien, sin guardar nada.
  if (typeof body.website === "string" ? body.website.trim() !== "" : (body.website !== undefined && body.website !== null && body.website !== "")) return OK();
  const v = validateContacto(body);
  if (!v.ok) return fail(400, v.message);
  try {
    await rpc("smyl_platform_lead_save", { p_lead: v.lead, p_actor: ACTOR });
    return OK();
  } catch (error) {
    // Correo ya registrado como prospecto vivo: se responde igual (no se revela si existe).
    if (error && String(error.code || "") === "23505") return OK();
    if (error && ["22023", "23514", "22P02", "22001", "23502"].includes(String(error.code || ""))) return fail(400, "No pudimos validar tus datos. Revísalos e intenta de nuevo.");
    return fail(500, "No pudimos recibir tu solicitud. Intenta de nuevo en unos minutos o escríbenos por correo.");
  }
}
