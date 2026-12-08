-- Consola de la plataforma: uso real de una clínica en los últimos 30 días (solo lectura, solo conteos).
-- Aditiva e idempotente: una función nueva. No escribe nada, no devuelve nombres, ids ni correos de pacientes o de personas.
-- Solo el rol de servicio la ejecuta (la Edge Function `smyl-platform`).
--
-- Rendimiento: las citas usan smyl_appointments_calendar_idx (tenant_id, starts_at, ends_at); los pacientes,
-- camila_pacientes_tenant_idx (tenant_id, created_at). smyl_encounters y smyl_ai_usage_log no tienen un índice
-- por (tenant_id, fecha): se filtra por tenant_id (índice de clave foránea o de unicidad por tenant) y el resto
-- se evalúa sobre las filas de esa clínica. Es una consulta puntual de la consola (una clínica a la vez),
-- no de la aplicación de las clínicas, y por eso no se agregan índices nuevos.
begin;

create or replace function public.smyl_platform_clinic_activity(p_tenant uuid)
returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare
  v_now timestamptz := now();
  v_since timestamptz := now() - interval '30 days';
  v_prev timestamptz := now() - interval '60 days';
  v_exists boolean;
  v_appts jsonb;
  v_enc_closed integer;
  v_enc_prev integer;
  v_pat_total integer;
  v_pat_new integer;
  v_team_total integer;
  v_team_active integer;
  v_ai numeric;
  v_fx numeric;
  v_billing jsonb;
begin
  select exists (select 1 from public.camila_tenants t where t.id = p_tenant) into v_exists;
  if not v_exists then raise exception using errcode = 'P0002', message = 'La clínica no existe.'; end if;

  select jsonb_build_object(
           'scheduled', count(*) filter (where a.starts_at >= v_since and a.starts_at < v_now and a.status <> 'cancelled'),
           'completed', count(*) filter (where a.starts_at >= v_since and a.starts_at < v_now and a.status = 'completed'),
           'no_show', count(*) filter (where a.starts_at >= v_since and a.starts_at < v_now and a.status = 'no_show'),
           'cancelled', count(*) filter (where a.starts_at >= v_since and a.starts_at < v_now and a.status = 'cancelled'),
           'upcoming_7d', count(*) filter (where a.starts_at >= v_now and a.starts_at < v_now + interval '7 days' and a.status <> 'cancelled'),
           'prev_scheduled', count(*) filter (where a.starts_at >= v_prev and a.starts_at < v_since and a.status <> 'cancelled'))
    into v_appts
    from public.smyl_appointments a
   where a.tenant_id = p_tenant and a.starts_at >= v_prev and a.starts_at < v_now + interval '7 days';

  select count(*) filter (where e.closed_at >= v_since and e.closed_at < v_now)::int,
         count(*) filter (where e.closed_at >= v_prev and e.closed_at < v_since)::int
    into v_enc_closed, v_enc_prev
    from public.smyl_encounters e
   where e.tenant_id = p_tenant and e.status = 'closed';

  select count(*)::int, (count(*) filter (where p.created_at >= v_since))::int
    into v_pat_total, v_pat_new
    from public.camila_pacientes p where p.tenant_id = p_tenant;

  select (count(*) filter (where m.activo))::int, (count(*) filter (where m.activo and u.last_sign_in_at >= v_since))::int
    into v_team_total, v_team_active
    from public.camila_usuarios m left join auth.users u on u.id = m.id
   where m.tenant_id = p_tenant;

  select coalesce(sum(l.estimated_cost_usd), 0) into v_ai
    from public.smyl_ai_usage_log l
   where l.tenant_id = p_tenant and l.created_at >= v_since and l.created_at < v_now;

  select s.fx_usd_mxn into v_fx from public.smyl_cost_settings s where s.id;

  select jsonb_build_object('plan_key', b.plan_key, 'periodo', b.periodo, 'status', b.status) into v_billing
    from public.smyl_billing_subscriptions b
   where b.tenant_id = p_tenant and b.environment = 'production'
   order by b.created_at desc
   limit 1;

  return jsonb_build_object(
    'period_days', 30,
    'since', v_since,
    'appointments', v_appts,
    'encounters_closed', v_enc_closed,
    'prev_encounters_closed', v_enc_prev,
    'patients_total', v_pat_total,
    'patients_new', v_pat_new,
    'team_total', v_team_total,
    'team_active', v_team_active,
    'ai_cost_usd', v_ai,
    'fx_usd_mxn', v_fx,
    'billing', v_billing);
end;
$$;
revoke all on function public.smyl_platform_clinic_activity(uuid) from public, anon, authenticated;
grant execute on function public.smyl_platform_clinic_activity(uuid) to service_role;

commit;
