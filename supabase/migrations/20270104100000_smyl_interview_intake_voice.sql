-- SMYL · Entrevista inicial SIN paciente (fase 4): conversación de voz con MILA (solo servidor).
-- Sobre la tabla de las fases 1 y 2 (20270102110000 y 20270103100000, ya aplicadas; no se editan). Aditiva e idempotente.
--
--  * Columnas nuevas en smyl_interview_intakes: voice (estado de la conversación: consentimiento, inicio, fin, segundos y un
--    registro de segundos por conversación, SIN texto), voice_transcript (transcripción TEMPORAL) y voice_alerts (alertas temporales).
--  * RPC sólo service_role (las llama la Edge Function smyl-intake-interview): voice_consent / voice_start / voice_provider /
--    voice_tts_check / voice_turn / voice_alert / voice_end / voice_finish. Todas validan id + dispositivo con smyl_interview_intake_guard; un rechazo
--    devuelve {"ok":false[,"reason":...]} sin lanzar error (así el contador de intentos fallidos no se deshace).
--  * voice_start exige contacto y aviso de privacidad ya dados + consentimiento de voz, una sola conversación abierta, tope de
--    segundos por enlace y tope diario por clínica (día UTC); bloquea la fila (guarda) y la clínica (candado de asesoría).
--  * Los segundos los calcula la BASE (inicio → ahora, con tope); lo que diga el navegador no cuenta.
--  * voice_end cierra la conversación y entrega la transcripción UNA vez para interpretarla; voice_finish guarda sólo la historia
--    interpretada (answers.source = 'voice', mismo formato que el formulario + answers.alerts), pasa a 'submitted' y BORRA la
--    transcripción. Si la interpretación falla (p_history nulo) se BORRA igual la transcripción y el enlace sigue abierto para
--    contestar por formulario: nunca se conserva texto crudo ni se envía una entrevista vacía como si fuera válida.
--  * Un disparador borra transcripción y alertas temporales en cuanto la entrevista deja de estar abierta (enviada, vencida,
--    revocada, descartada, depurada), sin tener que reemplazar cada función de las fases anteriores.
--  * La bitácora existente (smyl_audit_interview_intake) no se toca: sólo anota estado/consentimiento, nunca voz ni texto.
--  * `pair` (misma firma) agrega voice {consent, used_seconds, active}, sin datos personales.
--  * El aviso de privacidad vigente NO menciona procesamiento de voz por IA de un tercero: la redacción y la versión del
--    consentimiento de voz las debe validar el responsable clínico/legal antes de activar SMYL_INTAKE_VOICE_ENABLED.

begin;

alter table public.smyl_interview_intakes
  add column if not exists voice jsonb check (voice is null or jsonb_typeof(voice) = 'object'),
  add column if not exists voice_transcript text check (voice_transcript is null or char_length(voice_transcript) <= 60000),
  add column if not exists voice_alerts jsonb check (voice_alerts is null or jsonb_typeof(voice_alerts) = 'array');

create index if not exists smyl_interview_intakes_voice_idx
  on public.smyl_interview_intakes(tenant_id) where voice is not null;

-- Borra lo temporal cuando la entrevista ya no está abierta --------------------------------------------------------------------
create or replace function public.smyl_interview_intake_voice_wipe()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.status not in ('sent','in_progress') or new.purged_at is not null then
    new.voice_transcript := null;
    new.voice_alerts := null;
  end if;
  return new;
end;
$$;
revoke all on function public.smyl_interview_intake_voice_wipe() from public, anon, authenticated;

drop trigger if exists smyl_interview_intakes_voice_wipe on public.smyl_interview_intakes;
create trigger smyl_interview_intakes_voice_wipe
  before update on public.smyl_interview_intakes
  for each row execute function public.smyl_interview_intake_voice_wipe();

-- Interna: caracteres que dijo la PERSONA (líneas «Paciente: …») en la transcripción -----------------------------------------------------------
create or replace function public.smyl_interview_intake_voice_patient_chars(p_transcript text)
returns integer
language sql
immutable
set search_path = pg_catalog, public
as $$
  select coalesce(sum(char_length(substr(l, 11))), 0)::integer
  from regexp_split_to_table(coalesce(p_transcript, ''), E'\n') as l
  where l like 'Paciente: %'
$$;
revoke all on function public.smyl_interview_intake_voice_patient_chars(text) from public, anon, authenticated;

-- Guardia (reemplaza la de la fase 1, misma firma): idéntica, salvo que un enlace VENCIDO ya no conserva transcripción ni alertas temporales
-- y cierra una conversación de voz que quedara abierta. Nunca lanza error (el contador de intentos fallidos no se deshace).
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
    if v.voice_transcript is not null or v.voice_alerts is not null
       or (coalesce(v.voice->>'started_at', '') <> '' and coalesce(v.voice->>'finished_at', '') = '') then
      update public.smyl_interview_intakes
      set voice_transcript = null, voice_alerts = null,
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

-- Depuración (reemplaza la de la fase 2; misma firma y grants): igual, y además borra transcripción y alertas temporales de las filas
-- vencidas aunque sigan en sent/in_progress. Conserva el conteo de segundos de voz (sin texto).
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
  set voice_transcript = null, voice_alerts = null, updated_at = clock_timestamp()
  where status in ('sent','in_progress') and expires_at <= clock_timestamp()
    and (voice_transcript is not null or voice_alerts is not null);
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

-- Público: abrir. Misma lógica de la fase 1 + estado de voz sin datos personales ---------------------------------------------------
create or replace function public.smyl_interview_intake_pair(p_token_hash text, p_device_hash text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_device_hash is null or p_device_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false);
  end if;
  select * into v from public.smyl_interview_intakes where token_hash = p_token_hash for update;
  if not found then return jsonb_build_object('ok', false); end if;
  if v.status in ('sent','in_progress') and v.expires_at <= clock_timestamp() then
    update public.smyl_interview_intakes
    set status = 'expired', device_hash = null, contact = null, answers = null,
        purged_at = coalesce(purged_at, clock_timestamp()), updated_at = clock_timestamp()
    where id = v.id;
    return jsonb_build_object('ok', false);
  end if;
  if v.status not in ('sent','in_progress') then return jsonb_build_object('ok', false); end if;
  if v.locked_until is not null and v.locked_until > clock_timestamp() then return jsonb_build_object('ok', false); end if;
  if not exists (select 1 from public.camila_tenants t where t.id = v.tenant_id and t.activo) then
    return jsonb_build_object('ok', false);
  end if;

  update public.smyl_interview_intakes
  set device_hash = p_device_hash, status = 'in_progress', failed_attempts = 0, locked_until = null,
      updated_at = clock_timestamp()
  where id = v.id;

  return jsonb_build_object(
    'ok', true,
    'id', v.id,
    'status', 'in_progress',
    'expires_at', v.expires_at,
    'clinic_name', (select t.nombre from public.camila_tenants t where t.id = v.tenant_id),
    'branch_name', (select b.name from public.smyl_branches b where b.tenant_id = v.tenant_id and b.id = v.branch_id),
    'contact', v.contact,
    'consent', v.privacy_consent_at is not null,
    'voice', jsonb_build_object(
      'consent', coalesce(v.voice->>'consent_at', '') <> '',
      'used_seconds', coalesce((v.voice->>'total_seconds')::integer, 0),
      'active', coalesce(v.voice->>'started_at', '') <> '' and coalesce(v.voice->>'finished_at', '') = ''
    )
  );
end;
$$;

-- Público: consentimiento de voz ------------------------------------------------------------------------------------------------
create or replace function public.smyl_interview_intake_voice_consent(p_id uuid, p_device_hash text, p_version text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
begin
  if v.id is null then return jsonb_build_object('ok', false); end if;
  if p_version is null or p_version !~ '^[a-z0-9][a-z0-9.-]{2,79}$' then
    raise exception using errcode = '22023', message = 'No se pudo registrar el consentimiento de voz.';
  end if;
  update public.smyl_interview_intakes
  set voice = coalesce(voice, '{}'::jsonb) || jsonb_build_object(
        'consent_at', coalesce(voice->>'consent_at', to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
        'consent_version', coalesce(voice->>'consent_version', p_version)),
      failed_attempts = 0, locked_until = null, updated_at = clock_timestamp()
  where id = v.id;
  return jsonb_build_object('ok', true);
end;
$$;

-- Público: abrir la conversación ---------------------------------------------------------------------------------------------------
create or replace function public.smyl_interview_intake_voice_start(
  p_id uuid, p_device_hash text, p_link_seconds integer, p_daily_seconds integer
)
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
  v_elapsed integer;
  v_sec integer;
  v_remaining integer;
  v_day_start timestamptz := date_trunc('day', clock_timestamp() at time zone 'utc') at time zone 'utc';
  v_used_day integer;
  v_reserved integer;
  v_aband jsonb := null;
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

  if coalesce(v_voice->>'started_at', '') <> '' and coalesce(v_voice->>'finished_at', '') = '' then
    v_started := (v_voice->>'started_at')::timestamptz;
    v_elapsed := greatest(0, ceil(extract(epoch from (v_now - v_started)))::integer);
    if v_elapsed <= greatest(p_link_seconds - v_total, 0) + 120 then
      return jsonb_build_object('ok', false, 'reason', 'voice_open');
    end if;
    -- Conversación abandonada (el celular nunca la cerró): se cierra con el tope y se descarta lo que hubiera quedado.
    v_sec := greatest(0, least(v_elapsed, p_link_seconds - v_total));
    v_voice := v_voice || jsonb_build_object(
      'finished_at', to_char(v_now at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'total_seconds', v_total + v_sec, 'last_seconds', v_sec, 'abandoned', true,
      'sessions', coalesce(v_voice->'sessions', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('started_at', v_voice->>'started_at', 'sec', v_sec)));
    v_total := v_total + v_sec;
    v_aband := jsonb_build_object('tenant_id', v.tenant_id, 'started_ms', (extract(epoch from v_started) * 1000)::bigint, 'seconds', v_sec);
    update public.smyl_interview_intakes
    set voice = v_voice, voice_transcript = null, voice_alerts = null, updated_at = clock_timestamp()
    where id = v.id;
  end if;

  v_remaining := p_link_seconds - v_total;
  if v_remaining < 60 then
    return jsonb_build_object('ok', false, 'reason', 'link_limit', 'abandoned', v_aband);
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
    return jsonb_build_object('ok', false, 'reason', 'daily_limit', 'abandoned', v_aband);
  end if;

  v_voice := (v_voice - 'finished_at' - 'abandoned' - 'failed_at' - 'last_seconds' - 'provider')
             || jsonb_build_object('started_at', to_char(v_now at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
  update public.smyl_interview_intakes
  set voice = v_voice, voice_transcript = null, voice_alerts = '[]'::jsonb,
      failed_attempts = 0, locked_until = null, updated_at = clock_timestamp()
  where id = v.id;
  return jsonb_build_object(
    'ok', true,
    'tenant_id', v.tenant_id,
    'started_at', v_voice->>'started_at',
    'started_ms', (extract(epoch from (v_voice->>'started_at')::timestamptz) * 1000)::bigint,
    'first_name', v.contact->>'nombre',
    'remaining_seconds', v_remaining,
    'abandoned', v_aband
  );
end;
$$;

-- Público: una línea de la conversación -----------------------------------------------------------------------------------------------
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
      updated_at = clock_timestamp()
  where id = v.id;
  return jsonb_build_object('ok', true);
end;
$$;

-- Público: alerta inmediata (alergia grave, anticoagulante…) ---------------------------------------------------------------------------
create or replace function public.smyl_interview_intake_voice_alert(p_id uuid, p_device_hash text, p_tipo text, p_detalle text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
  v_alerts jsonb;
  v_detalle text;
begin
  if v.id is null then return jsonb_build_object('ok', false); end if;
  if p_tipo is null or p_tipo not in ('alergia_grave','anticoagulante','cardiaco','embarazo','urgencia','otra')
     or p_detalle is null or char_length(p_detalle) > 240 then
    raise exception using errcode = '22023', message = 'La alerta no es válida.';
  end if;
  if coalesce(v.voice->>'started_at', '') = '' or coalesce(v.voice->>'finished_at', '') <> '' then
    return jsonb_build_object('ok', false, 'reason', 'no_voice');
  end if;
  v_alerts := coalesce(v.voice_alerts, '[]'::jsonb);
  if jsonb_array_length(v_alerts) >= 20 then
    return jsonb_build_object('ok', true, 'count', jsonb_array_length(v_alerts), 'full', true);
  end if;
  v_detalle := btrim(regexp_replace(p_detalle, '\s+', ' ', 'g'));
  v_alerts := v_alerts || jsonb_build_array(jsonb_build_object(
    'tipo', p_tipo, 'detalle', v_detalle, 'at', to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
  update public.smyl_interview_intakes set voice_alerts = v_alerts, updated_at = clock_timestamp() where id = v.id;
  return jsonb_build_object('ok', true, 'count', jsonb_array_length(v_alerts));
end;
$$;

-- Público: proveedor de la voz de MILA en esta conversación ('openai' u 'elevenlabs'); sólo con la conversación abierta ----------------------------
create or replace function public.smyl_interview_intake_voice_provider(p_id uuid, p_device_hash text, p_provider text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
begin
  if v.id is null then return jsonb_build_object('ok', false); end if;
  if p_provider is null or p_provider not in ('openai', 'elevenlabs') then
    raise exception using errcode = '22023', message = 'El proveedor de voz no es válido.';
  end if;
  if coalesce(v.voice->>'started_at', '') = '' or coalesce(v.voice->>'finished_at', '') <> '' then
    return jsonb_build_object('ok', false, 'reason', 'no_voice');
  end if;
  update public.smyl_interview_intakes
  set voice = v.voice || jsonb_build_object('provider', p_provider), updated_at = clock_timestamp()
  where id = v.id;
  return jsonb_build_object('ok', true);
end;
$$;

-- Público: ¿puede esta conversación pedir voz de ElevenLabs? (consentida, abierta y con proveedor elevenlabs) ------------------------------------
-- Si un borrador previo dejó la firma de 2 argumentos, se retira para que no quede una función sin tope de tiempo.
drop function if exists public.smyl_interview_intake_voice_tts_check(uuid, text);

create or replace function public.smyl_interview_intake_voice_tts_check(p_id uuid, p_device_hash text, p_link_seconds integer)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
begin
  if v.id is null then return jsonb_build_object('ok', false); end if;
  if p_link_seconds is null or p_link_seconds not between 60 and 3600 then
    raise exception using errcode = '22023', message = 'Los límites de voz no son válidos.';
  end if;
  if coalesce(v.voice->>'consent_at', '') = '' or coalesce(v.voice->>'started_at', '') = ''
     or coalesce(v.voice->>'finished_at', '') <> '' or v.voice->>'provider' is distinct from 'elevenlabs'
     or v.contact is null or v.privacy_consent_at is null
     -- Misma holgura que voice_start: una conversación que ya pasó del tope del enlace (más 120 s) no puede seguir pidiendo voz.
     or clock_timestamp() - (v.voice->>'started_at')::timestamptz > make_interval(secs => greatest(p_link_seconds - coalesce((v.voice->>'total_seconds')::integer, 0), 0) + 120) then
    return jsonb_build_object('ok', false, 'reason', 'tts_not_active');
  end if;
  return jsonb_build_object('ok', true, 'tenant_id', v.tenant_id);
end;
$$;

-- Público: cerrar la conversación (calcula los segundos aquí) y entregar la transcripción para interpretarla -----------------------------
create or replace function public.smyl_interview_intake_voice_end(p_id uuid, p_device_hash text, p_link_seconds integer)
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
  v_sec integer;
  v_already boolean := false;
begin
  if v.id is null then return jsonb_build_object('ok', false); end if;
  if p_link_seconds is null or p_link_seconds not between 60 and 3600 then
    raise exception using errcode = '22023', message = 'Los límites de voz no son válidos.';
  end if;
  v_voice := coalesce(v.voice, '{}'::jsonb);
  if coalesce(v_voice->>'started_at', '') = '' then
    return jsonb_build_object('ok', false, 'reason', 'no_voice');
  end if;
  v_started := (v_voice->>'started_at')::timestamptz;
  if coalesce(v_voice->>'finished_at', '') <> '' then
    v_already := true;
    v_sec := coalesce((v_voice->>'last_seconds')::integer, 0);
    -- Otra llamada ya está interpretando (menos de 120 s): no se entrega la transcripción, para interpretar UNA sola vez.
    if coalesce(v_voice->>'interpreting_at', '') <> '' and v_now - (v_voice->>'interpreting_at')::timestamptz < interval '120 seconds' then
      return jsonb_build_object('ok', true, 'already', true, 'busy', true, 'tenant_id', v.tenant_id,
        'started_ms', (extract(epoch from v_started) * 1000)::bigint, 'seconds', v_sec);
    end if;
  else
    v_total := coalesce((v_voice->>'total_seconds')::integer, 0);
    v_sec := greatest(1, least(ceil(extract(epoch from (v_now - v_started)))::integer, greatest(p_link_seconds - v_total, 1)));
    v_voice := v_voice || jsonb_build_object(
      'finished_at', v_now_txt, 'total_seconds', v_total + v_sec, 'last_seconds', v_sec,
      'sessions', coalesce(v_voice->'sessions', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('started_at', v_voice->>'started_at', 'sec', v_sec)));
  end if;
  -- Quien recibe la transcripción la marca como «en interpretación»; si esa llamada muere, pasados 120 s se puede reintentar.
  v_voice := v_voice || jsonb_build_object('interpreting_at', v_now_txt);
  update public.smyl_interview_intakes set voice = v_voice, updated_at = clock_timestamp() where id = v.id;
  return jsonb_build_object('ok', true, 'already', v_already, 'busy', false, 'tenant_id', v.tenant_id,
    'started_ms', (extract(epoch from v_started) * 1000)::bigint, 'seconds', v_sec,
    'transcript', coalesce(v.voice_transcript, ''), 'patient_chars', public.smyl_interview_intake_voice_patient_chars(v.voice_transcript),
    'alerts', coalesce(v.voice_alerts, '[]'::jsonb));
end;
$$;

-- Público: guardar lo interpretado y enviar (consume el enlace). p_history nulo = la interpretación falló -------------------------------
create or replace function public.smyl_interview_intake_voice_finish(p_id uuid, p_device_hash text, p_history jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
  v_answers jsonb;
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
    -- No se aceptan entrevistas vacías: la persona debe haber dicho algo (≥ 40 caracteres) y alguna sección debe estar contestada.
    if public.smyl_interview_intake_voice_patient_chars(v.voice_transcript) < 40
       or not exists (select 1 from jsonb_each_text(p_history->'coverage') c where c.value <> '' and c.value <> 'not_asked') then
      v_fail := true;
    end if;
  end if;
  if v_fail then
    -- Sin interpretación útil: se descarta el texto crudo y el enlace sigue abierto para el formulario.
    update public.smyl_interview_intakes
    set voice = v.voice - 'interpreting_at' || jsonb_build_object('failed_at', to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
        voice_transcript = null, voice_alerts = null, updated_at = clock_timestamp()
    where id = v.id;
    return jsonb_build_object('ok', true, 'submitted', false);
  end if;
  v_answers := (p_history - 'alerts') || jsonb_build_object('source', 'voice', 'alerts', coalesce(v.voice_alerts, '[]'::jsonb));
  if char_length(v_answers::text) > 60000 then
    raise exception using errcode = '22023', message = 'Las respuestas no son válidas.';
  end if;
  update public.smyl_interview_intakes
  set answers = v_answers, status = 'submitted', submitted_at = clock_timestamp(),
      retention_expires_at = clock_timestamp() + interval '30 days',
      voice_transcript = null, voice_alerts = null,
      voice = v.voice || jsonb_build_object('submitted_at', to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
      device_hash = null, failed_attempts = 0, locked_until = null, updated_at = clock_timestamp()
  where id = v.id;
  return jsonb_build_object('ok', true, 'submitted', true);
end;
$$;

-- Permisos ----------------------------------------------------------------------------------------------------------------------------
revoke all on function public.smyl_interview_intake_pair(text, text) from public, anon, authenticated;
revoke all on function public.smyl_interview_intake_voice_consent(uuid, text, text) from public, anon, authenticated;
revoke all on function public.smyl_interview_intake_voice_start(uuid, text, integer, integer) from public, anon, authenticated;
revoke all on function public.smyl_interview_intake_voice_turn(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.smyl_interview_intake_voice_alert(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.smyl_interview_intake_voice_provider(uuid, text, text) from public, anon, authenticated;
revoke all on function public.smyl_interview_intake_voice_tts_check(uuid, text, integer) from public, anon, authenticated;
revoke all on function public.smyl_interview_intake_voice_end(uuid, text, integer) from public, anon, authenticated;
revoke all on function public.smyl_interview_intake_voice_finish(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_pair(text, text) to service_role;
grant execute on function public.smyl_interview_intake_voice_consent(uuid, text, text) to service_role;
grant execute on function public.smyl_interview_intake_voice_start(uuid, text, integer, integer) to service_role;
grant execute on function public.smyl_interview_intake_voice_turn(uuid, text, text, text) to service_role;
grant execute on function public.smyl_interview_intake_voice_alert(uuid, text, text, text) to service_role;
grant execute on function public.smyl_interview_intake_voice_provider(uuid, text, text) to service_role;
grant execute on function public.smyl_interview_intake_voice_tts_check(uuid, text, integer) to service_role;
grant execute on function public.smyl_interview_intake_voice_end(uuid, text, integer) to service_role;
grant execute on function public.smyl_interview_intake_voice_finish(uuid, text, jsonb) to service_role;

comment on column public.smyl_interview_intakes.voice_transcript is
  'Transcripción TEMPORAL de la conversación de voz. Se borra al guardar la interpretación, al fallar ésta o al dejar de estar abierta la entrevista.';
comment on column public.smyl_interview_intakes.voice is
  'Estado de la conversación de voz (consentimiento, inicio/fin, segundos por conversación). Sin texto ni datos personales.';

commit;
