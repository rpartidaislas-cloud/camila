-- Registro de recordatorios de cobro idempotente por envío.
--
-- Por qué: el chat guarda cifrado en el dispositivo cada envío pendiente. Si la app se cierra después de enviar la
-- plantilla de cobro pero antes de registrar el recordatorio, al reabrir el registro no se repetía (para no duplicarlo)
-- y el tope semanal de recordatorios no lo contaba. Con una llave por envío (la misma client_request_id del mensaje)
-- el chat puede registrar de nuevo al conciliar sin riesgo de duplicar: la segunda llamada devuelve la fecha original.
--
-- Aditiva: columna nueva opcional y un índice único parcial. Las llamadas sin p_request_key se comportan igual que antes.
-- Reemplaza smyl_log_collection_reminder(uuid,text,uuid) (única definición: 20261108100000) por la versión con un
-- cuarto parámetro opcional; se quita la firma anterior para que las llamadas con tres argumentos no sean ambiguas.
begin;
set local lock_timeout = '4s';

alter table public.smyl_collection_reminders add column if not exists request_key uuid;
create unique index if not exists smyl_collection_reminders_request_key_idx
  on public.smyl_collection_reminders (tenant_id, request_key) where request_key is not null;

drop function if exists public.smyl_log_collection_reminder(uuid, text, uuid);

create or replace function public.smyl_log_collection_reminder(
  p_patient_id uuid,
  p_template text,
  p_conversation_id uuid default null,
  p_request_key uuid default null
)
returns timestamptz
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
-- smyl:cobro-idempotente
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_at timestamptz := now();
  v_prior timestamptz;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'messages.respond') then
    raise exception using errcode = '42501', message = 'No tienes permiso para registrar este envío.';
  end if;
  if p_patient_id is null or not exists (select 1 from public.camila_pacientes p where p.tenant_id = v_tenant and p.id = p_patient_id) then
    raise exception using errcode = 'P0002', message = 'El paciente no existe en tu clínica.';
  end if;
  if coalesce(p_template, '') !~ '^[a-z0-9_]{1,80}$' then
    raise exception using errcode = '22023', message = 'Plantilla no válida.';
  end if;
  if p_request_key is not null then
    select r.sent_at into v_prior from public.smyl_collection_reminders r
      where r.tenant_id = v_tenant and r.request_key = p_request_key;
    if found then
      -- La misma llave solo vale para el mismo envío: otro paciente u otra plantilla es un error, no un duplicado.
      if not exists (select 1 from public.smyl_collection_reminders r where r.tenant_id = v_tenant and r.request_key = p_request_key
          and r.patient_id = p_patient_id and r.template_name = p_template) then
        raise exception using errcode = '22023', message = 'Este envío ya se registró con otros datos.';
      end if;
      return v_prior;
    end if;
  end if;
  -- Tope de seguridad contra bucles del cliente: 200 registros por usuario y hora.
  if (select count(*) from public.smyl_collection_reminders r where r.sent_by = auth.uid() and r.sent_at > now() - interval '1 hour') >= 200 then
    return v_at;
  end if;
  insert into public.smyl_collection_reminders (tenant_id, patient_id, conversation_id, template_name, sent_by, sent_at, request_key)
  values (v_tenant, p_patient_id, p_conversation_id, p_template, auth.uid(), v_at, p_request_key)
  on conflict (tenant_id, request_key) where request_key is not null do nothing;
  if not found then
    -- Otra llamada con la misma llave ganó la carrera: misma validación que arriba.
    select r.sent_at into v_prior from public.smyl_collection_reminders r where r.tenant_id = v_tenant and r.request_key = p_request_key
      and r.patient_id = p_patient_id and r.template_name = p_template;
    if not found then
      raise exception using errcode = '22023', message = 'Este envío ya se registró con otros datos.';
    end if;
    return v_prior;
  end if;
  return v_at;
end;
$function$;

revoke all on function public.smyl_log_collection_reminder(uuid, text, uuid, uuid) from public, anon;
grant execute on function public.smyl_log_collection_reminder(uuid, text, uuid, uuid) to authenticated;

commit;
