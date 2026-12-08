-- SMYL · Entrevista inicial SIN paciente: la voz ya no envía sola. Tras interpretar la conversación se guarda un BORRADOR
-- (voice_review) que la persona revisa por escrito y, si quiere, corrige con una nota; solo entonces «Enviar a la clínica» lo envía.
-- Sobre 20270104100000 y 20270105100000 (ya aplicadas; no se editan). Aditiva e idempotente.
--
--  * Columna nueva smyl_interview_intakes.voice_review (jsonb, nula). La tabla ya tiene RLS y `revoke all` para anon/authenticated:
--    el borrador solo lo lee/escribe service_role (la Edge Function) y NUNCA llega a la clínica antes de enviarse.
--  * El disparador de limpieza (smyl_interview_intake_voice_wipe) reemplaza su definición de 20270104100000 y además borra voice_review en
--    cuanto la entrevista deja de estar abierta (enviada por escrito, vencida, revocada, descartada, depurada). La guardia y la purga
--    anulan columnas temporales de voz de forma explícita, así que se reemplazan desde su ÚLTIMA definición (20270104100000; ninguna
--    migración posterior las redefine) con UNA sola adición: también anulan voice_review.
--  * smyl_interview_intake_voice_review: mismas precondiciones y validación que voice_finish; en vez de enviar guarda la historia
--    interpretada como borrador y borra transcripción y alertas temporales.
--  * smyl_interview_intake_voice_review_get: devuelve el borrador (para volver a mostrarlo si la persona cerró la página).
--  * smyl_interview_intake_voice_confirm: envía el borrador (más la nota de la persona, si la hay, en answers.patient_correction).
--  * Solo service_role. No se toca voice_start.

begin;

alter table public.smyl_interview_intakes
  add column if not exists voice_review jsonb check (voice_review is null or (jsonb_typeof(voice_review) = 'object' and char_length(voice_review::text) <= 60000));

-- Borra lo temporal cuando la entrevista ya no está abierta (misma función de 20270104100000, y ahora también el borrador) -----------------
create or replace function public.smyl_interview_intake_voice_wipe()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.status not in ('sent','in_progress') or new.purged_at is not null then
    new.voice_transcript := null;
    new.voice_alerts := null;
    new.voice_review := null;
  end if;
  return new;
end;
$$;
revoke all on function public.smyl_interview_intake_voice_wipe() from public, anon, authenticated;

-- Guardia (última definición: 20270104100000): idéntica, salvo que un enlace vencido tampoco conserva el borrador de revisión ------------
create or replace function public.smyl_interview_intake_guard(p_id uuid, p_device_hash text)
returns public.smyl_interview_intakes
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes;
  v_none public.smyl_interview_intakes;
begin
  if p_id is null or p_device_hash is null or p_device_hash !~ '^[0-9a-f]{64}$' then return v_none; end if;
  select * into v from public.smyl_interview_intakes where id = p_id for update;
  if not found then return v_none; end if;
  if v.status in ('sent','in_progress') and v.expires_at <= clock_timestamp() then
    if v.voice_transcript is not null or v.voice_alerts is not null or v.voice_review is not null
       or (coalesce(v.voice->>'started_at', '') <> '' and coalesce(v.voice->>'finished_at', '') = '') then
      update public.smyl_interview_intakes
      set voice_transcript = null, voice_alerts = null, voice_review = null,
          voice = case when coalesce(v.voice->>'started_at', '') <> '' and coalesce(v.voice->>'finished_at', '') = ''
                       then v.voice || jsonb_build_object('finished_at', to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'expired', true)
                       else v.voice end,
          updated_at = clock_timestamp()
      where id = v.id;
    end if;
    return v_none;
  end if;
  if v.status not in ('sent','in_progress') or v.device_hash is null then
    return v_none;
  end if;
  if v.locked_until is not null and v.locked_until > clock_timestamp() then return v_none; end if;
  if not exists (select 1 from public.camila_tenants t where t.id = v.tenant_id and t.activo) then return v_none; end if;
  if v.device_hash <> p_device_hash then
    update public.smyl_interview_intakes
    set failed_attempts = failed_attempts + 1,
        locked_until = case when failed_attempts + 1 >= 10 then clock_timestamp() + interval '15 minutes' else locked_until end,
        updated_at = clock_timestamp()
    where id = v.id;
    return v_none;
  end if;
  return v;
end;
$$;
revoke all on function public.smyl_interview_intake_guard(uuid, text) from public, anon, authenticated;

-- Depuración (última definición: 20270104100000): idéntica, y además borra el borrador de revisión de las filas vencidas ------------------
create or replace function public.smyl_purge_expired_interview_intakes(p_limit integer default 250)
returns table(expired_links integer, wiped_rows integer)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_limit integer := coalesce(p_limit, 250);
  v_expired integer := 0;
  v_wiped integer := 0;
begin
  if v_limit < 1 or v_limit > 1000 then
    raise exception using errcode = '22023', message = 'El límite debe estar entre 1 y 1000.';
  end if;
  update public.smyl_interview_intakes
  set voice_transcript = null, voice_alerts = null, voice_review = null, updated_at = clock_timestamp()
  where status in ('sent','in_progress') and expires_at <= clock_timestamp()
    and (voice_transcript is not null or voice_alerts is not null or voice_review is not null);
  with candidates as (
    select i.id, i.status as old_status
    from public.smyl_interview_intakes i
    where i.purged_at is null
      and (
        (i.status in ('sent','in_progress','expired') and i.expires_at <= clock_timestamp())
        or (i.status in ('submitted','rejected','revoked','accepted') and i.retention_expires_at <= clock_timestamp())
      )
    order by i.retention_expires_at, i.id
    limit v_limit
    for update skip locked
  ), done as (
    update public.smyl_interview_intakes t
    set status = case when c.old_status in ('sent','in_progress','submitted') then 'expired' else t.status end,
        contact = null, answers = null, device_hash = null,
        purged_at = clock_timestamp(), updated_at = clock_timestamp()
    from candidates c
    where t.id = c.id
    returning c.old_status
  )
  select count(*) filter (where old_status in ('sent','in_progress','submitted')), count(*)
  into v_expired, v_wiped
  from done;
  return query select v_expired, v_wiped;
end;
$$;
revoke all on function public.smyl_purge_expired_interview_intakes(integer) from public, anon, authenticated;
grant execute on function public.smyl_purge_expired_interview_intakes(integer) to service_role;

-- Público: guardar lo interpretado como borrador para revisión (NO envía). p_history nulo = la interpretación falló ---------------------
create or replace function public.smyl_interview_intake_voice_review(p_id uuid, p_device_hash text, p_history jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
  v_review jsonb;
  v_fail boolean := false;
begin
  if v.id is null then return jsonb_build_object('ok', false); end if;
  if coalesce(v.voice->>'started_at', '') = '' or coalesce(v.voice->>'finished_at', '') = '' then
    return jsonb_build_object('ok', false, 'reason', 'no_voice');
  end if;
  if p_history is null or jsonb_typeof(p_history) = 'null' then
    v_fail := true;
  else
    if v.contact is null or v.privacy_consent_at is null then
      raise exception using errcode = '23514', message = 'Faltan tus datos o aceptar el aviso de privacidad.';
    end if;
    if jsonb_typeof(p_history) <> 'object'
       or jsonb_typeof(p_history->'document') is distinct from 'object'
       or jsonb_typeof(p_history->'coverage') is distinct from 'object'
       or (p_history->'source' is not null and p_history->>'source' is distinct from 'voice') then
      raise exception using errcode = '22023', message = 'Las respuestas no son válidas.';
    end if;
    if public.smyl_interview_intake_voice_patient_chars(v.voice_transcript) < 40
       or not exists (select 1 from jsonb_each_text(p_history->'coverage') c where c.value <> '' and c.value <> 'not_asked') then
      v_fail := true;
    end if;
  end if;
  if v_fail then
    -- Sin interpretación útil: se descarta el texto crudo y el enlace sigue abierto para el formulario (como voice_finish).
    update public.smyl_interview_intakes
    set voice = v.voice - 'interpreting_at' || jsonb_build_object('failed_at', to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
        voice_transcript = null, voice_alerts = null, updated_at = clock_timestamp()
    where id = v.id;
    return jsonb_build_object('ok', true, 'submitted', false);
  end if;
  v_review := (p_history - 'alerts') || jsonb_build_object('source', 'voice', 'alerts', coalesce(v.voice_alerts, '[]'::jsonb));
  if char_length(v_review::text) > 60000 then
    raise exception using errcode = '22023', message = 'Las respuestas no son válidas.';
  end if;
  update public.smyl_interview_intakes
  set voice_review = v_review,
      voice = (v.voice - 'interpreting_at') || jsonb_build_object('review_at', to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      voice_transcript = null, voice_alerts = null, updated_at = clock_timestamp()
  where id = v.id;
  return jsonb_build_object('ok', true, 'reviewing', true);
end;
$$;

-- Público: leer el borrador pendiente de revisión (puede ser nulo) -----------------------------------------------------------------
create or replace function public.smyl_interview_intake_voice_review_get(p_id uuid, p_device_hash text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
begin
  if v.id is null then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object('ok', true, 'review', v.voice_review);
end;
$$;

-- Público: enviar el borrador a la clínica, con una nota opcional de la persona (consume el enlace) ---------------------------------
create or replace function public.smyl_interview_intake_voice_confirm(p_id uuid, p_device_hash text, p_correction text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
  v_corr text := btrim(regexp_replace(coalesce(p_correction, ''), '[[:cntrl:]]', ' ', 'g'));
  v_answers jsonb;
begin
  if v.id is null then return jsonb_build_object('ok', false); end if;
  if v.voice_review is null then return jsonb_build_object('ok', false, 'reason', 'no_review'); end if;
  -- Con una conversación de MILA abierta (p. ej. retomó y recargó) no se envía el resumen anterior: primero debe terminarla.
  if coalesce(v.voice->>'started_at', '') <> '' and coalesce(v.voice->>'finished_at', '') = '' then
    return jsonb_build_object('ok', false, 'reason', 'voice_open');
  end if;
  if v.contact is null or v.privacy_consent_at is null then
    raise exception using errcode = '23514', message = 'Faltan tus datos o aceptar el aviso de privacidad.';
  end if;
  if char_length(v_corr) > 1000 then
    raise exception using errcode = '22023', message = 'La nota es demasiado larga.';
  end if;
  v_answers := v.voice_review || case when v_corr <> '' then jsonb_build_object('patient_correction', v_corr) else '{}'::jsonb end;
  if char_length(v_answers::text) > 60000 then
    raise exception using errcode = '22023', message = 'Las respuestas no son válidas.';
  end if;
  update public.smyl_interview_intakes
  set answers = v_answers, status = 'submitted', submitted_at = clock_timestamp(),
      retention_expires_at = clock_timestamp() + interval '30 days',
      voice_transcript = null, voice_alerts = null, voice_review = null,
      voice = v.voice || jsonb_build_object('submitted_at', to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      device_hash = null, failed_attempts = 0, locked_until = null, updated_at = clock_timestamp()
  where id = v.id;
  return jsonb_build_object('ok', true, 'submitted', true);
end;
$$;

-- Permisos ----------------------------------------------------------------------------------------------------------------------------
revoke all on function public.smyl_interview_intake_voice_review(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.smyl_interview_intake_voice_review_get(uuid, text) from public, anon, authenticated;
revoke all on function public.smyl_interview_intake_voice_confirm(uuid, text, text) from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_voice_review(uuid, text, jsonb) to service_role;
grant execute on function public.smyl_interview_intake_voice_review_get(uuid, text) to service_role;
grant execute on function public.smyl_interview_intake_voice_confirm(uuid, text, text) to service_role;

comment on column public.smyl_interview_intakes.voice_review is
  'Borrador TEMPORAL de la entrevista por voz, pendiente de que la persona lo revise y lo envíe. Se borra al enviar y al dejar de estar abierta la entrevista.';

commit;
