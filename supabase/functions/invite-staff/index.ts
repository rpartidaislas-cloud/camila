// supabase/functions/invite-staff/index.ts
//
// Etapa 4 de infraestructura multi-tenant: el dueño de una clínica invita
// a alguien de su staff por correo. Usa admin.inviteUserByEmail (requiere
// service_role, por eso vive en una Edge Function y no puede llamarse
// desde el cliente) -- Supabase manda un correo con un link mágico; quien
// lo abre llega con una sesión ya activa y solo le falta poner contraseña
// (ver el manejo de ?invite=1 en app.html).
//
// El vínculo con la clínica del dueño viaja en los metadatos del usuario
// invitado (tenant_id_invitado), PERO ese dato por sí solo no basta: lo manda el
// navegador y cualquiera podría falsificarlo en un signUp. La invitación trazable
// se registra en smyl_staff_invitations y su UUID viaja como smyl_invitation_id.
// El trigger solo une la cuenta al equipo si ambos datos coinciden con una fila
// pendiente, vigente y emitida para el mismo correo.

import { createClient } from "npm:@supabase/supabase-js@2";
import { requireUser } from "../_shared/auth.ts";
import { makeCors } from "../_shared/cors.ts";

const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_SERVICE_ROLE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
// Dirección a la que llega la persona invitada. Debe ser la real de la app: si apunta a un destino que Supabase Auth no
// tiene permitido (Authentication → URL Configuration → Redirect URLs), Supabase ignora `redirectTo` y manda al «Site URL»
// (por omisión http://localhost:3000). Por eso sólo se aceptan los dominios de SMYL y, ante cualquier otro valor del secret
// APP_URL (vacío, localhost, http), se usa el dominio de producción.
const APP_URL_DEFAULT = "https://app.smyldesign.ai";
const APP_HOSTS_PERMITIDOS = new Set(["app.smyldesign.ai", "rpartidaislas-cloud.github.io"]);
function appBase(raw: string | undefined): string {
  try {
    const u = new URL(String(raw || "").trim());
    if (u.protocol !== "https:" || !APP_HOSTS_PERMITIDOS.has(u.hostname)) return APP_URL_DEFAULT;
    return u.origin + (u.hostname === "rpartidaislas-cloud.github.io" ? u.pathname.replace(/\/+$/, "") : "");
  } catch {
    return APP_URL_DEFAULT;
  }
}
const APP_URL = appBase(Deno.env.get("APP_URL") || "https://app.smyldesign.ai");

const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);

// Mismos topes que anuncian los planes en app.html (PLANES.*.features:
// "1 usuario" / "3 usuarios" / "Usuarios ilimitados") -- si no se hiciera
// cumplir aquí, el número de usuarios por plan sería solo un texto de
// marketing sin ningún efecto real.
const LIMITE_USUARIOS_POR_PLAN: Record<string, number> = {
  esencial: 1,
  profesional: 3,
  // premium: sin tope (no aparece aquí a propósito, ver chequeo abajo).
};

Deno.serve(async (req: Request) => {
  const CORS = makeCors(req);
  const jsonError = (status: number, msg: string): Response =>
    new Response(JSON.stringify({ error: msg }), { status, headers: { ...CORS, "Content-Type": "application/json" } });

  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return jsonError(405, "Método no permitido.");

  const { user, response: authError } = await requireUser(req, CORS);
  if (authError) return authError;
  if (!user) return jsonError(401, "Necesitas iniciar sesión.");

  // Solo el dueño de una clínica puede invitar a su staff -- "ser dueño"
  // es exactamente tener una fila propia en camila_tenants (id = su
  // auth.uid()), misma regla que camila_es_dueno() en la migración. Se
  // repite aquí porque esta función corre con el service role y por lo
  // tanto se salta RLS -- no puede depender de las políticas de la tabla.
  const { data: tenant, error: tenantErr } = await admin
    .from("camila_tenants")
    .select("id, nombre, plan")
    .eq("id", user.id)
    .maybeSingle();
  if (tenantErr) {
    console.error("[invite-staff] error consultando camila_tenants:", tenantErr.message);
    return jsonError(500, "No se pudo verificar tu clínica. Intenta de nuevo.");
  }
  if (!tenant) return jsonError(403, "Solo el dueño de la clínica puede invitar personal.");

  let body: Record<string, unknown> = {};
  try {
    body = await req.json();
  } catch {
    return jsonError(400, "Body inválido.");
  }
  const resend = body?.resend === true;

  // Reenviar una invitación pendiente (el enlace es de un solo uso: si se abrió antes de tiempo o se perdió, hay que mandar otro).
  // No cuenta de nuevo contra el tope del plan: la invitación ya existe.
  if (resend) {
    const resendEmail = String(body?.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resendEmail)) return jsonError(400, "Correo inválido.");
    const { data: pending, error: pendingErr } = await admin
      .from("smyl_staff_invitations")
      .select("id, display_name, member_kind")
      .eq("tenant_id", tenant.id)
      .eq("email", resendEmail)
      .eq("status", "pending")
      .maybeSingle();
    if (pendingErr) {
      console.error("[invite-staff] error buscando invitación pendiente:", pendingErr.message);
      return jsonError(500, "No se pudo preparar el reenvío. Intenta de nuevo.");
    }
    if (!pending) return jsonError(404, "No hay una invitación pendiente para ese correo.");
    const { error: renewErr } = await admin
      .from("smyl_staff_invitations")
      .update({ expires_at: new Date(Date.now() + 7 * 86400000).toISOString() })
      .eq("tenant_id", tenant.id)
      .eq("id", pending.id);
    if (renewErr) {
      console.error("[invite-staff] error renovando invitación:", renewErr.message);
      return jsonError(500, "No se pudo renovar la invitación. Intenta de nuevo.");
    }
    const { error: resendErr } = await admin.auth.admin.inviteUserByEmail(resendEmail, {
      data: {
        tenant_id_invitado: tenant.id,
        nombre: pending.display_name || undefined,
        smyl_invitation_id: pending.id,
        smyl_member_kind: pending.member_kind,
      },
      redirectTo: `${APP_URL}/app.html?invite=1`,
    });
    if (resendErr) {
      console.error("[invite-staff] error reenviando:", resendErr.message);
      const yaExiste = /already.*registered|already exists/i.test(resendErr.message);
      return jsonError(400, yaExiste
        ? "Esa persona ya aceptó su invitación y tiene cuenta en Smyl."
        : "No se pudo reenviar la invitación: " + resendErr.message);
    }
    return new Response(JSON.stringify({ ok: true, resent: true, email: resendEmail, invitation_id: pending.id }), {
      headers: { ...CORS, "Content-Type": "application/json" },
    });
  }

  const limiteUsuarios = LIMITE_USUARIOS_POR_PLAN[tenant.plan as string];
  if (limiteUsuarios !== undefined) {
    const [{ count, error: countErr }, { count: pendingCount, error: pendingErr }] = await Promise.all([
      admin
      .from("camila_usuarios")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", user.id)
      .eq("activo", true),
      admin
        .from("smyl_staff_invitations")
        .select("id", { count: "exact", head: true })
        .eq("tenant_id", user.id)
        .eq("status", "pending")
        .gt("expires_at", new Date().toISOString()),
    ]);
    if (countErr || pendingErr) {
      console.error("[invite-staff] error contando equipo:", countErr?.message || pendingErr?.message);
      return jsonError(500, "No se pudo verificar tu equipo actual. Intenta de nuevo.");
    }
    if ((count || 0) + (pendingCount || 0) >= limiteUsuarios) {
      return jsonError(
        403,
        `Tu plan (${tenant.plan}) permite hasta ${limiteUsuarios} usuario${limiteUsuarios === 1 ? "" : "s"}. Sube de plan para invitar a más personas.`
      );
    }
  }

  const email = String(body?.email || "").trim().toLowerCase();
  const nombre = String(body?.nombre || "").trim();
  const memberKind = body?.member_kind === "professional" ? "professional" : "staff";
  const specialty = String(body?.specialty || "").trim();
  const licenseNumber = String(body?.license_number || "").trim();
  const branchId = String(body?.branch_id || "").trim();
  // WhatsApp del profesional para avisos de citas; al aceptar se copia a smyl_professionals.contact_phone.
  const contactPhone = memberKind === "professional" ? String(body?.contact_phone || "").trim() : "";
  const contactPhonePublic = contactPhone !== "" && body?.contact_phone_public === true;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonError(400, "Correo inválido.");
  if (memberKind === "professional" && nombre.length < 2) {
    return jsonError(400, "Escribe el nombre del profesional.");
  }
  if (specialty.length > 120 || licenseNumber.length > 80) {
    return jsonError(400, "Revisa la especialidad o la cédula profesional.");
  }
  if (!/^[0-9 +().-]{0,40}$/.test(contactPhone)) {
    return jsonError(400, "El WhatsApp solo puede llevar números y los signos + ( ) - .");
  }
  if (memberKind === "professional" && !branchId) {
    return jsonError(400, "Selecciona la primera sucursal del profesional.");
  }

  if (branchId) {
    const { data: branch, error: branchErr } = await admin
      .from("smyl_branches")
      .select("id")
      .eq("tenant_id", tenant.id)
      .eq("id", branchId)
      .eq("active", true)
      .maybeSingle();
    if (branchErr) {
      console.error("[invite-staff] error verificando sucursal:", branchErr.message);
      return jsonError(500, "No se pudo verificar la sucursal.");
    }
    if (!branch) return jsonError(400, "La sucursal no existe o está inactiva.");
  }

  const { data: invitation, error: invitationErr } = await admin
    .from("smyl_staff_invitations")
    .insert({
      tenant_id: tenant.id,
      email,
      display_name: nombre || email,
      member_kind: memberKind,
      specialty,
      license_number: licenseNumber,
      branch_id: branchId || null,
      ...(contactPhone ? { contact_phone: contactPhone, contact_phone_public: contactPhonePublic } : {}),
      invited_by: user.id,
    })
    .select("id")
    .single();

  if (invitationErr || !invitation) {
    const duplicate = invitationErr?.code === "23505";
    console.error("[invite-staff] error registrando invitación:", invitationErr?.message);
    return jsonError(
      duplicate ? 409 : 500,
      duplicate
        ? "Ya existe una invitación pendiente para ese correo."
        : "No se pudo preparar la invitación. Intenta de nuevo."
    );
  }

  const { error: inviteErr } = await admin.auth.admin.inviteUserByEmail(email, {
    data: {
      tenant_id_invitado: tenant.id,
      nombre: nombre || undefined,
      smyl_invitation_id: invitation.id,
      smyl_member_kind: memberKind,
    },
    redirectTo: `${APP_URL}/app.html?invite=1`,
  });

  if (inviteErr) {
    await admin.from("smyl_staff_invitations").delete().eq("id", invitation.id).eq("tenant_id", tenant.id);
    console.error("[invite-staff] error invitando:", inviteErr.message);
    // Supabase regresa este mensaje cuando el correo ya tiene cuenta --
    // vale la pena distinguirlo del resto para no confundir al dueño.
    const yaExiste = /already.*registered|already exists/i.test(inviteErr.message);
    return jsonError(
      400,
      yaExiste
        ? "Ese correo ya tiene una cuenta en Smyl -- no se puede reinvitar."
        : "No se pudo enviar la invitación: " + inviteErr.message
    );
  }

  return new Response(JSON.stringify({ ok: true, email, invitation_id: invitation.id, member_kind: memberKind }), {
    headers: { ...CORS, "Content-Type": "application/json" },
  });
});
