import { createClient } from "npm:@supabase/supabase-js@2";
import { requirePermission, requireUser, type AuthResult } from "../_shared/auth.ts";
import { makeCors } from "../_shared/cors.ts";
import { providerFailure, testMessage } from "../_shared/gmail-core.mjs";
import { gmailConfigured, open, refreshAccessToken } from "../_shared/gmail-oauth.ts";

const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...makeCors(req), "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

function schemaUnavailable(error: { code?: string } | null): boolean {
  return ["42P01", "42703", "PGRST200", "PGRST204", "PGRST205"].includes(String(error?.code || ""));
}

async function can(auth: AuthResult, permission: string): Promise<boolean> {
  if (!auth.user || !auth.tenantId) return false;
  if (auth.user.id === auth.tenantId) return true;
  const result = await admin.rpc("smyl_actor_has_permission_explicit", { p_actor: auth.user.id, p_tenant: auth.tenantId, p_permission: permission });
  return !result.error && result.data === true;
}

async function capabilities(auth: AuthResult) {
  const [view, send, manage, global] = await Promise.all([
    can(auth, "messages.read"), can(auth, "messages.respond"), can(auth, "messages.manage"), can(auth, "branches.all"),
  ]);
  return { canView: view, canSend: send, canManage: manage && global, global };
}

async function branchScope(auth: AuthResult, global: boolean): Promise<string[]> {
  if (!auth.user || !auth.tenantId || global) return [];
  const result = await admin.from("smyl_member_branches").select("branch_id").eq("tenant_id", auth.tenantId).eq("user_id", auth.user.id);
  return (result.data || []).map((row) => String(row.branch_id));
}

function connectionDto(row: Record<string, unknown>, assignments: Record<string, unknown>[]) {
  return {
    id: row.id, senderEmail: row.sender_email, displayName: row.display_name, status: row.status,
    identityStatus: row.identity_status, isTenantDefault: row.is_tenant_default === true,
    allBranches: row.all_branches === true, connectedAt: row.connected_at, lastVerifiedAt: row.last_verified_at,
    lastErrorCode: row.last_error_code, updatedAt: row.updated_at,
    branches: assignments.map((item) => ({ branchId: item.branch_id, isDefault: item.is_default === true })),
  };
}

async function status(req: Request, auth: AuthResult, caps: Awaited<ReturnType<typeof capabilities>>): Promise<Response> {
  if (!auth.tenantId) return json(req, { error: "Necesitas iniciar sesión." }, 401);
  const [connectionsResult, assignmentsResult, branchesResult] = await Promise.all([
    admin.from("smyl_gmail_connections").select("id,sender_email,display_name,status,identity_status,is_tenant_default,all_branches,connected_at,last_verified_at,last_error_code,updated_at").eq("tenant_id", auth.tenantId).order("connected_at", { ascending: true, nullsFirst: false }),
    admin.from("smyl_gmail_connection_branches").select("connection_id,branch_id,is_default").eq("tenant_id", auth.tenantId),
    admin.from("smyl_branches").select("id,name,is_default,active").eq("tenant_id", auth.tenantId).eq("active", true).order("name"),
  ]);
  if (schemaUnavailable(connectionsResult.error) || schemaUnavailable(assignmentsResult.error)) return json(req, { error: "La actualización para varias cuentas todavía no está instalada.", code: "schema_not_ready", providerConfigured: gmailConfigured() }, 503);
  if (connectionsResult.error || assignmentsResult.error || branchesResult.error) return json(req, { error: "No se pudo consultar el correo.", code: "status_unavailable" }, 500);
  const allowedBranches = await branchScope(auth, caps.global);
  const assignments = assignmentsResult.data || [];
  const rows = (connectionsResult.data || []).filter((row) => caps.global || row.all_branches || assignments.some((item) => item.connection_id === row.id && allowedBranches.includes(item.branch_id)));
  const branchRows = (branchesResult.data || []).filter((row) => caps.global || allowedBranches.includes(row.id));
  let deliveries: Record<string, unknown>[] = [];
  let deliveriesQuery = admin.from("smyl_gmail_deliveries").select("id,patient_id,actor_id,connection_id,sender_email,branch_id,share_version,status,error_code,created_at,attempted_at,accepted_at,failed_at").eq("tenant_id", auth.tenantId).order("created_at", { ascending: false }).limit(30);
  if (!caps.global) deliveriesQuery = allowedBranches.length ? deliveriesQuery.in("branch_id", allowedBranches) : deliveriesQuery.in("branch_id", ["00000000-0000-0000-0000-000000000000"]);
  const deliveriesResult = await deliveriesQuery;
  if (!deliveriesResult.error) deliveries = deliveriesResult.data || [];
  else if (!schemaUnavailable(deliveriesResult.error)) console.warn("[gmail-connection] deliveries:", deliveriesResult.error.message);
  const patientIds = [...new Set(deliveries.map((item) => item.patient_id).filter(Boolean))];
  const actorIds = [...new Set(deliveries.map((item) => item.actor_id).filter(Boolean))];
  const names = new Map<string, string>();
  const actors = new Map<string, string>();
  if (patientIds.length) {
    const result = await admin.from("camila_pacientes").select("id,nombre,apellido").eq("tenant_id", auth.tenantId).in("id", patientIds);
    for (const patient of result.data || []) names.set(patient.id, [patient.nombre, patient.apellido].filter(Boolean).join(" ").trim());
  }
  if (actorIds.length) {
    const result = await admin.from("camila_usuarios").select("id,nombre,email").eq("tenant_id", auth.tenantId).in("id", actorIds);
    for (const actor of result.data || []) actors.set(actor.id, actor.nombre || actor.email || "Equipo");
    actors.set(auth.tenantId, "Propietario");
  }
  const branchNames = new Map((branchesResult.data || []).map((row) => [row.id, row.name]));
  return json(req, {
    providerConfigured: gmailConfigured(), capabilities: caps,
    connections: rows.map((row) => connectionDto(row, assignments.filter((item) => item.connection_id === row.id))),
    branches: branchRows.map((row) => ({ id: row.id, name: row.name, isDefault: row.is_default === true })),
    deliveries: deliveries.map((item) => ({
      id: item.id, patientName: names.get(String(item.patient_id)) || "Paciente", actorName: actors.get(String(item.actor_id)) || "Equipo",
      connectionId: item.connection_id, senderEmail: item.sender_email, branchId: item.branch_id,
      branchName: branchNames.get(String(item.branch_id)) || "Sin sucursal", shareVersion: item.share_version,
      status: item.status, errorCode: item.error_code, createdAt: item.created_at, attemptedAt: item.attempted_at,
      acceptedAt: item.accepted_at, failedAt: item.failed_at,
    })), limits: { perAccountPerHour: 10, perClinicPerDay: 50, perProposalPerDay: 3 },
  });
}

async function requireGlobalManager(req: Request, auth: AuthResult): Promise<Response | null> {
  const manageDenied = await requirePermission(auth, makeCors(req), "messages.manage");
  if (manageDenied) return manageDenied;
  const globalDenied = await requirePermission(auth, makeCors(req), "branches.all");
  return globalDenied ? json(req, { error: "Sólo un administrador global puede cambiar las cuentas de correo.", code: "global_manager_required" }, 403) : null;
}

async function disconnect(req: Request, auth: AuthResult, connectionId: string): Promise<Response> {
  if (!auth.user || !auth.tenantId || !UUID_RE.test(connectionId)) return json(req, { error: "Selecciona una cuenta válida." }, 400);
  const result = await admin.from("smyl_gmail_connections").select("id,sender_email,refresh_token_ciphertext,status").eq("tenant_id", auth.tenantId).eq("id", connectionId).maybeSingle();
  if (schemaUnavailable(result.error)) return json(req, { error: "La actualización para varias cuentas todavía no está instalada.", code: "schema_not_ready" }, 503);
  if (result.error || !result.data) return json(req, { error: "La cuenta ya no está disponible." }, 404);
  let revoked = true;
  if (result.data.refresh_token_ciphertext) {
    try {
      const token = await open(result.data.refresh_token_ciphertext);
      const response = await fetch("https://oauth2.googleapis.com/revoke", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }) });
      revoked = response.ok;
    } catch { revoked = false; }
  }
  const updated = await admin.from("smyl_gmail_connections").update({ status: "disconnected", identity_status: "unavailable", refresh_token_ciphertext: null, disconnected_by: auth.user.id, disconnected_at: new Date().toISOString(), last_error_code: revoked ? null : "revocation_unconfirmed", updated_at: new Date().toISOString() }).eq("tenant_id", auth.tenantId).eq("id", connectionId);
  if (updated.error) return json(req, { error: "No se pudo guardar la desconexión." }, 500);
  await admin.from("smyl_audit_events").insert({ tenant_id: auth.tenantId, actor_id: auth.user.id, action: "update", entity_type: "gmail_connection", entity_id: connectionId, after_data: { sender_email: result.data.sender_email, status: "disconnected", revocation_confirmed: revoked } });
  return json(req, { connection: { id: connectionId, status: "disconnected", senderEmail: result.data.sender_email }, googleRevocationConfirmed: revoked });
}

async function testConnection(req: Request, auth: AuthResult, connectionId: string): Promise<Response> {
  if (!auth.user || !auth.tenantId || !UUID_RE.test(connectionId)) return json(req, { error: "Selecciona una cuenta válida." }, 400);
  if (!gmailConfigured()) return json(req, { error: "La autorización de Google todavía no está configurada.", code: "provider_not_configured" }, 503);
  const result = await admin.from("smyl_gmail_connections").select("id,sender_email,display_name,refresh_token_ciphertext,status").eq("tenant_id", auth.tenantId).eq("id", connectionId).maybeSingle();
  if (result.error || !result.data || result.data.status !== "active" || !result.data.refresh_token_ciphertext) return json(req, { error: "Reconecta la cuenta antes de enviar una prueba.", code: "reconnect_required" }, 412);
  try {
    const refreshToken = await open(result.data.refresh_token_ciphertext);
    const accessToken = await refreshAccessToken(refreshToken);
    const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ raw: testMessage(result.data.sender_email, result.data.display_name || "SMYL").raw }) });
    const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) {
      const failure = providerFailure(response.status, payload);
      if (failure.connectionError) await admin.from("smyl_gmail_connections").update({ status: "reconnect_required", identity_status: "unavailable", refresh_token_ciphertext: null, last_error_code: failure.connectionError, updated_at: new Date().toISOString() }).eq("tenant_id", auth.tenantId).eq("id", connectionId);
      return json(req, { error: failure.httpStatus === 429 ? "Google limitó temporalmente los envíos." : "La prueba no fue aceptada por Gmail.", code: failure.errorCode }, failure.httpStatus);
    }
    await admin.from("smyl_gmail_connections").update({ identity_status: "verified_by_send", last_verified_at: new Date().toISOString(), last_error_code: null, updated_at: new Date().toISOString() }).eq("tenant_id", auth.tenantId).eq("id", connectionId);
    await admin.from("smyl_audit_events").insert({ tenant_id: auth.tenantId, actor_id: auth.user.id, action: "update", entity_type: "gmail_connection", entity_id: connectionId, after_data: { sender_email: result.data.sender_email, test: "accepted" } });
    return json(req, { ok: true, accepted: true, connectionId, messageId: String(payload.id || "") });
  } catch (error) {
    const refreshFailed = error instanceof Error && ["GOOGLE_REFRESH_FAILED", "GMAIL_SCOPE_MISSING"].includes(error.message);
    if (refreshFailed) await admin.from("smyl_gmail_connections").update({ status: "reconnect_required", identity_status: "unavailable", refresh_token_ciphertext: null, last_error_code: "refresh_failed", updated_at: new Date().toISOString() }).eq("tenant_id", auth.tenantId).eq("id", connectionId);
    return json(req, { error: refreshFailed ? "La autorización venció. Vuelve a conectar esta cuenta." : "No se pudo completar la prueba.", code: refreshFailed ? "reconnect_required" : "provider_unavailable" }, refreshFailed ? 412 : 503);
  }
}

async function saveSettings(req: Request, auth: AuthResult, body: Record<string, unknown>): Promise<Response> {
  if (!auth.user || !auth.tenantId) return json(req, { error: "Necesitas iniciar sesión." }, 401);
  const connectionId = String(body.connectionId || "");
  const branchIds = Array.isArray(body.branchIds) ? body.branchIds.map(String) : [];
  const defaultBranchIds = Array.isArray(body.defaultBranchIds) ? body.defaultBranchIds.map(String) : [];
  if (!UUID_RE.test(connectionId) || branchIds.some((id) => !UUID_RE.test(id)) || defaultBranchIds.some((id) => !UUID_RE.test(id))) return json(req, { error: "Revisa la cuenta y las sucursales." }, 400);
  const result = await admin.rpc("smyl_gmail_save_connection_settings", { p_actor: auth.user.id, p_tenant: auth.tenantId, p_connection: connectionId, p_display_name: String(body.displayName || ""), p_all_branches: body.allBranches === true, p_tenant_default: body.isTenantDefault === true, p_branch_ids: branchIds, p_default_branch_ids: defaultBranchIds });
  if (result.error) {
    const defaultRequired = result.error.code === "22023" && String(result.error.message || "").includes("tenant default");
    return json(req, {
      error: defaultRequired ? "Debe quedar una cuenta general predeterminada." : result.error.code === "22023" ? "Selecciona al menos una sucursal válida." : "No se pudo guardar la configuración.",
      code: result.error.code === "42501" ? "permission_denied" : defaultRequired ? "tenant_default_required" : "settings_failed",
    }, result.error.code === "42501" ? 403 : 422);
  }
  return json(req, { connection: result.data });
}

async function resolve(req: Request, auth: AuthResult, shareId: string): Promise<Response> {
  if (!auth.user || !auth.tenantId || !UUID_RE.test(shareId)) return json(req, { error: "La propuesta no es válida." }, 400);
  const shareResult = await admin.from("smyl_portal_shares").select("patient_id,selection").eq("tenant_id", auth.tenantId).eq("id", shareId).maybeSingle();
  if (shareResult.error || !shareResult.data) return json(req, { error: "La propuesta ya no está disponible." }, 404);
  const selection = shareResult.data.selection as Record<string, unknown>;
  let branchId = "";
  const proposalId = selection?.include_budget === true ? String(selection.proposal_id || "") : "";
  if (UUID_RE.test(proposalId)) {
    const proposal = await admin.from("smyl_proposals").select("branch_id").eq("tenant_id", auth.tenantId).eq("id", proposalId).maybeSingle();
    branchId = String(proposal.data?.branch_id || "");
  }
  if (!branchId) {
    const patient = await admin.from("camila_pacientes").select("branch_id").eq("tenant_id", auth.tenantId).eq("id", shareResult.data.patient_id).maybeSingle();
    branchId = String(patient.data?.branch_id || "");
  }
  const caps = await capabilities(auth);
  const allowed = await branchScope(auth, caps.global);
  if (branchId && !caps.global && !allowed.includes(branchId)) return json(req, { error: "No tienes acceso a la sucursal de esta propuesta.", code: "branch_denied" }, 403);
  const [connectionsResult, assignmentsResult, branchResult] = await Promise.all([
    admin.from("smyl_gmail_connections").select("id,sender_email,display_name,identity_status,is_tenant_default,all_branches,connected_at").eq("tenant_id", auth.tenantId).eq("status", "active").eq("identity_status", "verified_by_send"),
    admin.from("smyl_gmail_connection_branches").select("connection_id,branch_id,is_default").eq("tenant_id", auth.tenantId),
    branchId ? admin.from("smyl_branches").select("id,name").eq("tenant_id", auth.tenantId).eq("id", branchId).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  if (connectionsResult.error || assignmentsResult.error) return json(req, { error: "No se pudieron consultar los remitentes." }, 500);
  const assignments = assignmentsResult.data || [];
  const available = (connectionsResult.data || []).filter((item) => item.all_branches || (branchId && assignments.some((row) => row.connection_id === item.id && row.branch_id === branchId)));
  available.sort((a, b) => {
    const aBranch = assignments.some((row) => row.connection_id === a.id && row.branch_id === branchId && row.is_default);
    const bBranch = assignments.some((row) => row.connection_id === b.id && row.branch_id === branchId && row.is_default);
    return Number(bBranch) - Number(aBranch) || Number(b.is_tenant_default) - Number(a.is_tenant_default) || String(a.connected_at).localeCompare(String(b.connected_at));
  });
  return json(req, { branch: branchId ? { id: branchId, name: branchResult.data?.name || "Sucursal" } : null, recommendedConnectionId: available[0]?.id || null, connections: available.map((item) => ({ id: item.id, senderEmail: item.sender_email, displayName: item.display_name })) });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: makeCors(req) });
  if (req.method !== "POST") return json(req, { error: "Método no permitido." }, 405);
  const cors = makeCors(req);
  const auth = await requireUser(req, cors);
  if (auth.response) return auth.response;
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const action = String(body.action || "status");
  if (action === "status") {
    const denied = await requirePermission(auth, cors, "messages.read");
    if (denied) return denied;
    return status(req, auth, await capabilities(auth));
  }
  if (action === "resolve") {
    const denied = await requirePermission(auth, cors, "messages.respond");
    if (denied) return denied;
    return resolve(req, auth, String(body.shareId || ""));
  }
  const managerDenied = await requireGlobalManager(req, auth);
  if (managerDenied) return managerDenied;
  if (action === "disconnect") return disconnect(req, auth, String(body.connectionId || ""));
  if (action === "test") return testConnection(req, auth, String(body.connectionId || ""));
  if (action === "save") return saveSettings(req, auth, body);
  return json(req, { error: "Acción no válida." }, 400);
});
