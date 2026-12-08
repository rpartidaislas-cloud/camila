// Formulario público «Pide una demo» del sitio de SMYL. Crea un prospecto (origen «sitio», etapa «nuevo») en smyl_platform_leads
// mediante smyl_platform_lead_save. Es PÚBLICA (verify_jwt=false en config.toml): no hay sesión ni secreto; la protegen la lista
// blanca de campos, el honeypot, el tope de 8 KB, el límite por IP (camila_anon_rate_check, falla cerrado) y respuestas genéricas.
// La lógica vive en _shared/smyl-contacto-core.mjs (pura y probada); aquí solo se conecta con la base de datos.
import { createClient } from "npm:@supabase/supabase-js@2";
import { manejarContacto, MAX_CONTACTO_BYTES } from "../_shared/smyl-contacto-core.mjs";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);

const deps = {
  rpc: async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await admin.rpc(name, args);
    if (error) {
      console.error("[smyl-contacto]", name, error.code);
      throw Object.assign(new Error("db_error"), { code: error.code });
    }
    return data;
  },
};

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
  if (declared > MAX_CONTACTO_BYTES) throw tooLarge();
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_CONTACTO_BYTES) { await reader.cancel().catch(() => {}); throw tooLarge(); }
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
  try {
    const result = await manejarContacto({ method: req.method, ip: ipDelRequest(req), readBody: () => readBody(req), deps });
    return send(result.status, result.body);
  } catch (error) {
    console.error("[smyl-contacto]", (error as Error)?.message);
    return send(500, { ok: false, error: "No pudimos recibir tu solicitud. Intenta de nuevo en unos minutos o escríbenos por correo." });
  }
});
