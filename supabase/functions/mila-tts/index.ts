// Voz de MILA: convierte en audio (ElevenLabs) un texto que MILA ya va a decir. Solo con sesión; nunca guarda ni registra el texto.
// La clave de ElevenLabs vive solo aquí (secreto ELEVENLABS_API_KEY); el navegador jamás la ve. Si falla, el cliente usa la voz del navegador.
// Gasto acotado: cada petición se anota ANTES de llamar al proveedor (así las ráfagas en paralelo se ven entre sí) y se limita por ráfaga, por usuario y hora,
// por día (peticiones y caracteres) y por mes. Sin la migración de `mila_tts` la anotación falla y la función NO habla (falla cerrada para no gastar sin tope).
import { createClient } from "npm:@supabase/supabase-js@2";
import { requireUser } from "../_shared/auth.ts";
import { makeCors } from "../_shared/cors.ts";
import { permisoIA, respuestaIAnegada } from "../_shared/privacy.ts";
import { inicioDiaUTC, inicioMesUTC } from "../_shared/ai-quota.ts";
import { TTS_TIMEOUT_MS, limpiarTextoVoz, ajustesVoz, urlElevenLabs, cuerpoElevenLabs, topesTts, evaluarTopesTts, creditosTts, codigoProveedor, esUuid, nombresPropios, coincidePaciente } from "../_shared/mila-tts-core.mjs";

const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);
const CONSUMABLES_ENFORCED = (Deno.env.get("SMYL_CONSUMABLES_ENFORCED") || "false") === "true";
const MAX_BODY = 8_000;
const SIN_LIMITE = "stop_reason.is.null,stop_reason.neq.limit"; // las peticiones rechazadas por tope no cuentan contra el tope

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

  if (CONSUMABLES_ENFORCED) {
    const { data: wallet } = await admin.from("smyl_wallets").select("balance_units").eq("tenant_id", tenantId).eq("resource", "ai_credits").maybeSingle();
    if (!wallet || Number(wallet.balance_units) < creditosTts(texto.length)) return json(CORS, 402, { error: "No hay créditos de IA suficientes para la voz de MILA.", code: "tts_quota" });
  }

  // Se anota la petición ANTES de llamar al proveedor (outcome 'incomplete' = en curso). request_id lleva el usuario («u:<id>») para el tope por usuario;
  // input_tokens guarda los CARACTERES (no hay tokens); nunca se guarda el texto.
  const inicio = Date.now();
  const { data: fila, error: anotarError } = await admin.from("smyl_ai_usage_log").insert({ tenant_id: tenantId, feature: "mila_tts", model: ajustes.model.slice(0, 80), request_id: `u:${user.id}`.slice(0, 120), outcome: "incomplete", input_tokens: texto.length, stop_reason: "pending" }).select("id").single();
  if (anotarError || !fila) {
    console.error("[mila-tts] no se pudo anotar el uso (¿falta la migración 20261221100000?):", anotarError?.message || "sin fila");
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
    base().eq("request_id", `u:${user.id}`).gte("created_at", hace1h),
    base().eq("request_id", `u:${user.id}`).eq("outcome", "incomplete").gte("created_at", hace1min),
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
  const tope = evaluarTopesTts({ usuarioHora: usuarioHora.count || 0, rafaga: rafaga.count || 0, diario: dia.count || 0, diarioCaracteres: caracteresDia, mensual: mes.count || 0 }, topesTts(Deno.env));
  if (!tope.permitido) { await cerrar("error", "limit"); return json(CORS, 429, { error: tope.mensaje, code: "tts_quota" }); }

  const pedir = async (conIdioma: boolean) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TTS_TIMEOUT_MS);
    try {
      return await fetch(urlElevenLabs(ajustes), { method: "POST", signal: controller.signal, headers: { "xi-api-key": key, "content-type": "application/json", accept: "audio/mpeg" }, body: JSON.stringify(cuerpoElevenLabs(texto, ajustes, conIdioma)) });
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
});
