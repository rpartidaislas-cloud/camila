-- SMYL · Entrevista inicial SIN paciente: RETOMAR una conversación de voz cortada (sobre 20270104100000, ya aplicada; no se edita).
-- Aditiva e idempotente.
--
--  * voice_suspend (con p_started_at: ignora peticiones de una sesión que ya no es la actual): cierra la conversación abierta SIN enviar nada (no marca «interpretando»), cuenta los segundos como voice_end y
--    CONSERVA transcripción y alertas temporales; deja voice.suspended = true.
--  * voice_start (5 argumentos, con p_resume): con una conversación abierta y p_resume = true la cierra como suspendida y devuelve su
--    información de cobro en `suspended`. Si la conversación anterior quedó suspendida (o abandonada) y no falló ni se envió, la nueva
--    CONTINÚA: conserva transcripción y alertas y devuelve `resume_transcript`. En cualquier otro caso borra como antes.
--    La firma de 4 argumentos queda como envoltura (p_resume = false) para que la Edge Function ya desplegada siga funcionando.
--  * voice_turn anota voice.last_at; si el cierre NO lo avisa el celular (retomar con la sesión abierta, o abandono), los segundos son
--    hasta la última línea + 30 s de gracia (nunca más que lo transcurrido ni que lo que queda del enlace). voice_suspend y voice_end usan lo transcurrido.
--  * voice_end no cambia: tras una suspensión su rama «ya terminó» entrega la transcripción con already = true y no suma otra sesión.
--  * La transcripción sigue siendo TEMPORAL: el disparador de la fase 4 la borra en cuanto la entrevista deja de estar abierta.

begin;

-- Cierra la conversación abierta y la deja suspendida (conserva texto). Interna, sin permisos para nadie más que service_role.
create or replace function public.smyl_interview_intake_voice_suspend(p_id uuid, p_device_hash text, p_link_seconds integer, p_started_at text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
  v_now timestamptz := clock_timestamp();
  v_voice jsonb;
  v_total integer;
  v_started timestamptz;
  v_sec integer;
begin
  if v.id is null then return jsonb_build_object('ok', false); end if;
  if p_link_seconds is null or p_link_seconds not between 60 and 3600 then
    raise exception using errcode = '22023', message = 'Los límites de voz no son válidos.';
  end if;
  v_voice := coalesce(v.voice, '{}'::jsonb);
  if coalesce(v_voice->>'started_at', '') = '' or coalesce(v_voice->>'finished_at', '') <> '' then
    return jsonb_build_object('ok', false, 'reason', 'no_voice');
  end if;
  -- Una petición tardía de una sesión que se cayó no debe cerrar una sesión NUEVA que la persona ya retomó.
  if p_started_at is not null and p_started_at <> v_voice->>'started_at' then
    return jsonb_build_object('ok', false, 'reason', 'no_voice');
  end if;
  v_started := (v_voice->>'started_at')::timestamptz;
  v_total := coalesce((v_voice->>'total_seconds')::integer, 0);
  v_sec := greatest(1, least(ceil(extract(epoch from (v_now - v_started)))::integer, greatest(p_link_seconds - v_total, 1)));
  v_voice := v_voice || jsonb_build_object(
    'finished_at', to_char(v_now at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'total_seconds', v_total + v_sec, 'last_seconds', v_sec, 'suspended', true,
    'sessions', coalesce(v_voice->'sessions', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('started_at', v_voice->>'started_at', 'sec', v_sec)));
  update public.smyl_interview_intakes set voice = v_voice, updated_at = clock_timestamp() where id = v.id;
  return jsonb_build_object('ok', true, 'tenant_id', v.tenant_id,
    'started_ms', (extract(epoch from v_started) * 1000)::bigint, 'seconds', v_sec);
end;
$$;

-- Una línea de la conversación: igual que antes y además anota cuándo fue la última (last_at) ---------------------------------------
create or replace function public.smyl_interview_intake_voice_turn(p_id uuid, p_device_hash text, p_role text, p_text text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
  v_line text;
begin
  if v.id is null then return jsonb_build_object('ok', false); end if;
  if p_role is null or p_role not in ('MILA', 'Paciente') or p_text is null or char_length(p_text) > 2000 then
    raise exception using errcode = '22023', message = 'La línea de la conversación no es válida.';
  end if;
  if coalesce(v.voice->>'started_at', '') = '' or coalesce(v.voice->>'finished_at', '') <> '' then
    return jsonb_build_object('ok', false, 'reason', 'no_voice');
  end if;
  v_line := btrim(regexp_replace(p_text, '\s+', ' ', 'g'));
  if v_line = '' then return jsonb_build_object('ok', true); end if;
  update public.smyl_interview_intakes
  set voice_transcript = right(coalesce(voice_transcript, '') || case when voice_transcript is null or voice_transcript = '' then '' else E'\n' end || p_role || ': ' || v_line, 60000),
      voice = v.voice || jsonb_build_object('last_at', to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      updated_at = clock_timestamp()
  where id = v.id;
  return jsonb_build_object('ok', true);
end;
$$;

-- Abrir (o retomar) la conversación ------------------------------------------------------------------------------------------------
create or replace function public.smyl_interview_intake_voice_start(
  p_id uuid, p_device_hash text, p_link_seconds integer, p_daily_seconds integer, p_resume boolean
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
  v_now timestamptz := clock_timestamp();
  v_now_txt text := to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_voice jsonb;
  v_total integer;
  v_started timestamptz;
  v_elapsed integer;
  v_sec integer;
  v_remaining integer;
  v_day_start timestamptz := date_trunc('day', clock_timestamp() at time zone 'utc') at time zone 'utc';
  v_used_day integer;
  v_reserved integer;
  v_aband jsonb := null;
  v_susp jsonb := null;
  v_keep boolean;
  v_last timestamptz;
  v_grace integer;
begin
  if v.id is null then return jsonb_build_object('ok', false); end if;
  if p_link_seconds is null or p_link_seconds not between 60 and 3600
     or p_daily_seconds is null or p_daily_seconds not between 60 and 86400 then
    raise exception using errcode = '22023', message = 'Los límites de voz no son válidos.';
  end if;
  if v.contact is null or v.privacy_consent_at is null or coalesce(v.voice->>'consent_at', '') = '' then
    return jsonb_build_object('ok', false, 'reason', 'consent_required');
  end if;

  -- Serializa por clínica para que dos conversaciones simultáneas no rebasen el tope diario.
  perform pg_advisory_xact_lock(hashtextextended('smyl_interview_intake_voice:' || v.tenant_id::text, 0));

  v_voice := coalesce(v.voice, '{}'::jsonb);
  v_total := coalesce((v_voice->>'total_seconds')::integer, 0);

  -- Un envío ya está interpretando la conversación (menos de 120 s): no se abre otra, porque borraría lo dicho y esa interpretación.
  if coalesce(v_voice->>'finished_at', '') <> '' and coalesce(v_voice->>'interpreting_at', '') <> ''
     and v_now - (v_voice->>'interpreting_at')::timestamptz < interval '120 seconds' then
    return jsonb_build_object('ok', false, 'reason', 'voice_busy');
  end if;

  if coalesce(v_voice->>'started_at', '') <> '' and coalesce(v_voice->>'finished_at', '') = '' then
    v_started := (v_voice->>'started_at')::timestamptz;
    v_elapsed := greatest(0, ceil(extract(epoch from (v_now - v_started)))::integer);
    -- El celular no avisó del corte: se cuenta hasta la última línea dicha + 30 s de gracia (sin líneas: 30 s). Un last_at anterior al
    -- inicio (de una sesión previa) se ignora. Nunca más que el tiempo transcurrido ni que lo que queda del enlace.
    v_last := case when coalesce(v_voice->>'last_at', '') <> '' and (v_voice->>'last_at')::timestamptz >= v_started
                   then (v_voice->>'last_at')::timestamptz else null end;
    v_grace := greatest(1, ceil(extract(epoch from (coalesce(v_last, v_started) + interval '30 seconds') - v_started))::integer);
    if coalesce(p_resume, false) then
      -- La persona quiere retomar: la conversación cortada se cierra como suspendida (conserva texto) y se cobra aparte.
      v_sec := greatest(1, least(v_elapsed, v_grace, greatest(p_link_seconds - v_total, 1)));
      v_voice := v_voice || jsonb_build_object(
        'finished_at', v_now_txt, 'total_seconds', v_total + v_sec, 'last_seconds', v_sec, 'suspended', true,
        'sessions', coalesce(v_voice->'sessions', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('started_at', v_voice->>'started_at', 'sec', v_sec)));
      v_total := v_total + v_sec;
      v_susp := jsonb_build_object('tenant_id', v.tenant_id, 'started_ms', (extract(epoch from v_started) * 1000)::bigint, 'seconds', v_sec);
      update public.smyl_interview_intakes set voice = v_voice, updated_at = clock_timestamp() where id = v.id;
    else
      if v_elapsed <= greatest(p_link_seconds - v_total, 0) + 120 then
        return jsonb_build_object('ok', false, 'reason', 'voice_open');
      end if;
      -- Conversación abandonada (el celular nunca la cerró): se cierra con el tope y se CONSERVA el texto para poder retomarla.
      v_sec := greatest(0, least(v_elapsed, v_grace, p_link_seconds - v_total));
      v_voice := v_voice || jsonb_build_object(
        'finished_at', v_now_txt, 'total_seconds', v_total + v_sec, 'last_seconds', v_sec, 'abandoned', true, 'suspended', true,
        'sessions', coalesce(v_voice->'sessions', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('started_at', v_voice->>'started_at', 'sec', v_sec)));
      v_total := v_total + v_sec;
      v_aband := jsonb_build_object('tenant_id', v.tenant_id, 'started_ms', (extract(epoch from v_started) * 1000)::bigint, 'seconds', v_sec);
      update public.smyl_interview_intakes set voice = v_voice, updated_at = clock_timestamp() where id = v.id;
    end if;
  end if;

  v_remaining := p_link_seconds - v_total;
  if v_remaining < 60 then
    return jsonb_build_object('ok', false, 'reason', 'link_limit', 'abandoned', v_aband, 'suspended', v_susp);
  end if;

  -- Uso del día (UTC) de TODA la clínica: conversaciones ya cerradas + reserva de las que siguen abiertas en otros enlaces.
  select coalesce(sum(s.sec), 0)::integer into v_used_day
  from public.smyl_interview_intakes i
  cross join lateral jsonb_to_recordset(coalesce(i.voice->'sessions', '[]'::jsonb)) as s(started_at timestamptz, sec integer)
  where i.tenant_id = v.tenant_id and i.voice is not null and s.started_at >= v_day_start;
  select coalesce(sum(greatest(p_link_seconds - coalesce((i.voice->>'total_seconds')::integer, 0), 0)), 0)::integer into v_reserved
  from public.smyl_interview_intakes i
  where i.tenant_id = v.tenant_id and i.id <> v.id and i.status in ('sent','in_progress')
    and coalesce(i.voice->>'started_at', '') <> '' and coalesce(i.voice->>'finished_at', '') = ''
    and (i.voice->>'started_at')::timestamptz > v_now - make_interval(secs => p_link_seconds + 120);
  if v_used_day + v_reserved + 60 > p_daily_seconds then
    return jsonb_build_object('ok', false, 'reason', 'daily_limit', 'abandoned', v_aband, 'suspended', v_susp);
  end if;

  -- ¿Se continúa la conversación anterior? Sólo si quedó suspendida y no falló ni se envió.
  v_keep := coalesce(v_voice->>'suspended', '') = 'true'
            and coalesce(v_voice->>'failed_at', '') = '' and coalesce(v_voice->>'submitted_at', '') = '';

  v_voice := (v_voice - 'finished_at' - 'abandoned' - 'failed_at' - 'last_seconds' - 'provider' - 'suspended' - 'last_at')
             || jsonb_build_object('started_at', v_now_txt);
  update public.smyl_interview_intakes
  set voice = v_voice,
      voice_transcript = case when v_keep then coalesce(voice_transcript, '') else null end,
      voice_alerts = case when v_keep then coalesce(voice_alerts, '[]'::jsonb) else '[]'::jsonb end,
      failed_attempts = 0, locked_until = null, updated_at = clock_timestamp()
  where id = v.id;
  return jsonb_build_object(
    'ok', true,
    'tenant_id', v.tenant_id,
    'started_at', v_voice->>'started_at',
    'started_ms', (extract(epoch from (v_voice->>'started_at')::timestamptz) * 1000)::bigint,
    'first_name', v.contact->>'nombre',
    'remaining_seconds', v_remaining,
    'abandoned', v_aband,
    'suspended', v_susp,
    'resume_transcript', case when v_keep then coalesce(v.voice_transcript, '') else null end
  );
end;
$$;

-- Envoltura de 4 argumentos (la Edge Function ya desplegada): igual que antes, sin retomar.
create or replace function public.smyl_interview_intake_voice_start(
  p_id uuid, p_device_hash text, p_link_seconds integer, p_daily_seconds integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  return public.smyl_interview_intake_voice_start(p_id, p_device_hash, p_link_seconds, p_daily_seconds, false);
end;
$$;

revoke all on function public.smyl_interview_intake_voice_turn(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_voice_turn(uuid, text, text, text) to service_role;
revoke all on function public.smyl_interview_intake_voice_suspend(uuid, text, integer, text) from public, anon, authenticated;
revoke all on function public.smyl_interview_intake_voice_start(uuid, text, integer, integer, boolean) from public, anon, authenticated;
revoke all on function public.smyl_interview_intake_voice_start(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_voice_suspend(uuid, text, integer, text) to service_role;
grant execute on function public.smyl_interview_intake_voice_start(uuid, text, integer, integer, boolean) to service_role;
grant execute on function public.smyl_interview_intake_voice_start(uuid, text, integer, integer) to service_role;

commit;
