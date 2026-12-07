import { createClient } from "npm:@supabase/supabase-js@2";
import { GMAIL_SCOPE, GMAIL_SENDER } from "../_shared/gmail-core.mjs";
import {
  GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REDIRECT_URI, gmailConfigured, open, seal, sha256Hex,
} from "../_shared/gmail-oauth.ts";

const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const APP_URL = (Deno.env.get("SMYL_APP_URL") || "https://app.smyldesign.ai/app.html").trim();
const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);

function redirect(result: "connected" | "denied" | "error"): Response {
  const url = new URL(APP_URL);
  url.searchParams.set("gmail", result);
  url.hash = "correo";
  return new Response(null, { status: 302, headers: { Location: url.toString(), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}

async function callback(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const state = url.searchParams.get("state") || "";
  if (!state || !gmailConfigured()) return redirect("error");
  const stateHash = await sha256Hex(state);
  const result = await admin.from("smyl_gmail_oauth_states").select("*").eq("state_hash", stateHash).maybeSingle();
  const row = result.data;
  if (result.error || !row || row.consumed_at || new Date(row.expires_at).getTime() <= Date.now()) return redirect("error");
  const claimed = await admin.from("smyl_gmail_oauth_states").update({ consumed_at: new Date().toISOString() })
    .eq("state_hash", stateHash).is("consumed_at", null).select("state_hash").maybeSingle();
  if (claimed.error || !claimed.data) return redirect("error");
  if (url.searchParams.get("error")) return redirect("denied");
  const code = url.searchParams.get("code") || "";
  if (!code) return redirect("error");
  try {
    const verifier = await open(row.pkce_verifier_ciphertext);
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: GMAIL_CLIENT_ID, client_secret: GMAIL_CLIENT_SECRET, code, code_verifier: verifier, grant_type: "authorization_code", redirect_uri: GMAIL_REDIRECT_URI }),
    });
    const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
    const refreshToken = typeof payload.refresh_token === "string" ? payload.refresh_token : "";
    const scopes = String(payload.scope || "").split(/\s+/);
    if (!response.ok || !refreshToken || !scopes.includes(GMAIL_SCOPE)) throw new Error("OAUTH_EXCHANGE_FAILED");
    const saved = await admin.from("smyl_gmail_connections").upsert({
      tenant_id: row.tenant_id,
      sender_email: GMAIL_SENDER,
      scope: GMAIL_SCOPE,
      status: "active",
      identity_status: "pending_send_verification",
      refresh_token_ciphertext: await seal(refreshToken),
      token_key_version: 1,
      connected_by: row.actor_id,
      connected_at: new Date().toISOString(),
      disconnected_by: null,
      disconnected_at: null,
      last_verified_at: null,
      last_error_code: null,
      updated_at: new Date().toISOString(),
    }, { onConflict: "tenant_id" });
    if (saved.error) throw saved.error;
    return redirect("connected");
  } catch (error) {
    console.error("[gmail-oauth-callback]:", error instanceof Error ? error.message : "error");
    return redirect("error");
  }
}

Deno.serve(async (req: Request) => {
  if (req.method !== "GET") return new Response("Método no permitido.", { status: 405 });
  return callback(req);
});
