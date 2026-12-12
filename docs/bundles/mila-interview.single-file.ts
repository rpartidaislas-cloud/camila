// ARCHIVO GENERADO por scripts/bundle-edge-function.mjs — no lo edites a mano.
// Es supabase/functions/mila-interview/index.ts con sus archivos de _shared incluidos,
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

// ── _shared/patient-scope.ts ──
const { actorCanAccessPatient, filterAccessiblePatients, actorCanAccessCase } = (() => {
// Alcance por paciente para las funciones Edge que usan service role (que se saltan la RLS).
// Un valor que declara el navegador no decide la regla: la base la resuelve con
// smyl_actor_can_access_patient_explicit (mismo criterio que periodontal-summary).
// Falla cerrado: ante cualquier error o respuesta que no sea `true`, el acceso se niega.
interface RpcClient {
  // deno-lint-ignore no-explicit-any
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: any; error: any }>;
}

// Dominios válidos en la base: patients, schedule, clinical, messages, finance (otro valor se niega).
async function actorCanAccessPatient(
  admin: RpcClient,
  tenantId: string,
  actorId: string,
  patientId: string,
  domain = "clinical",
): Promise<boolean> {
  if (!tenantId || !actorId || !patientId) return false;
  try {
    const { data, error } = await admin.rpc("smyl_actor_can_access_patient_explicit", {
      p_actor: actorId,
      p_tenant: tenantId,
      p_patient: patientId,
      p_domain: domain,
    });
    return !error && data === true;
  } catch (_e) {
    return false;
  }
}

// Conserva solo las filas cuyo paciente puede ver quien llama. `idOf` lee el id del paciente de la fila.
async function filterAccessiblePatients<T>(
  admin: RpcClient,
  tenantId: string,
  actorId: string,
  rows: T[],
  idOf: (row: T) => string,
  domain = "clinical",
): Promise<T[]> {
  const checks = await Promise.all(
    rows.map((row) => actorCanAccessPatient(admin, tenantId, actorId, idOf(row), domain)),
  );
  return rows.filter((_row, i) => checks[i]);
}

// Casos de simulación (camila_casos): la base decide con smyl_actor_case_visible_explicit (misma regla que la RLS): con paciente
// (propio o el de su vínculo de chat) rige el alcance del paciente; sin paciente y con creador, solo él y el perfil global;
// sin paciente ni creador (casos viejos, prospectos), como hasta ahora (el permiso clínico lo comprueba quien llama).
// Falla cerrado ante cualquier error.
interface CaseScopeRow {
  id?: string | null;
  paciente_id?: string | null;
  user_id?: string | null;
}

async function actorCanAccessCase(
  admin: RpcClient,
  tenantId: string,
  actorId: string,
  row: CaseScopeRow | null | undefined,
): Promise<boolean> {
  if (!tenantId || !actorId || !row || !row.id) return false;
  try {
    const { data, error } = await admin.rpc("smyl_actor_case_visible_explicit", {
      p_actor: actorId,
      p_tenant: tenantId,
      p_case: row.id,
      p_paciente: row.paciente_id ?? null,
      p_user: row.user_id ?? null,
    });
    return !error && data === true;
  } catch (_e) {
    return false;
  }
}

return { actorCanAccessPatient, filterAccessiblePatients, actorCanAccessCase };
})();

// ── _shared/branch-scope.ts ──
const { actorInBranch, actorBranches, filterByBranches } = (() => {
// Alcance por sucursal para las funciones Edge que usan service role (que se saltan la RLS y los triggers).
// La base lo resuelve con smyl_actor_in_branch_explicit / smyl_actor_branch_ids_explicit (migración
// 20270127100000): el actor sale de la sesión, nunca del cuerpo de la petición. Falla cerrado.
interface RpcClient {
  // deno-lint-ignore no-explicit-any
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: any; error: any }>;
}

// ¿Esta persona pertenece a esa sucursal? El dueño y el perfil «Todas las sucursales» pertenecen a todas.
async function actorInBranch(
  admin: RpcClient,
  tenantId: string,
  actorId: string,
  branchId: string | null | undefined,
): Promise<boolean> {
  if (!tenantId || !actorId || !branchId) return false;
  try {
    const { data, error } = await admin.rpc("smyl_actor_in_branch_explicit", {
      p_actor: actorId,
      p_tenant: tenantId,
      p_branch: branchId,
    });
    return !error && data === true;
  } catch (_e) {
    return false;
  }
}

// Sucursales de la persona. `global` = puede ver todas (sin lista). Si algo falla, no ve ninguna.
async function actorBranches(
  admin: RpcClient,
  tenantId: string,
  actorId: string,
): Promise<{ global: boolean; ids: Set<string> }> {
  const none = { global: false, ids: new Set<string>() };
  if (!tenantId || !actorId) return none;
  try {
    const global = await admin.rpc("smyl_actor_is_global_explicit", { p_actor: actorId, p_tenant: tenantId });
    if (global.error) return none;
    if (global.data === true) return { global: true, ids: new Set<string>() };
    const mine = await admin.rpc("smyl_actor_branch_ids_explicit", { p_actor: actorId, p_tenant: tenantId });
    if (mine.error || !Array.isArray(mine.data)) return none;
    const ids = (mine.data as unknown[]).map((row) => String(typeof row === "object" && row ? Object.values(row as Record<string, unknown>)[0] : row));
    return { global: false, ids: new Set(ids) };
  } catch (_e) {
    return none;
  }
}

// Conserva solo las filas de las sucursales de la persona. Las filas sin sucursal (null) solo las ve el perfil global.
function filterByBranches<T>(
  scope: { global: boolean; ids: Set<string> },
  rows: T[],
  branchOf: (row: T) => string | null | undefined,
): T[] {
  if (scope.global) return rows;
  return rows.filter((row) => {
    const id = branchOf(row);
    return !!id && scope.ids.has(id);
  });
}

return { actorInBranch, actorBranches, filterByBranches };
})();

// ── _shared/privacy-core.mjs ──
const { MENSAJE_IA_NO_PERMITIDA, MENSAJE_IA_SIN_AUTORIZACION, MENSAJE_IA_NO_VERIFICABLE, decidirIA } = (() => {
// Permiso del paciente para que sus datos pasen por herramientas de IA de proveedores externos (finalidad 'ai_processing').
// Regla (LFPDPPP: los datos de salud son sensibles y requieren consentimiento EXPRESO): solo se usa la IA cuando el paciente
// la autorizó ('granted'). Sin decisión registrada ('unknown') o si la retiró ('revoked') no se manda nada a la IA.
// Si no se puede comprobar (error de base de datos) también se bloquea: ante la duda no se manda nada a un tercero.
const MENSAJE_IA_NO_PERMITIDA = 'Este paciente no autorizó el uso de inteligencia artificial con sus datos. Captura o revisa esto manualmente.';
const MENSAJE_IA_SIN_AUTORIZACION = 'Este paciente aún no autoriza el uso de inteligencia artificial. Registra su autorización en Privacidad (o pídele que firme el aviso) antes de usar la IA.';
const MENSAJE_IA_NO_VERIFICABLE = 'No se pudo comprobar el permiso de IA del paciente. Inténtalo de nuevo en un momento.';

/** Convierte la respuesta de smyl_patient_privacy_state en una decisión: 'allowed' | 'missing' | 'revoked' | 'unavailable'. */
function decidirIA(result: any) {
  if (!result || result.error) return 'unavailable';
  const state = result.data;
  if (state === 'granted') return 'allowed';
  if (state === 'revoked') return 'revoked';
  if (state === 'unknown') return 'missing';
  return 'unavailable';
}

return { MENSAJE_IA_NO_PERMITIDA, MENSAJE_IA_SIN_AUTORIZACION, MENSAJE_IA_NO_VERIFICABLE, decidirIA };
})();

// ── _shared/privacy.ts ──
const { permisoIA, respuestaIAnegada } = (() => {
// Candado de privacidad para las funciones que mandan datos de un paciente a una IA externa. La regla vive en privacy-core.mjs.

type PermisoIA = 'allowed' | 'missing' | 'revoked' | 'unavailable';

// deno-lint-ignore no-explicit-any
async function permisoIA(admin: any, tenantId: string, patientId: string): Promise<PermisoIA> {
  try {
    const result = await admin.rpc('smyl_patient_privacy_state', { p_tenant: tenantId, p_patient: patientId, p_purpose: 'ai_processing' });
    return decidirIA(result);
  } catch { return 'unavailable'; }
}

/** Respuesta lista para devolver cuando NO se puede usar IA con este paciente; null si se puede continuar. */
function respuestaIAnegada(permiso: PermisoIA): { status: number; body: { error: string; code: string } } | null {
  if (permiso === 'allowed') return null;
  if (permiso === 'revoked') return { status: 403, body: { error: MENSAJE_IA_NO_PERMITIDA, code: 'patient_ai_not_allowed' } };
  if (permiso === 'missing') return { status: 403, body: { error: MENSAJE_IA_SIN_AUTORIZACION, code: 'patient_ai_consent_missing' } };
  return { status: 503, body: { error: MENSAJE_IA_NO_VERIFICABLE, code: 'patient_ai_unverifiable' } };
}

return { permisoIA, respuestaIAnegada };
})();

// ── _shared/ai-quota.ts ──
const { TOPES_RADIOGRAFIA_PREDETERMINADOS, leerTopesRadiografia, evaluarTope, inicioDiaUTC, inicioMesUTC } = (() => {
// Tope de análisis de IA por clínica (auditoría del panel admin, 2026-11-06): sin esto, una sesión (o un script con una
// sesión robada) podía lanzar análisis de radiografía sin límite y la factura de Anthropic la pagaba SMYL.
// Los límites son generosos para uso clínico normal y se ajustan con variables de entorno sin publicar código.

interface TopesIA {
  diario: number;
  mensual: number;
}

const TOPES_RADIOGRAFIA_PREDETERMINADOS: TopesIA = { diario: 60, mensual: 600 };

function entero(valor: string | undefined, predeterminado: number): number {
  const n = Math.floor(Number(valor));
  return Number.isFinite(n) && n > 0 ? n : predeterminado;
}

function leerTopesRadiografia(env: { get(name: string): string | undefined }): TopesIA {
  return {
    diario: entero(env.get("RADIOGRAPH_DAILY_LIMIT"), TOPES_RADIOGRAFIA_PREDETERMINADOS.diario),
    mensual: entero(env.get("RADIOGRAPH_MONTHLY_LIMIT"), TOPES_RADIOGRAFIA_PREDETERMINADOS.mensual),
  };
}

type ResultadoTope = { permitido: true } | { permitido: false; periodo: "diario" | "mensual"; mensaje: string };

function evaluarTope(usoDiario: number, usoMensual: number, topes: TopesIA): ResultadoTope {
  if (usoDiario >= topes.diario) {
    return { permitido: false, periodo: "diario", mensaje: `Tu clínica llegó al límite diario de ${topes.diario} análisis de radiografía. Podrás continuar mañana o pedir que se amplíe el límite.` };
  }
  if (usoMensual >= topes.mensual) {
    return { permitido: false, periodo: "mensual", mensaje: `Tu clínica llegó al límite mensual de ${topes.mensual} análisis de radiografía. Pide que se amplíe el límite para continuar.` };
  }
  return { permitido: true };
}

// Inicio del día/mes en UTC (suficiente para un tope de costo; no es una regla clínica).
function inicioDiaUTC(ahora: Date): string {
  return new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate())).toISOString();
}
function inicioMesUTC(ahora: Date): string {
  return new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), 1)).toISOString();
}

return { TOPES_RADIOGRAFIA_PREDETERMINADOS, leerTopesRadiografia, evaluarTope, inicioDiaUTC, inicioMesUTC };
})();

// ── _shared/mila-tts-core.mjs ──
const { TTS_MAX_CHARS, TTS_MODEL_DEFAULT, TTS_FORMAT_DEFAULT, TTS_TIMEOUT_MS, TTS_TOPES_PREDETERMINADOS, esUuid, enteroEnPalabras, numerosAPalabras, limpiarTextoVoz, ajustesVoz, urlElevenLabs, cuerpoElevenLabs, TTS_CONTEXTO_MAX, contextoVoz, topesTts, evaluarTopesTts, nombresPropios, coincidePaciente, creditosTts, codigoProveedor } = (() => {
// Voz de MILA con ElevenLabs (sin Deno ni red). La función mila-tts recibe TEXTO que MILA ya va a decir, lo manda a ElevenLabs y devuelve el audio.
// Nada se guarda: ni el texto ni el audio. El texto nunca se escribe en logs.
const TTS_MAX_CHARS = 500;
const TTS_MODEL_DEFAULT = "eleven_flash_v2_5"; // modelo de baja latencia; se puede cambiar con ELEVENLABS_MODEL
const TTS_FORMAT_DEFAULT = "mp3_44100_64";
const TTS_TIMEOUT_MS = 12_000;
// Topes por defecto (se ajustan con variables de entorno). Se cuentan PETICIONES y CARACTERES por clínica, peticiones por usuario y por hora, y ráfagas simultáneas.
const TTS_TOPES_PREDETERMINADOS = { usuarioHora: 60, rafaga: 3, diario: 800, diarioCaracteres: 150000, mensual: 15000 };
const FORMATOS = /^(mp3_(22050_32|44100_32|44100_64|44100_96|44100_128|44100_192)|opus_48000_(32|64|96|128|192)|pcm_(16000|22050|24000|44100))$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const esUuid = (v) => typeof v === "string" && UUID.test(v);

// ───────── Números en español hablado ─────────
// Los modelos de voz leen mal las cifras en español (las dicen en otro idioma, por dígitos o con acentos raros). Antes de mandar el texto, las cifras se escriben con palabras.
const UNIDADES = ["cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce", "trece", "catorce", "quince", "dieciséis", "diecisiete", "dieciocho", "diecinueve", "veinte", "veintiuno", "veintidós", "veintitrés", "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve"];
const DECENAS = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];
const CENTENAS = ["", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos", "ochocientos", "novecientos"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
function hasta999(n: any) {
  if (n < 30) return UNIDADES[n];
  if (n < 100) { const d = Math.floor(n / 10), u = n % 10; return u ? `${DECENAS[d]} y ${UNIDADES[u]}` : DECENAS[d]; }
  if (n === 100) return "cien";
  const c = Math.floor(n / 100), r = n % 100; return r ? `${CENTENAS[c]} ${hasta999(r)}` : CENTENAS[c];
}
/** Entero 0–999 999 999 en palabras («mil quinientos veinte»). Fuera de rango devuelve los dígitos. */
function enteroEnPalabras(n: any) {
  n = Math.floor(Number(n));
  if (!Number.isFinite(n) || n < 0 || n > 999999999) return String(n);
  if (n < 1000) return hasta999(n);
  if (n < 1000000) { const m = Math.floor(n / 1000), r = n % 1000; return `${m === 1 ? "mil" : `${hasta999(m)} mil`}${r ? ` ${hasta999(r)}` : ""}`; }
  const mm = Math.floor(n / 1000000), r = n % 1000000;
  return `${mm === 1 ? "un millón" : `${enteroEnPalabras(mm)} millones`}${r ? ` ${enteroEnPalabras(r)}` : ""}`;
}
// «uno» se vuelve «un/una» delante de un sustantivo («1 año» → «un año», «21 citas» → «veintiuna citas»). Es una heurística por terminación: puede fallar con palabras raras.
function conGenero(palabras: any, siguiente: any) {
  if (!/(^|\s)(uno|veintiuno)$/.test(palabras) || !siguiente) return palabras;
  const fem = (/(a|as|ión|iones|dad|dades)$/i.test(siguiente) && !/^(día|días|mapa|mapas|problema|problemas)$/i.test(siguiente)) || /^(vez|luz|cruz|tos|mano|manos|piel|sal)$/i.test(siguiente);
  return palabras.replace(/veintiuno$/, fem ? "veintiuna" : "veintiún").replace(/(^|\s)uno$/, (m, sp) => `${sp}${fem ? "una" : "un"}`);
}
const cifra = (digitos, siguiente) => conGenero(enteroEnPalabras(Number(digitos)), siguiente);
const sigPalabra = (t, desde) => (/^\s+([\p{L}]+)/u.exec(t.slice(desde)) || [])[1] || "";
const porDigitos = (d) => String(d).split("").map((x) => UNIDADES[Number(x)]).join(" ");
function decimalEnPalabras(ent: any, dec: any) {
  return `${enteroEnPalabras(Number(ent))} punto ${dec.length <= 2 ? enteroEnPalabras(Number(dec)) : porDigitos(dec)}`;
}
const fechaEnPalabras = (d, m, y) => `${enteroEnPalabras(Number(d))} de ${MESES[Number(m) - 1]}${y ? ` de ${enteroEnPalabras(y.length === 2 ? 2000 + Number(y) : Number(y))}` : ""}`;
const diaMesValido = (d, m) => Number(m) >= 1 && Number(m) <= 12 && Number(d) >= 1 && Number(d) <= 31;
const FRACCIONES = { "1/2": ["medio", "media"], "1/3": ["un tercio"], "2/3": ["dos tercios"], "1/4": ["un cuarto"], "3/4": ["tres cuartos"] };
// ¿Es un teléfono? Con «+»: 8–15 dígitos. Sin «+»: 10 dígitos seguidos, o 7–13 con separadores y al menos un grupo de 3+ dígitos (así «piezas 11 12 13 14» no se confunde).
function esTelefono(m: any) {
  const dig = m.replace(/\D/g, "").length, grupos = m.trim().replace(/^\+/, "").split(/[\s-]+/).filter(Boolean);
  if (m.trim().startsWith("+")) return dig >= 8 && dig <= 15;
  if (grupos.length === 1) return dig === 10;
  return dig >= 7 && dig <= 13 && grupos.some((g) => g.length >= 3);
}

/** Escribe con palabras las cifras de un texto en español: fechas, horas, dinero, porcentajes, fracciones, decimales, teléfonos, rangos y enteros. */
function numerosAPalabras(texto: any) {
  let t = String(texto == null ? "" : texto);
  // Fechas: aaaa-mm-dd, dd/mm/aaaa, dd-mm-aaaa, dd/mm/aa
  t = t.replace(/(?<![\d/-])(\d{4})-(\d{1,2})-(\d{1,2})(?![\d/-])/g, (m, y, mo, d) => (diaMesValido(d, mo) ? fechaEnPalabras(d, mo, y) : m));
  t = t.replace(/(?<![\d/-])(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})(?![\d/-])/g, (m, d, mo, y) => (diaMesValido(d, mo) ? fechaEnPalabras(d, mo, y) : m));
  // Fracciones comunes (1/2, 1/4, 3/4…) y día/mes sin año (15/03)
  t = t.replace(/(?<![\d/.,])(\d+[.,]\d+)\/(\d+)(?![\d/])/g, "$1 sobre $2"); // dosis «2.5/3 mg»: nunca se confunde con una fecha
  t = t.replace(/(?<![\d/.,])(\d{1,2})\/(\d{1,2})(?![\d/])/g, (m, a, b, off, all) => {
    const f = FRACCIONES[`${a}/${b}`];
    if (f) { if (f.length === 2) return /(a|as)$/i.test(sigPalabra(all, off + m.length)) ? f[1] : f[0]; return f[0]; }
    return Number(a) > Number(b) && diaMesValido(a, b) ? fechaEnPalabras(a, b, "") : m;
  });
  // Horas: rangos 9:00-10:30 y horas sueltas
  const hora = (h, mi) => `${enteroEnPalabras(Number(h))} ${Number(mi) === 0 ? "en punto" : (mi[0] === "0" ? `cero ${enteroEnPalabras(Number(mi))}` : enteroEnPalabras(Number(mi)))}`;
  t = t.replace(/(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)\s?[-–]\s?([01]?\d|2[0-3]):([0-5]\d)(?![\d:])/g, (m, h1, m1, h2, m2) => `${hora(h1, m1)} a ${hora(h2, m2)}`);
  t = t.replace(/(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])/g, (m, h, mi) => hora(h, mi));
  // Dinero: $1,500.50 / $500 / $1.000 (si ya dice «pesos» no se repite)
  t = t.replace(/\$\s?(\d{1,3}(?:\.\d{3})+)(?![\d.,])/g, (m, n) => "$" + n.replace(/\./g, ""));
  t = t.replace(/\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?!\d)(\s+(?:pesos|mxn|mn)\b)?/gi, (m, ent, cts, ya) => {
    const n = Number(ent.replace(/,/g, "")), palabras = conGenero(enteroEnPalabras(n), "peso");
    if (ya) return `${palabras}${ya}`;
    const base = `${palabras}${n === 1 ? " peso" : n > 0 && n % 1000000 === 0 ? " de pesos" : " pesos"}`;
    return cts && Number(cts) > 0 ? `${base} con ${enteroEnPalabras(Number(cts.length === 1 ? cts + "0" : cts))} centavos` : base;
  });
  // Porcentajes
  t = t.replace(/(\d+)(?:\.(\d+))?\s?%/g, (m, n, dec) => `${dec ? decimalEnPalabras(n, dec) : enteroEnPalabras(Number(n))} por ciento`);
  // Teléfonos: solo los que lo parecen de verdad (ver esTelefono); el resto sigue como cifras normales
  t = t.replace(/(?<![\d.,])\+?\d[\d\s-]{4,}\d(?!\d|[.,]\d)/g, (m) => (esTelefono(m) ? `${m.trim().startsWith("+") ? "más " : ""}${porDigitos(m.replace(/\D/g, ""))}` : m));
  // Miles con punto solo cuando es claramente dinero: «1.000 pesos» (con «$» se resuelve antes, en la regla de dinero)
  t = t.replace(/(?<![\d.,])(\d{1,3}(?:\.\d{3})+)(?=\s+(?:pesos|mxn|mn)\b)/gi, (m, n) => n.replace(/\./g, ""));
  // Rangos 3-4 y 2.5-3 (solo entre cifras)
  const oper = (x) => (/[.,]/.test(x) ? decimalEnPalabras(...x.split(/[.,]/)) : cifra(x, ""));
  t = t.replace(/(?<![\d.,-])(\d+(?:[.,]\d{1,2})?)\s?[-–]\s?(\d+(?:[.,]\d{1,2})?)(?![\d.,-])/g, (m, a, b) => `${oper(a)} a ${oper(b)}`);
  // Miles con coma: 1,500
  t = t.replace(/(?<![\d.,])\d{1,3}(?:,\d{3})+(?![\d,]|\.\d)/g, (m, off, all) => cifra(m.replace(/,/g, ""), sigPalabra(all, off + m.length)));
  // Decimales con punto o con coma (1 o 2 decimales con coma: 2,5 mg): 3.5 / 2,5
  t = t.replace(/(?<![\d.,])(\d+)\.(\d+)(?!\d|\.\d)/g, (m, ent, dec) => decimalEnPalabras(ent, dec));
  t = t.replace(/(?<![\d.,])(\d{1,3}),(\d{1,2})(?![\d,]|\.\d)/g, (m, ent, dec) => decimalEnPalabras(ent, dec));
  // Negativos «-5»
  t = t.replace(/(^|\s)[-–−](?=\d)/g, "$1menos ");
  // Enteros sueltos: pegados a unidades (500mg) sí; pegados a otras letras (3D, B12) no
  t = t.replace(/(?<![\p{L}\d.,])\d+(?!\d|[.,]\d|(?!(?:mg|mcg|ml|kg|cm|mm|ui|g|l)(?![\p{L}\d]))\p{L})/gu, (m, off, all) => { const pegada = /\p{L}/u.test(all[off + m.length] || "") ? " " : ""; return (m.length > 9 ? porDigitos(m) : cifra(m, sigPalabra(all, off + m.length))) + pegada; });
  return t;
}

/** Deja el texto listo para hablarse: sin marcadores de herramientas, enlaces, markdown ni espacios sobrantes; tope de longitud sin cortar a media frase si se puede. */
function limpiarTextoVoz(texto: any) {
  if (typeof texto !== "string") return "";
  let t = String(texto)
    .replace(/\|{2,}[A-Z_]*\s*(\{[\s\S]*?\})?/g, " ")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/[*_`#>~]+/g, " ")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  t = numerosAPalabras(t).replace(/\s+/g, " ").trim();
  if (t.length > TTS_MAX_CHARS) {
    const corte = t.slice(0, TTS_MAX_CHARS);
    const fin = Math.max(corte.lastIndexOf(". "), corte.lastIndexOf("? "), corte.lastIndexOf("! "));
    t = (fin > TTS_MAX_CHARS * 0.5 ? corte.slice(0, fin + 1) : corte).trim();
  }
  return t;
}

const num = (v, d, min, max) => { const x = Number(v); return Number.isFinite(x) && x >= min && x <= max ? x : d; };
/** Ajustes desde variables de entorno. `voiceId` vacío = voz no configurada (la función responde 503 y el cliente usa la voz del navegador). */
function ajustesVoz(env: any) {
  const g = (k) => (env && typeof env.get === "function" ? env.get(k) : env ? env[k] : "") || "";
  const voiceId = String(g("ELEVENLABS_VOICE_ID")).trim();
  const formato = String(g("ELEVENLABS_OUTPUT_FORMAT")).trim();
  return {
    voiceId: /^[A-Za-z0-9]{10,40}$/.test(voiceId) ? voiceId : "",
    model: String(g("ELEVENLABS_MODEL")).trim() || TTS_MODEL_DEFAULT,
    format: FORMATOS.test(formato) ? formato : TTS_FORMAT_DEFAULT,
    stability: num(g("ELEVENLABS_STABILITY"), 0.5, 0, 1), similarity: num(g("ELEVENLABS_SIMILARITY"), 0.75, 0, 1), speed: num(g("ELEVENLABS_SPEED"), 1.0, 0.7, 1.2),
  };
}
function urlElevenLabs(a: any) {
  return `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(a.voiceId)}/stream?output_format=${encodeURIComponent(a.format)}`;
}
/** Cuerpo de la petición. `conIdioma` agrega language_code=es (algunos modelos lo rechazan: se reintenta sin él). */
function cuerpoElevenLabs(texto: any, a: any, conIdioma = true, ctx = null) {
  const body = { text: texto, model_id: a.model, voice_settings: { stability: a.stability, similarity_boost: a.similarity, speed: a.speed } };
  if (conIdioma) body.language_code = "es";
  // Continuidad de entonación entre frases (parámetros oficiales de ElevenLabs). Sin contexto el cuerpo queda idéntico.
  if (ctx && typeof ctx.prev === "string" && ctx.prev) body.previous_text = ctx.prev;
  if (ctx && typeof ctx.next === "string" && ctx.next) body.next_text = ctx.next;
  return body;
}

const TTS_CONTEXTO_MAX = 300;
/** Limpia el contexto de entonación que manda el celular: prev = últimos 300 caracteres, next = primeros 300; lo que no sea cadena se ignora. Devuelve null si no queda nada. */
function contextoVoz(prev: any, next: any) {
  const p = limpiarTextoVoz(typeof prev === "string" ? prev : "").slice(-TTS_CONTEXTO_MAX).trim();
  const n = limpiarTextoVoz(typeof next === "string" ? next : "").slice(0, TTS_CONTEXTO_MAX).trim();
  if (!p && !n) return null;
  const ctx = {};
  if (p) ctx.prev = p;
  if (n) ctx.next = n;
  return ctx;
}

function topesTts(env: any) {
  const g = (k) => (env && typeof env.get === "function" ? env.get(k) : env ? env[k] : "");
  const n = (v, d) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? Math.floor(x) : d; };
  const d = TTS_TOPES_PREDETERMINADOS;
  return { usuarioHora: n(g("MILA_TTS_USER_HOURLY_LIMIT"), d.usuarioHora), rafaga: n(g("MILA_TTS_BURST_LIMIT"), d.rafaga), diario: n(g("MILA_TTS_DAILY_LIMIT"), d.diario),
    diarioCaracteres: n(g("MILA_TTS_DAILY_CHARS"), d.diarioCaracteres), mensual: n(g("MILA_TTS_MONTHLY_LIMIT"), d.mensual) };
}
/**
 * medidas: { usuarioHora, rafaga, diario, diarioCaracteres, mensual } (ya incluyen la petición actual, que se anota ANTES de llamar al proveedor).
 * Se rechaza cuando se SUPERA el tope (la petición actual cuenta). Devuelve { permitido, motivo, mensaje }.
 */
function evaluarTopesTts(m: any, topes: any) {
  const texto = " Sigo respondiendo por texto.";
  if (m.rafaga > topes.rafaga) return { permitido: false, motivo: "rafaga", mensaje: "MILA está hablando demasiado rápido para tu cuenta." + texto };
  if (m.usuarioHora > topes.usuarioHora) return { permitido: false, motivo: "usuario", mensaje: "Se alcanzó tu límite de voz por hora." + texto };
  if (m.diario > topes.diario || m.diarioCaracteres > topes.diarioCaracteres) return { permitido: false, motivo: "diario", mensaje: "Se alcanzó el límite diario de voz de MILA." + texto };
  if (m.mensual > topes.mensual) return { permitido: false, motivo: "mensual", mensaje: "Se alcanzó el límite mensual de voz de MILA." + texto };
  return { permitido: true, motivo: "", mensaje: "" };
}

// ───────── Nombres de pacientes en el texto ─────────
// El texto sale a un tercero (ElevenLabs). Si MILA va a decir el nombre de un paciente de la clínica, debe venir con su paciente_id (y su autorización de IA).
const COMUNES = new Set(["Listo", "Hola", "Claro", "Perfecto", "Entendido", "Gracias", "Buenos", "Buenas", "Dias", "Tardes", "Noches", "Cita", "Citas", "Agenda", "Lunes", "Martes", "Miercoles", "Jueves", "Viernes", "Sabado", "Domingo", "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre", "Sucursal", "Doctor", "Doctora", "Dra", "Dr", "Mila", "Para", "Quieres", "Confirmo", "Confirmar", "Cancelar", "Cotizacion", "Servicio", "Profesional", "Paciente", "Limpieza", "Consulta"]);
const sinAcentos = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
/** Palabras con inicial mayúscula (posibles nombres propios), sin acentos y en minúsculas, únicas y máximo 12. */
function nombresPropios(texto: any) {
  const out = []; const vistos = new Set();
  for (const m of String(texto || "").matchAll(/(?<![\p{L}\p{N}])[A-ZÁÉÍÓÚÑ][a-záéíóúñü]{2,}(?![\p{L}\p{N}])/gu)) {
    const w = m[0], k = sinAcentos(w);
    if (COMUNES.has(w.normalize("NFD").replace(/[̀-ͯ]/g, "")) || vistos.has(k)) continue;
    vistos.add(k); out.push(k); if (out.length >= 12) break;
  }
  return out;
}
/** ¿Algún paciente de `filas` ({nombre, apellido}) tiene su nombre y su primer apellido (o todas las palabras de su nombre) en `tokens`? */
function coincidePaciente(tokens: any, filas: any) {
  const set = new Set(tokens);
  for (const f of Array.isArray(filas) ? filas : []) {
    const nombre = sinAcentos(f && f.nombre).split(/\s+/).filter(Boolean), apellido = sinAcentos(f && f.apellido).split(/\s+/).filter(Boolean);
    if (!nombre.length || !nombre.every((w) => set.has(w))) continue;
    if (apellido.length ? set.has(apellido[0]) : nombre.length >= 2) return true;
  }
  return false;
}

/** 1 crédito de IA por cada 500 caracteres (mínimo 1). */
const creditosTts = (chars) => Math.max(1, Math.ceil((Number(chars) || 1) / 500));

/** Códigos que el cliente entiende para decidir si deja de intentar con ElevenLabs un rato. */
function codigoProveedor(status: any) {
  if (status === 401 || status === 403) return { http: 503, code: "tts_not_configured", error: "La voz de MILA no está disponible por ahora." };
  if (status === 402 || status === 429) return { http: 503, code: "tts_provider_quota", error: "La voz de MILA no está disponible por ahora." };
  return { http: 502, code: "tts_provider_error", error: "No se pudo generar la voz de MILA." };
}

return { TTS_MAX_CHARS, TTS_MODEL_DEFAULT, TTS_FORMAT_DEFAULT, TTS_TIMEOUT_MS, TTS_TOPES_PREDETERMINADOS, esUuid, enteroEnPalabras, numerosAPalabras, limpiarTextoVoz, ajustesVoz, urlElevenLabs, cuerpoElevenLabs, TTS_CONTEXTO_MAX, contextoVoz, topesTts, evaluarTopesTts, nombresPropios, coincidePaciente, creditosTts, codigoProveedor };
})();

// ── _shared/mila-tts-run.ts ──
const { generarVoz } = (() => {
// Núcleo compartido de la voz de MILA (ElevenLabs): lo usan `mila-tts` (sesión de profesional) y `mila-interview` (celular vinculado por token).
// Quien llama ya autenticó y decide: clave de uso (a quién se le cuentan los topes), paciente a proteger y topes. Aquí se anota el uso ANTES de llamar al proveedor,
// se aplican los topes (falla cerrada) y se devuelve el audio. Nunca se guarda ni se registra el texto.

const SIN_LIMITE = "stop_reason.is.null,stop_reason.neq.limit"; // las peticiones rechazadas por tope no cuentan contra el tope

// deno-lint-ignore no-explicit-any
type Json = Record<string, any>;
const json = (cors: Record<string, string>, status: number, body: Json) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });

type OpcionesVoz = {
  // deno-lint-ignore no-explicit-any
  admin: any; cors: Record<string, string>; tenantId: string; texto: string;
  /** Clave a la que se cuentan los topes por hora y por ráfaga (`u:<usuario>` o `i:<entrevista>`). */
  claveUso: string;
  /** Topes ya resueltos (por defecto los de entorno). */
  topes?: ReturnType<typeof topesTts>;
  enforced: boolean;
  /** Frase anterior / siguiente (ya limpias) para que la entonación continúe; no cuentan para los topes ni el cobro. */
  contexto?: { prev?: string; next?: string } | null;
  env: { get(k: string): string | undefined };
};

async function generarVoz(o: OpcionesVoz): Promise<Response> {
  const { admin, cors: CORS, tenantId, texto, claveUso, enforced: CONSUMABLES_ENFORCED } = o;
  const key = o.env.get("ELEVENLABS_API_KEY");
  const ajustes = ajustesVoz(o.env);
  if (!key || !ajustes.voiceId) return json(CORS, 503, { error: "La voz de MILA no está configurada todavía.", code: "tts_not_configured", detalle: !key ? "falta_clave" : "falta_voz" });

  if (CONSUMABLES_ENFORCED) {
    const { data: wallet } = await admin.from("smyl_wallets").select("balance_units").eq("tenant_id", tenantId).eq("resource", "ai_credits").maybeSingle();
    if (!wallet || Number(wallet.balance_units) < creditosTts(texto.length)) return json(CORS, 402, { error: "No hay créditos de IA suficientes para la voz de MILA.", code: "tts_quota" });
  }

  // Se anota la petición ANTES de llamar al proveedor (outcome 'incomplete' = en curso). request_id lleva el usuario («u:<id>») para el tope por usuario;
  // input_tokens guarda los CARACTERES (no hay tokens); nunca se guarda el texto.
  const inicio = Date.now();
  const { data: fila, error: anotarError } = await admin.from("smyl_ai_usage_log").insert({ tenant_id: tenantId, feature: "mila_tts", model: ajustes.model.slice(0, 80), request_id: claveUso.slice(0, 120), outcome: "incomplete", input_tokens: texto.length, stop_reason: "pending" }).select("id").single();
  if (anotarError || !fila) {
    console.error("[mila-tts] no se pudo anotar el uso (¿falta la migración 20261222100000?):", anotarError?.message || "sin fila");
    // `detalle` solo trae un código corto (nunca texto, claves ni datos): permite saber la causa sin abrir los registros del servidor.
    return json(CORS, 503, { error: "La voz de MILA no está disponible por ahora.", code: "tts_not_configured", detalle: `anotacion_${String(anotarError?.code || "sin_fila").slice(0, 12)}` });
  }
  const cerrar = async (outcome: "ok" | "error", stop: string) => {
    const { error } = await admin.from("smyl_ai_usage_log").update({ outcome, stop_reason: stop.slice(0, 40), duration_ms: Math.max(0, Math.round(Date.now() - inicio)) }).eq("id", fila.id);
    if (error) console.error("[mila-tts] no se pudo cerrar el registro de uso:", error.message);
  };

  const ahora = new Date(), hace1h = new Date(ahora.getTime() - 3_600_000).toISOString(), hace1min = new Date(ahora.getTime() - 60_000).toISOString();
  const base = () => admin.from("smyl_ai_usage_log").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).eq("feature", "mila_tts").or(SIN_LIMITE);
  const [usuarioHora, rafaga, dia, diaFilas, mes] = await Promise.all([
    base().eq("request_id", claveUso).gte("created_at", hace1h),
    base().eq("request_id", claveUso).eq("outcome", "incomplete").gte("created_at", hace1min),
    base().gte("created_at", inicioDiaUTC(ahora)),
    admin.from("smyl_ai_usage_log").select("input_tokens").eq("tenant_id", tenantId).eq("feature", "mila_tts").or(SIN_LIMITE).gte("created_at", inicioDiaUTC(ahora)).limit(1000),
    base().gte("created_at", inicioMesUTC(ahora)),
  ]);
  // Si no se pueden contar los usos, no se habla (falla cerrada): sin conteo no hay tope.
  if ([usuarioHora, rafaga, dia, diaFilas, mes].some((r) => r.error)) {
    console.error("[mila-tts] no se pudo comprobar el tope de uso");
    await cerrar("error", "limit_check");
    return json(CORS, 503, { error: "La voz de MILA no está disponible por ahora.", code: "tts_not_configured", detalle: "conteo_de_topes" });
  }
  const filasDia = diaFilas.data || [];
  const caracteresDia = filasDia.length >= 1000 ? Number.POSITIVE_INFINITY : filasDia.reduce((a: number, f: Json) => a + (Number(f.input_tokens) || 0), 0);
  const tope = evaluarTopesTts({ usuarioHora: usuarioHora.count || 0, rafaga: rafaga.count || 0, diario: dia.count || 0, diarioCaracteres: caracteresDia, mensual: mes.count || 0 }, (o.topes || topesTts(o.env)));
  if (!tope.permitido) { await cerrar("error", "limit"); return json(CORS, 429, { error: tope.mensaje, code: "tts_quota" }); }

  const pedir = async (conIdioma: boolean) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TTS_TIMEOUT_MS);
    try {
      return await fetch(urlElevenLabs(ajustes), { method: "POST", signal: controller.signal, headers: { "xi-api-key": key, "content-type": "application/json", accept: "audio/mpeg" }, body: JSON.stringify(cuerpoElevenLabs(texto, ajustes, conIdioma, o.contexto)) });
    } finally { clearTimeout(timer); }
  };
  try {
    let resp = await pedir(true);
    if (resp.status === 400 || resp.status === 422) resp = await pedir(false); // algunos modelos no aceptan language_code
    if (!resp.ok || !resp.body) {
      // Solo estado HTTP: nunca el texto ni el cuerpo de la respuesta.
      console.error("[mila-tts] ElevenLabs respondió", resp.status);
      await cerrar("error", `http_${resp.status}`);
      const c = codigoProveedor(resp.status);
      return json(CORS, c.http, { error: c.error, code: c.code, detalle: `proveedor_${resp.status}` });
    }
    await cerrar("ok", "end_turn");
    const { error: usageError } = await admin.rpc("smyl_consume", {
      p_tenant_id: tenantId, p_resource: "ai_credits", p_quantity_units: creditosTts(texto.length), p_idempotency_key: `mila-tts:${fila.id}`,
      p_source_type: "mila_tts", p_source_id: null, p_provider: "elevenlabs", p_provider_model: ajustes.model,
      p_metadata: { caracteres: texto.length, formato: ajustes.format }, p_enforce: CONSUMABLES_ENFORCED,
    });
    if (usageError) console.error("[mila-tts] no se pudo registrar el consumo:", usageError.message);
    // octet-stream: supabase-js devuelve un Blob (con audio/mpeg lo leería como texto y dañaría el audio).
    return new Response(resp.body, { status: 200, headers: { ...CORS, "Content-Type": "application/octet-stream", "Cache-Control": "no-store", "X-Mila-Tts-Chars": String(texto.length) } });
  } catch (e) {
    await cerrar("error", (e as Error)?.name === "AbortError" ? "timeout" : "network");
    return json(CORS, 502, { error: (e as Error)?.name === "AbortError" ? "La voz tardó demasiado." : "No se pudo contactar al servicio de voz.", code: "tts_provider_error", detalle: (e as Error)?.name === "AbortError" ? "timeout" : "red" });
  }
}

return { generarVoz };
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

// ── _shared/mila-interview-contract.mjs ──
const { HISTORY_SECTIONS, SECTION_LABELS, TEETH, SURFACES, CONDITION_CODES, COMFORT_OPTIONS, COMFORT_KEYS, MENTAL_HEALTH_OPTIONS, HISTORY_SCHEMA, EXAM_SCHEMA, HISTORY_PROMPT, EXAM_PROMPT, plain, quoteFound, cleanComfort, splitDate, normalizeHistory, surfaceAllowed, normalizeExam, INTERVIEW_GUIDE, ALERT_TYPES, ALERT_LABELS, INTERVIEWER_TOOLS, firstName, buildInterviewerInstructions, summarizeKnownHistory, FORM_ALERT_OPTIONS, FORM_HABIT_OPTIONS, MED_REASON_OPTIONS, MED_NAME_UNKNOWN, medNameFollowUp, CONDITION_OPTIONS, conditionKeysOf, matchConditionLines, conditionEdits, conditionEditsNote, INFORMANT_RELATIONS, cleanInformant, buildFromForm } = (() => {
// MILA · Entrevista (historia clínica) y exploración dictada desde el celular.
// Contrato puro (sin red ni Deno) para que se pueda probar en Node: esquemas que se piden al modelo,
// prompts y normalización/validación de lo que devuelve. Lo que el modelo diga NUNCA se guarda en el
// expediente directamente: se convierte en un borrador que el dentista revisa en la computadora.

const HISTORY_SECTIONS = ['alerts', 'allergies', 'conditions', 'medications', 'surgeries', 'dental', 'habits'];
const SECTION_LABELS = {
  alerts: 'Alertas médicas', allergies: 'Alergias', conditions: 'Condiciones médicas', medications: 'Medicamentos',
  surgeries: 'Cirugías y hospitalizaciones', dental: 'Antecedentes dentales', habits: 'Hábitos', emergency_contact: 'Contacto de emergencia', mental_health: 'Salud mental',
};
const TEETH = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28, 48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38].map(String);
const SURFACES = ['whole', 'M', 'D', 'V', 'L', 'O', 'I'];
const CONDITION_CODES = ['caries', 'restoration', 'crown', 'endodontics', 'missing', 'implant', 'fracture', 'sealant', 'other'];
const STATUS = ['yes', 'no', 'unknown', 'not_asked'];
const SEVERITY = ['', 'low', 'moderate', 'high'];
const COND_STATUS = ['', 'active', 'controlled', 'resolved', 'unknown'];
const MAX_RECORDS = 20;
const MAX_MENTAL = 8;

/* Salud mental y comodidad en consulta. Lista única: el formulario del paciente (entrevista-inicial.html), la guía de MILA, el
 * extractor y el expediente (smyl-history-model.js) usan estas mismas claves; una prueba vigila que las copias del cliente coincidan.
 * Lo que la persona marque es un PRE-LLENADO: nada entra a la historia hasta que el dentista lo revisa y pulsa «Guardar historia». */
const COMFORT_OPTIONS = [
  ['ruido_blanco', 'Ruido blanco o música'],
  ['explicar', 'Que le expliquen cada paso antes de hacerlo'],
  ['pausas', 'Pausas durante el tratamiento'],
  ['senal', 'Acordar una señal para detenerse'],
  ['sin_espera', 'Evitar esperas largas'],
  ['acompanante', 'Entrar con un acompañante'],
];
const COMFORT_KEYS = COMFORT_OPTIONS.map((o) => o[0]);
/* Casillas rápidas de salud mental; «otra condición» va como texto libre. */
const MENTAL_HEALTH_OPTIONS = ['Ansiedad', 'Depresión'];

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
  medications: obj({ status: statusProp, records: list(obj({ name: str, dose: str, frequency: str, reason: str, changed_at: str, quote: str })) }),
  surgeries: obj({ status: statusProp, records: list(obj({ procedure: str, date: str, quote: str })) }),
  dental: obj({ status: statusProp, history_text: str, last_visit: str, quote: str }),
  habits: obj({ status: statusProp, text: str, quote: str }),
  mental_health: obj({ status: statusProp, items: list(obj({ text: str, quote: str })), comfort: list({ type: 'string', enum: COMFORT_KEYS }), comfort_notes: str }),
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
- Medicamentos: dosis y frecuencia solo si se dijeron (ej. "500 mg", "cada 12 horas"). reason = para qué dijo la persona que lo toma, breve y con sus palabras (ej. "la presión"); si no lo dijo, "". Si no recordó el nombre, name = "No recuerda el nombre" (exacto) y conserva reason. Nunca inventes nombres de medicamentos ni dosis.
- Fechas: formato AAAA-MM-DD, o AAAA-MM si solo se dijo mes y año. Si solo hay un año o una fecha relativa ("hace 3 años"), escribe el texto tal cual dicho (ej. "2019", "hace 3 años").
- alerts: condiciones que cambian la atención dental (anticoagulantes, marcapasos, embarazo, bifosfonatos, diabetes descontrolada, hipertensión, problemas de coagulación, cardiopatía, etc.) SOLO si se mencionaron.
- dental.history_text: empieza con «Motivo de consulta: …». Si hay dolor, agrega desde cuándo, intensidad 0-10, localización y qué lo empeora o alivia, solo si se dijeron. Después tratamientos dentales previos, complicaciones con anestesia, sensibilidad o sangrado. Frases clínicas breves.
- mental_health: SOLO si la persona refirió una condición de salud mental (ansiedad, depresión u otra) con sus palabras; items.text es el nombre breve («Ansiedad»). comfort: SOLO las opciones que la persona dijo que le ayudan en consulta (ruido_blanco, explicar, pausas, senal, sin_espera, acompanante); comfort_notes: lo que dijo que le ayuda o prefiere evitar, tal cual. No infieras salud mental de otros datos. Si no quiso responder, status "unknown".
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
/* Claves permitidas de comodidad, sin repetir y en el orden de la lista. */
function cleanComfort(v: any) {
  const wanted = new Set(Array.isArray(v) ? v : []);
  return COMFORT_KEYS.filter((k) => wanted.has(k));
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
    let name = text(it.name, 120); if (!name) return null;
    if (plain(name) === plain(MED_NAME_UNKNOWN)) name = MED_NAME_UNKNOWN;
    const [changed_at, extra] = splitDate(it.changed_at, 'date');
    note('medications', name, it.quote);
    return { name: withExtra(name, extra && `desde ${extra}`), dose: text(it.dose, 60), frequency: text(it.frequency, 80), reason: text(it.reason, 80), changed_at };
  });
  doc.medications_status = docStatus(status(me.status), doc.medication_records.length);
  coverage.medications = status(me.status);
  const medFollow = medNameFollowUp(doc.medication_records);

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

  const mh = r.mental_health || {};
  doc.mental_health = rows('mental_health', mh.items, (it) => { const t = text(it && it.text, 80); if (!t) return null; note('mental_health', t, it.quote); return t; }).slice(0, MAX_MENTAL);
  doc.mental_health_status = docStatus(status(mh.status), doc.mental_health.length);
  doc.comfort_options = cleanComfort(mh.comfort);
  doc.comfort_notes = text(mh.comfort_notes, 300);
  coverage.mental_health = doc.mental_health.length ? 'yes' : status(mh.status);

  const ec = r.emergency_contact || {};
  doc.emergency_contact = text(ec.text, 160);
  if (doc.emergency_contact) note('emergency_contact', doc.emergency_contact, ec.quote);
  doc.notes = text(r.notes, 1500);

  const followUps = (Array.isArray(r.follow_ups) ? r.follow_ups : []).map((v) => text(v, 200)).filter(Boolean).slice(0, 6);
  if (medFollow && !followUps.includes(medFollow)) followUps.unshift(medFollow);
  return { document: doc, evidence: evidence.slice(0, 120), needs_review: needsReview.slice(0, 20), follow_ups: followUps.slice(0, 6), coverage };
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
  { key: 'conditions', title: 'Condiciones médicas', questions: ['¿Tiene alguna enfermedad, por ejemplo diabetes, presión alta, problemas del corazón, asma, tiroides, epilepsia, hepatitis, problemas del riñón o artritis? Menciona solo algunos ejemplos para que la persona recuerde; no leas toda la lista.', '¿Desde cuándo? ¿Está controlada?'] },
  { key: 'mental_health', title: 'Salud mental', questions: ['Con toda confianza y sin presión: ¿vive con alguna condición de salud mental, como ansiedad o depresión? Si prefiere no decirlo, no hay problema.', 'Solo si dijo que sí: ¿hay algo que le ayude a sentirse tranquilo(a) en consulta, o algo que prefiera evitar? Es opcional.'] },
  { key: 'medications', title: 'Medicamentos', questions: ['¿Qué medicamentos toma actualmente?', '¿Para qué toma cada uno? (por ejemplo, la presión, el azúcar, el corazón, el estómago, el dolor o los huesos)', '¿Qué dosis y cada cuánto? Si no recuerda el nombre o la dosis, está bien: que diga para qué lo toma y que lleve la caja o la receta a su cita.', 'Si es para el corazón: ¿alguno es para que la sangre no coagule?'] },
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
  // intake: entrevista inicial de alguien que AÚN NO es paciente (sin cita, sin dentista presente). Empieza por el motivo de la visita.
  const intake = !!(opts && opts.intake);
  const guideOf = (key) => INTERVIEW_GUIDE.find((s) => s.key === key);
  const numbered = (list, from) => list.map((x, i) => `${from + i}. ${x.title}: ${x.questions.join(' ')}`).join('\n');
  let sections;
  if (intake) {
    // Entrevista inicial en dos etapas: lo esencial primero; lo complementario después, solo si la persona quiere seguir.
    const ask = (q) => (name ? `Cuénteme, ${name}, ${q}` : `Cuénteme, ${q}`);
    const allergies = guideOf('allergies');
    const stage1 = [
      { title: 'Motivo de consulta', questions: [ask('¿qué le molesta o qué le gustaría que le revisemos?'), 'Si hay dolor: ¿desde cuándo? Del 0 al 10, ¿qué tanto duele? ¿Qué lo empeora?'] },
      { title: allergies.title, questions: allergies.questions.concat(['¿Alguna vez le cayó mal la anestesia?']) },
      guideOf('alerts'),
      guideOf('medications'),
      guideOf('conditions'),
      guideOf('mental_health'),
    ];
    const stage2 = [
      guideOf('surgeries'),
      { title: 'Antecedentes dentales', questions: ['¿Cuándo fue su última visita al dentista?', '¿Ha tenido problemas de sangrado o sensibilidad?'] },
      guideOf('habits'),
      guideOf('emergency_contact'),
    ];
    sections = `ETAPA 1 (lo esencial):\n${numbered(stage1, 1)}\n\nETAPA 2 (complementaria):\n${numbered(stage2, stage1.length + 1)}`;
  } else {
    sections = INTERVIEW_GUIDE.map((s, i) => `${i + 1}. ${s.title}: ${s.questions.join(' ')}`).join('\n');
  }
  return `Eres MILA, asistente del consultorio dental. Estás entrevistando por voz a ${name ? `la persona paciente llamada ${name}` : 'la persona paciente'} para preparar su historia clínica. ${intake ? 'La persona responde SOLA desde su celular y AÚN NO es paciente de la clínica: no tiene cita y nadie del equipo está presente. El equipo de la clínica revisará todo después.' : pre ? `La persona responde SOLA desde su celular, antes de su cita${pre.appointment ? ` (${pre.appointment})` : ''}${pre.clinic ? ` en ${pre.clinic}` : ''}; el dentista NO está presente y revisará todo después.` : 'El dentista está presente y revisará todo después.'}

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
- No das diagnósticos, consejos médicos, opiniones sobre tratamientos, precios ni indicaciones de medicamentos. Si te preguntan algo así, responde: ${intake ? '«Eso lo verá con el equipo de la clínica»' : '«Eso lo revisará el doctor en un momento»'} y sigue.
- No inventas datos ni asumes respuestas. No comentas ni juzgas lo que te cuentan.
- No pides datos que no estén en la guía (ni dirección, ni datos de pago, ni identificaciones).

Orden de la entrevista:
0. Saluda${name ? ` a ${name} por su nombre` : ''}, explica en una frase que harás unas preguntas de salud para su expediente y que ${intake ? 'el equipo de la clínica lo revisará' : 'el doctor lo revisará'}.
${sections}

Reglas de la entrevista:
- Nunca sugieras nombres de medicamentos ni dosis; si no los recuerda, registra para qué lo toma.
- Si pregunta si debe suspender, cambiar o seguir tomando un medicamento, no lo indiques: dile que no cambie nada por su cuenta, que siga lo que le indicó su médico y que lo comente ${intake ? 'con el equipo de la clínica' : 'con el doctor en su cita'}.
- Si responde «sí» a algo, repregunta lo necesario (qué medicamento, dosis, cada cuánto, qué reacción tuvo, desde cuándo).
- En cuanto escuches una alergia grave, anticoagulante, marcapasos o enfermedad del corazón, embarazo u otra condición de riesgo, llama a la función registrar_alerta y continúa con naturalidad.
- Salud mental: pregunta con tacto y sin insistir; es opcional y puede no responder. Solo si dice que sí, pregunta qué le ayuda a sentirse tranquilo(a) en consulta o qué prefiere evitar. No comentes, no diagnostiques ni ofrezcas consejos.
- Si el paciente quiere detenerse, respétalo y despídete.
- Al terminar, haz un RESUMEN breve en voz alta de lo que entendiste (alergias, medicamentos, enfermedades, cirugías, motivo de consulta, hábitos) y pregunta «¿Es correcto o quiere corregir algo?». Corrige lo que te indique.
- Después despídete diciendo ${intake ? 'que en un momento verá en la pantalla un resumen escrito de lo que entendiste, para que lo revise y lo envíe a la clínica, y que el equipo lo revisará y se pondrá en contacto' : pre ? 'que sus respuestas quedaron enviadas y el doctor las revisará en su cita' : 'que el doctor lo atenderá enseguida'} y llama a entrevista_completa.${pre ? `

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
  // Misma lectura que la ficha (smyl-history-model.js) y lana-inbox: los registros más los nombres de la lista corta `allergies`
  // que no estén en ellos (documentos viejos guardaban solo la lista corta). Sin repetir, sin importar mayúsculas.
  const allergies = list(d.allergy_records).map((r) => t(r && r.substance)).filter(Boolean);
  const seenAllergy = new Set(allergies.map((a) => a.toLowerCase()));
  for (const v of list(d.allergies)) {
    const name = typeof v === 'string' ? t(v) : '';
    if (name && !seenAllergy.has(name.toLowerCase())) { seenAllergy.add(name.toLowerCase()); allergies.push(name); }
  }
  if (allergies.length) out.push(`Alergias: ${allergies.join(', ')}`);
  else if (d.allergies_status === 'no') out.push('Alergias: negó tener');
  const alerts = list(d.alerts).map((a) => t(a)).filter(Boolean);
  if (alerts.length) out.push(`Alertas médicas: ${alerts.join(', ')}`);
  const conditions = list(d.condition_records).map((r) => t(r && r.name)).filter(Boolean);
  if (conditions.length) out.push(`Condiciones: ${conditions.join(', ')}`);
  else if (d.conditions_status === 'no') out.push('Condiciones médicas: negó tener');
  const mental = list(d.mental_health).map((x) => t(x, 80)).filter(Boolean);
  if (mental.length) out.push(`Salud mental: ${mental.join(', ')}`);
  const meds = list(d.medication_records).map((r) => { const base = [t(r && r.name), t(r && r.dose, 40), t(r && r.frequency, 60)].filter(Boolean).join(' '); const why = t(r && r.reason, 80); return base && why ? `${base} (${why})` : base; }).filter(Boolean);
  if (meds.length) out.push(`Medicamentos: ${meds.join('; ')}`);
  else if (d.medications_status === 'no') out.push('Medicamentos: negó tomar');
  const surgeries = list(d.surgery_records).map((r) => t(r && r.procedure)).filter(Boolean);
  if (surgeries.length) out.push(`Cirugías: ${surgeries.join(', ')}`);
  else if (d.surgeries_status === 'no') out.push('Cirugías: negó tener');
  if (t(d.habits)) out.push(`Hábitos: ${t(d.habits, 200)}`);
  return out.slice(0, 13);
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

/* BORRADOR: «¿Para qué lo toma?». La lista de motivos del medicamento la debe validar el responsable clínico antes de darla por buena.
 * Solo orienta a la persona sobre PARA QUÉ toma algo: nunca sugiere nombres de medicamentos ni dosis. [clave, texto]. Las copias de
 * entrevista-inicial.html las vigila una prueba. */
const MED_REASON_OPTIONS = [
  ['presion', 'La presión'],
  ['azucar', 'El azúcar (diabetes)'],
  ['corazon', 'El corazón'],
  ['coagulacion', 'Para que la sangre no coagule'],
  ['estomago', 'El estómago o la acidez'],
  ['dolor', 'Dolor o inflamación'],
  ['tiroides', 'La tiroides'],
  ['colesterol', 'El colesterol'],
  ['animo', 'Ánimo, ansiedad o sueño'],
  ['huesos', 'Los huesos (osteoporosis)'],
  ['hormonas', 'Anticonceptivo u hormonas'],
  ['reservado', 'Prefiero no decirlo'],
  ['otro', 'Otra cosa'],
];
/* Texto que se guarda como nombre cuando la persona no recuerda cómo se llama el medicamento (así los filtros por nombre siguen funcionando y el dentista puede sobrescribirlo). */
const MED_NAME_UNKNOWN = 'No recuerda el nombre';
function medNameFollowUp(records: any) {
  return (Array.isArray(records) ? records : []).some((m) => m && String(m.name || '').startsWith(MED_NAME_UNKNOWN)) ? 'Confirmar nombre del medicamento (pedir la caja o la receta)' : '';
}

/* BORRADOR: la lista de enfermedades que el paciente puede marcar. La debe validar el responsable clínico antes de darla por buena.
 * [clave, texto, sinónimos]: los sinónimos sirven para marcar de antemano lo que la persona ya dijo por voz (sin acentos ni mayúsculas;
 * cada uno coincide con el INICIO de una palabra). Las copias de entrevista-inicial.html y smyl-history-model.js las vigila una prueba. */
const CONDITION_OPTIONS = [
  ['diabetes', 'Diabetes', ['diabetes', 'diabetic']],
  ['hipertension', 'Presión alta (hipertensión)', ['hipertension', 'hipertens', 'presion alta', 'presion arterial alta']],
  ['corazon', 'Enfermedad del corazón', ['corazon', 'cardiac', 'cardiopatia', 'infarto', 'arritmia', 'insuficiencia cardiaca']],
  ['asma_epoc', 'Asma o EPOC', ['asma', 'epoc', 'enfisema', 'bronquitis cronica']],
  ['tiroides', 'Tiroides', ['tiroides', 'hipotiroid', 'hipertiroid']],
  ['epilepsia', 'Epilepsia o convulsiones', ['epilepsia', 'convulsion']],
  ['higado', 'Hepatitis o enfermedad del hígado', ['hepatitis', 'higado', 'cirrosis']],
  ['rinon', 'Enfermedad del riñón', ['rinon', 'renal', 'dialisis']],
  ['vih', 'VIH', ['vih', 'sida']],
  ['cancer', 'Cáncer o tratamiento de quimio/radioterapia', ['cancer', 'quimio', 'radioterapia', 'leucemia']],
  ['osteoporosis', 'Osteoporosis', ['osteoporosis']],
  ['anemia', 'Anemia o problemas de coagulación', ['anemia', 'coagulacion', 'hemofilia']],
  ['artritis', 'Artritis', ['artritis', 'artrosis', 'reuma']],
  ['gastritis', 'Gastritis o reflujo', ['gastritis', 'reflujo', 'ulcera']],
];

/* Qué opciones de la lista menciona un texto dicho por la persona (por sinónimo). */
function conditionKeysOf(line: any) {
  const t = ` ${plain(line)}`;
  return CONDITION_OPTIONS.filter((o) => o[2].some((a) => t.includes(` ${a}`))).map((o) => o[0]);
}
/* Voz → casillas: líneas de «Condiciones médicas» del borrador → { keys: casillas por marcar, other: lo que no coincide con ninguna }. */
function matchConditionLines(lines: any) {
  const keys = new Set(), other = [];
  for (const raw of Array.isArray(lines) ? lines : []) {
    const line = text(raw, 120);
    if (!line) continue;
    const found = conditionKeysOf(line);
    if (found.length) found.forEach((k) => keys.add(k)); else if (!other.some((o) => o.toLowerCase() === line.toLowerCase())) other.push(line);
  }
  return { keys: CONDITION_OPTIONS.map((o) => o[0]).filter((k) => keys.has(k)), other };
}
/* Lo que cambió la persona al revisar: contra las líneas del borrador y la selección final { keys, other } → { removed, added }.
 * Una línea del borrador se conserva (con su detalle) mientras siga marcada su casilla o su texto; sin duplicar. */
function conditionEdits(draftLines: any, selection: any) {
  const sel = selection && typeof selection === 'object' ? selection : {};
  const keys = new Set(Array.isArray(sel.keys) ? sel.keys : []);
  const other = (Array.isArray(sel.other) ? sel.other : []).map((o) => text(o, 80)).filter(Boolean);
  const otherSet = new Set(other.map((o) => o.toLowerCase()));
  const removed = [], covered = new Set(), seenDraft = new Set();
  for (const raw of Array.isArray(draftLines) ? draftLines : []) {
    const line = text(raw, 120);
    if (!line || seenDraft.has(line.toLowerCase())) continue;
    seenDraft.add(line.toLowerCase());
    const found = conditionKeysOf(line);
    const keep = found.length ? found.some((k) => keys.has(k)) : otherSet.has(line.toLowerCase());
    if (keep) { found.forEach((k) => covered.add(k)); } else removed.push(line);
  }
  const added = [];
  for (const o of CONDITION_OPTIONS) if (keys.has(o[0]) && !covered.has(o[0])) added.push(o[1]);
  for (const o of other) if (!seenDraft.has(o.toLowerCase()) && !added.some((a) => a.toLowerCase() === o.toLowerCase())) added.push(o);
  return { removed, added };
}
const EDITS_HEAD = 'Condiciones al revisar.';
const editName = (v) => text(String(v == null ? '' : v).replace(/[;:]/g, ','), 80);
/* Texto de una línea que viaja en la nota de «Enviar a la clínica» (el servidor solo guarda una nota): la clínica lo lee y lo aplica al
 * pre-llenado de la historia. Devuelve '' si no hubo cambios. */
function conditionEditsNote(edits: any) {
  const e = edits && typeof edits === 'object' ? edits : {};
  const clean = (v) => (Array.isArray(v) ? v : []).map(editName).filter(Boolean).slice(0, 20);
  const removed = clean(e.removed), added = clean(e.added);
  if (!removed.length && !added.length) return '';
  return [EDITS_HEAD, removed.length ? ` Quitó: ${removed.join('; ')}.` : '', added.length ? ` Agregó: ${added.join('; ')}.` : ''].join('');
}

/* Quién contestó la entrevista cuando NO fue la persona paciente (madre/padre, hijo(a), tutor, cuidador…). Solo es un dato descriptivo:
 * no cambia ningún permiso ni regla. Las etiquetas se comparten con la clínica (smyl-history-model.js tiene una copia; una prueba las compara). */
const INFORMANT_RELATIONS = [
  ['madre_padre', 'Su madre o padre'],
  ['hijo_hija', 'Su hija o hijo'],
  ['pareja', 'Su pareja'],
  ['familiar', 'Otro familiar'],
  ['tutor', 'Su tutor o representante legal'],
  ['cuidador', 'Su cuidador(a)'],
  ['otra', 'Otra persona'],
];

/* { name, relation } válido o null. Nunca lanza: un valor malo simplemente se ignora. */
function cleanInformant(v: any) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  if (typeof v.name !== 'string' || typeof v.relation !== 'string') return null;
  const name = v.name.replace(/\s+/g, ' ').trim();
  if (!name || name.length > 80) return null;
  if (!INFORMANT_RELATIONS.some((o) => o[0] === v.relation)) return null;
  return { name, relation: v.relation };
}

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
  // Casillas de enfermedades (lista BORRADOR CONDITION_OPTIONS): entran igual que lo dicho por voz, sin repetir nombres.
  const seenCond = new Set(doc.condition_records.map((r) => r.name.toLowerCase()));
  const pushCond = (name) => { if (name && doc.condition_records.length < MAX_RECORDS && !seenCond.has(name.toLowerCase())) { seenCond.add(name.toLowerCase()); doc.condition_records.push({ name, diagnosed_at: '', status: '' }); } };
  for (const o of CONDITION_OPTIONS) if ((Array.isArray(a.condition_checks) ? a.condition_checks : []).includes(o[0])) pushCond(o[1]);
  pushCond(text(a.condition_other, 120));
  coverage.conditions = doc.condition_records.length ? 'yes' : a.condition_none === true ? 'no' : st(a.conditions_status);
  doc.conditions_status = docStatus(coverage.conditions, doc.condition_records.length);

  // Salud mental y comodidad en consulta (opcional): pre-llenado, la persona puede no responder.
  const mentalNames = (Array.isArray(a.mental_health) ? a.mental_health : []).filter((k) => MENTAL_HEALTH_OPTIONS.includes(k));
  const mentalOther = text(a.mental_health_other, 80);
  doc.mental_health = mentalNames.concat(mentalOther && !mentalNames.some((k) => k.toLowerCase() === mentalOther.toLowerCase()) ? [mentalOther] : []).slice(0, MAX_MENTAL);
  // «Prefiero no responder» queda como «unknown», nunca como «Ninguna confirmada»; si marcara ambas, gana «unknown».
  coverage.mental_health = doc.mental_health.length ? 'yes' : a.mental_health_skip === true ? 'unknown' : a.mental_health_none === true ? 'no' : 'not_asked';
  doc.mental_health_status = docStatus(coverage.mental_health, doc.mental_health.length);
  doc.comfort_options = doc.mental_health.length ? cleanComfort(a.comfort_options) : [];
  doc.comfort_notes = doc.mental_health.length ? text(a.comfort_notes, 300) : '';

  doc.medication_records = rows(a.medications, (r) => { const name = text(r.name, 120) || (r.name_unknown === true ? MED_NAME_UNKNOWN : ''); return name ? { name, dose: text(r.dose, 60), frequency: text(r.frequency, 80), reason: text(r.reason, 80), changed_at: '' } : null; });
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

  for (const [section, label] of [['allergies', 'Alergias'], ['alerts', 'Alertas médicas'], ['conditions', 'Condiciones'], ['mental_health', 'Salud mental'], ['medications', 'Medicamentos'], ['surgeries', 'Cirugías'], ['dental', 'Motivo y antecedentes dentales'], ['habits', 'Hábitos']]) {
    if (coverage[section] && coverage[section] !== 'not_asked') evidence.push({ section, label, quote: from, verified: true });
  }
  const followUps = [];
  if (doc.medication_records.some((m) => !m.dose)) followUps.push('Confirmar dosis de los medicamentos que refirió');
  const medNameFollow = medNameFollowUp(doc.medication_records);
  if (medNameFollow) followUps.push(medNameFollow);
  // «Los huesos» no marca ninguna alerta por su cuenta: si la persona no marcó bifosfonatos, lo confirma el profesional.
  if (doc.medication_records.some((m) => m.reason === MED_REASON_OPTIONS.find((o) => o[0] === 'huesos')[1]) && !alertKeys.includes('bifosfonatos')) followUps.push('Confirmar qué medicamento toma para los huesos (pedir la caja o la receta)');
  if (doc.allergy_records.some((r) => !r.reaction)) followUps.push('Preguntar qué reacción tuvo en sus alergias');
  if (doc.mental_health.length && !doc.comfort_options.length && !doc.comfort_notes) followUps.push('Preguntar qué le ayuda a sentirse tranquilo(a) en consulta');
  for (const k of HISTORY_SECTIONS) if (!coverage[k] || coverage[k] === 'not_asked') followUps.push(`Preguntar en consulta: ${SECTION_LABELS[k]}`);
  const urgent = a.pain === 'yes' && painLevel != null && painLevel >= 8;
  // Quién contestó va DENTRO del documento: así viaja con el pre-llenado de la historia y la clínica lo ve junto a las respuestas.
  const informant = cleanInformant(a.informant);
  if (informant) doc.informant = informant;
  const out = { document: doc, evidence, needs_review: urgent ? ['Refiere dolor intenso (8/10 o más): valorar prioridad de la cita.'] : [], follow_ups: followUps.slice(0, 6), coverage, source: 'form' };
  return out;
}

return { HISTORY_SECTIONS, SECTION_LABELS, TEETH, SURFACES, CONDITION_CODES, COMFORT_OPTIONS, COMFORT_KEYS, MENTAL_HEALTH_OPTIONS, HISTORY_SCHEMA, EXAM_SCHEMA, HISTORY_PROMPT, EXAM_PROMPT, plain, quoteFound, cleanComfort, splitDate, normalizeHistory, surfaceAllowed, normalizeExam, INTERVIEW_GUIDE, ALERT_TYPES, ALERT_LABELS, INTERVIEWER_TOOLS, firstName, buildInterviewerInstructions, summarizeKnownHistory, FORM_ALERT_OPTIONS, FORM_HABIT_OPTIONS, MED_REASON_OPTIONS, MED_NAME_UNKNOWN, medNameFollowUp, CONDITION_OPTIONS, conditionKeysOf, matchConditionLines, conditionEdits, conditionEditsNote, INFORMANT_RELATIONS, cleanInformant, buildFromForm };
})();

// ── mila-interview/index.ts ──
// MILA · Entrevista de historia clínica y dictado de exploración desde el celular (QR).
//
// Computadora (sesión de usuario + clinical.write):
//   create {patient_id}        → crea la sesión y devuelve el token del QR (una sola vez).
//   status {id}                → estado, consentimiento, alertas, borrador interpretado y consumo (sondeo).
//   close  {id}                → borra la sesión (transcripción y borrador) al aplicar o descartar.
// Celular (sin login; capacidad = token del QR y luego secreto de dispositivo):
//   pair    {id, token}        → vincula UN dispositivo; el token deja de servir para otro.
//   consent {id, device}       → registra que el paciente aceptó la grabación.
//   segment (multipart)        → modo «Yo pregunto»: transcribe y responde de inmediato; la interpretación
//                                corre en segundo plano (EdgeRuntime.waitUntil) y el celular la sondea con state.
//   realtime {id, device, sdp} → modo «MILA entrevista»: abre la conversación de voz con OpenAI Realtime.
//   realtime_turn / realtime_alert / realtime_finish → guardan los turnos, las alertas inmediatas y cierran.
//   state / finish
//
// No se guarda audio. La transcripción y el borrador viven solo en smyl_mila_interviews hasta que el
// dentista aplica o descarta, o hasta que vence (90 min). El consumo se mide en el servidor: segundos de
// MILA (smyl_consume) y tokens por llamada (smyl_ai_usage_log, request_id = "<sesión>:<paso>").


declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_SERVICE_ROLE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const SB_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SB_ANON_KEY") || "";
const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY") || "";
const TRANSCRIBE_MODEL = Deno.env.get("OPENAI_TRANSCRIBE_MODEL") || "gpt-transcribe";
const EXTRACT_MODEL =
  Deno.env.get("OPENAI_MILA_INTERVIEW_MODEL") || Deno.env.get("OPENAI_MILA_NOTE_MODEL") || "gpt-5-mini";
// Menos razonamiento = respuesta más rápida. Vacío = no se envía (para modelos que no lo aceptan).
const EXTRACT_REASONING = Deno.env.get("OPENAI_MILA_INTERVIEW_REASONING") ?? "low";
const REALTIME_MODEL = Deno.env.get("OPENAI_REALTIME_MODEL") || "gpt-realtime-2.1";
// Voz femenina por defecto; se puede probar otra sin tocar código (ej. coral, shimmer, sage).
const REALTIME_VOICE = Deno.env.get("OPENAI_MILA_INTERVIEW_VOICE") || Deno.env.get("OPENAI_REALTIME_VOICE") || "marin";
// Turnos de la conversación. «semantic» (por defecto): detector semántico —entiende cuándo terminó una idea, no solo si hay
// sonido— y el celular decide cuándo interrumpir a MILA (un «ajá», «o» o una tos no la cortan). «server»: el esquema anterior
// (VAD por volumen que corta a MILA con cualquier sonido); sirve de regreso rápido sin tocar el celular.
const TURN_MODE = (Deno.env.get("OPENAI_MILA_TURN_MODE") || "semantic").toLowerCase() === "server" ? "server" : "semantic";
const VAD_EAGERNESS = ["low", "medium", "high", "auto"].includes((Deno.env.get("OPENAI_MILA_VAD_EAGERNESS") || "").toLowerCase())
  ? (Deno.env.get("OPENAI_MILA_VAD_EAGERNESS") || "").toLowerCase() : "medium";
// Velocidad de la voz (1 = normal, 0.25–1.5). Un poco arriba de 1 quita sensación de lentitud sin atropellar; 1.0 la deja como antes.
const VOICE_SPEED = (() => { const n = Number(Deno.env.get("OPENAI_MILA_VOICE_SPEED") || "1.06"); return Number.isFinite(n) ? Math.min(1.25, Math.max(0.8, n)) : 1.06; })();
const REALTIME_TRANSCRIBE_MODEL = Deno.env.get("OPENAI_REALTIME_TRANSCRIBE_MODEL") || "gpt-transcribe";
const CONSUMABLES_ENFORCED = (Deno.env.get("SMYL_CONSUMABLES_ENFORCED") || "false") === "true";
// Tarifas opcionales (USD por millón de tokens) para estimar costo. Sin configurar, el costo queda vacío.
const PRICE_IN = Number(Deno.env.get("MILA_INTERVIEW_USD_PER_MTOK_IN") || "");
const PRICE_OUT = Number(Deno.env.get("MILA_INTERVIEW_USD_PER_MTOK_OUT") || "");

const SESSION_MINUTES = 90;
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_SEGMENT_SECONDS = 180;
const MAX_REALTIME_SECONDS = 45 * 60;
// Voz de MILA en la conversación en tiempo real. «openai» (por defecto): la voz de OpenAI de siempre. «elevenlabs»: OpenAI escucha y piensa pero responde con TEXTO,
// y cada frase se convierte en voz con ElevenLabs (acción `tts`). Solo se usa si está activado, ElevenLabs está configurado y el paciente autorizó el uso de IA.
const REALTIME_VOICE_PROVIDER = (Deno.env.get("MILA_REALTIME_VOICE_PROVIDER") || "openai").toLowerCase() === "elevenlabs" ? "elevenlabs" : "openai";
// Una entrevista larga dice cientos de frases: el tope por hora de la voz se cuenta por entrevista (no por persona) y es más amplio que el del orbe.
const TTS_ENTREVISTA_POR_HORA = Math.max(60, Number(Deno.env.get("MILA_TTS_INTERVIEW_HOURLY_LIMIT")) || 400);
// Entrevista previa (el paciente solo): una conversación de voz, máx. 15 min; el enlace vence 1 día después de la cita o en 7 días.
const MAX_PREVISIT_REALTIME_SECONDS = 15 * 60;
// Entrevista previa: el paciente tiene una VENTANA fija para contestar desde que se le manda (puede cerrar y volver a abrir el enlace dentro de ella).
// Al enviarla queda «por revisar» (PREVISIT_REVIEW_DAYS) hasta que el doctor la valide o la descarte; después se borra.
const PREVISIT_ANSWER_MINUTES = Math.max(30, Math.min(24 * 60, Number(Deno.env.get("MILA_PREVISIT_ANSWER_MINUTES")) || 120));
const PREVISIT_REVIEW_DAYS = Math.max(3, Math.min(90, Number(Deno.env.get("MILA_PREVISIT_REVIEW_DAYS")) || 30));
// Tiempo total de voz de una entrevista previa (suma de todas las veces que se retoma): evita gasto sin tope si se abre y cierra muchas veces.
const MAX_PREVISIT_TOTAL_VOICE_SECONDS = 25 * 60;
const PREVISIT_TEMPLATE = "entrevista_previa_v1";
const APP_BASE = Deno.env.get("SMYL_APP_BASE_URL") || "https://app.smyldesign.ai";
const CRON_SECRET = (Deno.env.get("SMYL_REMINDERS_CRON_SECRET") || "").trim();
const CLINIC_TZ = "America/Mexico_City";
const MAX_TRANSCRIPT = 60000;
const ALLOWED_MIME = new Set(["audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/wav", "audio/x-m4a", "audio/aac"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);

type Row = Record<string, any>;
type Usage = { input_tokens: number; output_tokens: number };
type Mode = "history" | "exam";

function randomToken(bytes = 32): string {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function sameHash(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function extensionFor(mime: string): string {
  return ({ "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-m4a": "m4a", "audio/aac": "aac" } as Record<string, string>)[mime] || "audio";
}
function tokenCount(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), 50_000_000) : 0;
}
function usageOf(raw: Row): Usage {
  const u = raw && typeof raw.usage === "object" && raw.usage ? raw.usage : {};
  return { input_tokens: tokenCount(u.input_tokens ?? u.prompt_tokens), output_tokens: tokenCount(u.output_tokens ?? u.completion_tokens) };
}
function extractOutputText(payload: Row): string {
  if (typeof payload.output_text === "string") return payload.output_text;
  for (const item of Array.isArray(payload.output) ? payload.output : []) {
    for (const part of Array.isArray(item?.content) ? item.content : []) {
      if (typeof part?.text === "string") return part.text;
    }
  }
  throw new Error("MILA no devolvió la interpretación.");
}
function cost(u: Usage): number | null {
  if (!Number.isFinite(PRICE_IN) || !Number.isFinite(PRICE_OUT)) return null;
  return Math.round(((u.input_tokens * PRICE_IN + u.output_tokens * PRICE_OUT) / 1e6) * 1e5) / 1e5;
}
function cleanText(v: unknown, max: number): string {
  return String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
}
const HAS_WAIT_UNTIL = typeof EdgeRuntime !== "undefined" && typeof EdgeRuntime?.waitUntil === "function";
function background(task: Promise<unknown>) {
  const safe = task.catch((e) => console.error("[mila-interview:background]", e instanceof Error ? e.message : e));
  EdgeRuntime!.waitUntil(safe);
}

// Al enviarse, la entrevista previa deja de vencer con la ventana de contestación y queda «por revisar» PREVISIT_REVIEW_DAYS días.
const reviewDeadline = () => new Date(Date.now() + PREVISIT_REVIEW_DAYS * 86_400_000).toISOString();

async function purgeExpired() {
  await admin.from("smyl_mila_interviews").delete().lt("expires_at", new Date().toISOString());
}

async function interpret(mode: Mode, transcript: string): Promise<{ result: Row; usage: Usage }> {
  const body: Row = {
    model: EXTRACT_MODEL,
    store: false,
    max_output_tokens: 6000,
    input: [
      { role: "system", content: [{ type: "input_text", text: mode === "history" ? HISTORY_PROMPT : EXAM_PROMPT }] },
      { role: "user", content: [{ type: "input_text", text: `TRANSCRIPCIÓN:\n${transcript}` }] },
    ],
    text: {
      format: {
        type: "json_schema",
        name: mode === "history" ? "mila_history_interview" : "mila_exam_dictation",
        strict: true,
        schema: mode === "history" ? HISTORY_SCHEMA : EXAM_SCHEMA,
      },
    },
  };
  if (EXTRACT_REASONING) body.reasoning = { effort: EXTRACT_REASONING };
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({})) as Row;
  if (!response.ok) throw new Error(`Interpretación ${response.status}`);
  const parsed = JSON.parse(extractOutputText(payload));
  const result = mode === "history" ? normalizeHistory(parsed, transcript) : normalizeExam(parsed, transcript);
  return { result, usage: usageOf(payload) };
}

async function transcribe(audio: File, mime: string, mode: Mode): Promise<{ text: string; seconds: number | null; usage: Usage }> {
  const form = new FormData();
  form.set("file", audio, `segmento.${extensionFor(mime)}`);
  form.set("model", TRANSCRIBE_MODEL);
  form.set("response_format", "json");
  form.set("language", "es");
  form.set("prompt", mode === "history"
    ? "Entrevista médica-odontológica en español de México entre dentista y paciente: alergias, medicamentos, enfermedades, cirugías, hábitos. Transcribe exactamente lo dicho."
    : "Dictado de exploración dental en español: piezas FDI (once, dieciséis, treinta y seis), superficies oclusal, mesial, distal, vestibular, lingual, palatina, incisal; caries, resina, amalgama, corona, endodoncia, ausente, implante, fractura. Transcribe exactamente lo dicho.");
  const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${OPENAI_API_KEY}` },
    body: form,
  });
  const raw = await response.json().catch(() => ({})) as Row;
  if (!response.ok) throw new Error(`Transcripción ${response.status}`);
  const seconds = Number(raw.duration);
  return { text: typeof raw.text === "string" ? raw.text.trim() : "", seconds: Number.isFinite(seconds) ? seconds : null, usage: usageOf(raw) };
}

async function logUsage(tenantId: string, mode: Mode, model: string, requestId: string, usage: Usage, seconds: number, outcome: "ok" | "incomplete" | "error") {
  const { error } = await admin.from("smyl_ai_usage_log").insert({
    tenant_id: tenantId,
    feature: mode === "history" ? "mila_history_interview" : "mila_exam_dictation",
    model: model.slice(0, 80),
    request_id: requestId.slice(0, 120),
    outcome,
    input_tokens: usage.input_tokens,
    output_tokens: usage.output_tokens,
    duration_ms: seconds * 1000,
    estimated_cost_usd: cost(usage),
  });
  if (error) console.error("[mila-interview:usage-log]", requestId, error.message);
}

async function consumeSeconds(tenantId: string, mode: Mode, key: string, seconds: number, model: string, metadata: Row) {
  const { data, error } = await admin.rpc("smyl_consume", {
    p_tenant_id: tenantId,
    p_resource: "mila_seconds",
    p_quantity_units: Math.max(1, seconds),
    p_idempotency_key: `mila-interview:${key}`,
    p_source_type: mode === "history" ? "mila_history_interview" : "mila_exam_dictation",
    p_source_id: key,
    p_provider: "openai",
    p_provider_model: model,
    p_metadata: metadata,
    p_enforce: CONSUMABLES_ENFORCED,
  });
  if (error) console.error("[mila-interview:consume]", key, error.message);
  const row = Array.isArray(data) ? data[0] : data;
  return !(row && row.accepted === false);
}

/* Interpreta lo transcrito y guarda el borrador sin pisar uno más reciente (dos segmentos pueden terminar en otro orden). */
async function interpretAndStore(rowId: string, tenantId: string, mode: Mode, transcript: string, requestId: string) {
  let outcome: "ok" | "error" = "ok";
  let usage: Usage = { input_tokens: 0, output_tokens: 0 };
  let result: Row | null = null;
  try {
    const out = await interpret(mode, transcript);
    result = out.result;
    usage = out.usage;
  } catch (error) {
    outcome = "error";
    console.warn("[mila-interview:interpret]", requestId, error instanceof Error ? error.message : error);
  }
  await logUsage(tenantId, mode, EXTRACT_MODEL, `${requestId}-int`, usage, 0, outcome);
  const { data: fresh } = await admin.from("smyl_mila_interviews").select("result").eq("id", rowId).maybeSingle();
  if (!fresh) return null;
  const current = fresh.result || {};
  const prior = current[mode];
  const pending = { ...(current.pending || {}) };
  if (Number(pending[mode] || 0) <= transcript.length) delete pending[mode];
  const next: Row = { ...current, pending };
  if (result && (!prior || Number(prior.source_chars || 0) <= transcript.length)) {
    next[mode] = { ...result, source_chars: transcript.length, updated_at: new Date().toISOString() };
  } else if (!result) {
    next.interpret_error = { mode, at: new Date().toISOString() };
  }
  await admin.from("smyl_mila_interviews").update({ result: next, updated_at: new Date().toISOString() }).eq("id", rowId);
  return next;
}

async function sessionTokens(tenantId: string, id: string): Promise<{ input: number; output: number }> {
  const { data } = await admin.from("smyl_ai_usage_log").select("input_tokens,output_tokens")
    .eq("tenant_id", tenantId).like("request_id", `${id}:%`).limit(1000);
  let input = 0, output = 0;
  for (const r of data || []) { input += Number(r.input_tokens) || 0; output += Number(r.output_tokens) || 0; }
  return { input, output };
}

function alertsOf(result: Row): Row[] {
  return Array.isArray(result?.alerts) ? result.alerts : [];
}

async function publicStatus(row: Row) {
  const result = row.result || {};
  const pending = result.pending || {};
  return {
    id: row.id,
    status: row.status,
    paired: !!row.device_hash,
    consent: !!row.consent_at,
    consent_at: row.consent_at,
    kind: row.kind || "clinic",
    segments: row.segments,
    audio_seconds: row.audio_seconds,
    tokens: await sessionTokens(row.tenant_id, row.id),
    finished: !!result.finished_at,
    history: result.history || null,
    exam: result.exam || null,
    alerts: alertsOf(result),
    realtime: result.realtime ? { active: !!result.realtime.started_at && !result.realtime.finished_at, finished: !!result.realtime.finished_at } : null,
    interpreting: !!(pending.history || pending.exam),
    processing: !!(row.busy_until && Date.parse(row.busy_until) > Date.now()),
    expires_at: row.expires_at,
  };
}

// ---------------------------------------------------------------- entrevista previa (helpers)
async function clinicName(tenantId: string): Promise<string> {
  const { data } = await admin.from("camila_tenants").select("nombre,config").eq("id", tenantId).maybeSingle();
  const config = data?.config && typeof data.config === "object" ? data.config as Record<string, unknown> : {};
  return cleanText(config.consultorio, 120) || cleanText(data?.nombre, 120) || "tu clínica";
}
function appointmentLabel(startsAt: string): string {
  const d = new Date(startsAt);
  if (Number.isNaN(d.getTime())) return "";
  const day = new Intl.DateTimeFormat("es-MX", { weekday: "long", day: "numeric", month: "long", timeZone: CLINIC_TZ }).format(d).replace(",", "");
  const hour = new Intl.DateTimeFormat("es-MX", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: CLINIC_TZ }).format(d)
    .replace(/\s*([ap])\.?\s?m\.?/i, (_m, x) => ` ${x.toLowerCase()}m`);
  return `${day} a las ${hour}`;
}
async function nextAppointment(tenantId: string, patientId: string, appointmentId: string) {
  let q = admin.from("smyl_appointments").select("id,starts_at,status").eq("tenant_id", tenantId).eq("patient_id", patientId);
  if (UUID.test(appointmentId)) q = q.eq("id", appointmentId);
  else q = q.gte("starts_at", new Date().toISOString()).order("starts_at", { ascending: true });
  const { data } = await q.limit(5);
  return (data || []).find((r: Row) => !/cancel/i.test(String(r.status || ""))) || null;
}
async function whatsappConversation(tenantId: string, patientId: string): Promise<string | null> {
  const { data } = await admin.from("camila_lana_handoffs").select("lana_conversation_id")
    .eq("tenant_id", tenantId).eq("patient_id", patientId).eq("lana_channel", "whatsapp")
    .order("updated_at", { ascending: false }).limit(1);
  return data && data[0] ? String(data[0].lana_conversation_id) : null;
}
/* Envía la plantilla aprobada «entrevista_previa_v1» por la conversación de WhatsApp del paciente (vía LANA). */
type Actor = { id: string; email?: string };
function actorHeaders(tenantId: string, user: Actor): Headers {
  return new Headers({
    "X-SMYL-Actor-Id": user.id,
    "X-SMYL-Actor-Role": user.id === tenantId ? "owner" : "staff",
    "X-SMYL-Actor-Name-Encoded": encodeURIComponent(cleanText(user.email, 160).split("@")[0] || "Equipo"),
  });
}
/* Id de la plantilla «entrevista_previa_v1» si ya está aprobada en LANA; null si no existe o no está aprobada. */
async function previsitTemplateId(tenantId: string, user: Actor): Promise<string | null> {
  const list = await lanaRequest(tenantId, "/inbox/whatsapp/templates", { method: "GET", headers: actorHeaders(tenantId, user) }, 12000);
  const templates = Array.isArray(list.body.templates) ? list.body.templates as Row[] : [];
  const template = templates.find((t) => String(t.name || "") === PREVISIT_TEMPLATE && !/reject|rechaz|pending|pendiente|paused|disabled/i.test(String(t.status || "")));
  return template?.id ? String(template.id) : null;
}
async function sendPrevisitWhatsApp(tenantId: string, patientId: string, user: Actor, variables: string[], idempotency: string, knownTemplate?: string | null) {
  const conversation = await whatsappConversation(tenantId, patientId);
  if (!conversation) return { sent: false, reason: "no_conversation" };
  const actor = actorHeaders(tenantId, user);
  try {
    const templateId = knownTemplate || await previsitTemplateId(tenantId, user);
    if (!templateId) return { sent: false, reason: "template_not_approved" };
    const template = { id: templateId };
    const headers = new Headers(actor);
    headers.set("Idempotency-Key", idempotency);
    const remote = await lanaRequest(tenantId, `/inbox/conversations/${conversation}/scheduled`, {
      method: "POST", headers,
      body: JSON.stringify({ type: "template", send_at: new Date(Date.now() + 60_000).toISOString(), template_id: template.id, template_variables: variables.map((v) => v.slice(0, 1000)) }),
    }, 15000);
    if (!remote.response.ok) return { sent: false, reason: "lana_error", detail: cleanText(remote.body.error, 200) };
    return { sent: true, reason: "" };
  } catch (error) {
    console.warn("[mila-interview:previsit-whatsapp]", error instanceof Error ? error.message : error);
    return { sent: false, reason: "lana_unavailable" };
  }
}
async function auditConsent(row: Row, method: string) {
  // Constancia del consentimiento en el expediente: quién, cuándo, cómo. Sin contenido clínico.
  await admin.from("mila_audit_log").insert({
    tenant_id: row.tenant_id, user_id: row.kind === "previsit" ? null : row.created_by,
    event_type: "mila_interview_consent", entity_type: "patient", entity_id: row.patient_id,
    metadata: { interview_id: row.id, kind: row.kind || "clinic", method, at: new Date().toISOString() },
  }).then(({ error }) => { if (error) console.error("[mila-interview:consent-audit]", error.message); });
}
async function knownHistory(tenantId: string, patientId: string): Promise<string[]> {
  const { data } = await admin.from("smyl_patient_histories").select("document").eq("tenant_id", tenantId).eq("patient_id", patientId).maybeSingle();
  return data?.document ? summarizeKnownHistory(data.document) : [];
}
function sameDob(input: string, stored: unknown): boolean {
  const a = String(input || "").trim(), b = String(stored || "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(a) && a === b;
}

// ---------------------------------------------------------------- entrevista previa: envío, registro por cita y envío automático
const AUTO_ACTOR = (tenantId: string): Actor => ({ id: tenantId, email: "MILA" });
const AUTO_MAX_PER_RUN = 25;
const AUTO_RESEND_DAYS = 30;
const AUTO_STALE_DAYS = 365;
const AUTO_THROTTLE_MS = 10 * 60_000;

/* Crea la entrevista previa (una vigente por paciente), la envía y deja constancia en la cita. */
async function createPrevisit(o: {
  tenantId: string; patient: Row; appt: Row | null; mode: string; via: "whatsapp" | "link";
  actor: Actor; origin: "manual" | "auto"; templateId?: string | null;
}): Promise<Row> {
  const { tenantId, patient, appt, via, actor, origin } = o;
  // Si el paciente no autorizó la IA, la entrevista previa se manda como formulario (sin voz ni asistente).
  let mode = o.mode;
  if (mode !== "form" && (await permisoIA(admin, tenantId, String(patient.id))) !== "allowed") mode = "form";
  const label = appt ? appointmentLabel(appt.starts_at) : "";
  const expires = new Date(Date.now() + PREVISIT_ANSWER_MINUTES * 60_000).toISOString();
  // Un solo envío vigente por paciente: el anterior sin responder se reemplaza.
  await admin.from("smyl_mila_interviews").delete()
    .eq("tenant_id", tenantId).eq("patient_id", patient.id).eq("kind", "previsit").is("submitted_at", null);
  const token = randomToken();
  const { data: created, error } = await admin.from("smyl_mila_interviews").insert({
    tenant_id: tenantId, patient_id: patient.id, created_by: actor.id, kind: "previsit", previsit_mode: mode,
    appointment_id: appt?.id || null, appointment_label: label || null, sent_via: via,
    pair_token_hash: await sha256(token), expires_at: expires,
  }).select("id,expires_at").single();
  if (error || !created) return { error: "No se pudo crear la entrevista previa." };
  const url = `${APP_BASE}/mila-movil.html#s=${created.id}&t=${encodeURIComponent(token)}`;
  let delivery = { sent: false, reason: via === "link" ? "link" : "" } as Row;
  if (via === "whatsapp") {
    delivery = await sendPrevisitWhatsApp(tenantId, patient.id, actor,
      [firstName(patient.nombre) || "paciente", label || "tu próxima cita", await clinicName(tenantId), url], `mila-previsit:${created.id}`, o.templateId);
  }
  if (appt?.id) await recordDispatch(tenantId, appt.id, patient.id, created.id, origin,
    via === "link" ? "link" : delivery.sent ? "sent" : "failed", via === "link" ? null : (delivery.reason || null), origin === "auto" ? null : actor.id);
  return { id: created.id, url, expires_at: created.expires_at, appointment: label, mode, ...delivery };
}

async function recordDispatch(tenantId: string, appointmentId: string, patientId: string, interviewId: string | null,
  origin: "manual" | "auto", status: "sent" | "link" | "failed" | "skipped" | "reviewed", reason: string | null, createdBy: string | null) {
  const { error } = await admin.from("smyl_mila_previsit_dispatches").upsert({
    tenant_id: tenantId, appointment_id: appointmentId, patient_id: patientId, interview_id: interviewId,
    origin, status, reason: reason ? reason.slice(0, 60) : null, created_by: createdBy, updated_at: new Date().toISOString(),
  }, { onConflict: "tenant_id,appointment_id" });
  if (error) console.error("[mila-interview:dispatch-log]", error.message);
}

type PrevisitSettings = { enabled: boolean; hours_before: number; mode: string; audience: string; last_dispatch_at: string | null };
const DEFAULT_SETTINGS: PrevisitSettings = { enabled: false, hours_before: 48, mode: "choice", audience: "stale", last_dispatch_at: null };
async function previsitSettings(tenantId: string): Promise<PrevisitSettings> {
  const { data } = await admin.from("smyl_mila_previsit_settings")
    .select("enabled,hours_before,mode,audience,last_dispatch_at").eq("tenant_id", tenantId).maybeSingle();
  return data ? data as PrevisitSettings : { ...DEFAULT_SETTINGS };
}

/* Envío automático: citas confirmadas dentro de la ventana, a pacientes sin historia (o vieja), sin envío reciente. */
async function dispatchPrevisits(tenantId: string, settings: PrevisitSettings): Promise<Row> {
  await admin.from("smyl_mila_previsit_settings").update({ last_dispatch_at: new Date().toISOString() }).eq("tenant_id", tenantId);
  if (!settings.enabled) return { skipped: "disabled" };
  if (settings.mode !== "form" && !OPENAI_API_KEY) return { skipped: "mila_unconfigured" };
  const now = Date.now();
  const { data: appts } = await admin.from("smyl_appointments").select("id,patient_id,starts_at,status")
    .eq("tenant_id", tenantId).eq("status", "confirmed")
    .gt("starts_at", new Date(now + 3600_000).toISOString())
    .lte("starts_at", new Date(now + settings.hours_before * 3600_000).toISOString())
    .order("starts_at", { ascending: true }).limit(300);
  if (!appts?.length) return { sent: 0, failed: 0, skipped: 0 };
  const apptIds = appts.map((a: Row) => a.id);
  const patientIds = [...new Set(appts.map((a: Row) => String(a.patient_id)))];
  const [{ data: done }, { data: recent }, { data: histories }, { data: open }] = await Promise.all([
    admin.from("smyl_mila_previsit_dispatches").select("appointment_id").eq("tenant_id", tenantId).in("appointment_id", apptIds),
    admin.from("smyl_mila_previsit_dispatches").select("patient_id").eq("tenant_id", tenantId).in("patient_id", patientIds)
      .gt("created_at", new Date(now - AUTO_RESEND_DAYS * 86400_000).toISOString()),
    admin.from("smyl_patient_histories").select("patient_id,updated_at").eq("tenant_id", tenantId).in("patient_id", patientIds),
    admin.from("smyl_mila_interviews").select("patient_id").eq("tenant_id", tenantId).eq("kind", "previsit")
      .in("patient_id", patientIds).gt("expires_at", new Date().toISOString()),
  ]);
  const doneAppts = new Set((done || []).map((r: Row) => String(r.appointment_id)));
  const busy = new Set([...(recent || []), ...(open || [])].map((r: Row) => String(r.patient_id)));
  const historyAt = new Map((histories || []).map((r: Row) => [String(r.patient_id), Date.parse(r.updated_at) || 0]));
  const due = appts.filter((a: Row) => {
    if (doneAppts.has(String(a.id)) || busy.has(String(a.patient_id))) return false;
    const at = historyAt.get(String(a.patient_id));
    if (settings.audience === "no_history") return at === undefined;
    if (settings.audience === "stale") return at === undefined || at < now - AUTO_STALE_DAYS * 86400_000;
    return true;
  });
  if (!due.length) return { sent: 0, failed: 0, skipped: 0 };
  const actor = AUTO_ACTOR(tenantId);
  let templateId: string | null = null;
  try { templateId = await previsitTemplateId(tenantId, actor); } catch { return { skipped: "lana_unavailable" }; }
  // Sin plantilla aprobada no se registra nada: en cuanto Meta la apruebe, sale en la siguiente vuelta.
  if (!templateId) return { skipped: "template_not_approved" };
  const summary = { sent: 0, failed: 0, skipped: 0 };
  const seen = new Set<string>();
  for (const appt of due) {
    if (summary.sent + summary.failed >= AUTO_MAX_PER_RUN) break;
    const pid = String(appt.patient_id);
    if (seen.has(pid)) { summary.skipped++; continue; }
    seen.add(pid);
    if (!await whatsappConversation(tenantId, pid)) {
      await recordDispatch(tenantId, appt.id, pid, null, "auto", "failed", "no_conversation", null);
      summary.failed++;
      continue;
    }
    const { data: patient } = await admin.from("camila_pacientes").select("id,nombre").eq("tenant_id", tenantId).eq("id", pid).maybeSingle();
    if (!patient) { summary.skipped++; continue; }
    const out = await createPrevisit({ tenantId, patient, appt, mode: settings.mode, via: "whatsapp", actor, origin: "auto", templateId });
    if (out.sent) summary.sent++; else summary.failed++;
  }
  return summary;
}

/* Estado de la entrevista previa por cita, para las marcas de la agenda. */
async function previsitOverview(tenantId: string, appointmentIds: string[], withAlerts: boolean) {
  const ids = appointmentIds.filter((v) => UUID.test(v)).slice(0, 400);
  if (!ids.length) return {};
  const { data: rows } = await admin.from("smyl_mila_previsit_dispatches")
    .select("appointment_id,interview_id,origin,status,reason,created_at").eq("tenant_id", tenantId).in("appointment_id", ids);
  const interviewIds = (rows || []).map((r: Row) => r.interview_id).filter(Boolean);
  const { data: interviews } = interviewIds.length
    ? await admin.from("smyl_mila_interviews").select("id,consent_at,submitted_at,result,expires_at,previsit_mode").in("id", interviewIds)
    : { data: [] as Row[] };
  const byId = new Map((interviews || []).map((r: Row) => [String(r.id), r]));
  const out: Record<string, Row> = {};
  for (const r of rows || []) {
    const iv = r.interview_id ? byId.get(String(r.interview_id)) : null;
    let state = r.status as string;
    let alerts = 0;
    if (r.status === "failed" || r.status === "skipped") state = "failed";
    else if (r.status === "reviewed") state = "reviewed";
    else if (iv) {
      const res = iv.result || {};
      const answered = !!iv.submitted_at;
      state = answered ? "answered" : iv.consent_at ? "in_progress" : "sent";
      alerts = alertsOf(res).length;
    } else state = "expired";
    out[r.appointment_id] = {
      state, origin: r.origin, reason: r.reason || "", sent_at: r.created_at, interview_id: r.interview_id || null,
      ...(withAlerts ? { alerts } : { alerts: alerts ? 1 : 0 }),
    };
  }
  return out;
}

Deno.serve(async (req: Request) => {
  const CORS = makeCors(req);
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Método no permitido." });

  // Cron (pg_cron + pg_net, mismo secreto que los recordatorios): envío automático de la entrevista previa.
  const cronSecret = req.headers.get("x-smyl-cron-secret") || "";
  if (cronSecret) {
    if (!CRON_SECRET || !sameHash(await sha256(cronSecret), await sha256(CRON_SECRET))) return json(401, { error: "Secreto de cron no válido." });
    const { data: enabled } = await admin.from("smyl_mila_previsit_settings")
      .select("tenant_id,enabled,hours_before,mode,audience,last_dispatch_at").eq("enabled", true).limit(200);
    const results: Record<string, Row> = {};
    for (const row of enabled || []) {
      results[row.tenant_id] = await dispatchPrevisits(row.tenant_id, row as PrevisitSettings).catch((e) => ({ error: e instanceof Error ? e.message : "error" }));
    }
    return json(200, { tenants: Object.keys(results).length, results });
  }

  const isMultipart = (req.headers.get("content-type") || "").toLowerCase().includes("multipart/form-data");
  let form: FormData | null = null;
  let body: Row = {};
  try {
    if (isMultipart) form = await req.formData();
    else body = await req.json();
  } catch {
    return json(400, { error: "Solicitud inválida." });
  }
  const field = (name: string) => String(form ? form.get(name) ?? "" : body[name] ?? "");
  const action = isMultipart ? "segment" : field("action");
  const id = field("id");

  // -------------------------------------------------------------- computadora (dentista)
  // -------------------------------------------------------------- agenda (marcas de entrevista previa)
  if (action === "previsit_overview") {
    const auth = await requireUser(req, CORS);
    if (auth.response) return auth.response;
    const denied = await requirePermission(auth, CORS, "schedule.read");
    if (denied) return denied;
    const tenantId = auth.tenantId!;
    const clinical = (await requirePermission(auth, CORS, "clinical.write")) === null;
    const requested = Array.isArray(body.appointment_ids) ? body.appointment_ids.map(String) : [];
    // Solo citas de las sucursales de quien pregunta (los ids los manda el navegador).
    let ids: string[] = [];
    if (requested.length) {
      const scope = await actorBranches(admin, tenantId, auth.user!.id);
      const { data: own } = await admin.from("smyl_appointments").select("id,branch_id").eq("tenant_id", tenantId).in("id", requested.slice(0, 200));
      ids = filterByBranches(scope, own || [], (row: { branch_id: string | null }) => row.branch_id).map((row: { id: string }) => row.id);
    }
    const settings = await previsitSettings(tenantId);
    // La agenda abierta también dispara el envío automático (como los recordatorios), como mucho cada 10 min.
    const stale = !settings.last_dispatch_at || Date.now() - Date.parse(settings.last_dispatch_at) > AUTO_THROTTLE_MS;
    if (settings.enabled && stale && HAS_WAIT_UNTIL) background(dispatchPrevisits(tenantId, settings));
    return json(200, { items: await previsitOverview(tenantId, ids, clinical), can_send: clinical, auto: settings.enabled });
  }

  if (["create", "status", "close", "previsit_create", "pending", "pending_all", "previsit_settings", "previsit_settings_save"].includes(action)) {
    const auth = await requireUser(req, CORS);
    if (auth.response) return auth.response;
    const denied = await requirePermission(auth, CORS, "clinical.write");
    if (denied) return denied;
    const tenantId = auth.tenantId!;
    const userId = auth.user!.id;

    if (action === "previsit_settings") {
      const settings = await previsitSettings(tenantId);
      const canConfigure = (await requirePermission(auth, CORS, "schedule.manage")) === null;
      let templateReady: boolean | null = null;
      try { templateReady = !!(await previsitTemplateId(tenantId, auth.user!)); } catch { templateReady = null; }
      return json(200, { settings, can_configure: canConfigure, template_ready: templateReady, voice_available: !!OPENAI_API_KEY });
    }
    if (action === "previsit_settings_save") {
      const denied2 = await requirePermission(auth, CORS, "schedule.manage");
      if (denied2) return denied2;
      const hours = Math.round(Number(body.hours_before));
      const next = {
        tenant_id: tenantId,
        enabled: body.enabled === true,
        hours_before: Number.isFinite(hours) ? Math.min(168, Math.max(12, hours)) : 48,
        mode: ["voice", "form", "choice"].includes(String(body.mode)) ? String(body.mode) : "choice",
        audience: ["no_history", "stale", "all"].includes(String(body.audience)) ? String(body.audience) : "stale",
        updated_by: userId, updated_at: new Date().toISOString(),
      };
      const { error } = await admin.from("smyl_mila_previsit_settings").upsert(next, { onConflict: "tenant_id" });
      if (error) return json(500, { error: "No se pudo guardar la configuración." });
      const summary = next.enabled ? await dispatchPrevisits(tenantId, { ...next, last_dispatch_at: null }).catch(() => null) : null;
      return json(200, { ok: true, settings: next, summary });
    }

    if (action === "create") {
      if (!OPENAI_API_KEY) return json(503, { error: "MILA no está configurada todavía." });
      const patientId = field("patient_id");
      if (!UUID.test(patientId)) return json(400, { error: "Paciente inválido." });
      const { data: patient } = await admin.from("camila_pacientes").select("id,nombre,apellido")
        .eq("tenant_id", tenantId).eq("id", patientId).maybeSingle();
      if (!patient || !await actorCanAccessPatient(admin, tenantId, userId, patientId, "clinical")) return json(404, { error: "El paciente no pertenece a tu clínica." });
      const negada = respuestaIAnegada(await permisoIA(admin, tenantId, patientId));
      if (negada) return json(negada.status, negada.body);
      await purgeExpired();
      // Las sesiones de este profesional que nunca empezaron se descartan; un borrador sin guardar se conserva (aparece en la Historia clínica).
      await admin.from("smyl_mila_interviews").delete()
        .eq("tenant_id", tenantId).eq("patient_id", patientId).eq("created_by", userId).eq("kind", "clinic").is("consent_at", null);
      const token = randomToken();
      const expires = new Date(Date.now() + SESSION_MINUTES * 60_000).toISOString();
      const { data: row, error } = await admin.from("smyl_mila_interviews").insert({
        tenant_id: tenantId, patient_id: patientId, created_by: userId,
        pair_token_hash: await sha256(token), expires_at: expires,
      }).select("id,expires_at").single();
      if (error || !row) return json(500, { error: "No se pudo crear la sesión de MILA." });
      return json(200, { id: row.id, token, expires_at: row.expires_at });
    }

    // Entrevista previa: la clínica elige voz, formulario o que el paciente decida; se envía por WhatsApp o se copia el enlace.
    if (action === "previsit_create") {
      const patientId = field("patient_id");
      const mode = ["voice", "form", "choice"].includes(field("mode")) ? field("mode") : "choice";
      const via = field("via") === "whatsapp" ? "whatsapp" : "link";
      if (!UUID.test(patientId)) return json(400, { error: "Paciente inválido." });
      const { data: patient } = await admin.from("camila_pacientes").select("id,nombre")
        .eq("tenant_id", tenantId).eq("id", patientId).maybeSingle();
      if (!patient || !await actorCanAccessPatient(admin, tenantId, userId, patientId, "clinical")) return json(404, { error: "El paciente no pertenece a tu clínica." });
      if (mode !== "form" && !OPENAI_API_KEY) return json(503, { error: "MILA no está configurada todavía; usa el formulario." });
      await purgeExpired();
      const appt = await nextAppointment(tenantId, patientId, field("appointment_id"));
      const out = await createPrevisit({ tenantId, patient, appt, mode, via, actor: auth.user!, origin: "manual" });
      if (out.error) return json(500, { error: out.error });
      return json(200, out);
    }

    // Bandeja «Entrevistas por revisar»: las entrevistas previas YA ENVIADAS por los pacientes que nadie ha validado ni descartado.
    // Solo se listan pacientes que esta persona puede ver (el alcance lo decide la base con su sesión, no el navegador); si no se puede comprobar, no se lista nada.
    if (action === "pending_all") {
      const { data: rows, error: listError } = await admin.from("smyl_mila_interviews")
        .select("id,patient_id,previsit_mode,appointment_label,sent_via,submitted_at,result,expires_at")
        .eq("tenant_id", tenantId).eq("kind", "previsit").not("submitted_at", "is", null).neq("status", "closed")
        .gt("expires_at", new Date().toISOString()).order("submitted_at", { ascending: false }).limit(100);
      if (listError) return json(503, { error: "No se pudo cargar la bandeja.", code: "inbox_unavailable" });
      const ids = Array.from(new Set((rows || []).map((r: Row) => String(r.patient_id))));
      if (!ids.length) return json(200, { items: [], total: 0 });
      const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
      const asUser = createClient(SB_URL, SB_ANON_KEY, { global: { headers: { Authorization: `Bearer ${jwt}` } } });
      const { data: visibles, error: scopeError } = await asUser.from("camila_pacientes").select("id,nombre,apellido").eq("tenant_id", tenantId).in("id", ids);
      if (scopeError) return json(503, { error: "No se pudo comprobar a qué pacientes tienes acceso.", code: "inbox_unavailable" });
      const names = new Map((visibles || []).map((p: Row) => [String(p.id), [p.nombre, p.apellido].map((v) => cleanText(v, 80)).filter(Boolean).join(" ") || "Paciente"]));
      const items = (rows || []).filter((r: Row) => names.has(String(r.patient_id))).map((r: Row) => {
        const res = r.result || {};
        return {
          id: r.id, patient_id: r.patient_id, patient: names.get(String(r.patient_id)), mode: r.previsit_mode, appointment: r.appointment_label,
          submitted_at: r.submitted_at, expires_at: r.expires_at, alerts: alertsOf(res).length, coverage: res.history?.coverage || null,
          source: res.history?.source || (res.realtime ? "voice" : "form"),
        };
      });
      return json(200, { items, total: items.length });
    }

    // Borradores de MILA de este paciente que nadie ha guardado (consultorio terminado o entrevista previa respondida).
    if (action === "pending") {
      const patientId = field("patient_id");
      if (!UUID.test(patientId)) return json(400, { error: "Paciente inválido." });
      if (!await actorCanAccessPatient(admin, tenantId, userId, patientId, "clinical")) return json(403, { error: "Sin acceso a este paciente." });
      const { data: rows } = await admin.from("smyl_mila_interviews")
        .select("id,kind,previsit_mode,appointment_label,sent_via,created_by,consent_at,submitted_at,result,expires_at,created_at")
        .eq("tenant_id", tenantId).eq("patient_id", patientId).neq("status", "closed")
        .gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(5);
      const items = (rows || []).filter((r: Row) => r.kind === "previsit" || r.created_by === userId).map((r: Row) => {
        const res = r.result || {};
        return {
          id: r.id, kind: r.kind, mode: r.previsit_mode, appointment: r.appointment_label, sent_via: r.sent_via,
          consent_at: r.consent_at, submitted_at: r.submitted_at, created_at: r.created_at, expires_at: r.expires_at,
          has_history: !!res.history, finished: r.kind === "previsit" ? !!r.submitted_at : !!(res.finished_at || r.submitted_at || res.realtime?.finished_at),
          alerts: alertsOf(res), coverage: res.history?.coverage || null, source: res.history?.source || (res.realtime ? "voice" : "recording"),
        };
      });
      return json(200, { items });
    }

    if (!UUID.test(id)) return json(400, { error: "Sesión inválida." });
    const { data: found } = await admin.from("smyl_mila_interviews").select("*")
      .eq("id", id).eq("tenant_id", tenantId).maybeSingle();
    let row = found && (found.created_by === userId || found.kind === "previsit") ? found : null;
    // Una entrevista previa la puede abrir o cerrar cualquiera con «escribir nota clínica»: se comprueba que además pueda ver al paciente.
    if (row && row.kind === "previsit" && !(await actorCanAccessPatient(admin, tenantId, userId, String(row.patient_id), "clinical"))) row = null;
    if (!row) return json(404, { error: "La sesión de MILA ya no existe o venció." });

    if (action === "close") {
      if (row.kind === "previsit") {
        await admin.from("smyl_mila_previsit_dispatches").update({ status: "reviewed", updated_at: new Date().toISOString() })
          .eq("tenant_id", tenantId).eq("interview_id", row.id);
      }
      await admin.from("smyl_mila_interviews").delete().eq("id", row.id);
      return json(200, { closed: true });
    }
    if (Date.parse(row.expires_at) < Date.now()) return json(410, { error: "La sesión de MILA venció." });
    return json(200, await publicStatus(row));
  }

  // -------------------------------------------------------------- celular
  if (!UUID.test(id)) return json(400, { error: "Código QR inválido." });
  const { data: row } = await admin.from("smyl_mila_interviews").select("*").eq("id", id).maybeSingle();
  // Entrevista previa: si la ventana de contestación termina mientras la paciente escribe o habla, se le da un margen para ENVIAR lo que ya contestó (nunca para empezar o retomar).
  const gracia = row?.kind === "previsit" && !row?.submitted_at && ["form_submit", "realtime_finish", "realtime_suspend", "realtime_turn", "realtime_alert", "finish", "state"].includes(action) ? 15 * 60_000 : 0;
  if (!row || row.status === "closed" || Date.parse(row.expires_at) + gracia < Date.now()) {
    return json(410, { error: row?.kind === "previsit" ? "Pasó el tiempo para contestar esta entrevista (tienes unas horas desde que te la mandan). Pide a tu clínica que te envíe otra." : "Este código ya no es válido. Genera uno nuevo desde la computadora." });
  }

  if (action === "pair") {
    const token = field("token");
    if (!token || !sameHash(await sha256(token), row.pair_token_hash)) return json(403, { error: "Código QR inválido." });
    // Entrevista previa sin enviar: quien tiene el enlace puede volver a entrar (otro navegador, datos borrados, WhatsApp → Safari).
    // El dispositivo anterior deja de valer y se vuelve a pedir la fecha de nacimiento, así que un enlace reenviado no da acceso sin ella.
    const reentrada = row.kind === "previsit" && !!row.device_hash && !row.submitted_at;
    if (row.device_hash && !reentrada) return json(409, { error: row.kind === "previsit" ? "Esta entrevista ya fue enviada. ¡Gracias! Tu dentista la revisará en tu cita." : "Este código ya se usó en otro celular. Genera uno nuevo." });
    if (reentrada) {
      // Sin fecha de nacimiento en la ficha no hay con qué comprobar a quien reentra: el enlace solo no basta para heredar el avance.
      const { data: p0 } = await admin.from("camila_pacientes").select("fecha_nacimiento").eq("tenant_id", row.tenant_id).eq("id", row.patient_id).maybeSingle();
      if (!p0?.fecha_nacimiento) return json(409, { error: "Esta entrevista ya se abrió en otro celular. Pide a tu clínica que te envíe otra." });
    }
    const device = randomToken();
    const cambio = admin.from("smyl_mila_interviews")
      .update({ device_hash: await sha256(device), status: "paired", updated_at: new Date().toISOString(), ...(reentrada ? { identity_verified_at: null } : {}) })
      .eq("id", row.id);
    const { data: updated } = await (reentrada ? cambio.eq("device_hash", row.device_hash) : cambio.is("device_hash", null)).select("id").maybeSingle();
    if (!updated) return json(409, { error: "Este código ya se usó en otro celular. Genera uno nuevo." });
    const { data: patient } = await admin.from("camila_pacientes").select("nombre,apellido,fecha_nacimiento")
      .eq("tenant_id", row.tenant_id).eq("id", row.patient_id).maybeSingle();
    if (row.kind === "previsit") {
      // El enlace pudo reenviarse: solo el primer nombre y, si la ficha tiene fecha de nacimiento, se pide antes de seguir.
      const needsDob = !!patient?.fecha_nacimiento;
      if (!needsDob) await admin.from("smyl_mila_interviews").update({ identity_verified_at: new Date().toISOString() }).eq("id", row.id);
      return json(200, {
        device, kind: "previsit", patient: firstName(patient?.nombre) || "Paciente", clinic: await clinicName(row.tenant_id),
        appointment: row.appointment_label || "", mode: row.previsit_mode || "choice", needs_dob: needsDob, resumed: reentrada,
        submitted: !!row.submitted_at, guide: INTERVIEW_GUIDE, expires_at: row.expires_at,
        voice_available: !!OPENAI_API_KEY, max_voice_seconds: MAX_PREVISIT_REALTIME_SECONDS,
      });
    }
    const full = [patient?.nombre, patient?.apellido].map((v) => cleanText(v, 80)).filter(Boolean).join(" ") || "Paciente";
    return json(200, { device, kind: "clinic", patient: full, guide: INTERVIEW_GUIDE, expires_at: row.expires_at, max_segment_seconds: MAX_SEGMENT_SECONDS });
  }

  const device = field("device");
  if (!device || !row.device_hash || !sameHash(await sha256(device), row.device_hash)) {
    return json(403, { error: "Este celular no está vinculado a la sesión." });
  }
  const result: Row = row.result || {};

  if (action === "verify") {
    if (row.kind !== "previsit" || row.identity_verified_at) return json(200, { verified: true });
    if ((Number(row.identity_attempts) || 0) >= 5) return json(429, { error: "Demasiados intentos. Pide a tu clínica un enlace nuevo." });
    const { data: patient } = await admin.from("camila_pacientes").select("fecha_nacimiento").eq("tenant_id", row.tenant_id).eq("id", row.patient_id).maybeSingle();
    if (!sameDob(field("dob"), patient?.fecha_nacimiento)) {
      await admin.from("smyl_mila_interviews").update({ identity_attempts: (Number(row.identity_attempts) || 0) + 1 }).eq("id", row.id);
      return json(403, { error: "La fecha no coincide con la que tiene tu clínica. Revisa e intenta de nuevo." });
    }
    await admin.from("smyl_mila_interviews").update({ identity_verified_at: new Date().toISOString() }).eq("id", row.id);
    return json(200, { verified: true });
  }
  if (row.kind === "previsit" && !row.identity_verified_at && action !== "state") return json(403, { error: "Primero confirma tu fecha de nacimiento." });
  if (row.kind === "previsit" && row.submitted_at && action !== "state") return json(409, { error: "Esta entrevista ya fue enviada. ¡Gracias! Tu dentista la revisará en tu cita." });

  if (action === "consent") {
    if (!row.consent_at) {
      await admin.from("smyl_mila_interviews").update({ consent_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", row.id);
      await auditConsent(row, row.kind === "previsit" ? "paciente_en_enlace" : "dentista_en_celular");
    }
    return json(200, { consent: true });
  }
  if (action === "form_submit") {
    if (row.kind !== "previsit" || row.previsit_mode === "voice") return json(400, { error: "Esta entrevista no usa formulario." });
    if (!row.consent_at) return json(409, { error: "Primero acepta el aviso de privacidad." });
    const answers = body.answers && typeof body.answers === "object" ? body.answers : {};
    if (JSON.stringify(answers).length > 30000) return json(413, { error: "Respuestas demasiado largas." });
    const history = { ...buildFromForm(answers), updated_at: new Date().toISOString() };
    const now = new Date().toISOString();
    await admin.from("smyl_mila_interviews").update({
      result: { ...result, history, finished_at: now }, submitted_at: now, updated_at: now, expires_at: reviewDeadline(),
    }).eq("id", row.id);
    return json(200, { submitted: true, coverage: history.coverage });
  }
  if (action === "finish") {
    const now = new Date().toISOString();
    // Una conversación suspendida (cerró la ventana) nunca se envía sola: solo la paciente la retoma o la completa con el formulario.
    if (row.kind === "previsit" && result.realtime?.suspended) return json(409, { error: "Tu conversación con MILA quedó a medias. Continúala o complétala con el formulario." });
    await admin.from("smyl_mila_interviews").update({ result: { ...result, finished_at: now }, updated_at: now, ...(row.kind === "previsit" && result.history ? { submitted_at: now, expires_at: reviewDeadline() } : {}) }).eq("id", row.id);
    return json(200, { finished: true });
  }
  if (action === "state") {
    // Entrevista previa sin fecha de nacimiento confirmada: no se devuelve nada de lo contestado (un enlace reenviado no debe leer la historia parcial).
    if (row.kind === "previsit" && !row.identity_verified_at) {
      return json(200, { verified: false, submitted: !!row.submitted_at, expires_at: row.expires_at, consent: false, segments: [], history: null, exam: null, alerts: [], interpreting: false, tokens: [], realtime_active: false, resumable: false });
    }
    const pending = result.pending || {};
    return json(200, {
      consent: !!row.consent_at, segments: row.segments, history: result.history || null, exam: result.exam || null,
      alerts: alertsOf(result), interpreting: !!(pending.history || pending.exam), tokens: await sessionTokens(row.tenant_id, row.id),
      audio_seconds: row.audio_seconds,
      realtime_active: !!(result.realtime?.started_at && !result.realtime?.finished_at),
      resumable: !!(result.realtime?.suspended && !row.submitted_at && (Number(result.realtime?.total_seconds) || 0) < MAX_PREVISIT_TOTAL_VOICE_SECONDS),
      expires_at: row.expires_at,
      verified: row.kind !== "previsit" || !!row.identity_verified_at, submitted: !!row.submitted_at,
    });
  }
  if (!row.consent_at) return json(409, { error: "Primero registra el consentimiento del paciente." });

  // ---- MILA entrevista: abrir la conversación de voz
  if (action === "realtime") {
    if (!OPENAI_API_KEY) return json(503, { error: "MILA no está configurada todavía." });
    const sdp = field("sdp");
    if (!sdp || sdp.length > 100_000) return json(400, { error: "Falta la oferta de audio." });
    if (row.kind === "previsit" && row.previsit_mode === "form") return json(400, { error: "Esta entrevista es por formulario." });
    if (row.kind === "previsit" && result.realtime?.finished_at && !result.realtime?.suspended) return json(409, { error: "Ya platicaste con MILA. Si falta algo puedes completarlo con el formulario." });
    if (row.kind === "previsit" && (Number(result.realtime?.total_seconds) || 0) >= MAX_PREVISIT_TOTAL_VOICE_SECONDS) return json(409, { error: "Ya usaste el tiempo de la conversación con MILA. Puedes completar lo que falte con el formulario." });
    if (result.realtime?.started_at && !result.realtime?.finished_at) {
      return json(409, { error: "Ya hay una entrevista de MILA en curso en esta sesión." });
    }
    if (CONSUMABLES_ENFORCED) {
      const { data: wallet } = await admin.from("smyl_wallets").select("balance_units")
        .eq("tenant_id", row.tenant_id).eq("resource", "mila_seconds").maybeSingle();
      if (!wallet || Number(wallet.balance_units) < 120) return json(402, { error: "No hay tiempo de MILA suficiente para una entrevista." });
    }
    const { data: patient } = await admin.from("camila_pacientes").select("nombre")
      .eq("tenant_id", row.tenant_id).eq("id", row.patient_id).maybeSingle();
    // «Continuar la entrevista»: MILA solo pregunta lo que faltó según el borrador ya interpretado.
    let continuation: { covered: string[]; pending: string[] } | null = null;
    if (field("continuar") === "true" && result.history?.coverage) {
      const cov = result.history.coverage as Record<string, string>;
      const covered: string[] = [], pending: string[] = [];
      for (const sec of INTERVIEW_GUIDE) {
        const done = sec.key === "emergency_contact" ? !!result.history?.document?.emergency_contact : (cov[sec.key] || "not_asked") !== "not_asked";
        (done ? covered : pending).push(sec.title);
      }
      continuation = { covered, pending };
    }
    const knownLines = await knownHistory(row.tenant_id, row.patient_id);
    const previsitClinic = row.kind === "previsit" ? await clinicName(row.tenant_id) : "";
    const buildSession = (withSpeed: boolean, textOnly: boolean) => ({
      type: "realtime",
      model: REALTIME_MODEL,
      instructions: buildInterviewerInstructions(firstName(patient?.nombre), {
        ...(continuation ? { continuation } : {}),
        known: knownLines,
        ...(row.kind === "previsit" ? { previsit: { clinic: previsitClinic, appointment: row.appointment_label || "" } } : {}),
      }),
      // Sin tope por respuesta: la voz consume muchos tokens y con un límite el resumen final se cortaba a media frase.
      max_output_tokens: "inf",
      // Con voz de ElevenLabs la respuesta es solo texto: ya no hay voz ni velocidad de OpenAI que configurar.
      ...(textOnly ? { output_modalities: ["text"] } : {}),
      audio: {
        input: {
          transcription: { model: REALTIME_TRANSCRIBE_MODEL, languages: ["es"] },
          // Filtra ruido del consultorio (compresor, succión, música); far_field porque el celular queda sobre la mesa, no pegado a la boca.
          noise_reduction: { type: "far_field" },
          turn_detection: TURN_MODE === "semantic"
            ? { type: "semantic_vad", eagerness: VAD_EAGERNESS, create_response: false, interrupt_response: false }
            : { type: "server_vad", threshold: 0.62, prefix_padding_ms: 300, silence_duration_ms: 800, create_response: true, interrupt_response: true },
        },
        ...(textOnly ? {} : { output: { voice: REALTIME_VOICE, ...(withSpeed && VOICE_SPEED !== 1 ? { speed: VOICE_SPEED } : {}) } }),
      },
      tools: INTERVIEWER_TOOLS,
      tool_choice: "auto",
    });
    const openCall = async (withSpeed: boolean, textOnly: boolean) => {
      const provider = new FormData();
      provider.set("sdp", sdp);
      provider.set("session", JSON.stringify(buildSession(withSpeed, textOnly)));
      const r = await fetch("https://api.openai.com/v1/realtime/calls", {
        method: "POST",
        headers: { Authorization: `Bearer ${OPENAI_API_KEY}` },
        body: provider,
      });
      return { resp: r, answer: await r.text() };
    };
    try {
      // ¿Voz de ElevenLabs? Solo si está activada, configurada y el paciente autorizó la IA (el texto de MILA saldrá a un tercero).
      let textOnly = false;
      if (REALTIME_VOICE_PROVIDER === "elevenlabs" && Deno.env.get("ELEVENLABS_API_KEY") && ajustesVoz(Deno.env).voiceId && row.patient_id) {
        textOnly = (await permisoIA(admin, row.tenant_id, String(row.patient_id))) === "allowed";
      }
      let { resp, answer } = await openCall(true, textOnly);
      // Si el servicio no acepta la salida solo de texto, se abre la conversación con la voz de OpenAI: la entrevista nunca debe fallar por eso.
      if (!resp.ok && textOnly && /modalit/i.test(answer)) {
        console.warn("[mila-interview:realtime] salida de texto rechazada; se usa la voz de OpenAI", row.id);
        textOnly = false;
        ({ resp, answer } = await openCall(true, false));
      }
      // Si el servicio no acepta el parámetro de velocidad, se reintenta sin él: la entrevista nunca debe fallar por eso.
      if (!resp.ok && VOICE_SPEED !== 1 && /speed/i.test(answer)) {
        console.warn("[mila-interview:realtime] speed rechazado; reintentando sin velocidad", row.id);
        ({ resp, answer } = await openCall(false, textOnly));
      }
      if (!resp.ok) {
        console.error("[mila-interview:realtime]", row.id, resp.status, answer.slice(0, 400));
        return json(502, { error: "No se pudo abrir la conversación de voz." });
      }
      const startedAt = new Date().toISOString();
      const { data: fresh } = await admin.from("smyl_mila_interviews").select("result").eq("id", row.id).maybeSingle();
      await admin.from("smyl_mila_interviews").update({
        result: { ...(fresh?.result || {}), realtime: { started_at: startedAt, total_seconds: Number(result.realtime?.total_seconds) || 0, ...(textOnly ? { voice: "elevenlabs" } : {}) } },
        updated_at: startedAt,
      }).eq("id", row.id);
      return json(200, { answer_sdp: answer, started_at: startedAt, turn_control: TURN_MODE === "semantic" ? "client" : "server", voice: textOnly ? "elevenlabs" : "openai" });
    } catch (error) {
      console.error("[mila-interview:realtime]", row.id, error instanceof Error ? error.message : error);
      return json(502, { error: "No se pudo conectar con el servicio de voz." });
    }
  }

  if (action === "realtime_turn") {
    const role = field("role") === "mila" ? "MILA" : "Paciente";
    const text = cleanText(field("text"), 2000);
    if (!text) return json(200, { ok: true });
    const fullTranscript = `${row.transcript_history ? `${row.transcript_history}\n` : ""}${role}: ${text}`.slice(-MAX_TRANSCRIPT);
    await admin.from("smyl_mila_interviews").update({ transcript_history: fullTranscript, updated_at: new Date().toISOString() }).eq("id", row.id);
    return json(200, { ok: true });
  }

  // Voz de ElevenLabs para UNA frase que MILA va a decir en la entrevista. Solo con el celular vinculado, consentimiento y una conversación abierta en modo texto;
  // el paciente es el de la sesión (su autorización de IA se comprobó al abrir la conversación). Los topes se cuentan por entrevista.
  if (action === "tts") {
    const rt = result.realtime || {};
    if (!row.consent_at || !rt.started_at || rt.finished_at || rt.voice !== "elevenlabs") return json(409, { error: "La voz de ElevenLabs no está activa en esta entrevista.", code: "tts_not_active" });
    const texto = limpiarTextoVoz(typeof body.text === "string" ? body.text : "");
    if (!texto) return json(400, { error: "No hay texto para decir." });
    return await generarVoz({ admin, cors: CORS, tenantId: row.tenant_id, texto, claveUso: `i:${row.id}`, contexto: contextoVoz(body.prev, body.next), topes: { ...topesTts(Deno.env), usuarioHora: TTS_ENTREVISTA_POR_HORA }, enforced: CONSUMABLES_ENFORCED, env: Deno.env });
  }

  if (action === "realtime_alert") {
    const tipo = ALERT_TYPES.includes(field("tipo")) ? field("tipo") : "otra";
    const detalle = cleanText(field("detalle"), 240);
    const { data: fresh } = await admin.from("smyl_mila_interviews").select("result").eq("id", row.id).maybeSingle();
    const current = fresh?.result || {};
    const alerts = alertsOf(current).slice(0, 19);
    alerts.push({ tipo, label: (ALERT_LABELS as Record<string, string>)[tipo], detalle, at: new Date().toISOString() });
    await admin.from("smyl_mila_interviews").update({ result: { ...current, alerts }, updated_at: new Date().toISOString() }).eq("id", row.id);
    return json(200, { ok: true, alerts });
  }

  // «Suspender» (solo entrevista previa): el paciente cerró la ventana a media conversación. Se cobra lo hablado y se guarda lo dicho, pero la entrevista
  // NO se envía: puede retomarla dentro de su ventana de contestación. «Terminar» (realtime_finish) sí la envía.
  if (action === "realtime_finish" || (action === "realtime_suspend" && row.kind === "previsit")) {
    const suspender = action === "realtime_suspend";
    const rt = result.realtime || {};
    if (!rt.started_at) return suspender ? json(200, { suspended: false }) : json(409, { error: "No hay una entrevista de MILA en curso." });
    if (rt.finished_at) {
      if (suspender) return json(200, { suspended: !!rt.suspended });
      return json(200, { history: result.history || null, alerts: alertsOf(result), tokens: await sessionTokens(row.tenant_id, row.id), seconds: rt.seconds || 0 });
    }
    const seconds = Math.max(1, Math.min(row.kind === "previsit" ? MAX_PREVISIT_REALTIME_SECONDS : MAX_REALTIME_SECONDS, Math.ceil((Date.now() - Date.parse(rt.started_at)) / 1000)));
    // Tokens de voz que reporta OpenAI en cada response.done; los suma el celular (se marcan como reportados por el cliente).
    const reported = body.usage && typeof body.usage === "object" ? body.usage : {};
    const voiceUsage: Usage = { input_tokens: tokenCount(reported.input_tokens), output_tokens: tokenCount(reported.output_tokens) };
    // Cada conversación (incluida una continuación) se mide por separado.
    const key = `${row.id}:rt${Date.parse(rt.started_at)}`;
    const accepted = await consumeSeconds(row.tenant_id, "history", key, seconds, REALTIME_MODEL, {
      context: "history_realtime_interview",
      token_usage: {
        ...voiceUsage,
        total_tokens: voiceUsage.input_tokens + voiceUsage.output_tokens,
        cached_input_tokens: tokenCount(reported.cached_input_tokens),
        input_audio_tokens: tokenCount(reported.input_audio_tokens),
        input_text_tokens: tokenCount(reported.input_text_tokens),
        output_audio_tokens: tokenCount(reported.output_audio_tokens),
        output_text_tokens: tokenCount(reported.output_text_tokens),
        usage_source: "client_reported_openai_response_done",
      },
      extract_model: EXTRACT_MODEL,
    });
    await logUsage(row.tenant_id, "history", REALTIME_MODEL, key, voiceUsage, seconds, "ok");
    const { data: fresh } = await admin.from("smyl_mila_interviews").select("result,transcript_history,audio_seconds").eq("id", row.id).maybeSingle();
    const finishedAt = new Date().toISOString();
    await admin.from("smyl_mila_interviews").update({
      result: { ...(fresh?.result || {}), realtime: { ...rt, finished_at: finishedAt, seconds, total_seconds: (Number(rt.total_seconds) || 0) + seconds, ...(suspender ? { suspended: true } : {}) }, ...(row.kind === "previsit" && !suspender ? { finished_at: finishedAt } : {}) },
      ...(row.kind === "previsit" && !suspender ? { submitted_at: finishedAt, expires_at: reviewDeadline() } : {}),
      audio_seconds: (Number(fresh?.audio_seconds) || 0) + seconds,
      updated_at: finishedAt,
    }).eq("id", row.id);
    const transcript = String(fresh?.transcript_history || "");
    const next = transcript ? await interpretAndStore(row.id, row.tenant_id, "history", transcript, key) : fresh?.result;
    if (!accepted) return json(402, { error: "Se agotó el tiempo de MILA de la clínica." });
    if (suspender) return json(200, { suspended: true, seconds });
    return json(200, { history: next?.history || null, alerts: alertsOf(next || {}), tokens: await sessionTokens(row.tenant_id, row.id), seconds });
  }

  if (action !== "segment" || !form) return json(400, { error: "Acción no válida." });
  if (row.kind === "previsit") return json(400, { error: "La entrevista previa no usa grabación por segmentos." });

  // ---- modo «Yo pregunto»: segmento de audio
  if (!OPENAI_API_KEY) return json(503, { error: "MILA no está configurada todavía." });
  const mode: Mode = field("mode") === "exam" ? "exam" : "history";
  const audio = form.get("audio");
  if (!(audio instanceof File)) return json(400, { error: "Falta el audio." });
  const mime = audio.type.split(";")[0].toLowerCase();
  if (!ALLOWED_MIME.has(mime)) return json(415, { error: "Formato de audio no permitido." });
  if (audio.size <= 0 || audio.size > MAX_BYTES) return json(413, { error: "El segmento debe pesar menos de 10 MB." });
  const clientSeconds = Math.max(1, Math.min(MAX_SEGMENT_SECONDS, Math.ceil(Number(field("duracion_segundos")) || 1)));

  // Un segmento a la vez por sesión (evita que dos envíos pisen la transcripción).
  const now = new Date();
  const { data: locked } = await admin.from("smyl_mila_interviews")
    .update({ busy_until: new Date(now.getTime() + 90_000).toISOString() })
    .eq("id", row.id).or(`busy_until.is.null,busy_until.lt.${now.toISOString()}`).select("*").maybeSingle();
  if (!locked) return json(429, { error: "MILA todavía procesa el segmento anterior. Intenta en unos segundos." });

  if (CONSUMABLES_ENFORCED) {
    const { data: wallet } = await admin.from("smyl_wallets").select("balance_units")
      .eq("tenant_id", row.tenant_id).eq("resource", "mila_seconds").maybeSingle();
    if (!wallet || Number(wallet.balance_units) < clientSeconds) {
      await admin.from("smyl_mila_interviews").update({ busy_until: null }).eq("id", row.id);
      return json(402, { error: "No hay tiempo de MILA suficiente." });
    }
  }

  const segmentNo = (Number(locked.segments) || 0) + 1;
  const requestId = `${row.id}:${segmentNo}`;
  try {
    const heard = await transcribe(audio, mime, mode);
    const seconds = Math.max(1, Math.min(MAX_SEGMENT_SECONDS, Math.ceil(heard.seconds ?? clientSeconds)));
    const key = mode === "history" ? "transcript_history" : "transcript_exam";
    const fullTranscript = heard.text
      ? `${locked[key] ? `${locked[key]}\n` : ""}${heard.text}`.slice(-MAX_TRANSCRIPT)
      : String(locked[key] || "");
    const accepted = await consumeSeconds(row.tenant_id, mode, requestId, seconds, TRANSCRIBE_MODEL, {
      context: mode, bytes: audio.size, token_usage: { ...heard.usage, total_tokens: heard.usage.input_tokens + heard.usage.output_tokens },
    });
    await logUsage(row.tenant_id, mode, TRANSCRIBE_MODEL, requestId, heard.usage, seconds, "ok");
    const nextResult = { ...(locked.result || {}) };
    if (heard.text) nextResult.pending = { ...(nextResult.pending || {}), [mode]: fullTranscript.length };
    await admin.from("smyl_mila_interviews").update({
      [key]: fullTranscript,
      result: nextResult,
      segments: segmentNo,
      audio_seconds: (Number(locked.audio_seconds) || 0) + seconds,
      busy_until: null,
      updated_at: new Date().toISOString(),
    }).eq("id", row.id);

    // La interpretación no bloquea al celular: corre después de responder.
    if (heard.text) {
      const job = interpretAndStore(row.id, row.tenant_id, mode, fullTranscript, requestId);
      if (HAS_WAIT_UNTIL) background(job);
      else await job;
    }

    if (!accepted) return json(402, { error: "Se agotó el tiempo de MILA de la clínica." });
    return json(200, {
      heard: heard.text,
      seconds,
      interpreting: !!heard.text,
      warning: heard.text ? "" : "No se reconoció voz en este segmento.",
      history: nextResult.history || null,
      exam: nextResult.exam || null,
    });
  } catch (error) {
    await admin.from("smyl_mila_interviews").update({ busy_until: null }).eq("id", row.id);
    console.error("[mila-interview:segment]", requestId, error instanceof Error ? error.message : error);
    return json(502, { error: "No se pudo procesar este segmento. Vuelve a grabarlo." });
  }
});
