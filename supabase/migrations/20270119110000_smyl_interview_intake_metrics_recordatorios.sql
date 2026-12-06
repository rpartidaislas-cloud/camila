-- SMYL · Entrevista inicial: «Resumen» mide si sirven los recordatorios por WhatsApp y «Ya la contactamos».
-- smyl_interview_intake_metrics: copia fiel de 20270115100000 que además cuenta, de los enlaces creados en el periodo, a cuántas personas
-- se les abrió un recordatorio (followup_reminders > 0, columna de 20270118110000) o se marcó «Ya la contactamos», y cuántas de esas
-- enviaron la entrevista. Solo conteos: no devuelve nombres, teléfonos ni respuestas. Mismos permisos y alcance que antes. Idempotente.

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
    -- smyl:medir-recordatorios: a cuántas se les abrió un recordatorio por WhatsApp o se marcó «Ya la contactamos», y cuántas de esas
    -- terminaron después (solo se puede recordar o contactar antes de enviar, así que «enviada» implica «después»).
    'reminded', count(*) filter (where z.reminded),
    'reminded_submitted', count(*) filter (where z.reminded and z.sent),
    'contacted', count(*) filter (where z.contacted),
    'contacted_submitted', count(*) filter (where z.contacted and z.sent),
    'stopped', jsonb_build_object(
      'aviso', count(*) filter (where z.step = 'aviso'),
      'datos', count(*) filter (where z.step = 'datos'),
      'datos_voz', count(*) filter (where z.step = 'datos_voz'),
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
      (coalesce(i.followup_reminders, 0) > 0) as reminded,
      (i.followup_done_at is not null) as contacted,
      (i.status = 'revoked') as revoked,
      (i.submitted_at is null
         and (i.status = 'expired' or (i.status in ('sent','in_progress') and i.expires_at <= clock_timestamp()))) as expired_unsent,
      -- Abiertas, no enviadas y vigentes: el mismo paso que «Sin terminar» (smyl_interview_intake_unfinished_list).
      case
        when i.status in ('sent','in_progress') and i.expires_at > clock_timestamp() and i.purged_at is null and i.device_hash is not null then
          case
            when i.privacy_consent_at is null then 'aviso'
            -- smyl:datos-por-voz: igual que «Sin terminar».
            when i.contact is null and coalesce(i.voice->>'started_at', '') <> '' then 'datos_voz'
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
