-- SMYL · Inventario: exactitud de existencias (aditiva; no cambia saldos ni reescribe movimientos).
--
--  1. Existencia física vs utilizable: smyl_inventory_snapshot suma usable_on_hand / expired_on_hand y el mínimo se evalúa
--     contra lo utilizable (un lote caducado no cuenta como existencia suficiente).
--  2. Series: una serie = una pieza. Disparador sobre las líneas de movimiento (cantidad 1 y sin repetir la misma serie).
--  3. Conteo físico atómico: smyl_post_inventory_count aplica entradas y salidas en una sola transacción, es idempotente
--     por clave y rechaza el conteo si el saldo cambió mientras se contaba.
--  4. Material por cita con un solo criterio (consumos vigentes = no compensados) y la declaración «Sin material
--     utilizado» guardada en servidor (antes vivía solo en el navegador).
--  5. Historial paginado con búsqueda y filtros en servidor.
--  6. Cambio posterior de controles (lote, caducidad, serie, paciente) sin duplicar el producto.
--  7. Importación CSV atómica e idempotente que respeta esos controles.
--  8. Consulta del resultado de una operación por su clave, para reintentar sin duplicar tras una respuesta perdida.

-- ── 1. Existencia utilizable ────────────────────────────────────────────────────────────────────────────────────
drop function if exists public.smyl_inventory_snapshot(uuid);
create function public.smyl_inventory_snapshot(p_location_id uuid default null)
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
  where loc.tenant_id=v_tenant and loc.active and i.tenant_id=v_tenant and i.active and (p_location_id is null or loc.id=p_location_id)
  order by loc.name,i.name;
end; $$;
revoke all on function public.smyl_inventory_snapshot(uuid) from public,anon;
grant execute on function public.smyl_inventory_snapshot(uuid) to authenticated;

-- ── 2. Series: una serie, una pieza ─────────────────────────────────────────────────────────────────────────────
create or replace function public.smyl_inventory_serial_guard()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_item public.smyl_inventory_items; v_type text; v_reversal uuid;
begin
  select * into v_item from public.smyl_inventory_items where tenant_id=new.tenant_id and id=new.item_id;
  if not found or not v_item.track_serial then return new; end if;
  select movement_type,reversal_of into v_type,v_reversal from public.smyl_inventory_movements where tenant_id=new.tenant_id and id=new.movement_id;
  if v_reversal is not null then return new; end if; -- una compensación devuelve exactamente lo original
  if new.lot_id is null then raise exception using errcode='23514',message='Un producto con número de serie requiere su serie.'; end if;
  if new.quantity<>1 then raise exception using errcode='23514',message='Un producto con número de serie se mueve de uno en uno: cada pieza tiene su propia serie.'; end if;
  if v_type='receipt' and exists(select 1 from public.smyl_inventory_movement_lines l join public.smyl_inventory_movements m on m.tenant_id=l.tenant_id and m.id=l.movement_id
      where l.tenant_id=new.tenant_id and l.lot_id=new.lot_id and m.movement_type in ('receipt','adjustment_in') and l.id is distinct from new.id) then
    raise exception using errcode='23514',message='Ese número de serie ya fue recibido. Revisa la serie capturada.';
  end if;
  if v_type='adjustment_in' and exists(select 1 from (
      select sum(case when m.destination_location_id is not null then l.quantity else 0 end)-sum(case when m.source_location_id is not null then l.quantity else 0 end) qty
      from public.smyl_inventory_movement_lines l join public.smyl_inventory_movements m on m.tenant_id=l.tenant_id and m.id=l.movement_id
      where l.tenant_id=new.tenant_id and l.lot_id=new.lot_id) b where b.qty>0) then
    raise exception using errcode='23514',message='Esa pieza con serie ya figura en existencia.';
  end if;
  return new;
end $$;
revoke all on function public.smyl_inventory_serial_guard() from public,anon,authenticated;
drop trigger if exists smyl_inventory_serial_guard on public.smyl_inventory_movement_lines;
create trigger smyl_inventory_serial_guard before insert on public.smyl_inventory_movement_lines
  for each row execute function public.smyl_inventory_serial_guard();

-- ── 3. Conteo físico atómico ───────────────────────────────────────────────────────────────────────────────────
create table if not exists public.smyl_inventory_count_runs(
  id uuid primary key,
  tenant_id uuid not null references public.camila_tenants(id) on delete cascade,
  idempotency_key uuid not null,
  location_id uuid not null,
  movement_ids uuid[] not null default '{}',
  line_count integer not null default 0,
  adjustment_count integer not null default 0,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique(tenant_id,id), unique(tenant_id,idempotency_key),
  foreign key(tenant_id,location_id) references public.smyl_inventory_locations(tenant_id,id)
);
alter table public.smyl_inventory_count_runs enable row level security;
drop policy if exists smyl_inventory_count_runs_read on public.smyl_inventory_count_runs;
create policy smyl_inventory_count_runs_read on public.smyl_inventory_count_runs for select to authenticated using(public.smyl_has_permission(tenant_id,'inventory.read'));
revoke all on table public.smyl_inventory_count_runs from public,anon,authenticated;
grant select on table public.smyl_inventory_count_runs to authenticated;

-- p_lines: [{item_id, lot_id, counted, expected}] — «expected» es el saldo que la persona vio al empezar a contar.
-- Si el saldo actual ya no coincide (hubo consumos, traslados o recepciones), nada se aplica y se informa qué líneas cambiaron.
create or replace function public.smyl_post_inventory_count(p_id uuid,p_idempotency_key uuid,p_location_id uuid,p_lines jsonb,p_reason text default null)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  v_tenant uuid:=public.smyl_current_tenant(); v_run public.smyl_inventory_count_runs; v_line record; v_current numeric;
  v_conflicts jsonb:='[]'::jsonb; v_ins jsonb:='[]'::jsonb; v_outs jsonb:='[]'::jsonb; v_ids uuid[]:='{}'; v_chunk jsonb; v_i integer; v_n integer;
  v_reason text; v_mid uuid; v_unit numeric;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant,'inventory.manage') or not public.smyl_has_permission(v_tenant,'inventory.adjust') then
    raise exception using errcode='42501',message='No tienes permiso para registrar conteos físicos.';
  end if;
  if p_id is null or p_idempotency_key is null then raise exception using errcode='22023',message='Falta la identidad del conteo.'; end if;
  select * into v_run from public.smyl_inventory_count_runs where tenant_id=v_tenant and idempotency_key=p_idempotency_key;
  if found then return jsonb_build_object('ok',true,'replayed',true,'id',v_run.id,'adjustments',v_run.adjustment_count,'movement_ids',to_jsonb(v_run.movement_ids)); end if;
  if p_lines is null or jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)=0 or jsonb_array_length(p_lines)>500 then raise exception using errcode='22023',message='Captura entre 1 y 500 líneas de conteo.'; end if;
  if not exists(select 1 from public.smyl_inventory_locations where tenant_id=v_tenant and id=p_location_id and active) then raise exception using errcode='P0002',message='La ubicación no existe.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_tenant::text||':inventory',0));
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
  insert into public.smyl_inventory_count_runs(id,tenant_id,idempotency_key,location_id,movement_ids,line_count,adjustment_count,created_by)
  values(p_id,v_tenant,p_idempotency_key,p_location_id,v_ids,jsonb_array_length(p_lines),v_n,auth.uid());
  return jsonb_build_object('ok',true,'replayed',false,'id',p_id,'adjustments',v_n,'movement_ids',to_jsonb(v_ids));
end $$;
revoke all on function public.smyl_post_inventory_count(uuid,uuid,uuid,jsonb,text) from public,anon;
grant execute on function public.smyl_post_inventory_count(uuid,uuid,uuid,jsonb,text) to authenticated;

-- ── 4. Material por cita: un solo criterio y declaración «Sin material utilizado» ───────────────────────────────
create table if not exists public.smyl_appointment_material_declarations(
  tenant_id uuid not null references public.camila_tenants(id) on delete cascade,
  appointment_id uuid not null,
  declared_by uuid references auth.users(id),
  declared_at timestamptz not null default now(),
  note text not null default '' check(char_length(note)<=500),
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id),
  primary key(tenant_id,appointment_id),
  foreign key(tenant_id,appointment_id) references public.smyl_appointments(tenant_id,id) on delete cascade
);
alter table public.smyl_appointment_material_declarations enable row level security;
drop policy if exists smyl_appointment_material_declarations_read on public.smyl_appointment_material_declarations;
create policy smyl_appointment_material_declarations_read on public.smyl_appointment_material_declarations for select to authenticated
  using(public.smyl_has_permission(tenant_id,'inventory.read') or public.smyl_has_permission(tenant_id,'inventory.consume'));
revoke all on table public.smyl_appointment_material_declarations from public,anon,authenticated;
grant select on table public.smyl_appointment_material_declarations to authenticated;

create or replace function public.smyl_inventory_material_access(t uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
  select t is not null and (public.smyl_has_permission(t,'inventory.read') or public.smyl_has_permission(t,'inventory.consume') or public.smyl_has_permission(t,'inventory.manage'))
$$;
revoke all on function public.smyl_inventory_material_access(uuid) from public,anon,authenticated;

-- Consumo vigente = movimiento de consumo de la cita que NO fue compensado. Es el único criterio de Inventario, Agenda, Consulta y Cobros.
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
  where a.tenant_id=v_tenant and a.id=any(p_appointment_ids);
end $$;
revoke all on function public.smyl_inventory_appointment_material(uuid[]) from public,anon;
grant execute on function public.smyl_inventory_appointment_material(uuid[]) to authenticated;

create or replace function public.smyl_inventory_appointment_material_detail(p_appointment_id uuid)
returns table(item_id uuid,item_name text,unit text,quantity numeric,unit_cost numeric)
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_tenant uuid:=public.smyl_current_tenant();
begin
  if not public.smyl_inventory_material_access(v_tenant) then raise exception using errcode='42501',message='No tienes permiso para consultar el material de las citas.'; end if;
  return query
  select l.item_id,i.name,i.unit,l.quantity,l.unit_cost
  from public.smyl_inventory_movements m join public.smyl_inventory_movement_lines l on l.tenant_id=m.tenant_id and l.movement_id=m.id
  join public.smyl_inventory_items i on i.tenant_id=l.tenant_id and i.id=l.item_id
  where m.tenant_id=v_tenant and m.appointment_id=p_appointment_id and m.movement_type='consumption'
    and not exists(select 1 from public.smyl_inventory_movements r where r.tenant_id=v_tenant and r.reversal_of=m.id)
  order by i.name;
end $$;
revoke all on function public.smyl_inventory_appointment_material_detail(uuid) from public,anon;
grant execute on function public.smyl_inventory_appointment_material_detail(uuid) to authenticated;

create or replace function public.smyl_declare_no_material(p_appointment_id uuid,p_note text default '')
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_tenant uuid:=public.smyl_current_tenant();
begin
  if v_tenant is null or not (public.smyl_has_permission(v_tenant,'inventory.consume') or public.smyl_has_permission(v_tenant,'inventory.manage')) then
    raise exception using errcode='42501',message='No tienes permiso para declarar que no se usó material.';
  end if;
  if not exists(select 1 from public.smyl_appointments where tenant_id=v_tenant and id=p_appointment_id) then raise exception using errcode='P0002',message='La cita no existe.'; end if;
  if exists(select 1 from public.smyl_inventory_movements m where m.tenant_id=v_tenant and m.appointment_id=p_appointment_id and m.movement_type='consumption'
      and not exists(select 1 from public.smyl_inventory_movements r where r.tenant_id=v_tenant and r.reversal_of=m.id)) then
    raise exception using errcode='23514',message='Esta cita ya tiene material registrado.';
  end if;
  insert into public.smyl_appointment_material_declarations(tenant_id,appointment_id,declared_by,note)
  values(v_tenant,p_appointment_id,auth.uid(),left(btrim(coalesce(p_note,'')),500))
  on conflict(tenant_id,appointment_id) do update set declared_by=auth.uid(),declared_at=now(),note=excluded.note,revoked_at=null,revoked_by=null;
  return jsonb_build_object('ok',true,'appointment_id',p_appointment_id);
end $$;
revoke all on function public.smyl_declare_no_material(uuid,text) from public,anon;
grant execute on function public.smyl_declare_no_material(uuid,text) to authenticated;

create or replace function public.smyl_clear_no_material(p_appointment_id uuid)
returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_tenant uuid:=public.smyl_current_tenant(); v_n integer;
begin
  if v_tenant is null or not (public.smyl_has_permission(v_tenant,'inventory.consume') or public.smyl_has_permission(v_tenant,'inventory.manage')) then
    raise exception using errcode='42501',message='No tienes permiso para cambiar esta declaración.';
  end if;
  update public.smyl_appointment_material_declarations set revoked_at=now(),revoked_by=auth.uid()
   where tenant_id=v_tenant and appointment_id=p_appointment_id and revoked_at is null;
  get diagnostics v_n=row_count;
  return v_n>0;
end $$;
revoke all on function public.smyl_clear_no_material(uuid) from public,anon;
grant execute on function public.smyl_clear_no_material(uuid) to authenticated;

-- ── 5. Historial con búsqueda, filtros y paginación ─────────────────────────────────────────────────────────────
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
revoke all on function public.smyl_inventory_movements_page(text,text[],uuid,uuid,uuid,timestamptz,timestamptz,integer,integer) from public,anon;
grant execute on function public.smyl_inventory_movements_page(text,text[],uuid,uuid,uuid,timestamptz,timestamptz,integer,integer) to authenticated;

-- ── 6. Cambiar los controles de un producto existente (sin duplicarlo) ──────────────────────────────────────────
-- Activar lote/caducidad asigna la existencia sin lote a un lote (por omisión «INICIAL») con dos movimientos auditables.
-- Activar serie exige existencia en cero (cada pieza se recibe con su propia serie). Quitar lote o serie exige existencia en cero.
create or replace function public.smyl_set_inventory_item_controls(p_item_id uuid,p_controls jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  v_tenant uuid:=public.smyl_current_tenant(); v_item public.smyl_inventory_items; v_new public.smyl_inventory_items;
  v_lot boolean; v_exp boolean; v_ser boolean; v_trace boolean; v_code text; v_expires date; v_row record; v_lot_id uuid; v_stock numeric; v_moved integer:=0;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant,'inventory.manage') then raise exception using errcode='42501',message='No tienes permiso para cambiar los controles del insumo.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_tenant::text||':inventory',0));
  select * into v_item from public.smyl_inventory_items where tenant_id=v_tenant and id=p_item_id for update;
  if not found then raise exception using errcode='P0002',message='El insumo no existe.'; end if;
  v_lot:=coalesce((p_controls->>'track_lot')::boolean,v_item.track_lot); v_exp:=coalesce((p_controls->>'track_expiry')::boolean,v_item.track_expiry);
  v_ser:=coalesce((p_controls->>'track_serial')::boolean,v_item.track_serial); v_trace:=coalesce((p_controls->>'requires_patient_trace')::boolean,v_item.requires_patient_trace);
  v_code:=coalesce(nullif(btrim(p_controls->>'default_lot_code'),''),'INICIAL'); v_expires:=nullif(p_controls->>'default_expires_on','')::date;
  if (v_exp or v_ser or v_trace) and not v_lot then
    if p_controls ? 'track_lot' then raise exception using errcode='23514',message='La caducidad, la serie y la trazabilidad por paciente requieren control de lote.'; end if;
    v_lot:=true;
  end if;
  -- el saldo por ubicación puede ser positivo en una y negativo en otra solo si hay datos previos incoherentes: se trata como existencia.
  select coalesce(sum(x.qty),0) into v_stock from (
    select sum(case when m.destination_location_id=loc.id then l.quantity else 0 end)-sum(case when m.source_location_id=loc.id then l.quantity else 0 end) qty
    from public.smyl_inventory_locations loc join public.smyl_inventory_movements m on m.tenant_id=loc.tenant_id and (m.destination_location_id=loc.id or m.source_location_id=loc.id)
    join public.smyl_inventory_movement_lines l on l.tenant_id=m.tenant_id and l.movement_id=m.id and l.item_id=p_item_id
    where loc.tenant_id=v_tenant group by loc.id,l.lot_id having sum(case when m.destination_location_id=loc.id then l.quantity else 0 end)-sum(case when m.source_location_id=loc.id then l.quantity else 0 end)>0) x;
  if v_item.track_lot and not v_lot and v_stock>0 then raise exception using errcode='23514',message='Para quitar el control de lote el insumo debe estar en cero.'; end if;
  if v_item.track_serial and not v_ser and v_stock>0 then raise exception using errcode='23514',message='Para quitar el número de serie el insumo debe estar en cero.'; end if;
  if not v_item.track_serial and v_ser and v_stock>0 then raise exception using errcode='23514',message='Con existencias no se puede activar el número de serie: da de baja lo que hay y vuelve a recibirlo pieza por pieza.'; end if;
  if v_exp and not v_item.track_expiry and v_expires is null and exists(
      select 1 from public.smyl_inventory_lots lo where lo.tenant_id=v_tenant and lo.item_id=p_item_id and lo.expires_on is null) and v_stock>0 then
    raise exception using errcode='23514',message='Indica la caducidad que se asignará a las existencias actuales.';
  end if;
  if v_lot and not v_item.track_lot and v_stock>0 and v_exp and v_expires is null then raise exception using errcode='23514',message='Indica la caducidad del lote inicial.'; end if;
  if v_exp and not v_item.track_expiry and v_expires is not null then
    update public.smyl_inventory_lots lo set expires_on=v_expires where lo.tenant_id=v_tenant and lo.item_id=p_item_id and lo.expires_on is null
      and exists(select 1 from public.smyl_inventory_movement_lines l where l.tenant_id=lo.tenant_id and l.lot_id=lo.id);
  end if;
  if v_lot and not v_item.track_lot then
    -- existencias sin lote -> lote inicial, por ubicación
    for v_row in
      select loc.id location_id,sum(case when m.destination_location_id=loc.id then l.quantity else 0 end)-sum(case when m.source_location_id=loc.id then l.quantity else 0 end) qty
      from public.smyl_inventory_locations loc join public.smyl_inventory_movements m on m.tenant_id=loc.tenant_id and (m.destination_location_id=loc.id or m.source_location_id=loc.id)
      join public.smyl_inventory_movement_lines l on l.tenant_id=m.tenant_id and l.movement_id=m.id and l.item_id=p_item_id and l.lot_id is null
      where loc.tenant_id=v_tenant group by loc.id having sum(case when m.destination_location_id=loc.id then l.quantity else 0 end)-sum(case when m.source_location_id=loc.id then l.quantity else 0 end)>0
    loop
      select id into v_lot_id from public.smyl_inventory_lots where tenant_id=v_tenant and item_id=p_item_id and lower(lot_code)=lower(v_code) and serial_number='';
      if v_lot_id is null then
        insert into public.smyl_inventory_lots(tenant_id,item_id,lot_code,serial_number,expires_on,created_by) values(v_tenant,p_item_id,v_code,'',case when v_exp then v_expires end,auth.uid()) returning id into v_lot_id;
      end if;
      perform public.smyl_post_inventory_movement(gen_random_uuid(),gen_random_uuid(),'adjustment_out',v_row.location_id,null,null,null,null,'Control de lote activado: existencia sin lote',
        jsonb_build_array(jsonb_build_object('item_id',p_item_id,'lot_id',null,'quantity',v_row.qty,'unit_cost',null)),now());
      perform public.smyl_post_inventory_movement(gen_random_uuid(),gen_random_uuid(),'adjustment_in',null,v_row.location_id,null,null,null,'Control de lote activado: asignada al lote '||v_code,
        jsonb_build_array(jsonb_build_object('item_id',p_item_id,'lot_id',v_lot_id,'quantity',v_row.qty,'unit_cost',public.smyl_inventory_historical_unit_cost(v_tenant,p_item_id,null,now()))),now());
      v_moved:=v_moved+1;
    end loop;
  end if;
  -- Los movimientos de reasignación van con los controles anteriores (la existencia sin lote aún es válida); después se activan los nuevos.
  update public.smyl_inventory_items set track_lot=v_lot,track_expiry=v_exp,track_serial=v_ser,requires_patient_trace=v_trace,updated_at=now() where tenant_id=v_tenant and id=p_item_id returning * into v_new;
  return jsonb_build_object('ok',true,'track_lot',v_new.track_lot,'track_expiry',v_new.track_expiry,'track_serial',v_new.track_serial,'requires_patient_trace',v_new.requires_patient_trace,'locations_reassigned',v_moved);
end $$;
revoke all on function public.smyl_set_inventory_item_controls(uuid,jsonb) from public,anon;
grant execute on function public.smyl_set_inventory_item_controls(uuid,jsonb) to authenticated;

-- ── 7. Importación CSV atómica e idempotente ────────────────────────────────────────────────────────────────────
create table if not exists public.smyl_inventory_import_runs(
  id uuid primary key,
  tenant_id uuid not null references public.camila_tenants(id) on delete cascade,
  item_count integer not null,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique(tenant_id,id)
);
alter table public.smyl_inventory_import_runs enable row level security;
drop policy if exists smyl_inventory_import_runs_read on public.smyl_inventory_import_runs;
create policy smyl_inventory_import_runs_read on public.smyl_inventory_import_runs for select to authenticated using(public.smyl_has_permission(tenant_id,'inventory.manage'));
revoke all on table public.smyl_inventory_import_runs from public,anon,authenticated;
grant select on table public.smyl_inventory_import_runs to authenticated;

-- p_rows: [{sku,name,category,unit,reference_cost,package_label,package_quantity,barcode,minimum,target,quantity,lot_code,expires_on,
--           track_lot,track_expiry,track_serial,requires_patient_trace}]. Todo o nada: si una fila no pasa, no se crea ninguna.
create or replace function public.smyl_import_inventory_items(p_batch_id uuid,p_location_id uuid,p_rows jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_tenant uuid:=public.smyl_current_tenant(); v_row jsonb; v_n integer:=0; v_idx integer:=0; v_id uuid; v_item jsonb; v_setup jsonb; v_qty numeric; v_existing public.smyl_inventory_import_runs;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant,'inventory.manage') then raise exception using errcode='42501',message='No tienes permiso para importar insumos.'; end if;
  if p_batch_id is null then raise exception using errcode='22023',message='Falta la identidad de la importación.'; end if;
  select * into v_existing from public.smyl_inventory_import_runs where tenant_id=v_tenant and id=p_batch_id;
  if found then return jsonb_build_object('ok',true,'replayed',true,'items',v_existing.item_count); end if;
  if p_rows is null or jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)=0 or jsonb_array_length(p_rows)>500 then raise exception using errcode='22023',message='Importa entre 1 y 500 insumos.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_tenant::text||':inventory',0));
  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_idx:=v_idx+1; v_qty:=nullif(v_row->>'quantity','')::numeric;
    if coalesce((v_row->>'track_serial')::boolean,false) and v_qty is not null and v_qty>0 then
      raise exception using errcode='23514',message='Fila '||v_idx||' ('||coalesce(v_row->>'sku','?')||'): un insumo con serie no se importa con existencia; se recibe pieza por pieza.';
    end if;
    if exists(select 1 from public.smyl_inventory_items where tenant_id=v_tenant and lower(sku)=lower(v_row->>'sku')) then
      raise exception using errcode='23505',message='Fila '||v_idx||' ('||coalesce(v_row->>'sku','?')||'): ese SKU ya existe.';
    end if;
    v_id:=md5(p_batch_id::text||':'||lower(coalesce(v_row->>'sku','')))::uuid;
    v_item:=jsonb_build_object('sku',v_row->>'sku','name',v_row->>'name','category',coalesce(nullif(v_row->>'category',''),'material'),'unit',coalesce(nullif(v_row->>'unit',''),'pieza'),
      'barcode',coalesce(v_row->>'barcode',''),'reference_cost',nullif(v_row->>'reference_cost','')::numeric,'package_label',coalesce(v_row->>'package_label',''),
      'package_quantity',nullif(v_row->>'package_quantity','')::numeric,
      'track_lot',coalesce((v_row->>'track_lot')::boolean,false) or coalesce((v_row->>'track_expiry')::boolean,false) or coalesce((v_row->>'track_serial')::boolean,false) or coalesce((v_row->>'requires_patient_trace')::boolean,false),
      'track_expiry',coalesce((v_row->>'track_expiry')::boolean,false),'track_serial',coalesce((v_row->>'track_serial')::boolean,false),'requires_patient_trace',coalesce((v_row->>'requires_patient_trace')::boolean,false));
    v_setup:=jsonb_build_object('location_id',case when v_qty>0 or nullif(v_row->>'minimum','')::numeric>0 or nullif(v_row->>'target','')::numeric>0 then p_location_id end,
      'quantity',case when v_qty>0 then v_qty end,'lot_code',coalesce(v_row->>'lot_code',''),'expires_on',nullif(v_row->>'expires_on',''),
      'minimum',coalesce(nullif(v_row->>'minimum','')::numeric,0),'target',greatest(coalesce(nullif(v_row->>'target','')::numeric,0),coalesce(nullif(v_row->>'minimum','')::numeric,0)));
    begin
      perform public.smyl_create_inventory_item(v_id,v_item,v_setup);
    exception when others then
      raise exception using errcode=sqlstate,message='Fila '||v_idx||' ('||coalesce(v_row->>'sku','?')||'): '||sqlerrm;
    end;
    v_n:=v_n+1;
  end loop;
  insert into public.smyl_inventory_import_runs(id,tenant_id,item_count,created_by) values(p_batch_id,v_tenant,v_n,auth.uid());
  return jsonb_build_object('ok',true,'replayed',false,'items',v_n);
end $$;
revoke all on function public.smyl_import_inventory_items(uuid,uuid,jsonb) from public,anon;
grant execute on function public.smyl_import_inventory_items(uuid,uuid,jsonb) to authenticated;

-- ── 8. Resultado de una operación por su clave (respuesta perdida) ───────────────────────────────────────────────
create or replace function public.smyl_inventory_operation_status(p_idempotency_key uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_tenant uuid:=public.smyl_current_tenant(); v_id uuid; v_kind text;
begin
  if not public.smyl_inventory_material_access(v_tenant) then raise exception using errcode='42501',message='No tienes permiso para consultar inventario.'; end if;
  select id,'movement' into v_id,v_kind from public.smyl_inventory_movements where tenant_id=v_tenant and idempotency_key=p_idempotency_key;
  if not found then select id,'count' into v_id,v_kind from public.smyl_inventory_count_runs where tenant_id=v_tenant and idempotency_key=p_idempotency_key; end if;
  if not found then select id,'import' into v_id,v_kind from public.smyl_inventory_import_runs where tenant_id=v_tenant and id=p_idempotency_key; end if;
  if not found then return jsonb_build_object('found',false); end if;
  return jsonb_build_object('found',true,'kind',v_kind,'id',v_id);
end $$;
revoke all on function public.smyl_inventory_operation_status(uuid) from public,anon;
grant execute on function public.smyl_inventory_operation_status(uuid) to authenticated;
