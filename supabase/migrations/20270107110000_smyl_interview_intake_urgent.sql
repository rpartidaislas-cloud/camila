-- SMYL · Entrevista inicial SIN paciente: aviso URGENTE inmediato a la clínica.
-- Cuando MILA registra una alerta de tipo «urgencia» (dolor de pecho, hinchazón grande de la cara, sangrado que no para…), la clínica la ve
-- dentro de SMYL de inmediato, con nombre y teléfono, aunque la entrevista no se haya enviado. Sobre 20270104100000 y 20270106100000
-- (ya aplicadas; no se editan). Aditiva e idempotente.
--
--  * Columnas nuevas en smyl_interview_intakes: urgent_alert (jsonb {detalle, at}, nula), urgent_ack_at, urgent_ack_by. La tabla ya tiene RLS y
--    `revoke all` para anon/authenticated: solo se leen mediante las funciones de abajo.
--  * smyl_interview_intake_voice_alert: copiada de 20270104100000 (su ÚLTIMA definición; ninguna posterior la redefine) con UNA adición:
--    la primera «urgencia» guardada fija urgent_alert (las siguientes no lo sobrescriben).
--  * smyl_interview_intake_voice_wipe: copiada de 20270106100000; igual, y además anula urgent_alert/ack solo si la fila se depuró o terminó
--    en rechazada/revocada/vencida. NO al enviarse ni aceptarse: la clínica puede no haberla atendido aún.
--  * smyl_interview_intake_urgent_list / _urgent_ack: clínica (patients.manage + alcance de sucursal), igual que la bandeja «Por revisar».
--  * No se tocan voice_start/suspend/review/confirm, guard ni purge (la purga fija purged_at y el disparador limpia).

begin;

alter table public.smyl_interview_intakes
  add column if not exists urgent_alert jsonb,
  add column if not exists urgent_ack_at timestamptz,
  add column if not exists urgent_ack_by uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'smyl_interview_intakes_urgent_alert_check' and conrelid = 'public.smyl_interview_intakes'::regclass) then
    alter table public.smyl_interview_intakes add constraint smyl_interview_intakes_urgent_alert_check
      check (urgent_alert is null or (jsonb_typeof(urgent_alert) = 'object' and char_length(urgent_alert::text) <= 700));
  end if;
end $$;

-- Disparador de limpieza (última definición: 20270106100000): idéntico, y además limpia el aviso urgente al depurar/rechazar/revocar/vencer ----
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
  if new.purged_at is not null or new.status in ('rejected','revoked','expired') then
    new.urgent_alert := null;
    new.urgent_ack_at := null;
    new.urgent_ack_by := null;
  end if;
  return new;
end;
$$;
revoke all on function public.smyl_interview_intake_voice_wipe() from public, anon, authenticated;

-- Público (service_role): alerta inmediata. Idéntica a 20270104100000 salvo que la primera «urgencia» fija urgent_alert ----------------------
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
  v_at text;
  v_urgent jsonb := null;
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
  v_detalle := btrim(regexp_replace(p_detalle, '\s+', ' ', 'g'));
  v_at := to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  -- Aviso a la clínica: la primera urgencia, o una NUEVA después de que la clínica atendió la anterior (se reabre).
  -- Se fija aunque la lista de alertas ya esté llena: una urgencia nunca se pierde por el tope.
  if p_tipo = 'urgencia' and (v.urgent_alert is null or v.urgent_ack_at is not null) then
    v_urgent := jsonb_build_object('detalle', v_detalle, 'at', v_at);
  end if;
  if jsonb_array_length(v_alerts) >= 20 then
    if v_urgent is not null then
      update public.smyl_interview_intakes
      set urgent_alert = v_urgent, urgent_ack_at = null, urgent_ack_by = null, updated_at = clock_timestamp()
      where id = v.id;
    end if;
    return jsonb_build_object('ok', true, 'count', jsonb_array_length(v_alerts), 'full', true);
  end if;
  v_alerts := v_alerts || jsonb_build_array(jsonb_build_object('tipo', p_tipo, 'detalle', v_detalle, 'at', v_at));
  update public.smyl_interview_intakes
  set voice_alerts = v_alerts,
      urgent_alert = coalesce(v_urgent, v.urgent_alert),
      urgent_ack_at = case when v_urgent is not null then null else v.urgent_ack_at end,
      urgent_ack_by = case when v_urgent is not null then null else v.urgent_ack_by end,
      updated_at = clock_timestamp()
  where id = v.id;
  return jsonb_build_object('ok', true, 'count', jsonb_array_length(v_alerts));
end;
$$;

-- Clínica: urgencias sin atender (hasta 20, la más reciente primero) -----------------------------------------------------------------------
create or replace function public.smyl_interview_intake_urgent_list()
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
  select coalesce(jsonb_agg(x.item order by x.at_ts desc, x.row_id), '[]'::jsonb) into v_items
  from (
    select i.urgent_alert->>'at' as at_ts, i.id as row_id,
           jsonb_build_object(
             'id', i.id,
             'branch_id', i.branch_id,
             'branch_name', b.name,
             'status', case when i.status in ('sent','in_progress') and i.expires_at <= clock_timestamp() then 'expired' else i.status end,
             'nombre', nullif(btrim(coalesce(i.contact->>'nombre', '')), ''),
             'apellido', nullif(btrim(coalesce(i.contact->>'apellido', '')), ''),
             'telefono', nullif(btrim(coalesce(i.contact->>'telefono', '')), ''),
             'detalle', i.urgent_alert->>'detalle',
             'at', i.urgent_alert->>'at'
           ) as item
    from public.smyl_interview_intakes i
    join public.smyl_branches b on b.tenant_id = i.tenant_id and b.id = i.branch_id
    where i.tenant_id = v_tenant
      and i.urgent_alert is not null
      and i.urgent_ack_at is null
      and i.purged_at is null
      and public.smyl_branch_access(v_tenant, i.branch_id)
    order by i.urgent_alert->>'at' desc, i.id
    limit 20
  ) x;
  return v_items;
end;
$$;

-- Clínica: marcar la urgencia como atendida («Ya la contactamos»); idempotente ----------------------------------------------------------
create or replace function public.smyl_interview_intake_urgent_ack(p_id uuid)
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
  if v.urgent_alert is null then return jsonb_build_object('ok', false); end if;
  if v.urgent_ack_at is null then
    update public.smyl_interview_intakes
    set urgent_ack_at = clock_timestamp(), urgent_ack_by = auth.uid(), updated_at = clock_timestamp()
    where id = v.id;
    -- Huella duradera de quién atendió la urgencia y cuándo (sin nombre, teléfono ni lo que dijo).
    insert into public.smyl_audit_events(tenant_id, actor_id, action, entity_type, entity_id, before_data, after_data)
    values (v_tenant, auth.uid(), 'update', 'smyl_interview_intake_urgent_ack', v.id::text,
            jsonb_build_object('urgent_at', v.urgent_alert->>'at'), jsonb_build_object('acknowledged', true));
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.smyl_interview_intake_voice_alert(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_voice_alert(uuid, text, text, text) to service_role;
revoke all on function public.smyl_interview_intake_urgent_list() from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_urgent_list() to authenticated;
revoke all on function public.smyl_interview_intake_urgent_ack(uuid) from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_urgent_ack(uuid) to authenticated;

commit;
