-- SMYL · Entrevista inicial SIN paciente: «Sin terminar» (seguimiento de entrevistas empezadas y no enviadas).
-- Por privacidad la clínica no ve nombre ni teléfono hasta que la persona envía. Esta migración añade un permiso OPCIONAL, pedido en la página
-- pública: «Si no termino la entrevista, la clínica puede llamarme». Solo de quien lo autorizó se muestran nombre y teléfono; de los demás,
-- únicamente en qué paso se quedaron. Nunca se devuelven respuestas de salud, transcripción, alertas ni correo. Aditiva e idempotente.
--
--  * Columnas nuevas en smyl_interview_intakes: followup_ok_at (nula = no autorizó), followup_done_at, followup_done_by. La tabla ya tiene RLS y
--    `revoke all` para anon/authenticated: solo se leen mediante las funciones de abajo.
--  * smyl_interview_intake_followup: pública (service_role); guarda o retira la autorización con la guardia de enlace + dispositivo.
--  * smyl_interview_intake_unfinished_list / _followup_done: clínica (patients.manage + alcance de sucursal), igual que «Por revisar».
--  * No se reemplaza ninguna función existente: la depuración ya anula contacto al vencer/revocar y la lista excluye vencidas y depuradas.

begin;

alter table public.smyl_interview_intakes
  add column if not exists followup_ok_at timestamptz,
  add column if not exists followup_done_at timestamptz,
  add column if not exists followup_done_by uuid;

-- Público (service_role): la persona autoriza (o retira) que la clínica la llame si no termina --------------------------------------------
create or replace function public.smyl_interview_intake_followup(p_id uuid, p_device_hash text, p_ok boolean)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
begin
  if v.id is null then return jsonb_build_object('ok', false); end if;
  update public.smyl_interview_intakes
  set followup_ok_at = case when p_ok is true then clock_timestamp() else null end,
      -- Una autorización nueva reabre el seguimiento (un «Ya la contactamos» anterior no aplica a la nueva).
      followup_done_at = case when p_ok is true and v.followup_ok_at is null then null else followup_done_at end,
      followup_done_by = case when p_ok is true and v.followup_ok_at is null then null else followup_done_by end,
      updated_at = clock_timestamp()
  where id = v.id;
  return jsonb_build_object('ok', true);
end;
$$;

-- Clínica: entrevistas empezadas y no enviadas (hasta 50, la de actividad más reciente primero) -----------------------------------------
create or replace function public.smyl_interview_intake_unfinished_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_items jsonb;
begin
  if auth.uid() is null or v_tenant is null or not public.smyl_has_permission(v_tenant, 'patients.manage') then
    raise exception using errcode = '42501', message = 'No tienes permiso para ver las entrevistas iniciales.';
  end if;
  select coalesce(jsonb_agg(x.item order by x.last_at desc, x.row_id), '[]'::jsonb) into v_items
  from (
    select y.last_at, y.id as row_id,
           jsonb_build_object(
             'id', y.id,
             'branch_id', y.branch_id,
             'branch_name', y.branch_name,
             'created_at', y.created_at,
             'expires_at', y.expires_at,
             'last_at', y.last_at,
             'step', y.step,
             'followup_ok', y.shown,
             'followup_done_at', y.followup_done_at,
             'nombre', case when y.shown then nullif(btrim(coalesce(y.contact->>'nombre', '')), '') end,
             'apellido', case when y.shown then nullif(btrim(coalesce(y.contact->>'apellido', '')), '') end,
             'telefono', case when y.shown then nullif(btrim(coalesce(y.contact->>'telefono', '')), '') end
           ) as item
    from (
      select i.id, i.branch_id, b.name as branch_name, i.created_at, i.expires_at, i.contact, i.followup_ok_at, i.followup_done_at,
             -- Datos personales solo si autorizó el seguimiento Y ya aceptó el aviso de privacidad (el servidor no impone el orden de los pasos).
             (i.followup_ok_at is not null and i.privacy_consent_at is not null and i.contact is not null) as shown,
             greatest(i.updated_at,
                      case when coalesce(i.voice->>'last_at', '') ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$'
                           then (i.voice->>'last_at')::timestamptz else i.updated_at end) as last_at,
             case
               when i.privacy_consent_at is null then 'aviso'
               when i.contact is null then 'datos'
               when i.voice_review is not null then 'resumen'
               when i.voice->>'suspended' = 'true' or i.voice->>'abandoned' = 'true' then 'cortada'
               when coalesce(i.voice->>'started_at', '') <> '' then 'voz'
               else 'preguntas'
             end as step
      from public.smyl_interview_intakes i
      join public.smyl_branches b on b.tenant_id = i.tenant_id and b.id = i.branch_id
      where i.tenant_id = v_tenant
        and i.status in ('sent','in_progress')
        and i.expires_at > clock_timestamp()
        and i.purged_at is null
        and i.device_hash is not null
        and public.smyl_branch_access(v_tenant, i.branch_id)
    ) y
    order by y.last_at desc, y.id
    limit 50
  ) x;
  return v_items;
end;
$$;

-- Clínica: marcar «Ya la contactamos»; idempotente ---------------------------------------------------------------------------------------
create or replace function public.smyl_interview_intake_followup_done(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v public.smyl_interview_intakes;
begin
  if auth.uid() is null or v_tenant is null or not public.smyl_has_permission(v_tenant, 'patients.manage') then
    raise exception using errcode = '42501', message = 'No tienes permiso para atender entrevistas iniciales.';
  end if;
  select * into v from public.smyl_interview_intakes where tenant_id = v_tenant and id = p_id for update;
  -- Fuera de alcance responde igual que «no existe».
  if not found or not public.smyl_branch_access(v_tenant, v.branch_id) then
    raise exception using errcode = 'P0002', message = 'La entrevista no existe o no tienes acceso.';
  end if;
  -- Solo entrevistas abiertas (no enviadas, revocadas, vencidas ni depuradas) y con seguimiento autorizado.
  if v.followup_ok_at is null or v.privacy_consent_at is null or v.status not in ('sent','in_progress')
     or v.expires_at <= clock_timestamp() or v.purged_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'no_followup');
  end if;
  if v.followup_done_at is null then
    update public.smyl_interview_intakes
    set followup_done_at = clock_timestamp(), followup_done_by = auth.uid(), updated_at = clock_timestamp()
    where id = v.id;
    -- Huella duradera de quién contactó y cuándo (sin nombre ni teléfono).
    insert into public.smyl_audit_events(tenant_id, actor_id, action, entity_type, entity_id, before_data, after_data)
    values (v_tenant, auth.uid(), 'update', 'smyl_interview_intake_followup_done', v.id::text,
            jsonb_build_object('followup_ok_at', v.followup_ok_at), jsonb_build_object('contacted', true));
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.smyl_interview_intake_followup(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_followup(uuid, text, boolean) to service_role;
revoke all on function public.smyl_interview_intake_unfinished_list() from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_unfinished_list() to authenticated;
revoke all on function public.smyl_interview_intake_followup_done(uuid) from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_followup_done(uuid) to authenticated;

commit;
