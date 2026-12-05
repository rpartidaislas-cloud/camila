// ARCHIVO GENERADO por scripts/bundle-edge-function.mjs — no lo edites a mano.
// Es supabase/functions/smyl-platform/index.ts con sus archivos de _shared incluidos,
// para pegarlo en el editor de Edge Functions del panel de Supabase.
import { createClient } from "npm:@supabase/supabase-js@2";

// ── _shared/openpay-plans.mjs ──
const { PLAN_KEYS, PERIODOS, PLANES_SMYL, openpayBase, resolverPlan, planDeOpenpay, estadoSuscripcion, vencimientoConGracia, basicValido } = (() => {
// SMYL · Catálogo de planes de suscripción y utilidades puras de Openpay.
// Fuente única del precio: el navegador NUNCA manda precio ni plan_id; solo plan_key + periodo.
// Sin Deno ni red, para poder probarlo con Node. (Parámetros sin desestructurar: el empaquetador anota tipos.)

const PLAN_KEYS = ['esencial', 'profesional', 'premium'];
const PERIODOS = ['mensual', 'anual'];

const PLANES_SMYL = [
  { plan_key: 'esencial', periodo: 'mensual', name: 'SMYL Esencial mensual', amount: 299, repeat_unit: 'month' },
  { plan_key: 'esencial', periodo: 'anual', name: 'SMYL Esencial anual', amount: 2990, repeat_unit: 'year' },
  { plan_key: 'profesional', periodo: 'mensual', name: 'SMYL Profesional mensual', amount: 899, repeat_unit: 'month' },
  { plan_key: 'profesional', periodo: 'anual', name: 'SMYL Profesional anual', amount: 8990, repeat_unit: 'year' },
  { plan_key: 'premium', periodo: 'mensual', name: 'SMYL Premium mensual', amount: 1499, repeat_unit: 'month' },
  // Openpay limita cada cobro de un plan a $10,000: el anual de Premium ($14,990) se cobra en 2 pagos semestrales que suman lo mismo.
  { plan_key: 'premium', periodo: 'anual', name: 'SMYL Premium anual (2 pagos semestrales)', amount: 7495, repeat_every: 6, repeat_unit: 'month', total_anual: 14990 },
];

function openpayBase(env: any) {
  return env === 'production' ? 'https://api.openpay.mx/v1' : 'https://sandbox-api.openpay.mx/v1';
}

// Plan pedido por el cliente → definición del servidor, o null si no existe.
function resolverPlan(planKey: any, periodo: any) {
  if (typeof planKey !== 'string' || typeof periodo !== 'string') return null;
  return PLANES_SMYL.find((item) => item.plan_key === planKey && item.periodo === periodo) || null;
}

// Plan de SMYL al que corresponde un plan_id de Openpay, según la tabla smyl_billing_plans (filas {plan_key, periodo, openpay_plan_id}).
function planDeOpenpay(openpayPlanId: any, filas: any) {
  if (!openpayPlanId || !Array.isArray(filas)) return null;
  const fila = filas.find((item) => item.openpay_plan_id === openpayPlanId);
  return fila ? { plan_key: fila.plan_key, periodo: fila.periodo } : null;
}

// Estado de SMYL a partir del estado de la suscripción en Openpay.
function estadoSuscripcion(openpayStatus: any) {
  const estado = String(openpayStatus || '').toLowerCase();
  if (estado === 'active' || estado === 'trial') return 'active';
  if (estado === 'past_due' || estado === 'unpaid') return 'past_due';
  if (estado === 'cancelled' || estado === 'canceled') return 'cancelled';
  return 'unknown';
}

// Fecha de vencimiento del acceso: el fin del periodo pagado (+ 3 días de gracia). Entrada/salida ISO.
function vencimientoConGracia(periodEndIso: any, dias: any) {
  const fin = new Date(periodEndIso);
  if (Number.isNaN(fin.getTime())) return null;
  const gracia = Number.isFinite(dias) ? dias : 3;
  return new Date(fin.getTime() + gracia * 86400000).toISOString();
}

// Los webhooks de Openpay no van firmados: se autentican con usuario y contraseña (HTTP Basic) que SMYL define al darlos de alta.
function basicValido(headerAuthorization: any, usuario: any, contrasena: any) {
  if (!usuario || !contrasena || !headerAuthorization) return false;
  const m = /^Basic\s+(.+)$/i.exec(String(headerAuthorization));
  if (!m) return false;
  let decoded = '';
  try { decoded = atob(m[1]); } catch { return false; }
  const esperado = usuario + ':' + contrasena;
  if (decoded.length !== esperado.length) return false;
  let diff = 0;
  for (let i = 0; i < esperado.length; i += 1) diff |= decoded.charCodeAt(i) ^ esperado.charCodeAt(i);
  return diff === 0;
}

return { PLAN_KEYS, PERIODOS, PLANES_SMYL, openpayBase, resolverPlan, planDeOpenpay, estadoSuscripcion, vencimientoConGracia, basicValido };
})();

// ── _shared/smyl-platform-core.mjs ──
const { CONTRACT_VERSION, MAX_BODY_BYTES, RENEWS_SOON_DAYS, MIN_SECRET_LENGTH, LEAD_ETAPAS, LEAD_ORIGENES, LEAD_FIELDS, MAX_EXPIRY_DAYS, MAX_STORAGE_GB, MAX_NOTE_LENGTH, safeEqual, classifyClinic, monthlyPriceMxn, enrichClinics, validateLead, mapDbError, manejar } = (() => {
// SMYL · Consola de la plataforma: núcleo puro (sin Deno ni red) de la Edge Function `smyl-platform`.
// Contrato: docs/SMYL_PLATFORM_CONSOLE_CONTRACT.md. Lo llama SOLO el servidor de LANA con un secreto compartido; nunca el navegador.
// Nunca devuelve datos de pacientes, contenido clínico, chats, secretos ni configuración: solo la clínica como cliente y conteos.
// (Parámetros sin desestructurar: el empaquetador anota tipos.)

const CONTRACT_VERSION = 1;
const MAX_BODY_BYTES = 32 * 1024;
const RENEWS_SOON_DAYS = 5;
const MIN_SECRET_LENGTH = 32;
const LEAD_ETAPAS = ["nuevo", "contactado", "demo", "prueba", "convertido", "descartado"];
const LEAD_ORIGENES = ["sitio", "whatsapp", "referido", "registro", "otro"];
const LEAD_FIELDS = ["nombre", "clinica", "telefono", "email", "ciudad", "origen", "etapa", "siguiente_accion", "demo_at", "notas", "tenant_id"];
const LEAD_LIMITS = { nombre: 120, clinica: 160, telefono: 30, email: 200, ciudad: 120, siguiente_accion: 300, notas: 2000 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DAY = 86400000;
const MAX_EXPIRY_DAYS = 400;
const MAX_STORAGE_GB = 10240;
const MAX_NOTE_LENGTH = 2000;

// Comparación de secretos que no se corta en el primer byte distinto.
function safeEqual(a: any, b: any) {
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
function classifyClinic(clinic: any, now: any) {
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
function monthlyPriceMxn(billing: any) {
  const plan = billing ? resolverPlan(billing.plan_key, billing.periodo) : null;
  if (!plan) return null;
  const total = plan.periodo === "anual" ? (plan.total_anual ?? plan.amount) / 12 : plan.amount;
  return Math.round(total * 100) / 100;
}

function enrichClinics(clinics: any, now: any) {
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
function validateLead(input: any) {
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

// ---------------------------------------------------------------------------------------------------------------------
const reply = (status, body) => ({ status, body: { ...body, contract_version: CONTRACT_VERSION } });
const fail = (status, code, error) => reply(status, { error, code });

// Códigos de PostgreSQL → respuesta fija. Nunca se devuelve el texto del error de la base.
function mapDbError(error: any) {
  const code = String(error?.code || "");
  if (code === "22023") return fail(400, "invalid_request", "La solicitud no es válida.");
  if (code === "P0002") return fail(404, "not_found", "No se encontró la clínica o el prospecto.");
  if (code === "23505") return fail(409, "duplicate", "Ya existe un prospecto activo con ese correo.");
  if (code === "23514" || code === "22P02" || code === "22007" || code === "23502" || code === "22001") return fail(400, "invalid_lead", "Los datos del prospecto no son válidos.");
  return fail(500, "internal_error", "No se pudo completar la solicitud.");
}

// req: { method, header(name) → string|null, readBody() → Promise<string>, secret, now, deps: { rpc(name, args) → Promise<data> } }
async function manejar(req: any) {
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
      default:
        return fail(400, "unknown_action", "Acción desconocida.");
    }
  } catch (error) {
    return mapDbError(error);
  }
}

return { CONTRACT_VERSION, MAX_BODY_BYTES, RENEWS_SOON_DAYS, MIN_SECRET_LENGTH, LEAD_ETAPAS, LEAD_ORIGENES, LEAD_FIELDS, MAX_EXPIRY_DAYS, MAX_STORAGE_GB, MAX_NOTE_LENGTH, safeEqual, classifyClinic, monthlyPriceMxn, enrichClinics, validateLead, mapDbError, manejar };
})();

// ── smyl-platform/index.ts ──
// Consola de la plataforma: API privada SERVIDOR A SERVIDOR para que el dueño de SMYL (consola de LANA) vea todas las clínicas
// como clientes y actúe sobre ellas (suspender / reactivar, prospectos). Contrato: docs/SMYL_PLATFORM_CONSOLE_CONTRACT.md.
// Autenticación: `Authorization: Bearer <SMYL_PLATFORM_ADMIN_SECRET>` (verify_jwt=false en config.toml). No es para navegadores:
// no hay CORS (ni respuesta a OPTIONS). Nunca devuelve datos de pacientes, chats, secretos ni configuración.
// La lógica vive en _shared/smyl-platform-core.mjs (pura y probada); aquí solo se conecta con la base de datos.

const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const SECRET = (Deno.env.get("SMYL_PLATFORM_ADMIN_SECRET") || "").trim();
const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);

const deps = {
  rpc: async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await admin.rpc(name, args);
    if (error) {
      console.error("[smyl-platform]", name, error.code);
      throw Object.assign(new Error("db_error"), { code: error.code });
    }
    return data;
  },
};

// Lee el cuerpo contando BYTES y se rinde al pasar el tope; solo se invoca después de autenticar.
async function readBody(req: Request): Promise<string> {
  const tooLarge = () => Object.assign(new Error("too_large"), { tooLarge: true });
  const declared = Number(req.headers.get("Content-Length") || 0);
  if (declared > MAX_BODY_BYTES) throw tooLarge();
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) { await reader.cancel().catch(() => {}); throw tooLarge(); }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}

Deno.serve(async (req: Request): Promise<Response> => {
  const send = (status: number, body: Record<string, unknown>) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  try {
    const result = await manejar({ method: req.method, header: (n: string) => req.headers.get(n), readBody: () => readBody(req), secret: SECRET, now: new Date(), deps });
    return send(result.status, result.body);
  } catch (error) {
    console.error("[smyl-platform]", (error as Error)?.message);
    return send(500, { error: "No se pudo completar la solicitud.", code: "internal_error" });
  }
});
