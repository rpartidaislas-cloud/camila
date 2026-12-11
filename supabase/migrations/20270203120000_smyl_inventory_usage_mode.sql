-- Inventario simple, fase 1: cómo se usa cada producto.
--   piece     Se gasta completo cada vez (guantes, agujas, cartuchos). Se cuenta por pieza.
--   container Dura varios pacientes (resina, adhesivo, gel). Se cuenta por envase, nunca por gramo.
--   tool      Instrumental que no se gasta (fresas, espejos).
-- Aditiva e idempotente: los productos que ya existen quedan en 'piece' y no cambia ninguna cantidad ni regla.
-- Reemplaza smyl_create_inventory_item (última definición: 20261119100000_smyl_inventory_procurement.sql) para aceptar usage_mode;
-- el cuerpo es el mismo y sin usage_mode en p_item se comporta igual que antes (importación, llamadas anteriores).
begin;

alter table public.smyl_inventory_items add column if not exists usage_mode text not null default 'piece';

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'smyl_inventory_items_usage_mode_check' and conrelid = 'public.smyl_inventory_items'::regclass) then
    alter table public.smyl_inventory_items add constraint smyl_inventory_items_usage_mode_check check (usage_mode in ('piece','container','tool'));
  end if;
end $$;

create or replace function public.smyl_create_inventory_item(p_id uuid,p_item jsonb,p_setup jsonb)
returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare t uuid:=public.smyl_current_tenant(); loc uuid:=(p_setup->>'location_id')::uuid;
  qty numeric:=(p_setup->>'quantity')::numeric; minimum numeric:=coalesce((p_setup->>'minimum')::numeric,0);
  target numeric:=coalesce((p_setup->>'target')::numeric,0); supplier uuid:=(p_item->>'preferred_supplier_id')::uuid;
  mode text:=coalesce(nullif(p_item->>'usage_mode',''),'piece');
begin
  if t is null or not public.smyl_has_permission(t,'inventory.manage') then raise exception using errcode='42501',message='No puedes agregar insumos.'; end if;
  if p_id is null then raise exception using errcode='22023',message='Falta la identidad del insumo.'; end if;
  if mode not in ('piece','container','tool') then raise exception using errcode='22023',message='Elige cómo se usa el producto.'; end if;
  if (p_item->>'reference_cost')::numeric<0 or (p_item->>'reference_cost')::numeric>999999999
    or (p_item->>'package_quantity')::numeric<=0 or (p_item->>'package_quantity')::numeric>99999999 then
    raise exception using errcode='22023',message='Revisa el precio y las unidades por presentación.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(t::text||':inventory',0));
  if exists(select 1 from public.smyl_inventory_items where tenant_id=t and id=p_id) then return p_id; end if;
  if loc is not null and not exists(select 1 from public.smyl_inventory_locations where tenant_id=t and id=loc and active and public.smyl_branch_access(t,branch_id)) then
    raise exception using errcode='42501',message='No tienes acceso a ese almacén.';
  end if;
  if qty is not null and (qty<=0 or qty>99999999 or loc is null) then raise exception using errcode='22023',message='Revisa la existencia inicial y su almacén.'; end if;
  if minimum<0 or target<minimum or target>99999999 or ((minimum>0 or target>0) and loc is null) then
    raise exception using errcode='22023',message='Revisa el mínimo, el objetivo y su almacén.';
  end if;
  if supplier is not null and not exists(select 1 from public.smyl_inventory_suppliers where tenant_id=t and id=supplier and active) then
    raise exception using errcode='22023',message='Selecciona un proveedor activo.';
  end if;
  insert into public.smyl_inventory_items(id,tenant_id,sku,name,category,unit,barcode,reference_cost,package_label,package_quantity,
    preferred_supplier_id,track_lot,track_expiry,track_serial,requires_patient_trace,usage_mode,created_by)
  values(p_id,t,p_item->>'sku',p_item->>'name',p_item->>'category',p_item->>'unit',coalesce(p_item->>'barcode',''),
    (p_item->>'reference_cost')::numeric,coalesce(p_item->>'package_label',''),(p_item->>'package_quantity')::numeric,supplier,
    coalesce((p_item->>'track_lot')::boolean,false),coalesce((p_item->>'track_expiry')::boolean,false),
    coalesce((p_item->>'track_serial')::boolean,false),coalesce((p_item->>'requires_patient_trace')::boolean,false),mode,auth.uid());
  if qty is not null then perform public.smyl_register_initial_stock(p_id,loc,qty,coalesce(p_setup->>'lot_code',''),
    (p_setup->>'expires_on')::date,(p_item->>'reference_cost')::numeric,p_id); end if;
  if loc is not null and (minimum>0 or target>0) then insert into public.smyl_inventory_reorder_levels(tenant_id,location_id,item_id,minimum_quantity,target_quantity,updated_by)
    values(t,loc,p_id,minimum,target,auth.uid()); end if;
  return p_id;
end $$;
revoke all on function public.smyl_create_inventory_item(uuid,jsonb,jsonb) from public,anon;
grant execute on function public.smyl_create_inventory_item(uuid,jsonb,jsonb) to authenticated;

commit;
