-- WhatsApp de soporte de la plataforma: dato editable desde la consola de LANA, visible para las clínicas.
-- Aditiva e idempotente. No guarda ningún número en el código: la tabla nace vacía (sin número = sin enlace en la app).
--
--   1. smyl_platform_settings            ajustes de la plataforma (clave → jsonb). RLS activa, sin permisos directos.
--   2. smyl_platform_support_get()       solo rol de servicio (Edge Function smyl-platform): { whatsapp, updated_at }.
--   3. smyl_platform_support_set(...)    solo rol de servicio: guarda o borra el número (solo dígitos, 11 a 15).
--   4. smyl_platform_log_action(...)     se reemplaza para aceptar también 'platform_support_set' (sin clínica).
--   5. smyl_support_contact()            usuarios autenticados de una clínica: SOLO { whatsapp }. Nada más.
--
-- Requiere 20261217110000 (bitácora) y 20270108100000 (smyl_platform_log_action).
-- Aplicar a mano en Supabase → SQL Editor.

begin;

-- 1. Ajustes de la plataforma ---------------------------------------------------------------------------------------------
create table if not exists public.smyl_platform_settings (
  key text primary key check (char_length(key) between 1 and 80),
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text check (updated_by is null or char_length(updated_by) between 1 and 200)
);
alter table public.smyl_platform_settings enable row level security;
revoke all on public.smyl_platform_settings from public, anon, authenticated;
grant select, insert, update on public.smyl_platform_settings to service_role;

-- 2. Leer (consola) -------------------------------------------------------------------------------------------------------
create or replace function public.smyl_platform_support_get()
returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare
  s public.smyl_platform_settings%rowtype;
begin
  select * into s from public.smyl_platform_settings where key = 'support_whatsapp';
  if not found or jsonb_typeof(s.value) <> 'string' or coalesce(s.value #>> '{}', '') !~ '^[0-9]{11,15}$' then
    return jsonb_build_object('whatsapp', null, 'updated_at', case when found then s.updated_at else null end);
  end if;
  return jsonb_build_object('whatsapp', s.value #>> '{}', 'updated_at', s.updated_at);
end;
$$;
revoke all on function public.smyl_platform_support_get() from public, anon, authenticated;
grant execute on function public.smyl_platform_support_get() to service_role;

-- 3. Guardar o borrar (consola) -------------------------------------------------------------------------------------------
-- La Edge Function ya normaliza (10 dígitos → prefijo 52); aquí se vuelve a exigir solo dígitos, 11 a 15, o null.
-- Borrar deja la fila con "null" JSON para conservar la fecha del último cambio.
create or replace function public.smyl_platform_support_set(p_whatsapp text, p_actor text)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_actor text := btrim(coalesce(p_actor, ''));
  v_num text := nullif(btrim(coalesce(p_whatsapp, '')), '');
begin
  if char_length(v_actor) < 1 or char_length(v_actor) > 200 then
    raise exception using errcode = '22023', message = 'Falta quién realiza la acción.';
  end if;
  if v_num is not null and v_num !~ '^[0-9]{11,15}$' then
    raise exception using errcode = '22023', message = 'El número no es válido.';
  end if;
  insert into public.smyl_platform_settings (key, value, updated_at, updated_by)
  values ('support_whatsapp', case when v_num is null then 'null'::jsonb else to_jsonb(v_num) end, now(), v_actor)
  on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  return jsonb_build_object('whatsapp', v_num);
end;
$$;
revoke all on function public.smyl_platform_support_set(text, text) from public, anon, authenticated;
grant execute on function public.smyl_platform_support_set(text, text) to service_role;

-- 4. Bitácora: acción nueva sin clínica ------------------------------------------------------------------------------------
alter table public.smyl_platform_audit drop constraint if exists smyl_platform_audit_action_check;
alter table public.smyl_platform_audit add constraint smyl_platform_audit_action_check
  check (action in ('clinic_suspend', 'clinic_reactivate', 'lead_create', 'lead_update', 'clinic_mark_internal', 'clinic_unmark_internal',
                    'clinic_set_expiry', 'clinic_set_plan', 'clinic_set_storage_limit',
                    'clinic_cancel_renewal', 'clinic_resume_renewal', 'clinic_send_access', 'lead_invite',
                    'platform_support_set'));

create or replace function public.smyl_platform_log_action(p_action text, p_tenant uuid, p_lead uuid, p_motivo text, p_actor text, p_after jsonb)
returns void
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_motivo text := btrim(coalesce(p_motivo, ''));
  v_actor text := btrim(coalesce(p_actor, ''));
begin
  if p_action is null or p_action not in ('clinic_cancel_renewal', 'clinic_resume_renewal', 'clinic_send_access', 'lead_invite', 'platform_support_set') then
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
  if p_action not in ('lead_invite', 'platform_support_set') and p_tenant is null then
    raise exception using errcode = '22023', message = 'Falta la clínica.';
  end if;
  insert into public.smyl_platform_audit (actor, action, tenant_id, lead_id, motivo, after)
  values (v_actor, p_action, p_tenant, p_lead, v_motivo, p_after);
end;
$$;
revoke all on function public.smyl_platform_log_action(text, uuid, uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.smyl_platform_log_action(text, uuid, uuid, text, text, jsonb) to service_role;

-- 5. Lectura para las clínicas --------------------------------------------------------------------------------------------
-- Solo devuelve { whatsapp } (dígitos o null). No expone la tabla, la fecha ni quién lo cambió.
create or replace function public.smyl_support_contact()
returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare
  v text;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Inicia sesión para continuar.';
  end if;
  select s.value #>> '{}' into v from public.smyl_platform_settings s
   where s.key = 'support_whatsapp' and jsonb_typeof(s.value) = 'string';
  if v is null or v !~ '^[0-9]{11,15}$' then v := null; end if;
  return jsonb_build_object('whatsapp', v);
end;
$$;
revoke all on function public.smyl_support_contact() from public, anon;
grant execute on function public.smyl_support_contact() to authenticated, service_role;

commit;
