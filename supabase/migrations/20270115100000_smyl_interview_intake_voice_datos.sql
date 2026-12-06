-- SMYL · Entrevista inicial: con MILA, los datos de contacto se piden POR VOZ y la persona los confirma en pantalla (sobre 20270105100000,
-- 20270104100000, 20270110100000 y 20270114100000, ya aplicadas; no se editan). Aditiva e idempotente: solo create or replace de 4 funciones.
--
--  * smyl_interview_intake_voice_start (5 argumentos; copia de 20270105100000): ya NO exige `contact`. Sigue exigiendo el aviso de
--    privacidad y el consentimiento de voz, y todo lo demás igual (tope por enlace y por clínica, retomar, cobro). `first_name` puede ser null.
--    La envoltura de 4 argumentos de 20270105100000 sigue llamando a esta; no se toca.
--  * smyl_interview_intake_voice_tts_check (copia de 20270104100000): ya NO exige `contact` para pedir la voz de MILA.
--  * Siguen exigiendo contacto (sin cambios): voice_finish (20270104100000), voice_review y voice_confirm (20270106100000) y submit
--    (20270102110000). Nada llega a la clínica sin datos confirmados.
--  * smyl_interview_intake_unfinished_list (copia de 20270110100000) y smyl_interview_intake_metrics (copia de 20270114100000): paso
--    nuevo «datos_voz» = ya empezó la conversación con MILA y todavía no hay datos confirmados. Solo cambia el CASE de `step` (y una clave
--    nueva en `stopped` de las métricas).
--  * Urgencias (20270107110000): voice_alert no lee `contact`, así que una urgencia sin datos se guarda igual; urgent_list ya devuelve
--    nombre/apellido/teléfono en null y el panel lo muestra como «Persona sin datos todavía». Sin cambios en SQL.
--  * Grants iguales a los de las funciones originales: voice_start y voice_tts_check solo service_role; unfinished_list y metrics, authenticated.

begin;

-- Abrir (o retomar) la conversación: sin exigir contacto ------------------------------------------------------------------------------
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
  -- smyl:datos-por-voz: ya NO se exige el contacto para hablar con MILA (ella lo pide por voz y la persona lo confirma en pantalla).
  -- Siguen exigidos el aviso de privacidad y el consentimiento de voz. El contacto sí se exige para terminar/enviar (voice_finish, voice_review, voice_confirm).
  if v.privacy_consent_at is null or coalesce(v.voice->>'consent_at', '') = '' then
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

-- Voz de ElevenLabs: sin exigir contacto -----------------------------------------------------------------------------------------------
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
     or v.privacy_consent_at is null -- smyl:datos-por-voz: el contacto ya no es requisito para la voz de MILA
     -- Misma holgura que voice_start: una conversación que ya pasó del tope del enlace (más 120 s) no puede seguir pidiendo voz.
     or clock_timestamp() - (v.voice->>'started_at')::timestamptz > make_interval(secs => greatest(p_link_seconds - coalesce((v.voice->>'total_seconds')::integer, 0), 0) + 120) then
    return jsonb_build_object('ok', false, 'reason', 'tts_not_active');
  end if;
  return jsonb_build_object('ok', true, 'tenant_id', v.tenant_id);
end;
$$;

-- Clínica: «Sin terminar» con el paso nuevo ------------------------------------------------------------------------------------------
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

-- Clínica: métricas con el paso nuevo ---------------------------------------------------------------------------------------------------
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

revoke all on function public.smyl_interview_intake_voice_start(uuid, text, integer, integer, boolean) from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_voice_start(uuid, text, integer, integer, boolean) to service_role;
revoke all on function public.smyl_interview_intake_voice_tts_check(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_voice_tts_check(uuid, text, integer) to service_role;
revoke all on function public.smyl_interview_intake_unfinished_list() from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_unfinished_list() to authenticated;
revoke all on function public.smyl_interview_intake_metrics(integer) from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_metrics(integer) to authenticated;

-- smyl_interview_intake_voice_profile: copia fiel de 20270113100000 que además devuelve has_contact, para que la Edge Function
-- no interprete (ni pague a OpenAI) una conversación cuyo enlace todavía no tiene los datos de contacto confirmados.
create or replace function public.smyl_interview_intake_voice_profile(p_id uuid, p_device_hash text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
  v_sexo text;
  v_fecha_txt text;
  v_edad integer;
begin
  if v.id is null then return jsonb_build_object('ok', false); end if;
  v_sexo := nullif(btrim(coalesce(v.contact->>'genero', '')), '');
  if v_sexo is not null and v_sexo not in ('femenino', 'masculino', 'otro') then v_sexo := null; end if;
  v_fecha_txt := btrim(coalesce(v.contact->>'fecha_nacimiento', ''));
  if v_fecha_txt ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    begin
      v_edad := extract(year from age((now() at time zone 'America/Mexico_City')::date, v_fecha_txt::date))::integer;
      if v_edad < 0 then v_edad := null; end if;
    exception when others then
      v_edad := null;
    end;
  end if;
  return jsonb_build_object('ok', true, 'sexo', v_sexo, 'edad', v_edad, 'has_contact', v.contact is not null);
end;
$$;

revoke all on function public.smyl_interview_intake_voice_profile(uuid, text) from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_voice_profile(uuid, text) to service_role;

commit;
