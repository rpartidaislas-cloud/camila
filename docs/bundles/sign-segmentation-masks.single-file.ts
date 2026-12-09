// ARCHIVO GENERADO por scripts/bundle-edge-function.mjs — no lo edites a mano.
// Es supabase/functions/sign-segmentation-masks/index.ts con sus archivos de _shared incluidos,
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

// ── sign-segmentation-masks/index.ts ──
// Renueva enlaces breves de máscaras dentales privadas al reabrir un caso.
const SB_URL=Deno.env.get('SUPABASE_URL')||Deno.env.get('SB_URL')||'';
const SERVICE=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||Deno.env.get('SB_SERVICE_ROLE_KEY')||'';
const admin=createClient(SB_URL,SERVICE);
const BUCKET='camila-masks';
function safeMasks(value: unknown,caseId: string): Array<Record<string,unknown>> {
  if(!value||typeof value!=='object')return [];
  const rows=Array.isArray((value as {masks?:unknown}).masks)?(value as {masks:unknown[]}).masks:[];
  return rows.filter((row):row is Record<string,unknown>=>{
    if(!row||typeof row!=='object')return false;
    const path=String((row as Record<string,unknown>).maskPath||'');
    return path.startsWith(caseId+'/')&&/^[0-9a-f-]{36}\/(mask|gum_mask)_\d+\.svg$/.test(path);
  }).slice(0,100);
}
async function renew(rows:Array<Record<string,unknown>>) {
  if(!rows.length)return rows;
  const paths=rows.map((row)=>String(row.maskPath));
  const signed=await admin.storage.from(BUCKET).createSignedUrls(paths,300);
  if(signed.error||!signed.data||signed.data.length!==rows.length)throw signed.error||new Error('Firma incompleta');
  return rows.map((row,index)=>({...row,maskUrl:signed.data[index].signedUrl}));
}

Deno.serve(async(req:Request)=>{
  const CORS=makeCors(req);
  const reply=(status:number,body:Record<string,unknown>)=>new Response(JSON.stringify(body),{status,headers:{...CORS,'Content-Type':'application/json','Cache-Control':'no-store'}});
  if(req.method==='OPTIONS')return new Response('ok',{headers:CORS});
  if(req.method!=='POST')return reply(405,{error:'Método no permitido.'});
  const auth=await requireUser(req,CORS);if(auth.response)return auth.response;
  const sinPermiso=await requirePermission(auth,CORS,'clinical.read');if(sinPermiso)return sinPermiso;
  try{
    const body=await req.json();const caseId=String(body?.case_id||'');
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(caseId))return reply(400,{error:'Caso no válido.'});
    const found=await admin.from('camila_casos').select('id,segmentacion,segmentacion_encia,paciente_id,user_id').eq('id',caseId).eq('tenant_id',auth.tenantId).maybeSingle();
    if(found.error)throw found.error;if(!found.data)return reply(404,{error:'Caso no disponible.'});
    // La llave de servicio se salta la RLS: el alcance del caso (paciente / sucursal) se comprueba aquí con la persona de la sesión.
    if(!await actorCanAccessCase(admin,auth.tenantId||'',auth.user?.id||'',found.data))return reply(404,{error:'Caso no disponible.'});
    const masks=await renew(safeMasks(found.data.segmentacion,caseId));
    const gumMasks=await renew(safeMasks(found.data.segmentacion_encia,caseId));
    return reply(200,{masks,gum_masks:gumMasks,expires_in:300});
  }catch(error){console.error('[sign-segmentation-masks]',error instanceof Error?error.message:'error desconocido');return reply(500,{error:'No se pudieron renovar las máscaras privadas.'});}
});
