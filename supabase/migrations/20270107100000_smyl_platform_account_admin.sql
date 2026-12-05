-- SMYL · Consola de la plataforma, fase 1a: administración de la cuenta de cada clínica.
--
-- Propósito: que la consola del dueño de SMYL (LANA, servidor a servidor) pueda ver el detalle de una clínica como cliente
-- (equipo, invitaciones, consumo de IA, almacenamiento, cobro, bitácora, notas internas) y ajustar vencimiento, plan y
-- límite de almacenamiento. Todo lo que cambia queda en smyl_platform_audit.
--
-- Qué NUNCA sale de aquí: camila_tenants.config, datos de pacientes ni contenido clínico. El detalle solo trae datos de la
-- clínica como cliente y conteos/sumas.
--
-- Qué hace (aditivo e idempotente; no borra ni reescribe datos clínicos):
--   1. Amplía el CHECK de smyl_platform_audit.action con clinic_set_expiry, clinic_set_plan y clinic_set_storage_limit.
--   2. smyl_platform_notes: notas internas por clínica, solo de agregado (trigger bloquea UPDATE, DELETE y TRUNCATE).
--   3. smyl_platform_set_tenant_expiry(uuid, timestamptz, text, text)   cambia vence_en y audita.
--   4. smyl_platform_set_tenant_plan(uuid, text, text, text)            cambia plan y limite_diagnosticos y audita.
--      NO toca diagnosticos_usados ni la suscripción de Openpay (solo avisa si el cobro no coincide).
--   5. smyl_platform_set_storage_limit(uuid, bigint, text, text)        cambia el límite de almacenamiento y audita.
--   6. smyl_platform_note_add(uuid, text, text)                         agrega una nota interna.
--   7. smyl_platform_clinic_detail(uuid)                                detalle de la clínica en un solo jsonb.
-- No existe tope de IA por clínica: el detalle solo MIDE el consumo.
--
-- Requiere 20261217110000, 20261228100000, 20261031120000, 20261116140000, 20261026190000 y 20261123140000.
-- Aplicar a mano en Supabase → SQL Editor. Todas las funciones: solo rol de servicio.

begin;

-- 1. Bitácora: acciones nuevas ------------------------------------------------------------------------------------------
alter table public.smyl_platform_audit drop constraint if exists smyl_platform_audit_action_check;
alter table public.smyl_platform_audit add constraint smyl_platform_audit_action_check
  check (action in ('clinic_suspend', 'clinic_reactivate', 'lead_create', 'lead_update', 'clinic_mark_internal', 'clinic_unmark_internal',
                    'clinic_set_expiry', 'clinic_set_plan', 'clinic_set_storage_limit'));

-- 2. Notas internas (solo agregar) --------------------------------------------------------------------------------------
create table if not exists public.smyl_platform_notes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  actor text not null check (char_length(actor) between 1 and 200),
  nota text not null check (char_length(btrim(nota)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists smyl_platform_notes_tenant_idx on public.smyl_platform_notes (tenant_id, created_at desc);

alter table public.smyl_platform_notes enable row level security;
revoke all on public.smyl_platform_notes from public, anon, authenticated;
grant select, insert on public.smyl_platform_notes to service_role;

create or replace function public.smyl_platform_notes_immutable()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
  raise exception using errcode = '55000', message = 'Las notas de la consola no se pueden modificar ni borrar.';
end;
$$;
revoke all on function public.smyl_platform_notes_immutable() from public, anon, authenticated;
drop trigger if exists smyl_platform_notes_no_change on public.smyl_platform_notes;
create trigger smyl_platform_notes_no_change before update or delete on public.smyl_platform_notes
  for each row execute function public.smyl_platform_notes_immutable();
drop trigger if exists smyl_platform_notes_no_truncate on public.smyl_platform_notes;
create trigger smyl_platform_notes_no_truncate before truncate on public.smyl_platform_notes
  for each statement execute function public.smyl_platform_notes_immutable();

-- 3. Vencimiento --------------------------------------------------------------------------------------------------------
create or replace function public.smyl_platform_set_tenant_expiry(p_tenant uuid, p_vence_en timestamptz, p_motivo text, p_actor text)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_motivo text := btrim(coalesce(p_motivo, ''));
  v_actor text := btrim(coalesce(p_actor, ''));
  v_before timestamptz;
begin
  if char_length(v_motivo) < 3 or char_length(v_motivo) > 500 then
    raise exception using errcode = '22023', message = 'El motivo debe tener entre 3 y 500 caracteres.';
  end if;
  if char_length(v_actor) < 1 or char_length(v_actor) > 200 then
    raise exception using errcode = '22023', message = 'Falta quién realiza la acción.';
  end if;
  if p_vence_en is null or p_vence_en <= now() or p_vence_en > now() + interval '400 days' then
    raise exception using errcode = '22023', message = 'El vencimiento debe ser posterior a ahora y de máximo 400 días.';
  end if;
  select t.vence_en into v_before from public.camila_tenants t where t.id = p_tenant for update;
  if not found then raise exception using errcode = 'P0002', message = 'La clínica no existe.'; end if;
  if v_before is not distinct from p_vence_en then
    return jsonb_build_object('changed', false, 'vence_en', v_before);
  end if;
  update public.camila_tenants set vence_en = p_vence_en where id = p_tenant;
  insert into public.smyl_platform_audit (actor, action, tenant_id, motivo, before, after)
  values (v_actor, 'clinic_set_expiry', p_tenant, v_motivo,
          jsonb_build_object('vence_en', v_before), jsonb_build_object('vence_en', p_vence_en));
  return jsonb_build_object('changed', true, 'vence_en', p_vence_en);
end;
$$;
revoke all on function public.smyl_platform_set_tenant_expiry(uuid, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.smyl_platform_set_tenant_expiry(uuid, timestamptz, text, text) to service_role;

-- 4. Plan ---------------------------------------------------------------------------------------------------------------
-- Mapa plan → límite de diagnósticos: el mismo del guardián camila_proteger_cuota_tenant(). No toca diagnosticos_usados
-- ni la suscripción de Openpay: «billing_mismatch» avisa cuando el cobro vigente no coincide con el plan asignado.
create or replace function public.smyl_platform_set_tenant_plan(p_tenant uuid, p_plan text, p_motivo text, p_actor text)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_limites constant jsonb := '{"esencial":15,"profesional":40,"premium":100}'::jsonb;
  v_motivo text := btrim(coalesce(p_motivo, ''));
  v_actor text := btrim(coalesce(p_actor, ''));
  v_plan text := btrim(coalesce(p_plan, ''));
  v_limite integer;
  v_before_plan text;
  v_before_limit integer;
  v_changed boolean := false;
  v_billing text;
begin
  if char_length(v_motivo) < 3 or char_length(v_motivo) > 500 then
    raise exception using errcode = '22023', message = 'El motivo debe tener entre 3 y 500 caracteres.';
  end if;
  if char_length(v_actor) < 1 or char_length(v_actor) > 200 then
    raise exception using errcode = '22023', message = 'Falta quién realiza la acción.';
  end if;
  if not (v_limites ? v_plan) then
    raise exception using errcode = '22023', message = 'El plan no es válido.';
  end if;
  v_limite := (v_limites ->> v_plan)::integer;
  select t.plan, t.limite_diagnosticos into v_before_plan, v_before_limit from public.camila_tenants t where t.id = p_tenant for update;
  if not found then raise exception using errcode = 'P0002', message = 'La clínica no existe.'; end if;
  if v_before_plan is distinct from v_plan or v_before_limit is distinct from v_limite then
    update public.camila_tenants set plan = v_plan, limite_diagnosticos = v_limite where id = p_tenant;
    insert into public.smyl_platform_audit (actor, action, tenant_id, motivo, before, after)
    values (v_actor, 'clinic_set_plan', p_tenant, v_motivo,
            jsonb_build_object('plan', v_before_plan, 'limite_diagnosticos', v_before_limit),
            jsonb_build_object('plan', v_plan, 'limite_diagnosticos', v_limite));
    v_changed := true;
  end if;
  select s.plan_key into v_billing from public.smyl_billing_subscriptions s
   where s.tenant_id = p_tenant and s.environment = 'production' and s.status in ('active', 'past_due')
   order by (s.status = 'active') desc, s.created_at desc limit 1;
  return jsonb_build_object('changed', v_changed, 'plan', v_plan, 'limite_diagnosticos', v_limite,
                            'billing_plan_key', v_billing, 'billing_mismatch', v_billing is not null and v_billing is distinct from v_plan);
end;
$$;
revoke all on function public.smyl_platform_set_tenant_plan(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.smyl_platform_set_tenant_plan(uuid, text, text, text) to service_role;

-- 5. Límite de almacenamiento (null = sin límite; tope 10 TiB) ----------------------------------------------------------
create or replace function public.smyl_platform_set_storage_limit(p_tenant uuid, p_limit_bytes bigint, p_motivo text, p_actor text)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_motivo text := btrim(coalesce(p_motivo, ''));
  v_actor text := btrim(coalesce(p_actor, ''));
  v_before bigint;
begin
  if char_length(v_motivo) < 3 or char_length(v_motivo) > 500 then
    raise exception using errcode = '22023', message = 'El motivo debe tener entre 3 y 500 caracteres.';
  end if;
  if char_length(v_actor) < 1 or char_length(v_actor) > 200 then
    raise exception using errcode = '22023', message = 'Falta quién realiza la acción.';
  end if;
  if p_limit_bytes is not null and (p_limit_bytes <= 0 or p_limit_bytes > 10995116277760) then
    raise exception using errcode = '22023', message = 'El límite debe ser mayor que cero y de máximo 10 TiB.';
  end if;
  perform 1 from public.camila_tenants t where t.id = p_tenant for update;
  if not found then raise exception using errcode = 'P0002', message = 'La clínica no existe.'; end if;
  select s.limit_bytes into v_before from public.smyl_storage_settings s where s.tenant_id = p_tenant;
  if v_before is not distinct from p_limit_bytes then
    return jsonb_build_object('changed', false, 'limit_bytes', v_before);
  end if;
  perform public.smyl_set_storage_limit(p_tenant, p_limit_bytes);
  insert into public.smyl_platform_audit (actor, action, tenant_id, motivo, before, after)
  values (v_actor, 'clinic_set_storage_limit', p_tenant, v_motivo,
          jsonb_build_object('limit_bytes', v_before), jsonb_build_object('limit_bytes', p_limit_bytes));
  return jsonb_build_object('changed', true, 'limit_bytes', p_limit_bytes);
end;
$$;
revoke all on function public.smyl_platform_set_storage_limit(uuid, bigint, text, text) from public, anon, authenticated;
grant execute on function public.smyl_platform_set_storage_limit(uuid, bigint, text, text) to service_role;

-- 6. Notas internas -----------------------------------------------------------------------------------------------------
create or replace function public.smyl_platform_note_add(p_tenant uuid, p_nota text, p_actor text)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_nota text := btrim(coalesce(p_nota, ''));
  v_actor text := btrim(coalesce(p_actor, ''));
  v_row public.smyl_platform_notes;
begin
  if char_length(v_nota) < 1 or char_length(v_nota) > 2000 then
    raise exception using errcode = '22023', message = 'La nota debe tener entre 1 y 2000 caracteres.';
  end if;
  if char_length(v_actor) < 1 or char_length(v_actor) > 200 then
    raise exception using errcode = '22023', message = 'Falta quién realiza la acción.';
  end if;
  perform 1 from public.camila_tenants t where t.id = p_tenant;
  if not found then raise exception using errcode = 'P0002', message = 'La clínica no existe.'; end if;
  insert into public.smyl_platform_notes (tenant_id, actor, nota) values (p_tenant, v_actor, v_nota) returning * into v_row;
  return jsonb_build_object('id', v_row.id, 'created_at', v_row.created_at, 'actor', v_row.actor, 'nota', v_row.nota);
end;
$$;
revoke all on function public.smyl_platform_note_add(uuid, text, text) from public, anon, authenticated;
grant execute on function public.smyl_platform_note_add(uuid, text, text) to service_role;

-- 7. Detalle de la clínica ----------------------------------------------------------------------------------------------
-- Nunca devuelve config, ids de personas ni datos de pacientes. El consumo de IA es del mes en curso (UTC).
create or replace function public.smyl_platform_clinic_detail(p_tenant uuid)
returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare
  t public.camila_tenants;
  v_month timestamptz := (date_trunc('month', now() at time zone 'utc')) at time zone 'utc';
  v_prev_cost numeric;
  v_features jsonb;
  v_storage_limit bigint;
begin
  select * into t from public.camila_tenants where id = p_tenant;
  if not found then raise exception using errcode = 'P0002', message = 'La clínica no existe.'; end if;

  select coalesce(jsonb_agg(jsonb_build_object('feature', f.feature, 'requests', f.requests, 'errors', f.errors, 'cost_usd', f.cost)
                            order by f.cost desc, f.feature), '[]'::jsonb)
    into v_features
    from (select l.feature, count(*)::int requests, (count(*) filter (where l.outcome = 'error'))::int errors,
                 coalesce(sum(l.estimated_cost_usd), 0) cost
            from public.smyl_ai_usage_log l
           where l.tenant_id = p_tenant and l.created_at >= v_month
           group by l.feature) f;
  select coalesce(sum(l.estimated_cost_usd), 0) into v_prev_cost
    from public.smyl_ai_usage_log l
   where l.tenant_id = p_tenant and l.created_at >= v_month - interval '1 month' and l.created_at < v_month;
  select s.limit_bytes into v_storage_limit from public.smyl_storage_settings s where s.tenant_id = p_tenant;

  return jsonb_build_object(
    'id', t.id,
    'nombre', t.nombre,
    'email', t.email,
    'plan', t.plan,
    'activo', t.activo,
    'vence_en', t.vence_en,
    'internal', t.is_internal,
    'created_at', t.created_at,
    'diagnosticos', jsonb_build_object('usados', t.diagnosticos_usados, 'limite', t.limite_diagnosticos),
    'team', coalesce((select jsonb_agg(jsonb_build_object('nombre', m.nombre, 'email', m.email, 'rol', m.rol, 'activo', m.activo,
                                                          'last_sign_in_at', u.last_sign_in_at)
                                       order by (m.rol = 'dueño') desc, m.nombre nulls last, m.email)
                        from public.camila_usuarios m left join auth.users u on u.id = m.id
                       where m.tenant_id = p_tenant), '[]'::jsonb),
    'invitations', coalesce((select jsonb_agg(jsonb_build_object('email', i.email, 'display_name', i.display_name, 'member_kind', i.member_kind,
                                                                 'invited_at', i.invited_at, 'expires_at', i.expires_at)
                                              order by i.invited_at desc)
                               from public.smyl_staff_invitations i
                              where i.tenant_id = p_tenant and i.status = 'pending' and i.expires_at > now()), '[]'::jsonb),
    'ai_usage', jsonb_build_object(
      'month_start', v_month,
      'by_feature', v_features,
      'total_requests', coalesce((select sum((x ->> 'requests')::int) from jsonb_array_elements(v_features) x), 0),
      'total_cost_usd', coalesce((select sum((x ->> 'cost_usd')::numeric) from jsonb_array_elements(v_features) x), 0),
      'previous_month_cost_usd', v_prev_cost),
    'storage', jsonb_build_object('used_bytes', public.smyl_storage_used_bytes(p_tenant), 'limit_bytes', v_storage_limit),
    'billing', coalesce((select jsonb_agg(jsonb_build_object('environment', b.environment, 'status', b.status, 'plan_key', b.plan_key,
                                                             'periodo', b.periodo, 'next_charge_date', b.next_charge_date,
                                                             'period_end_date', b.period_end_date, 'cancel_at_period_end', b.cancel_at_period_end)
                                          order by (b.environment = 'production') desc, b.created_at desc)
                           from public.smyl_billing_subscriptions b where b.tenant_id = p_tenant), '[]'::jsonb),
    'audit', coalesce((select jsonb_agg(jsonb_build_object('created_at', a.created_at, 'actor', a.actor, 'action', a.action,
                                                           'motivo', a.motivo, 'before', a.before, 'after', a.after)
                                        order by a.created_at desc, a.id desc)
                         from (select * from public.smyl_platform_audit where tenant_id = p_tenant
                                order by created_at desc, id desc limit 30) a), '[]'::jsonb),
    'notes', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'created_at', n.created_at, 'actor', n.actor, 'nota', n.nota)
                                        order by n.created_at desc, n.id)
                         from (select * from public.smyl_platform_notes where tenant_id = p_tenant
                                order by created_at desc, id limit 50) n), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.smyl_platform_clinic_detail(uuid) from public, anon, authenticated;
grant execute on function public.smyl_platform_clinic_detail(uuid) to service_role;

commit;
