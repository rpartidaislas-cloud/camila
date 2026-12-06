-- SMYL · Entrevista inicial: «Sin terminar» recuerda cuándo se mandó el recordatorio por WhatsApp.
-- El botón «Recordarle por WhatsApp» abre WhatsApp en el celular de quien lo toca (SMYL no envía nada). Para que otra persona de la clínica
-- no mande el mismo recordatorio sin saberlo, al tocarlo se anota la fecha, quién lo abrió y cuántas veces. No guarda el texto ni el teléfono.
-- Aditiva e idempotente.
--
--  * Columnas nuevas en smyl_interview_intakes: followup_reminded_at, followup_reminded_by, followup_reminders (contador).
--  * smyl_interview_intake_followup_reminded(p_id): clínica (patients.manage + alcance de sucursal), mismas condiciones que «Ya la contactamos».
--    Deja huella en smyl_audit_events (sin nombre ni teléfono).
--  * smyl_interview_intake_unfinished_list: copia fiel de 20270115100000 que además devuelve followup_reminded_at y followup_reminders
--    (solo de quien autorizó el seguimiento).

begin;

alter table public.smyl_interview_intakes
  add column if not exists followup_reminded_at timestamptz,
  add column if not exists followup_reminded_by uuid,
  add column if not exists followup_reminders integer not null default 0;

-- Clínica: anotar que se abrió un recordatorio por WhatsApp ------------------------------------------------------------------------------
create or replace function public.smyl_interview_intake_followup_reminded(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v public.smyl_interview_intakes;
  v_now timestamptz := clock_timestamp();
begin
  if auth.uid() is null or v_tenant is null or not public.smyl_has_permission(v_tenant, 'patients.manage') then
    raise exception using errcode = '42501', message = 'No tienes permiso para atender entrevistas iniciales.';
  end if;
  select * into v from public.smyl_interview_intakes where tenant_id = v_tenant and id = p_id for update;
  -- Fuera de alcance responde igual que «no existe».
  if not found or not public.smyl_branch_access(v_tenant, v.branch_id) then
    raise exception using errcode = 'P0002', message = 'La entrevista no existe o no tienes acceso.';
  end if;
  -- Mismas condiciones que «Ya la contactamos»: abierta, vigente, sin depurar, con seguimiento autorizado y datos de contacto.
  if v.followup_ok_at is null or v.privacy_consent_at is null or v.contact is null or v.status not in ('sent','in_progress')
     or v.expires_at <= v_now or v.purged_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'no_followup');
  end if;
  update public.smyl_interview_intakes
  set followup_reminded_at = v_now, followup_reminded_by = auth.uid(),
      followup_reminders = least(coalesce(followup_reminders, 0) + 1, 1000)
  where id = v.id;
  insert into public.smyl_audit_events(tenant_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_tenant, auth.uid(), 'update', 'smyl_interview_intake_followup_reminded', v.id::text,
          jsonb_build_object('followup_reminders', coalesce(v.followup_reminders, 0)), jsonb_build_object('channel', 'whatsapp'));
  return jsonb_build_object('ok', true, 'reminded_at', v_now, 'reminders', least(coalesce(v.followup_reminders, 0) + 1, 1000));
end;
$$;

-- Clínica: «Sin terminar» con la fecha del último recordatorio ---------------------------------------------------------------------------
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
             -- smyl:recordatorio-whatsapp: cuándo se abrió el último recordatorio por WhatsApp y cuántas veces (sin quién ni el texto).
             'followup_reminded_at', case when y.shown then y.followup_reminded_at end,
             'followup_reminders', case when y.shown then y.followup_reminders else 0 end,
             'nombre', case when y.shown then nullif(btrim(coalesce(y.contact->>'nombre', '')), '') end,
             'apellido', case when y.shown then nullif(btrim(coalesce(y.contact->>'apellido', '')), '') end,
             'telefono', case when y.shown then nullif(btrim(coalesce(y.contact->>'telefono', '')), '') end
           ) as item
    from (
      select i.id, i.branch_id, b.name as branch_name, i.created_at, i.expires_at, i.contact, i.followup_ok_at, i.followup_done_at,
             i.followup_reminded_at, coalesce(i.followup_reminders, 0) as followup_reminders,
             -- Datos personales solo si autorizó el seguimiento Y ya aceptó el aviso de privacidad (el servidor no impone el orden de los pasos).
             (i.followup_ok_at is not null and i.privacy_consent_at is not null and i.contact is not null) as shown,
             greatest(i.updated_at,
                      case when coalesce(i.voice->>'last_at', '') ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$'
                           then (i.voice->>'last_at')::timestamptz else i.updated_at end) as last_at,
             case
               when i.privacy_consent_at is null then 'aviso'
               -- smyl:datos-por-voz: con MILA los datos se piden por voz; si la conversación ya empezó y aún no hay datos confirmados, el paso es «datos_voz».
               when i.contact is null and coalesce(i.voice->>'started_at', '') <> '' then 'datos_voz'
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

revoke all on function public.smyl_interview_intake_followup_reminded(uuid) from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_followup_reminded(uuid) to authenticated;
revoke all on function public.smyl_interview_intake_unfinished_list() from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_unfinished_list() to authenticated;

commit;
