// ARCHIVO GENERADO por scripts/bundle-edge-function.mjs — no lo edites a mano.
// Es supabase/functions/whatsapp-templates/index.ts con sus archivos de _shared incluidos,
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

// ── _shared/lana-contract.mjs ──
const { SMYL_LANA_CONTRACT_VERSION, normalizeLanaPath, lanaContractHeaders, SMYL_PRODUCT, readLanaContract, decideLanaLink } = (() => {
const SMYL_LANA_CONTRACT_VERSION = "1.6";

const ALLOWED_ROOTS = new Set([
  "attention",
  "channels",
  "context",
  "contract",
  "conversations",
  "ia",
  "inbox",
  "payments",
  "training",
]);

function normalizeLanaPath(input: any) {
  const raw = String(input || "").trim();
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) {
    throw new Error("Ruta LANA no permitida.");
  }

  const rawPath = raw.split(/[?#]/, 1)[0];
  let rawSegments;
  try {
    rawSegments = rawPath.split("/").filter(Boolean).map((segment) => decodeURIComponent(segment));
  } catch {
    throw new Error("Ruta LANA no permitida.");
  }
  if (rawSegments.some((segment) => segment === "." || segment === "..")) {
    throw new Error("Ruta LANA no permitida.");
  }

  const parsed = new URL(raw, "https://lana.invalid");
  if (parsed.origin !== "https://lana.invalid" || parsed.username || parsed.password || parsed.hash) {
    throw new Error("Ruta LANA no permitida.");
  }

  const segments = parsed.pathname.split("/").filter(Boolean);
  if (!segments.length) throw new Error("Ruta LANA no permitida.");
  if (!ALLOWED_ROOTS.has(segments[0])) throw new Error("Endpoint LANA no permitido.");

  return `${parsed.pathname}${parsed.search}`;
}

function lanaContractHeaders() {
  return { "X-SMYL-LANA-Contract-Version": SMYL_LANA_CONTRACT_VERSION };
}

// ── Aislamiento de contexto SMYL ↔ LANA ─────────────────────────────────────────────────────────────
// SMYL usa el motor de chat de LANA, pero cada clínica debe vivir en SU PROPIO tenant de LANA, marcado como producto
// "smyl": así el asistente usa el contexto y las herramientas dentales, nunca el catálogo/pedidos/precios comerciales.
// LANA declara esa marca en `GET /contract` → `contract.product` (y `contract.tenant_id`).
const SMYL_PRODUCT = "smyl";

// Interpreta la respuesta de /contract. Devuelve el producto y el id del tenant LANA, o null si LANA aún no los informa.
function readLanaContract(body: any) {
  const contract = body && typeof body === "object" && body.contract && typeof body.contract === "object" ? body.contract : null;
  const product = contract && typeof contract.product === "string" ? contract.product.trim().toLowerCase().slice(0, 40) : null;
  const rawTenant = contract && typeof contract.tenant_id === "string" ? contract.tenant_id.trim().toLowerCase() : "";
  const lanaTenantId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(rawTenant) ? rawTenant : null;
  return { product: product || null, lanaTenantId };
}

// Decide si un tenant de LANA puede vincularse a una clínica de SMYL.
//  - strict (código de enlace manual): exige que LANA confirme product === "smyl"; sin confirmación se rechaza.
//  - no strict (alta automática o verificación de un enlace ya existente): sólo se rechaza un producto distinto de "smyl";
//    si LANA aún no informa el producto, se acepta pero queda marcado como "sin verificar".
// Resultado: { ok, verified, code, message }
function decideLanaLink(info: any, { strict }) {
  const product = info && info.product ? info.product : null;
  if (product === SMYL_PRODUCT) return { ok: true, verified: true, code: "", message: "" };
  if (product) {
    return { ok: false, verified: false, code: "wrong_product", message: "Este código pertenece a una cuenta comercial de LANA y no se puede usar en SMYL. Usa la activación automática." };
  }
  if (strict) {
    return { ok: false, verified: false, code: "product_unconfirmed", message: "LANA no confirmó que este código sea de una cuenta SMYL. Usa la activación automática o pide soporte." };
  }
  return { ok: true, verified: false, code: "", message: "" };
}

return { SMYL_LANA_CONTRACT_VERSION, normalizeLanaPath, lanaContractHeaders, SMYL_PRODUCT, readLanaContract, decideLanaLink };
})();

// ── _shared/lana-crypto-core.mjs ──
const { LEGACY_KEY_VERSION, readKeyring, storedKeyVersion, encryptLanaKey, decryptLanaKey, reencryptIfNeeded } = (() => {
// Cifrado de la credencial de LANA con rotación de llave (sin dependencias de Deno: se prueba en Node).
//
// Variables de entorno:
//   SMYL_LANA_ENCRYPTION_KEY                 llave vigente (32 bytes en base64)
//   SMYL_LANA_ENCRYPTION_KEY_VERSION         etiqueta de la vigente (por omisión "1")
//   SMYL_LANA_ENCRYPTION_KEY_PREVIOUS        llave anterior, solo mientras dura la rotación (opcional)
//   SMYL_LANA_ENCRYPTION_KEY_PREVIOUS_VERSION etiqueta de la anterior (por omisión: la vigente menos 1 si es número)
//
// Cada credencial guarda `key_version`. Las anteriores a este cambio no la tienen y se tratan como la versión "1".

const LEGACY_KEY_VERSION = "1";

function bytesToBase64(bytes: any) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(value: any) {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function cleanVersion(value: any) {
  const text = String(value ?? "").trim();
  if (!/^[A-Za-z0-9._-]{1,32}$/.test(text)) return "";
  return text;
}

function readKeyring(env = {}) {
  const currentB64 = String(env.SMYL_LANA_ENCRYPTION_KEY || "").trim();
  if (!currentB64) throw new Error("SMYL_LANA_ENCRYPTION_KEY no configurada.");
  const currentVersion = cleanVersion(env.SMYL_LANA_ENCRYPTION_KEY_VERSION || LEGACY_KEY_VERSION);
  if (!currentVersion) throw new Error("SMYL_LANA_ENCRYPTION_KEY_VERSION no es válida.");
  const keys = [{ version: currentVersion, b64: currentB64, current: true }];
  const previousB64 = String(env.SMYL_LANA_ENCRYPTION_KEY_PREVIOUS || "").trim();
  if (previousB64) {
    let previousVersion = cleanVersion(env.SMYL_LANA_ENCRYPTION_KEY_PREVIOUS_VERSION);
    if (!previousVersion && /^\d+$/.test(currentVersion) && Number(currentVersion) > 1) previousVersion = String(Number(currentVersion) - 1);
    if (!previousVersion) throw new Error("Falta SMYL_LANA_ENCRYPTION_KEY_PREVIOUS_VERSION.");
    if (previousVersion === currentVersion) throw new Error("La llave anterior y la vigente no pueden tener la misma versión.");
    if (previousB64 === currentB64) throw new Error("La llave anterior es igual a la vigente.");
    keys.push({ version: previousVersion, b64: previousB64, current: false });
  }
  for (const key of keys) {
    if (base64ToBytes(key.b64).length !== 32) throw new Error(`La llave de versión ${key.version} debe contener 32 bytes.`);
  }
  return { keys, currentVersion };
}

function storedKeyVersion(lana: any) {
  return cleanVersion(lana?.key_version) || LEGACY_KEY_VERSION;
}

async function importKey(subtle: any, key: any, usages: any) {
  return subtle.importKey("raw", base64ToBytes(key.b64), "AES-GCM", false, usages);
}

async function encryptLanaKey(apiKey: any, keyring: any, { subtle = globalThis.crypto.subtle, random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n)) } = {}) {
  const current = keyring.keys.find((key) => key.current);
  const iv = random(12);
  const encrypted = await subtle.encrypt({ name: "AES-GCM", iv }, await importKey(subtle, current, ["encrypt"]), new TextEncoder().encode(apiKey));
  return { ciphertext: bytesToBase64(new Uint8Array(encrypted)), iv: bytesToBase64(iv), key_version: current.version };
}

// Primero la llave que la credencial dice tener; si falla (p. ej. una versión mal anotada) prueba las demás.
async function decryptLanaKey(lana: any, keyring: any, { subtle = globalThis.crypto.subtle } = {}) {
  const wanted = storedKeyVersion(lana);
  const ordered = [...keyring.keys].sort((a, b) => Number(b.version === wanted) - Number(a.version === wanted));
  const iv = base64ToBytes(lana.api_key_iv);
  const data = base64ToBytes(lana.api_key_ciphertext);
  for (const key of ordered) {
    try {
      const clear = await subtle.decrypt({ name: "AES-GCM", iv }, await importKey(subtle, key, ["decrypt"]), data);
      return { apiKey: new TextDecoder().decode(clear), key_version: key.version, needsReencrypt: !key.current };
    } catch { /* siguiente llave */ }
  }
  throw new Error("No se pudo descifrar la credencial de LANA con las llaves configuradas.");
}

// Devuelve la credencial ya cifrada con la llave vigente (o null si ya lo estaba).
async function reencryptIfNeeded(lana: any, keyring: any, deps = {}) {
  const decrypted = await decryptLanaKey(lana, keyring, deps);
  const stale = decrypted.needsReencrypt || storedKeyVersion(lana) !== keyring.currentVersion || !lana.key_version;
  if (!stale) return null;
  const encrypted = await encryptLanaKey(decrypted.apiKey, keyring, deps);
  return { ...lana, api_key_ciphertext: encrypted.ciphertext, api_key_iv: encrypted.iv, key_version: encrypted.key_version };
}

return { LEGACY_KEY_VERSION, readKeyring, storedKeyVersion, encryptLanaKey, decryptLanaKey, reencryptIfNeeded };
})();

// ── _shared/lana-linked.ts ──
const { LANA_API_BASE, linkedLanaApiKey, lanaRequest, smylAdmin } = (() => {

const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const LANA_API_BASE = "https://lgjdzaqjrmmzyrenevfm.supabase.co/functions/v1/camila-api";
const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);

type LanaConfig = {
  api_key_ciphertext: string;
  api_key_iv: string;
  key_version?: string;
  estado: string;
};

function keyring() {
  return readKeyring({
    SMYL_LANA_ENCRYPTION_KEY: Deno.env.get("SMYL_LANA_ENCRYPTION_KEY"),
    SMYL_LANA_ENCRYPTION_KEY_VERSION: Deno.env.get("SMYL_LANA_ENCRYPTION_KEY_VERSION"),
    SMYL_LANA_ENCRYPTION_KEY_PREVIOUS: Deno.env.get("SMYL_LANA_ENCRYPTION_KEY_PREVIOUS"),
    SMYL_LANA_ENCRYPTION_KEY_PREVIOUS_VERSION: Deno.env.get("SMYL_LANA_ENCRYPTION_KEY_PREVIOUS_VERSION"),
  });
}

async function linkedLanaApiKey(tenantId: string): Promise<string> {
  const { data, error } = await admin.from("camila_tenants").select("config").eq("id", tenantId).maybeSingle();
  if (error || !data) throw new Error("No se pudo consultar la configuración de la clínica.");
  const config = data.config && typeof data.config === "object" ? data.config as Record<string, unknown> : {};
  const integrations = config.integraciones && typeof config.integraciones === "object"
    ? config.integraciones as Record<string, unknown> : {};
  const lana = integrations.lana && typeof integrations.lana === "object"
    ? integrations.lana as Partial<LanaConfig> : null;
  if (!lana?.api_key_ciphertext || !lana.api_key_iv || lana.estado !== "conectada") {
    throw new Error("LANA todavía no está conectada o requiere atención.");
  }
  // Descifra con la llave vigente o, durante una rotación, con la anterior. La reescritura con la llave nueva la hace lana-connection.
  return (await decryptLanaKey(lana as LanaConfig, keyring())).apiKey;
}

async function lanaRequest(
  tenantId: string,
  path: string,
  init: RequestInit = {},
  timeoutMs = 12000,
): Promise<{ response: Response; body: Record<string, unknown> }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const safePath = normalizeLanaPath(path);
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${await linkedLanaApiKey(tenantId)}`);
    headers.set("Accept", "application/json");
    if (!(init.body instanceof FormData)) headers.set("Content-Type", "application/json");
    for (const [name, value] of Object.entries(lanaContractHeaders())) headers.set(name, value);
    const response = await fetch(`${LANA_API_BASE}${safePath}`, {
      ...init,
      headers,
      signal: controller.signal,
    });
    const body = await response.json().catch(() => ({})) as Record<string, unknown>;
    return { response, body };
  } finally {
    clearTimeout(timer);
  }
}


return { LANA_API_BASE, linkedLanaApiKey, lanaRequest, smylAdmin: admin };
})();

// ── _shared/whatsapp-template-catalog.mjs ──
const { LANGUAGE, GROUPS, TEMPLATES, RULES, OPT_OUT_FOOTER, validate, fill, formatForLana } = (() => {
// ARCHIVO GENERADO por scripts/sync-template-catalog.mjs a partir de smyl-template-catalog.js: no lo edites.
const catalog = (function () {
  'use strict';

  var LANGUAGE = { code: 'es_MX', label: 'Español (México)' };
  var OPT_OUT_FOOTER = 'Responde BAJA para no recibir más mensajes';

  var GROUPS = [
    { id: 'citas', label: 'Citas', description: 'Confirmaciones, recordatorios, cambios y asistencia.' },
    { id: 'tratamiento', label: 'Tratamientos y seguimiento', description: 'Indicaciones, controles y continuidad después de la consulta.' },
    { id: 'pagos', label: 'Pagos y facturación', description: 'Cotizaciones, saldos, comprobantes y CFDI.' },
    { id: 'datos', label: 'Documentos y expediente', description: 'Datos de contacto, formatos y documentos pendientes.' },
    { id: 'equipo', label: 'Equipo y operación', description: 'Avisos internos para profesionales y coordinación de agenda.' },
    { id: 'marketing', label: 'Reactivación y campañas', description: 'Mensajes promocionales únicamente para pacientes con autorización.' }
  ];

  // Qué dato de SMYL va en cada variable (coincide con las fuentes del recordatorio automático).
  var V = {
    nombre: { label: 'Nombre del paciente', source: 'patient_first_name', example: 'Ana' },
    clinica: { label: 'Nombre de la clínica', source: 'clinic', example: 'Clínica Dental Sonríe' },
    fecha: { label: 'Fecha de la cita', source: 'date', example: 'martes 21 de octubre' },
    hora: { label: 'Hora de la cita', source: 'time', example: '10:30 a.m.' },
    servicio: { label: 'Servicio', source: 'service', example: 'valoración dental' },
    sucursal: { label: 'Sucursal', source: 'branch', example: 'Sucursal Centro' },
    telefono: { label: 'Teléfono de la sucursal', source: 'branch_phone', example: '55 1234 5678' }
  };
  function text(label: any, example: any) { return { label: label, source: 'text', example: example }; }
  function pick() { return Array.prototype.slice.call(arguments).map(function (key: any) { return V[key]; }); }
  function quick() { return Array.prototype.slice.call(arguments).map(function (label: any) { return { type: 'QUICK_REPLY', text: label }; }); }

  function utility(id: any, group: any, title: any, when: any, body: any, variables: any, extra: any) {
    return Object.assign({ id: id, group: group, category: 'UTILITY', title: title, when: when, header: '', body: body, footer: '', buttons: [], variables: variables, note: '' }, extra || {});
  }
  function marketing(id: any, title: any, when: any, body: any, variables: any, extra: any) {
    return Object.assign({ id: id, group: 'marketing', category: 'MARKETING', title: title, when: when, header: '', body: body, footer: OPT_OUT_FOOTER, buttons: [], variables: variables, note: '' }, extra || {});
  }

  var TEMPLATES = [
    // ── Utilidad · Citas y recordatorios ─────────────────────────────────
    utility('recordatorio_cita_24h_v1', 'citas', 'Recordatorio de cita (24 horas antes)',
      'Es la que usa el recordatorio automático de la Agenda. Solicítala primero.',
      'Hola {{1}}, te recordamos tu cita el {{2}} a las {{3}} en {{4}}. Responde a este mensaje si necesitas cambiarla.',
      pick('nombre', 'fecha', 'hora', 'clinica'), { automatic: true, recommended: true }),
    utility('recordatorio_cita_confirmar_v1', 'citas', 'Recordatorio con botones para confirmar',
      'Igual que el recordatorio de 24 horas, pero el paciente responde con un toque.',
      'Hola {{1}}, te recordamos tu cita el {{2}} a las {{3}} en {{4}}. Elige una opción para que podamos organizar la agenda.',
      pick('nombre', 'fecha', 'hora', 'clinica'), { buttons: quick('Confirmo mi asistencia', 'Necesito reprogramar') }),
    utility('recordatorio_cita_mismo_dia_v1', 'citas', 'Recordatorio el mismo día',
      'Unas horas antes de la cita.',
      'Hola {{1}}, hoy tienes cita a las {{2}} en {{3}}. Te esperamos; si vas a llegar tarde o no puedes asistir, avísanos respondiendo a este mensaje.',
      pick('nombre', 'hora', 'clinica')),
    utility('cita_confirmada_v1', 'citas', 'Confirmación de cita',
      'Justo después de agendar la cita.',
      'Hola {{1}}, tu cita en {{2}} quedó confirmada para el {{3}} a las {{4}}. Si necesitas cambiarla, responde a este mensaje con anticipación.',
      pick('nombre', 'clinica', 'fecha', 'hora')),
    utility('cita_solicitud_recibida_v1', 'citas', 'Solicitud de cita recibida',
      'Cuando el paciente pide una cita y el equipo aún debe confirmarla.',
      'Hola {{1}}, recibimos tu solicitud de cita para {{2}}. Nuestro equipo la revisará y te confirmará el horario por este medio en breve.',
      pick('nombre', 'servicio')),
    utility('agenda_solicitud_pendiente_v1', 'equipo', 'Solicitud de WhatsApp por aprobar',
      'Para avisar al profesional vinculado que tiene una solicitud pendiente en Agenda.',
      'Tienes una solicitud de cita pendiente para el {{1}} a las {{2}} en {{3}}. Abre SMYL y revisa Agenda → Por aprobar para responder.',
      pick('fecha', 'hora', 'sucursal')),
    utility('cita_confirmacion_profesional_v1', 'equipo', 'Nueva cita para confirmar',
      'Cuando SMYL necesita que el profesional confirme una solicitud antes de ofrecerla al paciente.',
      'Nueva cita por confirmar para el {{1}} a las {{2}} en {{3}}. El espacio solicitado dura {{4}}. Revisa tu agenda y elige una opción para que SMYL pueda continuar con la solicitud.',
      [V.fecha, V.hora, V.sucursal, text('Duración', '60 minutos')],
      { buttons: quick('Confirmar', 'Cambiar horario', 'Rechazar'), note: 'No incluye nombre, diagnóstico ni tratamiento del paciente.', recommended: true }),
    utility('cita_propuesta_paciente_v1', 'citas', 'Propuesta de horario al paciente',
      'Después de que el profesional elige un horario disponible.',
      'Hola {{1}}, el profesional propone atenderte en {{2}} el {{3}} a las {{4}}. El horario estará apartado durante {{5}} mientras respondes. Elige una opción para continuar con tu solicitud.',
      [V.nombre, V.sucursal, V.fecha, V.hora, text('Tiempo de reserva', '10 minutos')],
      { buttons: quick('Aceptar', 'Ver otras opciones', 'Hablar con clínica'), recommended: true }),
    utility('cita_opciones_horario_v1', 'citas', 'Opciones de horario',
      'Para proponer horarios disponibles desde Mensajes.',
      'Hola {{1}}, tenemos disponibles estos horarios para tu cita en {{2}}: {{3}}. Responde con la opción que prefieras y la reservamos.',
      [V.nombre, V.clinica, text('Horarios propuestos', 'martes 21 a las 10:00, miércoles 22 a las 16:30 o jueves 23 a las 12:00')]),
    utility('cita_reprogramada_v1', 'citas', 'Cita reprogramada',
      'Cuando mueves la cita a otro día u hora.',
      'Hola {{1}}, tu cita en {{2}} se reprogramó para el {{3}} a las {{4}}. Si ese horario no te funciona, responde a este mensaje y buscamos otro.',
      pick('nombre', 'clinica', 'fecha', 'hora')),
    utility('cita_cancelada_clinica_v1', 'citas', 'Cita cancelada por la clínica',
      'Cuando la clínica debe cancelar y ofrecer una nueva fecha.',
      'Hola {{1}}, lamentamos informarte que tuvimos que cancelar tu cita del {{2}} en {{3}}. Responde a este mensaje y te ayudamos a elegir un nuevo horario.',
      pick('nombre', 'fecha', 'clinica')),
    utility('cita_retraso_v1', 'citas', 'Aviso de retraso en la agenda',
      'Cuando el consultorio lleva retraso el mismo día.',
      'Hola {{1}}, hoy llevamos unos minutos de retraso en la agenda de {{2}}. Tu cita de las {{3}} podría comenzar un poco más tarde. Gracias por tu comprensión.',
      pick('nombre', 'clinica', 'hora')),
    utility('cita_indicaciones_previas_v1', 'citas', 'Indicaciones antes de tu cita',
      'Uno o dos días antes, para que el paciente llegue preparado.',
      'Hola {{1}}, para tu cita del {{2}} en {{3}}, te pedimos llegar 10 minutos antes y traer una identificación y, si los tienes, tus estudios o radiografías recientes.',
      pick('nombre', 'fecha', 'clinica')),
    utility('cita_como_llegar_v1', 'citas', 'Cómo llegar a la clínica',
      'Cuando el paciente pregunta la ubicación.',
      'Hola {{1}}, te compartimos los datos para llegar a tu cita en {{2}}: {{3}}. Si tienes dudas para llegar, llámanos al {{4}}.',
      [V.nombre, V.sucursal, text('Dirección', 'Av. Reforma 123, colonia Centro, a una cuadra del metro'), V.telefono]),
    utility('cita_lista_espera_v1', 'citas', 'Se liberó un horario',
      'Para pacientes que pidieron que los avisaras si se liberaba un espacio.',
      'Hola {{1}}, se liberó un horario en {{2}} para el {{3}} a las {{4}}. Si te interesa, responde a este mensaje en las próximas horas para reservarlo.',
      pick('nombre', 'clinica', 'fecha', 'hora')),
    utility('cita_no_asistio_v1', 'citas', 'No pudimos verte en tu cita',
      'Después de una inasistencia, para ofrecer reagendar.',
      'Hola {{1}}, notamos que no pudiste asistir a tu cita del {{2}} en {{3}}. Si deseas reagendarla, responde a este mensaje y con gusto te ayudamos.',
      pick('nombre', 'fecha', 'clinica')),
    utility('cita_no_asistio_reagendar_v1', 'citas', 'No pudimos verte: reagenda con un toque',
      'Seguimiento automático después de «No vino», con botón para pedir nuevo horario.',
      'Hola {{1}}, notamos que no pudiste asistir a tu cita del {{2}} en {{3}}. Si quieres reagendarla, toca el botón y con gusto te ayudamos.',
      pick('nombre', 'fecha', 'clinica'), { buttons: quick('Quiero reagendar'), recommended: true }),
    utility('cita_motivo_no_reagenda_v1', 'citas', '¿Qué pasó con tu cita?',
      'Unos días después del seguimiento de «No vino», si el paciente no reagendó: pregunta el motivo con tres botones.',
      'Hola {{1}}, notamos que tu cita en {{2}} no se pudo reagendar. Para mejorar nuestro servicio, ¿nos cuentas qué pasó? Elige una opción.',
      pick('nombre', 'clinica'), { buttons: quick('El horario no me va', 'Por el costo', 'Otro motivo'), recommended: true }),
    utility('cita_confirmar_llegada_v1', 'citas', 'Confirma si vienes en camino',
      'Poco antes de la cita, cuando el equipo necesita organizar la recepción.',
      'Hola {{1}}, tu cita en {{2}} comienza hoy a las {{3}}. Indícanos si vienes en camino o si necesitas ayuda con tu horario.',
      pick('nombre', 'clinica', 'hora'), { buttons: quick('Voy en camino', 'Necesito ayuda') }),

    // ── Utilidad · Seguimiento del tratamiento ───────────────────────────
    utility('seguimiento_postcita_v1', 'tratamiento', 'Seguimiento después de tu cita',
      'Al día siguiente de un procedimiento.',
      'Hola {{1}}, gracias por visitarnos en {{2}}. ¿Cómo te has sentido después de tu cita? Si tienes dudas o molestias, responde a este mensaje y te atiende nuestro equipo.',
      pick('nombre', 'clinica')),
    utility('indicaciones_postratamiento_v1', 'tratamiento', 'Indicaciones posteriores al tratamiento',
      'Con las indicaciones acordadas en la cita. Mantén el texto breve y sin datos clínicos.',
      'Hola {{1}}, estas son las indicaciones que acordamos para después de tu cita del {{2}}: {{3}}. Si algo no queda claro, responde a este mensaje.',
      [V.nombre, V.fecha, text('Indicaciones (una frase)', 'evita alimentos duros durante las próximas 24 horas')],
      { note: 'No incluyas diagnósticos ni datos clínicos en la variable de indicaciones.' }),
    utility('proxima_cita_tratamiento_v1', 'tratamiento', 'Próxima cita de tu tratamiento',
      'Cuando toca agendar la siguiente etapa de un tratamiento.',
      'Hola {{1}}, ya puedes agendar la siguiente cita de tu tratamiento en {{2}}. Responde a este mensaje y te proponemos horarios disponibles.',
      pick('nombre', 'clinica')),
    utility('control_ortodoncia_v1', 'tratamiento', 'Cita de control de ortodoncia',
      'Para ajustes periódicos de ortodoncia.',
      'Hola {{1}}, corresponde tu cita de control de ortodoncia en {{2}}. Responde a este mensaje para elegir el día y la hora que mejor te acomode.',
      pick('nombre', 'clinica')),
    utility('estudios_listos_v1', 'tratamiento', 'Estudios o radiografías listos',
      'Cuando los estudios ya se pueden recoger o enviar.',
      'Hola {{1}}, tus estudios solicitados en {{2}} ya están disponibles. Pasa por ellos en horario de atención o responde a este mensaje para coordinar la entrega.',
      pick('nombre', 'clinica')),
    utility('plan_tratamiento_listo_v1', 'tratamiento', 'Tu plan de tratamiento está listo',
      'Después de la valoración, para agendar la explicación del plan.',
      'Hola {{1}}, ya preparamos el plan de tratamiento que revisamos en tu valoración en {{2}}. Responde a este mensaje para agendar una cita y explicártelo con calma.',
      pick('nombre', 'clinica')),
    utility('trabajo_laboratorio_listo_v1', 'tratamiento', 'Trabajo de laboratorio listo',
      'Cuando un trabajo solicitado para el paciente ya llegó a la clínica.',
      'Hola {{1}}, el trabajo de laboratorio relacionado con tu atención en {{2}} ya está disponible. Responde a este mensaje para coordinar tu siguiente cita.',
      pick('nombre', 'clinica')),
    utility('seguimiento_control_pendiente_v1', 'tratamiento', 'Control pendiente',
      'Cuando el equipo indicó una revisión posterior y todavía falta agendarla.',
      'Hola {{1}}, está pendiente programar tu cita de control en {{2}}. Responde a este mensaje y te compartimos horarios disponibles.',
      pick('nombre', 'clinica')),

    // ── Utilidad · Pagos y cotizaciones ──────────────────────────────────
    utility('cotizacion_lista_v1', 'pagos', 'Cotización lista',
      'Cuando generas la cotización en Tratamientos.',
      'Hola {{1}}, tu cotización {{2}} de {{3}} ya está lista. Responde a este mensaje si quieres revisarla con nuestro equipo o resolver tus dudas.',
      [V.nombre, text('Folio de la cotización', 'COT-1042'), V.clinica]),
    utility('cotizacion_seguimiento_v1', 'pagos', 'Seguimiento a tu cotización',
      'Unos días después de enviar la cotización.',
      'Hola {{1}}, ¿pudiste revisar la cotización {{2}} que te enviamos desde {{3}}? Responde a este mensaje y resolvemos cualquier duda que tengas.',
      [V.nombre, text('Folio de la cotización', 'COT-1042'), V.clinica],
      { note: 'Meta puede reclasificarla como Marketing por invitar a decidir una compra; si pasa, úsala solo en la ventana de 24 horas.' }),
    utility('pago_recibido_v1', 'pagos', 'Pago recibido',
      'Al registrar un cobro en Caja.',
      'Hola {{1}}, recibimos tu pago de {{2}} en {{3}}. Gracias; si necesitas tu comprobante, responde a este mensaje.',
      [V.nombre, text('Monto', '$1,500.00'), V.clinica]),
    utility('pago_pendiente_v1', 'pagos', 'Recordatorio de pago pendiente',
      'Cuando hay un saldo por pagar.',
      'Hola {{1}}, tienes un pago pendiente de {{2}} en {{3}} con vencimiento el {{4}}. Si ya lo realizaste, responde a este mensaje para que lo verifiquemos.',
      [V.nombre, text('Monto', '$1,500.00'), V.clinica, text('Fecha de vencimiento', '25 de octubre')]),
    utility('cobro_enlace_pago_v1', 'pagos', 'Enlace para pagar',
      'Se envía desde Cobros y caja → Cobrar → «Enviar por WhatsApp», cuando el paciente no ha escrito en las últimas 24 horas. Solicítala para mandar el enlace de pago desde la cuenta de la clínica.',
      'Hola {{1}}, tienes un saldo de {{2}} en {{3}}. Puedes pagarlo de forma segura en línea aquí: {{4}} El enlace es personal y tiene vigencia limitada.',
      [V.nombre, text('Monto', '$1,500.00'), V.clinica, text('Enlace de pago', 'https://app.smyldesign.ai/pago.html?token=ejemplo')],
      { note: 'El enlace lo genera SMYL para cada cobro; no lo escribas a mano.' }),
    utility('plan_pagos_proximo_v1', 'pagos', 'Próximo pago de tu plan',
      'Para pacientes con pagos parciales de un tratamiento.',
      'Hola {{1}}, tu próximo pago de {{2}} del plan de tratamiento en {{3}} vence el {{4}}. Responde a este mensaje si necesitas ayuda o quieres ajustar la fecha.',
      [V.nombre, text('Monto', '$1,500.00'), V.clinica, text('Fecha de vencimiento', '25 de octubre')]),
    utility('factura_disponible_v1', 'pagos', 'Factura disponible',
      'Cuando se genera el CFDI.',
      'Hola {{1}}, tu factura {{2}} de {{3}} ya fue generada. Responde a este mensaje con el correo donde quieres recibirla y te la enviamos.',
      [V.nombre, text('Folio de la factura', 'A-2381'), V.clinica]),
    utility('datos_facturacion_pendientes_v1', 'pagos', 'Faltan datos para tu factura',
      'Cuando el paciente solicitó factura y faltan datos para prepararla.',
      'Hola {{1}}, recibimos tu solicitud de factura en {{2}}, pero todavía faltan algunos datos fiscales. Responde a este mensaje para completar la información.',
      pick('nombre', 'clinica')),
    utility('saldo_actualizado_v1', 'pagos', 'Saldo actualizado',
      'Después de registrar un pago parcial o un ajuste revisado por el equipo.',
      'Hola {{1}}, actualizamos el saldo de tu cuenta en {{2}}. El saldo pendiente es de {{3}}. Si tienes dudas, responde a este mensaje.',
      [V.nombre, V.clinica, text('Saldo pendiente', '$1,500.00')]),

    utility('estado_cuenta_v1', 'pagos', 'Estado de cuenta',
      'Cuando quieres enviar al paciente el resumen de su saldo desde Cobros.',
      'Hola {{1}}, este es el resumen de tu cuenta en {{2}}: tienes {{3}} pendientes de pago y el próximo vencimiento es el {{4}}. Responde a este mensaje si quieres revisar los detalles con nuestro equipo.',
      [V.nombre, V.clinica, text('Saldo pendiente', '$1,500.00'), text('Fecha de vencimiento', '25 de octubre')]),
    utility('comprobante_pago_v1', 'pagos', 'Comprobante de pago',
      'Al registrar un cobro, para avisar que el comprobante quedó generado.',
      'Hola {{1}}, tu comprobante {{2}} por el pago de {{3}} en {{4}} ya quedó registrado. Si necesitas que te lo enviemos de nuevo o con algún dato distinto, responde a este mensaje.',
      [V.nombre, text('Folio del comprobante', 'R-1042'), text('Monto', '$1,500.00'), V.clinica]),
    utility('plan_pagos_acordado_v1', 'pagos', 'Plan de pagos acordado',
      'Cuando acuerdas con el paciente un plan de pagos para su tratamiento.',
      'Hola {{1}}, dejamos registrado tu plan de pagos en {{2}}: {{3}} pagos de {{4}}, el primero el {{5}}. Responde a este mensaje si algún dato no coincide con lo que acordamos.',
      [V.nombre, V.clinica, text('Número de pagos', '6'), text('Monto de cada pago', '$1,500.00'), text('Fecha del primer pago', '25 de octubre')]),
    utility('saldo_vencido_aviso_v1', 'pagos', 'Segundo aviso de saldo vencido',
      'Cuando el primer recordatorio no recibió respuesta y el saldo sigue vencido.',
      'Hola {{1}}, tu saldo de {{2}} en {{3}} venció el {{4}}. Si ya lo pagaste, responde a este mensaje con tu comprobante; si necesitas acordar una nueva fecha, también podemos ayudarte.',
      [V.nombre, text('Monto', '$1,500.00'), V.clinica, text('Fecha de vencimiento', '25 de octubre')],
      { note: 'Meta puede reclasificarla como Marketing si suena a presión; se mantiene informativa. Úsala una sola vez por saldo.' }),

    // ── Utilidad · Datos y documentos ────────────────────────────────────
    utility('documento_por_firmar_v1', 'datos', 'Documento pendiente de firma',
      'Consentimientos o formatos que se firman en la clínica.',
      'Hola {{1}}, tienes un documento pendiente de revisión y firma para tu atención en {{2}}. Puedes completarlo al llegar a tu cita del {{3}}.',
      pick('nombre', 'clinica', 'fecha')),
    utility('actualizar_datos_v1', 'datos', 'Actualiza tus datos de contacto',
      'Para mantener al día teléfono y correo del expediente.',
      'Hola {{1}}, para mantener tu expediente al día en {{2}}, ¿puedes confirmarnos si tu teléfono y tu correo siguen siendo los mismos? Responde a este mensaje.',
      pick('nombre', 'clinica')),
    utility('entrevista_previa_v1', 'datos', 'Entrevista previa a la cita (MILA)',
      'La envía «Entrevista con MILA → Antes de la cita». El paciente responde por voz con MILA o con un formulario. Solicítala para poder enviarla por WhatsApp.',
      'Hola {{1}}, para preparar tu cita del {{2}} en {{3}}, te pedimos responder unas preguntas para tu expediente. Toma unos 5 minutos y puedes hacerlo aquí: {{4}} El enlace es personal y vence después de tu cita.',
      [V.nombre, { label: 'Fecha y hora de la cita', source: 'text', example: 'martes 21 de octubre a las 10:30 am' }, V.clinica, text('Enlace de la entrevista', 'https://app.smyldesign.ai/mila-movil.html#s=ejemplo')],
      { note: 'El enlace lo genera SMYL para cada paciente; no lo escribas a mano.' }),
    utility('aviso_privacidad_v1', 'datos', 'Aviso de privacidad para firmar',
      'Se envía automáticamente a pacientes nuevos que escribieron por WhatsApp (Privacidad y derechos → Aviso automático). El paciente lee el aviso, elige y firma desde su celular. Solicítala para poder activar ese envío.',
      'Hola {{1}}, en {{2}} cuidamos tus datos personales. Antes de tu atención, lee nuestro aviso de privacidad, elige cómo podemos usarlos y firma desde tu celular: {{3}} El enlace es personal y vence en 48 horas.',
      [V.nombre, V.clinica, text('Enlace para firmar el aviso', 'https://app.smyldesign.ai/aviso-firma.html?token=ejemplo')],
      { note: 'El enlace lo genera SMYL para cada paciente; no lo escribas a mano.' }),
    utility('documentos_recibidos_v1', 'datos', 'Documentos recibidos',
      'Para confirmar que la clínica recibió los archivos enviados por el paciente.',
      'Hola {{1}}, recibimos correctamente los documentos que enviaste a {{2}}. Nuestro equipo los revisará antes de tu próxima cita.',
      pick('nombre', 'clinica')),
    utility('documento_incompleto_v1', 'datos', 'Documento incompleto',
      'Cuando falta completar un formato solicitado para la atención.',
      'Hola {{1}}, el documento que recibimos en {{2}} necesita información adicional. Responde a este mensaje y te indicamos qué dato falta.',
      pick('nombre', 'clinica')),

    // ── Utilidad · Equipo y operación ───────────────────────────────────
    utility('agenda_cita_nueva_profesional_v1', 'equipo', 'Nueva cita en tu agenda',
      'Cuando se agenda o confirma una cita asignada al profesional.',
      'Se agendó una cita en tu agenda de {{1}} para el {{2}} a las {{3}}. Revisa SMYL para ver el detalle y prepararte.',
      pick('sucursal', 'fecha', 'hora'),
      { note: 'No incluye nombre, diagnóstico ni tratamiento del paciente.' }),
    utility('agenda_cambio_profesional_v1', 'equipo', 'Cambio en tu agenda',
      'Cuando una cita asignada al profesional cambia de fecha u hora.',
      'Tu agenda en {{1}} cambió: la cita del {{2}} ahora está programada para el {{3}} a las {{4}}. Revisa SMYL para ver el contexto completo.',
      [V.sucursal, text('Horario anterior', 'martes 21 a las 10:00'), V.fecha, V.hora]),
    utility('agenda_cancelacion_profesional_v1', 'equipo', 'Cita retirada de tu agenda',
      'Cuando una cita asignada al profesional fue cancelada.',
      'Se retiró de tu agenda en {{1}} la cita programada para el {{2}} a las {{3}}. Revisa SMYL si necesitas consultar el registro.',
      pick('sucursal', 'fecha', 'hora')),
    utility('smyl_chat_pendiente_profesional_v1', 'equipo', 'Chat pendiente para el doctor',
      'Cuando recibes un mensaje en un chat asignado y activaste los avisos del piloto.',
      'Tienes un chat asignado pendiente de atención en SMYL. Abre SMYL para revisarlo o consulta tus chats desde tu conversación con Muse si ya lo conectaste. Este aviso no contiene información del paciente.', []),
    utility('agenda_resumen_profesional_v1', 'equipo', 'Resumen de agenda del día',
      'Al inicio del día, si el profesional activó este aviso.',
      'Tu agenda de hoy en {{1}} tiene {{2}} citas y comienza a las {{3}}. Abre SMYL para revisar horarios y pendientes.',
      [V.sucursal, text('Número de citas', '6'), V.hora]),

    // ── Marketing · Reactivación y promociones (requieren opt-in del paciente) ──
    marketing('limpieza_semestral_v1', 'Recordatorio de limpieza (cada 6 meses)',
      'A pacientes con la última limpieza hace unos seis meses.',
      'Hola {{1}}, ya pasaron unos meses desde tu última limpieza dental en {{2}}. Una revisión periódica ayuda a cuidar tu sonrisa. ¿Quieres que te propongamos horarios?',
      pick('nombre', 'clinica'), { buttons: quick('Sí, quiero agendar', 'Ahora no') }),
    marketing('reactivacion_paciente_v1', 'Te extrañamos',
      'A pacientes que llevan mucho tiempo sin venir.',
      'Hola {{1}}, hace tiempo que no te vemos en {{2}} y nos gustaría saber cómo estás. Si quieres retomar tu revisión o tu tratamiento, responde a este mensaje y te ayudamos a agendar.',
      pick('nombre', 'clinica')),
    marketing('valoracion_sin_costo_v1', 'Valoración sin costo',
      'Campañas de captación de nuevos pacientes.',
      'Hola {{1}}, en {{2}} tenemos valoraciones dentales sin costo durante {{3}}. Cupo limitado; responde a este mensaje para reservar tu lugar.',
      [V.nombre, V.clinica, text('Periodo', 'el mes de noviembre')]),
    marketing('promo_blanqueamiento_v1', 'Promoción de blanqueamiento',
      'Promociones de temporada.',
      'Hola {{1}}, este mes tenemos una promoción en blanqueamiento dental en {{2}}: {{3}}. Responde a este mensaje para conocer los detalles y reservar.',
      [V.nombre, V.clinica, text('Promoción', '10% de descuento hasta el 30 de noviembre')]),
    marketing('info_ortodoncia_v1', 'Información de ortodoncia',
      'Para pacientes que preguntaron por alinear sus dientes.',
      'Hola {{1}}, si te interesa alinear tus dientes, en {{2}} podemos explicarte las opciones de ortodoncia disponibles y resolver tus dudas. ¿Te gustaría agendar una valoración?',
      pick('nombre', 'clinica'), { buttons: quick('Quiero una valoración', 'Ahora no') }),
    marketing('revision_infantil_v1', 'Revisión dental infantil',
      'Antes del regreso a clases o vacaciones.',
      'Hola {{1}}, antes de {{2}} es un buen momento para una revisión dental de tus hijos en {{3}}. Responde a este mensaje y te proponemos horarios.',
      [V.nombre, text('Temporada', 'el regreso a clases'), V.clinica]),
    marketing('nuevo_servicio_v1', 'Nuevo servicio en la clínica',
      'Cuando incorporas un tratamiento o tecnología.',
      'Hola {{1}}, en {{2}} ahora ofrecemos {{3}}. Si quieres saber si es adecuado para ti, responde a este mensaje y agendamos una valoración.',
      [V.nombre, V.clinica, text('Servicio nuevo', 'limpieza dental con ultrasonido')]),
    marketing('programa_referidos_v1', 'Programa de referidos',
      'Para invitar a pacientes a recomendar la clínica.',
      'Hola {{1}}, gracias por confiar en {{2}}. Si recomiendas nuestro consultorio a un familiar o amigo, tenemos un beneficio para ti: {{3}}. Responde a este mensaje para conocerlo.',
      [V.nombre, V.clinica, text('Beneficio', 'una limpieza dental de cortesía')]),
    marketing('solicitud_resena_v1', 'Solicitud de reseña',
      'Después de una buena experiencia. Agrega en tu panel de mensajería un botón con la liga a tu perfil de Google.',
      'Hola {{1}}, gracias por tu visita a {{2}}. Tu opinión nos ayuda a mejorar y a que más personas nos encuentren. ¿Nos regalas un minuto para contarnos tu experiencia?',
      pick('nombre', 'clinica'), { buttons: quick('Con gusto', 'Ahora no') }),
    marketing('revision_fin_de_anio_v1', 'Revisión de fin de año',
      'Noviembre y diciembre, antes de que venzan los beneficios de seguros.',
      'Hola {{1}}, antes de que termine el año puedes aprovechar tus beneficios dentales en {{2}}. Responde a este mensaje y te ayudamos a agendar tu revisión a tiempo.',
      pick('nombre', 'clinica')),
    marketing('felicitacion_cumpleanos_v1', 'Felicitación de cumpleaños',
      'El día del cumpleaños del paciente.',
      'Hola {{1}}, todo el equipo de {{2}} te desea un feliz cumpleaños. Gracias por confiarnos el cuidado de tu sonrisa.',
      pick('nombre', 'clinica')),
    marketing('revision_anual_v1', 'Invitación a revisión anual',
      'Para pacientes que autorizaron mensajes y llevan cerca de un año sin revisión.',
      'Hola {{1}}, ha pasado cerca de un año desde tu última revisión en {{2}}. Si quieres programar una nueva valoración, responde a este mensaje y te compartimos horarios.',
      pick('nombre', 'clinica'), { buttons: quick('Quiero agendar', 'Ahora no') })
  ];

  // Reglas de Meta que el catálogo respeta; se muestran en la pantalla y se verifican en las pruebas.
  var RULES = [
    { title: 'Categoría', text: 'Utilidad es para mensajes que el paciente espera por algo que ya hizo (citas, pagos, seguimiento). Cualquier promoción, descuento o invitación a comprar es Marketing; si lo disfrazas de Utilidad, Meta la rechaza o la reclasifica. SMYL solo envía plantillas de Utilidad fuera de la ventana de 24 horas.' },
    { title: 'Variables', text: 'Se escriben {{1}}, {{2}}… en orden y todas se usan. No pueden estar al inicio ni al final del texto, ni pegadas una con otra. Cada una necesita un ejemplo real al solicitarla y no puede contener saltos de línea.' },
    { title: 'Tamaño', text: 'Cuerpo de hasta 1,024 caracteres; encabezado y pie de hasta 60. Cada botón de respuesta rápida, hasta 25 caracteres. Mantén suficiente texto por variable.' },
    { title: 'Opt-in y baja', text: 'Para Marketing el paciente debe haber aceptado recibir mensajes. Incluye siempre una forma de darse de baja (por eso el pie «Responde BAJA…»).' },
    { title: 'Contenido permitido', text: 'Sin ligas acortadas, sin datos sensibles (diagnósticos, enfermedades, datos financieros completos), sin promesas de resultados ni amenazas. Usa lenguaje claro y neutro.' },
    { title: 'Nombre e idioma', text: 'El nombre va en minúsculas con guiones bajos (ej. recordatorio_cita_24h_v1) y el idioma es Español (México), es_MX. Cada cambio de texto requiere una plantilla nueva, por eso terminan en _v1.' },
    { title: 'Aprobación', text: 'Meta suele responder entre unos minutos y 48 horas. Si rechaza una plantilla, ajusta el texto según el motivo y envíala como _v2.' }
  ];

  var PROMO_WORDS = /descuento|promoci[oó]n|\bpromo\b|oferta|gratis|gratuit|cup[oó]n|2x1|\bregalo\b|ahorra|aprovecha|%/i;
  var SENSITIVE_WORDS = /diagn[oó]stic|enfermedad|\bvih\b|c[aá]ncer|embarazo|infecci[oó]n|\btarjeta\b|\bcvv\b/i;

  function variableNumbers(value: any) {
    var numbers = [];
    String(value || '').replace(/\{\{\s*(\d+)\s*\}\}/g, function (match: any, number: any) { numbers.push(Number(number)); return match; });
    return numbers;
  }

  // Sustituye {{n}} por el ejemplo; con wrap rodea el valor para resaltarlo.
  function fill(value: any, variables: any, wrap: any) {
    return String(value || '').replace(/\{\{\s*(\d+)\s*\}\}/g, function (match: any, number: any) {
      var variable = variables[Number(number) - 1];
      if (!variable) return match;
      return wrap ? wrap(variable.example) : variable.example;
    });
  }

  function validate(template: any) {
    var issues = [];
    var body = template.body || '';
    if (!/^[a-z0-9_]{1,60}$/.test(template.id || '')) issues.push('El nombre debe ir en minúsculas, números y guiones bajos.');
    if (body.length < 1 || body.length > 1024) issues.push('El cuerpo debe tener entre 1 y 1,024 caracteres.');
    if ((template.header || '').length > 60) issues.push('El encabezado supera 60 caracteres.');
    if ((template.footer || '').length > 60) issues.push('El pie supera 60 caracteres.');
    var numbers = variableNumbers(body);
    var unique = Array.from(new Set(numbers)).sort(function (a: any, b: any) { return a - b; });
    unique.forEach(function (number: any, index: any) { if (number !== index + 1) issues.push('Las variables deben numerarse en orden desde {{1}}.'); });
    if (numbers.length !== unique.length) issues.push('Una variable se repite.');
    if (unique.length !== (template.variables || []).length) issues.push('Falta o sobra un ejemplo de variable.');
    if (/^\s*\{\{/.test(body) || /\}\}\s*$/.test(body)) issues.push('El cuerpo no puede empezar ni terminar con una variable.');
    if (/\}\}\s{0,3}\{\{/.test(body)) issues.push('Dos variables no pueden ir juntas.');
    var wordsOutsideVariables = body.replace(/\{\{\s*\d+\s*\}\}/g, ' ').split(/\s+/).filter(Boolean).length;
    if (wordsOutsideVariables < unique.length * 4) issues.push('Hay demasiadas variables para la longitud del texto.');
    (template.variables || []).forEach(function (variable: any) {
      if (!variable.example || /[\n\t]| {4,}/.test(variable.example)) issues.push('El ejemplo de «' + variable.label + '» no es válido.');
    });
    if (/\{\{/.test(template.footer || '')) issues.push('El pie no puede tener variables.');
    var buttons = template.buttons || [];
    if (buttons.length > 3) issues.push('Máximo tres botones.');
    buttons.forEach(function (button: any) { if (button.type !== 'QUICK_REPLY' || !button.text || button.text.length > 25) issues.push('El botón «' + button.text + '» no es válido (máximo 25 caracteres).'); });
    if (template.category !== 'UTILITY' && template.category !== 'MARKETING') issues.push('La categoría debe ser Utilidad o Marketing.');
    if (template.category === 'UTILITY') {
      if (PROMO_WORDS.test([template.header, body, template.footer].join(' '))) issues.push('Una plantilla de Utilidad no puede tener lenguaje promocional.');
      if (/[\u{1F300}-\u{1FAFF}☀-➿]/u.test(body)) issues.push('Una plantilla de Utilidad no debe llevar emojis.');
    }
    if (template.category === 'MARKETING' && !/\bBAJA\b/.test(template.footer || '') && !buttons.some(function (button: any) { return /no recibir|baja/i.test(button.text); })) issues.push('Marketing necesita una forma de darse de baja.');
    if (SENSITIVE_WORDS.test([template.header, body, template.footer].join(' '))) issues.push('Evita datos sensibles de salud o financieros.');
    if (/https?:\/\/|bit\.ly|tinyurl|wa\.me/i.test([template.header, body, template.footer].join(' '))) issues.push('No uses ligas en el texto.');
    return issues;
  }

  // Texto listo para pegar en el formulario de nueva plantilla de LANA.
  function formatForLana(template: any) {
    var lines = [
      'Nombre: ' + template.id,
      'Categoría: ' + (template.category === 'UTILITY' ? 'Utilidad (Utility)' : 'Marketing'),
      'Idioma: ' + LANGUAGE.label + ' (' + LANGUAGE.code + ')'
    ];
    if (template.header) lines.push('Encabezado: ' + template.header);
    lines.push('Cuerpo:', template.body);
    if (template.footer) lines.push('Pie de página: ' + template.footer);
    if (template.buttons.length) lines.push('Botones de respuesta rápida: ' + template.buttons.map(function (button: any) { return button.text; }).join(' | '));
    if (template.variables.length) lines.push('Ejemplos de variables: ' + template.variables.map(function (variable: any, index: any) { return '{{' + (index + 1) + '}} = ' + variable.example; }).join(' | '));
    return lines.join('\n');
  }

  return { LANGUAGE: LANGUAGE, GROUPS: GROUPS, TEMPLATES: TEMPLATES, RULES: RULES, OPT_OUT_FOOTER: OPT_OUT_FOOTER, validate: validate, fill: fill, formatForLana: formatForLana };
})();

const LANGUAGE = catalog.LANGUAGE;
const GROUPS = catalog.GROUPS;
const TEMPLATES = catalog.TEMPLATES;
const RULES = catalog.RULES;
const OPT_OUT_FOOTER = catalog.OPT_OUT_FOOTER;
const validate = catalog.validate;
const fill = catalog.fill;
const formatForLana = catalog.formatForLana;

return { LANGUAGE, GROUPS, TEMPLATES, RULES, OPT_OUT_FOOTER, validate, fill, formatForLana };
})();

// ── _shared/cors.ts ──
const { makeCors, corsPublic, corsHeaders } = (() => {
// Orígenes autorizados para funciones privadas (autenticadas).
// Las funciones públicas (webhooks, portales de paciente) usan corsPublic o "*" directamente.
const ALLOWED_ORIGINS = new Set([
  'https://app.smyldesign.ai',
  'https://rpartidaislas-cloud.github.io',
]);

// Para funciones privadas: refleja el origen si está en la lista; si no, bloquea con el origen
// principal. Siempre incluye Vary:Origin para que las cachés no reutilicen respuestas entre orígenes.
function makeCors(req: Request, methods = 'POST, OPTIONS'): Record<string, string> {
  const origin = req.headers.get('origin') || '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.has(origin) ? origin : 'https://app.smyldesign.ai',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': methods,
    'Vary': 'Origin',
  };
}

// Para endpoints públicos que legítimamente necesitan "*" (portales de paciente, formularios públicos).
const corsPublic: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

// Alias de compatibilidad hacia atrás (stripe-checkout, stripe-portal).
const corsHeaders = corsPublic;

return { makeCors, corsPublic, corsHeaders };
})();

// ── whatsapp-templates/index.ts ──
// Plantillas de WhatsApp desde SMYL: ver su estado en Meta y solicitarlas, todo a través de LANA.
//
// SMYL nunca habla con Meta ni guarda sus tokens: le pide a LANA (camila-api) que cree la plantilla
// con la cuenta de WhatsApp Business de la clínica y consulta cómo va. Por seguridad:
//  - Solo se pueden solicitar plantillas del catálogo revisado de SMYL, por su id. Nunca se acepta
//    texto libre del navegador, así que nadie puede mandar contenido arbitrario a Meta.
//  - Solo el propietario de la clínica puede solicitar (cada solicitud gasta cupo de revisión de
//    Meta y los rechazos repetidos pueden afectar la reputación de la cuenta).
//  - Cada plantilla se vuelve a validar con las reglas de Meta antes de enviarla.


function json(cors: Record<string, string>, status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

type Template = {
  id: string; category: string; body: string; footer: string;
  buttons: { type: string; text: string }[]; variables: { example: string }[];
};

async function isOwner(user: { id: string }, tenantId: string): Promise<boolean> {
  if (user.id === tenantId) return true;
  const { data } = await smylAdmin.from("camila_usuarios").select("rol,activo").eq("id", user.id).eq("tenant_id", tenantId).maybeSingle();
  return Boolean(data && data.activo !== false && data.rol === "dueño");
}

async function canRead(jwt: string, tenantId: string): Promise<boolean> {
  const url = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
  const anon = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SB_ANON_KEY") || "";
  if (!anon) return false;
  const client = createClient(url, anon, { global: { headers: { Authorization: `Bearer ${jwt}` } } });
  const { data, error } = await client.rpc("smyl_has_permission", { p_tenant_id: tenantId, p_permission: "messages.read" });
  return !error && data === true;
}

// LANA exige saber quién consulta, incluso en lecturas.
function actorHeaders(user: { id: string; email?: string }, owner: boolean, idempotencyKey?: string): Headers {
  const name = text(user.email, 160).split("@")[0] || "Miembro del equipo";
  const headers = new Headers({
    "X-SMYL-Actor-Id": user.id,
    "X-SMYL-Actor-Role": owner ? "owner" : "staff",
    "X-SMYL-Actor-Name-Encoded": encodeURIComponent(name),
  });
  if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);
  return headers;
}

const REQUEST_ERRORS: Record<string, string> = {
  owner_required: "Solo el propietario de la clínica puede solicitar plantillas.",
  whatsapp_not_connected: "Conecta WhatsApp en tu panel de mensajería antes de solicitar plantillas.",
  template_rate_limited: "Ya se enviaron varias plantillas en la última hora. Espera un poco y vuelve a intentar.",
  template_name_taken: "Meta ya tiene una plantilla con ese nombre; si fue rechazada, hay que solicitar una versión nueva.",
  meta_unreachable: "Meta no respondió a tiempo. Intenta de nuevo en unos minutos.",
  meta_unavailable: "El servicio de mensajería no puede contactar a Meta en este momento.",
  template_in_progress: "Esta plantilla ya se está enviando a Meta. Espera un momento y actualiza.",
  template_not_recorded: "La plantilla se envió a Meta pero el servicio de mensajería no pudo registrarla. Vuelve a intentar para completarla.",
  template_lookup_failed: "El servicio de mensajería no pudo revisar la plantilla. Intenta de nuevo.",
};

Deno.serve(async (req) => {
  const CORS = makeCors(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(CORS, 405, { error: "Método no permitido." });

  const auth = await requireUser(req, CORS);
  if (auth.response) return auth.response;
  if (!auth.user || !auth.tenantId) return json(CORS, 401, { error: "Se requiere una sesión profesional válida." });
  const tenantId = auth.tenantId;
  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const action = text(body.action, 30);

  const owner = await isOwner(auth.user, tenantId);
  if (!owner && !await canRead(jwt, tenantId)) return json(CORS, 403, { error: "Tu rol no permite consultar las plantillas.", code: "permission_denied" });

  if (action === "list") {
    try {
      const remote = await lanaRequest(tenantId, "/inbox/whatsapp/templates?status=all", { method: "GET", headers: actorHeaders(auth.user, owner) }, 15000);
      if (!remote.response.ok) return json(CORS, 502, { error: text(remote.body.error, 300) || "El servicio de mensajería no devolvió las plantillas.", code: "lana_error" });
      const list = Array.isArray(remote.body.templates) ? remote.body.templates as Record<string, unknown>[] : [];
      return json(CORS, 200, {
        can_request: owner,
        templates: list.map((item) => ({
          name: text(item.name, 200), language: text(item.language, 20), category: text(item.category, 20),
          status: text(item.status, 30), rejection_reason: text(item.rejection_reason, 500) || null,
          // Para el panel «Tus solicitudes a Meta»: cuándo se pidió y cuándo cambió de estado por última vez.
          requested_at: text(item.created_at, 40) || null, updated_at: text(item.updated_at, 40) || null,
        })).filter((item) => item.name),
      });
    } catch (error) {
      return json(CORS, 502, { error: error instanceof Error && /LANA todavía no está conectada/.test(error.message) ? "El servicio de mensajería todavía no está conectado." : "No pudimos consultar el servicio de mensajería.", code: "lana_unreachable" });
    }
  }

  if (action === "request") {
    if (!owner) return json(CORS, 403, { error: REQUEST_ERRORS.owner_required, code: "owner_required" });
    const id = text(body.template_id, 80);
    const template = (TEMPLATES as Template[]).find((item) => item.id === id);
    if (!template) return json(CORS, 400, { error: "Esa plantilla no está en el catálogo de SMYL.", code: "unknown_template" });
    const issues = validate(template);
    if (issues.length) return json(CORS, 500, { error: "La plantilla del catálogo no cumple las reglas de Meta.", code: "invalid_catalog_template" });
    try {
      const remote = await lanaRequest(tenantId, "/inbox/whatsapp/templates", {
        method: "POST",
        headers: actorHeaders(auth.user, true, crypto.randomUUID()),
        body: JSON.stringify({
          name: template.id, category: template.category, language: LANGUAGE.code, body: template.body,
          footer: template.footer || undefined, buttons: template.buttons.length ? template.buttons : undefined,
          examples: template.variables.map((variable) => variable.example),
        }),
      }, 25000);
      if (remote.response.ok) {
        const item = (remote.body.template || {}) as Record<string, unknown>;
        return json(CORS, 200, { ok: true, existing: remote.body.existing === true, status: text(item.status, 30) || "PENDING" });
      }
      const code = text(remote.body.code, 60);
      const message = REQUEST_ERRORS[code] || text(remote.body.error, 400) || "El servicio de mensajería no pudo enviar la plantilla.";
      return json(CORS, remote.response.status >= 400 && remote.response.status < 500 ? remote.response.status : 502, { error: message, code: code || "lana_error" });
    } catch (error) {
      return json(CORS, 502, { error: error instanceof Error && /LANA todavía no está conectada/.test(error.message) ? "El servicio de mensajería todavía no está conectado." : "No pudimos contactar al servicio de mensajería.", code: "lana_unreachable" });
    }
  }

  return json(CORS, 400, { error: "Acción no reconocida." });
});
