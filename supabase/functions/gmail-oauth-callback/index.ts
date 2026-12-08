import { createClient } from "npm:@supabase/supabase-js@2";
import { GMAIL_SEND_SCOPE } from "../_shared/gmail-core.mjs";
import {
  GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REDIRECT_URI, gmailConfigured, googleIdentity, open, seal, sha256Hex,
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
    const accessToken = typeof payload.access_token === "string" ? payload.access_token : "";
    const scopes = String(payload.scope || "").split(/\s+/);
    if (!response.ok || !refreshToken || !accessToken || !scopes.includes(GMAIL_SEND_SCOPE)) throw new Error("OAUTH_EXCHANGE_FAILED");
    const identity = await googleIdentity(accessToken);
    let existing: Record<string, unknown> | null = null;
    if (row.connection_id) {
      const found = await admin.from("smyl_gmail_connections").select("id,sender_email,google_subject,display_name,is_tenant_default,all_branches")
        .eq("tenant_id", row.tenant_id).eq("id", row.connection_id).maybeSingle();
      if (found.error || !found.data) throw new Error("CONNECTION_UNAVAILABLE");
      existing = found.data;
      const sameIdentity = existing.google_subject ? existing.google_subject === identity.subject : existing.sender_email === identity.email;
      if (!sameIdentity) {
        await admin.from("smyl_gmail_connections").update({ status: "reconnect_required", last_error_code: "sender_mismatch", updated_at: new Date().toISOString() })
          .eq("tenant_id", row.tenant_id).eq("id", row.connection_id);
        throw new Error("SENDER_MISMATCH");
      }
    } else {
      const bySubject = await admin.from("smyl_gmail_connections").select("id,sender_email,google_subject,display_name,is_tenant_default,all_branches")
        .eq("tenant_id", row.tenant_id).eq("google_subject", identity.subject).maybeSingle();
      if (bySubject.error) throw bySubject.error;
      existing = bySubject.data;
      if (!existing) {
        const byEmail = await admin.from("smyl_gmail_connections").select("id,sender_email,google_subject,display_name,is_tenant_default,all_branches")
          .eq("tenant_id", row.tenant_id).eq("sender_email", identity.email).maybeSingle();
        if (byEmail.error) throw byEmail.error;
        existing = byEmail.data;
      }
    }
    const countResult = await admin.from("smyl_gmail_connections").select("id", { count: "exact", head: true }).eq("tenant_id", row.tenant_id);
    if (countResult.error) throw countResult.error;
    const connectionId = String(existing?.id || crypto.randomUUID());
    const record = {
      id: connectionId,
      tenant_id: row.tenant_id,
      sender_email: identity.email,
      google_subject: identity.subject,
      display_name: String(existing?.display_name || identity.name || identity.email.split("@")[0]).slice(0, 120),
      scope: scopes.join(" "),
      status: "active",
      identity_status: "pending_send_verification",
      refresh_token_ciphertext: await seal(refreshToken),
      token_key_version: 1,
      is_tenant_default: existing ? existing.is_tenant_default === true : (countResult.count || 0) === 0,
      all_branches: existing ? existing.all_branches !== false : true,
      connected_by: row.actor_id,
      connected_at: new Date().toISOString(),
      disconnected_by: null,
      disconnected_at: null,
      last_verified_at: null,
      last_error_code: null,
      updated_at: new Date().toISOString(),
    };
    const saved = await admin.from("smyl_gmail_connections").upsert(record, { onConflict: "id" });
    if (saved.error) throw saved.error;
    await admin.from("smyl_audit_events").insert({
      tenant_id: row.tenant_id, actor_id: row.actor_id, action: existing ? "update" : "insert",
      entity_type: "gmail_connection", entity_id: connectionId,
      after_data: { sender_email: identity.email, intent: row.intent, scope: GMAIL_SEND_SCOPE },
    });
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
