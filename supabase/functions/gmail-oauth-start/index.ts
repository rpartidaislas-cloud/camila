import { createClient } from "npm:@supabase/supabase-js@2";
import { requireUser } from "../_shared/auth.ts";
import { makeCors } from "../_shared/cors.ts";
import { GMAIL_SCOPE, GMAIL_SENDER } from "../_shared/gmail-core.mjs";
import {
  GMAIL_CLIENT_ID, GMAIL_REDIRECT_URI, gmailConfigured, randomUrlSafe, seal, sha256Hex, sha256Url,
} from "../_shared/gmail-oauth.ts";

const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);

function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...makeCors(req), "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

async function start(req: Request): Promise<Response> {
  const auth = await requireUser(req, makeCors(req));
  if (auth.response) return auth.response;
  if (!auth.user || !auth.tenantId || auth.user.id !== auth.tenantId) return json(req, { error: "Solo la persona propietaria puede conectar el remitente.", code: "owner_required" }, 403);
  if (!gmailConfigured()) return json(req, { error: "La autorización de Google todavía no está configurada.", code: "provider_not_configured" }, 503);
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const intent = body.intent === "reconnect" ? "reconnect" : "connect";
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
  authorization.searchParams.set("scope", GMAIL_SCOPE);
  authorization.searchParams.set("access_type", "offline");
  authorization.searchParams.set("include_granted_scopes", "false");
  authorization.searchParams.set("prompt", "consent select_account");
  authorization.searchParams.set("login_hint", GMAIL_SENDER);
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
