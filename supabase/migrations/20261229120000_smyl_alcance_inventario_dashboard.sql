-- SMYL · Alcance por sucursal en Inventario (lotes, últimos movimientos, consumo) y en el
-- tablero ejecutivo (CR-05). Estas funciones SECURITY DEFINER no pasaban por RLS: un usuario
-- limitado a una sucursal veía lotes, consumo y cifras de todas. Además el costo del consumo
-- solo se entrega con inventory.costs. Aditiva e idempotente (create or replace).
begin;

CREATE OR REPLACE FUNCTION public.smyl_inventory_lot_stock(p_location_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(location_id uuid, item_id uuid, lot_id uuid, lot_code text, serial_number text, expires_on date, on_hand numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_tenant uuid:=public.smyl_current_tenant();
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant,'inventory.read') then raise exception using errcode='42501',message='No tienes permiso para consultar lotes.'; end if;
  return query with c as (
    select m.destination_location_id loc,l.item_id,l.lot_id,l.quantity qty from public.smyl_inventory_movements m join public.smyl_inventory_movement_lines l on l.tenant_id=m.tenant_id and l.movement_id=m.id where m.tenant_id=v_tenant and m.destination_location_id is not null
    union all select m.source_location_id,l.item_id,l.lot_id,-l.quantity from public.smyl_inventory_movements m join public.smyl_inventory_movement_lines l on l.tenant_id=m.tenant_id and l.movement_id=m.id where m.tenant_id=v_tenant and m.source_location_id is not null
  ) select c.loc,c.item_id,c.lot_id,coalesce(lo.lot_code,''),coalesce(lo.serial_number,''),lo.expires_on,sum(c.qty) from c left join public.smyl_inventory_lots lo on lo.tenant_id=v_tenant and lo.id=c.lot_id where (p_location_id is null or c.loc=p_location_id) and public.smyl_inventory_location_visible(v_tenant,c.loc) group by c.loc,c.item_id,c.lot_id,lo.lot_code,lo.serial_number,lo.expires_on having sum(c.qty)>0 order by lo.expires_on nulls last;
end; $function$;

CREATE OR REPLACE FUNCTION public.smyl_inventory_last_movements(p_location_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(location_id uuid, item_id uuid, last_moved_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_tenant uuid:=public.smyl_current_tenant();
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant,'inventory.read') then
    raise exception using errcode='42501', message='No tienes permiso para consultar inventario.';
  end if;
  return query
  with c as (
    select m.destination_location_id loc, l.item_id, m.occurred_at at
      from public.smyl_inventory_movements m join public.smyl_inventory_movement_lines l on l.tenant_id=m.tenant_id and l.movement_id=m.id
     where m.tenant_id=v_tenant and m.destination_location_id is not null
    union all
    select m.source_location_id, l.item_id, m.occurred_at
      from public.smyl_inventory_movements m join public.smyl_inventory_movement_lines l on l.tenant_id=m.tenant_id and l.movement_id=m.id
     where m.tenant_id=v_tenant and m.source_location_id is not null
  )
  select c.loc, c.item_id, max(c.at) from c where (p_location_id is null or c.loc=p_location_id) and public.smyl_inventory_location_visible(v_tenant,c.loc) group by c.loc, c.item_id;
end; $function$;

CREATE OR REPLACE FUNCTION public.smyl_inventory_consumption_report(p_from date, p_to date)
 RETURNS TABLE(professional_id uuid, professional_name text, service_id uuid, service_name text, item_id uuid, item_name text, unit text, movements bigint, quantity numeric, cost numeric, uncosted_quantity numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
         case when public.smyl_has_permission(v_tenant, 'inventory.costs') then sum(l.quantity * l.unit_cost) filter (where l.unit_cost is not null)::numeric else null end,
         case when public.smyl_has_permission(v_tenant, 'inventory.costs') then coalesce(sum(l.quantity) filter (where l.unit_cost is null), 0) else coalesce(sum(l.quantity), 0) end::numeric
  from public.smyl_inventory_movements m
  join public.smyl_inventory_movement_lines l on l.tenant_id = m.tenant_id and l.movement_id = m.id
  join public.smyl_inventory_items i on i.tenant_id = l.tenant_id and i.id = l.item_id
  left join public.smyl_professionals pr on pr.tenant_id = m.tenant_id and pr.id = m.professional_id
  left join public.smyl_appointments a on a.tenant_id = m.tenant_id and a.id = m.appointment_id
  left join public.smyl_services s on s.tenant_id = a.tenant_id and s.id = a.service_id
  where m.tenant_id = v_tenant
    and m.movement_type = 'consumption'
    and m.occurred_at >= p_from::timestamptz
    and m.occurred_at < (p_to + 1)::timestamptz
    and (public.smyl_inventory_location_visible(m.tenant_id, m.source_location_id)
         or (m.source_location_id is null and public.smyl_is_global_actor(m.tenant_id)))
    and not exists (select 1 from public.smyl_inventory_movements r where r.tenant_id = m.tenant_id and r.reversal_of = m.id)
  group by pr.id, pr.display_name, s.id, s.name, i.id, i.name, i.unit;
end;
$function$;

CREATE OR REPLACE FUNCTION public.smyl_inventory_consumption_totals(p_from date, p_to date)
 RETURNS TABLE(professional_id uuid, service_id uuid, movements bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
    and m.occurred_at >= p_from::timestamptz
    and m.occurred_at < (p_to + 1)::timestamptz
    and (public.smyl_inventory_location_visible(m.tenant_id, m.source_location_id)
         or (m.source_location_id is null and public.smyl_is_global_actor(m.tenant_id)))
    and not exists (select 1 from public.smyl_inventory_movements r where r.tenant_id = m.tenant_id and r.reversal_of = m.id)
  group by m.professional_id, a.service_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.smyl_executive_dashboard(p_from date, p_to date, p_branch_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_tenant uuid:=public.smyl_current_tenant();
  v_schedule boolean; v_finance boolean; v_inventory boolean;
  v_result jsonb; v_daily jsonb; v_services jsonb; v_professionals jsonb;
  v_appointments bigint:=0; v_completed bigint:=0; v_no_show bigint:=0; v_cancelled bigint:=0;
  v_billed numeric:=0; v_collected numeric:=0; v_refunds numeric:=0; v_outstanding numeric:=0;
  v_set uuid[]; v_low_stock bigint:=0; v_expiring bigint:=0; v_open_orders bigint:=0; v_open_cash bigint:=0;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant,'clinic.read') then raise exception using errcode='42501',message='Sin permiso para consultar reportes.'; end if;
  if p_from is null or p_to is null or p_from>p_to or p_to-p_from>366 then raise exception using errcode='22023',message='El periodo debe ser válido y no mayor a 366 días.'; end if;
  if p_branch_id is not null and not exists(select 1 from public.smyl_branches where tenant_id=v_tenant and id=p_branch_id and active) then raise exception using errcode='23503',message='Sucursal no disponible.'; end if;
  if p_branch_id is not null then
    if not public.smyl_branch_access(v_tenant,p_branch_id) then raise exception using errcode='42501',message='No tienes acceso a esa sucursal.'; end if;
    v_set:=array[p_branch_id];
  elsif not public.smyl_is_global_actor(v_tenant) then
    select coalesce(array_agg(b.id),array[]::uuid[]) into v_set from public.smyl_branches b where b.tenant_id=v_tenant and b.active and public.smyl_branch_access(v_tenant,b.id);
  end if;
  v_schedule:=public.smyl_has_permission(v_tenant,'schedule.read');
  v_finance:=public.smyl_has_permission(v_tenant,'finance.read');
  v_inventory:=public.smyl_has_permission(v_tenant,'inventory.read');
  if v_schedule then
    select count(*),count(*) filter(where status='completed'),count(*) filter(where status='no_show'),count(*) filter(where status='cancelled') into v_appointments,v_completed,v_no_show,v_cancelled from public.smyl_appointments where tenant_id=v_tenant and starts_at>=p_from::timestamptz and starts_at<(p_to+1)::timestamptz and (v_set is null or branch_id = any(v_set));
    select coalesce(jsonb_agg(to_jsonb(x) order by x.total desc),'[]'::jsonb) into v_services from (select s.id,s.name,count(a.id) total,count(a.id) filter(where a.status='completed') completed,count(a.id) filter(where a.status='no_show') no_show from public.smyl_services s left join public.smyl_appointments a on a.tenant_id=s.tenant_id and a.service_id=s.id and a.starts_at>=p_from::timestamptz and a.starts_at<(p_to+1)::timestamptz and (v_set is null or a.branch_id = any(v_set)) where s.tenant_id=v_tenant and s.active group by s.id,s.name having count(a.id)>0 order by count(a.id) desc limit 12) x;
    select coalesce(jsonb_agg(to_jsonb(x) order by x.total desc),'[]'::jsonb) into v_professionals from (select p.id,p.display_name,count(a.id) total,count(a.id) filter(where a.status='completed') completed,count(a.id) filter(where a.status='no_show') no_show from public.smyl_professionals p left join public.smyl_appointments a on a.tenant_id=p.tenant_id and a.professional_id=p.id and a.starts_at>=p_from::timestamptz and a.starts_at<(p_to+1)::timestamptz and (v_set is null or a.branch_id = any(v_set)) where p.tenant_id=v_tenant and p.active group by p.id,p.display_name having count(a.id)>0 order by count(a.id) desc limit 20) x;
  else v_services:='[]'::jsonb; v_professionals:='[]'::jsonb; end if;
  if v_finance then
    select coalesce(sum(total_amount),0) into v_billed from public.smyl_finance_charges where tenant_id=v_tenant and status='open' and created_at>=p_from::timestamptz and created_at<(p_to+1)::timestamptz and (v_set is null or branch_id = any(v_set));
    select coalesce(sum(amount),0) into v_collected from public.smyl_finance_payments where tenant_id=v_tenant and paid_at>=p_from::timestamptz and paid_at<(p_to+1)::timestamptz and (v_set is null or branch_id = any(v_set));
    select coalesce(sum(r.amount),0) into v_refunds from public.smyl_finance_refunds r join public.smyl_finance_payments p on p.tenant_id=r.tenant_id and p.id=r.payment_id where r.tenant_id=v_tenant and r.refunded_at>=p_from::timestamptz and r.refunded_at<(p_to+1)::timestamptz and (v_set is null or p.branch_id = any(v_set));
    select coalesce(sum(c.total_amount),0)-coalesce((select sum(a.amount) from public.smyl_finance_payment_allocations a join public.smyl_finance_charges c2 on c2.tenant_id=a.tenant_id and c2.id=a.charge_id where a.tenant_id=v_tenant and c2.status='open' and (v_set is null or c2.branch_id = any(v_set))),0)+coalesce((select sum(ra.amount) from public.smyl_finance_refund_allocations ra join public.smyl_finance_charges c3 on c3.tenant_id=ra.tenant_id and c3.id=ra.charge_id where ra.tenant_id=v_tenant and c3.status='open' and (v_set is null or c3.branch_id = any(v_set))),0) into v_outstanding from public.smyl_finance_charges c where c.tenant_id=v_tenant and c.status='open' and (v_set is null or c.branch_id = any(v_set));
    select count(*) into v_open_cash from public.smyl_cash_sessions where tenant_id=v_tenant and status='open' and (v_set is null or branch_id = any(v_set));
  end if;
  if v_inventory then
    select count(*) filter(where below_minimum),count(*) filter(where days_to_expiry between 0 and 30) into v_low_stock,v_expiring from public.smyl_inventory_snapshot(null) where v_set is null or branch_id = any(v_set);
    select count(*) into v_open_orders from public.smyl_purchase_orders po join public.smyl_inventory_locations l on l.tenant_id=po.tenant_id and l.id=po.destination_location_id where po.tenant_id=v_tenant and po.status in ('ordered','partially_received') and (v_set is null or l.branch_id = any(v_set));
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('day',d.day,'appointments',case when v_schedule then (select count(*) from public.smyl_appointments a where a.tenant_id=v_tenant and a.starts_at>=d.day and a.starts_at<d.day+interval '1 day' and (v_set is null or a.branch_id = any(v_set))) else null end,'collected',case when v_finance then (select coalesce(sum(p.amount),0) from public.smyl_finance_payments p where p.tenant_id=v_tenant and p.paid_at>=d.day and p.paid_at<d.day+interval '1 day' and (v_set is null or p.branch_id = any(v_set)))-(select coalesce(sum(r.amount),0) from public.smyl_finance_refunds r join public.smyl_finance_payments p2 on p2.tenant_id=r.tenant_id and p2.id=r.payment_id where r.tenant_id=v_tenant and r.refunded_at>=d.day and r.refunded_at<d.day+interval '1 day' and (v_set is null or p2.branch_id = any(v_set))) else null end) order by d.day),'[]'::jsonb) into v_daily from generate_series(p_from::timestamptz,p_to::timestamptz,interval '1 day') d(day);
  v_result:=jsonb_build_object('period',jsonb_build_object('from',p_from,'to',p_to,'branch_id',p_branch_id),'capabilities',jsonb_build_object('schedule',v_schedule,'finance',v_finance,'inventory',v_inventory),'metrics',jsonb_build_object('appointments',v_appointments,'completed',v_completed,'no_show',v_no_show,'cancelled',v_cancelled,'attendance_rate',case when v_completed+v_no_show=0 then 0 else round(v_completed*100.0/(v_completed+v_no_show),1) end,'billed',case when v_finance then v_billed else null end,'collected',case when v_finance then v_collected-v_refunds else null end,'refunds',case when v_finance then v_refunds else null end,'outstanding',case when v_finance then greatest(v_outstanding,0) else null end,'average_ticket',case when v_finance and v_appointments>0 then round((v_collected-v_refunds)/v_appointments,2) else null end),'risks',jsonb_build_object('low_stock',case when v_inventory then v_low_stock else null end,'expiring_30_days',case when v_inventory then v_expiring else null end,'open_purchase_orders',case when v_inventory then v_open_orders else null end,'open_cash_sessions',case when v_finance then v_open_cash else null end),'daily',v_daily,'services',v_services,'professionals',v_professionals,'generated_at',now());
  return v_result;
end $function$;

commit;
