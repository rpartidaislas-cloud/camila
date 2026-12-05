// ARCHIVO GENERADO por scripts/bundle-edge-function.mjs — no lo edites a mano.
// Es supabase/functions/radiograph-analyze/index.ts con sus archivos de _shared incluidos,
// para pegarlo en el editor de Edge Functions del panel de Supabase.
import { createClient } from "npm:@supabase/supabase-js@2";

// ── tipos compartidos ──
interface FilaMembresia {
  tenant_id?: string | null;
  activo?: boolean | null;
}

type DecisionMembresia = { tenantId: string } | { inactivo: true };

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

type PermisoIA = 'allowed' | 'missing' | 'revoked' | 'unavailable';

type StudyClass = typeof STUDY_CLASSES[number];

type QualityState = typeof QUALITY_STATES[number];

type Analysis = typeof ANALYSES[number];

type GeometryKind = "point" | "bbox" | "polygon";

interface Geometry { kind: GeometryKind; coordinateSpace: "source-normalized"; points: [number, number][] }

interface ModelRef { provider: string; name: string; version: string }

interface RadiographQcResultV1 {
  schema: 1;
  studyClass: { value: StudyClass; probability: number; alternatives: { value: StudyClass; probability: number }[] };
  quality: { status: QualityState; flags: { code: typeof QC_FLAG_CODES[number]; severity: typeof SEVERITIES[number]; region: Geometry | null; explanation: string }[] };
  applicableAnalyses: Analysis[];
  blockedAnalyses: { code: Analysis; reason: string }[];
  model: ModelRef;
}

interface ToothCandidateV1 { candidateId: string; fdiCandidate: string; fdiProbability: number; geometry: Geometry; visibility: typeof VISIBILITIES[number]; alternatives: { fdi: string; probability: number }[] }

interface ToothCandidateSetV1 { schema: 1; sourceId: string; model: ModelRef; candidates: ToothCandidateV1[] }

interface FindingCandidateV1 { candidateId: string; toothCandidate: string | null; category: typeof FINDING_CATEGORIES[number]; label: string; confidence: number; evidenceLevel: "model_candidate"; regions: Geometry[]; explanation: string; limitations: string[] }

interface FindingCandidateSetV1 { schema: 1; sourceId: string; model: ModelRef; candidates: FindingCandidateV1[] }

interface RadiographReportV1 { schema: 1; sections: Record<typeof REPORT_SECTIONS[number], string>; findings: { candidateId: string; tooth: string | null; text: string; priority: typeof REPORT_PRIORITIES[number] }[] }

interface VerifiedRadiographSource {
  sourceId: string;
  sha256: string;
  mimeType: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
  orientation: number;
  studyTypeDeclared: string;
  bytes: Uint8Array;
  hints: string[]; // sólo las usa el proveedor simulado
}

interface RadiographQcProvider {
  readonly model: ModelRef;
  // Devuelve la respuesta cruda; el núcleo la valida con parseRadiographQc. Debe respetar `signal`.
  analyze(input: VerifiedRadiographSource, signal: AbortSignal): Promise<unknown>;
}

interface HttpQcProviderConfig {
  url: string;
  apiKey: string;
  model: ModelRef;
  timeoutMs: number;
  maxResponseBytes: number;
  allowedHosts: string[];
}

type AnalysisKind = 'qc' | 'tooth_localization' | 'finding_candidates';

interface DentalXrayProvider {
  readonly model: ModelRef;
  localizeTeeth(input: VerifiedRadiographSource, signal: AbortSignal): Promise<unknown>;
  analyzeCandidates(input: VerifiedRadiographSource, signal: AbortSignal): Promise<unknown>;
}

type ProviderEnv = Record<string, string | undefined>;

interface ImageProbe {
  mime: 'image/jpeg' | 'image/png' | null;
  width: number | null;
  height: number | null;
  orientation: number; // EXIF 1..8; 1 = normal; 0 = desconocida
  hints: string[];
  reason: string | null; // motivo de rechazo, o null si la cabecera es coherente
}

interface AiRunRow {
  id: string; tenant_id: string; patient_id: string; source_id: string; kind: string; status: string;
  engine: { provider: string; name: string; version: string }; contract_version: number; output: unknown; failure_code: string;
}

interface SourceRow {
  id: string; tenant_id: string; patient_id: string; bucket: string; storage_path: string; sha256: string;
  mime_type: string; size_bytes: number; study_type_declared: string;
}

interface DbResult<T> { data: T | null; error: { code?: string; message: string } | null }

interface QcDeps {
  requestRun(sourceId: string, kind: AnalysisKind, acknowledgeUnconfirmed: boolean): Promise<DbResult<AiRunRow>>; // como usuario (JWT)
  claimRun(runId: string): Promise<DbResult<AiRunRow>>;                  // service_role: una sola invocación gana antes de llamar al proveedor
  loadSource(sourceId: string): Promise<SourceRow | null>;               // service_role
  download(bucket: string, path: string): Promise<Uint8Array | null>;    // service_role, ruta conocida
  completeRun(runId: string, status: 'completed' | 'failed' | 'unconfirmed', output: unknown, failureCode: string): Promise<DbResult<AiRunRow>>; // service_role
  provider: RadiographQcProvider | null;          // QC
  dentalProvider?: DentalXrayProvider | null;      // localización y señales (Etapa 3)
  timeoutMs: number;
  log(event: Record<string, string | number | boolean | null>): void;    // sólo ids y códigos
}

interface QcReply { status: number; body: Record<string, unknown> }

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

// ── _shared/radiograph-contracts.ts ──
const { RADIOGRAPH_CONTRACT_VERSION, STUDY_CLASSES, QUALITY_STATES, QC_FLAG_CODES, SEVERITIES, ANALYSES, VISIBILITIES, FINDING_CATEGORIES, EVIDENCE_LEVELS, DECISION_STATES, REPORT_PRIORITIES, REPORT_SECTIONS, isGeometry, parseRadiographQc, parseToothCandidateSet, parseFindingCandidateSet, parseRadiographReport, parseRadiographOutput, parseDecisionPayload, hasForbiddenClaim, isFdi } = (() => {
// SMYL radiografía asistida — contratos v2 (schema 1) para Edge Functions.
// Espejo tipado de smyl-radiograph-contracts.js; ambos se comprueban contra los mismos
// vectores (tests/fixtures/radiograph-contracts) junto con los validadores SQL.
// Falla cerrado: cualquier campo extra, enumeración desconocida, probabilidad fuera de [0,1]
// o geometría degenerada rechaza la respuesta completa del proveedor.

const RADIOGRAPH_CONTRACT_VERSION = 1;
const STUDY_CLASSES = ["panoramic", "periapical", "bitewing", "intraoral_series", "unknown"] as const;
const QUALITY_STATES = ["usable", "limited", "unusable"] as const;
const QC_FLAG_CODES = ["motion_blur", "anterior_blur", "anatomical_cropping", "underexposure", "overexposure", "low_contrast", "overlap", "compression_artifacts", "orientation_suspect", "foreign_object", "unknown_study_class"] as const;
const SEVERITIES = ["low", "moderate", "high"] as const;
const ANALYSES = ["tooth_localization", "finding_candidates"] as const;
const VISIBILITIES = ["complete", "partial", "not_evaluable"] as const;
const FINDING_CATEGORIES = ["restoration", "crown", "implant", "endodontic", "apparently_missing", "density", "contour", "support", "development", "other"] as const;
const EVIDENCE_LEVELS = ["model_candidate"] as const;
const DECISION_STATES = ["pending", "confirmed", "corrected", "rejected"] as const;
const REPORT_PRIORITIES = ["routine", "soon", "urgent"] as const;
const REPORT_SECTIONS = ["description", "technicalLimitations", "clinicalCorrelation", "missingInformation", "complementaryStudies"] as const;


const FDI = /^(1[1-8]|2[1-8]|3[1-8]|4[1-8]|5[1-5]|6[1-5]|7[1-5]|8[1-5])$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const CANDIDATE_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
// Se normaliza antes de buscar (NFKD, sin marcas ni caracteres invisibles, minúsculas): idéntico en SQL y JS.
const FORBIDDEN_CLAIM = /(diagnos|confirmad|confirmed|confirm[ao]\b|certeza|certain|certitud|definitiv|definite|inequivoc|unequivocal|sin duda|without doubt|concluyente|conclusive|patognomon|pathognomon|seguro de|es una caries|is a caries)/;
const forbidden = (v: unknown): boolean => FORBIDDEN_CLAIM.test(String(v).normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f\u00ad\u200b-\u200f\u2060-\u2064\ufeff]/g, ""));

type Dict = Record<string, unknown>;
const fail = (m: string): never => { throw new Error(m); };
const isObj = (v: unknown): v is Dict => !!v && typeof v === "object" && !Array.isArray(v);
const exact = (o: unknown, keys: readonly string[]): o is Dict => isObj(o) && Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k));
const cp = (s: string): number => [...s].length; // code points, igual que char_length en SQL
const text = (v: unknown, min: number, max: number): v is string => typeof v === "string" && cp(v) <= max && cp(v.trim()) >= min && cp(v.trim()) <= max;
const prob = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
const fdi = (v: unknown): v is string => typeof v === "string" && FDI.test(v);
const candidateId = (v: unknown): v is string => typeof v === "string" && CANDIDATE_ID.test(v);
const includes = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);
const model = (m: unknown): m is ModelRef => exact(m, ["provider", "name", "version"]) && text(m.provider, 1, 60) && text(m.name, 1, 80) && text(m.version, 1, 60);

function isGeometry(g: unknown, allowPoint: boolean): g is Geometry {
  if (!exact(g, ["kind", "coordinateSpace", "points"]) || g.coordinateSpace !== "source-normalized" || !Array.isArray(g.points)) return false;
  if (!["point", "bbox", "polygon"].includes(String(g.kind)) || (g.kind === "point" && !allowPoint)) return false;
  const points = g.points as unknown[];
  let prev: [number, number] | null = null;
  for (const p of points) {
    if (!Array.isArray(p) || p.length !== 2 || !prob(p[0]) || !prob(p[1])) return false;
    if (prev && prev[0] === p[0] && prev[1] === p[1]) return false;
    prev = [p[0], p[1]];
  }
  const pts = points as [number, number][];
  const n = pts.length;
  if (g.kind === "point") return n === 1;
  if (g.kind === "bbox") return n === 2 && pts[1][0] > pts[0][0] && pts[1][1] > pts[0][1];
  if (n < 3 || n > 64) return false;
  if (pts[0][0] === pts[n - 1][0] && pts[0][1] === pts[n - 1][1]) return false;
  let area = 0;
  for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
  return Math.abs(area) / 2 >= 0.000001 - 0.000000000001;
}

function parseRadiographQc(value: unknown): RadiographQcResultV1 {
  if (!exact(value, ["schema", "studyClass", "quality", "applicableAnalyses", "blockedAnalyses", "model"]) || value.schema !== 1 || !model(value.model)) fail("Resultado de control de calidad no válido.");
  const v = value as Dict;
  const sc = v.studyClass;
  if (!exact(sc, ["value", "probability", "alternatives"]) || !includes(STUDY_CLASSES, sc.value) || !prob(sc.probability) || !Array.isArray(sc.alternatives) || sc.alternatives.length > 4) fail("Clase de estudio no válida.");
  const scd = sc as Dict;
  const seen = new Set<string>([String(scd.value)]);
  for (const a of scd.alternatives as unknown[]) {
    if (!exact(a, ["value", "probability"]) || !includes(STUDY_CLASSES, a.value) || seen.has(a.value) || !prob(a.probability)) fail("Alternativa de clase de estudio no válida.");
    seen.add(String((a as Dict).value));
  }
  const q = v.quality;
  if (!exact(q, ["status", "flags"]) || !includes(QUALITY_STATES, q.status) || !Array.isArray(q.flags) || q.flags.length > 12) fail("Calidad radiográfica no válida.");
  const qd = q as Dict;
  for (const f of qd.flags as unknown[]) {
    if (!exact(f, ["code", "severity", "region", "explanation"]) || !includes(QC_FLAG_CODES, f.code) || !includes(SEVERITIES, f.severity) || !text(f.explanation, 1, 300) || !(f.region === null || isGeometry(f.region, true))) fail("Bandera de calidad no válida.");
  }
  if (!Array.isArray(v.applicableAnalyses) || !Array.isArray(v.blockedAnalyses)) fail("Análisis aplicables no válidos.");
  const applicable = new Set<string>();
  for (const a of v.applicableAnalyses as unknown[]) { if (!includes(ANALYSES, a) || applicable.has(a)) fail("Análisis aplicable no válido."); applicable.add(a as string); }
  const blocked = new Set<string>();
  for (const b of v.blockedAnalyses as unknown[]) {
    if (!exact(b, ["code", "reason"]) || !includes(ANALYSES, b.code) || applicable.has(b.code) || blocked.has(b.code) || !text(b.reason, 1, 300)) fail("Análisis bloqueado no válido.");
    blocked.add(String((b as Dict).code));
  }
  if ((qd.flags as Dict[]).some((f) => forbidden(f.explanation)) || (v.blockedAnalyses as Dict[]).some((b) => forbidden(b.reason))) fail("El modelo no puede presentar una señal como diagnóstico o certeza.");
  if (qd.status === "unusable" && applicable.size) fail("Una imagen no utilizable no habilita análisis.");
  return structuredClone(value) as RadiographQcResultV1;
}

function parseToothCandidateSet(value: unknown): ToothCandidateSetV1 {
  if (!exact(value, ["schema", "sourceId", "model", "candidates"]) || value.schema !== 1 || !UUID.test(String(value.sourceId)) || !model(value.model) || !Array.isArray(value.candidates) || value.candidates.length > 64) fail("Conjunto de piezas candidatas no válido.");
  const ids = new Set<string>();
  for (const c of (value as Dict).candidates as unknown[]) {
    if (!exact(c, ["candidateId", "fdiCandidate", "fdiProbability", "geometry", "visibility", "alternatives"]) || !candidateId(c.candidateId) || ids.has(c.candidateId)
      || !fdi(c.fdiCandidate) || !prob(c.fdiProbability) || !isGeometry(c.geometry, false) || !includes(VISIBILITIES, c.visibility) || !Array.isArray(c.alternatives) || c.alternatives.length > 3) fail("Pieza candidata no válida.");
    const cd = c as Dict;
    ids.add(String(cd.candidateId));
    const alts = new Set<string>([String(cd.fdiCandidate)]);
    for (const a of cd.alternatives as unknown[]) {
      if (!exact(a, ["fdi", "probability"]) || !fdi(a.fdi) || alts.has(a.fdi) || !prob(a.probability)) fail("Alternativa FDI no válida.");
      alts.add(String((a as Dict).fdi));
    }
  }
  return structuredClone(value) as ToothCandidateSetV1;
}

function parseFindingCandidateSet(value: unknown): FindingCandidateSetV1 {
  if (!exact(value, ["schema", "sourceId", "model", "candidates"]) || value.schema !== 1 || !UUID.test(String(value.sourceId)) || !model(value.model) || !Array.isArray(value.candidates) || value.candidates.length > 48) fail("Conjunto de señales candidatas no válido.");
  const ids = new Set<string>();
  for (const c of (value as Dict).candidates as unknown[]) {
    if (!exact(c, ["candidateId", "toothCandidate", "category", "label", "confidence", "evidenceLevel", "regions", "explanation", "limitations"]) || !candidateId(c.candidateId) || ids.has(c.candidateId)
      || !(c.toothCandidate === null || fdi(c.toothCandidate)) || !includes(FINDING_CATEGORIES, c.category) || !text(c.label, 1, 120) || !prob(c.confidence)
      || !includes(EVIDENCE_LEVELS, c.evidenceLevel) || !Array.isArray(c.regions) || c.regions.length < 1 || c.regions.length > 4 || !text(c.explanation, 1, 300)
      || !Array.isArray(c.limitations) || c.limitations.length > 6) fail("Señal candidata no válida.");
    const cd = c as Dict;
    if (forbidden(cd.label) || forbidden(cd.explanation) || (cd.limitations as unknown[]).some(forbidden)) fail("El modelo no puede presentar una señal como diagnóstico o certeza.");
    ids.add(String(cd.candidateId));
    for (const r of cd.regions as unknown[]) if (!isGeometry(r, false)) fail("Región de señal no válida.");
    for (const l of cd.limitations as unknown[]) if (!text(l, 1, 200)) fail("Limitación de señal no válida.");
  }
  return structuredClone(value) as FindingCandidateSetV1;
}

function parseRadiographReport(value: unknown, strict: boolean): RadiographReportV1 {
  if (!exact(value, ["schema", "sections", "findings"]) || value.schema !== 1 || !Array.isArray(value.findings) || value.findings.length > 48) fail("Informe radiográfico no válido.");
  const v = value as Dict;
  if (!exact(v.sections, REPORT_SECTIONS)) fail("Secciones del informe no válidas.");
  const sections = v.sections as Dict;
  for (const k of REPORT_SECTIONS) if (!text(sections[k], 0, 4000)) fail("Sección del informe demasiado larga.");
  if (strict && String(sections.description).trim().length < 2) fail("Completa la descripción radiográfica antes de firmar.");
  const ids = new Set<string>();
  for (const f of v.findings as unknown[]) {
    if (!exact(f, ["candidateId", "tooth", "text", "priority"]) || !UUID.test(String(f.candidateId)) || ids.has(String(f.candidateId)) || !(f.tooth === null || fdi(f.tooth)) || !text(f.text, 1, 600) || !includes(REPORT_PRIORITIES, f.priority)) fail("Hallazgo del informe no válido.");
    ids.add(String((f as Dict).candidateId));
  }
  return structuredClone(value) as RadiographReportV1;
}

function parseRadiographOutput(kind: "qc" | "tooth_localization" | "finding_candidates", value: unknown): RadiographQcResultV1 | ToothCandidateSetV1 | FindingCandidateSetV1 {
  if (kind === "qc") return parseRadiographQc(value);
  if (kind === "tooth_localization") return parseToothCandidateSet(value);
  if (kind === "finding_candidates") return parseFindingCandidateSet(value);
  return fail("Tipo de análisis desconocido.");
}

// Decisión profesional: sólo una corrección lleva datos (fdi, label, geometry, visibility).
function parseDecisionPayload(state: string, payload: unknown): Record<string, unknown> {
  if (!includes(DECISION_STATES, state) || state === "pending") fail("Estado de decisión no válido.");
  const p = payload == null ? {} : payload;
  if (state !== "corrected") { if (!isObj(p) || Object.keys(p).length) fail("Sólo una corrección lleva datos."); return {}; }
  if (!isObj(p) || !Object.keys(p).length || !Object.keys(p).every((k) => ["fdi", "label", "geometry", "visibility"].includes(k))
    || (Object.hasOwn(p, "fdi") && !(p.fdi === null || fdi(p.fdi))) || (Object.hasOwn(p, "label") && !text(p.label, 1, 200))
    || (Object.hasOwn(p, "geometry") && !isGeometry(p.geometry, false)) || (Object.hasOwn(p, "visibility") && !includes(VISIBILITIES, p.visibility))) fail("Corrección no válida.");
  return structuredClone(p);
}

const hasForbiddenClaim = forbidden;
const isFdi = fdi;

return { RADIOGRAPH_CONTRACT_VERSION, STUDY_CLASSES, QUALITY_STATES, QC_FLAG_CODES, SEVERITIES, ANALYSES, VISIBILITIES, FINDING_CATEGORIES, EVIDENCE_LEVELS, DECISION_STATES, REPORT_PRIORITIES, REPORT_SECTIONS, isGeometry, parseRadiographQc, parseToothCandidateSet, parseFindingCandidateSet, parseRadiographReport, parseRadiographOutput, parseDecisionPayload, hasForbiddenClaim, isFdi };
})();

// ── _shared/radiograph-provider.ts ──
const { SIMULATED_MODEL, SimulatedQcProvider, simulatedStudyClass, simulateQc, parseProviderHosts, isAllowedProviderUrl, HttpRadiographProvider, HttpQcProvider, HttpDentalXrayProvider, SIMULATED_DENTAL_MODEL, simulatedToothLayout, simulateTeeth, simulateFindings, SimulatedDentalXrayProvider, createDentalProvider, createQcProvider } = (() => {
// Adaptador de proveedor para el control de calidad radiográfico (plan §7). La UI nunca habla con
// un proveedor: el núcleo recibe un RadiographQcProvider y valida su respuesta con el contrato.
// Reglas del adaptador: credenciales ocultas, timeout y tamaño impuestos, sin redirecciones,
// salida cruda que el núcleo valida (falla cerrado), versión exacta del modelo, y un proveedor
// simulado determinista para pruebas y pilotos sin motor real.




const SIMULATED_MODEL: ModelRef = { provider: 'simulated', name: 'smyl-sim-xray', version: '0.1.0' };

// Determinista a partir de dimensiones, orientación, peso por píxel y pistas de prueba. Nunca emite
// afirmaciones clínicas: sólo clase de estudio y banderas técnicas con explicación.
class SimulatedQcProvider implements RadiographQcProvider {
  readonly model = SIMULATED_MODEL;
  analyze(input: VerifiedRadiographSource, signal: AbortSignal): Promise<unknown> {
    if (input.hints.includes('malformed')) return Promise.resolve({ schema: 1, studyClass: { value: 'panoramic' } });
    if (input.hints.includes('hang')) return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('abort', 'AbortError'))));
    if (input.hints.includes('crash')) return Promise.reject(new Error('simulated provider failure'));
    return Promise.resolve(simulateQc(input));
  }
}

// Clase de estudio simulada a partir de la relación de aspecto (misma regla en QC y localización).
function simulatedStudyClass(input: VerifiedRadiographSource): 'panoramic' | 'bitewing' | 'periapical' | 'unknown' {
  const ratio = input.width / input.height;
  return ratio >= 1.8 ? 'panoramic' : ratio >= 1.15 && input.width <= 1600 ? 'bitewing' : ratio < 1.15 ? 'periapical' : 'unknown';
}

function simulateQc(input: VerifiedRadiographSource): RadiographQcResultV1 {
  const derived = simulatedStudyClass(input);
  const declared = input.studyTypeDeclared;
  const agrees = declared === derived || declared === 'unknown';
  const studyClass: RadiographQcResultV1['studyClass'] = agrees
    ? { value: derived, probability: 0.9, alternatives: [] }
    : { value: derived, probability: 0.6, alternatives: [{ value: declared as RadiographQcResultV1['studyClass']['value'], probability: 0.3 }] };
  const flags: RadiographQcResultV1['quality']['flags'] = [];
  if (input.orientation !== 1 && input.orientation !== 0) flags.push({ code: 'orientation_suspect', severity: 'high', region: null, explanation: 'La orientación EXIF no es la normal; revisar lado y sentido antes de interpretar.' });
  const bytesPerPixel = input.bytes.length / (input.width * input.height);
  if (input.mimeType === 'image/jpeg' && bytesPerPixel < 0.08) flags.push({ code: 'compression_artifacts', severity: 'moderate', region: null, explanation: 'Compresión JPEG alta para el tamaño de la imagen; el detalle fino puede estar degradado.' });
  for (const hint of input.hints) {
    const [code, severity] = hint.split(':');
    if ((QC_FLAG_CODES as readonly string[]).includes(code) && !flags.some((f) => f.code === code)) {
      flags.push({ code: code as typeof QC_FLAG_CODES[number], severity: severity === 'high' || severity === 'low' ? severity : 'moderate', region: null, explanation: `Señal técnica simulada: ${code.replace(/_/g, ' ')}.` });
    }
  }
  const unusable = input.hints.includes('unusable');
  const high = flags.some((f) => f.severity === 'high');
  const status: RadiographQcResultV1['quality']['status'] = unusable ? 'unusable' : high || flags.length >= 2 ? 'limited' : 'usable';
  const fineBlocked = status === 'limited' && flags.some((f) => ['motion_blur', 'anterior_blur', 'compression_artifacts', 'orientation_suspect'].includes(f.code));
  const applicable = status === 'unusable' ? [] : fineBlocked ? ['tooth_localization'] : [...ANALYSES];
  const blocked = (ANALYSES as readonly string[]).filter((a) => !applicable.includes(a)).map((code) => ({
    code: code as typeof ANALYSES[number],
    reason: status === 'unusable' ? 'La imagen no es utilizable para análisis asistido.' : 'Las señales técnicas detectadas impiden evaluar señales finas.',
  }));
  return { schema: 1, studyClass, quality: { status, flags }, applicableAnalyses: applicable as RadiographQcResultV1['applicableAnalyses'], blockedAnalyses: blocked, model: { ...SIMULATED_MODEL } };
}


// Lista EXACTA de hosts (no sufijos): el proveedor de IA nunca hereda el comodín .supabase.co ni subdominios.
function parseProviderHosts(raw: string | null | undefined): string[] {
  return Array.from(new Set(String(raw || '').split(',').map((s) => s.trim().toLowerCase()).filter((s) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s))));
}
function isAllowedProviderUrl(raw: unknown, hosts: string[]): boolean {
  if (typeof raw !== 'string' || raw.length > 2048) return false;
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return false;
  const host = u.hostname.toLowerCase();
  if (!host.includes('.') || host.includes(':') || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) return false;
  return hosts.includes(host);
}


// Adaptador HTTP genérico: https permitido, sin redirecciones, tope de respuesta, salida cruda.
// El tipo de análisis viaja en los metadatos; cada proveedor real necesitará su propio mapeo.
class HttpRadiographProvider {
  readonly model: ModelRef;
  private readonly cfg: HttpQcProviderConfig;
  constructor(cfg: HttpQcProviderConfig) {
    if (!isAllowedProviderUrl(cfg.url, cfg.allowedHosts)) throw new Error('URL del proveedor no permitida.');
    this.cfg = cfg;
    this.model = { ...cfg.model };
  }
  async request(kind: AnalysisKind, input: VerifiedRadiographSource, signal: AbortSignal): Promise<unknown> {
    const body = new FormData();
    body.set('metadata', JSON.stringify({ kind, sourceId: input.sourceId, sha256: input.sha256, mimeType: input.mimeType, width: input.width, height: input.height, studyTypeDeclared: input.studyTypeDeclared, model: this.model }));
    body.set('image', new Blob([input.bytes], { type: input.mimeType }), 'radiograph');
    const res = await fetch(this.cfg.url, { method: 'POST', headers: { authorization: `Bearer ${this.cfg.apiKey}` }, body, redirect: 'error', signal });
    if (!res.ok) throw new Error(`provider_http_${res.status}`);
    const declared = Number(res.headers.get('content-length') || 0);
    if (declared > this.cfg.maxResponseBytes) throw new Error('provider_response_too_large');
    // Lectura por flujo con tope: un proveedor que no declara longitud no puede llenar la memoria.
    const reader = res.body?.getReader();
    if (!reader) throw new Error('provider_empty_response');
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > this.cfg.maxResponseBytes) { await reader.cancel().catch(() => undefined); throw new Error('provider_response_too_large'); }
      chunks.push(value);
    }
    const all = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) { all.set(c, offset); offset += c.byteLength; }
    return JSON.parse(new TextDecoder().decode(all));
  }
}

class HttpQcProvider extends HttpRadiographProvider implements RadiographQcProvider {
  analyze(input: VerifiedRadiographSource, signal: AbortSignal): Promise<unknown> { return this.request('qc', input, signal); }
}

// ---------------------------------------------------------------------------------------------
// Etapa 3: localización dental y señales candidatas (plan §7, DentalXrayProvider).
// ---------------------------------------------------------------------------------------------

class HttpDentalXrayProvider extends HttpRadiographProvider implements DentalXrayProvider {
  localizeTeeth(input: VerifiedRadiographSource, signal: AbortSignal): Promise<unknown> { return this.request('tooth_localization', input, signal); }
  analyzeCandidates(input: VerifiedRadiographSource, signal: AbortSignal): Promise<unknown> { return this.request('finding_candidates', input, signal); }
}

const SIMULATED_DENTAL_MODEL: ModelRef = { provider: 'simulated', name: 'smyl-sim-dental', version: '0.1.0' };
const UPPER_FDI = ['18','17','16','15','14','13','12','11','21','22','23','24','25','26','27','28'];
const LOWER_FDI = ['48','47','46','45','44','43','42','41','31','32','33','34','35','36','37','38'];
const THIRD_MOLARS = new Set(['18','28','38','48']);
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const box = (x0: number, y0: number, x1: number, y1: number): ToothCandidateSetV1['candidates'][number]['geometry'] =>
  ({ kind: 'polygon', coordinateSpace: 'source-normalized', points: [[r3(x0), r3(y0)], [r3(x1), r3(y0)], [r3(x1), r3(y1)], [r3(x0), r3(y1)]] });

// Geometrías deterministas por clase de estudio. Un diente "missing:<fdi>" simplemente no se
// emite (el modelo no lo ve): nunca se produce una afirmación de ausencia.
function simulatedToothLayout(input: VerifiedRadiographSource): { fdi: string; geometry: ToothCandidateSetV1['candidates'][number]['geometry']; anterior: boolean }[] {
  const cls = simulatedStudyClass(input);
  const row = (list: string[], y0: number, y1: number, x0: number, span: number) =>
    list.map((fdi, i) => ({ fdi, geometry: box(x0 + i * (span / list.length), y0, x0 + (i + 0.92) * (span / list.length), y1), anterior: ['3','2','1'].includes(fdi[1]) }));
  if (cls === 'panoramic') return [...row(UPPER_FDI, 0.30, 0.48, 0.08, 0.84), ...row(LOWER_FDI, 0.52, 0.70, 0.08, 0.84)];
  if (cls === 'bitewing') return [...row(['17','16','15','14'], 0.12, 0.48, 0.10, 0.80), ...row(['47','46','45','44'], 0.52, 0.88, 0.10, 0.80)];
  if (cls === 'periapical') return row(['37','36','35'], 0.25, 0.80, 0.12, 0.76);
  return [];
}

const hintArg = (hints: string[], key: string): string[] => hints.filter((h) => h.startsWith(key + ':')).map((h) => h.slice(key.length + 1));

function simulateTeeth(input: VerifiedRadiographSource): ToothCandidateSetV1 {
  const missing = new Set(hintArg(input.hints, 'missing'));
  const uncertain = new Set(hintArg(input.hints, 'uncertain'));
  const candidates = simulatedToothLayout(input).filter((t) => !missing.has(t.fdi)).map((t) => {
    const neighbour = String(Number(t.fdi) + (Number(t.fdi) % 10 === 8 ? -1 : 1));
    const unsure = uncertain.has(t.fdi);
    return {
      candidateId: `t-${t.fdi}`,
      fdiCandidate: t.fdi,
      fdiProbability: unsure ? 0.55 : t.anterior ? 0.8 : 0.92,
      geometry: t.geometry,
      visibility: (THIRD_MOLARS.has(t.fdi) ? 'partial' : 'complete') as 'partial' | 'complete',
      alternatives: unsure ? [{ fdi: neighbour, probability: 0.35 }] : t.anterior ? [{ fdi: neighbour, probability: 0.12 }] : [],
    };
  });
  return { schema: 1, sourceId: input.sourceId, model: { ...SIMULATED_DENTAL_MODEL }, candidates };
}

// El modelo simulado NO inventa señales clínicas: sólo emite las que piden las pistas de prueba
// (`finding:<categoría>@<fdi>`), siempre como candidato con región y limitaciones.
function simulateFindings(input: VerifiedRadiographSource): FindingCandidateSetV1 {
  const layout = new Map(simulatedToothLayout(input).map((t) => [t.fdi, t.geometry]));
  const candidates: FindingCandidateSetV1['candidates'] = [];
  for (const spec of hintArg(input.hints, 'finding')) {
    const [category, fdi] = spec.split('@');
    if (!(FINDING_CATEGORIES as readonly string[]).includes(category)) continue;
    const geometry = (fdi && layout.get(fdi)) || box(0.4, 0.4, 0.6, 0.6);
    candidates.push({
      candidateId: `f-${category}-${fdi || 'na'}`,
      toothCandidate: fdi && layout.has(fdi) ? fdi : null,
      category: category as FindingCandidateSetV1['candidates'][number]['category'],
      label: category === 'apparently_missing' ? 'Pieza aparentemente no visible' : `Patrón compatible con ${category.replace(/_/g, ' ')} (candidato)`,
      confidence: 0.7,
      evidenceLevel: 'model_candidate',
      regions: [geometry],
      explanation: 'Señal visual simulada que requiere comprobación profesional.',
      limitations: ['Proveedor simulado: sin validación clínica.'],
    });
  }
  return { schema: 1, sourceId: input.sourceId, model: { ...SIMULATED_DENTAL_MODEL }, candidates };
}

class SimulatedDentalXrayProvider implements DentalXrayProvider {
  readonly model = SIMULATED_DENTAL_MODEL;
  localizeTeeth(input: VerifiedRadiographSource, signal: AbortSignal): Promise<unknown> {
    if (input.hints.includes('malformed')) return Promise.resolve({ schema: 1, sourceId: input.sourceId, candidates: [{ candidateId: 'x' }] });
    if (input.hints.includes('hang')) return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('abort', 'AbortError'))));
    return Promise.resolve(simulateTeeth(input));
  }
  analyzeCandidates(input: VerifiedRadiographSource): Promise<unknown> {
    if (input.hints.includes('malformed')) return Promise.resolve({ schema: 1, sourceId: input.sourceId, candidates: [{ candidateId: 'x' }] });
    return Promise.resolve(simulateFindings(input));
  }
}

// Un proveedor simulado genera geometría sintética: sólo se instancia con RADIOGRAPH_ALLOW_SIMULATED=1 (demostración).
const simulatedAllowed = (env: ProviderEnv): boolean => env.RADIOGRAPH_ALLOW_SIMULATED === '1';

function createDentalProvider(env: ProviderEnv): DentalXrayProvider | null {
  const kind = (env.RADIOGRAPH_DENTAL_PROVIDER || '').trim();
  if (kind === 'simulated') return simulatedAllowed(env) ? new SimulatedDentalXrayProvider() : null;
  if (kind !== 'http') return null;
  const url = env.RADIOGRAPH_DENTAL_URL || '', apiKey = env.RADIOGRAPH_DENTAL_API_KEY || '';
  const model = { provider: env.RADIOGRAPH_DENTAL_PROVIDER_NAME || '', name: env.RADIOGRAPH_DENTAL_MODEL_NAME || '', version: env.RADIOGRAPH_DENTAL_MODEL_VERSION || '' };
  if (!url || !apiKey || !model.provider || !model.name || !model.version) return null;
  try { return new HttpDentalXrayProvider({ url, apiKey, model, timeoutMs: 0, maxResponseBytes: 262_144, allowedHosts: parseProviderHosts(env.RADIOGRAPH_PROVIDER_HOSTS) }); } catch { return null; }
}


// Falla cerrado: sin RADIOGRAPH_QC_PROVIDER no hay motor. Las credenciales sólo viven en env.
function createQcProvider(env: ProviderEnv): RadiographQcProvider | null {
  const kind = (env.RADIOGRAPH_QC_PROVIDER || '').trim();
  if (kind === 'simulated') return simulatedAllowed(env) ? new SimulatedQcProvider() : null;
  if (kind !== 'http') return null;
  const url = env.RADIOGRAPH_QC_URL || '', apiKey = env.RADIOGRAPH_QC_API_KEY || '';
  const model = { provider: env.RADIOGRAPH_QC_PROVIDER_NAME || '', name: env.RADIOGRAPH_QC_MODEL_NAME || '', version: env.RADIOGRAPH_QC_MODEL_VERSION || '' };
  if (!url || !apiKey || !model.provider || !model.name || !model.version) return null;
  try { return new HttpQcProvider({ url, apiKey, model, timeoutMs: 0, maxResponseBytes: 262_144, allowedHosts: parseProviderHosts(env.RADIOGRAPH_PROVIDER_HOSTS) }); } catch { return null; }
}

return { SIMULATED_MODEL, SimulatedQcProvider, simulatedStudyClass, simulateQc, parseProviderHosts, isAllowedProviderUrl, HttpRadiographProvider, HttpQcProvider, HttpDentalXrayProvider, SIMULATED_DENTAL_MODEL, simulatedToothLayout, simulateTeeth, simulateFindings, SimulatedDentalXrayProvider, createDentalProvider, createQcProvider };
})();

// ── _shared/radiograph-image.ts ──
const { detectRadiographMime, probeRadiograph, sha256Hex } = (() => {
// Inspección de una radiografía 2D sin decodificarla: tipo real por firma binaria, dimensiones
// desde la cabecera (PNG IHDR / JPEG SOFn) y orientación EXIF. No usa librerías ni Deno: se
// ejecuta igual en pruebas de Node. Las "pistas" (chunk PNG tEXt `smyl.sim`) sólo las lee el
// proveedor simulado; un proveedor real las ignora.


const td = new TextDecoder();
const u16 = (b: Uint8Array, i: number, le: boolean) => (le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1]);
const u32 = (b: Uint8Array, i: number, le: boolean) =>
  le ? (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0 : ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;

function detectRadiographMime(b: Uint8Array): 'image/jpeg' | 'image/png' | null {
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff && b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9) return 'image/jpeg';
  if (b.length >= 20 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a
    && td.decode(b.slice(-8, -4)) === 'IEND') return 'image/png';
  return null;
}

const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b: Uint8Array, from: number, to: number): number {
  let c = 0xffffffff;
  for (let i = from; i < to; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const MAX_HINTS = 8, MAX_HINT_LENGTH = 48;
const bad = (mime: 'image/jpeg' | 'image/png', reason: string): ImageProbe => ({ mime, width: null, height: null, orientation: 0, hints: [], reason });

function probePng(b: Uint8Array): ImageProbe {
  const hints: string[] = [];
  let width: number | null = null, height: number | null = null;
  let i = 8, first = true, ended = false;
  while (i + 12 <= b.length) {
    const len = u32(b, i, false);
    const type = td.decode(b.slice(i + 4, i + 8));
    const start = i + 8;
    if (start + len + 4 > b.length) return bad('image/png', 'La estructura PNG está truncada.');
    if (first && (type !== 'IHDR' || len !== 13)) return bad('image/png', 'El primer bloque PNG debe ser un IHDR válido.');
    if (type === 'IHDR') {
      if (!first) return bad('image/png', 'El PNG tiene más de una cabecera.');
      if (crc32(b, i + 4, start + len) !== u32(b, start + len, false)) return bad('image/png', 'La cabecera PNG está dañada.');
      width = u32(b, start, false); height = u32(b, start + 4, false);
    }
    first = false;
    if (type === 'tEXt') {
      const text = td.decode(b.slice(start, start + len));
      const sep = text.indexOf('\0');
      if (sep > 0 && text.slice(0, sep) === 'smyl.sim') hints.push(...text.slice(sep + 1).split(',').map((h) => h.trim()).filter((h) => h && h.length <= MAX_HINT_LENGTH).slice(0, MAX_HINTS));
    }
    if (type === 'IEND') { ended = true; break; }
    i = start + len + 4; // + CRC
  }
  if (!ended) return bad('image/png', 'El PNG no termina correctamente.');
  if (width === null || height === null || width < 1 || height < 1) return bad('image/png', 'La cabecera PNG no declara dimensiones.');
  return { mime: 'image/png', width, height, orientation: 1, hints: hints.slice(0, MAX_HINTS), reason: null };
}

function exifOrientation(app1: Uint8Array): number {
  // app1 empieza en "Exif\0\0" seguido de la cabecera TIFF.
  if (app1.length < 14 || td.decode(app1.slice(0, 4)) !== 'Exif') return 0;
  const t = app1.slice(6);
  const le = t[0] === 0x49 && t[1] === 0x49;
  if (!le && !(t[0] === 0x4d && t[1] === 0x4d)) return 0;
  if (u16(t, 2, le) !== 0x2a) return 0;
  const ifd = u32(t, 4, le);
  if (ifd + 2 > t.length) return 0;
  const n = u16(t, ifd, le);
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > t.length) break;
    if (u16(t, e, le) === 0x0112) { const v = u16(t, e + 8, le); return v >= 1 && v <= 8 ? v : 0; }
  }
  return 1;
}

function probeJpeg(b: Uint8Array): ImageProbe {
  let width: number | null = null, height: number | null = null, orientation = 1;
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const marker = b[i + 1];
    if (marker === 0xff) { i++; continue; } // bytes de relleno 0xFF antes de un marcador
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    if (marker === 0xd9 || marker === 0xda) break; // EOI o inicio de scan: ya no hay cabeceras
    const len = u16(b, i + 2, false);
    if (len < 2 || i + 2 + len > b.length) break;
    const seg = b.slice(i + 4, i + 2 + len);
    if (marker === 0xe1) { const o = exifOrientation(seg); if (o) orientation = o; }
    if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
      if (width !== null) return bad('image/jpeg', 'El JPEG declara más de un cuadro.');
      if (seg.length >= 5) { height = u16(seg, 1, false); width = u16(seg, 3, false); }
    }
    i += 2 + len;
  }
  if (width === null || height === null || width < 1 || height < 1) return bad('image/jpeg', 'La cabecera JPEG no declara dimensiones.');
  return { mime: 'image/jpeg', width, height, orientation, hints: [], reason: null };
}

function probeRadiograph(bytes: Uint8Array): ImageProbe {
  const mime = detectRadiographMime(bytes);
  if (mime === 'image/png') return probePng(bytes);
  if (mime === 'image/jpeg') return probeJpeg(bytes);
  return { mime: null, width: null, height: null, orientation: 0, hints: [], reason: 'El formato real no está permitido.' };
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest).map((x) => x.toString(16).padStart(2, '0')).join('');
}

return { detectRadiographMime, probeRadiograph, sha256Hex };
})();

// ── _shared/radiograph-qc-core.ts ──
const { runRadiographQc, runRadiographAnalysis } = (() => {
// Núcleo de las Edge Functions radiograph-qc y radiograph-analyze, sin Deno ni Supabase: recibe dependencias y devuelve
// {status, body}. Así se prueba cada escenario (tipo falso, hash distinto, respuesta incompleta,
// timeout, duplicado) de forma determinista en Node.
//
// Orden obligatorio: (1) la solicitud se registra en la base con la sesión del usuario — el RPC
// verifica tenant, permiso, alcance del paciente, bandera y motor activo, y es idempotente —;
// (2) sólo entonces se usa service_role para leer la fuente y descargar el archivo por su ruta
// conocida; (3) se verifica hash, MIME real, tamaño y dimensiones; (4) se llama al proveedor con
// timeout; (5) la respuesta se valida con el contrato y se guarda completa e inmutable.
// Un timeout incierto cierra la ejecución como `unconfirmed` y NO reintenta.



const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const MAX_BYTES = 20 * 1024 * 1024;
const MIN_DIM = 64, MAX_DIM = 12000, MAX_PIXELS = 50_000_000;
const MAX_OUTPUT_BYTES = 250_000, MAX_CANDIDATE_BYTES = 15_000;
// Surrogate suelto: JSON.stringify lo escapa pero PostgreSQL rechaza el \ud800 aislado al convertir a jsonb.
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const utf8Bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;
// JSON.stringify escapa el surrogate suelto (lo hace "válido"), así que se busca en las cadenas reales, claves incluidas.
function hasLoneSurrogate(v: unknown): boolean {
  if (typeof v === 'string') return LONE_SURROGATE.test(v);
  if (Array.isArray(v)) return v.some(hasLoneSurrogate);
  if (v && typeof v === 'object') return Object.entries(v as Record<string, unknown>).some(([k, x]) => LONE_SURROGATE.test(k) || hasLoneSurrogate(x));
  return false;
}

function publicRun(run: AiRunRow) {
  return { id: run.id, sourceId: run.source_id, kind: run.kind, status: run.status, engine: run.engine, contractVersion: run.contract_version, output: run.output, failureCode: run.failure_code };
}

function dbStatus(code: string | undefined): number {
  if (code === '42501') return 403;
  if (code === '23514' || code === 'PT409' || code === '23505') return 409;
  if (code === '22023') return 400;
  return 500;
}
// Sólo mensajes escritos por nuestras funciones SQL llegan al navegador; cualquier otro error de la base es genérico.
const dbMessage = (error: { code?: string; message: string } | null, fallback: string): string =>
  error && ['42501', '23514', 'PT409', '22023'].includes(error.code || '') ? error.message : fallback;

class ProviderTimeout extends Error {}

interface Engine { model: ModelRef; call(input: VerifiedRadiographSource, signal: AbortSignal): Promise<unknown>; parse(raw: unknown): { model: ModelRef; sourceId?: string } & Record<string, unknown> }

function selectEngine(kind: AnalysisKind, deps: QcDeps): Engine | null {
  if (kind === 'qc') return deps.provider ? { model: deps.provider.model, call: (i, s) => deps.provider!.analyze(i, s), parse: parseRadiographQc } : null;
  const d = deps.dentalProvider;
  if (!d) return null;
  if (kind === 'tooth_localization') return { model: d.model, call: (i, s) => d.localizeTeeth(i, s), parse: parseToothCandidateSet };
  if (kind === 'finding_candidates') return { model: d.model, call: (i, s) => d.analyzeCandidates(i, s), parse: parseFindingCandidateSet };
  return null;
}

function runRadiographQc(rawBody: unknown, deps: QcDeps): Promise<QcReply> { return runRadiographAnalysis('qc', rawBody, deps); }

async function runRadiographAnalysis(kind: AnalysisKind, rawBody: unknown, deps: QcDeps): Promise<QcReply> {
  const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as Record<string, unknown>;
  const sourceId = typeof body.sourceId === 'string' ? body.sourceId.toLowerCase() : '';
  if (!UUID.test(sourceId)) return { status: 400, body: { error: 'Indica la fuente radiográfica.' } };
  if (!['qc', 'tooth_localization', 'finding_candidates'].includes(kind)) return { status: 400, body: { error: 'Tipo de análisis desconocido.' } };
  const engine = selectEngine(kind, deps);
  if (!engine) return { status: 503, body: { error: 'Este análisis radiográfico no está configurado en el servidor.', code: 'disabled' } };

  const requested = await deps.requestRun(sourceId, kind, body.acknowledgeUnconfirmed === true);
  if (requested.error || !requested.data) {
    deps.log({ event: 'run_request_rejected', kind, sourceId, code: requested.error?.code || '' });
    return { status: dbStatus(requested.error?.code), body: { error: dbMessage(requested.error, 'No se pudo registrar la solicitud.'), code: requested.error?.code || '' } };
  }
  const run = requested.data;
  if (run.kind !== kind) return { status: 409, body: { error: 'La ejecución registrada no corresponde a este análisis.', code: 'kind_mismatch' } };
  if (run.status === 'completed') {
    deps.log({ event: 'run_reused', kind, runId: run.id, sourceId });
    return { status: 200, body: { run: publicRun(run), reused: true } };
  }
  if (run.status !== 'requested') return { status: 409, body: { error: 'La ejecución no está en un estado que permita continuar.', code: run.status } };

  // Reclamo atómico: si otra invocación ya envió (o está enviando) esta ejecución, esta no vuelve a enviar nada.
  const claimed = await deps.claimRun(run.id);
  if (claimed.error || !claimed.data) {
    deps.log({ event: 'run_claim_rejected', kind, runId: run.id, sourceId, code: claimed.error?.code || '' });
    if (claimed.error?.code === 'PT409') return { status: 409, body: { error: 'Esta imagen ya se está analizando; espera el resultado.', code: 'in_progress', run: { id: run.id, status: run.status } } };
    return { status: dbStatus(claimed.error?.code), body: { error: dbMessage(claimed.error, 'No se pudo iniciar el análisis.'), code: claimed.error?.code || '' } };
  }

  let sent = false;
  const close = async (status: number, failureCode: string, error: string, runStatus: 'failed' | 'unconfirmed' = 'failed') => {
    let closed: DbResult<AiRunRow> = { data: null, error: { message: 'not_closed' } };
    try { closed = await deps.completeRun(run.id, runStatus, null, failureCode); } catch { /* se registra abajo; la ejecución caduca sola como "sin confirmar" */ }
    deps.log({ event: 'run_closed', kind, runId: run.id, sourceId, status: runStatus, code: failureCode, persisted: !closed.error });
    return { status, body: { error, code: failureCode, run: closed.data ? publicRun(closed.data) : { id: run.id, status: runStatus, failureCode } } };
  };
  const timeoutReply = () => close(504, 'timeout', 'El motor no respondió a tiempo; la ejecución quedó sin confirmar y no se reintenta sola.', 'unconfirmed');

  try {
    const source = await deps.loadSource(run.source_id);
    if (!source || source.tenant_id !== run.tenant_id || source.patient_id !== run.patient_id) return await close(422, 'source_invalid', 'La fuente radiográfica no está disponible.');
    if (source.bucket !== 'smyl-radiographs' || source.size_bytes > MAX_BYTES) return await close(422, 'size_limit', 'El archivo excede el tamaño permitido.');
    // La ruta debe seguir el prefijo tenant/paciente: ni una fuente mal registrada puede apuntar al archivo de otra persona.
    if (!source.storage_path.startsWith(`${source.tenant_id}/${source.patient_id}/`) || source.storage_path.split('/').some((part) => part === '..' || part === '.')) {
      return await close(422, 'source_invalid', 'La ruta del archivo no pertenece a este paciente.');
    }
    const bytes = await deps.download(source.bucket, source.storage_path);
    if (!bytes) return await close(422, 'source_invalid', 'No se encontró el archivo privado.');
    if (bytes.length !== source.size_bytes || bytes.length > MAX_BYTES) return await close(422, 'source_invalid', 'El tamaño real no coincide con la fuente.');
    if ((await sha256Hex(bytes)) !== source.sha256) return await close(422, 'source_invalid', 'La huella del archivo no coincide con la fuente.');
    const probe = probeRadiograph(bytes);
    if (probe.mime !== source.mime_type) return await close(422, 'source_invalid', 'El tipo real del archivo no coincide con la fuente.');
    if (probe.reason || probe.width === null || probe.height === null) return await close(422, 'source_invalid', probe.reason || 'La imagen no declara dimensiones.');
    if (probe.width < MIN_DIM || probe.height < MIN_DIM || probe.width > MAX_DIM || probe.height > MAX_DIM || probe.width * probe.height > MAX_PIXELS) {
      return await close(422, 'source_invalid', 'Las dimensiones de la imagen están fuera de rango.');
    }
    // La identidad del motor se comprueba ANTES de enviar la imagen: si cambió el motor activo, no sale nada.
    const reg = run.engine, cfg = engine.model;
    if (reg.provider !== cfg.provider || reg.name !== cfg.name || reg.version !== cfg.version) {
      return await close(503, 'disabled', 'El motor configurado no coincide con el motor registrado para esta ejecución.');
    }

    const verified: VerifiedRadiographSource = {
      sourceId: source.id, sha256: source.sha256, mimeType: probe.mime, width: probe.width, height: probe.height,
      orientation: probe.orientation, studyTypeDeclared: source.study_type_declared, bytes, hints: probe.hints,
    };
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new ProviderTimeout()); }, deps.timeoutMs); });
    let raw: unknown;
    sent = true; // desde aquí el proveedor pudo recibir la imagen
    try {
      const call = engine.call(verified, controller.signal);
      call.catch(() => undefined); // si pierde la carrera, su rechazo tardío no debe quedar sin atender
      raw = await Promise.race([call, deadline]);
    } catch (error) {
      clearTimeout(timer);
      if (error instanceof ProviderTimeout || controller.signal.aborted) return await timeoutReply();
      const message = error instanceof Error ? error.message : '';
      const http = /^provider_http_(\d{3})$/.exec(message);
      deps.log({ event: 'run_provider_error', kind, runId: run.id, sourceId, code: http ? `http_${http[1]}` : 'network' });
      // Un rechazo 4xx definitivo (salvo 408) prueba que el proveedor no procesó nada; el resto es incierto.
      if (http && Number(http[1]) >= 400 && Number(http[1]) < 500 && http[1] !== '408') return await close(502, 'provider_error', 'El motor devolvió un error.');
      return await close(502, 'provider_error', 'El motor no confirmó el resultado; la ejecución quedó sin confirmar y no se reintenta sola.', 'unconfirmed');
    }
    clearTimeout(timer);
    if (controller.signal.aborted) return await timeoutReply();

    let output: ReturnType<Engine['parse']>;
    try { output = engine.parse(raw); } catch (error) {
      deps.log({ event: 'run_invalid_output', kind, runId: run.id, sourceId, code: error instanceof Error ? 'contract' : 'unknown' });
      return await close(502, 'invalid_output', 'La respuesta del motor no cumple el contrato.');
    }
    if (kind !== 'qc' && output.sourceId !== source.id) return await close(502, 'invalid_output', 'La respuesta no corresponde a la fuente.');
    const m = output.model;
    if (m.provider !== reg.provider || m.name !== reg.name || m.version !== reg.version) return await close(502, 'invalid_output', 'La respuesta no identifica el motor registrado.');
    // La base guarda jsonb con topes en bytes UTF-8: se comprueban aquí para no perder un resultado ya pagado.
    if (hasLoneSurrogate(output)) return await close(502, 'invalid_output', 'La respuesta contiene texto no válido.');
    if (utf8Bytes(output) > MAX_OUTPUT_BYTES || (kind !== 'qc' && (output.candidates as unknown[]).some((c) => utf8Bytes(c) > MAX_CANDIDATE_BYTES))) {
      return await close(502, 'invalid_output', 'La respuesta del motor excede el tamaño permitido.');
    }
    const closed = await deps.completeRun(run.id, 'completed', output, '');
    if (closed.error || !closed.data) {
      deps.log({ event: 'run_persist_failed', kind, runId: run.id, sourceId, code: closed.error?.code || '' });
      // La respuesta ya existe pero no se guardó: se intenta cerrar como "sin confirmar" para no dejarla abierta.
      return await close(dbStatus(closed.error?.code), 'invalid_output', dbMessage(closed.error, 'No se pudo guardar el resultado.'), closed.error?.code === '22023' ? 'failed' : 'unconfirmed');
    }
    const summary = kind === 'qc'
      ? { quality: String((output.quality as { status: string }).status), studyClass: String((output.studyClass as { value: string }).value) }
      : { candidates: (output.candidates as unknown[]).length };
    deps.log({ event: 'run_completed', kind, runId: run.id, sourceId, ...summary });
    return { status: 200, body: { run: publicRun(closed.data), reused: false } };
  } catch (error) {
    // Cualquier fallo inesperado después del reclamo cierra la ejecución: nunca queda "solicitada" para siempre.
    deps.log({ event: 'run_unexpected', kind, runId: run.id, sourceId, sent, code: error instanceof Error ? error.name : 'unknown' });
    return sent
      ? await close(500, 'provider_error', 'El análisis se interrumpió; la ejecución quedó sin confirmar y no se reintenta sola.', 'unconfirmed')
      : await close(500, 'provider_error', 'No se pudo completar el análisis.');
  }
}

return { runRadiographQc, runRadiographAnalysis };
})();

// ── radiograph-analyze/index.ts ──
// Localización dental y señales candidatas sobre una radiografía 2D (plan Etapa 3). Dedicada:
// NO reutiliza segment-teeth (fotografías). Body: { sourceId, kind: 'tooth_localization' |
// 'finding_candidates' }. La base exige QC previo aplicable, bandera tooth_ai_v1, permiso y
// alcance con la sesión del usuario; service_role sólo después, por la ruta conocida.
// Logs: ids y códigos únicamente; nunca imagen, base64, salida del motor ni datos clínicos.

const SB_URL = Deno.env.get('SUPABASE_URL') || Deno.env.get('SB_URL') || '';
const SB_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SB_SERVICE_ROLE_KEY') || '';
const SB_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') || Deno.env.get('SB_ANON_KEY') || '';
const configuredTimeout = Number(Deno.env.get('RADIOGRAPH_DENTAL_TIMEOUT_MS'));
// Siempre finito: un valor ausente o mal escrito usa el predeterminado en vez de producir NaN (sin timeout).
const PROVIDER_TIMEOUT_MS = Math.min(Math.max(Number.isFinite(configuredTimeout) && configuredTimeout > 0 ? configuredTimeout : 60000, 5000), 120000);
const MAX_BODY_BYTES = 4096;
// service_role se crea dentro del manejador: un fallo de configuración se responde, no tumba el módulo.
const adminClient = () => createClient(SB_URL, SB_SERVICE_ROLE_KEY);
const dentalProvider = createDentalProvider(
  { RADIOGRAPH_DENTAL_PROVIDER: Deno.env.get('RADIOGRAPH_DENTAL_PROVIDER'), RADIOGRAPH_DENTAL_URL: Deno.env.get('RADIOGRAPH_DENTAL_URL'), RADIOGRAPH_DENTAL_API_KEY: Deno.env.get('RADIOGRAPH_DENTAL_API_KEY'),
    RADIOGRAPH_DENTAL_PROVIDER_NAME: Deno.env.get('RADIOGRAPH_DENTAL_PROVIDER_NAME'), RADIOGRAPH_DENTAL_MODEL_NAME: Deno.env.get('RADIOGRAPH_DENTAL_MODEL_NAME'),
    RADIOGRAPH_DENTAL_MODEL_VERSION: Deno.env.get('RADIOGRAPH_DENTAL_MODEL_VERSION'), RADIOGRAPH_PROVIDER_HOSTS: Deno.env.get('RADIOGRAPH_PROVIDER_HOSTS'), RADIOGRAPH_ALLOW_SIMULATED: Deno.env.get('RADIOGRAPH_ALLOW_SIMULATED') },
);

Deno.serve(async (req: Request) => {
  const CORS = makeCors(req);
  const reply = (status: number, body: Record<string, unknown>): Response =>
    new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Método no permitido.' });
  const auth = await requireUser(req, CORS);
  if (auth.response) return auth.response;
  let body: unknown;
  try {
    if (Number(req.headers.get('content-length') || 0) > MAX_BODY_BYTES) return reply(413, { error: 'Cuerpo demasiado grande.' });
    const text = await req.text();
    if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return reply(413, { error: 'Cuerpo demasiado grande.' });
    body = JSON.parse(text);
  } catch { return reply(400, { error: 'Cuerpo no válido.' }); }
  // Cliente con la sesión de la persona: el RPC aplica tenant, permiso, alcance, bandera y motor.
  const asUser = createClient(SB_URL, SB_ANON_KEY, { global: { headers: { Authorization: req.headers.get('Authorization') || '' } } });
  const kind = body && typeof body === 'object' ? String((body as Record<string, unknown>).kind || '') : '';
  if (kind !== 'tooth_localization' && kind !== 'finding_candidates') return reply(400, { error: 'Indica el análisis: tooth_localization o finding_candidates.' });
  try {
    const admin = adminClient();
    // El paciente puede haber negado la IA: se revisa ANTES de pedir la corrida y de mandar la imagen al motor externo.
    const rawSource = (body as Record<string, unknown>).sourceId;
    if (typeof rawSource === 'string' && /^[0-9a-f-]{36}$/i.test(rawSource)) {
      const { data: src } = await admin.from('smyl_radiograph_sources').select('tenant_id,patient_id').eq('id', rawSource).maybeSingle();
      if (src && src.tenant_id === auth.tenantId && src.patient_id) {
        const negada = respuestaIAnegada(await permisoIA(admin, src.tenant_id, src.patient_id));
        if (negada) return reply(negada.status, negada.body);
      }
    }
    const result = await runRadiographAnalysis(kind, body, {
      requestRun: async (sourceId, kind, acknowledgeUnconfirmed) => {
        const { data, error } = await asUser.rpc('smyl_radiograph_request_ai_run', { p_source_id: sourceId, p_kind: kind, p_acknowledge_unconfirmed: acknowledgeUnconfirmed });
        return { data: (data as AiRunRow) ?? null, error: error ? { code: error.code, message: error.message } : null };
      },
      claimRun: async (runId) => {
        const { data, error } = await admin.rpc('smyl_radiograph_claim_ai_run', { p_run_id: runId });
        return { data: (data as AiRunRow) ?? null, error: error ? { code: error.code, message: error.message } : null };
      },
      loadSource: async (sourceId) => {
        const { data } = await admin.from('smyl_radiograph_sources').select('id,tenant_id,patient_id,bucket,storage_path,sha256,mime_type,size_bytes,study_type_declared').eq('id', sourceId).maybeSingle();
        return (data as SourceRow) ?? null;
      },
      download: async (bucket, path) => {
        const downloaded = await admin.storage.from(bucket).download(path);
        if (downloaded.error || !downloaded.data) return null;
        return new Uint8Array(await downloaded.data.arrayBuffer());
      },
      completeRun: async (runId, status, output, failureCode) => {
        const { data, error } = await admin.rpc('smyl_radiograph_complete_ai_run', { p_run_id: runId, p_status: status, p_output: output, p_failure_code: failureCode, p_cost: {} });
        return { data: (data as AiRunRow) ?? null, error: error ? { code: error.code, message: error.message } : null };
      },
      provider: null,
      dentalProvider,
      timeoutMs: PROVIDER_TIMEOUT_MS,
      log: (event) => console.log(JSON.stringify({ fn: 'radiograph-analyze', actor: auth.user?.id, tenant: auth.tenantId, ...event })),
    });
    return reply(result.status, result.body);
  } catch (error) {
    
    return reply(500, { error: 'No se pudo completar el análisis radiográfico. Intenta de nuevo.' });
  }
});
