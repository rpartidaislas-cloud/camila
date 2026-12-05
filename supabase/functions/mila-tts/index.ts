// Voz de MILA: convierte en audio (ElevenLabs) un texto que MILA ya va a decir. Solo con sesión; nunca guarda ni registra el texto.
// La clave de ElevenLabs vive solo aquí (secreto ELEVENLABS_API_KEY); el navegador jamás la ve. Si falla, el cliente usa la voz del navegador.
// Gasto acotado: el núcleo compartido (_shared/mila-tts-run.ts) anota cada petición ANTES de llamar al proveedor y aplica los topes; sin la migración de `mila_tts` NO habla (falla cerrada).
import { createClient } from "npm:@supabase/supabase-js@2";
import { requireUser } from "../_shared/auth.ts";
import { makeCors } from "../_shared/cors.ts";
import { permisoIA, respuestaIAnegada } from "../_shared/privacy.ts";
import { generarVoz } from "../_shared/mila-tts-run.ts";
import { limpiarTextoVoz, ajustesVoz, esUuid, nombresPropios, coincidePaciente } from "../_shared/mila-tts-core.mjs";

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
