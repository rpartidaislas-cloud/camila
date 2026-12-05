// Consola de la plataforma: API privada SERVIDOR A SERVIDOR para que el dueño de SMYL (consola de LANA) vea todas las clínicas
// como clientes y actúe sobre ellas (suspender / reactivar, prospectos). Contrato: docs/SMYL_PLATFORM_CONSOLE_CONTRACT.md.
// Autenticación: `Authorization: Bearer <SMYL_PLATFORM_ADMIN_SECRET>` (verify_jwt=false en config.toml). No es para navegadores:
// no hay CORS (ni respuesta a OPTIONS). Nunca devuelve datos de pacientes, chats, secretos ni configuración.
// La lógica vive en _shared/smyl-platform-core.mjs (pura y probada); aquí solo se conecta con la base de datos.
import { createClient } from "npm:@supabase/supabase-js@2";
import { manejar, MAX_BODY_BYTES } from "../_shared/smyl-platform-core.mjs";
import { billing, openpayConfigured } from "../_shared/openpay-runtime.ts";

const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const SECRET = (Deno.env.get("SMYL_PLATFORM_ADMIN_SECRET") || "").trim();
const APP_URL = Deno.env.get("APP_URL") || "https://app.smyldesign.ai";
const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);

const deps = {
  // Solo dice si un secreto está configurado; nunca expone su valor.
  env: { has: (name: string) => Boolean((Deno.env.get(name) || "").trim()) },
  rpc: async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await admin.rpc(name, args);
    if (error) {
      console.error("[smyl-platform]", name, error.code);
      throw Object.assign(new Error("db_error"), { code: error.code });
    }
    return data;
  },
  // Cobro: la autorización la da el secreto de la consola; billing.cancel/resume no revisan dueño.
  billing: {
    configured: openpayConfigured(),
    cancel: (tenantId: string) => billing.cancel(tenantId),
    resume: (tenantId: string) => billing.resume(tenantId),
  },
  // Correo de Supabase Auth. Nunca se registran correos ni enlaces: solo códigos.
  auth: {
    sendRecovery: async (email: string) => {
      const { error } = await admin.auth.resetPasswordForEmail(email, { redirectTo: `${APP_URL}/app.html?recovery=1` });
      if (error) {
        console.error("[smyl-platform] sendRecovery", (error as { code?: string }).code || (error as { status?: number }).status);
        throw new Error("auth_error");
      }
    },
    inviteUser: async (email: string, meta: { nombre: string }) => {
      const { data, error } = await admin.auth.admin.inviteUserByEmail(email, { data: { nombre: meta.nombre }, redirectTo: `${APP_URL}/app.html?invite=1` });
      if (error) {
        const e = error as { code?: string; status?: number; message?: string };
        console.error("[smyl-platform] inviteUser", e.code || e.status);
        if (e.code === "email_exists" || /already been registered/i.test(e.message || "")) throw Object.assign(new Error("already_registered"), { code: "already_registered" });
        throw new Error("auth_error");
      }
      return { user_id: data?.user?.id || null };
    },
  },
};

// Lee el cuerpo contando BYTES y se rinde al pasar el tope; solo se invoca después de autenticar.
async function readBody(req: Request): Promise<string> {
  const tooLarge = () => Object.assign(new Error("too_large"), { tooLarge: true });
  const declared = Number(req.headers.get("Content-Length") || 0);
  if (declared > MAX_BODY_BYTES) throw tooLarge();
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) { await reader.cancel().catch(() => {}); throw tooLarge(); }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}

Deno.serve(async (req: Request): Promise<Response> => {
  const send = (status: number, body: Record<string, unknown>) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  try {
    const result = await manejar({ method: req.method, header: (n: string) => req.headers.get(n), readBody: () => readBody(req), secret: SECRET, now: new Date(), deps });
    return send(result.status, result.body);
  } catch (error) {
    console.error("[smyl-platform]", (error as Error)?.message);
    return send(500, { error: "No se pudo completar la solicitud.", code: "internal_error" });
  }
});
