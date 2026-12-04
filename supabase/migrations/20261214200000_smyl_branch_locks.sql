-- SMYL · Separación por sucursal · Fase 2A: candados en la base de datos.
--
-- Cierra lo que la Fase 1 (20261214100000) no cubría:
--  1. smyl_actor_in_branch / smyl_my_branch_ids: «¿esta persona pertenece a esa sucursal?» (dueño o branches.all,
--     sucursales asignadas, o sucursales del profesional ligado a su cuenta).
--  2. smyl_guard_branch_write: trigger genérico que revisa la sucursal ANTERIOR y la NUEVA de cada fila escrita
--     (también cuando la escribe una función SECURITY DEFINER, que se salta las políticas). Se omite para el
--     rol de servicio y para sesiones sin usuario (funciones edge, cron).
--  3. smyl_guard_patient_write: lo mismo para tablas financieras que cuelgan del paciente.
--  4. Políticas restrictivas de lectura en tablas que solo miraban el permiso.
--  5. Lecturas SECURITY DEFINER sin alcance: se envuelven (la función original pasa a *_unscoped, sin acceso
--     para usuarios) o se reescriben con el filtro de sucursal.
-- Aditiva e idempotente. No reclasifica datos. Los datos sin sucursal (NULL) siguen siendo visibles.

begin;

create or replace function public.smyl_my_branch_ids(p_tenant uuid)
returns setof uuid
language sql stable security definer set search_path = pg_catalog, public as $$
  select mb.branch_id
    from public.smyl_member_branches mb
    join public.camila_usuarios u on u.tenant_id = mb.tenant_id and u.id = mb.user_id and u.activo
   where mb.tenant_id = p_tenant and mb.user_id = auth.uid()
  union
  select pb.branch_id
    from public.smyl_professional_branches pb
   where pb.tenant_id = p_tenant and pb.professional_id = public.smyl_current_professional_id(p_tenant)
$$;
revoke all on function public.smyl_my_branch_ids(uuid) from public, anon;
grant execute on function public.smyl_my_branch_ids(uuid) to authenticated;

create or replace function public.smyl_actor_in_branch(p_tenant uuid, p_branch uuid)
returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select p_tenant is not null and p_branch is not null and (
       public.smyl_is_global_actor(p_tenant)
    or exists (select 1 from public.smyl_my_branch_ids(p_tenant) b(id) where b.id = p_branch)
  )
$$;
revoke all on function public.smyl_actor_in_branch(uuid, uuid) from public, anon;
grant execute on function public.smyl_actor_in_branch(uuid, uuid) to authenticated;

create or replace function public.smyl_guard_branch_write()
returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_col text := coalesce(nullif(tg_argv[0], ''), 'branch_id'); v_old uuid; v_new uuid;
begin
  if auth.uid() is null or auth.role() = 'service_role' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op <> 'INSERT' then
    v_old := nullif(to_jsonb(old) ->> v_col, '')::uuid;
    if v_old is not null and not public.smyl_actor_in_branch(old.tenant_id, v_old) then
      raise exception using errcode = '42501', message = 'Ese registro es de otra sucursal a la que no perteneces.';
    end if;
  end if;
  if tg_op <> 'DELETE' then
    v_new := nullif(to_jsonb(new) ->> v_col, '')::uuid;
    if v_new is not null and not public.smyl_actor_in_branch(new.tenant_id, v_new) then
      raise exception using errcode = '42501', message = 'No puedes registrar datos en una sucursal a la que no perteneces.';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke all on function public.smyl_guard_branch_write() from public, anon, authenticated;

create or replace function public.smyl_guard_patient_write()
returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if auth.uid() is null or auth.role() = 'service_role' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op <> 'INSERT' then
    if not public.smyl_can_access_finance_patient(old.tenant_id, old.patient_id) then
      raise exception using errcode = '42501', message = 'Ese paciente queda fuera de tus sucursales.';
    end if;
  end if;
  if tg_op <> 'DELETE' then
    if not public.smyl_can_access_finance_patient(new.tenant_id, new.patient_id) then
      raise exception using errcode = '42501', message = 'Ese paciente queda fuera de tus sucursales.';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke all on function public.smyl_guard_patient_write() from public, anon, authenticated;

-- Tablas con branch_id donde se escribe: el trigger revisa la sucursal anterior y la nueva.
do $guard$
declare t text;
begin
  foreach t in array array[
    'smyl_appointments','smyl_schedule_blocks','smyl_professional_hours','smyl_clinic_hours','smyl_rooms',
    'smyl_finance_charges','smyl_finance_payments','smyl_cash_sessions','smyl_proposal_charge_batches','smyl_proposals',
    'smyl_waitlist_entries','smyl_payment_links','smyl_prescriptions','smyl_procedure_executions','smyl_procedure_performances',
    'smyl_encounters','smyl_sterilization_logs','smyl_rpbi_logs','smyl_sanitation_assets','smyl_sanitation_logs',
    'smyl_service_branch_prices','smyl_appointment_negotiation_proposals'
  ] loop
    if to_regclass('public.' || t) is not null
       and exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t and c.column_name = 'branch_id')
       and exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t and c.column_name = 'tenant_id') then
      execute format('drop trigger if exists smyl_branch_guard on public.%I', t);
      execute format('create trigger smyl_branch_guard before insert or update or delete on public.%I for each row execute function public.smyl_guard_branch_write()', t);
    end if;
  end loop;
end
$guard$;

-- Tablas cuya columna de sucursal tiene otro nombre: el trigger recibe el nombre de la columna.
do $guard$
declare t text; c text;
begin
  foreach t in array array['smyl_finance_refunds','smyl_appointment_requests'] loop
    c := case t when 'smyl_finance_refunds' then 'refund_branch_id' else 'preferred_branch_id' end;
    if to_regclass('public.' || t) is not null
       and exists (select 1 from information_schema.columns k where k.table_schema = 'public' and k.table_name = t and k.column_name = c)
       and exists (select 1 from information_schema.columns k where k.table_schema = 'public' and k.table_name = t and k.column_name = 'tenant_id') then
      execute format('drop trigger if exists smyl_branch_guard on public.%I', t);
      execute format('create trigger smyl_branch_guard before insert or update or delete on public.%I for each row execute function public.smyl_guard_branch_write(%L)', t, c);
    end if;
  end loop;
end
$guard$;

-- Tablas financieras que cuelgan del paciente (sin branch_id).
do $guard$
declare t text;
begin
  foreach t in array array['smyl_payment_plans','smyl_finance_credit_applications','smyl_collection_reminders'] loop
    if to_regclass('public.' || t) is not null
       and exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t and c.column_name = 'patient_id') then
      execute format('drop trigger if exists smyl_patient_guard on public.%I', t);
      execute format('create trigger smyl_patient_guard before insert or update or delete on public.%I for each row execute function public.smyl_guard_patient_write()', t);
      execute format('drop policy if exists %I on public.%I', t || '_patient_scope_read', t);
      execute format('create policy %I on public.%I as restrictive for select to authenticated using (public.smyl_can_access_finance_patient(tenant_id, patient_id))', t || '_patient_scope_read', t);
    end if;
  end loop;
end
$guard$;

-- Lectura: tablas por sucursal que solo miraban el permiso. Los registros sin sucursal (NULL) siguen visibles.
do $guard$
declare t text;
begin
  foreach t in array array[
    'smyl_waitlist_entries','smyl_payment_links','smyl_sterilization_logs','smyl_rpbi_logs',
    'smyl_sanitation_assets','smyl_sanitation_logs','smyl_appointment_negotiation_proposals','smyl_staff_invitations'
  ] loop
    if to_regclass('public.' || t) is not null
       and exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t and c.column_name = 'branch_id') then
      execute format('drop policy if exists %I on public.%I', t || '_branch_read', t);
      execute format('create policy %I on public.%I as restrictive for select to authenticated using (branch_id is null or public.smyl_actor_in_branch(tenant_id, branch_id))', t || '_branch_read', t);
    end if;
  end loop;
  foreach t in array array['smyl_proposal_followups','smyl_proposal_shares'] loop
    if to_regclass('public.' || t) is not null and to_regclass('public.smyl_proposals') is not null then
      execute format('drop policy if exists %I on public.%I', t || '_branch_read', t);
      execute format('create policy %I on public.%I as restrictive for select to authenticated using (exists (select 1 from public.smyl_proposals p where p.tenant_id = %I.tenant_id and p.id = %I.proposal_id and (p.branch_id is null or public.smyl_actor_in_branch(p.tenant_id, p.branch_id))))', t || '_branch_read', t, t, t);
    end if;
  end loop;
end
$guard$;

-- Lecturas SECURITY DEFINER: la función original pasa a *_unscoped (sin acceso para usuarios) y la pública la envuelve.
do $wrap$
declare w record;
begin
  for w in select * from (values
    ('smyl_executive_dashboard', 'date,date,uuid'),
    ('smyl_treatment_operations', 'date,date'),
    ('smyl_finance_account_balances', 'uuid,date'),
    ('smyl_appointment_billing', 'uuid[]'),
    ('smyl_inventory_lot_stock', 'uuid'),
    ('smyl_inventory_last_movements', 'uuid')
  ) as v(name, args) loop
    if to_regprocedure(format('public.%s_unscoped(%s)', w.name, w.args)) is null
       and to_regprocedure(format('public.%s(%s)', w.name, w.args)) is not null then
      execute format('alter function public.%s(%s) rename to %s_unscoped', w.name, w.args, w.name);
      execute format('revoke all on function public.%s_unscoped(%s) from public, anon, authenticated', w.name, w.args);
    end if;
  end loop;
end
$wrap$;

create or replace function public.smyl_executive_dashboard(p_from date, p_to date, p_branch_id uuid default null)
returns jsonb
language plpgsql security definer stable set search_path = pg_catalog, public as $$
declare v_tenant uuid := public.smyl_current_tenant(); v_branch uuid := p_branch_id; v_mine uuid[];
begin
  if v_tenant is not null and not public.smyl_is_global_actor(v_tenant) then
    if v_branch is null then
      select coalesce(array_agg(b.id), '{}') into v_mine
        from public.smyl_my_branch_ids(v_tenant) b(id)
        join public.smyl_branches br on br.tenant_id = v_tenant and br.id = b.id and br.active;
      if coalesce(array_length(v_mine, 1), 0) = 0 then
        raise exception using errcode = '42501', message = 'No tienes una sucursal asignada para ver este reporte.';
      elsif array_length(v_mine, 1) > 1 then
        raise exception using errcode = '22023', message = 'Elige una de tus sucursales para ver este reporte.';
      end if;
      v_branch := v_mine[1];
    elsif not public.smyl_actor_in_branch(v_tenant, v_branch) then
      raise exception using errcode = '42501', message = 'No tienes acceso a esa sucursal.';
    end if;
  end if;
  return public.smyl_executive_dashboard_unscoped(p_from, p_to, v_branch);
end $$;
revoke all on function public.smyl_executive_dashboard(date, date, uuid) from public, anon;
grant execute on function public.smyl_executive_dashboard(date, date, uuid) to authenticated;

create or replace function public.smyl_treatment_operations(p_from date, p_to date)
returns jsonb
language plpgsql security definer stable set search_path = pg_catalog, public as $$
declare v_tenant uuid := public.smyl_current_tenant();
begin
  if v_tenant is not null and not public.smyl_is_global_actor(v_tenant) then
    raise exception using errcode = '42501', message = 'Este reporte abarca todas las sucursales y es del perfil «Todas las sucursales».';
  end if;
  return public.smyl_treatment_operations_unscoped(p_from, p_to);
end $$;
revoke all on function public.smyl_treatment_operations(date, date) from public, anon;
grant execute on function public.smyl_treatment_operations(date, date) to authenticated;

create or replace function public.smyl_finance_account_balances(p_patient_id uuid default null, p_today date default current_date)
returns table(patient_id uuid, total_amount numeric, paid_amount numeric, due_amount numeric, overdue_amount numeric, open_total_amount numeric, credit_amount numeric, open_charges integer, overdue_since date, next_due_on date, last_paid_at timestamptz)
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare v_tenant uuid := public.smyl_current_tenant();
begin
  if v_tenant is not null and public.smyl_effective_scope(v_tenant, 'finance') = 'clinic' then
    return query select * from public.smyl_finance_account_balances_unscoped(p_patient_id, p_today);
  else
    return query select b.* from public.smyl_finance_account_balances_unscoped(p_patient_id, p_today) b
      where public.smyl_can_access_finance_patient(v_tenant, b.patient_id);
  end if;
end $$;
revoke all on function public.smyl_finance_account_balances(uuid, date) from public, anon;
grant execute on function public.smyl_finance_account_balances(uuid, date) to authenticated;

create or replace function public.smyl_appointment_billing(p_appointment_ids uuid[])
returns table (appointment_id uuid, billing_state text, charged_amount numeric, due_amount numeric)
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare v_tenant uuid := public.smyl_current_tenant(); v_ids uuid[];
begin
  select coalesce(array_agg(a.id), '{}') into v_ids
    from public.smyl_appointments a
   where a.tenant_id = v_tenant and a.id = any(coalesce(p_appointment_ids, '{}'))
     and public.smyl_can_access_schedule_row(a.tenant_id, a.branch_id, a.professional_id, a.patient_id);
  return query select * from public.smyl_appointment_billing_unscoped(v_ids);
end $$;
revoke all on function public.smyl_appointment_billing(uuid[]) from public, anon;
grant execute on function public.smyl_appointment_billing(uuid[]) to authenticated;

create or replace function public.smyl_inventory_lot_stock(p_location_id uuid default null)
returns table(location_id uuid, item_id uuid, lot_id uuid, lot_code text, serial_number text, expires_on date, on_hand numeric)
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare v_tenant uuid := public.smyl_current_tenant();
begin
  return query select l.* from public.smyl_inventory_lot_stock_unscoped(p_location_id) l
    where public.smyl_is_global_actor(v_tenant) or public.smyl_inventory_location_visible(v_tenant, l.location_id);
end $$;
revoke all on function public.smyl_inventory_lot_stock(uuid) from public, anon;
grant execute on function public.smyl_inventory_lot_stock(uuid) to authenticated;

create or replace function public.smyl_inventory_last_movements(p_location_id uuid default null)
returns table(location_id uuid, item_id uuid, last_moved_at timestamptz)
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare v_tenant uuid := public.smyl_current_tenant();
begin
  return query select l.* from public.smyl_inventory_last_movements_unscoped(p_location_id) l
    where public.smyl_is_global_actor(v_tenant) or public.smyl_inventory_location_visible(v_tenant, l.location_id);
end $$;
revoke all on function public.smyl_inventory_last_movements(uuid) from public, anon;
grant execute on function public.smyl_inventory_last_movements(uuid) to authenticated;

-- Consumo de inventario: solo movimientos de las sucursales a las que perteneces.
create or replace function public.smyl_inventory_consumption_report(p_from date, p_to date)
returns table (
  professional_id uuid, professional_name text,
  service_id uuid, service_name text,
  item_id uuid, item_name text, unit text,
  movements bigint, quantity numeric, cost numeric, uncosted_quantity numeric
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_tenant uuid := public.smyl_current_tenant();
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'inventory.read') then
    raise exception using errcode = '42501', message = 'No tienes permiso para consultar el consumo de inventario.';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then
    raise exception using errcode = '22023', message = 'Elige un periodo de hasta 400 días.';
  end if;
  return query
  select pr.id, coalesce(pr.display_name, 'Sin profesional')::text,
         s.id, coalesce(s.name, 'Sin tratamiento')::text,
         i.id, i.name::text, i.unit::text,
         count(distinct m.id), sum(l.quantity)::numeric,
         sum(l.quantity * l.unit_cost) filter (where l.unit_cost is not null)::numeric,
         coalesce(sum(l.quantity) filter (where l.unit_cost is null), 0)::numeric
  from public.smyl_inventory_movements m
  join public.smyl_inventory_movement_lines l on l.tenant_id = m.tenant_id and l.movement_id = m.id
  join public.smyl_inventory_items i on i.tenant_id = l.tenant_id and i.id = l.item_id
  left join public.smyl_professionals pr on pr.tenant_id = m.tenant_id and pr.id = m.professional_id
  left join public.smyl_appointments a on a.tenant_id = m.tenant_id and a.id = m.appointment_id
  left join public.smyl_services s on s.tenant_id = a.tenant_id and s.id = a.service_id
  where m.tenant_id = v_tenant
    and m.movement_type = 'consumption'
    and (public.smyl_is_global_actor(m.tenant_id) or public.smyl_inventory_movement_visible(m.tenant_id, m.source_location_id, m.destination_location_id))
    and m.occurred_at >= p_from::timestamptz
    and m.occurred_at < (p_to + 1)::timestamptz
    and not exists (select 1 from public.smyl_inventory_movements r where r.tenant_id = m.tenant_id and r.reversal_of = m.id)
  group by pr.id, pr.display_name, s.id, s.name, i.id, i.name, i.unit;
end;
$function$;

create or replace function public.smyl_inventory_consumption_totals(p_from date, p_to date)
returns table (professional_id uuid, service_id uuid, movements bigint)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_tenant uuid := public.smyl_current_tenant();
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'inventory.read') then
    raise exception using errcode = '42501', message = 'No tienes permiso para consultar el consumo de inventario.';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then
    raise exception using errcode = '22023', message = 'Elige un periodo de hasta 400 días.';
  end if;
  return query
  select m.professional_id, a.service_id, count(*)::bigint
  from public.smyl_inventory_movements m
  left join public.smyl_appointments a on a.tenant_id = m.tenant_id and a.id = m.appointment_id
  where m.tenant_id = v_tenant
    and m.movement_type = 'consumption'
    and (public.smyl_is_global_actor(m.tenant_id) or public.smyl_inventory_movement_visible(m.tenant_id, m.source_location_id, m.destination_location_id))
    and m.occurred_at >= p_from::timestamptz
    and m.occurred_at < (p_to + 1)::timestamptz
    and not exists (select 1 from public.smyl_inventory_movements r where r.tenant_id = m.tenant_id and r.reversal_of = m.id)
  group by m.professional_id, a.service_id;
end;
$function$;

revoke all on function public.smyl_inventory_consumption_report(date, date) from public, anon;
grant execute on function public.smyl_inventory_consumption_report(date, date) to authenticated;
revoke all on function public.smyl_inventory_consumption_totals(date, date) from public, anon;
grant execute on function public.smyl_inventory_consumption_totals(date, date) to authenticated;

commit;
