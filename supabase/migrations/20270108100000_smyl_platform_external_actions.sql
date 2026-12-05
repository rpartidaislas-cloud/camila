-- SMYL · Consola de la plataforma, fase 1b: acciones que salen de la base de datos (Openpay y correo de acceso).
--
-- La Edge Function `smyl-platform` cancela/reanuda la renovación en Openpay, reenvía el correo de acceso al titular e invita a un
-- prospecto. Esas acciones NO ocurren dentro de la base, así que aquí solo se agregan:
--   1. Cuatro acciones nuevas en la bitácora: clinic_cancel_renewal, clinic_resume_renewal, clinic_send_access, lead_invite
--      (se conservan las 9 anteriores).
--   2. smyl_platform_clinic_owner(uuid)        correo (de auth.users) y estado del titular de la clínica. P0002 si no existe.
--   3. smyl_platform_lead_for_invite(uuid)     datos del prospecto SOLO si se le puede invitar. P0002 si no existe;
--                                              P0001 (mensaje fijo) si ya tiene clínica, está descartado/convertido o su correo no sirve.
--   4. smyl_platform_log_action(...)           registra en la bitácora SOLO esas 4 acciones (las demás las escriben sus funciones).
-- No cambia ni borra datos de clínicas, pacientes o prospectos. Todas las funciones: solo rol de servicio.
--
-- Requiere 20261217110000 y 20270107100000. Aplicar a mano en Supabase → SQL Editor.

begin;

-- 1. Bitácora: acciones nuevas ------------------------------------------------------------------------------------------
alter table public.smyl_platform_audit drop constraint if exists smyl_platform_audit_action_check;
alter table public.smyl_platform_audit add constraint smyl_platform_audit_action_check
  check (action in ('clinic_suspend', 'clinic_reactivate', 'lead_create', 'lead_update', 'clinic_mark_internal', 'clinic_unmark_internal',
                    'clinic_set_expiry', 'clinic_set_plan', 'clinic_set_storage_limit',
                    'clinic_cancel_renewal', 'clinic_resume_renewal', 'clinic_send_access', 'lead_invite'));

-- 2. Titular de la clínica ----------------------------------------------------------------------------------------------
-- El titular es el usuario cuyo id es el de la clínica (así lo crea camila_crear_tenant_en_signup). Solo devuelve lo mínimo.
create or replace function public.smyl_platform_clinic_owner(p_tenant uuid)
returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare
  t public.camila_tenants;
  v_email text;
begin
  select * into t from public.camila_tenants where id = p_tenant;
  if not found then raise exception using errcode = 'P0002', message = 'La clínica no existe.'; end if;
  select u.email::text into v_email from auth.users u where u.id = p_tenant;
  return jsonb_build_object('id', t.id, 'email', nullif(btrim(coalesce(v_email, '')), ''), 'activo', t.activo, 'internal', t.is_internal);
end;
$$;
revoke all on function public.smyl_platform_clinic_owner(uuid) from public, anon, authenticated;
grant execute on function public.smyl_platform_clinic_owner(uuid) to service_role;

-- 3. Prospecto invitable ------------------------------------------------------------------------------------------------
create or replace function public.smyl_platform_lead_for_invite(p_lead uuid)
returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare
  l public.smyl_platform_leads;
  v_email text;
begin
  select * into l from public.smyl_platform_leads where id = p_lead;
  if not found then raise exception using errcode = 'P0002', message = 'El prospecto no existe.'; end if;
  v_email := lower(btrim(coalesce(l.email, '')));
  if l.tenant_id is not null or l.etapa in ('descartado', 'convertido') or v_email = '' or v_email like '%.invalid' then
    raise exception using errcode = 'P0001', message = 'El prospecto no se puede invitar.';
  end if;
  -- Un correo que ya tiene usuario (titular, personal o una invitación de personal sin aceptar) no se invita: Supabase
  -- reenviaría la invitación existente en vez de crear una clínica.
  if exists (select 1 from auth.users u where lower(btrim(coalesce(u.email::text, ''))) = v_email) then
    raise exception using errcode = '23505', message = 'Ese correo ya tiene una cuenta en SMYL.';
  end if;
  return jsonb_build_object('email', v_email, 'nombre', l.nombre, 'clinica', l.clinica, 'etapa', l.etapa, 'tenant_id', l.tenant_id);
end;
$$;
revoke all on function public.smyl_platform_lead_for_invite(uuid) from public, anon, authenticated;
grant execute on function public.smyl_platform_lead_for_invite(uuid) to service_role;

-- 4. Bitácora de acciones externas --------------------------------------------------------------------------------------
-- Solo acepta las 4 acciones de esta fase: no sirve para falsificar clinic_suspend, clinic_set_plan, etc.
-- p_after nunca debe llevar correos completos (la Edge Function manda el correo enmascarado).
create or replace function public.smyl_platform_log_action(p_action text, p_tenant uuid, p_lead uuid, p_motivo text, p_actor text, p_after jsonb)
returns void
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_motivo text := btrim(coalesce(p_motivo, ''));
  v_actor text := btrim(coalesce(p_actor, ''));
begin
  if p_action is null or p_action not in ('clinic_cancel_renewal', 'clinic_resume_renewal', 'clinic_send_access', 'lead_invite') then
    raise exception using errcode = '22023', message = 'La acción no es válida.';
  end if;
  if char_length(v_motivo) < 3 or char_length(v_motivo) > 500 then
    raise exception using errcode = '22023', message = 'El motivo debe tener entre 3 y 500 caracteres.';
  end if;
  if char_length(v_actor) < 1 or char_length(v_actor) > 200 then
    raise exception using errcode = '22023', message = 'Falta quién realiza la acción.';
  end if;
  if p_action = 'lead_invite' and p_lead is null then
    raise exception using errcode = '22023', message = 'Falta el prospecto.';
  end if;
  if p_action <> 'lead_invite' and p_tenant is null then
    raise exception using errcode = '22023', message = 'Falta la clínica.';
  end if;
  insert into public.smyl_platform_audit (actor, action, tenant_id, lead_id, motivo, after)
  values (v_actor, p_action, p_tenant, p_lead, v_motivo, p_after);
end;
$$;
revoke all on function public.smyl_platform_log_action(text, uuid, uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.smyl_platform_log_action(text, uuid, uuid, text, text, jsonb) to service_role;

commit;
