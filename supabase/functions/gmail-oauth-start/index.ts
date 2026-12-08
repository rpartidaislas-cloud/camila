import { createClient } from "npm:@supabase/supabase-js@2";
import { requirePermission, requireUser } from "../_shared/auth.ts";
import { makeCors } from "../_shared/cors.ts";
import { GMAIL_OAUTH_SCOPE } from "../_shared/gmail-core.mjs";
import {
  GMAIL_CLIENT_ID, GMAIL_REDIRECT_URI, gmailConfigured, randomUrlSafe, seal, sha256Hex, sha256Url,
} from "../_shared/gmail-oauth.ts";

const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...makeCors(req), "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

async function start(req: Request): Promise<Response> {
  const auth = await requireUser(req, makeCors(req));
  if (auth.response) return auth.response;
  const denied = await requirePermission(auth, makeCors(req), "messages.manage");
  if (denied) return denied;
  const globalDenied = await requirePermission(auth, makeCors(req), "branches.all");
  if (globalDenied) return json(req, { error: "Sólo un administrador global puede conectar cuentas de correo.", code: "global_manager_required" }, 403);
  if (!auth.user || !auth.tenantId) return json(req, { error: "Necesitas iniciar sesión." }, 401);
  if (!gmailConfigured()) return json(req, { error: "La autorización de Google todavía no está configurada.", code: "provider_not_configured" }, 503);
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const intent = body.intent === "reconnect" ? "reconnect" : "connect";
  const connectionId = String(body.connectionId || "");
  let loginHint = "";
  if (intent === "reconnect") {
    if (!UUID_RE.test(connectionId)) return json(req, { error: "Selecciona una cuenta para reconectar.", code: "connection_required" }, 400);
    const existing = await admin.from("smyl_gmail_connections").select("sender_email").eq("tenant_id", auth.tenantId).eq("id", connectionId).maybeSingle();
    if (existing.error || !existing.data) return json(req, { error: "La cuenta ya no está disponible.", code: "connection_unavailable" }, 404);
    loginHint = existing.data.sender_email;
  }
  const state = randomUrlSafe(32);
  const verifier = randomUrlSafe(64);
  const stateHash = await sha256Hex(state);
  const challenge = await sha256Url(verifier);
  await admin.from("smyl_gmail_oauth_states").delete().lt("expires_at", new Date().toISOString());
  const saved = await admin.from("smyl_gmail_oauth_states").insert({
    state_hash: stateHash,
    tenant_id: auth.tenantId,
    actor_id: auth.user.id,
    intent,
    connection_id: intent === "reconnect" ? connectionId : null,
    pkce_verifier_ciphertext: await seal(verifier),
    expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  });
  if (saved.error) {
    const code = ["42P01", "PGRST205"].includes(String(saved.error.code || "")) ? "schema_not_ready" : "oauth_state_failed";
    return json(req, { error: code === "schema_not_ready" ? "La integración de correo aún no está instalada." : "No se pudo iniciar la conexión.", code }, 503);
  }
  const authorization = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authorization.searchParams.set("client_id", GMAIL_CLIENT_ID);
  authorization.searchParams.set("redirect_uri", GMAIL_REDIRECT_URI);
  authorization.searchParams.set("response_type", "code");
  authorization.searchParams.set("scope", GMAIL_OAUTH_SCOPE);
  authorization.searchParams.set("access_type", "offline");
  authorization.searchParams.set("include_granted_scopes", "false");
  authorization.searchParams.set("prompt", "consent select_account");
  if (loginHint) authorization.searchParams.set("login_hint", loginHint);
  authorization.searchParams.set("state", state);
  authorization.searchParams.set("code_challenge", challenge);
  authorization.searchParams.set("code_challenge_method", "S256");
  return json(req, { authorizeUrl: authorization.toString() });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: makeCors(req) });
  if (req.method === "POST") return start(req);
  return json(req, { error: "Método no permitido." }, 405);
});
