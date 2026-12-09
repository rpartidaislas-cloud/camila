// ARCHIVO GENERADO por scripts/bundle-edge-function.mjs — no lo edites a mano.
// Es supabase/functions/radiograph-sam-lab/index.ts con sus archivos de _shared incluidos,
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

// ── _shared/limits.ts ──
const { ipDelRequest, checkLimitSinConsumir, checkAndConsumeLimit, checkAndConsumeLimitProspecto, checkLimitClinicaPorHora, checkLimitPorIpProspecto } = (() => {
// Tope de gasto server-side para las Edge Functions que llaman APIs de
// pago (Anthropic, Gemini, Replicate). Antes el límite de plan
// (limite_diagnosticos/diagnosticos_usados) solo se checaba en el cliente
// -- cualquiera que llamara al Edge Function directo, sin pasar por la UI,
// generaba simulaciones sin ningún tope real. Ver migración
// camila_limits.sql para las funciones de Postgres que hacen el chequeo
// atómico (RPC, SECURITY DEFINER, solo invocables por el service_role).
//
// Mientras _shared/auth.ts siga aceptando llamadas sin sesión (pedido
// explícito del usuario), este módulo también aplica un tope duro por
// IP/hora a esas llamadas anónimas -- no reemplaza el login, solo evita
// que un link compartido genere gasto sin límite.


const SB_URL = Deno.env.get('SUPABASE_URL') || Deno.env.get('SB_URL') || '';
const SB_SERVICE_ROLE_KEY =
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SB_SERVICE_ROLE_KEY') || '';

const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);

// 20/hora ≈ 5 simulaciones por IP por hora. Estaba en 5, que sonaba a "5
// simulaciones" pero en realidad era ~1: una sola simulación hace ~4
// llamadas a la Edge Function (validar encuadre, analizar proporciones,
// diagnóstico, generar imagen), así que la segunda simulación de cada hora
// se bloqueaba con "Demasiadas solicitudes" -- y como ese error no era ni
// caída de red ni timeout, la pantalla lo mostraba como "problema de
// conexión", mandando a reintentar algo que solo se arregla esperando.
// Sigue siendo un techo real contra abuso; el gasto de un dentista con
// sesión no pasa por aquí, lo limita el cupo de su plan.
const ANON_LIMITE_POR_HORA = Number(Deno.env.get('ANON_HOURLY_LIMIT') || '20');
const ANON_VENTANA_SEG = 3600;

// Perilla aparte para el modo prospecto (paciente que entra por el link
// público de una clínica). Hoy vale lo mismo que el anónimo, pero se deja
// separada a propósito: son dos poblaciones distintas y probablemente
// haya que ajustar una sin tocar la otra -- un prospecto además está
// respaldado por el cupo del plan de SU clínica, un anónimo puro no.
const PROSPECTO_LIMITE_POR_HORA = Number(Deno.env.get('PROSPECTO_HOURLY_LIMIT') || '20');

interface LimitResult {
  allowed: boolean;
  response: Response | null;
}

function limitDeny(cors: Record<string, string>, status: number, msg: string): Response {
  const headers: Record<string, string> = { ...cors, 'Content-Type': 'application/json' };
  if (status === 429) headers['Retry-After'] = '60';
  return new Response(JSON.stringify({ error: msg }), { status, headers });
}

// La IP para los topes sale de la cabecera que pone el borde de Cloudflare (el cliente no puede sobrescribirla). x-forwarded-for puede traer
// valores escritos por el propio cliente, así que solo se usa si no hay otra; antes iba primero y permitía saltarse el límite cambiando esa cabecera.
function ipDelRequest(req: Request): string {
  const cf = (req.headers.get('cf-connecting-ip') || '').trim();
  if (cf) return cf;
  const real = (req.headers.get('x-real-ip') || '').trim();
  if (real) return real;
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim() || 'sin-ip';
  return 'sin-ip';
}

const MENSAJES_TENANT: Record<string, string> = {
  tenant_no_encontrado: 'No se encontró tu cuenta de clínica.',
  plan_inactivo: 'Tu plan no está activo. Revisa tu suscripción.',
  plan_vencido: 'Tu plan venció. Renueva tu suscripción para seguir generando simulaciones.',
  limite_alcanzado: 'Alcanzaste el límite de diagnósticos de tu plan en este periodo.',
};

// Si no se puede VERIFICAR el límite (RPC no desplegada, base degradada), se rechaza: es preferible un error visible y reintentable
// a dejar pasar gasto de IA o envíos sin tope. Antes estos casos fallaban abiertos.
function limiteNoVerificable(cors: Record<string, string>): LimitResult {
  return { allowed: false, response: limitDeny(cors, 503, 'No pudimos verificar tu límite de uso en este momento. Intenta de nuevo en unos minutos.') };
}

// Verifica que la clínica pueda seguir generando, SIN descontarle nada.
// Existe porque una sola simulación hace VARIAS llamadas a la Edge
// Function `claude` (validar encuadre + analizar proporciones + analizar
// fotos + generar imagen, más los reintentos automáticos de conReintento):
// si cada una descontara un "diagnóstico", un plan de 40 daría ~10
// simulaciones reales en vez de 40, que no es lo que el dentista compró ni
// lo que dice su plan. Solo la generación de imagen descuenta (ver
// claude/index.ts); el resto pasa por aquí.
async function checkLimitSinConsumir(
  tenantId: string | null,
  cors: Record<string, string>
): Promise<LimitResult> {
  if (!tenantId) return { allowed: true, response: null };

  const { data, error } = await admin
    .from('camila_tenants')
    .select('activo, vence_en, diagnosticos_usados, limite_diagnosticos')
    .eq('id', tenantId)
    .maybeSingle();

  if (error) {
    console.error('[limits] error verificando tenant:', error.message);
    return limiteNoVerificable(cors);
  }
  if (!data) return { allowed: false, response: limitDeny(cors, 402, MENSAJES_TENANT.tenant_no_encontrado) };
  if (!data.activo) return { allowed: false, response: limitDeny(cors, 402, MENSAJES_TENANT.plan_inactivo) };
  if (data.vence_en && new Date(data.vence_en as string) < new Date()) {
    return { allowed: false, response: limitDeny(cors, 402, MENSAJES_TENANT.plan_vencido) };
  }
  if ((data.diagnosticos_usados as number) >= (data.limite_diagnosticos as number)) {
    return { allowed: false, response: limitDeny(cors, 402, MENSAJES_TENANT.limite_alcanzado) };
  }
  return { allowed: true, response: null };
}

// Llamar UNA vez por request, antes de gastar en la API externa. Si
// allowed=false, response ya trae el error listo para devolver tal cual.
async function checkAndConsumeLimit(
  req: Request,
  tenantId: string | null, // el tenantId resuelto por requireUser() -- NUNCA user.id crudo, ver _shared/auth.ts
  cors: Record<string, string>
): Promise<LimitResult> {
  if (tenantId) {
    const { data, error } = await admin.rpc('camila_consumir_diagnostico', { p_tenant_id: tenantId });
    if (error) {
      console.error('[limits] error RPC camila_consumir_diagnostico:', error.message);
      return limiteNoVerificable(cors);
    }
    const fila = Array.isArray(data) ? data[0] : data;
    if (!fila?.permitido) {
      const motivo = fila?.motivo || 'limite_alcanzado';
      return { allowed: false, response: limitDeny(cors, 402, MENSAJES_TENANT[motivo] || MENSAJES_TENANT.limite_alcanzado) };
    }
    return { allowed: true, response: null };
  }

  // Sin sesión (acceso anónimo temporalmente permitido, ver auth.ts).
  return checkLimitPorIp(req, ANON_LIMITE_POR_HORA, cors);
}

async function checkLimitPorIp(
  req: Request,
  limitePorHora: number,
  cors: Record<string, string>
): Promise<LimitResult> {
  const ip = ipDelRequest(req);
  const { data, error } = await admin.rpc('camila_anon_rate_check', {
    p_ip: ip,
    p_limite: limitePorHora,
    p_ventana_seg: ANON_VENTANA_SEG,
  });
  if (error) {
    console.error('[limits] error RPC camila_anon_rate_check:', error.message);
    return limiteNoVerificable(cors);
  }
  if (!data) {
    return {
      allowed: false,
      response: limitDeny(cors, 429, 'Demasiadas solicitudes desde esta conexión. Intenta de nuevo en un rato.'),
    };
  }
  return { allowed: true, response: null };
}

// Camino especial para el modo "prospecto" de simulacion.html (paciente
// sin cuenta, entra por un link público con el tenant_id de la clínica en
// la URL, ver ?clinica=<id> y entrarComoProspecto()). A diferencia del
// resto de este archivo, aquí el tenant_id NO viene de una sesión
// verificada -- lo manda el cliente sin más prueba que "conoce el link
// público de esa clínica". Por eso se exigen los DOS controles, no uno
// solo: el tope real de la clínica (protege su cupo pagado, y de paso
// confirma que el tenant_id es real) Y el tope genérico por IP (protege
// contra que alguien intente drenar el cupo de una clínica ajena a punta
// de scripts, ahora que conoce su tenant_id).
async function checkAndConsumeLimitProspecto(
  req: Request,
  tenantIdCliente: string,
  cors: Record<string, string>
): Promise<LimitResult> {
  const porIp = await checkLimitPorIp(req, PROSPECTO_LIMITE_POR_HORA, cors);
  if (!porIp.allowed) return porIp;
  return checkAndConsumeLimit(req, tenantIdCliente, cors);
}

// Tope por HORA por clínica para las llamadas a la IA que no descuentan del plan (análisis, validaciones y la ruta genérica de mensajes).
// Sin esto, una sesión válida (o el link público de una clínica) podía repetir esas llamadas sin límite: solo se comprobaba que el plan
// siguiera activo. Es un control de costo, así que falla cerrado si no se puede verificar. El valor se ajusta con CLAUDE_CLINICA_HOURLY_LIMIT.
const CLINICA_LIMITE_POR_HORA = Number(Deno.env.get('CLAUDE_CLINICA_HOURLY_LIMIT') || '300');
async function checkLimitClinicaPorHora(
  tenantId: string | null,
  cors: Record<string, string>,
  opciones: { prefijo?: string; limite?: number } = {}
): Promise<LimitResult> {
  if (!tenantId) return { allowed: true, response: null };
  const { data, error } = await admin.rpc('camila_anon_rate_check', {
    p_ip: (opciones.prefijo || 'claude-clinica') + ':' + tenantId,
    p_limite: opciones.limite ?? CLINICA_LIMITE_POR_HORA,
    p_ventana_seg: ANON_VENTANA_SEG,
  });
  if (error) {
    console.error('[limits] error RPC camila_anon_rate_check (clínica):', error.message);
    return limiteNoVerificable(cors);
  }
  if (!data) {
    return {
      allowed: false,
      response: limitDeny(cors, 429, 'Tu clínica alcanzó el límite de análisis por hora. Intenta de nuevo en un rato.'),
    };
  }
  return { allowed: true, response: null };
}

// Tope por IP para las llamadas de prospecto que NO descuentan del plan
// (los análisis previos a la imagen). Sin esto, alguien podría spamear
// análisis con Anthropic gratis usando el link público de una clínica sin
// tocar nunca su contador.
async function checkLimitPorIpProspecto(
  req: Request,
  cors: Record<string, string>
): Promise<LimitResult> {
  return checkLimitPorIp(req, PROSPECTO_LIMITE_POR_HORA, cors);
}

return { ipDelRequest, checkLimitSinConsumir, checkAndConsumeLimit, checkAndConsumeLimitProspecto, checkLimitClinicaPorHora, checkLimitPorIpProspecto };
})();

// ── _shared/zip-lite.ts ──
const { ZipError, readZipEntries } = (() => {
// Lector mínimo de ZIP, sin dependencias, para leer la salida de Replicate (un ZIP de máscaras PNG).
// Sólo lee (nunca escribe a disco), no admite cifrado ni ZIP64, y falla cerrado ante cualquier cosa rara:
//   - límites de entradas, de tamaño por entrada y de tamaño total (contra bombas de descompresión);
//   - el tamaño declarado no puede ser menor al real: la descompresión se corta al pasar el límite;
//   - nombres con «..», rutas absolutas o barras invertidas se ignoran.
// Sin tipos especiales ni enums: corre igual en Deno y en Node (pruebas).

class ZipError extends Error {
  constructor(message: string) { super(message); this.name = 'ZipError'; }
}

interface ZipEntry { name: string; data: Uint8Array }
interface ZipLimits { maxEntries: number; maxEntryBytes: number; maxTotalBytes: number; accept?: (name: string) => boolean }

const EOCD = 0x06054b50, CENTRAL = 0x02014b50, LOCAL = 0x04034b50;

function u16(v: DataView, o: number): number { return v.getUint16(o, true); }
function u32(v: DataView, o: number): number { return v.getUint32(o, true); }

async function inflateRaw(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) { await reader.cancel(); throw new ZipError('Una entrada del ZIP supera el tamaño permitido.'); }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

async function readZipEntries(bytes: Uint8Array, limits: ZipLimits): Promise<ZipEntry[]> {
  if (bytes.length < 22) throw new ZipError('El ZIP está vacío o dañado.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) { if (u32(view, i) === EOCD) { eocd = i; break; } }
  if (eocd < 0) throw new ZipError('El ZIP no tiene directorio central.');
  const total = u16(view, eocd + 10), cdSize = u32(view, eocd + 12), cdOffset = u32(view, eocd + 16);
  if (total === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) throw new ZipError('ZIP64 no admitido.');
  if (total > limits.maxEntries) throw new ZipError('El ZIP trae demasiadas entradas.');
  if (cdOffset + cdSize > bytes.length) throw new ZipError('El directorio central está fuera del archivo.');

  const out: ZipEntry[] = [];
  let pos = cdOffset, declaredTotal = 0;
  const decoder = new TextDecoder('utf-8', { fatal: false });
  for (let n = 0; n < total; n++) {
    if (pos + 46 > bytes.length || u32(view, pos) !== CENTRAL) throw new ZipError('Directorio central inválido.');
    const flags = u16(view, pos + 8), method = u16(view, pos + 10);
    const compSize = u32(view, pos + 20), size = u32(view, pos + 24);
    const nameLen = u16(view, pos + 28), extraLen = u16(view, pos + 30), commentLen = u16(view, pos + 32), localOffset = u32(view, pos + 42);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    if (name.includes('..') || name.startsWith('/') || name.includes('\\')) continue;
    if (limits.accept && !limits.accept(name)) continue;
    if (flags & 1) throw new ZipError('ZIP cifrado no admitido.');
    if (size > limits.maxEntryBytes) throw new ZipError('Una entrada del ZIP supera el tamaño permitido.');
    declaredTotal += size;
    if (declaredTotal > limits.maxTotalBytes) throw new ZipError('El ZIP supera el tamaño total permitido.');
    if (localOffset + 30 > bytes.length || u32(view, localOffset) !== LOCAL) throw new ZipError('Encabezado local inválido.');
    const start = localOffset + 30 + u16(view, localOffset + 26) + u16(view, localOffset + 28);
    if (start + compSize > bytes.length) throw new ZipError('Una entrada se sale del archivo.');
    const raw = bytes.subarray(start, start + compSize);
    let data: Uint8Array;
    if (method === 0) data = raw.slice();
    else if (method === 8) data = await inflateRaw(raw, Math.min(size, limits.maxEntryBytes));
    else throw new ZipError('Método de compresión no admitido.');
    if (data.length !== size) throw new ZipError('El tamaño de una entrada no coincide con el declarado.');
    out.push({ name, data });
  }
  return out;
}

return { ZipError, readZipEntries };
})();

// ── _shared/replicate-sam-lab.ts ──
const { LabError, DEFAULT_VERSION, MAX_IMAGE_BYTES, MAX_BODY_CHARS, MAX_ZIP_BYTES, MAX_MASKS, encodeBase64, parseStartBody, parsePredictionId, resolveVersion, buildInput, createPrediction, validateOutputUrl, masksFromZip, getStatus, cancelPrediction, checkAccess, parseHourlyLimit, parseGlobalHourlyLimit, signPrediction, verifyPrediction } = (() => {
// Núcleo del motor remoto del laboratorio de segmentación en radiografías (SAM 3 alojado en Replicate, con prompt de texto).
// Es una herramienta de COMPARACIÓN para la persona propietaria, no parte del flujo clínico: no recibe paciente, no guarda la imagen ni
// las máscaras, y no escribe nada en la base. Lo que sí hace es enviar la imagen a un tercero (Replicate), por eso el handler exige
// propietario, confirmación explícita, bandera de activación y tope por hora.
// Todo lo de red se inyecta (`deps.fetch`) para poder probarlo sin salir a Internet. Sin tipos especiales: corre igual en Deno y en Node.

class LabError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.name = 'LabError'; this.status = status; }
}

// Versión usada por segment-teeth entre julio y agosto de 2026 (SAM 3 con prompt de texto). Se puede cambiar con el secreto RADIOGRAPH_SAM_LAB_VERSION.
const DEFAULT_VERSION = 'd73db077226443ba4fafd34e233b3626b552eac2a433f90c7c32a9ac89bd9e72';
const MAX_IMAGE_BYTES = 1_500_000;          // la página reduce la imagen antes de enviarla
const MAX_BODY_CHARS = 2_300_000;           // base64 de MAX_IMAGE_BYTES + JSON
const MAX_ZIP_BYTES = 12 * 1024 * 1024;
const MAX_MASKS = 120;
const PROMPT_RE = /^[\p{L}\p{N}][\p{L}\p{N} ,.'-]{0,59}$/u;
const PREDICTION_ID_RE = /^[a-z0-9]{8,64}$/;
const TIMEOUT_MS = 25_000;
const VERSION_RE = /^[a-f0-9]{64}$/;

interface LabDeps {
  fetch: (input: string, init?: Record<string, unknown>) => Promise<Response>;
  token: string;
  version: string;
  sleep?: (ms: number) => Promise<void>;
  log?: (event: Record<string, unknown>) => void;
}
interface StartRequest { imageBytes: Uint8Array; mime: string; prompt: string; threshold: number }

function asRecord(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new LabError(400, 'Cuerpo no válido.');
  return v as Record<string, unknown>;
}

function decodeBase64(text: string): Uint8Array {
  let binary: string;
  try { binary = atob(text); } catch { throw new LabError(400, 'La imagen no es base64 válida.'); }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}
function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
const startsWith = (b: Uint8Array, magic: number[]): boolean => magic.every((v, i) => b[i] === v);

function parseStartBody(body: unknown): StartRequest {
  const b = asRecord(body);
  if (b.confirm !== true) throw new LabError(400, 'Falta la confirmación de que la imagen está autorizada para enviarse al servicio remoto.');
  const mime = String(b.mime || '');
  if (mime !== 'image/jpeg' && mime !== 'image/png') throw new LabError(400, 'Usa una imagen JPEG o PNG.');
  const raw = typeof b.imageBase64 === 'string' ? b.imageBase64 : '';
  if (!raw || raw.length > MAX_BODY_CHARS) throw new LabError(413, 'La imagen es demasiado grande. La página la reduce antes de enviarla.');
  const imageBytes = decodeBase64(raw);
  if (imageBytes.length < 64 || imageBytes.length > MAX_IMAGE_BYTES) throw new LabError(413, 'La imagen es demasiado grande o está vacía.');
  const magicOk = mime === 'image/jpeg' ? startsWith(imageBytes, [0xff, 0xd8, 0xff]) : startsWith(imageBytes, [0x89, 0x50, 0x4e, 0x47]);
  if (!magicOk) throw new LabError(400, 'El contenido no corresponde al tipo de imagen declarado.');
  const prompt = String(b.prompt ?? '').trim();
  if (!PROMPT_RE.test(prompt)) throw new LabError(400, 'El texto de búsqueda debe tener entre 1 y 60 caracteres (letras, números y signos simples).');
  const threshold = Number(b.threshold);
  if (!Number.isFinite(threshold) || threshold < 0.02 || threshold > 0.6) throw new LabError(400, 'El umbral debe estar entre 0,02 y 0,6.');
  return { imageBytes, mime, prompt, threshold };
}

function parsePredictionId(body: unknown): string {
  const id = String(asRecord(body).predictionId ?? '');
  if (!PREDICTION_ID_RE.test(id)) throw new LabError(400, 'Identificador de predicción no válido.');
  return id;
}

function resolveVersion(configured: string | undefined | null): string {
  const v = String(configured || '').trim().toLowerCase();
  return VERSION_RE.test(v) ? v : DEFAULT_VERSION;
}

function buildInput(req: StartRequest): Record<string, unknown> {
  return {
    image: `data:${req.mime};base64,${encodeBase64(req.imageBytes)}`,
    prompt: req.prompt,
    threshold: req.threshold,
    mask_only: true,
    return_zip: true,
    save_overlay: false,
  };
}

const API = 'https://api.replicate.com/v1';
function headers(deps: LabDeps): Record<string, string> { return { Authorization: `Bearer ${deps.token}`, 'Content-Type': 'application/json' }; }
const wait = (deps: LabDeps, ms: number) => (deps.sleep ? deps.sleep(ms) : new Promise((r) => setTimeout(r, ms)));

function mapUpstream(status: number): LabError {
  if (status === 401 || status === 403) return new LabError(503, 'El servicio remoto no está configurado correctamente.');
  if (status === 402) return new LabError(503, 'El servicio remoto no tiene saldo disponible.');
  if (status === 404) return new LabError(503, 'El modelo remoto no está disponible.');
  if (status === 429) return new LabError(429, 'El servicio remoto está saturado. Intenta de nuevo en un momento.');
  return new LabError(502, 'El servicio remoto no aceptó la solicitud.');
}

// Un 429/5xx al CREAR significa que no se creó ninguna predicción: es seguro repetirlo una vez sin duplicar cobro. Un error de red no se repite
// (no se sabe si el proveedor sí la creó).
async function createPrediction(deps: LabDeps, req: StartRequest): Promise<{ id: string; version: string }> {
  const payload = JSON.stringify({ version: deps.version, input: buildInput(req) });
  for (let attempt = 1; attempt <= 2; attempt++) {
    let res: Response;
    try { res = await deps.fetch(`${API}/predictions`, { method: 'POST', headers: headers(deps), body: payload, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) }); }
    catch { deps.log?.({ event: 'create_network_error' }); throw new LabError(502, 'No se pudo contactar al servicio remoto.'); }
    if (res.ok) {
      const data = await res.json().catch(() => null) as Record<string, unknown> | null;
      const id = String(data?.id ?? '');
      if (!PREDICTION_ID_RE.test(id)) throw new LabError(502, 'El servicio remoto respondió algo inesperado.');
      deps.log?.({ event: 'prediction_created', predictionId: id });
      return { id, version: deps.version };
    }
    deps.log?.({ event: 'create_rejected', upstream: res.status, attempt });
    if ((res.status === 429 || res.status >= 500) && attempt === 1) { await wait(deps, 1200); continue; }
    throw mapUpstream(res.status);
  }
  throw new LabError(502, 'El servicio remoto no aceptó la solicitud.');
}

function validateOutputUrl(raw: unknown): string {
  let url: URL;
  try { url = new URL(String(raw)); } catch { throw new LabError(502, 'El servicio remoto devolvió una dirección inválida.'); }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || (host !== 'replicate.delivery' && !host.endsWith('.replicate.delivery'))) {
    throw new LabError(502, 'El servicio remoto devolvió una dirección no permitida.');
  }
  return url.toString();
}

async function readLimited(res: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared > maxBytes) throw new LabError(502, 'El resultado remoto es demasiado grande.');
  if (!res.body) throw new LabError(502, 'El resultado remoto está vacío.');
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) { await reader.cancel(); throw new LabError(502, 'El resultado remoto es demasiado grande.'); }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

interface MaskOut { name: string; png: string }
async function masksFromZip(bytes: Uint8Array): Promise<MaskOut[]> {
  const entries = await readZipEntries(bytes, { maxEntries: 200, maxEntryBytes: 3_000_000, maxTotalBytes: 12_000_000, accept: (n) => /\.png$/i.test(n) });
  const masks = entries
    .filter((e) => startsWith(e.data, [0x89, 0x50, 0x4e, 0x47]))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
    .slice(0, MAX_MASKS)
    .map((e) => ({ name: e.name.split('/').pop() || e.name, png: encodeBase64(e.data) }));
  return masks;
}

interface StatusResult { status: 'processing' | 'succeeded' | 'failed' | 'canceled'; masks?: MaskOut[]; error?: string }
async function getStatus(deps: LabDeps, predictionId: string): Promise<StatusResult> {
  let res: Response;
  try { res = await deps.fetch(`${API}/predictions/${predictionId}`, { method: 'GET', headers: headers(deps), redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) }); }
  catch { throw new LabError(502, 'No se pudo consultar al servicio remoto.'); }
  if (!res.ok) { deps.log?.({ event: 'status_rejected', upstream: res.status, predictionId }); throw res.status === 404 ? new LabError(404, 'No existe esa predicción.') : mapUpstream(res.status); }
  const data = await res.json().catch(() => null) as Record<string, unknown> | null;
  const status = String(data?.status ?? '');
  if (status === 'starting' || status === 'processing') return { status: 'processing' };
  if (status === 'failed' || status === 'canceled') { deps.log?.({ event: 'prediction_' + status, predictionId }); return { status, error: 'El servicio remoto no pudo completar la segmentación.' }; }
  if (status !== 'succeeded') throw new LabError(502, 'El servicio remoto respondió algo inesperado.');
  const output = Array.isArray(data?.output) ? (data!.output as unknown[])[0] : data?.output;
  const url = validateOutputUrl(output);
  let zipRes: Response;
  try { zipRes = await deps.fetch(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) }); }
  catch { throw new LabError(502, 'No se pudo descargar el resultado remoto.'); }
  if (!zipRes.ok) throw new LabError(502, 'No se pudo descargar el resultado remoto.');
  const zip = await readLimited(zipRes, MAX_ZIP_BYTES);
  let masks: MaskOut[];
  try { masks = await masksFromZip(zip); } catch (error) { deps.log?.({ event: 'zip_rejected', predictionId, reason: (error as Error).name }); throw new LabError(502, 'El resultado remoto no tiene el formato esperado.'); }
  deps.log?.({ event: 'prediction_succeeded', predictionId, masks: masks.length });
  return { status: 'succeeded', masks };
}

async function cancelPrediction(deps: LabDeps, predictionId: string): Promise<void> {
  try { await deps.fetch(`${API}/predictions/${predictionId}/cancel`, { method: 'POST', headers: headers(deps), redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) }); } catch { /* mejor esfuerzo */ }
}

/* ── Acceso, tope y firma de la predicción (decisiones puras, probables sin Deno) ───────────────────────────────────────────── */
interface AccessInput { flag: string | undefined; token: string; userId: string | null; tenantId: string | null; allowList: string | undefined }
// Devuelve null si se permite, o el error a responder. Falla cerrado: sin lista de clínicas autorizadas nadie entra.
function checkAccess(i: AccessInput): LabError | null {
  if (i.flag !== '1') return new LabError(503, 'El motor remoto del laboratorio está desactivado.');
  if (!i.token) return new LabError(503, 'El motor remoto no está configurado.');
  const allowed = String(i.allowList ?? '').split(',').map((v) => v.trim().toLowerCase()).filter(Boolean);
  if (!allowed.length) return new LabError(503, 'El motor remoto no tiene clínicas autorizadas.');
  // Siempre la persona titular (su id es el de la clínica). «*» abre el motor a cualquier titular; sin «*», sólo a los ids listados.
  if (!i.userId || !i.tenantId || i.userId !== i.tenantId) return new LabError(403, 'Sólo la persona titular de la clínica puede usar este motor.');
  if (!allowed.includes('*') && !allowed.includes(i.tenantId.toLowerCase())) return new LabError(403, 'Esta cuenta no está autorizada para usar este motor.');
  return null;
}
function parseHourlyLimit(raw: string | undefined | null): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 100 ? n : 20;
}
// Tope global por hora (todas las clínicas juntas): protege el saldo de Replicate cuando el motor está abierto a cualquier titular.
function parseGlobalHourlyLimit(raw: string | undefined | null): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 1000 ? n : 100;
}
async function hmacHex(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('');
}
// Vincula la predicción a la clínica que la creó: status/cancel sólo funcionan con la firma que devolvió start.
const signPrediction = (secret: string, predictionId: string, tenantId: string) => hmacHex(secret, `radiograph-sam-lab:${tenantId}:${predictionId}`);
async function verifyPrediction(secret: string, predictionId: string, tenantId: string, ticket: unknown): Promise<void> {
  const expected = await signPrediction(secret, predictionId, tenantId);
  const got = typeof ticket === 'string' ? ticket : '';
  let diff = expected.length ^ got.length;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ (got.charCodeAt(i) || 0);
  if (diff !== 0) throw new LabError(403, 'Esa predicción no pertenece a esta clínica.');
}

return { LabError, DEFAULT_VERSION, MAX_IMAGE_BYTES, MAX_BODY_CHARS, MAX_ZIP_BYTES, MAX_MASKS, encodeBase64, parseStartBody, parsePredictionId, resolveVersion, buildInput, createPrediction, validateOutputUrl, masksFromZip, getStatus, cancelPrediction, checkAccess, parseHourlyLimit, parseGlobalHourlyLimit, signPrediction, verifyPrediction };
})();

// ── radiograph-sam-lab/index.ts ──
// supabase/functions/radiograph-sam-lab/index.ts
//
// Motor remoto OPCIONAL del laboratorio de segmentación (segmentacion-rx-lab.html): SAM 3 en Replicate, con prompt de texto.
// Sólo para comparar contra el motor local. Reglas: apagado salvo RADIOGRAPH_SAM_LAB=1; sólo la persona titular de la clínica;
// la imagen se manda por confirmación explícita, sin paciente y sin guardarse (esta función no escribe en ninguna tabla).

const LIMITE_POR_HORA = parseHourlyLimit(Deno.env.get("RADIOGRAPH_SAM_LAB_HOURLY_LIMIT"));
const LIMITE_GLOBAL_POR_HORA = parseGlobalHourlyLimit(Deno.env.get("RADIOGRAPH_SAM_LAB_GLOBAL_HOURLY_LIMIT"));

// Lee el cuerpo por trozos y corta al pasar el tope, aunque falte content-length.
async function readBodyText(req: Request, maxChars: number): Promise<string> {
  if (!req.body) return "";
  const reader = req.body.getReader(), decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
    if (text.length > maxChars) { await reader.cancel(); throw new LabError(413, "La imagen es demasiado grande."); }
  }
  return text + decoder.decode();
}

Deno.serve(async (req: Request) => {
  const cors = makeCors(req);
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Método no permitido." });

  try {
    const token = Deno.env.get("REPLICATE_API_TOKEN") || "";
    // Las banderas se comprueban antes de gastar nada; la autorización por clínica, después de autenticar.
    const early = checkAccess({ flag: Deno.env.get("RADIOGRAPH_SAM_LAB"), token, userId: "x", tenantId: "x", allowList: "x" });
    if (early) return reply(early.status, { error: early.message });
    const auth = await requireUser(req, cors);
    if (auth.response || !auth.user) return auth.response as Response;
    const denied = checkAccess({ flag: "1", token, userId: auth.user.id, tenantId: auth.tenantId, allowList: Deno.env.get("RADIOGRAPH_SAM_LAB_TENANTS") });
    if (denied) return reply(denied.status, { error: denied.message });
    const tenantId = auth.tenantId as string;

    const declared = Number(req.headers.get("content-length") || "0");
    if (declared > MAX_BODY_CHARS) throw new LabError(413, "La imagen es demasiado grande.");
    const raw = await readBodyText(req, MAX_BODY_CHARS);
    let body: Record<string, unknown>;
    try { body = JSON.parse(raw); } catch { throw new LabError(400, "Solicitud inválida."); }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new LabError(400, "Solicitud inválida.");

    const deps = {
      fetch: fetch.bind(globalThis), token, version: resolveVersion(Deno.env.get("RADIOGRAPH_SAM_LAB_VERSION")),
      log: (e: Record<string, unknown>) => console.log("[radiograph-sam-lab]", JSON.stringify(e)),
    };
    const action = body.action;

    if (action === "start") {
      const request = parseStartBody(body); // valida confirmación, imagen y texto antes de gastar cupo
      // La clínica debe existir, estar activa y con plan vigente. OJO: una cuenta recién registrada SÍ pasa (el alta crea la fila con un mes de prueba); el freno real al gasto son los topes de abajo.
      const plan = await checkLimitSinConsumir(tenantId, cors);
      if (!plan.allowed) return plan.response as Response;
      const limit = await checkLimitClinicaPorHora(tenantId, cors, { prefijo: "rx-sam-lab", limite: LIMITE_POR_HORA });
      if (!limit.allowed) return limit.response as Response;
      // Tope global (todas las clínicas): cuenta como «clínica» fija. Se cobra después del tope por clínica para no gastarlo con rechazos.
      const global = await checkLimitClinicaPorHora("global", cors, { prefijo: "rx-sam-lab-global", limite: LIMITE_GLOBAL_POR_HORA });
      if (!global.allowed) return reply(429, { error: "El motor remoto alcanzó su tope general por hora. Intenta más tarde." });
      const { id, version } = await createPrediction(deps, request);
      return reply(200, { predictionId: id, ticket: await signPrediction(token, id, tenantId), version });
    }
    if (action === "status" || action === "cancel") {
      const id = parsePredictionId(body);
      await verifyPrediction(token, id, tenantId, body.ticket);
      if (action === "status") return reply(200, await getStatus(deps, id));
      await cancelPrediction(deps, id); return reply(200, { ok: true });
    }
    return reply(400, { error: "Acción no reconocida." });
  } catch (e) {
    if (e instanceof LabError) return reply(e.status, { error: e.message });
    console.error("[radiograph-sam-lab] error inesperado:", (e as Error)?.name);
    return reply(500, { error: "No se pudo completar la solicitud." });
  }
});
