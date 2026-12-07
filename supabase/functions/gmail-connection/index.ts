import { createClient } from "npm:@supabase/supabase-js@2";
import { requireUser } from "../_shared/auth.ts";
import { makeCors } from "../_shared/cors.ts";
import { GMAIL_SENDER, providerFailure, testMessage } from "../_shared/gmail-core.mjs";
import { gmailConfigured, open, refreshAccessToken } from "../_shared/gmail-oauth.ts";

const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);

function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...makeCors(req), "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function schemaUnavailable(error: { code?: string } | null): boolean {
  return ["42P01", "PGRST205"].includes(String(error?.code || ""));
}

async function owner(req: Request) {
  const cors = makeCors(req);
  const auth = await requireUser(req, cors);
  if (auth.response) return { auth, response: auth.response };
  if (!auth.user || !auth.tenantId || auth.user.id !== auth.tenantId) {
    return { auth, response: json(req, { error: "Solo la persona propietaria puede administrar el remitente.", code: "owner_required" }, 403) };
  }
  return { auth, response: null };
}

async function status(req: Request, tenantId: string): Promise<Response> {
  const connectionResult = await admin.from("smyl_gmail_connections")
    .select("sender_email,status,identity_status,connected_at,last_verified_at,last_error_code,updated_at")
    .eq("tenant_id", tenantId).maybeSingle();
  if (schemaUnavailable(connectionResult.error)) {
    return json(req, { error: "La integración de correo aún no está instalada.", code: "schema_not_ready", providerConfigured: gmailConfigured() }, 503);
  }
  if (connectionResult.error) return json(req, { error: "No se pudo consultar el correo.", code: "status_unavailable" }, 500);

  const deliveriesResult = await admin.from("smyl_gmail_deliveries")
    .select("id,patient_id,share_version,status,error_code,created_at,attempted_at,accepted_at,failed_at")
    .eq("tenant_id", tenantId).order("created_at", { ascending: false }).limit(12);
  if (deliveriesResult.error && !schemaUnavailable(deliveriesResult.error)) {
    console.warn("[gmail-connection] deliveries:", deliveriesResult.error.message);
  }
  const deliveries = deliveriesResult.data || [];
  const patientIds = [...new Set(deliveries.map((item) => item.patient_id).filter(Boolean))];
  const names = new Map<string, string>();
  if (patientIds.length) {
    const { data } = await admin.from("camila_pacientes").select("id,nombre,apellido").eq("tenant_id", tenantId).in("id", patientIds);
    for (const patient of data || []) names.set(patient.id, [patient.nombre, patient.apellido].filter(Boolean).join(" ").trim());
  }
  const row = connectionResult.data;
  return json(req, {
    providerConfigured: gmailConfigured(),
    connection: row ? {
      status: row.status,
      senderEmail: row.sender_email,
      identityStatus: row.identity_status,
      connectedAt: row.connected_at,
      lastVerifiedAt: row.last_verified_at,
      lastErrorCode: row.last_error_code,
      updatedAt: row.updated_at,
    } : { status: "not_connected", senderEmail: GMAIL_SENDER, identityStatus: "unavailable" },
    deliveries: deliveries.map((item) => ({
      id: item.id,
      patientName: names.get(item.patient_id) || "Paciente",
      shareVersion: item.share_version,
      status: item.status,
      errorCode: item.error_code,
      createdAt: item.created_at,
      attemptedAt: item.attempted_at,
      acceptedAt: item.accepted_at,
      failedAt: item.failed_at,
    })),
    limits: { perHour: 10, perDay: 50, perProposalPerDay: 3 },
  });
}

async function disconnect(req: Request, tenantId: string, actorId: string): Promise<Response> {
  const { data, error } = await admin.from("smyl_gmail_connections")
    .select("refresh_token_ciphertext,status").eq("tenant_id", tenantId).maybeSingle();
  if (schemaUnavailable(error)) return json(req, { error: "La integración de correo aún no está instalada.", code: "schema_not_ready" }, 503);
  if (error) return json(req, { error: "No se pudo consultar la conexión." }, 500);
  let revoked = true;
  if (data?.refresh_token_ciphertext) {
    try {
      const token = await open(data.refresh_token_ciphertext);
      const response = await fetch("https://oauth2.googleapis.com/revoke", {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }),
      });
      revoked = response.ok;
    } catch {
      revoked = false;
    }
  }
  const updated = await admin.from("smyl_gmail_connections").upsert({
    tenant_id: tenantId,
    sender_email: GMAIL_SENDER,
    scope: "https://www.googleapis.com/auth/gmail.send",
    status: "disconnected",
    identity_status: "unavailable",
    refresh_token_ciphertext: null,
    disconnected_by: actorId,
    disconnected_at: new Date().toISOString(),
    last_error_code: revoked ? null : "revocation_unconfirmed",
    updated_at: new Date().toISOString(),
  }, { onConflict: "tenant_id" });
  if (updated.error) return json(req, { error: "No se pudo guardar la desconexión." }, 500);
  return json(req, { connection: { status: "disconnected", senderEmail: GMAIL_SENDER }, googleRevocationConfirmed: revoked });
}

async function testConnection(req: Request, tenantId: string): Promise<Response> {
  if (!gmailConfigured()) return json(req, { error: "La autorización de Google todavía no está configurada.", code: "provider_not_configured" }, 503);
  const { data, error } = await admin.from("smyl_gmail_connections")
    .select("refresh_token_ciphertext,status").eq("tenant_id", tenantId).maybeSingle();
  if (error || !data || data.status !== "active" || !data.refresh_token_ciphertext) {
    return json(req, { error: "Conecta el correo antes de enviar una prueba.", code: "reconnect_required" }, 412);
  }
  try {
    const refreshToken = await open(data.refresh_token_ciphertext);
    const accessToken = await refreshAccessToken(refreshToken);
    const response = await fetch(`https://gmail.googleapis.com/gmail/v1/users/${encodeURIComponent(GMAIL_SENDER)}/messages/send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ raw: testMessage().raw }),
    });
    const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) {
      const failure = providerFailure(response.status, payload);
      if (failure.connectionError) await admin.from("smyl_gmail_connections").update({
        status: "reconnect_required", identity_status: "unavailable", refresh_token_ciphertext: null,
        last_error_code: failure.connectionError, updated_at: new Date().toISOString(),
      }).eq("tenant_id", tenantId);
      return json(req, { error: failure.httpStatus === 429 ? "Google limitó temporalmente los envíos." : "La prueba no fue aceptada por Gmail.", code: failure.errorCode }, failure.httpStatus);
    }
    await admin.from("smyl_gmail_connections").update({
      identity_status: "verified_by_send", last_verified_at: new Date().toISOString(), last_error_code: null, updated_at: new Date().toISOString(),
    }).eq("tenant_id", tenantId);
    return json(req, { ok: true, accepted: true, messageId: String(payload.id || "") });
  } catch (error) {
    const refreshFailed = error instanceof Error && ["GOOGLE_REFRESH_FAILED", "GMAIL_SCOPE_MISSING"].includes(error.message);
    if (refreshFailed) await admin.from("smyl_gmail_connections").update({
      status: "reconnect_required", identity_status: "unavailable", refresh_token_ciphertext: null,
      last_error_code: "refresh_failed", updated_at: new Date().toISOString(),
    }).eq("tenant_id", tenantId);
    return json(req, { error: refreshFailed ? "La autorización venció. Vuelve a conectar Gmail." : "No se pudo completar la prueba.", code: refreshFailed ? "reconnect_required" : "provider_unavailable" }, refreshFailed ? 412 : 503);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: makeCors(req) });
  if (req.method !== "POST") return json(req, { error: "Método no permitido." }, 405);
  const access = await owner(req);
  if (access.response || !access.auth.user || !access.auth.tenantId) return access.response!;
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const action = String(body.action || "status");
  if (action === "status") return status(req, access.auth.tenantId);
  if (action === "disconnect") return disconnect(req, access.auth.tenantId, access.auth.user.id);
  if (action === "test") return testConnection(req, access.auth.tenantId);
  return json(req, { error: "Acción no válida." }, 400);
});
