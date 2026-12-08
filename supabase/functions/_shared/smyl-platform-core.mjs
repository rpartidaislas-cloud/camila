// SMYL · Consola de la plataforma: núcleo puro (sin Deno ni red) de la Edge Function `smyl-platform`.
// Contrato: docs/SMYL_PLATFORM_CONSOLE_CONTRACT.md. Lo llama SOLO el servidor de LANA con un secreto compartido; nunca el navegador.
// Nunca devuelve datos de pacientes, contenido clínico, chats, secretos ni configuración: solo la clínica como cliente y conteos.
// (Parámetros sin desestructurar: el empaquetador anota tipos.)
import { resolverPlan, PLAN_KEYS } from "./openpay-plans.mjs";
import { SENTINELAS } from "./migration-sentinels.mjs";

export const CONTRACT_VERSION = 1;
export const MAX_BODY_BYTES = 32 * 1024;
export const RENEWS_SOON_DAYS = 5;
export const MIN_SECRET_LENGTH = 32;
export const LEAD_ETAPAS = ["nuevo", "contactado", "demo", "prueba", "convertido", "descartado"];
export const LEAD_ORIGENES = ["sitio", "whatsapp", "referido", "registro", "otro"];
export const LEAD_FIELDS = ["nombre", "clinica", "telefono", "email", "ciudad", "origen", "etapa", "siguiente_accion", "demo_at", "notas", "tenant_id"];
const LEAD_LIMITS = { nombre: 120, clinica: 160, telefono: 30, email: 200, ciudad: 120, siguiente_accion: 300, notas: 2000 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DAY = 86400000;
export const MAX_EXPIRY_DAYS = 400;
export const MAX_STORAGE_GB = 10240;
export const MAX_NOTE_LENGTH = 2000;
export const MAX_ERRORS_DAYS = 30;
export const DEFAULT_ERRORS_DAYS = 7;
export const HEALTH_NOTE = "Solo se comprueban las migraciones con sentinel registrado; las demás no se pueden verificar desde aquí.";

// Secretos y credenciales de las Edge Functions (lista estática; solo se informa si están configurados, nunca su valor).
// Regla: credenciales de proveedores y secretos propios (claves API, tokens, contraseñas, cifrado —incluida la llave anterior
// SMYL_LANA_ENCRYPTION_KEY_PREVIOUS—, webhooks, crons).
// Excluidos: SUPABASE_*/SB_* (los pone la plataforma), límites (*_LIMIT, *_CAP, *_ATTEMPTS, *_TIMEOUT_MS), modelos, voces y banderas
// (*_MODEL, *_ENABLED, *_ENFORCED, *_REQUIRE_*), URLs y hosts permitidos (APP_URL, *_URL, *_HOSTS), versiones y precios de planes.
export const PLATFORM_SECRETS = [
  { name: "SMYL_PLATFORM_ADMIN_SECRET", area: "consola" },
  { name: "OPENAI_API_KEY", area: "ia" },
  { name: "ANTHROPIC_API_KEY", area: "ia" },
  { name: "CLAUDE_API_KEY", area: "ia" },
  { name: "GEMINI_API_KEY", area: "ia" },
  { name: "ELEVENLABS_API_KEY", area: "voz" },
  { name: "TURNSTILE_SECRET_KEY", area: "seguridad" },
  { name: "OPENPAY_MERCHANT_ID", area: "cobro" },
  { name: "OPENPAY_PRIVATE_KEY", area: "cobro" },
  { name: "OPENPAY_PUBLIC_KEY", area: "cobro" },
  { name: "OPENPAY_WEBHOOK_USER", area: "cobro" },
  { name: "OPENPAY_WEBHOOK_PASSWORD", area: "cobro" },
  { name: "STRIPE_SECRET_KEY", area: "cobro" },
  { name: "STRIPE_WEBHOOK_SECRET", area: "cobro" },
  { name: "STRIPE_CONSUMABLES_WEBHOOK_SECRET", area: "cobro" },
  { name: "FACTURAPI_USER_KEY", area: "facturacion" },
  { name: "FACTURAPI_ENCRYPTION_KEY", area: "facturacion" },
  { name: "BANXICO_TOKEN", area: "tipo_de_cambio" },
  { name: "SMYL_FX_CRON_SECRET", area: "tipo_de_cambio" },
  { name: "SMYL_REMINDERS_CRON_SECRET", area: "recordatorios" },
  { name: "GOOGLE_CALENDAR_CLIENT_ID", area: "calendario" },
  { name: "GOOGLE_CALENDAR_CLIENT_SECRET", area: "calendario" },
  { name: "GOOGLE_CALENDAR_SYNC_SECRET", area: "calendario" },
  { name: "GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY", area: "calendario" },
  { name: "GOOGLE_GMAIL_CLIENT_ID", area: "correo" },
  { name: "GOOGLE_GMAIL_CLIENT_SECRET", area: "correo" },
  { name: "GOOGLE_GMAIL_TOKEN_ENCRYPTION_KEY", area: "correo" },
  { name: "LANA_API_KEY", area: "lana" },
  { name: "LANA_WEBHOOK_SECRET", area: "lana" },
  { name: "SMYL_LANA_PLATFORM_SECRET", area: "lana" },
  { name: "SMYL_LANA_SCHEDULING_SECRET", area: "lana" },
  { name: "SMYL_LANA_ENCRYPTION_KEY", area: "lana" },
  { name: "SMYL_LANA_ENCRYPTION_KEY_PREVIOUS", area: "lana" },
  { name: "SMYL_MUSE_WEBHOOK_SECRET", area: "muse" },
  { name: "SMYL_MUSE_WORKER_SECRET", area: "muse" },
  { name: "SMYL_NEGOTIATION_WEBHOOK_SECRET", area: "negociacion" },
  { name: "META_APP_SECRET", area: "meta" },
  { name: "META_TOKEN", area: "meta" },
  { name: "META_WEBHOOK_VERIFY_TOKEN", area: "meta" },
  { name: "RADIOGRAPH_DENTAL_API_KEY", area: "radiografia" },
  { name: "RADIOGRAPH_QC_API_KEY", area: "radiografia" },
];

// Comparación de secretos que no se corta en el primer byte distinto.
export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const x = enc.encode(a), y = enc.encode(b);
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i += 1) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

// ---------------------------------------------------------------------------------------------------------------------
// Segmento comercial de una clínica.
//   inactive/suspended : activo = false (suspensión administrativa; manda sobre todo lo demás).
//                        billing_active_while_suspended = true si aun suspendida tiene suscripción de producción active/past_due (Openpay sigue cobrando).
//   active             : suscripción de PRODUCCIÓN en estado active o past_due. payment_state: failed_grace (past_due),
//                        cancels_at_period_end (cancelará al cerrar el periodo), renews_soon (próximo cobro en 0..5 días, fecha UTC), ok.
//   inactive/expired   : sin suscripción que pague y vence_en ANTERIOR a ahora.
//   trial              : sin suscripción Openpay de producción activa y no vencida (prueba real, pago manual, Stripe heredado, canceladas con periodo vigente). Sandbox no cuenta como pago.
//   internal           : clínica marcada como interna / de prueba (internal = true). Manda sobre todo lo demás, no cuenta en totales ni MRR.
export function classifyClinic(clinic, now) {
  const at = now instanceof Date ? now : new Date(now);
  if (clinic && clinic.internal === true) {
    const bi = clinic.billing;
    const payingInternal = !!(bi && bi.environment === "production" && (bi.status === "active" || bi.status === "past_due"));
    return { segment: "internal", reason: null, payment_state: null, billing_active_while_suspended: clinic.activo === false && payingInternal };
  }
  const b = clinic ? clinic.billing : null;
  const paying = !!(b && b.environment === "production" && (b.status === "active" || b.status === "past_due"));
  if (!clinic || clinic.activo === false) return { segment: "inactive", reason: "suspended", payment_state: null, billing_active_while_suspended: paying };
  if (paying) {
    if (b.status === "past_due") return { segment: "active", reason: null, payment_state: "failed_grace", billing_active_while_suspended: false };
    if (b.cancel_at_period_end === true) return { segment: "active", reason: null, payment_state: "cancels_at_period_end", billing_active_while_suspended: false };
    const next = typeof b.next_charge_date === "string" ? Date.parse(b.next_charge_date.slice(0, 10) + "T00:00:00Z") : NaN;
    const today = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate());
    const days = (next - today) / DAY;
    return { segment: "active", reason: null, payment_state: days >= 0 && days <= RENEWS_SOON_DAYS ? "renews_soon" : "ok", billing_active_while_suspended: false };
  }
  const vence = clinic.vence_en ? Date.parse(clinic.vence_en) : NaN;
  if (Number.isFinite(vence) && vence < at.getTime()) return { segment: "inactive", reason: "expired", payment_state: null, billing_active_while_suspended: false };
  return { segment: "trial", reason: null, payment_state: null, billing_active_while_suspended: false };
}

// MRR estimado en MXN: precio mensual del plan; anual = total anual / 12. Solo clínicas del segmento «active».
// Es una ESTIMACIÓN por precio de catálogo (no hay historial de cobros): no incluye descuentos, impuestos ni cobros reales.
export function monthlyPriceMxn(billing) {
  const plan = billing ? resolverPlan(billing.plan_key, billing.periodo) : null;
  if (!plan) return null;
  const total = plan.periodo === "anual" ? (plan.total_anual ?? plan.amount) / 12 : plan.amount;
  return Math.round(total * 100) / 100;
}

export function enrichClinics(clinics, now) {
  const list = Array.isArray(clinics) ? clinics : [];
  const totals = { active: 0, inactive: 0, trial: 0, suspended: 0, expired: 0, internal: 0 };
  let mrr = 0, unpriced = 0;
  const out = list.map((c) => {
    const k = classifyClinic(c, now);
    if (k.segment === "internal") {
      totals.internal += 1;
      return { ...c, internal: true, segment: k.segment, segment_reason: k.reason, payment_state: k.payment_state, billing_active_while_suspended: k.billing_active_while_suspended };
    }
    totals[k.segment] += 1;
    if (k.reason === "suspended") totals.suspended += 1;
    if (k.reason === "expired") totals.expired += 1;
    if (k.segment === "active") {
      const price = monthlyPriceMxn(c.billing);
      if (price === null) unpriced += 1; else mrr += price;
    }
    return { ...c, internal: false, segment: k.segment, segment_reason: k.reason, payment_state: k.payment_state, billing_active_while_suspended: k.billing_active_while_suspended };
  });
  return { clinics: out, totals, mrr_mxn: Math.round(mrr * 100) / 100, mrr_estimate: true, mrr_unpriced: unpriced };
}

// ---------------------------------------------------------------------------------------------------------------------
// Prospecto: lista blanca, tipos, enums y formato básico. Devuelve { ok, lead } o { ok:false, message }.
export function validateLead(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, message: "Los datos del prospecto no son válidos." };
  const lead = {};
  if (input.id !== undefined && input.id !== null && input.id !== "") {
    if (typeof input.id !== "string" || !UUID.test(input.id)) return { ok: false, message: "El identificador del prospecto no es válido." };
    lead.id = input.id.toLowerCase();
  }
  for (const key of LEAD_FIELDS) {
    if (!(key in input)) continue;
    const raw = input[key];
    if (key === "tenant_id") {
      if (raw === null || raw === "") { lead.tenant_id = null; continue; }
      if (typeof raw !== "string" || !UUID.test(raw)) return { ok: false, message: "La clínica vinculada no es válida." };
      lead.tenant_id = raw.toLowerCase();
    } else if (key === "demo_at") {
      if (raw === null || raw === "") { lead.demo_at = null; continue; }
      if (typeof raw !== "string" || Number.isNaN(Date.parse(raw))) return { ok: false, message: "La fecha de la demo no es válida." };
      lead.demo_at = new Date(raw).toISOString();
    } else {
      if (raw === null || raw === undefined) { if (key === "nombre" || key === "origen" || key === "etapa") return { ok: false, message: `Falta ${key}.` }; lead[key] = ""; continue; }
      if (typeof raw !== "string") return { ok: false, message: `El campo ${key} debe ser texto.` };
      const value = raw.trim();
      if (LEAD_LIMITS[key] && value.length > LEAD_LIMITS[key]) return { ok: false, message: `El campo ${key} admite hasta ${LEAD_LIMITS[key]} caracteres.` };
      lead[key] = key === "email" ? value.toLowerCase() : value;
    }
  }
  if ("nombre" in lead && !lead.nombre) return { ok: false, message: "El nombre del contacto es obligatorio." };
  if ("etapa" in lead && !LEAD_ETAPAS.includes(lead.etapa)) return { ok: false, message: "La etapa no es válida." };
  if ("origen" in lead && !LEAD_ORIGENES.includes(lead.origen)) return { ok: false, message: "El origen no es válido." };
  if (lead.email && !EMAIL.test(lead.email)) return { ok: false, message: "El correo no es válido." };
  if (lead.telefono && (!/^[0-9+()\-.\s]+$/.test(lead.telefono) || lead.telefono.replace(/\D/g, "").length < 7)) return { ok: false, message: "El teléfono no es válido." };
  if (!lead.id) {
    if (!lead.nombre) return { ok: false, message: "El nombre del contacto es obligatorio." };
    if (!lead.telefono && !lead.email) return { ok: false, message: "Indica al menos un teléfono o un correo." };
  }
  return { ok: true, lead };
}

// WhatsApp de soporte: null o vacío borra; 10 dígitos → prefijo 52 (México); 11 a 15 se conservan; otra cosa → undefined (inválido).
export function normalizeSupportWhatsapp(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return undefined;
  if (value.trim() === "") return null;
  const digits = value.replace(/\D/g, "");
  if (digits.length === 10) return "52" + digits;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return undefined;
}

// ---------------------------------------------------------------------------------------------------------------------
// Acciones que dependen de una migración posterior al contrato base: si falta la función, 503 migration_pending.
const MIGRATION_BY_ACTION = { "platform.health": "20270109100000", "platform.errors": "20270109100000", "clinic.activity": "20270120100000", "platform.support.get": "20270125100000", "platform.support.set": "20270125100000" };
const reply = (status, body) => ({ status, body: { ...body, contract_version: CONTRACT_VERSION } });
const fail = (status, code, error) => reply(status, { error, code });

// Correo enmascarado para respuestas y bitácora: «r***@d***.com». Nunca se guarda ni se devuelve el correo completo.
export function maskEmail(email) {
  const v = typeof email === "string" ? email.trim() : "";
  const at = v.lastIndexOf("@");
  if (at < 1 || at === v.length - 1) return "***";
  const local = v.slice(0, at), domain = v.slice(at + 1);
  const dot = domain.lastIndexOf(".");
  const tld = dot > 0 && dot < domain.length - 1 ? domain.slice(dot) : "";
  return `${local[0]}***@${domain[0]}***${tld}`;
}

// Códigos de PostgreSQL → respuesta fija. Nunca se devuelve el texto del error de la base.
export function mapDbError(error) {
  const code = String(error?.code || "");
  if (code === "22023") return fail(400, "invalid_request", "La solicitud no es válida.");
  if (code === "P0002") return fail(404, "not_found", "No se encontró la clínica o el prospecto.");
  if (code === "23505") return fail(409, "duplicate", "Ya existe un prospecto activo con ese correo.");
  if (code === "23514" || code === "22P02" || code === "22007" || code === "23502" || code === "22001") return fail(400, "invalid_lead", "Los datos del prospecto no son válidos.");
  return fail(500, "internal_error", "No se pudo completar la solicitud.");
}

// req: { method, header(name) → string|null, readBody() → Promise<string>, secret, now, deps: { rpc(name, args) → Promise<data>, billing?: { configured, cancel(tenantId), resume(tenantId) }, auth?: { sendRecovery(email), inviteUser(email, { nombre }) → { user_id } }, env?: { has(name) → boolean } } }
export async function manejar(req) {
  if (req.method !== "POST") return fail(405, "method_not_allowed", "Método no permitido.");
  if (typeof req.secret !== "string" || req.secret.length < MIN_SECRET_LENGTH) return fail(503, "not_configured", "La consola de la plataforma no está configurada.");
  const auth = req.header("Authorization") || "";
  const m = /^Bearer\s+(\S+)$/i.exec(auth);
  if (!m || !safeEqual(m[1], req.secret)) return fail(401, "unauthorized", "No autorizado.");
  if (req.header("X-SMYL-Platform-Version") !== String(CONTRACT_VERSION)) return fail(400, "unsupported_version", "Versión del contrato no soportada.");
  const actor = (req.header("X-SMYL-Platform-Actor") || "").trim();
  if (actor.length < 1 || actor.length > 200) return fail(400, "invalid_actor", "Falta quién realiza la acción (X-SMYL-Platform-Actor, 1 a 200 caracteres).");
  // El cuerpo se lee solo después de autenticar. readBody() cuenta BYTES y lanza { tooLarge: true } al pasar el tope.
  let raw;
  try { raw = await req.readBody(); } catch (error) { return error?.tooLarge ? fail(413, "too_large", "La solicitud es demasiado grande.") : fail(400, "invalid_request", "No se pudo leer la solicitud."); }
  if (typeof raw !== "string" || new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return fail(413, "too_large", "La solicitud es demasiado grande.");
  let body;
  try { body = JSON.parse(raw); } catch { return fail(400, "invalid_json", "El cuerpo no es JSON válido."); }
  if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.action !== "string") return fail(400, "invalid_request", "Falta la acción.");
  const rpc = req.deps.rpc;
  try {
    switch (body.action) {
      case "clinics.list": {
        const data = await rpc("smyl_platform_clinics", {});
        return reply(200, enrichClinics(data, req.now));
      }
      case "clinic.suspend":
      case "clinic.reactivate": {
        if (typeof body.tenant_id !== "string" || !UUID.test(body.tenant_id)) return fail(400, "invalid_request", "El identificador de la clínica no es válido.");
        const motivo = typeof body.motivo === "string" ? body.motivo.trim() : "";
        if (motivo.length < 3 || motivo.length > 500) return fail(400, "invalid_motivo", "El motivo debe tener entre 3 y 500 caracteres.");
        const data = await rpc("smyl_platform_set_tenant_active", { p_tenant: body.tenant_id.toLowerCase(), p_activo: body.action === "clinic.reactivate", p_motivo: motivo, p_actor: actor });
        return reply(200, { ok: true, ...(data || {}) });
      }
      case "clinic.mark_internal":
      case "clinic.unmark_internal": {
        if (typeof body.tenant_id !== "string" || !UUID.test(body.tenant_id)) return fail(400, "invalid_request", "El identificador de la clínica no es válido.");
        const motivo = typeof body.motivo === "string" ? body.motivo.trim() : "";
        if (motivo.length < 3 || motivo.length > 500) return fail(400, "invalid_motivo", "El motivo debe tener entre 3 y 500 caracteres.");
        const data = await rpc("smyl_platform_set_tenant_internal", { p_tenant: body.tenant_id.toLowerCase(), p_internal: body.action === "clinic.mark_internal", p_motivo: motivo, p_actor: actor });
        return reply(200, { ok: true, ...(data || {}) });
      }
      case "clinic.detail": {
        if (typeof body.tenant_id !== "string" || !UUID.test(body.tenant_id)) return fail(400, "invalid_request", "El identificador de la clínica no es válido.");
        const data = await rpc("smyl_platform_clinic_detail", { p_tenant: body.tenant_id.toLowerCase() });
        return reply(200, { clinic: data });
      }
      case "clinic.activity": {
        if (typeof body.tenant_id !== "string" || !UUID.test(body.tenant_id)) return fail(400, "invalid_request", "El identificador de la clínica no es válido.");
        const activity = await rpc("smyl_platform_clinic_activity", { p_tenant: body.tenant_id.toLowerCase() });
        return reply(200, { activity, monthly_price_mxn: monthlyPriceMxn(activity?.billing) });
      }
      case "clinic.set_expiry": {
        if (typeof body.tenant_id !== "string" || !UUID.test(body.tenant_id)) return fail(400, "invalid_request", "El identificador de la clínica no es válido.");
        const motivo = typeof body.motivo === "string" ? body.motivo.trim() : "";
        if (motivo.length < 3 || motivo.length > 500) return fail(400, "invalid_motivo", "El motivo debe tener entre 3 y 500 caracteres.");
        // Solo ISO 8601 con hora y zona (Z o ±hh:mm): una fecha sin zona sería ambigua.
        const raw = typeof body.vence_en === "string" ? body.vence_en.trim() : "";
        const ms = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i.test(raw) ? Date.parse(raw) : NaN;
        // V8 acepta «2027-02-31» y lo corre al mes siguiente: se exige que el día exista en el calendario.
        const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
        const realDay = !!ymd && new Date(Date.UTC(+ymd[1], +ymd[2] - 1, +ymd[3])).getUTCDate() === +ymd[3];
        const now = (req.now instanceof Date ? req.now : new Date(req.now)).getTime();
        if (!realDay || !Number.isFinite(ms) || ms <= now || ms > now + MAX_EXPIRY_DAYS * DAY) return fail(400, "invalid_expiry", "El vencimiento debe ser una fecha ISO 8601 con hora y zona, posterior a ahora y de máximo 400 días.");
        const data = await rpc("smyl_platform_set_tenant_expiry", { p_tenant: body.tenant_id.toLowerCase(), p_vence_en: new Date(ms).toISOString(), p_motivo: motivo, p_actor: actor });
        return reply(200, { ok: true, ...(data || {}) });
      }
      case "clinic.set_plan": {
        if (typeof body.tenant_id !== "string" || !UUID.test(body.tenant_id)) return fail(400, "invalid_request", "El identificador de la clínica no es válido.");
        const motivo = typeof body.motivo === "string" ? body.motivo.trim() : "";
        if (motivo.length < 3 || motivo.length > 500) return fail(400, "invalid_motivo", "El motivo debe tener entre 3 y 500 caracteres.");
        if (typeof body.plan !== "string" || !PLAN_KEYS.includes(body.plan)) return fail(400, "invalid_plan", "El plan debe ser esencial, profesional o premium.");
        const data = await rpc("smyl_platform_set_tenant_plan", { p_tenant: body.tenant_id.toLowerCase(), p_plan: body.plan, p_motivo: motivo, p_actor: actor });
        return reply(200, { ok: true, ...(data || {}) });
      }
      case "clinic.set_storage_limit": {
        if (typeof body.tenant_id !== "string" || !UUID.test(body.tenant_id)) return fail(400, "invalid_request", "El identificador de la clínica no es válido.");
        const motivo = typeof body.motivo === "string" ? body.motivo.trim() : "";
        if (motivo.length < 3 || motivo.length > 500) return fail(400, "invalid_motivo", "El motivo debe tener entre 3 y 500 caracteres.");
        const gb = body.limit_gb;
        if (gb !== null && (typeof gb !== "number" || !Number.isFinite(gb) || gb <= 0 || gb > MAX_STORAGE_GB)) return fail(400, "invalid_storage_limit", "El límite debe ser un número de GB mayor que 0 y de máximo 10240, o null para quitarlo.");
        const bytes = gb === null ? null : Math.round(gb * 1024 ** 3);
        if (bytes !== null && bytes < 1) return fail(400, "invalid_storage_limit", "El límite debe ser un número de GB mayor que 0 y de máximo 10240, o null para quitarlo.");
        const data = await rpc("smyl_platform_set_storage_limit", { p_tenant: body.tenant_id.toLowerCase(), p_limit_bytes: bytes, p_motivo: motivo, p_actor: actor });
        return reply(200, { ok: true, ...(data || {}) });
      }
      case "clinic.note_add": {
        if (typeof body.tenant_id !== "string" || !UUID.test(body.tenant_id)) return fail(400, "invalid_request", "El identificador de la clínica no es válido.");
        const nota = typeof body.nota === "string" ? body.nota.trim() : "";
        if (nota.length < 1 || nota.length > MAX_NOTE_LENGTH) return fail(400, "invalid_note", "La nota debe tener entre 1 y 2000 caracteres.");
        const data = await rpc("smyl_platform_note_add", { p_tenant: body.tenant_id.toLowerCase(), p_nota: nota, p_actor: actor });
        return reply(200, { note: data });
      }
      case "leads.list": {
        const data = await rpc("smyl_platform_leads_list", {});
        return reply(200, { leads: Array.isArray(data) ? data : [] });
      }
      case "lead.save": {
        const v = validateLead(body.lead);
        if (!v.ok) return fail(400, "invalid_lead", v.message);
        const data = await rpc("smyl_platform_lead_save", { p_lead: v.lead, p_actor: actor });
        return reply(200, { lead: data });
      }
      case "clinic.cancel_renewal":
      case "clinic.resume_renewal": {
        if (typeof body.tenant_id !== "string" || !UUID.test(body.tenant_id)) return fail(400, "invalid_request", "El identificador de la clínica no es válido.");
        const motivo = typeof body.motivo === "string" ? body.motivo.trim() : "";
        if (motivo.length < 3 || motivo.length > 500) return fail(400, "invalid_motivo", "El motivo debe tener entre 3 y 500 caracteres.");
        const billing = req.deps.billing;
        if (!billing || billing.configured !== true) return fail(503, "billing_not_configured", "El cobro con Openpay no está configurado.");
        const tenant = body.tenant_id.toLowerCase();
        const cancel = body.action === "clinic.cancel_renewal";
        await rpc("smyl_platform_clinic_owner", { p_tenant: tenant }); // P0002 → 404 antes de tocar Openpay
        let result;
        try { result = cancel ? await billing.cancel(tenant) : await billing.resume(tenant); }
        catch (error) {
          if (error?.code === "sin_suscripcion") return fail(404, "no_subscription", "La clínica no tiene suscripción activa.");
          return fail(502, "billing_error", "No se pudo completar la operación con el cobro. Intenta de nuevo.");
        }
        const flag = typeof result?.cancel_at_period_end === "boolean" ? result.cancel_at_period_end : cancel;
        const out = { ok: true, cancel_at_period_end: flag };
        for (const k of ["status", "period_end_date", "next_charge_date"]) if (result && result[k] !== undefined && result[k] !== null) out[k] = result[k];
        // El cobro ya cambió: si la bitácora falla no se devuelve error (reintentar repetiría la operación), se avisa.
        try { await rpc("smyl_platform_log_action", { p_action: cancel ? "clinic_cancel_renewal" : "clinic_resume_renewal", p_tenant: tenant, p_lead: null, p_motivo: motivo, p_actor: actor, p_after: { cancel_at_period_end: flag } }); }
        catch { out.audit_logged = false; }
        return reply(200, out);
      }
      case "clinic.send_access": {
        if (typeof body.tenant_id !== "string" || !UUID.test(body.tenant_id)) return fail(400, "invalid_request", "El identificador de la clínica no es válido.");
        const motivo = typeof body.motivo === "string" ? body.motivo.trim() : "";
        if (motivo.length < 3 || motivo.length > 500) return fail(400, "invalid_motivo", "El motivo debe tener entre 3 y 500 caracteres.");
        const tenant = body.tenant_id.toLowerCase();
        const owner = await rpc("smyl_platform_clinic_owner", { p_tenant: tenant });
        const email = typeof owner?.email === "string" ? owner.email.trim() : "";
        if (!email || email.toLowerCase().endsWith(".invalid")) return fail(409, "no_owner_email", "La clínica no tiene un correo del titular al que enviar el acceso.");
        if (!req.deps.auth) return fail(503, "not_configured", "El envío de correos no está configurado.");
        try { await req.deps.auth.sendRecovery(email); }
        catch { return fail(502, "auth_error", "No se pudo enviar el correo de acceso. Intenta de nuevo."); }
        const sent_to = maskEmail(email);
        const out = { ok: true, sent_to };
        try { await rpc("smyl_platform_log_action", { p_action: "clinic_send_access", p_tenant: tenant, p_lead: null, p_motivo: motivo, p_actor: actor, p_after: { sent_to } }); }
        catch { out.audit_logged = false; }
        return reply(200, out);
      }
      case "lead.invite": {
        if (typeof body.lead_id !== "string" || !UUID.test(body.lead_id)) return fail(400, "invalid_request", "El identificador del prospecto no es válido.");
        const motivo = typeof body.motivo === "string" ? body.motivo.trim() : "";
        if (motivo.length < 3 || motivo.length > 500) return fail(400, "invalid_motivo", "El motivo debe tener entre 3 y 500 caracteres.");
        const leadId = body.lead_id.toLowerCase();
        let lead;
        try { lead = await rpc("smyl_platform_lead_for_invite", { p_lead: leadId }); }
        catch (error) {
          // P0001: el prospecto existe pero no se puede invitar (ya tiene clínica, descartado/convertido, o sin correo válido).
          if (error?.code === "P0001") return fail(409, "lead_not_invitable", "El prospecto no se puede invitar: ya tiene clínica, está descartado o no tiene un correo válido.");
          // 23505: el correo ya tiene usuario en SMYL (titular, personal o invitación de personal sin aceptar).
          if (error?.code === "23505") return fail(409, "email_registered", "Ese correo ya tiene una cuenta en SMYL.");
          throw error;
        }
        const email = typeof lead?.email === "string" ? lead.email.trim() : "";
        if (!email) return fail(409, "lead_not_invitable", "El prospecto no se puede invitar: ya tiene clínica, está descartado o no tiene un correo válido.");
        if (!req.deps.auth) return fail(503, "not_configured", "El envío de correos no está configurado.");
        let invited;
        try { invited = await req.deps.auth.inviteUser(email, { nombre: String(lead.clinica || lead.nombre || "").trim() }); }
        catch (error) {
          if (error?.code === "already_registered") return fail(409, "email_registered", "Ese correo ya tiene una cuenta en SMYL.");
          return fail(502, "auth_error", "No se pudo enviar la invitación. Intenta de nuevo.");
        }
        let tenantId = typeof invited?.user_id === "string" && UUID.test(invited.user_id) ? invited.user_id.toLowerCase() : null;
        // Solo es clínica si el alta realmente creó camila_tenants con ese id; si no, no se reporta ni se audita como clínica.
        if (tenantId) { try { await rpc("smyl_platform_clinic_owner", { p_tenant: tenantId }); } catch { tenantId = null; } }
        const out = { ok: true, tenant_id: tenantId };
        try { await rpc("smyl_platform_log_action", { p_action: "lead_invite", p_tenant: tenantId, p_lead: leadId, p_motivo: motivo, p_actor: actor, p_after: { invited: true } }); }
        catch { out.audit_logged = false; }
        return reply(200, out);
      }
      case "platform.health": {
        const checks = Object.keys(SENTINELAS).filter((v) => SENTINELAS[v] && typeof SENTINELAS[v].sentinel === "string").sort().map((v) => ({ version: v, sql: SENTINELAS[v].sentinel }));
        const data = await rpc("smyl_platform_check_sentinels", { p_checks: checks });
        const byVersion = new Map((Array.isArray(data) ? data : []).map((r) => [r?.version, r?.status]));
        const items = checks.map((c) => {
          const st = byVersion.get(c.version);
          return { version: c.version, status: st === "applied" || st === "pending" || st === "invalid" ? st : "error", reapply: SENTINELAS[c.version].reapply === true };
        });
        const count = (k) => items.filter((i) => i.status === k).length;
        const env = req.deps.env && typeof req.deps.env.has === "function" ? req.deps.env : null;
        const secrets = PLATFORM_SECRETS.map((x) => ({ name: x.name, area: x.area, configured: env ? env.has(x.name) === true : null }));
        return reply(200, { migrations: { checked: items.length, applied: count("applied"), pending: count("pending"), errors: count("error"), invalid: count("invalid"), items }, secrets, notes: [HEALTH_NOTE] });
      }
      case "platform.errors": {
        let days = DEFAULT_ERRORS_DAYS;
        if (body.days !== undefined && body.days !== null) {
          if (typeof body.days !== "number" || !Number.isInteger(body.days) || body.days < 1 || body.days > MAX_ERRORS_DAYS) return fail(400, "invalid_days", "Los días deben ser un entero de 1 a 30.");
          days = body.days;
        }
        const data = await rpc("smyl_platform_client_errors_summary", { p_days: days });
        return reply(200, { ...(data || {}) });
      }
      case "platform.support.get": {
        const data = await rpc("smyl_platform_support_get", {});
        return reply(200, { whatsapp: typeof data?.whatsapp === "string" && data.whatsapp ? data.whatsapp : null, updated_at: data?.updated_at ?? null });
      }
      case "platform.support.set": {
        const motivo = typeof body.motivo === "string" ? body.motivo.trim() : "";
        if (motivo.length < 3 || motivo.length > 500) return fail(400, "invalid_motivo", "El motivo debe tener entre 3 y 500 caracteres.");
        const whatsapp = Object.hasOwn(body, "whatsapp") ? normalizeSupportWhatsapp(body.whatsapp) : undefined; // sin la clave no se borra nada
        if (whatsapp === undefined) return fail(400, "invalid_whatsapp", "El número debe tener 10 dígitos (México) o de 11 a 15 con la lada del país.");
        await rpc("smyl_platform_support_set", { p_whatsapp: whatsapp, p_actor: actor });
        const out = { ok: true, whatsapp };
        try { await rpc("smyl_platform_log_action", { p_action: "platform_support_set", p_tenant: null, p_lead: null, p_motivo: motivo, p_actor: actor, p_after: { whatsapp } }); }
        catch { out.audit_logged = false; }
        return reply(200, out);
      }
      default:
        return fail(400, "unknown_action", "Acción desconocida.");
    }
  } catch (error) {
    // Función inexistente (42883 en Postgres, PGRST202 en PostgREST): la migración todavía no se aplicó.
    const pendingVersion = Object.hasOwn(MIGRATION_BY_ACTION, body.action) ? MIGRATION_BY_ACTION[body.action] : undefined;
    if (pendingVersion && (error?.code === "42883" || error?.code === "PGRST202")) return fail(503, "migration_pending", `La migración ${pendingVersion} no está aplicada.`);
    return mapDbError(error);
  }
}
