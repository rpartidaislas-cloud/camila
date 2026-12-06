// ARCHIVO GENERADO por scripts/bundle-edge-function.mjs — no lo edites a mano.
// Es supabase/functions/mila-tts/index.ts con sus archivos de _shared incluidos,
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

// ── mila-tts/index.ts ──
// Voz de MILA: convierte en audio (ElevenLabs) un texto que MILA ya va a decir. Solo con sesión; nunca guarda ni registra el texto.
// La clave de ElevenLabs vive solo aquí (secreto ELEVENLABS_API_KEY); el navegador jamás la ve. Si falla, el cliente usa la voz del navegador.
// Gasto acotado: el núcleo compartido (_shared/mila-tts-run.ts) anota cada petición ANTES de llamar al proveedor y aplica los topes; sin la migración de `mila_tts` NO habla (falla cerrada).

const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);
const CONSUMABLES_ENFORCED = (Deno.env.get("SMYL_CONSUMABLES_ENFORCED") || "false") === "true";
const MAX_BODY = 8_000;

// deno-lint-ignore no-explicit-any
type Json = Record<string, any>;
const json = (cors: Record<string, string>, status: number, body: Json) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });

Deno.serve(async (req: Request) => {
  const CORS = makeCors(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(CORS, 405, { error: "Método no permitido." });
  const { user, tenantId, response: authError } = await requireUser(req, CORS);
  if (authError) return authError;
  if (!user || !tenantId) return json(CORS, 401, { error: "Necesitas iniciar sesión." });
  const raw = await req.text();
  if (raw.length > MAX_BODY) return json(CORS, 413, { error: "Texto demasiado largo." });
  let body: Json;
  try { body = JSON.parse(raw); } catch { return json(CORS, 400, { error: "Solicitud inválida." }); }
  if (typeof body.text !== "string") return json(CORS, 400, { error: "No hay texto para decir." });
  const texto = limpiarTextoVoz(body.text);
  if (!texto) return json(CORS, 400, { error: "No hay texto para decir." });

  const key = Deno.env.get("ELEVENLABS_API_KEY");
  const ajustes = ajustesVoz(Deno.env);
  if (!key || !ajustes.voiceId) return json(CORS, 503, { error: "La voz de MILA no está configurada todavía.", code: "tts_not_configured", detalle: !key ? "falta_clave" : "falta_voz" });

  // El texto sale a un tercero. (1) Si se refiere a un paciente (paciente_id), ese paciente debe haber autorizado el procesamiento con IA.
  // (2) Si NO trae paciente_id pero nombra a un paciente de la clínica (nombre + primer apellido), se rechaza: el cliente usa entonces la voz del navegador.
  const tieneId = body.paciente_id !== undefined && body.paciente_id !== null;
  if (tieneId) {
    if (!esUuid(body.paciente_id)) return json(CORS, 400, { error: "Paciente inválido." });
    const negada = respuestaIAnegada(await permisoIA(admin, tenantId, body.paciente_id));
    if (negada) return json(CORS, negada.status, Object.assign({}, negada.body, { code: "tts_patient_consent" }));
  } else {
    const nombres = nombresPropios(texto);
    if (nombres.length >= 2) {
      const { data: filas } = await admin.from("camila_pacientes").select("nombre,apellido").eq("tenant_id", tenantId).limit(2000);
      if (coincidePaciente(nombres, filas || [])) return json(CORS, 403, { error: "Ese mensaje nombra a un paciente: se dice con la voz del navegador.", code: "tts_patient_consent" });
    }
  }

  return await generarVoz({ admin, cors: CORS, tenantId, texto, claveUso: `u:${user.id}`, enforced: CONSUMABLES_ENFORCED, env: Deno.env });
});
