-- SMYL · Entrevista inicial SIN paciente: métricas de abandono (solo conteos, sin datos personales).
-- La clínica ve, de los enlaces creados en los últimos 7, 30 o 90 días: cuántos se abrieron, hasta qué paso llegaron las personas,
-- en cuál se quedan las que no terminaron y cuántas enviaron. Nunca se devuelve nombre, teléfono, correo, respuestas ni transcripción.
-- Aditiva e idempotente: solo agrega una función de lectura (no crea columnas, no toca datos, no reemplaza funciones).
--
--  * Mismo control que «Sin terminar»: sesión, patients.manage (42501) y alcance por sucursal (smyl_branch_access) validados aquí.
--  * p_days solo puede ser 7, 30 o 90 (otro valor: 22023).
--  * Límite conocido: la depuración (smyl_purge_expired_interview_intakes) y revocar borran contact, answers y device_hash, y quitan
--    urgent_alert al vencer/revocar/rechazar. Las marcas que SOBREVIVEN son status, submitted_at, reviewed_at, privacy_consent_at y
--    voice (consent_at). Por eso:
--      opened  = device_hash no nulo, o privacy_consent_at, o voice, o submitted_at, o status in_progress/submitted/accepted/rejected.
--      contact = contact no nulo, o enviada (submitted_at / estado submitted, accepted, rejected). Una entrevista vencida o revocada
--                que dejó datos y ya fue depurada cuenta como creada (y, si aceptó el aviso, como «aviso»), pero no como «datos».
--      urgent  = urgent_alert no nulo: no cuenta las ya vencidas, revocadas, rechazadas ni depuradas.
--      stage2_skipped = answers->>'stage2' = 'skipped' (las respuestas se borran al depurar).

begin;

create or replace function public.smyl_interview_intake_metrics(p_days integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_since timestamptz;
  v_out jsonb;
begin
  if auth.uid() is null or v_tenant is null or not public.smyl_has_permission(v_tenant, 'patients.manage') then
    raise exception using errcode = '42501', message = 'No tienes permiso para ver las entrevistas iniciales.';
  end if;
  if p_days is null or p_days not in (7, 30, 90) then
    raise exception using errcode = '22023', message = 'El periodo debe ser de 7, 30 o 90 días.';
  end if;
  v_since := clock_timestamp() - make_interval(days => p_days);
  select jsonb_build_object(
    'days', p_days,
    'created', count(*),
    'opened', count(*) filter (where z.opened),
    'privacy', count(*) filter (where z.privacy),
    'contact', count(*) filter (where z.has_contact),
    'voice', count(*) filter (where z.voice_ok),
    'submitted', count(*) filter (where z.sent),
    'reviewed', count(*) filter (where z.reviewed),
    'stage2_skipped', count(*) filter (where z.stage2_skipped),
    'urgent', count(*) filter (where z.urgent),
    'revoked', count(*) filter (where z.revoked),
    'expired_unsent', count(*) filter (where z.expired_unsent),
    'stopped', jsonb_build_object(
      'aviso', count(*) filter (where z.step = 'aviso'),
      'datos', count(*) filter (where z.step = 'datos'),
      'preguntas', count(*) filter (where z.step = 'preguntas'),
      'voz', count(*) filter (where z.step = 'voz'),
      'cortada', count(*) filter (where z.step = 'cortada'),
      'resumen', count(*) filter (where z.step = 'resumen')
    )
  ) into v_out
  from (
    select
      (i.device_hash is not null or i.privacy_consent_at is not null or i.voice is not null or i.submitted_at is not null
         or i.status in ('in_progress','submitted','accepted','rejected')) as opened,
      (i.privacy_consent_at is not null) as privacy,
      (i.contact is not null or i.submitted_at is not null or i.status in ('submitted','accepted','rejected')) as has_contact,
      (coalesce(i.voice->>'consent_at', '') <> '') as voice_ok,
      (i.submitted_at is not null or i.status in ('submitted','accepted','rejected')) as sent,
      (i.status in ('accepted','rejected')) as reviewed,
      (i.answers->>'stage2' = 'skipped') as stage2_skipped,
      (i.urgent_alert is not null) as urgent,
      (i.status = 'revoked') as revoked,
      (i.submitted_at is null
         and (i.status = 'expired' or (i.status in ('sent','in_progress') and i.expires_at <= clock_timestamp()))) as expired_unsent,
      -- Abiertas, no enviadas y vigentes: el mismo paso que «Sin terminar» (smyl_interview_intake_unfinished_list).
      case
        when i.status in ('sent','in_progress') and i.expires_at > clock_timestamp() and i.purged_at is null and i.device_hash is not null then
          case
            when i.privacy_consent_at is null then 'aviso'
            when i.contact is null then 'datos'
            when i.voice_review is not null then 'resumen'
            when i.voice->>'suspended' = 'true' or i.voice->>'abandoned' = 'true' then 'cortada'
            when coalesce(i.voice->>'started_at', '') <> '' then 'voz'
            else 'preguntas'
          end
      end as step
    from public.smyl_interview_intakes i
    where i.tenant_id = v_tenant
      and i.created_at >= v_since
      and public.smyl_branch_access(v_tenant, i.branch_id)
  ) z;
  return v_out;
end;
$$;

revoke all on function public.smyl_interview_intake_metrics(integer) from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_metrics(integer) to authenticated;

commit;
