// ARCHIVO GENERADO por scripts/bundle-edge-function.mjs — no lo edites a mano.
// Es supabase/functions/smyl-intake-interview/index.ts con sus archivos de _shared incluidos,
// para pegarlo en el editor de Edge Functions del panel de Supabase.
import { createClient } from "npm:@supabase/supabase-js@2";

// ── _shared/auth-membership.ts ──
const { decidirMembresia } = (() => {
// Decisión pura (sin red) sobre la membresía de quien llama a una Edge Function privada.
// Vive aparte de auth.ts para poder probarla sin Deno ni Supabase.
//
// `row` es la fila de camila_usuarios de la persona (o null si no tiene: el dueño de siempre
// es una cuenta cuyo id = tenant_id y puede no tener fila). Si la fila existe pero está
// desactivada, la persona ya no pertenece al equipo: no se le resuelve ninguna clínica
// (antes se ignoraba `activo` y un staff dado de baja seguía usando las funciones con el
// service role).
interface FilaMembresia {
  tenant_id?: string | null;
  activo?: boolean | null;
}

type DecisionMembresia = { tenantId: string } | { inactivo: true };

function decidirMembresia(row: FilaMembresia | null | undefined, userId: string): DecisionMembresia {
  if (row && row.activo === false) return { inactivo: true };
  if (row?.tenant_id) return { tenantId: row.tenant_id };
  return { tenantId: userId };
}

return { decidirMembresia };
})();

// ── _shared/auth.ts ──
const { requireUser, requirePermission } = (() => {
// Verificación obligatoria de sesión para Edge Functions privadas.
// Una publishable key identifica el proyecto, pero nunca autentica a una
// persona. Los flujos públicos deben usar funciones separadas con capacidades
// limitadas; nunca deben reutilizar este helper ni aceptar tenant_id del cliente.


// SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY vienen inyectadas automáticamente
// en el entorno de toda Edge Function. `segment-teeth` usa nombres propios
// (SB_URL / SB_SERVICE_ROLE_KEY) porque el prefijo SUPABASE_ está reservado
// y no se puede definir a mano en Secrets, así que aceptamos ambos.
const SB_URL = Deno.env.get('SUPABASE_URL') || Deno.env.get('SB_URL') || '';
const SB_SERVICE_ROLE_KEY =
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SB_SERVICE_ROLE_KEY') || '';

const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);

interface AuthResult {
  user: { id: string; email?: string } | null;
  // La clínica real de quien llama -- NO uses user.id para topes de gasto,
  // RPCs ni escrituras con tenant_id, usa siempre este campo. Para el dueño
  // coincide con user.id (de siempre); para staff invitado (etapa 4, ver
  // camila_team.sql/camila_usuarios) es la clínica de quien lo invitó.
  // Antes de esto, claude/index.ts y segment-teeth/index.ts usaban user.id
  // directo: camila_consumir_diagnostico nunca encontraba la fila de un
  // staff en camila_tenants (rechazo 402, "no se encontró tu clínica"), y
  // segment-teeth guardaba la segmentación con un tenant_id que no
  // pertenecía a ningún caso real -- se perdía en silencio. null si no hay
  // sesión.
  tenantId: string | null;
  response: Response | null; // si no es null, devuélvela tal cual y no sigas
}

// Mismo patrón que ya usa el cliente (cargarTenantConfig() en
// simulacion.html, continuarConUsuario() en app.html): resuelve si quien
// llama es staff antes de asumir que su propio auth.uid() es el tenant.
// Si la persona tiene fila en camila_usuarios pero está desactivada, ya no pertenece al equipo y no
// se le resuelve ninguna clínica (decidirMembresia, _shared/auth-membership.ts).
async function resolverMembresia(userId: string): Promise<DecisionMembresia> {
  const { data, error } = await admin
    .from('camila_usuarios')
    .select('tenant_id, activo')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  return decidirMembresia(data, userId);
}

async function requireUser(req: Request, cors: Record<string, string>): Promise<AuthResult> {
  const deny = (msg: string) => ({
    user: null,
    tenantId: null,
    response: new Response(JSON.stringify({ error: msg }), {
      status: 401,
      headers: { ...cors, 'Content-Type': 'application/json' },
    }),
  });

  const jwt = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!jwt) return deny('No autenticado: falta el header Authorization.');

  // Esta llamada corre ANTES de cualquier otro código de la función (incluido
  // el fetchConTimeout de claude/index.ts) -- si se queda colgada sin límite
  // de tiempo, la plataforma mata el proceso a medio camino sin headers de
  // CORS ("CORS error" en el navegador) y ningún timeout más adelante en el
  // código llega siquiera a ejecutarse. Se le pone su propio límite (8s,
  // suficiente para una llamada a la API de Auth de Supabase en condiciones
  // normales) para que, si falla, devuelva una respuesta real con CORS en
  // vez de dejar que la plataforma la corte a ciegas.
  let seTardo = false;
  const timeout = new Promise<{ data: null }>((resolve) => {
    setTimeout(() => { seTardo = true; resolve({ data: null }); }, 8000);
  });
  const { data } = await Promise.race([
    admin.auth.getUser(jwt).catch(() => ({ data: null })),
    timeout,
  ]);
  if (data?.user) {
    try {
      const membresia = await resolverMembresia(data.user.id);
      if ('inactivo' in membresia) {
        return {
          user: null,
          tenantId: null,
          response: new Response(JSON.stringify({ error: 'Tu acceso a esta clínica está desactivado. Pide al dueño que lo reactive.' }), {
            status: 403,
            headers: { ...cors, 'Content-Type': 'application/json' },
          }),
        };
      }
      // Suspensión administrativa (camila_tenants.activo = false): bloqueo total para titular y personal. No es lo mismo
      // que una clínica vencida por falta de pago (vence_en), que sigue pudiendo consultar y renovar. Si la consulta
      // falla cae al catch de abajo y se niega (503), igual que cualquier otra verificación de acceso.
      const { data: clinica, error: errorClinica } = await admin
        .from('camila_tenants')
        .select('activo')
        .eq('id', membresia.tenantId)
        .maybeSingle();
      if (errorClinica) throw errorClinica;
      if (clinica && clinica.activo === false) {
        return {
          user: null,
          tenantId: null,
          response: new Response(JSON.stringify({ error: 'Esta clínica está suspendida. Escribe a soporte de SMYL.', code: 'tenant_suspended' }), {
            status: 403,
            headers: { ...cors, 'Content-Type': 'application/json' },
          }),
        };
      }
      return { user: { id: data.user.id, email: data.user.email }, tenantId: membresia.tenantId, response: null };
    } catch (error) {
      console.error('[auth] no se pudo resolver el tenant del usuario:', error instanceof Error ? error.message : 'error desconocido');
      return {
        user: null,
        tenantId: null,
        response: new Response(JSON.stringify({ error: 'No se pudo verificar el acceso a la clínica. Intenta de nuevo.' }), {
          status: 503,
          headers: { ...cors, 'Content-Type': 'application/json' },
        }),
      };
    }
  }

  if (seTardo) return deny('No se pudo verificar la sesión a tiempo (Supabase Auth no respondió). Intenta de nuevo.');

  return deny('No autenticado: la sesión no es válida o ya expiró.');
}

// Exige un permiso del modelo de roles de SMYL (smyl_member_roles / smyl_role_permissions) además de
// la sesión. El dueño (user.id === tenantId) siempre pasa; el staff solo si su rol activo tiene el
// permiso. Falla cerrado: si la consulta falla, se niega. Devuelve una Response para regresar tal
// cual, o null si se puede continuar.
async function requirePermission(
  auth: AuthResult,
  cors: Record<string, string>,
  permission: string,
): Promise<Response | null> {
  const reply = (status: number, error: string) =>
    new Response(JSON.stringify({ error }), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
  if (!auth.user || !auth.tenantId) return reply(401, 'Necesitas iniciar sesión.');
  if (auth.user.id === auth.tenantId) return null;
  const { data, error } = await admin.rpc('smyl_actor_has_permission_explicit', {
    p_actor: auth.user.id,
    p_tenant: auth.tenantId,
    p_permission: permission,
  });
  if (error) {
    console.error('[auth] no se pudo verificar el permiso:', error.message);
    return reply(503, 'No se pudo verificar tu permiso. Intenta de nuevo.');
  }
  if (data !== true) return reply(403, 'Tu rol no tiene permiso para esta acción.');
  return null;
}

return { requireUser, requirePermission };
})();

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
const { CONTRACT_VERSION, MAX_BODY_BYTES, RENEWS_SOON_DAYS, MIN_SECRET_LENGTH, LEAD_ETAPAS, LEAD_ORIGENES, LEAD_FIELDS, safeEqual, classifyClinic, monthlyPriceMxn, enrichClinics, validateLead, mapDbError, manejar } = (() => {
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

return { CONTRACT_VERSION, MAX_BODY_BYTES, RENEWS_SOON_DAYS, MIN_SECRET_LENGTH, LEAD_ETAPAS, LEAD_ORIGENES, LEAD_FIELDS, safeEqual, classifyClinic, monthlyPriceMxn, enrichClinics, validateLead, mapDbError, manejar };
})();

// ── _shared/mila-interview-contract.mjs ──
const { HISTORY_SECTIONS, SECTION_LABELS, TEETH, SURFACES, CONDITION_CODES, HISTORY_SCHEMA, EXAM_SCHEMA, HISTORY_PROMPT, EXAM_PROMPT, plain, quoteFound, splitDate, normalizeHistory, surfaceAllowed, normalizeExam, INTERVIEW_GUIDE, ALERT_TYPES, ALERT_LABELS, INTERVIEWER_TOOLS, firstName, buildInterviewerInstructions, summarizeKnownHistory, FORM_ALERT_OPTIONS, FORM_HABIT_OPTIONS, buildFromForm } = (() => {
// MILA · Entrevista (historia clínica) y exploración dictada desde el celular.
// Contrato puro (sin red ni Deno) para que se pueda probar en Node: esquemas que se piden al modelo,
// prompts y normalización/validación de lo que devuelve. Lo que el modelo diga NUNCA se guarda en el
// expediente directamente: se convierte en un borrador que el dentista revisa en la computadora.

const HISTORY_SECTIONS = ['alerts', 'allergies', 'conditions', 'medications', 'surgeries', 'dental', 'habits'];
const SECTION_LABELS = {
  alerts: 'Alertas médicas', allergies: 'Alergias', conditions: 'Condiciones médicas', medications: 'Medicamentos',
  surgeries: 'Cirugías y hospitalizaciones', dental: 'Antecedentes dentales', habits: 'Hábitos', emergency_contact: 'Contacto de emergencia',
};
const TEETH = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28, 48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38].map(String);
const SURFACES = ['whole', 'M', 'D', 'V', 'L', 'O', 'I'];
const CONDITION_CODES = ['caries', 'restoration', 'crown', 'endodontics', 'missing', 'implant', 'fracture', 'sealant', 'other'];
const STATUS = ['yes', 'no', 'unknown', 'not_asked'];
const SEVERITY = ['', 'low', 'moderate', 'high'];
const COND_STATUS = ['', 'active', 'controlled', 'resolved', 'unknown'];
const MAX_RECORDS = 20;

const str = { type: 'string' };
const statusProp = { type: 'string', enum: STATUS };
function obj(properties: any) {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}
function list(items: any) { return { type: 'array', items }; }

const HISTORY_SCHEMA = obj({
  alerts: obj({ status: statusProp, items: list(obj({ text: str, quote: str })) }),
  allergies: obj({ status: statusProp, records: list(obj({ substance: str, reaction: str, severity: { type: 'string', enum: SEVERITY }, quote: str })) }),
  conditions: obj({ status: statusProp, records: list(obj({ name: str, diagnosed_at: str, status: { type: 'string', enum: COND_STATUS }, quote: str })) }),
  medications: obj({ status: statusProp, records: list(obj({ name: str, dose: str, frequency: str, changed_at: str, quote: str })) }),
  surgeries: obj({ status: statusProp, records: list(obj({ procedure: str, date: str, quote: str })) }),
  dental: obj({ status: statusProp, history_text: str, last_visit: str, quote: str }),
  habits: obj({ status: statusProp, text: str, quote: str }),
  emergency_contact: obj({ text: str, quote: str }),
  notes: str,
  follow_ups: list(str),
});

const EXAM_SCHEMA = obj({
  findings: list(obj({
    tooth: str,
    surface: { type: 'string', enum: SURFACES },
    condition_code: { type: 'string', enum: CONDITION_CODES },
    condition_text: str,
    quote: str,
    uncertain: { type: 'boolean' },
  })),
  general_notes: list(obj({ text: str, quote: str })),
  follow_ups: list(str),
});

const HISTORY_PROMPT = `Eres MILA, asistente de documentación odontológica en español de México. Recibes la TRANSCRIPCIÓN COMPLETA de una entrevista entre un dentista y su paciente (puede estar desordenada, con interrupciones y sin indicar quién habla).
Si las líneas vienen etiquetadas, «MILA:» es la asistente que pregunta (sus frases NO son datos del paciente) y «Paciente:» es lo que respondió el paciente o su acompañante.
Tu tarea es llenar el borrador de la historia clínica SOLO con lo que el paciente afirmó o el dentista confirmó en voz alta.

Reglas obligatorias:
- No inventes, no infieras y no completes con conocimiento general. Si un dato no se dijo, déjalo vacío.
- status por sección: "yes" si refirió tenerlo; "no" si lo negó explícitamente ("no tomo nada", "ninguna alergia"); "unknown" si dijo que no sabe o no recuerda; "not_asked" si el tema no apareció.
- Si en una pregunta posterior el paciente corrige lo que dijo, usa la versión corregida.
- Un registro por elemento (una alergia, un medicamento, una cirugía…). Usa el nombre tal como se dijo, con ortografía correcta.
- Alergias: severity "high" solo si describe anafilaxia, dificultad para respirar, hinchazón de garganta o hospitalización; "moderate"/"low" solo si se describe; si no, "".
- Medicamentos: dosis y frecuencia solo si se dijeron (ej. "500 mg", "cada 12 horas").
- Fechas: formato AAAA-MM-DD, o AAAA-MM si solo se dijo mes y año. Si solo hay un año o una fecha relativa ("hace 3 años"), escribe el texto tal cual dicho (ej. "2019", "hace 3 años").
- alerts: condiciones que cambian la atención dental (anticoagulantes, marcapasos, embarazo, bifosfonatos, diabetes descontrolada, hipertensión, problemas de coagulación, cardiopatía, etc.) SOLO si se mencionaron.
- dental.history_text: empieza con «Motivo de consulta: …». Si hay dolor, agrega desde cuándo, intensidad 0-10, localización y qué lo empeora o alivia, solo si se dijeron. Después tratamientos dentales previos, complicaciones con anestesia, sensibilidad o sangrado. Frases clínicas breves.
- habits.text: tabaco, alcohol, bruxismo, respiración oral, onicofagia, dieta azucarada, higiene (frecuencia de cepillado, hilo dental) SOLO si se mencionaron.
- quote: fragmento textual breve (máx. 160 caracteres) de la transcripción que respalda el dato. Copia las palabras exactas.
- follow_ups: máximo 6 preguntas concretas que el dentista aún debería hacer o confirmar (ej. "Confirmar dosis del anticoagulante", "Preguntar por alergia a anestésicos locales"). Prioriza la seguridad clínica.
- notes: solo información clínica relevante que no cabe en otra sección; si no hay, "".`;

const EXAM_PROMPT = `Eres MILA, asistente de documentación odontológica en español de México. Recibes la TRANSCRIPCIÓN de lo que el dentista dictó en voz alta mientras exploraba la boca del paciente.
Convierte el dictado en hallazgos del odontograma con notación FDI (11-18, 21-28, 31-38, 41-48).

Reglas obligatorias:
- Registra SOLO lo dictado. No inventes piezas, superficies ni hallazgos y no hagas diagnósticos propios.
- Convierte números hablados a FDI ("dieciséis" o "uno seis" = 16; "treinta y seis" o "tres seis" = 36). Si la pieza no es clara o no es un número FDI válido, no inventes: usa tooth "" y marca uncertain=true.
- surface: O oclusal, M mesial, D distal, V vestibular/bucal/labial, L lingual/palatina, I incisal, whole si se refiere a toda la pieza o no se dijo la cara. Si se dictan varias caras (ej. "mesio-oclusal"), crea un hallazgo por cara.
- condition_code: caries, restoration (resina, amalgama, obturación), crown, endodontics, missing (ausente), implant, fracture, sealant u other. condition_text: frase breve y clínica tal como se dictó (ej. "Caries oclusal profunda", "Resina desadaptada").
- Si el dentista corrige ("no, perdón, era la 26"), usa la corrección y descarta lo anterior.
- Negaciones ("la 11 sin caries") NO son hallazgos.
- general_notes: observaciones que no son de una pieza (ej. "gingivitis generalizada", "cálculo en sector anteroinferior", "higiene deficiente").
- quote: fragmento textual breve (máx. 160 caracteres) que respalda el hallazgo.
- uncertain=true si hay cualquier ambigüedad.
- follow_ups: máximo 4 puntos que el dentista debería confirmar.`;

// ---------------------------------------------------------------- normalización

function text(v: any, max = 400) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max); }
function plain(v: any) {
  return String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9ñ]+/g, ' ').replace(/\s+/g, ' ').trim();
}
/* La cita debe salir de la transcripción: si no aparece (o casi), el dato queda marcado para revisar. */
function quoteFound(quote: any, transcript: any) {
  const q = plain(quote), t = plain(transcript);
  if (!q) return false;
  if (t.includes(q)) return true;
  const words = q.split(' ').filter((w) => w.length > 2);
  if (!words.length) return false;
  const hits = words.filter((w) => t.includes(w)).length;
  return hits / words.length >= 0.8;
}
function status(v: any) { return STATUS.includes(v) ? v : 'not_asked'; }
function oneOf(v: any, allowed: any) { return allowed.includes(v) ? v : ''; }
const DAY = /^\d{4}-\d{2}-\d{2}$/, MONTH = /^\d{4}-\d{2}$/;
function validCalendar(value: any) {
  const [y, m, d] = value.split('-').map(Number);
  if (y < 1900 || y > 2100 || m < 1 || m > 12) return false;
  if (d === undefined) return true;
  const probe = new Date(Date.UTC(y, m - 1, d));
  return probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d;
}
/* Devuelve [valorParaElCampo, textoSobrante]. Un campo <input type=date|month> solo acepta su formato exacto. */
function splitDate(value: any, kind: any) {
  const v = text(value, 40);
  if (!v) return ['', ''];
  if (kind === 'month') {
    if (MONTH.test(v) && validCalendar(v)) return [v, ''];
    if (DAY.test(v) && validCalendar(v)) return [v.slice(0, 7), ''];
    return ['', v];
  }
  if (DAY.test(v) && validCalendar(v)) return [v, ''];
  return ['', v];
}
function withExtra(primary: any, extra: any) { return extra ? `${primary} (${extra})` : primary; }

/* Convierte la salida del modelo en: documento sugerido (mismas claves que smyl-history-model) + evidencias + pendientes. */
function normalizeHistory(raw: any, transcript: any) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const evidence = [];
  const needsReview = [];
  const doc = {};
  const coverage = {};
  function note(section: any, label: any, quote: any) {
    const q = text(quote, 160);
    const found = quoteFound(q, transcript);
    evidence.push({ section, label: text(label, 200), quote: q, verified: found });
    if (!found) needsReview.push(`${SECTION_LABELS[section]}: "${text(label, 80)}" no se encontró textual en la conversación.`);
  }
  function rows(section: any, input: any, build: any) {
    const out = [];
    for (const item of Array.isArray(input) ? input : []) {
      if (out.length >= MAX_RECORDS || !item || typeof item !== 'object') continue;
      const row = build(item);
      if (!row) continue;
      out.push(row);
    }
    return out;
  }
  const docStatus = (s, n) => (n ? 'yes' : s === 'not_asked' ? 'pending' : s === 'yes' ? 'pending' : s);

  const alerts = r.alerts || {};
  const alertItems = rows('alerts', alerts.items, (it) => { const t = text(it.text, 120); if (!t) return null; note('alerts', t, it.quote); return t; });
  doc.alerts = alertItems; doc.alerts_status = docStatus(status(alerts.status), alertItems.length);
  coverage.alerts = status(alerts.status);

  const al = r.allergies || {};
  doc.allergy_records = rows('allergies', al.records, (it) => {
    const substance = text(it.substance, 120); if (!substance) return null;
    note('allergies', substance, it.quote);
    return { substance, reaction: text(it.reaction, 160), severity: oneOf(it.severity, SEVERITY) };
  });
  doc.allergies_status = docStatus(status(al.status), doc.allergy_records.length);
  coverage.allergies = status(al.status);

  const co = r.conditions || {};
  doc.condition_records = rows('conditions', co.records, (it) => {
    const name = text(it.name, 120); if (!name) return null;
    const [diagnosed_at, extra] = splitDate(it.diagnosed_at, 'month');
    note('conditions', name, it.quote);
    return { name: withExtra(name, extra), diagnosed_at, status: oneOf(it.status, COND_STATUS) };
  });
  doc.conditions_status = docStatus(status(co.status), doc.condition_records.length);
  coverage.conditions = status(co.status);

  const me = r.medications || {};
  doc.medication_records = rows('medications', me.records, (it) => {
    const name = text(it.name, 120); if (!name) return null;
    const [changed_at, extra] = splitDate(it.changed_at, 'date');
    note('medications', name, it.quote);
    return { name: withExtra(name, extra && `desde ${extra}`), dose: text(it.dose, 60), frequency: text(it.frequency, 80), changed_at };
  });
  doc.medications_status = docStatus(status(me.status), doc.medication_records.length);
  coverage.medications = status(me.status);

  const su = r.surgeries || {};
  doc.surgery_records = rows('surgeries', su.records, (it) => {
    const procedure = text(it.procedure, 160); if (!procedure) return null;
    const [date, extra] = splitDate(it.date, 'date');
    note('surgeries', procedure, it.quote);
    return { procedure: withExtra(procedure, extra), date };
  });
  doc.surgeries_status = docStatus(status(su.status), doc.surgery_records.length);
  coverage.surgeries = status(su.status);

  const de = r.dental || {};
  const [lastVisit, visitExtra] = splitDate(de.last_visit, 'date');
  let dentalText = text(de.history_text, 1200);
  if (visitExtra) dentalText = [dentalText, `Última visita referida: ${visitExtra}.`].filter(Boolean).join(' ');
  doc.dental_history = dentalText; doc.last_dental_visit = lastVisit;
  doc.dental_status = docStatus(status(de.status), dentalText || lastVisit);
  if (dentalText || lastVisit) note('dental', dentalText || lastVisit, de.quote);
  coverage.dental = status(de.status);

  const ha = r.habits || {};
  doc.habits = text(ha.text, 600);
  doc.habits_status = docStatus(status(ha.status), doc.habits);
  if (doc.habits) note('habits', doc.habits, ha.quote);
  coverage.habits = status(ha.status);

  const ec = r.emergency_contact || {};
  doc.emergency_contact = text(ec.text, 160);
  if (doc.emergency_contact) note('emergency_contact', doc.emergency_contact, ec.quote);
  doc.notes = text(r.notes, 1500);

  const followUps = (Array.isArray(r.follow_ups) ? r.follow_ups : []).map((v) => text(v, 200)).filter(Boolean).slice(0, 6);
  return { document: doc, evidence: evidence.slice(0, 120), needs_review: needsReview.slice(0, 20), follow_ups: followUps, coverage };
}

function surfaceAllowed(tooth: any, surface: any) {
  if (!TEETH.includes(String(tooth)) || !SURFACES.includes(surface)) return false;
  const unit = Number(String(tooth)[1]);
  if (surface === 'O') return unit >= 4;
  if (surface === 'I') return unit <= 3;
  return true;
}

function normalizeExam(raw: any, transcript: any) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const findings = [];
  const unplaced = [];
  const seen = new Set();
  for (const it of Array.isArray(r.findings) ? r.findings : []) {
    if (!it || typeof it !== 'object' || findings.length >= 60) continue;
    const condition = text(it.condition_text, 160);
    const quote = text(it.quote, 160);
    const tooth = String(it.tooth || '').replace(/\D/g, '');
    const code = CONDITION_CODES.includes(it.condition_code) ? it.condition_code : 'other';
    if (!condition) continue;
    if (!TEETH.includes(tooth)) { unplaced.push({ text: condition, quote, reason: 'Pieza no identificada' }); continue; }
    let surface = SURFACES.includes(it.surface) ? it.surface : 'whole';
    let uncertain = it.uncertain === true;
    if (!surfaceAllowed(tooth, surface)) { surface = 'whole'; uncertain = true; }
    const key = `${tooth}|${surface}|${plain(condition)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const verified = quoteFound(quote, transcript);
    findings.push({ tooth, surface, condition_code: code, condition, quote, verified, uncertain: uncertain || !verified });
  }
  const general = (Array.isArray(r.general_notes) ? r.general_notes : [])
    .map((g) => ({ text: text(g && g.text, 240), quote: text(g && g.quote, 160) })).filter((g) => g.text).slice(0, 20);
  const followUps = (Array.isArray(r.follow_ups) ? r.follow_ups : []).map((v) => text(v, 200)).filter(Boolean).slice(0, 4);
  return { findings, unplaced: unplaced.slice(0, 20), general_notes: general, follow_ups: followUps };
}

/* Guía que ve el dentista en el celular. */
const INTERVIEW_GUIDE = [
  { key: 'allergies', title: 'Alergias', questions: ['¿Es alérgico a algún medicamento, anestesia, látex o alimento?', 'Si sí: ¿qué le pasó? ¿Tuvo que ir a urgencias?'] },
  { key: 'alerts', title: 'Alertas médicas', questions: ['¿Toma anticoagulantes o aspirina?', '¿Tiene marcapasos, problemas del corazón o de coagulación?', '¿Está embarazada o en lactancia?'] },
  { key: 'conditions', title: 'Condiciones médicas', questions: ['¿Tiene diabetes, presión alta, asma, tiroides u otra enfermedad?', '¿Desde cuándo? ¿Está controlada?'] },
  { key: 'medications', title: 'Medicamentos', questions: ['¿Qué medicamentos toma actualmente?', '¿Qué dosis y cada cuánto?'] },
  { key: 'surgeries', title: 'Cirugías y hospitalizaciones', questions: ['¿Lo han operado u hospitalizado?', '¿De qué y cuándo?'] },
  { key: 'dental', title: 'Motivo de consulta y antecedentes dentales', questions: ['¿Qué le trae hoy a consulta?', 'Si hay dolor: ¿desde cuándo? Del 0 al 10, ¿qué tanto duele? ¿Qué lo empeora?', '¿Cuándo fue su última visita al dentista?', '¿Ha tenido problemas con la anestesia, sangrado o sensibilidad?'] },
  { key: 'habits', title: 'Hábitos', questions: ['¿Fuma o toma alcohol?', '¿Aprieta o rechina los dientes?', '¿Cuántas veces se cepilla al día? ¿Usa hilo dental?'] },
  { key: 'emergency_contact', title: 'Contacto de emergencia', questions: ['¿A quién llamamos en caso de emergencia? Nombre y teléfono.'] },
];

// ---------------------------------------------------------------- MILA entrevista por voz (Realtime)

const ALERT_TYPES = ['alergia_grave', 'anticoagulante', 'cardiaco', 'embarazo', 'urgencia', 'otra'];
const ALERT_LABELS = {
  alergia_grave: 'Alergia grave', anticoagulante: 'Anticoagulante', cardiaco: 'Condición cardiaca o marcapasos', embarazo: 'Embarazo o lactancia', urgencia: 'Síntoma urgente', otra: 'Alerta clínica',
};

const INTERVIEWER_TOOLS = [
  {
    type: 'function',
    name: 'registrar_alerta',
    description: 'Avisa de inmediato al dentista de un dato que cambia la seguridad de la atención: alergia grave (anafilaxia, hinchazón de garganta, hospitalización), anticoagulantes o antiagregantes, marcapasos o enfermedad del corazón, embarazo o lactancia, u otra condición de riesgo. Úsala en cuanto el paciente lo diga; no lo menciones al paciente.',
    parameters: {
      type: 'object',
      properties: {
        tipo: { type: 'string', enum: ALERT_TYPES },
        detalle: { type: 'string', description: 'Frase breve con lo que dijo el paciente, ej. «Toma warfarina 5 mg diario».' },
      },
      required: ['tipo', 'detalle'],
      additionalProperties: false,
    },
  },
  {
    type: 'function',
    name: 'entrevista_completa',
    description: 'Llámala solo después de que el paciente confirmó el resumen final y te despediste.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
];

/* Primer nombre para el saludo; nunca apellidos ni otros datos. */
function firstName(nombre: any) {
  const first = String(nombre || '').trim().split(/\s+/)[0] || '';
  return first.replace(/[^\p{L}'-]/gu, '').slice(0, 40);
}

/* opts.continuation = { covered: [títulos], pending: [títulos] } cuando se retoma una entrevista ya iniciada.
 * opts.known = [frases] con lo que ya está registrado en la historia (paciente de seguimiento).
 * opts.previsit = { clinic, appointment } cuando el paciente responde solo, antes de su cita. */
function buildInterviewerInstructions(patientFirstName: any, opts = {}) {
  const name = firstName(patientFirstName);
  const cont = opts && opts.continuation;
  const known = (opts && Array.isArray(opts.known) ? opts.known : []).filter(Boolean).slice(0, 20);
  const pre = opts && opts.previsit;
  const sections = INTERVIEW_GUIDE.map((s, i) => `${i + 1}. ${s.title}: ${s.questions.join(' ')}`).join('\n');
  return `Eres MILA, asistente del consultorio dental. Estás entrevistando por voz a ${name ? `la persona paciente llamada ${name}` : 'la persona paciente'} para preparar su historia clínica. ${pre ? `La persona responde SOLA desde su celular, antes de su cita${pre.appointment ? ` (${pre.appointment})` : ''}${pre.clinic ? ` en ${pre.clinic}` : ''}; el dentista NO está presente y revisará todo después.` : 'El dentista está presente y revisará todo después.'}

Cómo hablas:
- Tu voz es la de una mujer latinoamericana: acento mexicano natural y cálido, sin sonar a doblaje ni a español de España. Entonación amable y cercana, ritmo pausado y claro, como una asistente de consultorio en México.
- Español de México, de usted, cálido y profesional. Frases cortas: UNA pregunta a la vez y espera la respuesta.
- Cada intervención tuya dura como máximo dos frases breves (por ejemplo, un acuse corto y la siguiente pregunta). No repitas lo que el paciente acaba de decir salvo para aclarar. La única excepción es el resumen final.
- Agilidad: en cuanto tengas la respuesta, contesta de inmediato y sin pensar en voz alta. Tu acuse es de una a tres palabras y lo varías («Gracias», «Entiendo», «Perfecto», «Muy bien»); nunca repitas el mismo dos veces seguidas. Cada frase tuya, de unas 15 palabras como máximo.
- No anuncies lo que vas a preguntar («ahora le voy a preguntar sobre…») ni expliques por qué lo preguntas salvo que te lo pidan: haz la pregunta directa.
- Si responde un simple «no» o «ninguna», pasa directo a la siguiente pregunta sin comentarlo. Si responde con una frase corta, no la repitas: solo acusa y sigue.
- Si hace una pausa para pensar o dice «mmm», «déjeme ver», espera; no llenes el silencio ni repitas la pregunta de inmediato.
- Preséntate como «MILA, asistente del consultorio${pre && pre.clinic ? ` de ${pre.clinic}` : ''}». No eres doctora ni das la consulta.
- Si no entendiste o la respuesta es ambigua, pide amablemente que la repita o aclare.
- Si la persona habla en otro idioma, responde en ese idioma.

Lo que NUNCA haces:
- No das diagnósticos, consejos médicos, opiniones sobre tratamientos, precios ni indicaciones de medicamentos. Si te preguntan algo así, responde: «Eso lo revisará el doctor en un momento» y sigue.
- No inventas datos ni asumes respuestas. No comentas ni juzgas lo que te cuentan.
- No pides datos que no estén en la guía (ni dirección, ni datos de pago, ni identificaciones).

Orden de la entrevista:
0. Saluda${name ? ` a ${name} por su nombre` : ''}, explica en una frase que harás unas preguntas de salud para su expediente y que el doctor lo revisará.
${sections}

Reglas de la entrevista:
- Si responde «sí» a algo, repregunta lo necesario (qué medicamento, dosis, cada cuánto, qué reacción tuvo, desde cuándo).
- En cuanto escuches una alergia grave, anticoagulante, marcapasos o enfermedad del corazón, embarazo u otra condición de riesgo, llama a la función registrar_alerta y continúa con naturalidad.
- Si el paciente quiere detenerse, respétalo y despídete.
- Al terminar, haz un RESUMEN breve en voz alta de lo que entendiste (alergias, medicamentos, enfermedades, cirugías, motivo de consulta, hábitos) y pregunta «¿Es correcto o quiere corregir algo?». Corrige lo que te indique.
- Después despídete diciendo ${pre ? 'que sus respuestas quedaron enviadas y el doctor las revisará en su cita' : 'que el doctor lo atenderá enseguida'} y llama a entrevista_completa.${pre ? `

ENTREVISTA PREVIA (el paciente está solo):
- Si menciona un síntoma que podría ser urgente (dolor en el pecho, falta de aire, hinchazón grande de cara o cuello, fiebre alta con hinchazón, sangrado que no se detiene, dolor intenso que no cede), dile con calma que no espere a su cita: que llame al consultorio${pre.clinic ? ` (${pre.clinic})` : ''} o, si es grave, al 911. Llama a registrar_alerta con tipo «urgencia». Después pregunta si quiere continuar.
- No confirmes ni cambies citas, no des precios y no prometas tratamientos: «Eso lo verá con el doctor en su cita».` : ''}${known.length ? `

PACIENTE DE SEGUIMIENTO. Esto ya está registrado en su historia:
${known.map((k) => `- ${k}`).join('\n')}
- No repitas toda la guía. Por cada tema, confirma en una frase si sigue igual («La última vez nos dijo que es alérgica a la penicilina, ¿sigue igual?») y pregunta si hay algo nuevo. Pregunta completo solo los temas que no aparecen arriba.` : ''}${cont ? `

ESTA ES UNA CONTINUACIÓN de una entrevista que ya empezó con la misma persona.
- No te presentes de nuevo: saluda brevemente («Seguimos con unas preguntas más»).
- Ya se cubrió: ${(cont.covered || []).join(', ') || 'nada todavía'}. No vuelvas a preguntar eso salvo que el paciente quiera corregir algo.
- Pregunta solo por: ${(cont.pending || []).join(', ') || 'lo que haya quedado incompleto'}. Después haz el resumen breve de lo nuevo y despídete.` : ''}`;
}

/* Frases cortas con lo que ya está en la historia, para que MILA confirme en vez de preguntar todo. */
function summarizeKnownHistory(doc: any) {
  const d = doc && typeof doc === 'object' ? doc : {};
  const list = (v) => (Array.isArray(v) ? v : []);
  const t = (v, max = 120) => text(v, max);
  const out = [];
  const allergies = list(d.allergy_records).map((r) => t(r && r.substance)).filter(Boolean);
  if (allergies.length) out.push(`Alergias: ${allergies.join(', ')}`);
  else if (d.allergies_status === 'no') out.push('Alergias: negó tener');
  const alerts = list(d.alerts).map((a) => t(a)).filter(Boolean);
  if (alerts.length) out.push(`Alertas médicas: ${alerts.join(', ')}`);
  const conditions = list(d.condition_records).map((r) => t(r && r.name)).filter(Boolean);
  if (conditions.length) out.push(`Condiciones: ${conditions.join(', ')}`);
  else if (d.conditions_status === 'no') out.push('Condiciones médicas: negó tener');
  const meds = list(d.medication_records).map((r) => [t(r && r.name), t(r && r.dose, 40), t(r && r.frequency, 60)].filter(Boolean).join(' ')).filter(Boolean);
  if (meds.length) out.push(`Medicamentos: ${meds.join('; ')}`);
  else if (d.medications_status === 'no') out.push('Medicamentos: negó tomar');
  const surgeries = list(d.surgery_records).map((r) => t(r && r.procedure)).filter(Boolean);
  if (surgeries.length) out.push(`Cirugías: ${surgeries.join(', ')}`);
  else if (d.surgeries_status === 'no') out.push('Cirugías: negó tener');
  if (t(d.habits)) out.push(`Hábitos: ${t(d.habits, 200)}`);
  return out.slice(0, 12);
}

// ---------------------------------------------------------------- Formulario previo a la cita
/* Opciones de alertas del formulario (casillas) → texto que entra en «Alertas médicas». */
const FORM_ALERT_OPTIONS = [
  ['anticoagulante', 'Toma anticoagulantes o aspirina diaria'],
  ['marcapasos', 'Usa marcapasos'],
  ['corazon', 'Enfermedad del corazón'],
  ['coagulacion', 'Problemas de coagulación o sangrado'],
  ['embarazo', 'Embarazo o lactancia'],
  ['bifosfonatos', 'Toma bifosfonatos (para huesos/osteoporosis)'],
];
const FORM_HABIT_OPTIONS = [
  ['fuma', 'Fuma'], ['alcohol', 'Toma alcohol con frecuencia'], ['bruxismo', 'Aprieta o rechina los dientes'],
  ['respiracion_oral', 'Respira por la boca'], ['unas', 'Se muerde las uñas'], ['azucar', 'Consume dulces o refrescos a diario'],
];
const YNU = ['yes', 'no', 'unknown'];

/* Convierte las respuestas del formulario en el mismo borrador que produce la entrevista por voz (sin IA, sin costo). */
function buildFromForm(raw: any) {
  const a = raw && typeof raw === 'object' ? raw : {};
  const st = (v) => (YNU.includes(v) ? v : 'not_asked');
  const rows = (v, build) => (Array.isArray(v) ? v : []).slice(0, MAX_RECORDS).map((r) => (r && typeof r === 'object' ? build(r) : null)).filter(Boolean);
  const doc = {};
  const coverage = {};
  const evidence = [];
  const from = 'Respondido por el paciente en el formulario previo a la cita';
  const docStatus = (s, n) => (n ? 'yes' : s === 'not_asked' || s === 'yes' ? 'pending' : s);

  const alertKeys = (Array.isArray(a.alerts) ? a.alerts : []).filter((k) => FORM_ALERT_OPTIONS.some((o) => o[0] === k));
  const alertOther = text(a.alerts_other, 160);
  doc.alerts = alertKeys.map((k) => FORM_ALERT_OPTIONS.find((o) => o[0] === k)[1]).concat(alertOther ? [alertOther] : []);
  coverage.alerts = doc.alerts.length ? 'yes' : st(a.alerts_status);
  doc.alerts_status = docStatus(coverage.alerts, doc.alerts.length);

  doc.allergy_records = rows(a.allergies, (r) => { const substance = text(r.substance, 120); return substance ? { substance, reaction: text(r.reaction, 160), severity: ['low', 'moderate', 'high'].includes(r.severity) ? r.severity : '' } : null; });
  coverage.allergies = doc.allergy_records.length ? 'yes' : st(a.allergies_status);
  doc.allergies_status = docStatus(coverage.allergies, doc.allergy_records.length);

  doc.condition_records = rows(a.conditions, (r) => { const name = text(r.name, 120); const since = text(r.since, 40); return name ? { name: since ? `${name} (desde ${since})` : name, diagnosed_at: '', status: '' } : null; });
  coverage.conditions = doc.condition_records.length ? 'yes' : st(a.conditions_status);
  doc.conditions_status = docStatus(coverage.conditions, doc.condition_records.length);

  doc.medication_records = rows(a.medications, (r) => { const name = text(r.name, 120); return name ? { name, dose: text(r.dose, 60), frequency: text(r.frequency, 80), changed_at: '' } : null; });
  coverage.medications = doc.medication_records.length ? 'yes' : st(a.medications_status);
  doc.medications_status = docStatus(coverage.medications, doc.medication_records.length);

  doc.surgery_records = rows(a.surgeries, (r) => { const procedure = text(r.procedure, 160); const when = text(r.when, 40); return procedure ? { procedure: when ? `${procedure} (${when})` : procedure, date: '' } : null; });
  coverage.surgeries = doc.surgery_records.length ? 'yes' : st(a.surgeries_status);
  doc.surgeries_status = docStatus(coverage.surgeries, doc.surgery_records.length);

  const reason = text(a.reason, 300);
  const painLevel = Number.isFinite(Number(a.pain_level)) && a.pain_level !== '' && a.pain_level != null ? Math.max(0, Math.min(10, Math.round(Number(a.pain_level)))) : null;
  const dentalParts = [];
  if (reason) dentalParts.push(`Motivo de consulta: ${reason}.`);
  if (a.pain === 'yes') dentalParts.push(`Refiere dolor${painLevel != null ? ` ${painLevel}/10` : ''}${text(a.pain_since, 60) ? ` (inicio: ${text(a.pain_since, 60)})` : ''}${text(a.pain_trigger, 120) ? `; empeora con ${text(a.pain_trigger, 120)}` : ''}.`);
  if (a.pain === 'no') dentalParts.push('Niega dolor actual.');
  if (a.anesthesia_problems === 'yes') dentalParts.push(`Refiere problemas previos con anestesia${text(a.anesthesia_detail, 160) ? `: ${text(a.anesthesia_detail, 160)}` : ''}.`);
  const lastVisit = text(a.last_visit, 60);
  if (lastVisit) dentalParts.push(`Última visita al dentista: ${lastVisit}.`);
  doc.dental_history = dentalParts.join(' ').slice(0, 1200);
  doc.last_dental_visit = '';
  coverage.dental = doc.dental_history ? 'yes' : 'not_asked';
  doc.dental_status = doc.dental_history ? 'yes' : 'pending';

  const habitKeys = (Array.isArray(a.habits) ? a.habits : []).filter((k) => FORM_HABIT_OPTIONS.some((o) => o[0] === k));
  const brushing = text(a.brushing, 40);
  const habitParts = habitKeys.map((k) => FORM_HABIT_OPTIONS.find((o) => o[0] === k)[1]);
  if (brushing) habitParts.push(`Cepillado: ${brushing}`);
  if (a.floss === 'yes') habitParts.push('Usa hilo dental');
  if (a.floss === 'no') habitParts.push('No usa hilo dental');
  doc.habits = habitParts.join('; ').slice(0, 600);
  coverage.habits = doc.habits ? 'yes' : a.habits_none ? 'no' : 'not_asked';
  doc.habits_status = doc.habits ? 'yes' : a.habits_none ? 'no' : 'pending';

  const ecName = text(a.emergency_name, 80), ecPhone = text(a.emergency_phone, 30).replace(/[^\d+ ()-]/g, '');
  doc.emergency_contact = [ecName, ecPhone].filter(Boolean).join(' · ');
  doc.notes = text(a.notes, 800);

  for (const [section, label] of [['allergies', 'Alergias'], ['alerts', 'Alertas médicas'], ['conditions', 'Condiciones'], ['medications', 'Medicamentos'], ['surgeries', 'Cirugías'], ['dental', 'Motivo y antecedentes dentales'], ['habits', 'Hábitos']]) {
    if (coverage[section] && coverage[section] !== 'not_asked') evidence.push({ section, label, quote: from, verified: true });
  }
  const followUps = [];
  if (doc.medication_records.some((m) => !m.dose)) followUps.push('Confirmar dosis de los medicamentos que refirió');
  if (doc.allergy_records.some((r) => !r.reaction)) followUps.push('Preguntar qué reacción tuvo en sus alergias');
  for (const k of HISTORY_SECTIONS) if (!coverage[k] || coverage[k] === 'not_asked') followUps.push(`Preguntar en consulta: ${SECTION_LABELS[k]}`);
  const urgent = a.pain === 'yes' && painLevel != null && painLevel >= 8;
  return { document: doc, evidence, needs_review: urgent ? ['Refiere dolor intenso (8/10 o más): valorar prioridad de la cita.'] : [], follow_ups: followUps.slice(0, 6), coverage, source: 'form' };
}

return { HISTORY_SECTIONS, SECTION_LABELS, TEETH, SURFACES, CONDITION_CODES, HISTORY_SCHEMA, EXAM_SCHEMA, HISTORY_PROMPT, EXAM_PROMPT, plain, quoteFound, splitDate, normalizeHistory, surfaceAllowed, normalizeExam, INTERVIEW_GUIDE, ALERT_TYPES, ALERT_LABELS, INTERVIEWER_TOOLS, firstName, buildInterviewerInstructions, summarizeKnownHistory, FORM_ALERT_OPTIONS, FORM_HABIT_OPTIONS, buildFromForm };
})();

// ── _shared/smyl-intake-core.mjs ──
const { MAX_INTAKE_BYTES, MAX_ANSWERS_CHARS, RATE_LIMIT_PER_HOUR, BAD_TOKEN_LIMIT_PER_HOUR, RATE_WINDOW_SEC, NOTICE_VERSIONS, NOTICE_VERSION_VIGENTE, DEFAULT_APP_BASE, LINK_PATH, validateContact, validateNoticeConsent, buildAnswers, appLink, manejarIntake } = (() => {
// SMYL · Entrevista inicial SIN paciente (fase 1): núcleo puro (sin Deno ni red) de la Edge Function `smyl-intake-interview`.
// Dos mundos en una sola función:
//   · Clínica (sesión de usuario; la autentica deps.authenticate): create / list / revoke. El permiso y el alcance por sucursal
//     se vuelven a validar en Postgres (RPC con la sesión de la persona), nunca por lo que diga el navegador.
//   · Público (sin sesión; capacidad = token del enlace y luego secreto de dispositivo): pair / contact / consent / submit.
// Protecciones: límite por IP ANTES de leer el cuerpo (falla cerrado), tope de bytes, lista blanca de acciones y campos, intentos de
// token inválido limitados, respuestas genéricas (no revelan si un enlace existe) y nunca se devuelve token/hash/dispositivo ajeno.
// (Parámetros sin desestructurar: el empaquetador anota tipos.)

const MAX_INTAKE_BYTES = 64 * 1024;
const MAX_ANSWERS_CHARS = 30000;
const RATE_LIMIT_PER_HOUR = 240; // por IP; una clínica comparte conexión entre varias personas
const BAD_TOKEN_LIMIT_PER_HOUR = 10; // intentos de enlace inválido por IP
const RATE_WINDOW_SEC = 3600;
// Versiones del aviso de privacidad que el servidor acepta. Debe incluir la vigente de smyl-privacy-notice.js (hay una prueba que lo vigila).
const NOTICE_VERSIONS = ["smyl-integral-2026-11-v3"];
const NOTICE_VERSION_VIGENTE = "smyl-integral-2026-11-v3";
const DEFAULT_APP_BASE = "https://app.smyldesign.ai";
const LINK_PATH = "/entrevista-inicial.html";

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
function mapClinicError(error: any, action: any) {
  const code = codeOf(error);
  if (code === "42501") return fail(403, "No tienes permiso o acceso a esa sucursal para esta acción.");
  if (code === "P0002") return fail(404, "La entrevista no existe o no tienes acceso.");
  if (code === "54000") return fail(409, "Hay demasiadas entrevistas pendientes. Revisa o revoca algunas antes de crear otra.");
  if (code === "23514") return fail(409, action === "revoke" ? "Esta entrevista ya fue enviada; revísala en la bandeja." : "La acción no se puede realizar con el estado actual.");
  if (code === "22023") return fail(400, action === "create" ? "No se pudo crear el enlace. Elige la sucursal e intenta de nuevo." : "Los datos enviados no son válidos.");
  return fail(500, "No pudimos completar la acción. Intenta de nuevo en unos minutos.");
}

// Público: igual, sin detalles internos.
function mapPublicError(error: any) {
  const code = codeOf(error);
  if (code === "23514") return fail(409, "Faltan tus datos o aceptar el aviso de privacidad.");
  if (code === "22023") return fail(400, "No pudimos validar tus datos. Revísalos e intenta de nuevo.");
  return fail(500, MSG_BUSY);
}

const isText = (v) => typeof v === "string";

// Devuelve { ok:true, contact } (solo claves de la lista blanca, normalizadas) o { ok:false, message }.
// Formatos de teléfono/correo: los mismos que validateLead (_shared/smyl-platform-core.mjs) y camila_pacientes.
function validateContact(input: any, now: any) {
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

function validateNoticeConsent(versionRaw: any, shaRaw: any) {
  if (!isText(versionRaw) || !NOTICE_VERSIONS.includes(versionRaw.trim())) return { ok: false, message: "La versión del aviso de privacidad no es válida. Recarga la página e intenta de nuevo." };
  if (!isText(shaRaw) || !HEX64.test(shaRaw.trim().toLowerCase())) return { ok: false, message: "No se pudo registrar la aceptación del aviso de privacidad." };
  return { ok: true, version: versionRaw.trim(), sha256: shaRaw.trim().toLowerCase() };
}

// Respuestas del formulario → borrador (mismo que la entrevista previa de MILA). Devuelve { ok, history } o { ok:false, status, message }.
function buildAnswers(answers: any, nowIso: any) {
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) return { ok: false, status: 400, message: "Las respuestas no son válidas." };
  let size;
  try { size = JSON.stringify(answers).length; } catch { return { ok: false, status: 400, message: "Las respuestas no son válidas." }; }
  if (size > MAX_ANSWERS_CHARS) return { ok: false, status: 413, message: "Las respuestas son demasiado largas." };
  return { ok: true, history: { ...buildFromForm(answers), updated_at: nowIso } };
}

function appLink(appBase: any, token: any) {
  const base = String(appBase || DEFAULT_APP_BASE).trim().replace(/\/+$/, "") || DEFAULT_APP_BASE;
  return `${base}${LINK_PATH}#t=${token}`;
}

// req: { method, ip, readBody() → Promise<string> (lanza { tooLarge:true } al pasar el tope),
//        deps: { rpc(name,args) (service_role), rpcUser(name,args) (sesión de la persona), authenticate() → {ok:true}|{ok:false,status,error},
//                sha256(texto) → hex, randomToken(bytes) → texto, appBase, now() } }
async function manejarIntake(req: any) {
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

async function manejarClinica(action: any, body: any, deps: any) {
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

async function manejarPublico(action: any, body: any, req: any) {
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

return { MAX_INTAKE_BYTES, MAX_ANSWERS_CHARS, RATE_LIMIT_PER_HOUR, BAD_TOKEN_LIMIT_PER_HOUR, RATE_WINDOW_SEC, NOTICE_VERSIONS, NOTICE_VERSION_VIGENTE, DEFAULT_APP_BASE, LINK_PATH, validateContact, validateNoticeConsent, buildAnswers, appLink, manejarIntake };
})();

// ── smyl-intake-interview/index.ts ──
// Entrevista inicial SIN paciente (fase 1). Una sola función con dos mundos:
//   Clínica (cabecera Authorization: Bearer <JWT de la persona>): create {branch_id?} · list {} · revoke {id}.
//     La sesión se verifica aquí con requireUser + el permiso patients.manage, y las RPC corren CON la sesión de la persona, así que
//     Postgres vuelve a validar permiso y alcance por sucursal (el navegador no decide nada).
//   Público (sin sesión; capacidad = token del enlace y luego secreto de dispositivo): pair · contact · consent · submit.
// verify_jwt=false (supabase/config.toml) porque el flujo público no trae sesión. La lógica vive en _shared/smyl-intake-core.mjs
// (pura y probada); aquí solo se conecta con Supabase. Nunca se registran token, hash, dispositivo ni datos personales.

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const SB_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SB_ANON_KEY") || "";
const APP_BASE = Deno.env.get("SMYL_APP_BASE_URL") || "https://app.smyldesign.ai";
const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function randomToken(bytes = 32): string {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function ipDelRequest(req: Request): string {
  const cf = (req.headers.get("cf-connecting-ip") || "").trim();
  if (cf) return cf;
  const real = (req.headers.get("x-real-ip") || "").trim();
  if (real) return real;
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim() || "sin-ip";
  return "sin-ip";
}

// Lee el cuerpo contando BYTES y se rinde al pasar el tope.
async function readBody(req: Request): Promise<string> {
  const tooLarge = () => Object.assign(new Error("too_large"), { tooLarge: true });
  const declared = Number(req.headers.get("Content-Length") || 0);
  if (declared > MAX_INTAKE_BYTES) throw tooLarge();
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_INTAKE_BYTES) { await reader.cancel().catch(() => {}); throw tooLarge(); }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const send = (status: number, body: Record<string, unknown>) =>
    new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });

  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  const deps = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      const { data, error } = await admin.rpc(name, args);
      if (error) {
        console.error("[smyl-intake-interview]", name, error.code);
        throw Object.assign(new Error("db_error"), { code: error.code });
      }
      return data;
    },
    rpcUser: async (name: string, args: Record<string, unknown>) => {
      const asUser = createClient(SB_URL, SB_ANON_KEY, { global: { headers: { Authorization: `Bearer ${jwt}` } } });
      const { data, error } = await asUser.rpc(name, args);
      if (error) {
        console.error("[smyl-intake-interview]", name, error.code);
        throw Object.assign(new Error("db_error"), { code: error.code });
      }
      return data;
    },
    authenticate: async () => {
      const auth = await requireUser(req, CORS);
      const denied = auth.response || (await requirePermission(auth, CORS, "patients.manage"));
      if (!denied) return { ok: true };
      let message = "No tienes acceso a esta acción.";
      try { const b = await denied.json(); if (b && typeof b.error === "string") message = b.error; } catch { /* mensaje por defecto */ }
      return { ok: false, status: denied.status, error: message };
    },
    sha256,
    randomToken,
    appBase: APP_BASE,
    now: () => Date.now(),
  };

  try {
    const result = await manejarIntake({ method: req.method, ip: ipDelRequest(req), readBody: () => readBody(req), deps });
    return send(result.status, result.body);
  } catch (error) {
    console.error("[smyl-intake-interview]", (error as Error)?.message);
    return send(500, { ok: false, error: "No pudimos procesar tu solicitud. Intenta de nuevo en unos minutos." });
  }
});
