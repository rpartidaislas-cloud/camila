-- SMYL · Alcance por sucursal/paciente en cumplimiento, bitácora sanitaria, traslados de profesionales
-- y vínculos de cotización con citas (CR-05). Estas funciones SECURITY DEFINER no pasaban por RLS:
-- un usuario de una sola sucursal veía esterilización, RPBI, bitácora sanitaria, conflictos de traslado
-- y cotizaciones ligadas a citas de otras sucursales. Aditiva e idempotente (create or replace).
begin;

CREATE OR REPLACE FUNCTION public.smyl_compliance_overview(p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_from timestamptz := coalesce(p_from, (current_date - interval '12 months')::date)::timestamptz;
  v_to timestamptz := (coalesce(p_to, current_date) + 1)::timestamptz;
  v_steril jsonb; v_rpbi jsonb; v_items jsonb; v_activity jsonb := '{}'::jsonb;
  v_global boolean;
  v_signed int := 0; v_draft int := 0; v_verified int := 0; v_consents int := 0; v_revoked int := 0; v_visits int := 0;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'clinical.read') then
    raise exception using errcode = '42501', message = 'No tienes permiso para consultar el cumplimiento del consultorio.';
  end if;

  v_global := public.smyl_is_global_actor(v_tenant);

  select jsonb_build_object(
    'cycles', (select count(*) from public.smyl_sterilization_logs where tenant_id = v_tenant and (branch_id is null or public.smyl_actor_in_branch(v_tenant, branch_id)) and kind = 'cycle' and occurred_at >= v_from and occurred_at < v_to),
    'bio_tests', (select count(*) from public.smyl_sterilization_logs where tenant_id = v_tenant and (branch_id is null or public.smyl_actor_in_branch(v_tenant, branch_id)) and kind = 'biological_test' and occurred_at >= v_from and occurred_at < v_to),
    'last_cycle_at', (select max(occurred_at) from public.smyl_sterilization_logs where tenant_id = v_tenant and (branch_id is null or public.smyl_actor_in_branch(v_tenant, branch_id)) and kind = 'cycle'),
    'last_bio_at', (select max(occurred_at) from public.smyl_sterilization_logs where tenant_id = v_tenant and (branch_id is null or public.smyl_actor_in_branch(v_tenant, branch_id)) and kind = 'biological_test'),
    'last_bio_result', (select bio_result from public.smyl_sterilization_logs where tenant_id = v_tenant and (branch_id is null or public.smyl_actor_in_branch(v_tenant, branch_id)) and kind = 'biological_test' order by occurred_at desc limit 1),
    'positives', (select count(*) from public.smyl_sterilization_logs where tenant_id = v_tenant and (branch_id is null or public.smyl_actor_in_branch(v_tenant, branch_id)) and bio_result = 'positive' and occurred_at >= v_from and occurred_at < v_to),
    'recent', coalesce((select jsonb_agg(to_jsonb(r) order by r.occurred_at desc) from (
        select id, kind, occurred_at, device, temperature_c, minutes, indicator_ok, bio_result, notes
          from public.smyl_sterilization_logs where tenant_id = v_tenant and (branch_id is null or public.smyl_actor_in_branch(v_tenant, branch_id)) and occurred_at >= v_from and occurred_at < v_to
         order by occurred_at desc limit 40) r), '[]'::jsonb))
  into v_steril;

  select jsonb_build_object(
    'collections', (select count(*) from public.smyl_rpbi_logs where tenant_id = v_tenant and (branch_id is null or public.smyl_actor_in_branch(v_tenant, branch_id)) and collected_at >= v_from::date and collected_at < v_to::date),
    'kg', (select coalesce(sum(kg), 0) from public.smyl_rpbi_logs where tenant_id = v_tenant and (branch_id is null or public.smyl_actor_in_branch(v_tenant, branch_id)) and collected_at >= v_from::date and collected_at < v_to::date),
    'last_at', (select max(collected_at) from public.smyl_rpbi_logs where tenant_id = v_tenant and (branch_id is null or public.smyl_actor_in_branch(v_tenant, branch_id))),
    'recent', coalesce((select jsonb_agg(to_jsonb(r) order by r.collected_at desc) from (
        select id, collected_at, company, manifest, kg, notes
          from public.smyl_rpbi_logs where tenant_id = v_tenant and (branch_id is null or public.smyl_actor_in_branch(v_tenant, branch_id)) and collected_at >= v_from::date and collected_at < v_to::date
         order by collected_at desc limit 40) r), '[]'::jsonb))
  into v_rpbi;

  select coalesce(jsonb_agg(jsonb_build_object('key', item_key, 'status', status, 'reference', reference, 'valid_until', valid_until, 'notes', notes, 'updated_at', updated_at)), '[]'::jsonb)
    into v_items from public.smyl_compliance_items where tenant_id = v_tenant;

  select count(*) filter (where status = 'signed' and signed_at >= v_from and signed_at < v_to),
         count(*) filter (where status = 'draft' and created_at >= v_from and created_at < v_to),
         count(*) filter (where status = 'signed' and signed_at >= v_from and signed_at < v_to and public.smyl_procedure_block_valid(document->'procedure'))
    into v_signed, v_draft, v_verified from public.smyl_clinical_notes where tenant_id = v_tenant and (v_global or public.smyl_can_access_patient(tenant_id, patient_id, 'clinical'));
  if to_regclass('public.smyl_informed_consents') is not null then
    execute 'select count(*) filter (where signed_at >= $2 and signed_at < $3), count(*) filter (where revoked_at >= $2 and revoked_at < $3) from public.smyl_informed_consents where tenant_id = $1 and ($4 or public.smyl_can_access_patient(tenant_id, patient_id, ''clinical''))'
      into v_consents, v_revoked using v_tenant, v_from, v_to, v_global;
  end if;
  select count(*) into v_visits from public.smyl_appointments
   where tenant_id = v_tenant and status in ('completed', 'in_progress', 'arrived') and starts_at >= v_from and starts_at < v_to
     and (branch_id is null or public.smyl_actor_in_branch(v_tenant, branch_id));

  v_activity := jsonb_build_object('signed_notes', v_signed, 'draft_notes', v_draft, 'verified_procedures', v_verified,
                                   'consents_signed', v_consents, 'consents_revoked', v_revoked, 'visits', v_visits);
  return jsonb_build_object('from', v_from::date, 'to', (v_to - interval '1 day')::date, 'sterilization', v_steril, 'rpbi', v_rpbi, 'items', v_items, 'activity', v_activity);
end;
$function$;

CREATE OR REPLACE FUNCTION public.smyl_daily_sanitation_overview(p_branch_id uuid DEFAULT NULL::uuid, p_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_branch public.smyl_branches;
  v_local_now timestamp;
  v_date date;
  v_actor text := '';
  v_shift text;
  v_items jsonb;
  v_history jsonb;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'clinical.read') then
    raise exception using errcode = '42501', message = 'No tienes permiso para consultar la bitácora sanitaria.';
  end if;

  if p_branch_id is not null then
    if not public.smyl_actor_in_branch(v_tenant, p_branch_id) then
      raise exception using errcode = '42501', message = 'No tienes acceso a esa sucursal.';
    end if;
    select * into v_branch from public.smyl_branches
     where tenant_id = v_tenant and id = p_branch_id and active;
  else
    select * into v_branch from public.smyl_branches
     where tenant_id = v_tenant and active and public.smyl_actor_in_branch(v_tenant, id)
     order by is_default desc, created_at limit 1;
  end if;
  if v_branch.id is null then
    raise exception using errcode = 'P0002', message = 'Selecciona una sucursal activa para llevar la bitácora.';
  end if;

  v_local_now := timezone(v_branch.timezone, now());
  v_date := coalesce(p_date, v_local_now::date);
  if v_date > v_local_now::date or v_date < v_local_now::date - 30 then
    raise exception using errcode = '22023', message = 'La bitácora sólo admite hoy o los últimos 30 días.';
  end if;
  v_shift := case when v_local_now::time < time '14:00' then 'Matutino'
                  when v_local_now::time < time '20:00' then 'Vespertino' else 'Cierre' end;

  select coalesce(nullif(btrim(cu.nombre), ''), nullif(btrim(cu.email), ''), '')
    into v_actor from public.camila_usuarios cu
   where cu.tenant_id = v_tenant and cu.id = auth.uid() and cu.activo limit 1;
  if coalesce(v_actor, '') = '' then
    select coalesce(nullif(btrim(ct.nombre), ''), 'Responsable de la clínica') into v_actor
      from public.camila_tenants ct where ct.id = v_tenant;
  end if;

  perform public.smyl_sync_sanitation_assets(v_tenant, v_branch.id);

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id, 'name', a.name, 'category', a.category,
           'default_task', a.default_task,
           'default_product', coalesce(nullif(a.default_product, ''), prev.product_method, ''),
           'source_key', a.source_key, 'editable', a.source_key like 'custom:%',
           'last_log', case when l.id is null then null else jsonb_build_object(
             'id', l.id, 'status', l.status, 'occurred_at', l.occurred_at,
             'shift', l.shift_name, 'product_method', l.product_method,
             'notes', l.notes, 'responsible_name', l.responsible_name,
             'captured_at', l.captured_at
           ) end
         ) order by a.sort_order, a.name), '[]'::jsonb)
    into v_items
    from public.smyl_sanitation_assets a
    left join lateral (
      select x.* from public.smyl_sanitation_logs x
       where x.tenant_id = a.tenant_id and x.branch_id = a.branch_id
         and x.asset_id = a.id and x.activity_date = v_date
       order by x.captured_at desc limit 1
    ) l on true
    left join lateral (
      select nullif(x.product_method, '') as product_method
        from public.smyl_sanitation_logs x
       where x.tenant_id = a.tenant_id and x.branch_id = a.branch_id
         and x.asset_id = a.id and nullif(x.product_method, '') is not null
       order by x.occurred_at desc limit 1
    ) prev on true
   where a.tenant_id = v_tenant and a.branch_id = v_branch.id and a.active;

  select coalesce(jsonb_agg(to_jsonb(h) order by h.occurred_at desc), '[]'::jsonb)
    into v_history from (
      select id, batch_id, activity_date, occurred_at, shift_name, asset_name,
             task_name, status, product_method, notes, responsible_name, captured_at
        from public.smyl_sanitation_logs
       where tenant_id = v_tenant and branch_id = v_branch.id
         and activity_date >= v_date - 6 and activity_date <= v_date
       order by occurred_at desc limit 80
    ) h;

  return jsonb_build_object(
    'context', jsonb_build_object(
      'branch_id', v_branch.id, 'branch_name', v_branch.name, 'timezone', v_branch.timezone,
      'date', to_char(v_date, 'YYYY-MM-DD'), 'time', to_char(v_local_now, 'HH24:MI'),
      'shift', v_shift, 'responsible_name', v_actor,
      'can_write', public.smyl_has_permission(v_tenant, 'clinical.write'),
      'can_manage', public.smyl_has_permission(v_tenant, 'settings.manage')
    ),
    'items', v_items, 'history', v_history
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.smyl_professional_travel_conflicts()
 RETURNS TABLE(professional_id uuid, weekday smallint, branch_a uuid, starts_a time without time zone, ends_a time without time zone, branch_b uuid, starts_b time without time zone, ends_b time without time zone, gap_minutes integer, required_minutes integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_margin integer;
begin
  -- Mismo permiso que la lectura de smyl_professional_hours: la lista no debe mostrar horarios a quien no puede verlos.
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'schedule.read') then
    raise exception using errcode = '42501', message = 'Sin permiso para consultar los horarios.';
  end if;
  select coalesce((select r.professional_travel_margin_minutes from public.smyl_schedule_rules r where r.tenant_id = v_tenant), 45)
    into v_margin;
  return query
    select a.professional_id, a.weekday,
           a.branch_id, a.starts_at, a.ends_at,
           b.branch_id, b.starts_at, b.ends_at,
           -- Separación en minutos entre el final de uno y el inicio del otro (negativa si se traslapan).
           greatest((extract(epoch from b.starts_at) / 60)::integer - (extract(epoch from a.ends_at) / 60)::integer,
                    (extract(epoch from a.starts_at) / 60)::integer - (extract(epoch from b.ends_at) / 60)::integer),
           v_margin
    from public.smyl_professional_hours a
    join public.smyl_professional_hours b
      on b.tenant_id = a.tenant_id and b.professional_id = a.professional_id and b.weekday = a.weekday
     and b.active and b.branch_id <> a.branch_id and a.id < b.id
    where a.tenant_id = v_tenant and a.active
      and public.smyl_actor_in_branch(v_tenant, a.branch_id) and public.smyl_actor_in_branch(v_tenant, b.branch_id)
      and (extract(epoch from a.starts_at) / 60)::integer < (extract(epoch from b.ends_at) / 60)::integer + v_margin
      and (extract(epoch from a.ends_at) / 60)::integer + v_margin > (extract(epoch from b.starts_at) / 60)::integer
    order by a.professional_id, a.weekday, a.starts_at;
end;
$function$;

CREATE OR REPLACE FUNCTION public.smyl_appointment_quote_links_for(p_appointment_ids uuid[])
 RETURNS TABLE(appointment_id uuid, proposal_id uuid, proposal_item_id text, label text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_tenant uuid := public.smyl_current_tenant();
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'schedule.read') then return; end if;
  if coalesce(array_length(p_appointment_ids, 1), 0) = 0 then return; end if;
  if array_length(p_appointment_ids, 1) > 300 then
    raise exception using errcode = '22023', message = 'Demasiadas citas en una sola consulta.';
  end if;
  return query
  select l.appointment_id, l.proposal_id, l.proposal_item_id,
         (select max(c.concept) from public.smyl_finance_charges c
           where c.tenant_id = v_tenant and c.proposal_id = l.proposal_id and c.proposal_item_id = l.proposal_item_id and c.status <> 'voided')
    from public.smyl_appointment_quote_links l
   where l.tenant_id = v_tenant and l.appointment_id = any (p_appointment_ids)
     and exists (select 1 from public.smyl_appointments a
                  where a.tenant_id = l.tenant_id and a.id = l.appointment_id
                    and public.smyl_can_access_schedule_row(a.tenant_id, a.branch_id, a.professional_id, a.patient_id));
end;
$function$;

CREATE OR REPLACE FUNCTION public.smyl_appointment_quote_candidates(p_appointment_id uuid)
 RETURNS TABLE(proposal_id uuid, proposal_revision integer, proposal_item_id text, label text, service_id uuid, quantity numeric, linked integer, remaining numeric, linked_here boolean, suggested boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_appt public.smyl_appointments;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'schedule.read') then return; end if;
  select * into v_appt from public.smyl_appointments where id = p_appointment_id and tenant_id = v_tenant;
  if not found or v_appt.patient_id is null then return; end if;
  if not public.smyl_can_access_schedule_row(v_tenant, v_appt.branch_id, v_appt.professional_id, v_appt.patient_id) then return; end if;
  return query
  with charged as (
    select c.proposal_id as pid, c.proposal_revision as rev, c.proposal_item_id as iid,
           max(c.concept) as label, max(c.service_id::text)::uuid as sid, sum(c.quantity) as qty
      from public.smyl_finance_charges c
     where c.tenant_id = v_tenant and c.patient_id = v_appt.patient_id and c.status <> 'voided'
       and c.proposal_id is not null and c.proposal_item_id is not null
     group by c.proposal_id, c.proposal_revision, c.proposal_item_id
  ), counted as (
    select ch.*, (select count(*) from public.smyl_appointment_quote_links l
                   where l.tenant_id = v_tenant and l.proposal_id = ch.pid and l.proposal_item_id = ch.iid)::integer as n,
           exists (select 1 from public.smyl_appointment_quote_links l
                    where l.tenant_id = v_tenant and l.appointment_id = p_appointment_id and l.proposal_id = ch.pid and l.proposal_item_id = ch.iid) as here
      from charged ch
  )
  select k.pid, k.rev, k.iid, k.label, k.sid, k.qty, k.n, greatest(k.qty - k.n, 0), k.here,
         (v_appt.service_id is not null and k.sid is not distinct from v_appt.service_id)
    from counted k
   where k.here or k.qty - k.n > 0
   order by k.here desc, (v_appt.service_id is not null and k.sid is not distinct from v_appt.service_id) desc, k.label;
end;
$function$;

commit;
