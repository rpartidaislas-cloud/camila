-- SMYL · Entrevista inicial: una URGENCIA sin atender ya no se pierde (sobre 20270102110000, 20270103100000, 20270104100000,
-- 20270106100000 y 20270107110000, ya aplicadas; no se editan). Aditiva e idempotente: solo create or replace de 6 funciones,
-- cada una copiada de su ÚLTIMA definición con el único cambio marcado «smyl:urgencia-se-conserva».
--
-- Regla: mientras una urgencia no tenga «Ya la contactamos» (urgent_ack_at), se conservan el aviso y el contacto para llamar.
--  * smyl_interview_intake_revoke (de 20270102110000), _reject y _release (de 20270103100000): con una urgencia sin atender
--    rechazan con 55000 «Hay una urgencia sin atender…»; la clínica la atiende primero y vuelve a intentarlo.
--  * smyl_interview_intake_pair (de 20270104100000): al abrir un enlace vencido con urgencia sin atender, lo marca vencido y quita
--    el dispositivo y las respuestas, pero NO borra el contacto ni lo marca depurado.
--  * smyl_purge_expired_interview_intakes (de 20270106100000): no depura filas con urgencia sin atender (las depura la siguiente
--    corrida después de «Ya la contactamos»).
--  * smyl_interview_intake_voice_wipe (disparador, de 20270107110000): al vencer, conserva el aviso si no está atendido.
--  * Grants iguales a los originales. Sin columnas, tablas ni datos nuevos.

begin;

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
  -- smyl:urgencia-se-conserva: una urgencia SIN atender no se borra al vencer el enlace; se limpia cuando la clínica la atiende
  -- (urgent_ack_at) o si la fila se depura, se rechaza o se revoca (esas tres acciones ya no se permiten con una urgencia sin atender).
  if new.purged_at is not null or new.status in ('rejected','revoked')
     or (new.status = 'expired' and (new.urgent_alert is null or new.urgent_ack_at is not null)) then
    new.urgent_alert := null;
    new.urgent_ack_at := null;
    new.urgent_ack_by := null;
  end if;
  return new;
end;
$$;

create or replace function public.smyl_interview_intake_revoke(p_id uuid)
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
    raise exception using errcode = '42501', message = 'No tienes permiso para revocar entrevistas iniciales.';
  end if;
  select * into v from public.smyl_interview_intakes where tenant_id = v_tenant and id = p_id for update;
  -- Fuera de alcance responde igual que «no existe»: no revela enlaces de otras sucursales.
  if not found or not public.smyl_branch_access(v_tenant, v.branch_id) then
    raise exception using errcode = 'P0002', message = 'La entrevista no existe o no tienes acceso.';
  end if;
  if v.status = 'revoked' then
    return jsonb_build_object('ok', true);
  end if;
  -- smyl:urgencia-se-conserva: con una urgencia sin atender no se borran los datos de contacto; primero «Ya la contactamos».
  if v.urgent_alert is not null and v.urgent_ack_at is null then
    raise exception using errcode = '55000', message = 'Hay una urgencia sin atender en esta entrevista. Márcala «Ya la contactamos» en «Urgencias» y vuelve a intentarlo.';
  end if;
  if v.status = 'expired' then
    -- Vencida sin enviar: si todavía conserva datos (alguien alcanzó a escribirlos), se borran ya.
    update public.smyl_interview_intakes
    set device_hash = null, contact = null, answers = null,
        purged_at = coalesce(purged_at, clock_timestamp()), updated_at = clock_timestamp()
    where id = v.id;
    return jsonb_build_object('ok', true);
  end if;
  if v.status not in ('sent','in_progress') then
    raise exception using errcode = '23514', message = 'Esta entrevista ya fue enviada; revísala en la bandeja.';
  end if;
  update public.smyl_interview_intakes
  set status = 'revoked', device_hash = null, contact = null, answers = null,
      purged_at = clock_timestamp(), updated_at = clock_timestamp()
  where id = v.id;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.smyl_interview_intake_reject(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_uid uuid := auth.uid();
  v_tenant uuid := public.smyl_current_tenant();
  v public.smyl_interview_intakes;
begin
  if v_uid is null or v_tenant is null or not public.smyl_has_permission(v_tenant, 'patients.manage') then
    raise exception using errcode = '42501', message = 'No tienes permiso para descartar entrevistas iniciales.';
  end if;
  select * into v from public.smyl_interview_intakes where tenant_id = v_tenant and id = p_id for update;
  if not found or not public.smyl_branch_access(v_tenant, v.branch_id) then
    raise exception using errcode = 'P0002', message = 'La entrevista no existe o no tienes acceso.';
  end if;
  if v.status = 'rejected' then return jsonb_build_object('ok', true); end if;
  if v.status <> 'submitted' then
    raise exception using errcode = '23514', message = 'Esta entrevista ya no está por revisar.';
  end if;
  -- smyl:urgencia-se-conserva: con una urgencia sin atender no se borran los datos de contacto; primero «Ya la contactamos».
  if v.urgent_alert is not null and v.urgent_ack_at is null then
    raise exception using errcode = '55000', message = 'Hay una urgencia sin atender en esta entrevista. Márcala «Ya la contactamos» en «Urgencias» y vuelve a intentarlo.';
  end if;
  update public.smyl_interview_intakes
  set status = 'rejected', device_hash = null, contact = null, answers = null,
      reviewed_by = v_uid, reviewed_at = clock_timestamp(), purged_at = clock_timestamp(), updated_at = clock_timestamp()
  where id = v.id;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.smyl_interview_intake_release(p_id uuid)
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
    raise exception using errcode = '42501', message = 'No tienes permiso para cerrar entrevistas iniciales.';
  end if;
  select * into v from public.smyl_interview_intakes where tenant_id = v_tenant and id = p_id for update;
  if not found or not public.smyl_branch_access(v_tenant, v.branch_id) then
    raise exception using errcode = 'P0002', message = 'La entrevista no existe o no tienes acceso.';
  end if;
  if v.status <> 'accepted' then
    raise exception using errcode = '23514', message = 'Esta entrevista no está aceptada.';
  end if;
  -- smyl:urgencia-se-conserva: con una urgencia sin atender no se borran los datos de contacto; primero «Ya la contactamos».
  if v.purged_at is null and v.urgent_alert is not null and v.urgent_ack_at is null then
    raise exception using errcode = '55000', message = 'Hay una urgencia sin atender en esta entrevista. Márcala «Ya la contactamos» en «Urgencias» y vuelve a intentarlo.';
  end if;
  if v.purged_at is null then
    update public.smyl_interview_intakes
    set contact = null, answers = null, device_hash = null, purged_at = clock_timestamp(), updated_at = clock_timestamp()
    where id = v.id;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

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
    if v.urgent_alert is not null and v.urgent_ack_at is null then
      -- smyl:urgencia-se-conserva: el enlace vence igual (nadie puede volver a usarlo), pero se conservan los datos de contacto
      -- para que la clínica pueda llamar; la depuración los borra después de «Ya la contactamos».
      update public.smyl_interview_intakes
      set status = 'expired', device_hash = null, answers = null, updated_at = clock_timestamp()
      where id = v.id;
      return jsonb_build_object('ok', false);
    end if;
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
      -- smyl:urgencia-se-conserva: una urgencia sin atender no se depura hasta que la clínica la marque «Ya la contactamos».
      and not (i.urgent_alert is not null and i.urgent_ack_at is null)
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

revoke all on function public.smyl_interview_intake_voice_wipe() from public, anon, authenticated;
revoke all on function public.smyl_interview_intake_revoke(uuid) from public, anon;
grant execute on function public.smyl_interview_intake_revoke(uuid) to authenticated;
revoke all on function public.smyl_interview_intake_reject(uuid) from public, anon;
grant execute on function public.smyl_interview_intake_reject(uuid) to authenticated;
revoke all on function public.smyl_interview_intake_release(uuid) from public, anon;
grant execute on function public.smyl_interview_intake_release(uuid) to authenticated;
revoke all on function public.smyl_interview_intake_pair(text, text) from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_pair(text, text) to service_role;
revoke all on function public.smyl_purge_expired_interview_intakes(integer) from public, anon, authenticated;
grant execute on function public.smyl_purge_expired_interview_intakes(integer) to service_role;

commit;
