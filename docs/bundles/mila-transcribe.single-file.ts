// ARCHIVO GENERADO por scripts/bundle-edge-function.mjs — no lo edites a mano.
// Es supabase/functions/mila-transcribe/index.ts con sus archivos de _shared incluidos,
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

// ── mila-transcribe/index.ts ──
const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_SERVICE_ROLE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY") || "";
const TRANSCRIBE_MODEL = Deno.env.get("OPENAI_TRANSCRIBE_MODEL") || "gpt-transcribe";
const NOTE_MODEL = Deno.env.get("OPENAI_MILA_NOTE_MODEL") || "gpt-5-mini";
const CONSUMABLES_ENFORCED = (Deno.env.get("SMYL_CONSUMABLES_ENFORCED") || "false") === "true";
const MAX_BYTES = 25 * 1024 * 1024;
const ALLOWED_MIME = new Set(["audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/wav", "audio/x-m4a"]);

const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);

function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function extensionFor(mime: string): string {
  return ({
    "audio/webm": "webm",
    "audio/ogg": "ogg",
    "audio/mp4": "m4a",
    "audio/mpeg": "mp3",
    "audio/wav": "wav",
    "audio/x-m4a": "m4a",
  } as Record<string, string>)[mime] || "audio";
}

function extractOutputText(payload: Record<string, unknown>): string {
  if (typeof payload.output_text === "string") return payload.output_text;
  const output = Array.isArray(payload.output) ? payload.output : [];
  for (const item of output as Array<Record<string, unknown>>) {
    const content = Array.isArray(item.content) ? item.content : [];
    for (const part of content as Array<Record<string, unknown>>) {
      if (typeof part.text === "string") return part.text;
    }
  }
  throw new Error("OpenAI no devolvió la nota estructurada.");
}

async function transcribe(audio: File): Promise<{ text: string; duration: number | null; raw: Record<string, unknown> }> {
  const form = new FormData();
  form.set("file", audio, audio.name || `consulta.${extensionFor(audio.type)}`);
  form.set("model", TRANSCRIBE_MODEL);
  form.set("response_format", "json");
  form.set("prompt", "Consulta dental en español. Conserva nombres de tratamientos, piezas dentales, medicamentos, dosis, fechas y cantidades tal como se escuchen. No agregues información.");
  form.append("languages[]", "es");

  const response = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${OPENAI_API_KEY}` },
    body: form,
  });
  const raw = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(`Transcripción OpenAI ${response.status}`);
  const text = typeof raw.text === "string" ? raw.text.trim() : "";
  if (!text) throw new Error("La grabación no produjo texto.");
  const duration = typeof raw.duration === "number" && Number.isFinite(raw.duration) ? Math.ceil(raw.duration) : null;
  return { text, duration, raw };
}

async function buildClinicalDraft(transcript: string): Promise<Record<string, unknown>> {
  const schema = {
    type: "object",
    properties: {
      motivo_consulta: { type: "string" },
      subjetivo: { type: "string" },
      objetivo: { type: "string" },
      evaluacion_borrador: { type: "string" },
      plan_sugerido: { type: "array", items: { type: "string" } },
      pendientes_confirmar: { type: "array", items: { type: "string" } },
      alertas: { type: "array", items: { type: "string" } },
      resumen_para_paciente: { type: "string" },
    },
    required: ["motivo_consulta", "subjetivo", "objetivo", "evaluacion_borrador", "plan_sugerido", "pendientes_confirmar", "alertas", "resumen_para_paciente"],
    additionalProperties: false,
  };

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { Authorization: `Bearer ${OPENAI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: NOTE_MODEL,
      store: false,
      input: [
        {
          role: "system",
          content: [{
            type: "input_text",
            text: `Eres MILA Transcribe, asistente de documentación dental. Convierte la transcripción en un BORRADOR clínico en español.
No inventes diagnósticos, hallazgos, piezas dentales, medicamentos, dosis ni antecedentes. Cuando un dato no esté explícito, usa "No mencionado" o colócalo en pendientes_confirmar. Separa lo dicho por el paciente de lo observado por el dentista. La evaluación y el plan siempre deben quedar como borrador sujeto a revisión profesional.`,
          }],
        },
        {
          role: "user",
          content: [{ type: "input_text", text: `TRANSCRIPCIÓN:\n${transcript}` }],
        },
      ],
      text: { format: { type: "json_schema", name: "mila_clinical_note", strict: true, schema } },
    }),
  });
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(`Nota OpenAI ${response.status}`);
  return JSON.parse(extractOutputText(payload));
}

Deno.serve(async (req: Request) => {
  const CORS = makeCors(req);
  const json = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "Método no permitido." });

  const auth = await requireUser(req, CORS);
  if (auth.response) return auth.response;
  const { user, tenantId } = auth;
  if (!user || !tenantId) return json(401, { error: "Necesitas iniciar sesión para usar MILA." });
  // MILA graba y transcribe consultas: es una acción clínica, no basta con ser miembro del equipo.
  const sinPermiso = await requirePermission(auth, CORS, "clinical.write");
  if (sinPermiso) return sinPermiso;
  if (!OPENAI_API_KEY) return json(503, { error: "MILA no está configurada todavía." });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json(400, { error: "La grabación no llegó en un formato válido." });
  }

  if (form.get("consent_confirmed") !== "true") {
    return json(400, { error: "Debes confirmar el consentimiento del paciente antes de grabar." });
  }

  const audio = form.get("audio");
  if (!(audio instanceof File)) return json(400, { error: "Falta el archivo de audio." });
  const mime = audio.type.split(";")[0].toLowerCase();
  if (!ALLOWED_MIME.has(mime)) return json(415, { error: "Formato de audio no permitido." });
  if (audio.size <= 0 || audio.size > MAX_BYTES) return json(413, { error: "La grabación debe pesar menos de 25 MB." });

  const patientRaw = form.get("paciente_id");
  const pacienteId = patientRaw == null || patientRaw === "" ? null : String(patientRaw);
  // Una consulta grabada siempre contiene datos de salud de alguien: se exige el paciente para comprobar
  // que autorizó el uso de IA (consentimiento expreso, LFPDPPP) antes de mandar el audio a un tercero.
  if (pacienteId === null) return json(400, { error: "Elige al paciente antes de grabar: necesitamos comprobar que autorizó el uso de IA." });
  if (!isUuid(pacienteId)) return json(400, { error: "paciente_id inválido." });
  {
    const { data: paciente } = await admin.from("camila_pacientes").select("id").eq("id", pacienteId).eq("tenant_id", tenantId).maybeSingle();
    if (!paciente) return json(404, { error: "El paciente no pertenece a tu clínica." });
    // El service role no aplica la RLS: el alcance por paciente se valida en el servidor.
    if (!await actorCanAccessPatient(admin, tenantId, user.id, pacienteId, "clinical")) return json(404, { error: "El paciente no pertenece a tu clínica." });
    const negada = respuestaIAnegada(await permisoIA(admin, tenantId, pacienteId));
    if (negada) return json(negada.status, negada.body);
  }

  const clientDuration = Math.max(1, Math.min(14_400, Math.ceil(Number(form.get("duracion_segundos")) || 1)));
  if (CONSUMABLES_ENFORCED) {
    const { data: wallet } = await admin.from("smyl_wallets").select("balance_units").eq("tenant_id", tenantId).eq("resource", "mila_seconds").maybeSingle();
    if (!wallet || Number(wallet.balance_units) < clientDuration) return json(402, { error: "No hay minutos de MILA suficientes para procesar esta grabación." });
  }

  const { data: session, error: sessionError } = await admin.from("mila_sessions").insert({
    tenant_id: tenantId,
    user_id: user.id,
    paciente_id: pacienteId,
    modo: "transcribe",
    estado: "procesando",
    modelo: TRANSCRIBE_MODEL,
    metadata: { note_model: NOTE_MODEL, consent_confirmed: true, consumables_enforced: CONSUMABLES_ENFORCED },
  }).select("id").single();
  if (sessionError || !session) return json(500, { error: "No se pudo reservar la sesión de transcripción." });

  const objectPath = `${tenantId}/${user.id}/${session.id}.${extensionFor(mime)}`;
  try {
    const bytes = new Uint8Array(await audio.arrayBuffer());
    const { error: uploadError } = await admin.storage.from("mila-audio").upload(objectPath, bytes, {
      contentType: mime,
      upsert: false,
      cacheControl: "private, max-age=0",
    });
    if (uploadError) throw new Error("No se pudo guardar el audio de forma privada.");

    await admin.from("mila_recordings").insert({
      tenant_id: tenantId,
      session_id: session.id,
      object_path: objectPath,
      mime_type: mime,
      byte_size: audio.size,
      duracion_segundos: clientDuration,
    });

    const transcript = await transcribe(audio);
    const measuredDuration = transcript.duration || clientDuration;
    const note = await buildClinicalDraft(transcript.text);

    const { data: transcriptRow, error: transcriptError } = await admin.from("mila_transcripts").insert({
      tenant_id: tenantId,
      session_id: session.id,
      texto: transcript.text,
      idioma: "es",
      duracion_segundos: measuredDuration,
      segmentos: Array.isArray(transcript.raw.segments) ? transcript.raw.segments : null,
      modelo: TRANSCRIBE_MODEL,
    }).select("id").single();
    if (transcriptError || !transcriptRow) throw new Error("No se pudo guardar la transcripción.");

    const { data: noteRow, error: noteError } = await admin.from("mila_clinical_notes").insert({
      tenant_id: tenantId,
      session_id: session.id,
      paciente_id: pacienteId,
      contenido: note,
      status: "borrador",
    }).select("id").single();
    if (noteError || !noteRow) throw new Error("No se pudo guardar el borrador clínico.");

    await admin.from("mila_sessions").update({
      estado: "completada",
      duracion_segundos: measuredDuration,
      ended_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", session.id);

    await admin.rpc("smyl_consume", {
      p_tenant_id: tenantId,
      p_resource: "mila_seconds",
      p_quantity_units: measuredDuration,
      p_idempotency_key: `mila-transcribe:${session.id}`,
      p_source_type: "mila_transcribe",
      p_source_id: session.id,
      p_provider: "openai",
      p_provider_model: TRANSCRIBE_MODEL,
      p_metadata: { note_model: NOTE_MODEL, bytes: audio.size },
      p_enforce: CONSUMABLES_ENFORCED,
    });

    await admin.from("mila_audit_log").insert({
      tenant_id: tenantId,
      user_id: user.id,
      session_id: session.id,
      event_type: "mila_transcription_completed",
      entity_type: "mila_clinical_note",
      entity_id: noteRow.id,
      metadata: { transcript_id: transcriptRow.id, duration_seconds: measuredDuration },
    });

    return json(200, {
      session_id: session.id,
      transcript_id: transcriptRow.id,
      note_id: noteRow.id,
      duration_seconds: measuredDuration,
      transcript: transcript.text,
      note,
      status: "borrador",
    });
  } catch (error) {
    const message = (error as Error).message || "Error procesando la grabación.";
    console.error("[mila-transcribe]", session.id, message);
    await admin.from("mila_sessions").update({
      estado: "error",
      ended_at: new Date().toISOString(),
      error_message: message.slice(0, 500),
      updated_at: new Date().toISOString(),
    }).eq("id", session.id);
    return json(500, { error: "No se pudo procesar la grabación. El borrador no fue creado.", session_id: session.id });
  }
});
