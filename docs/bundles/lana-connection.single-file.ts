// ARCHIVO GENERADO por scripts/bundle-edge-function.mjs — no lo edites a mano.
// Es supabase/functions/lana-connection/index.ts con sus archivos de _shared incluidos,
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

// ── lana-connection/index.ts ──
const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_SERVICE_ROLE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const LANA_PLATFORM_SECRET = (Deno.env.get("SMYL_LANA_PLATFORM_SECRET") || "").trim();
const LANA_API_BASE = "https://lgjdzaqjrmmzyrenevfm.supabase.co/functions/v1/camila-api";
const LANA_PROVISION_URL = "https://lgjdzaqjrmmzyrenevfm.supabase.co/functions/v1/smyl-provision";
const LANA_VERIFY_TIMEOUT_MS = 25000;
const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);

type LanaVerificationFailure = "invalid_credentials" | "temporary" | "wrong_product";

class LanaVerificationError extends Error {
  readonly failure: LanaVerificationFailure;
  readonly httpStatus: number;

  constructor(message: string, failure: LanaVerificationFailure, httpStatus: number) {
    super(message);
    this.name = "LanaVerificationError";
    this.failure = failure;
    this.httpStatus = httpStatus;
  }
}

type LanaConfig = {
  version: number;
  api_key_ciphertext: string;
  api_key_iv: string;
  // Versión de la llave con la que se cifró (SMYL_LANA_ENCRYPTION_KEY_VERSION). Sin valor = "1", anterior a la rotación.
  key_version?: string;
  fingerprint: string;
  estado: "conectada" | "requiere_atencion";
  connected_at: string;
  last_verified_at: string;
  last_error?: string | null;
  lana_tenant_id?: string;
  provisioned_automatically?: boolean;
  // true cuando LANA confirmó (contract.product) que este tenant es de producto SMYL; false = LANA aún no lo informa.
  product_verified?: boolean;
};

type LanaIdentity = { product: string | null; lanaTenantId: string | null };

function keyring() {
  return readKeyring({
    SMYL_LANA_ENCRYPTION_KEY: Deno.env.get("SMYL_LANA_ENCRYPTION_KEY"),
    SMYL_LANA_ENCRYPTION_KEY_VERSION: Deno.env.get("SMYL_LANA_ENCRYPTION_KEY_VERSION"),
    SMYL_LANA_ENCRYPTION_KEY_PREVIOUS: Deno.env.get("SMYL_LANA_ENCRYPTION_KEY_PREVIOUS"),
    SMYL_LANA_ENCRYPTION_KEY_PREVIOUS_VERSION: Deno.env.get("SMYL_LANA_ENCRYPTION_KEY_PREVIOUS_VERSION"),
  });
}

async function encryptApiKey(apiKey: string): Promise<{ ciphertext: string; iv: string; key_version: string }> {
  return await encryptLanaKey(apiKey, keyring());
}

async function decryptApiKey(config: LanaConfig): Promise<string> {
  return (await decryptLanaKey(config, keyring())).apiKey;
}

// true cuando la credencial sigue cifrada con una llave que ya no es la vigente.
function encryptionPending(lana: LanaConfig): boolean {
  try { return storedKeyVersion(lana) !== keyring().currentVersion; } catch { return false; }
}

async function fingerprint(apiKey: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(apiKey));
  return Array.from(new Uint8Array(digest)).slice(0, 6)
    .map((byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
}

async function readTenantConfig(tenantId: string): Promise<Record<string, unknown>> {
  const { data, error } = await admin.from("camila_tenants").select("config").eq("id", tenantId).maybeSingle();
  if (error || !data) throw new Error("No se pudo consultar la configuración de la clínica.");
  return data.config && typeof data.config === "object" ? data.config as Record<string, unknown> : {};
}

async function readTenantProfile(tenantId: string): Promise<{ config: Record<string, unknown>; name: string; email: string }> {
  const { data, error } = await admin.from("camila_tenants")
    .select("nombre,email,config")
    .eq("id", tenantId)
    .maybeSingle();
  if (error || !data) throw new Error("No se pudo consultar la clínica.");
  return {
    config: data.config && typeof data.config === "object" ? data.config as Record<string, unknown> : {},
    name: String(data.nombre || "Clínica dental").trim().slice(0, 160) || "Clínica dental",
    email: String(data.email || "").trim().toLowerCase().slice(0, 254),
  };
}

function readLanaConfig(config: Record<string, unknown>): LanaConfig | null {
  const integrations = config.integraciones;
  if (!integrations || typeof integrations !== "object") return null;
  const lana = (integrations as Record<string, unknown>).lana;
  if (!lana || typeof lana !== "object") return null;
  const value = lana as Partial<LanaConfig>;
  if (!value.api_key_ciphertext || !value.api_key_iv || !value.fingerprint) return null;
  return value as LanaConfig;
}

async function writeLanaConfig(
  tenantId: string,
  current: Record<string, unknown>,
  lana: LanaConfig,
): Promise<void> {
  const integrations = current.integraciones && typeof current.integraciones === "object"
    ? current.integraciones as Record<string, unknown>
    : {};
  const next = {
    ...current,
    integraciones: { ...integrations, lana },
  };
  const { error } = await admin.from("camila_tenants").update({ config: next }).eq("id", tenantId);
  if (error) throw new Error("No se pudo guardar la conexión de LANA.");
}

async function unlinkLanaConfig(
  tenantId: string,
  current: Record<string, unknown>,
  lana: LanaConfig,
  actorId: string,
): Promise<void> {
  const { lana: _removed, ...remaining } = current.integraciones && typeof current.integraciones === "object"
    ? current.integraciones as Record<string, unknown>
    : {} as Record<string, unknown>;
  const now = new Date().toISOString();
  // La credencial cifrada se BORRA: ninguna función la restaura y conservarla solo ampliaba el daño de una filtración.
  // Se deja un rastro sin secretos (huella pública, quién y cuándo) para auditoría y soporte.
  const next = {
    ...current,
    integraciones: {
      ...remaining,
      lana_desvinculada: {
        estado: "desvinculada",
        fingerprint: lana.fingerprint,
        lana_tenant_id: lana.lana_tenant_id ?? null,
        connected_at: lana.connected_at,
        desvinculada_at: now,
        desvinculada_por: actorId,
        credencial_borrada: true,
      },
    },
  };
  const { error } = await admin.from("camila_tenants").update({ config: next }).eq("id", tenantId);
  if (error) throw new Error("No se pudo desvincular la mensajería.");

  // Rastro de auditoría sin secretos: huella pública del enlace, no la clave.
  const audit = await admin.from("smyl_audit_events").insert({
    tenant_id: tenantId,
    actor_id: actorId,
    action: "delete",
    entity_type: "lana_link",
    entity_id: lana.fingerprint,
    before_data: { estado: lana.estado, fingerprint: lana.fingerprint, lana_tenant_id: lana.lana_tenant_id ?? null, connected_at: lana.connected_at },
    after_data: { estado: "desvinculada", credencial_borrada: true },
  });
  if (audit.error) console.error("[lana-connection] auditoría de desvinculación:", audit.error.message);
}

// Qué se detuvo y qué NO al desvincular. Es la verdad completa: SMYL no puede apagar lo que vive en LANA ni en Meta.
function unlinkReport(): Record<string, string> {
  return {
    smyl_link: "removed",                 // SMYL deja de leer y enviar mensajes
    credential: "deleted",                // el código de enlace cifrado ya no existe en SMYL
    lana_channels: "unchanged",           // canales y conversaciones siguen en LANA
    whatsapp_meta: "still_connected",     // el número sigue conectado en Meta/LANA (desconectarlo requiere soporte)
    lana_automatic_replies: "not_stopped", // la IA de LANA puede seguir respondiendo si estaba activa
    scheduled_reminders: "still_scheduled", // los recordatorios ya programados en LANA se enviarán; SMYL ya no podrá cancelarlos
  };
}

async function verifyLanaApiKey(apiKey: string): Promise<LanaIdentity> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LANA_VERIFY_TIMEOUT_MS);
  try {
    // /contract autentica la API key sin consultar conversaciones ni cargar el
    // buzón. Es la comprobación más pequeña y estable para un arranque en frío.
    const response = await fetch(`${LANA_API_BASE}/contract`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
        ...lanaContractHeaders(),
      },
      signal: controller.signal,
    });
    if (response.status === 401 || response.status === 403) {
      throw new LanaVerificationError(
        "El código de enlace no es válido o fue revocado.",
        "invalid_credentials",
        401,
      );
    }
    if (!response.ok) {
      const retryableStatus = response.status === 408 || response.status === 429 || response.status >= 500;
      throw new LanaVerificationError(
        retryableStatus
          ? "LANA está tardando más de lo habitual. Tu enlace se conserva; intenta verificar de nuevo."
          : "LANA no pudo confirmar la conexión en este momento. Tu enlace se conserva.",
        "temporary",
        retryableStatus ? 503 : 502,
      );
    }
    const body = await response.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || body.ok !== true || !body.contract || typeof body.contract !== "object") {
      throw new LanaVerificationError(
        "LANA devolvió una respuesta inesperada. Tu enlace se conserva.",
        "temporary",
        502,
      );
    }
    return readLanaContract(body);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new LanaVerificationError(
        "LANA tardó demasiado en responder. Tu enlace se conserva; intenta verificar de nuevo.",
        "temporary",
        504,
      );
    }
    if (error instanceof LanaVerificationError) throw error;
    throw new LanaVerificationError(
      "No fue posible contactar a LANA. Tu enlace se conserva; intenta verificar de nuevo.",
      "temporary",
      503,
    );
  } finally {
    clearTimeout(timer);
  }
}

// Una clínica de SMYL sólo puede usar un tenant de LANA de producto SMYL y que no esté vinculado a otra clínica.
async function linkedElsewhere(lanaTenantId: string | null, tenantId: string): Promise<boolean> {
  if (!lanaTenantId) return false;
  const { data, error } = await admin.from("camila_tenants").select("id")
    .filter("config->integraciones->lana->>lana_tenant_id", "eq", lanaTenantId)
    .neq("id", tenantId).limit(1);
  if (error) throw new Error("No se pudo comprobar el enlace con LANA.");
  return !!data && data.length > 0;
}

async function assertLinkable(identity: LanaIdentity, tenantId: string, strict: boolean): Promise<{ verified: boolean }> {
  const decision = decideLanaLink(identity, { strict });
  if (!decision.ok) throw new LanaVerificationError(decision.message, "wrong_product", 409);
  if (await linkedElsewhere(identity.lanaTenantId, tenantId)) {
    throw new LanaVerificationError("Esa cuenta de LANA ya está vinculada a otra clínica de SMYL; cada clínica necesita la suya.", "wrong_product", 409);
  }
  return { verified: decision.verified };
}

function publicStatus(lana: LanaConfig | null, canManage: boolean): Record<string, unknown> {
  if (!lana) return { connected: false, estado: "pendiente", can_manage: canManage };
  return {
    connected: lana.estado === "conectada",
    estado: lana.estado,
    fingerprint: lana.fingerprint,
    product_verified: lana.product_verified === true,
    connected_at: lana.connected_at,
    last_verified_at: lana.last_verified_at,
    last_error: lana.last_error || null,
    provisioned_automatically: lana.provisioned_automatically === true,
    encryption: encryptionPending(lana) ? "pending_rotation" : "current",
    can_manage: canManage,
  };
}

async function provisionRequest(
  tenantId: string,
  clinicName: string,
  ownerEmail: string,
): Promise<{ request_id: string; requested_clinic_name: string; requested_owner_email: string | null }> {
  const { data: existing, error: selectError } = await admin.from("camila_lana_provisioning")
    .select("request_id,requested_clinic_name,requested_owner_email")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (selectError) throw new Error("No se pudo preparar la activación de LANA.");
  if (existing) return existing;

  const row = {
    tenant_id: tenantId,
    requested_clinic_name: clinicName,
    requested_owner_email: ownerEmail || null,
    status: "pending",
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await admin.from("camila_lana_provisioning")
    .insert(row)
    .select("request_id,requested_clinic_name,requested_owner_email")
    .maybeSingle();
  if (!error && data) return data;

  // Dos clics simultáneos pueden competir por la PK. Recuperar la fila
  // ganadora conserva una sola Idempotency-Key por clínica.
  const retry = await admin.from("camila_lana_provisioning")
    .select("request_id,requested_clinic_name,requested_owner_email")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (retry.error || !retry.data) throw new Error("No se pudo preparar la activación de LANA.");
  return retry.data;
}

async function provisionLana(
  tenantId: string,
  clinicName: string,
  ownerEmail: string,
): Promise<{ apiKey: string; lanaTenantId: string }> {
  if (!LANA_PLATFORM_SECRET) throw new Error("La activación automática de LANA aún no está configurada.");
  const request = await provisionRequest(tenantId, clinicName, ownerEmail);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(LANA_PROVISION_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${LANA_PLATFORM_SECRET}`,
        "Content-Type": "application/json",
        "Idempotency-Key": request.request_id,
        ...lanaContractHeaders(),
      },
      body: JSON.stringify({
        smyl_tenant_id: tenantId,
        clinic_name: request.requested_clinic_name,
        owner_email: request.requested_owner_email || "",
      }),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok || typeof data.api_key !== "string" || typeof data.lana_tenant_id !== "string") {
      throw new Error(typeof data.error === "string" ? data.error : "LANA no pudo preparar la cuenta.");
    }
    await admin.from("camila_lana_provisioning").update({
      status: "complete",
      lana_tenant_id: data.lana_tenant_id,
      last_error: null,
      completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("tenant_id", tenantId);
    return { apiKey: data.api_key, lanaTenantId: data.lana_tenant_id };
  } catch (error) {
    const message = error instanceof DOMException && error.name === "AbortError"
      ? "LANA tardó demasiado en preparar la cuenta."
      : error instanceof Error ? error.message : "No se pudo preparar la cuenta de LANA.";
    await admin.from("camila_lana_provisioning").update({
      status: "failed",
      last_error: message.slice(0, 500),
      updated_at: new Date().toISOString(),
    }).eq("tenant_id", tenantId);
    throw new Error(message);
  } finally {
    clearTimeout(timer);
  }
}

Deno.serve(async (req: Request) => {
  const CORS = makeCors(req, "GET, POST, OPTIONS");
  const json = (status: number, body: Record<string, unknown>): Response =>
    new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "GET" && req.method !== "POST") return json(405, { error: "Método no permitido." });

  const auth = await requireUser(req, CORS);
  if (auth.response) return auth.response;
  if (!auth.user || !auth.tenantId) return json(401, { error: "Se requiere una sesión profesional válida." });

  const canManage = auth.user.id === auth.tenantId;
  let body: Record<string, unknown> = {};
  if (req.method === "POST") {
    try { body = await req.json(); } catch { return json(400, { error: "Body JSON inválido." }); }
  }
  const action = req.method === "GET"
    ? new URL(req.url).searchParams.get("action") || "status"
    : String(body.action || "");

  try {
    const config = await readTenantConfig(auth.tenantId);
    const lana = readLanaConfig(config);

    if (action === "status") return json(200, publicStatus(lana, canManage));

    if (action === "provision") {
      if (!canManage) return json(403, { error: "Solo el dueño de la clínica puede activar LANA." });
      if (lana?.estado === "conectada") return json(200, { ok: true, ...publicStatus(lana, canManage) });
      if (lana) return json(409, { error: "La clínica ya tiene un enlace LANA. Verifícalo antes de crear otro." });
      const profile = await readTenantProfile(auth.tenantId);
      const provisioned = await provisionLana(auth.tenantId, profile.name, profile.email || auth.user.email || "");
      const identity = await verifyLanaApiKey(provisioned.apiKey);
      if (identity.lanaTenantId && provisioned.lanaTenantId && identity.lanaTenantId !== provisioned.lanaTenantId.toLowerCase()) {
        throw new LanaVerificationError("LANA devolvió un tenant distinto al dado de alta; no se vinculó.", "wrong_product", 409);
      }
      const linked = await assertLinkable({ product: identity.product, lanaTenantId: identity.lanaTenantId || provisioned.lanaTenantId?.toLowerCase() || null }, auth.tenantId, false);
      const encrypted = await encryptApiKey(provisioned.apiKey);
      const now = new Date().toISOString();
      const next: LanaConfig = {
        version: 1,
        api_key_ciphertext: encrypted.ciphertext,
        api_key_iv: encrypted.iv,
        key_version: encrypted.key_version,
        fingerprint: await fingerprint(provisioned.apiKey),
        estado: "conectada",
        connected_at: now,
        last_verified_at: now,
        last_error: null,
        lana_tenant_id: provisioned.lanaTenantId,
        provisioned_automatically: true,
        product_verified: linked.verified,
      };
      await writeLanaConfig(auth.tenantId, profile.config, next);
      return json(200, { ok: true, created: true, ...publicStatus(next, canManage) });
    }

    if (action === "disconnect") {
      // Desvincula SMYL de LANA y borra la credencial cifrada. No llama a LANA ni a Meta, así que los canales,
      // las conversaciones, la cuenta de WhatsApp y las respuestas automáticas de LANA siguen como estaban allá:
      // la respuesta lo dice con `report`. Para volver a conectar hace falta un código de enlace nuevo.
      if (!canManage) return json(403, { error: "Solo el dueño de la clínica puede desvincular la mensajería." });
      if (!lana) return json(200, { ok: true, unlinked: false, ...publicStatus(null, canManage) });
      await unlinkLanaConfig(auth.tenantId, config, lana, auth.user.id);
      return json(200, { ok: true, unlinked: true, report: unlinkReport(), ...publicStatus(null, canManage) });
    }

    if (action === "connect") {
      if (!canManage) return json(403, { error: "Solo el dueño de la clínica puede conectar LANA." });
      const apiKey = String(body.api_key || "").trim();
      if (apiKey.length < 24 || apiKey.length > 256 || /\s/.test(apiKey)) {
        return json(400, { error: "El código de enlace no tiene un formato válido." });
      }
      const identity = await verifyLanaApiKey(apiKey);
      // Código manual: LANA debe confirmar que es un tenant SMYL (strict). Una cuenta comercial nunca se mezcla con una clínica.
      await assertLinkable(identity, auth.tenantId, true);
      const encrypted = await encryptApiKey(apiKey);
      const now = new Date().toISOString();
      const next: LanaConfig = {
        version: 1,
        api_key_ciphertext: encrypted.ciphertext,
        api_key_iv: encrypted.iv,
        key_version: encrypted.key_version,
        fingerprint: await fingerprint(apiKey),
        estado: "conectada",
        connected_at: lana?.connected_at || now,
        last_verified_at: now,
        last_error: null,
        lana_tenant_id: identity.lanaTenantId || undefined,
        product_verified: true,
      };
      await writeLanaConfig(auth.tenantId, config, next);
      return json(200, { ok: true, ...publicStatus(next, canManage) });
    }

    if (action === "rotate_key") {
      // Vuelve a cifrar la credencial con la llave vigente. No llama a LANA y no cambia el código de enlace.
      if (!canManage) return json(403, { error: "Solo el dueño de la clínica puede renovar el cifrado." });
      if (!lana) return json(409, { error: "LANA todavía no está conectada." });
      const rotated = await reencryptIfNeeded(lana, keyring());
      if (!rotated) return json(200, { ok: true, rotated: false, ...publicStatus(lana, canManage) });
      await writeLanaConfig(auth.tenantId, config, rotated);
      return json(200, { ok: true, rotated: true, ...publicStatus(rotated, canManage) });
    }

    if (action === "verify") {
      if (!lana) return json(409, { error: "LANA todavía no está conectada." });
      let next = { ...lana };
      try {
        const identity = await verifyLanaApiKey(await decryptApiKey(lana));
        const decision = decideLanaLink(identity, { strict: false });
        if (!decision.ok) throw new LanaVerificationError(decision.message, "wrong_product", 409);
        next = { ...lana, estado: "conectada", last_verified_at: new Date().toISOString(), last_error: null,
          lana_tenant_id: lana.lana_tenant_id || identity.lanaTenantId || undefined, product_verified: decision.verified };
        // Rotación progresiva: si la llave vigente cambió, la credencial se vuelve a cifrar con la nueva en esta misma escritura.
        next = (await reencryptIfNeeded(next, keyring())) || next;
      } catch (error) {
        const verification = error instanceof LanaVerificationError ? error : null;
        // Un tenant que no es de producto SMYL se desactiva para el chat (mismo trato que una credencial inválida):
        // así una clínica enlazada por error a una cuenta comercial deja de leer su contexto.
        const invalidCredentials = verification?.failure === "invalid_credentials" || verification?.failure === "wrong_product";
        next = {
          ...lana,
          // Un timeout, 429 o 5xx no revoca una credencial. Conservar el estado
          // previo evita que una incidencia temporal bloquee todos los canales.
          estado: invalidCredentials ? "requiere_atencion" : lana.estado,
          last_error: error instanceof Error
            ? error.message
            : "No se pudo verificar la conexión. Tu enlace se conserva.",
        };
        await writeLanaConfig(auth.tenantId, config, next);
        return json(verification?.httpStatus || 500, {
          error: next.last_error,
          error_code: verification?.failure === "wrong_product" ? "wrong_product" : invalidCredentials ? "invalid_credentials" : "verification_temporary",
          retryable: !invalidCredentials,
          ...publicStatus(next, canManage),
        });
      }
      await writeLanaConfig(auth.tenantId, config, next);
      return json(200, { ok: true, ...publicStatus(next, canManage) });
    }

    return json(400, { error: "Acción no reconocida." });
  } catch (error) {
    console.error("[lana-connection]", error instanceof Error ? error.message : error);
    if (error instanceof LanaVerificationError) {
      return json(error.httpStatus, {
        error: error.message,
        error_code: error.failure === "wrong_product" ? "wrong_product" : error.failure === "invalid_credentials" ? "invalid_credentials" : "verification_temporary",
        retryable: error.failure === "temporary",
      });
    }
    return json(500, { error: "No se pudo completar la operación de LANA." });
  }
});
