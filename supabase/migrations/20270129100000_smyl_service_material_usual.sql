-- SMYL · Material que la clínica suele usar con un servicio (solo lectura).
-- Sirve para sugerir material en la consulta cuando el servicio no tiene kit: mira el consumo
-- real de los últimos p_days días y devuelve los insumos que se usaron en al menos la mitad de
-- las citas de ese servicio, con la cantidad típica (mediana) por cita.
-- Atribución: por smyl_appointments.service_id. Una cita tiene un solo servicio; si en la cita se
-- hicieron varios servicios, el material no se reparte entre ellos.
-- Es solo una sugerencia: el doctor la confirma o la corrige. No devuelve costos, pacientes,
-- profesionales ni notas. Solo con 3 citas o más hay una sugerencia.
-- Alcance: misma regla que smyl_inventory_consumption_report (20261229120000): ubicación de
-- origen visible para quien llama (smyl_inventory_location_visible) o, sin ubicación, solo
-- actores globales; se excluyen movimientos ya compensados (reversal_of).
-- Aditiva e idempotente (create or replace). No toca datos.
begin;

create or replace function public.smyl_service_material_usual(p_service_id uuid, p_days integer default 180)
returns table(item_id uuid, appointments integer, used_in integer, typical_quantity numeric)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $function$
#variable_conflict use_column
declare
  v_tenant uuid := public.smyl_current_tenant();
begin
  if v_tenant is null or not (
       public.smyl_has_permission(v_tenant, 'inventory.read')
    or public.smyl_has_permission(v_tenant, 'inventory.manage')) then
    raise exception using errcode = '42501', message = 'No tienes permiso para consultar el material usado.';
  end if;
  if p_days is null or p_days < 1 or p_days > 400 then
    raise exception using errcode = '22023', message = 'Elige un periodo de 1 a 400 días.';
  end if;
  return query
  with mv as (
    select m.id as movement_id, m.appointment_id
    from public.smyl_inventory_movements m
    join public.smyl_appointments a on a.tenant_id = m.tenant_id and a.id = m.appointment_id
    where m.tenant_id = v_tenant
      and m.movement_type = 'consumption'
      and a.service_id = p_service_id
      and m.occurred_at >= now() - make_interval(days => p_days)
      and (public.smyl_inventory_location_visible(m.tenant_id, m.source_location_id)
           or (m.source_location_id is null and public.smyl_is_global_actor(m.tenant_id)))
      and not exists (select 1 from public.smyl_inventory_movements r where r.tenant_id = m.tenant_id and r.reversal_of = m.id)
  ),
  tot as (select count(distinct mv.appointment_id)::integer as n from mv),
  per_appt as (
    select mv.appointment_id, l.item_id, sum(l.quantity) as qty
    from mv
    join public.smyl_inventory_movement_lines l on l.tenant_id = v_tenant and l.movement_id = mv.movement_id
    join public.smyl_inventory_items i on i.tenant_id = l.tenant_id and i.id = l.item_id and i.active
    group by mv.appointment_id, l.item_id
  )
  select p.item_id, t.n, count(*)::integer,
         round((percentile_cont(0.5) within group (order by p.qty))::numeric, 3)
  from per_appt p cross join tot t
  where t.n >= 3
  group by p.item_id, t.n
  having count(*) * 2 >= t.n
  order by count(*) desc, p.item_id
  limit 30;
end;
$function$;

revoke all on function public.smyl_service_material_usual(uuid, integer) from public, anon;
grant execute on function public.smyl_service_material_usual(uuid, integer) to authenticated;

commit;
