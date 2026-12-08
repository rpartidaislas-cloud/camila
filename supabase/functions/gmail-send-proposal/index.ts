import { createClient } from "npm:@supabase/supabase-js@2";
import { requirePermission, requireUser } from "../_shared/auth.ts";
import { makeCors } from "../_shared/cors.ts";
import { proposalMessage, providerFailure } from "../_shared/gmail-core.mjs";
import { gmailConfigured, open, refreshAccessToken, sha256Hex } from "../_shared/gmail-oauth.ts";

const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const PORTAL_ORIGIN = (Deno.env.get("SMYL_APP_ORIGIN") || "https://app.smyldesign.ai").replace(/\/$/, "");
const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TOKEN_RE = /^[0-9a-f]{64}$/i;

function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...makeCors(req), "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

async function finish(id: string, tenantId: string, status: "accepted" | "failed" | "uncertain", errorCode: string | null, messageId: string | null = null, threadId: string | null = null) {
  const { data, error } = await admin.rpc("smyl_gmail_finish_delivery", {
    p_id: id, p_tenant_id: tenantId, p_status: status, p_message_id: messageId, p_thread_id: threadId, p_error_code: errorCode,
  });
  if (error) throw error;
  return data;
}

async function reconnect(tenantId: string, connectionId: string, code: string) {
  await admin.from("smyl_gmail_connections").update({
    status: "reconnect_required", identity_status: "unavailable", refresh_token_ciphertext: null,
    last_error_code: code, updated_at: new Date().toISOString(),
  }).eq("tenant_id", tenantId).eq("id", connectionId);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: makeCors(req) });
  if (req.method !== "POST") return json(req, { error: "Método no permitido." }, 405);
  const auth = await requireUser(req, makeCors(req));
  if (auth.response) return auth.response;
  const denied = await requirePermission(auth, makeCors(req), "messages.respond");
  if (denied) return denied;
  if (!auth.user || !auth.tenantId) return json(req, { error: "Necesitas iniciar sesión." }, 401);
  if (!gmailConfigured()) return json(req, { error: "El correo todavía no está configurado.", code: "provider_not_configured" }, 503);
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const shareId = String(body.shareId || "");
  const token = String(body.token || "").toLowerCase();
  const deliveryId = String(body.idempotencyKey || "");
  const connectionId = body.connectionId == null || body.connectionId === "" ? null : String(body.connectionId);
  if (!UUID_RE.test(shareId) || !UUID_RE.test(deliveryId) || (connectionId !== null && !UUID_RE.test(connectionId)) || !TOKEN_RE.test(token) || body.consentConfirmed !== true) {
    return json(req, { error: "Revisa la propuesta y confirma el envío.", code: "invalid_request" }, 400);
  }

  const claim = await admin.rpc("smyl_gmail_claim_delivery", {
    p_actor_id: auth.user.id,
    p_tenant_id: auth.tenantId,
    p_id: deliveryId,
    p_share_id: shareId,
    p_token_hash: await sha256Hex(token),
    p_consent_confirmed: true,
    p_connection_id: connectionId,
  });
  if (claim.error) {
    const code = String(claim.error.code || "");
    if (code === "PT412") return json(req, { error: "La conexión o el acceso privado requiere revisión.", code: "reconnect_or_access_required" }, 412);
    if (code === "PT409") return json(req, { error: "La información clínica cambió. Vuelve a preparar la propuesta.", code: "source_changed" }, 409);
    if (code === "PT429") return json(req, { error: "Se alcanzó el límite seguro de envíos.", code: "delivery_limit" }, 429);
    if (code === "22023") return json(req, { error: "El expediente no tiene un correo válido.", code: "invalid_recipient" }, 422);
    if (["42883", "42P01", "PGRST202"].includes(code)) return json(req, { error: "La integración de correo aún no está instalada.", code: "schema_not_ready" }, 503);
    return json(req, { error: "No se pudo autorizar el envío.", code: "claim_failed" }, 500);
  }
  const claimed = claim.data as Record<string, unknown>;
  if (claimed.should_send !== true) return json(req, { delivery: claimed, repeated: true });

  const started = await admin.rpc("smyl_gmail_begin_delivery", { p_id: deliveryId, p_tenant_id: auth.tenantId });
  if (started.error || started.data !== true) {
    return json(req, { error: "No se confirmó el inicio del envío.", code: "delivery_not_started", delivery: claimed }, 409);
  }
  try {
    const [shareResult, tenantResult] = await Promise.all([
      admin.from("smyl_portal_shares").select("patient_id").eq("tenant_id", auth.tenantId).eq("id", shareId).single(),
      admin.from("camila_tenants").select("nombre").eq("id", auth.tenantId).single(),
    ]);
    if (shareResult.error || tenantResult.error) throw new Error("CONTEXT_UNAVAILABLE");
    const patientResult = await admin.from("camila_pacientes").select("nombre,apellido").eq("tenant_id", auth.tenantId).eq("id", shareResult.data.patient_id).single();
    if (patientResult.error) throw new Error("CONTEXT_UNAVAILABLE");
    const portalUrl = `${PORTAL_ORIGIN}/my-smyl-private.html#access=${shareId}.${token}`;
    const senderEmail = String(claimed.sender_email || "");
    const claimedConnectionId = String(claimed.connection_id || "");
    const message = proposalMessage({
      from: senderEmail,
      to: String(claimed.recipient_email || ""),
      clinicName: tenantResult.data.nombre || "Tu clínica dental",
      patientName: [patientResult.data.nombre, patientResult.data.apellido].filter(Boolean).join(" "),
      portalUrl,
    });
    const refreshToken = await open(String(claimed.refresh_token_ciphertext || ""));
    const accessToken = await refreshAccessToken(refreshToken);
    let response: Response;
    try {
      response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ raw: message.raw }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      const delivery = await finish(deliveryId, auth.tenantId, "uncertain", "request_uncertain");
      return json(req, { error: "No se pudo confirmar si Gmail aceptó la solicitud. No vuelvas a enviarla hasta revisar el estado.", code: "request_uncertain", delivery }, 503);
    }
    const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) {
      const failure = providerFailure(response.status, payload);
      if (failure.connectionError) await reconnect(auth.tenantId, claimedConnectionId, failure.connectionError);
      const delivery = await finish(deliveryId, auth.tenantId, failure.errorCode === "request_uncertain" ? "uncertain" : "failed", failure.errorCode);
      return json(req, { error: failure.httpStatus === 429 ? "Gmail limitó temporalmente los envíos." : "Gmail no aceptó el envío.", code: failure.errorCode, delivery }, failure.httpStatus);
    }
    const messageId = String(payload.id || "").slice(0, 255);
    if (!messageId) {
      const delivery = await finish(deliveryId, auth.tenantId, "uncertain", "request_uncertain");
      return json(req, { error: "Gmail respondió sin una confirmación utilizable.", code: "request_uncertain", delivery }, 503);
    }
    const delivery = await finish(deliveryId, auth.tenantId, "accepted", null, messageId, String(payload.threadId || "").slice(0, 255) || null);
    await admin.from("smyl_gmail_connections").update({
      identity_status: "verified_by_send", last_verified_at: new Date().toISOString(), last_error_code: null, updated_at: new Date().toISOString(),
    }).eq("tenant_id", auth.tenantId).eq("id", claimedConnectionId);
    return json(req, { delivery });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const refreshFailed = ["GOOGLE_REFRESH_FAILED", "GMAIL_SCOPE_MISSING", "TOKEN_ENVELOPE_INVALID"].includes(message);
    if (refreshFailed) await reconnect(auth.tenantId, String(claimed.connection_id || ""), "refresh_failed");
    const delivery = await finish(deliveryId, auth.tenantId, "failed", refreshFailed ? "oauth_revoked" : "provider_unavailable").catch(() => claimed);
    return json(req, { error: refreshFailed ? "La autorización venció. Vuelve a conectar Gmail." : "No se pudo preparar el correo.", code: refreshFailed ? "reconnect_required" : "provider_unavailable", delivery }, refreshFailed ? 412 : 503);
  }
});
