// Núcleo compartido de la voz de MILA (ElevenLabs): lo usan `mila-tts` (sesión de profesional) y `mila-interview` (celular vinculado por token).
// Quien llama ya autenticó y decide: clave de uso (a quién se le cuentan los topes), paciente a proteger y topes. Aquí se anota el uso ANTES de llamar al proveedor,
// se aplican los topes (falla cerrada) y se devuelve el audio. Nunca se guarda ni se registra el texto.
import { inicioDiaUTC, inicioMesUTC } from "./ai-quota.ts";
import { TTS_TIMEOUT_MS, ajustesVoz, urlElevenLabs, cuerpoElevenLabs, topesTts, evaluarTopesTts, creditosTts, codigoProveedor } from "./mila-tts-core.mjs";

const SIN_LIMITE = "stop_reason.is.null,stop_reason.neq.limit"; // las peticiones rechazadas por tope no cuentan contra el tope

// deno-lint-ignore no-explicit-any
type Json = Record<string, any>;
const json = (cors: Record<string, string>, status: number, body: Json) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });

export type OpcionesVoz = {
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

export async function generarVoz(o: OpcionesVoz): Promise<Response> {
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
