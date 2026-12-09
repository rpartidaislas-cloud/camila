-- SMYL · Sucursales · Fase 5A: pacientes existentes sin sucursal.
--
-- Con la separación estricta, un paciente sin sucursal (camila_pacientes.branch_id nulo) solo lo ve el perfil «Todas las
-- sucursales». Esta migración (aditiva e idempotente, NO reclasifica nada por sí sola):
--  1. Vista previa para el perfil global: a qué sucursal correspondería cada paciente sin sucursal y con qué evidencia.
--  2. Aplicar: asigna solo lo que el perfil global confirma; registra quién y cuándo. Solo cambia branch_id (dato
--     administrativo): nunca toca historia clínica.
--  3. Altas futuras: si la clínica tiene UNA sola sucursal activa y el alta llega sin sucursal (flujos con llave de servicio
--     o del perfil global), se usa esa. Con varias sucursales se deja sin asignar a propósito: nadie adivina.
-- La asignación manual de uno por uno ya existe: smyl_transfer_patient_branch (acepta origen nulo).

begin;

create table if not exists public.smyl_patient_branch_backfill_log (
  id bigserial primary key,
  tenant_id uuid not null,
  patient_id uuid not null,
  previous_home uuid,
  assigned_home uuid not null,
  basis text not null,
  applied_by uuid,
  applied_at timestamptz not null default now()
);
create index if not exists smyl_patient_branch_backfill_log_tenant_idx
  on public.smyl_patient_branch_backfill_log (tenant_id, applied_at desc);
alter table public.smyl_patient_branch_backfill_log enable row level security;
drop policy if exists smyl_patient_branch_backfill_log_read on public.smyl_patient_branch_backfill_log;
create policy smyl_patient_branch_backfill_log_read on public.smyl_patient_branch_backfill_log for select to authenticated
  using (public.smyl_is_global_actor(tenant_id));
revoke all on public.smyl_patient_branch_backfill_log from public, anon, authenticated;
grant select on public.smyl_patient_branch_backfill_log to authenticated;

-- Cálculo común (sin límite). basis: unica_sucursal | citas (todas sus citas atendidas en una misma sucursal ACTIVA) |
-- ultima_cita (en varias: se propone la de la más reciente, requiere revisión) | sin_evidencia. Solo cuentan citas
-- completadas, con llegada o en curso (no canceladas, no «no asistió», no futuras) y solo sucursales activas.
-- No se concede a nadie: la usan la vista previa y «aplicar», que ya exigieron perfil global.
create or replace function public.smyl_patient_branch_backfill_rows(p_tenant uuid)
returns table (patient_id uuid, patient_name text, proposed_branch_id uuid, proposed_branch_name text, basis text,
               appointments integer, firm boolean)
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare v_only uuid; v_active integer;
begin
  select count(*), min(b.id::text)::uuid into v_active, v_only from public.smyl_branches b where b.tenant_id = p_tenant and b.active;
  return query
  with orphan as (
    select p.id, btrim(coalesce(p.nombre,'') || ' ' || coalesce(p.apellido,'')) as name
    from public.camila_pacientes p where p.tenant_id = p_tenant and p.branch_id is null
  ), per_branch as (
    select a.patient_id as pid, a.branch_id as bid, count(*)::integer as n, max(a.starts_at) as last_at
    from public.smyl_appointments a
    join orphan o on o.id = a.patient_id
    join public.smyl_branches br on br.tenant_id = a.tenant_id and br.id = a.branch_id and br.active
    where a.tenant_id = p_tenant and a.status in ('completed', 'arrived', 'in_progress')
    group by a.patient_id, a.branch_id
  ), summary as (
    select pb.pid, count(*)::integer as branches, sum(pb.n)::integer as total,
           (array_agg(pb.bid order by pb.last_at desc))[1] as latest
    from per_branch pb group by pb.pid
  )
  select o.id, o.name,
         case when v_active = 1 then v_only else s.latest end,
         b.name,
         case when v_active = 1 then 'unica_sucursal'
              when s.pid is null then 'sin_evidencia'
              when s.branches = 1 then 'citas' else 'ultima_cita' end,
         coalesce(s.total, 0),
         (v_active = 1 or s.branches = 1)
  from orphan o
  left join summary s on s.pid = o.id
  left join public.smyl_branches b on b.tenant_id = p_tenant and b.active
       and b.id = case when v_active = 1 then v_only else s.latest end
  order by (case when v_active = 1 or s.branches = 1 then 0 when s.pid is not null then 1 else 2 end), o.name;
end $$;
revoke all on function public.smyl_patient_branch_backfill_rows(uuid) from public, anon, authenticated;

-- Vista previa para el perfil global (hasta 1000 filas; firmes primero).
create or replace function public.smyl_patient_branch_backfill_preview()
returns table (patient_id uuid, patient_name text, proposed_branch_id uuid, proposed_branch_name text, basis text,
               appointments integer, firm boolean)
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare v_tenant uuid := public.smyl_current_tenant();
begin
  if v_tenant is null or not public.smyl_is_global_actor(v_tenant) then
    raise exception using errcode='42501', message='Solo el perfil «Todas las sucursales» puede revisar pacientes sin sucursal.';
  end if;
  return query select * from public.smyl_patient_branch_backfill_rows(v_tenant) limit 1000;
end $$;

-- Aplicar. Sin lista: solo las propuestas firmes (unica_sucursal y citas). Con lista: esos pacientes con la propuesta
-- calculada (incluida ultima_cita); los de «sin_evidencia» se asignan uno por uno (smyl_transfer_patient_branch).
-- Devuelve cuántos se asignaron y, con lista, cuántos se pidieron y se omitieron (sin sucursal propuesta o ya con sucursal).
create or replace function public.smyl_patient_branch_backfill_apply(p_patient_ids uuid[] default null)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_tenant uuid := public.smyl_current_tenant(); v_done integer := 0; r record;
begin
  if v_tenant is null or not public.smyl_is_global_actor(v_tenant) then
    raise exception using errcode='42501', message='Solo el perfil «Todas las sucursales» puede asignar sucursal a pacientes existentes.';
  end if;
  for r in
    select pv.patient_id, pv.proposed_branch_id, pv.basis
    from public.smyl_patient_branch_backfill_rows(v_tenant) pv
    where pv.proposed_branch_id is not null
      and ((p_patient_ids is null and pv.firm) or (p_patient_ids is not null and pv.patient_id = any(p_patient_ids)))
  loop
    update public.camila_pacientes set branch_id = r.proposed_branch_id, updated_at = now()
     where tenant_id = v_tenant and id = r.patient_id and branch_id is null
       and exists (select 1 from public.smyl_branches b where b.tenant_id = v_tenant and b.id = r.proposed_branch_id and b.active);
    if found then
      insert into public.smyl_patient_branch_backfill_log (tenant_id, patient_id, previous_home, assigned_home, basis, applied_by)
      values (v_tenant, r.patient_id, null, r.proposed_branch_id, r.basis, auth.uid());
      v_done := v_done + 1;
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'assigned', v_done,
    'requested', case when p_patient_ids is null then null else cardinality(p_patient_ids) end,
    'skipped', case when p_patient_ids is null then null else greatest(cardinality(p_patient_ids) - v_done, 0) end);
end $$;

revoke all on function public.smyl_patient_branch_backfill_preview(), public.smyl_patient_branch_backfill_apply(uuid[]) from public, anon;
grant execute on function public.smyl_patient_branch_backfill_preview(), public.smyl_patient_branch_backfill_apply(uuid[]) to authenticated;

-- Altas futuras sin sucursal: con una sola sucursal activa se usa esa. Se ejecuta antes del guard de sucursal
-- (smyl_patient_branch_guard) por orden alfabético; para quien no es global el guard sigue poniendo la sucursal del actor.
create or replace function public.smyl_patient_branch_default()
returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_only uuid; v_active integer;
begin
  if new.branch_id is not null then return new; end if;
  if auth.uid() is not null and auth.role() <> 'service_role' and not public.smyl_is_global_actor(new.tenant_id) then return new; end if;
  select count(*), min(b.id::text)::uuid into v_active, v_only from public.smyl_branches b where b.tenant_id = new.tenant_id and b.active;
  if v_active = 1 then new.branch_id := v_only; end if;
  return new;
end $$;
revoke all on function public.smyl_patient_branch_default() from public, anon, authenticated;
drop trigger if exists smyl_patient_branch_default on public.camila_pacientes;
create trigger smyl_patient_branch_default before insert on public.camila_pacientes
  for each row execute function public.smyl_patient_branch_default();

commit;
