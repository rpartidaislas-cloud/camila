// Entrevista inicial SIN paciente (fase 1). Una sola función con dos mundos:
//   Clínica (cabecera Authorization: Bearer <JWT de la persona>): create {branch_id?} · list {} · revoke {id}.
//     La sesión se verifica aquí con requireUser + el permiso patients.manage, y las RPC corren CON la sesión de la persona, así que
//     Postgres vuelve a validar permiso y alcance por sucursal (el navegador no decide nada).
//   Público (sin sesión; capacidad = token del enlace y luego secreto de dispositivo): pair · contact · consent · submit
//     y, con voz de MILA (fase 4; apagada salvo SMYL_INTAKE_VOICE_ENABLED=true y OPENAI_API_KEY): voice_consent · realtime ·
//     realtime_turn · realtime_alert · realtime_finish · tts (voz ElevenLabs). Los segundos de voz los calcula la base, no el celular.
// verify_jwt=false (supabase/config.toml) porque el flujo público no trae sesión. La lógica vive en _shared/smyl-intake-core.mjs
// (pura y probada); aquí solo se conecta con Supabase. Nunca se registran token, hash, dispositivo ni datos personales.
import { createClient } from "npm:@supabase/supabase-js@2";
import { requirePermission, requireUser } from "../_shared/auth.ts";
import { manejarIntake, MAX_PHOTO_REQUEST_BYTES } from "../_shared/smyl-intake-core.mjs";
import { voiceConfig } from "../_shared/smyl-intake-voice.mjs";
import { generarVoz } from "../_shared/mila-tts-run.ts";
import { inicioDiaUTC } from "../_shared/ai-quota.ts";
import { topesTts } from "../_shared/mila-tts-core.mjs";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const SB_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SB_ANON_KEY") || "";
const APP_BASE = Deno.env.get("SMYL_APP_BASE_URL") || "https://app.smyldesign.ai";
const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);
const VOICE = voiceConfig((name: string) => Deno.env.get(name));

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function randomToken(bytes = 32): string {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function ipDelRequest(req: Request): string {
  const cf = (req.headers.get("cf-connecting-ip") || "").trim();
  if (cf) return cf;
  const real = (req.headers.get("x-real-ip") || "").trim();
  if (real) return real;
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim() || "sin-ip";
  return "sin-ip";
}

// Lee el cuerpo contando BYTES y se rinde al pasar el tope (~2.9 MB, solo por la acción `photo`; el núcleo vuelve a exigir 64 KB a todo lo demás).
async function readBody(req: Request): Promise<string> {
  const tooLarge = () => Object.assign(new Error("too_large"), { tooLarge: true });
  const declared = Number(req.headers.get("Content-Length") || 0);
  if (declared > MAX_PHOTO_REQUEST_BYTES) throw tooLarge();
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_PHOTO_REQUEST_BYTES) { await reader.cancel().catch(() => {}); throw tooLarge(); }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const send = (status: number, body: Record<string, unknown>) =>
    new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });

  const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  const deps = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      const { data, error } = await admin.rpc(name, args);
      if (error) {
        console.error("[smyl-intake-interview]", name, error.code);
        throw Object.assign(new Error("db_error"), { code: error.code });
      }
      return data;
    },
    rpcUser: async (name: string, args: Record<string, unknown>) => {
      const asUser = createClient(SB_URL, SB_ANON_KEY, { global: { headers: { Authorization: `Bearer ${jwt}` } } });
      const { data, error } = await asUser.rpc(name, args);
      if (error) {
        console.error("[smyl-intake-interview]", name, error.code);
        throw Object.assign(new Error("db_error"), { code: error.code });
      }
      return data;
    },
    authenticate: async () => {
      const auth = await requireUser(req, CORS);
      const denied = auth.response || (await requirePermission(auth, CORS, "patients.manage"));
      if (!denied) return { ok: true };
      let message = "No tienes acceso a esta acción.";
      try { const b = await denied.json(); if (b && typeof b.error === "string") message = b.error; } catch { /* mensaje por defecto */ }
      return { ok: false, status: denied.status, error: message };
    },
    // Foto de medicamentos: bucket privado; solo service_role sube y borra. No se registra nada de la persona.
    storePhoto: async (path: string, bytes: Uint8Array) => {
      const { error } = await admin.storage.from("smyl-intake-photos").upload(path, bytes, { contentType: "image/jpeg", upsert: false });
      if (error) { console.error("[smyl-intake-interview:photo]", "storage_error"); throw new Error("storage_error"); }
    },
    sha256,
    randomToken,
    appBase: APP_BASE,
    now: () => Date.now(),
    voice: VOICE,
    fetch: (url: string, init: RequestInit) => fetch(url, init),
    // Registro de fallas SIN datos de la persona: solo un código corto (p. ej. «intento 1: http_429»). Se ve en Logs de la función.
    logError: (where: string, detail: string) => console.error(`[smyl-intake-interview:${where}]`, detail),
    // Descuenta segundos de MILA del monedero de la clínica (idempotente por conversación). Devuelve false si se agotó.
    consume: async (c: { tenantId: string; key: string; seconds: number; model: string; metadata: Record<string, unknown> }) => {
      const { data, error } = await admin.rpc("smyl_consume", {
        p_tenant_id: c.tenantId,
        p_resource: "mila_seconds",
        p_quantity_units: Math.max(1, c.seconds),
        p_idempotency_key: c.key,
        p_source_type: "smyl_intake_voice",
        p_source_id: c.key.slice(0, 120),
        p_provider: "openai",
        p_provider_model: c.model,
        p_metadata: c.metadata,
        p_enforce: VOICE.consumablesEnforced,
      });
      if (error) console.error("[smyl-intake-interview:consume]", error.code);
      const row = Array.isArray(data) ? data[0] : data;
      return !(row && row.accepted === false);
    },
    // Voz de ElevenLabs de una frase (mismo motor y topes que MILA: anota el uso antes, aplica topes fallando cerrado y consume ai_credits).
    // Los topes por hora se cuentan por entrevista (claveUso "ii:<id>"); el diario y el mensual, por clínica.
    tts: (o: { tenantId: string; texto: string; claveUso: string; usuarioHora?: number; contexto?: { prev?: string; next?: string } }) =>
      generarVoz({ admin, cors: CORS, tenantId: o.tenantId, texto: o.texto, claveUso: o.claveUso, contexto: o.contexto, topes: { ...topesTts(Deno.env), usuarioHora: o.usuarioHora || VOICE.ttsHourlyPerInterview }, enforced: VOICE.consumablesEnforced, env: Deno.env }),
    // Peticiones de voz de entrevistas iniciales de la clínica en el día UTC (solo las de clave «ii:», no las del personal).
    ttsUsageToday: async (tenantId: string) => {
      const { count, error } = await admin.from("smyl_ai_usage_log").select("id", { count: "exact", head: true })
        .eq("tenant_id", tenantId).eq("feature", "mila_tts").like("request_id", "ii:%")
        .or("stop_reason.is.null,stop_reason.neq.limit").gte("created_at", inicioDiaUTC(new Date()));
      if (error) throw new Error("conteo");
      return count || 0;
    },
    walletBalance: async (tenantId: string) => {
      const { data } = await admin.from("smyl_wallets").select("balance_units").eq("tenant_id", tenantId).eq("resource", "mila_seconds").maybeSingle();
      return data ? Number(data.balance_units) : 0;
    },
    // Medición de consumo de IA (la restricción CHECK de feature ya admite 'mila_history_interview'). Sin texto ni datos personales.
    logUsage: async (u: { tenantId: string; requestId: string; model: string; seconds: number; usage: { input_tokens: number; output_tokens: number }; outcome: string }) => {
      const { error } = await admin.from("smyl_ai_usage_log").insert({
        tenant_id: u.tenantId,
        feature: "mila_history_interview",
        model: u.model.slice(0, 80),
        request_id: u.requestId.slice(0, 120),
        outcome: u.outcome,
        input_tokens: u.usage.input_tokens,
        output_tokens: u.usage.output_tokens,
        duration_ms: u.seconds * 1000,
      });
      if (error) console.error("[smyl-intake-interview:usage-log]", error.code);
    },
  };

  try {
    const result = await manejarIntake({ method: req.method, ip: ipDelRequest(req), readBody: () => readBody(req), deps });
    // La voz de ElevenLabs ya viene como Response (audio o error JSON con sus encabezados).
    if (result.passthrough instanceof Response) return result.passthrough;
    return send(result.status, result.body);
  } catch (error) {
    console.error("[smyl-intake-interview]", (error as Error)?.message);
    return send(500, { ok: false, error: "No pudimos procesar tu solicitud. Intenta de nuevo en unos minutos." });
  }
});
