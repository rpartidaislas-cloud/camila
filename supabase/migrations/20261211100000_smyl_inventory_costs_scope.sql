-- SMYL · Inventario: permiso de costos, alcance por sucursal en lecturas y conteo sin renglones repetidos.
-- Responde a la revisión de arquitectura (docs/INVENTARIOS-REVISION-RESPUESTA-2026-11-29.md). Aditiva y sin pérdida de acceso
-- para quien ya administra: no cambia saldos ni reescribe movimientos.
--   1. inventory.costs («Ver costos»): se siembra a los roles que administran inventario (inventory.manage) y a los de finanzas
--      (finance.manage). La clínica puede quitarlo o darlo desde Mi clínica > Equipo > Editar rol.
--   2. Alcance por sucursal en lectura: políticas RESTRICTIVAS (se suman a la de inventory.read) sobre ubicaciones, niveles
--      mínimos, movimientos y líneas; y las funciones security definer que las saltaban (existencias, historial, material por
--      cita) aplican el mismo criterio con smyl_branch_access. «branches.all» sigue viendo toda la clínica. Un traslado lo ve
--      quien tenga acceso al origen o al destino. Las ubicaciones centrales de abastecimiento siguen visibles para listar.
--   3. Costo del material de una cita: solo con inventory.costs; sin él, la función devuelve cost_hidden=true y unit_cost nulo.
--   4. Conteo físico: rechaza renglones repetidos por (producto, lote), toma el bloqueo ANTES de buscar la repetición y
--      rechaza reutilizar la clave con otra carga.
-- Pendiente (entrega aparte): ocultar a nivel de columna unit_cost / reference_cost en lecturas directas; hoy la interfaz las lee
-- con select('*') y hay que moverlas primero a funciones.
begin;

-- 1. Permiso de costos --------------------------------------------------------------------------------------------------
do $$ declare definition text; begin
  select pg_get_constraintdef(oid) into definition from pg_constraint
    where conrelid='public.smyl_role_permissions'::regclass and conname='smyl_role_permissions_permission_key_check';
  if definition is not null and position('inventory.costs' in definition)=0 then
    alter table public.smyl_role_permissions drop constraint smyl_role_permissions_permission_key_check;
    execute 'alter table public.smyl_role_permissions add constraint smyl_role_permissions_permission_key_check '||
      regexp_replace(definition,'\)$',' OR permission_key IN (''inventory.costs''))');
  end if;
end $$;

insert into public.smyl_role_permissions(tenant_id,role_id,permission_key)
select distinct rp.tenant_id,rp.role_id,'inventory.costs'
from public.smyl_role_permissions rp where rp.permission_key in ('inventory.manage','finance.manage')
on conflict do nothing;

create or replace function public.smyl_seed_inventory_costs_permission()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if new.system_role and new.code in ('propietario','administrador','inventario','finanzas') then
    insert into public.smyl_role_permissions(tenant_id,role_id,permission_key) values(new.tenant_id,new.id,'inventory.costs') on conflict do nothing;
  end if;
  return new;
end $$;
revoke all on function public.smyl_seed_inventory_costs_permission() from public,anon,authenticated;
drop trigger if exists smyl_roles_inventory_costs_defaults on public.smyl_roles;
create trigger smyl_roles_inventory_costs_defaults after insert on public.smyl_roles for each row execute function public.smyl_seed_inventory_costs_permission();

-- 2. Alcance por sucursal -----------------------------------------------------------------------------------------------
create or replace function public.smyl_inventory_location_visible(t uuid,p_location_id uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
  select p_location_id is not null and exists(select 1 from public.smyl_inventory_locations l
    where l.tenant_id=t and l.id=p_location_id and public.smyl_branch_access(t,l.branch_id))
$$;
create or replace function public.smyl_inventory_movement_visible(t uuid,p_source uuid,p_destination uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
  select public.smyl_inventory_location_visible(t,p_source) or public.smyl_inventory_location_visible(t,p_destination)
$$;
revoke all on function public.smyl_inventory_location_visible(uuid,uuid) from public,anon;
revoke all on function public.smyl_inventory_movement_visible(uuid,uuid,uuid) from public,anon;
grant execute on function public.smyl_inventory_location_visible(uuid,uuid) to authenticated;
grant execute on function public.smyl_inventory_movement_visible(uuid,uuid,uuid) to authenticated;

drop policy if exists smyl_inventory_locations_branch_read on public.smyl_inventory_locations;
create policy smyl_inventory_locations_branch_read on public.smyl_inventory_locations as restrictive for select to authenticated
  using(public.smyl_branch_access(tenant_id,branch_id)
    or exists(select 1 from public.smyl_inventory_purchasing_settings s where s.tenant_id=smyl_inventory_locations.tenant_id and s.central_location_id=smyl_inventory_locations.id));
drop policy if exists smyl_inventory_reorder_levels_branch_read on public.smyl_inventory_reorder_levels;
create policy smyl_inventory_reorder_levels_branch_read on public.smyl_inventory_reorder_levels as restrictive for select to authenticated
  using(public.smyl_inventory_location_visible(tenant_id,location_id));
drop policy if exists smyl_inventory_movements_branch_read on public.smyl_inventory_movements;
create policy smyl_inventory_movements_branch_read on public.smyl_inventory_movements as restrictive for select to authenticated
  using(public.smyl_inventory_movement_visible(tenant_id,source_location_id,destination_location_id));
drop policy if exists smyl_inventory_movement_lines_branch_read on public.smyl_inventory_movement_lines;
create policy smyl_inventory_movement_lines_branch_read on public.smyl_inventory_movement_lines as restrictive for select to authenticated
  using(exists(select 1 from public.smyl_inventory_movements m where m.tenant_id=smyl_inventory_movement_lines.tenant_id and m.id=smyl_inventory_movement_lines.movement_id));

-- 3. Conteo: identidad de la carga --------------------------------------------------------------------------------------
alter table public.smyl_inventory_count_runs add column if not exists payload_hash text;

-- 4. Funciones que se saltaban las políticas (security definer): mismo alcance
create or replace function public.smyl_inventory_snapshot(p_location_id uuid default null)
returns table(location_id uuid,location_name text,branch_id uuid,item_id uuid,sku text,item_name text,category text,unit text,on_hand numeric,minimum_quantity numeric,below_minimum boolean,nearest_expiry date,days_to_expiry integer,lot_count bigint,requires_patient_trace boolean,usable_on_hand numeric,expired_on_hand numeric)
language plpgsql security definer stable set search_path=pg_catalog,public as $$
declare v_tenant uuid:=public.smyl_current_tenant();
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant,'inventory.read') then raise exception using errcode='42501',message='No tienes permiso para consultar inventario.'; end if;
  return query with contributions as (
    select m.destination_location_id loc,l.item_id,l.lot_id,l.quantity qty from public.smyl_inventory_movements m join public.smyl_inventory_movement_lines l on l.tenant_id=m.tenant_id and l.movement_id=m.id where m.tenant_id=v_tenant and m.destination_location_id is not null
    union all select m.source_location_id,l.item_id,l.lot_id,-l.quantity from public.smyl_inventory_movements m join public.smyl_inventory_movement_lines l on l.tenant_id=m.tenant_id and l.movement_id=m.id where m.tenant_id=v_tenant and m.source_location_id is not null
  ), lot_balance as (
    select c.loc,c.item_id,c.lot_id,sum(c.qty) qty from contributions c group by c.loc,c.item_id,c.lot_id
  ), item_balance as (
    select lb.loc,lb.item_id,sum(lb.qty) qty,
      min(lo.expires_on) filter(where lb.qty>0 and lo.expires_on is not null) expiry,
      count(*) filter(where lb.qty>0 and lb.lot_id is not null) lots,
      coalesce(sum(lb.qty) filter(where lb.qty>0 and lo.expires_on is not null and lo.expires_on<current_date),0) expired_qty
    from lot_balance lb left join public.smyl_inventory_lots lo on lo.tenant_id=v_tenant and lo.id=lb.lot_id group by lb.loc,lb.item_id
  ) select loc.id,loc.name,loc.branch_id,i.id,i.sku,i.name,i.category,i.unit,coalesce(b.qty,0),coalesce(r.minimum_quantity,0),
      (coalesce(b.qty,0)-coalesce(b.expired_qty,0))<=coalesce(r.minimum_quantity,0) and coalesce(r.minimum_quantity,0)>0,
      b.expiry,case when b.expiry is null then null else b.expiry-current_date end,coalesce(b.lots,0),i.requires_patient_trace,
      greatest(coalesce(b.qty,0)-coalesce(b.expired_qty,0),0),coalesce(b.expired_qty,0)
  from public.smyl_inventory_locations loc cross join public.smyl_inventory_items i left join item_balance b on b.loc=loc.id and b.item_id=i.id left join public.smyl_inventory_reorder_levels r on r.tenant_id=v_tenant and r.location_id=loc.id and r.item_id=i.id
  where loc.tenant_id=v_tenant and loc.active and public.smyl_branch_access(v_tenant,loc.branch_id) and i.tenant_id=v_tenant and i.active and (p_location_id is null or loc.id=p_location_id)
  order by loc.name,i.name;
end; $$;
create or replace function public.smyl_inventory_appointment_material(p_appointment_ids uuid[])
returns table(appointment_id uuid,live_count integer,reversed_count integer,declared_none boolean,declared_at timestamptz,declared_by uuid)
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_tenant uuid:=public.smyl_current_tenant();
begin
  if not public.smyl_inventory_material_access(v_tenant) then raise exception using errcode='42501',message='No tienes permiso para consultar el material de las citas.'; end if;
  if p_appointment_ids is null or coalesce(array_length(p_appointment_ids,1),0)=0 then return; end if;
  if array_length(p_appointment_ids,1)>500 then raise exception using errcode='22023',message='Consulta hasta 500 citas a la vez.'; end if;
  return query
  select a.id,
    (select count(*)::integer from public.smyl_inventory_movements m where m.tenant_id=v_tenant and m.appointment_id=a.id and m.movement_type='consumption'
       and not exists(select 1 from public.smyl_inventory_movements r where r.tenant_id=v_tenant and r.reversal_of=m.id)),
    (select count(*)::integer from public.smyl_inventory_movements m where m.tenant_id=v_tenant and m.appointment_id=a.id and m.movement_type='consumption'
       and exists(select 1 from public.smyl_inventory_movements r where r.tenant_id=v_tenant and r.reversal_of=m.id)),
    (d.appointment_id is not null and d.revoked_at is null),d.declared_at,d.declared_by
  from public.smyl_appointments a left join public.smyl_appointment_material_declarations d on d.tenant_id=a.tenant_id and d.appointment_id=a.id
  where a.tenant_id=v_tenant and a.id=any(p_appointment_ids) and (a.branch_id is null or public.smyl_branch_access(v_tenant,a.branch_id));
end $$;
create or replace function public.smyl_inventory_movements_page(
  p_search text default null,p_types text[] default null,p_location_id uuid default null,p_item_id uuid default null,p_patient_id uuid default null,
  p_from timestamptz default null,p_to timestamptz default null,p_limit integer default 50,p_offset integer default 0)
returns table(total_count bigint,id uuid,movement_type text,source_location_id uuid,destination_location_id uuid,patient_id uuid,appointment_id uuid,professional_id uuid,reason text,occurred_at timestamptz,reversal_of uuid,reversed boolean,lines jsonb)
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_tenant uuid:=public.smyl_current_tenant(); v_search text:=nullif(btrim(coalesce(p_search,'')),''); v_limit integer:=least(greatest(coalesce(p_limit,50),1),100); v_offset integer:=greatest(coalesce(p_offset,0),0);
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant,'inventory.read') then raise exception using errcode='42501',message='No tienes permiso para consultar inventario.'; end if;
  return query
  with base as (
    select m.* from public.smyl_inventory_movements m
    where m.tenant_id=v_tenant
      and public.smyl_inventory_movement_visible(m.tenant_id,m.source_location_id,m.destination_location_id)
      and (p_types is null or coalesce(array_length(p_types,1),0)=0 or m.movement_type=any(p_types))
      and (p_location_id is null or m.source_location_id=p_location_id or m.destination_location_id=p_location_id)
      and (p_patient_id is null or m.patient_id=p_patient_id)
      and (p_from is null or m.occurred_at>=p_from) and (p_to is null or m.occurred_at<p_to)
      and (p_item_id is null or exists(select 1 from public.smyl_inventory_movement_lines l where l.tenant_id=m.tenant_id and l.movement_id=m.id and l.item_id=p_item_id))
      and (v_search is null or m.reason ilike '%'||replace(replace(v_search,'%','\%'),'_','\_')||'%' or exists(
        select 1 from public.smyl_inventory_movement_lines l join public.smyl_inventory_items i on i.tenant_id=l.tenant_id and i.id=l.item_id
        left join public.smyl_inventory_lots lo on lo.tenant_id=l.tenant_id and lo.id=l.lot_id
        where l.tenant_id=m.tenant_id and l.movement_id=m.id and (i.name ilike '%'||replace(replace(v_search,'%','\%'),'_','\_')||'%' or i.sku ilike '%'||replace(replace(v_search,'%','\%'),'_','\_')||'%'
          or lo.lot_code ilike '%'||replace(replace(v_search,'%','\%'),'_','\_')||'%' or lo.serial_number ilike '%'||replace(replace(v_search,'%','\%'),'_','\_')||'%')))
  ), counted as (select count(*) c from base)
  select (select c from counted),b.id,b.movement_type,b.source_location_id,b.destination_location_id,b.patient_id,b.appointment_id,b.professional_id,b.reason,b.occurred_at,b.reversal_of,
    exists(select 1 from public.smyl_inventory_movements r where r.tenant_id=v_tenant and r.reversal_of=b.id),
    coalesce((select jsonb_agg(jsonb_build_object('item_id',l.item_id,'item_name',i.name,'unit',i.unit,'lot_id',l.lot_id,'lot_code',lo.lot_code,'serial_number',lo.serial_number,'quantity',l.quantity) order by i.name)
      from public.smyl_inventory_movement_lines l join public.smyl_inventory_items i on i.tenant_id=l.tenant_id and i.id=l.item_id
      left join public.smyl_inventory_lots lo on lo.tenant_id=l.tenant_id and lo.id=l.lot_id where l.tenant_id=b.tenant_id and l.movement_id=b.id),'[]'::jsonb)
  from base b order by b.occurred_at desc,b.id desc limit v_limit offset v_offset;
end $$;

-- 5. Conteo físico con renglones únicos y repetición dentro del bloqueo
create or replace function public.smyl_post_inventory_count(p_id uuid,p_idempotency_key uuid,p_location_id uuid,p_lines jsonb,p_reason text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  v_tenant uuid:=public.smyl_current_tenant(); v_run public.smyl_inventory_count_runs; v_line record; v_current numeric;
  v_conflicts jsonb:='[]'::jsonb; v_ins jsonb:='[]'::jsonb; v_outs jsonb:='[]'::jsonb; v_ids uuid[]:='{}'; v_chunk jsonb; v_i integer; v_n integer;
  v_reason text; v_mid uuid; v_unit numeric; v_hash text; v_dups jsonb;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant,'inventory.manage') or not public.smyl_has_permission(v_tenant,'inventory.adjust') then
    raise exception using errcode='42501',message='No tienes permiso para registrar conteos físicos.';
  end if;
  if p_id is null or p_idempotency_key is null then raise exception using errcode='22023',message='Falta la identidad del conteo.'; end if;
  -- El bloqueo va ANTES de buscar la repetición: dos envíos simultáneos con la misma clave se serializan y el segundo recibe la respuesta del primero.
  perform pg_advisory_xact_lock(hashtextextended(v_tenant::text||':inventory',0));
  if p_lines is null or jsonb_typeof(p_lines)<>'array' then raise exception using errcode='22023',message='Captura entre 1 y 500 líneas de conteo.'; end if;
  v_hash:=md5(coalesce(p_location_id::text,'')||':'||(select coalesce(jsonb_agg(jsonb_build_array(x.item_id,x.lot_id,x.counted,x.expected) order by x.item_id,x.lot_id nulls first),'[]'::jsonb)::text from jsonb_to_recordset(p_lines) as x(item_id uuid,lot_id uuid,counted numeric,expected numeric)));
  select * into v_run from public.smyl_inventory_count_runs where tenant_id=v_tenant and idempotency_key=p_idempotency_key;
  if found then
    if v_run.payload_hash is not null and v_run.payload_hash<>v_hash then raise exception using errcode='22023',message='Esa clave ya se usó con otro conteo. Vuelve a abrir el conteo para generar una nueva.',hint='count_key_reused'; end if;
    return jsonb_build_object('ok',true,'replayed',true,'id',v_run.id,'adjustments',v_run.adjustment_count,'movement_ids',to_jsonb(v_run.movement_ids));
  end if;
  if jsonb_array_length(p_lines)=0 or jsonb_array_length(p_lines)>500 then raise exception using errcode='22023',message='Captura entre 1 y 500 líneas de conteo.'; end if;
  -- Un solo renglón por producto y lote o serie: dos renglones iguales aplicarían la misma diferencia dos veces.
  select jsonb_agg(jsonb_build_object('item_id',d.item_id,'lot_id',d.lot_id,'rows',d.n)) into v_dups from (
    select x.item_id,x.lot_id,count(*) n from jsonb_to_recordset(p_lines) as x(item_id uuid,lot_id uuid) group by x.item_id,x.lot_id having count(*)>1) d;
  if v_dups is not null then raise exception using errcode='22023',message='Hay renglones repetidos del mismo producto y lote. Deja uno solo por producto y lote, o suma las zonas antes de confirmar.',hint='count_duplicate',detail=v_dups::text; end if;
  if not exists(select 1 from public.smyl_inventory_locations where tenant_id=v_tenant and id=p_location_id and active) then raise exception using errcode='P0002',message='La ubicación no existe.'; end if;
  if not public.smyl_inventory_location_visible(v_tenant,p_location_id) then raise exception using errcode='42501',message='No tienes acceso a la sucursal de esta ubicación.'; end if;
  v_reason:=coalesce(nullif(btrim(p_reason),''),'Conteo físico '||to_char(now(),'YYYY-MM-DD'));
  for v_line in select * from jsonb_to_recordset(p_lines) as x(item_id uuid,lot_id uuid,counted numeric,expected numeric) loop
    if v_line.item_id is null or v_line.counted is null or v_line.counted<0 or v_line.expected is null or v_line.expected<0 then raise exception using errcode='22023',message='Cada línea necesita insumo, cantidad contada y saldo esperado.'; end if;
    v_current:=public.smyl_inventory_balance(v_tenant,p_location_id,v_line.item_id,v_line.lot_id);
    if v_current<>v_line.expected then
      v_conflicts:=v_conflicts||jsonb_build_object('item_id',v_line.item_id,'lot_id',v_line.lot_id,'expected',v_line.expected,'current',v_current);
    elsif v_line.counted>v_current then
      v_ins:=v_ins||jsonb_build_object('item_id',v_line.item_id,'lot_id',v_line.lot_id,'quantity',v_line.counted-v_current,'unit_cost',public.smyl_inventory_historical_unit_cost(v_tenant,v_line.item_id,v_line.lot_id,now()));
    elsif v_line.counted<v_current then
      v_outs:=v_outs||jsonb_build_object('item_id',v_line.item_id,'lot_id',v_line.lot_id,'quantity',v_current-v_line.counted,'unit_cost',null);
    end if;
  end loop;
  if jsonb_array_length(v_conflicts)>0 then
    raise exception using errcode='40001',message='El inventario cambió mientras contabas. Revisa las líneas marcadas y vuelve a contarlas.',hint='count_conflict',detail=v_conflicts::text;
  end if;
  v_n:=0;
  for v_i in 0..greatest(ceil(jsonb_array_length(v_ins)/100.0)::integer-1,-1) loop
    select jsonb_agg(e order by n) into v_chunk from jsonb_array_elements(v_ins) with ordinality t(e,n) where n>v_i*100 and n<=(v_i+1)*100;
    v_mid:=md5(p_id::text||':in:'||v_i)::uuid;
    perform public.smyl_post_inventory_movement(v_mid,md5(p_idempotency_key::text||':in:'||v_i)::uuid,'adjustment_in',null,p_location_id,null,null,null,v_reason,v_chunk,now());
    v_ids:=v_ids||v_mid;
  end loop;
  for v_i in 0..greatest(ceil(jsonb_array_length(v_outs)/100.0)::integer-1,-1) loop
    select jsonb_agg(e order by n) into v_chunk from jsonb_array_elements(v_outs) with ordinality t(e,n) where n>v_i*100 and n<=(v_i+1)*100;
    v_mid:=md5(p_id::text||':out:'||v_i)::uuid;
    perform public.smyl_post_inventory_movement(v_mid,md5(p_idempotency_key::text||':out:'||v_i)::uuid,'adjustment_out',p_location_id,null,null,null,null,v_reason,v_chunk,now());
    v_ids:=v_ids||v_mid;
  end loop;
  v_n:=jsonb_array_length(v_ins)+jsonb_array_length(v_outs);
  insert into public.smyl_inventory_count_runs(id,tenant_id,idempotency_key,location_id,movement_ids,line_count,adjustment_count,created_by,payload_hash)
  values(p_id,v_tenant,p_idempotency_key,p_location_id,v_ids,jsonb_array_length(p_lines),v_n,auth.uid(),v_hash);
  return jsonb_build_object('ok',true,'replayed',false,'id',p_id,'adjustments',v_n,'movement_ids',to_jsonb(v_ids));
end $$;

-- 6. Costo del material de la cita: solo con inventory.costs (y solo citas de las sucursales del usuario)
drop function if exists public.smyl_inventory_appointment_material_detail(uuid);
create function public.smyl_inventory_appointment_material_detail(p_appointment_id uuid)
returns table(item_id uuid,item_name text,unit text,quantity numeric,unit_cost numeric,cost_hidden boolean)
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_tenant uuid:=public.smyl_current_tenant(); v_costs boolean;
begin
  if not public.smyl_inventory_material_access(v_tenant) then raise exception using errcode='42501',message='No tienes permiso para consultar el material de las citas.'; end if;
  if not exists(select 1 from public.smyl_appointments a where a.tenant_id=v_tenant and a.id=p_appointment_id and (a.branch_id is null or public.smyl_branch_access(v_tenant,a.branch_id))) then return; end if;
  v_costs:=public.smyl_has_permission(v_tenant,'inventory.costs');
  return query
  select l.item_id,i.name,i.unit,l.quantity,case when v_costs then l.unit_cost else null end,not v_costs
  from public.smyl_inventory_movements m join public.smyl_inventory_movement_lines l on l.tenant_id=m.tenant_id and l.movement_id=m.id
  join public.smyl_inventory_items i on i.tenant_id=l.tenant_id and i.id=l.item_id
  where m.tenant_id=v_tenant and m.appointment_id=p_appointment_id and m.movement_type='consumption'
    and not exists(select 1 from public.smyl_inventory_movements r where r.tenant_id=v_tenant and r.reversal_of=m.id)
  order by i.name;
end $$;
revoke all on function public.smyl_inventory_appointment_material_detail(uuid) from public,anon;
grant execute on function public.smyl_inventory_appointment_material_detail(uuid) to authenticated;

commit;
