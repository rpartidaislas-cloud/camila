// Entrevista inicial SIN paciente (fase 1). Una sola función con dos mundos:
//   Clínica (cabecera Authorization: Bearer <JWT de la persona>): create {branch_id?} · list {} · revoke {id}.
//     La sesión se verifica aquí con requireUser + el permiso patients.manage, y las RPC corren CON la sesión de la persona, así que
//     Postgres vuelve a validar permiso y alcance por sucursal (el navegador no decide nada).
//   Público (sin sesión; capacidad = token del enlace y luego secreto de dispositivo): pair · contact · consent · submit.
// verify_jwt=false (supabase/config.toml) porque el flujo público no trae sesión. La lógica vive en _shared/smyl-intake-core.mjs
// (pura y probada); aquí solo se conecta con Supabase. Nunca se registran token, hash, dispositivo ni datos personales.
import { createClient } from "npm:@supabase/supabase-js@2";
import { requirePermission, requireUser } from "../_shared/auth.ts";
import { manejarIntake, MAX_INTAKE_BYTES } from "../_shared/smyl-intake-core.mjs";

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

// Lee el cuerpo contando BYTES y se rinde al pasar el tope.
async function readBody(req: Request): Promise<string> {
  const tooLarge = () => Object.assign(new Error("too_large"), { tooLarge: true });
  const declared = Number(req.headers.get("Content-Length") || 0);
  if (declared > MAX_INTAKE_BYTES) throw tooLarge();
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_INTAKE_BYTES) { await reader.cancel().catch(() => {}); throw tooLarge(); }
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
    sha256,
    randomToken,
    appBase: APP_BASE,
    now: () => Date.now(),
  };

  try {
    const result = await manejarIntake({ method: req.method, ip: ipDelRequest(req), readBody: () => readBody(req), deps });
    return send(result.status, result.body);
  } catch (error) {
    console.error("[smyl-intake-interview]", (error as Error)?.message);
    return send(500, { ok: false, error: "No pudimos procesar tu solicitud. Intenta de nuevo en unos minutos." });
  }
});
