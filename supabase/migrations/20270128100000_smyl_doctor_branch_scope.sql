-- SMYL · Separación por sucursal · Fase 4: los doctores pertenecen a las sucursales que les corresponden.
--
--  1. Alcance «propio»/«equipo tratante» de un doctor: sus citas y los pacientes que le llegan por citas se limitan a sus
--     sucursales ACTUALES (asignadas a su persona o a su perfil profesional; smyl_my_branch_ids). Antes veía sus citas y
--     pacientes de cualquier sucursal, también de una de la que ya salió. El equipo tratante (asignación explícita al
--     paciente) no cambia. Una cita sin sucursal (NULL) sigue siendo suya.
--     Funciones: smyl_can_access_schedule_row, smyl_can_access_patient, smyl_patient_ids_in_scope,
--     smyl_actor_can_access_patient_explicit (la ruta con llave de servicio) y la política smyl_appointments_read.
--  2. Un bloqueo de horario de un profesional vale en TODAS las sucursales (antes solo en la suya, y se le podía agendar en
--     otra sede a la misma hora). El bloqueo de un sillón sigue siendo de su sucursal.
--  3. No se puede quitar a un profesional de una sucursal si tiene citas futuras ahí (antes solo lo impedía la pantalla).
-- Aditiva e idempotente. No reclasifica datos. ANTES de aplicar corre
-- docs/sql-sucursales-fase4-revision-pegar-en-supabase.sql: los doctores que tienen citas en una sucursal que no tienen
-- asignada dejarían de verlas.

begin;

create or replace function public.smyl_can_access_schedule_row(p_tenant uuid,p_branch uuid,p_professional uuid,p_patient uuid default null) returns boolean
language plpgsql stable security definer set search_path = pg_catalog,public
as $$
declare v_scope text:=public.smyl_effective_scope(p_tenant,'schedule'); v_own uuid:=public.smyl_current_professional_id(p_tenant);
begin
  if not public.smyl_tenant_active(p_tenant) then return false; end if;
  if v_scope='clinic' then return true; end if;
  if v_scope='branches' then return exists(select 1 from public.smyl_member_branches mb where mb.tenant_id=p_tenant and mb.user_id=auth.uid() and mb.branch_id=p_branch); end if;
  if v_scope='care_team' and p_patient is not null and public.smyl_can_access_patient(p_tenant,p_patient,'clinical') then return true; end if;
  -- Alcance propio: solo las citas de las sucursales ACTUALES del doctor (asignadas a su persona o a su perfil profesional).
  return v_own is not null and p_professional=v_own
    and (p_branch is null or exists(select 1 from public.smyl_my_branch_ids(p_tenant) b(id) where b.id=p_branch));
end;
$$;

create or replace function public.smyl_can_access_patient(p_tenant uuid, p_patient uuid, p_domain text default 'patients') returns boolean
language plpgsql stable security definer set search_path = pg_catalog, public
as $$
declare v_scope text:=public.smyl_effective_scope(p_tenant,p_domain); v_professional uuid:=public.smyl_current_professional_id(p_tenant);
begin
  if p_tenant is null or p_patient is null then return false; end if;
  if v_scope='clinic' then return true; end if;
  if v_scope='branches' then return public.smyl_patient_in_my_branches(p_tenant,p_patient); end if;
  if v_professional is null then return false; end if;
  return exists(select 1 from public.smyl_patient_care_team ct where ct.tenant_id=p_tenant and ct.patient_id=p_patient and ct.professional_id=v_professional and ct.active and (ct.ends_at is null or ct.ends_at>now()))
    or exists(select 1 from public.smyl_appointments a where a.tenant_id=p_tenant and a.patient_id=p_patient and a.professional_id=v_professional
              and (a.branch_id is null or exists(select 1 from public.smyl_my_branch_ids(p_tenant) b(id) where b.id=a.branch_id)));
end;
$$;

create or replace function public.smyl_patient_ids_in_scope(p_domain text)
returns table (tenant_id uuid, patient_id uuid)
language plpgsql stable security definer set search_path = pg_catalog, public
as $$
declare r record; v_scope text; v_prof uuid;
begin
  for r in
    select c.t from (
      select ct.id as t from public.camila_tenants ct where ct.id = auth.uid()
      union
      select cu.tenant_id from public.camila_usuarios cu where cu.id = auth.uid()
    ) c
    where public.smyl_tenant_active(c.t)
  loop
    v_scope := public.smyl_effective_scope(r.t, p_domain);
    if v_scope = 'branches' then
      return query
        select p.tenant_id, p.id from public.camila_pacientes p
        join public.smyl_member_branches mb on mb.tenant_id = p.tenant_id and mb.branch_id = p.branch_id and mb.user_id = auth.uid()
        where p.tenant_id = r.t
        union
        select s.tenant_id, s.patient_id from public.smyl_patient_branch_shares s
        join public.smyl_member_branches mb on mb.tenant_id = s.tenant_id and mb.branch_id = s.branch_id and mb.user_id = auth.uid()
        where s.tenant_id = r.t and s.revoked_at is null
        union
        select a.tenant_id, a.patient_id from public.smyl_appointments a
        join public.smyl_member_branches mb on mb.tenant_id = a.tenant_id and mb.branch_id = a.branch_id and mb.user_id = auth.uid()
        where a.tenant_id = r.t;
    elsif v_scope in ('own', 'care_team') then
      v_prof := public.smyl_current_professional_id(r.t);
      if v_prof is not null then
        return query
          select pct.tenant_id, pct.patient_id from public.smyl_patient_care_team pct
          where pct.tenant_id = r.t and pct.professional_id = v_prof and pct.active and (pct.ends_at is null or pct.ends_at > now())
          union
          select a.tenant_id, a.patient_id from public.smyl_appointments a
          where a.tenant_id = r.t and a.professional_id = v_prof
            and (a.branch_id is null or a.branch_id in (select b.id from public.smyl_my_branch_ids(r.t) b(id)));
      end if;
    end if;
  end loop;
end
$$;

create or replace function public.smyl_actor_can_access_patient_explicit(
  p_actor uuid,p_tenant uuid,p_patient uuid,p_domain text default 'clinical'
) returns boolean
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare
  v_scope text;
  v_professional uuid;
begin
  if p_actor is null or p_tenant is null or p_patient is null
     or not public.smyl_tenant_active(p_tenant)
     or p_domain not in ('patients','schedule','clinical','messages','finance')
     or not exists(select 1 from public.camila_pacientes p where p.tenant_id=p_tenant and p.id=p_patient) then
    return false;
  end if;
  if exists(select 1 from public.camila_tenants t where t.id=p_tenant and t.id=p_actor and t.activo)
     or exists(select 1 from public.camila_usuarios u
       where u.id=p_actor and u.tenant_id=p_tenant and u.activo and u.rol='dueño') then
    return true;
  end if;
  if not exists(select 1 from public.camila_usuarios u
      where u.id=p_actor and u.tenant_id=p_tenant and u.activo) then return false; end if;
  select coalesce(rs.scope,'own') into v_scope
    from public.smyl_member_roles mr
    join public.smyl_roles r on r.tenant_id=mr.tenant_id and r.id=mr.role_id and r.active
    left join public.smyl_role_scopes rs
      on rs.tenant_id=r.tenant_id and rs.role_id=r.id and rs.domain=p_domain
   where mr.tenant_id=p_tenant and mr.user_id=p_actor
   order by public.smyl_scope_rank(coalesce(rs.scope,'own')) desc limit 1;
  v_scope:=coalesce(v_scope,'own');
  -- Misma regla que smyl_effective_scope (Fase 1): sin «Todas las sucursales», «Toda la clínica» es «Sucursales asignadas».
  if v_scope='clinic' and not public.smyl_actor_has_permission_explicit(p_actor,p_tenant,'branches.all') then
    v_scope:='branches';
  end if;
  if v_scope='clinic' then return true; end if;
  if v_scope='branches' then
    return public.smyl_actor_patient_in_branches_explicit(p_actor,p_tenant,p_patient);
  end if;
  select p.id into v_professional from public.smyl_professionals p
    where p.tenant_id=p_tenant and p.user_id=p_actor and p.active limit 1;
  if v_professional is null then return false; end if;
  return exists(select 1 from public.smyl_patient_care_team ct
      where ct.tenant_id=p_tenant and ct.patient_id=p_patient and ct.professional_id=v_professional
        and ct.active and (ct.ends_at is null or ct.ends_at>now()))
    or exists(select 1 from public.smyl_appointments a
      where a.tenant_id=p_tenant and a.patient_id=p_patient and a.professional_id=v_professional
        and (a.branch_id is null or exists(select 1 from public.smyl_actor_branch_ids_explicit(p_actor,p_tenant) b(id) where b.id=a.branch_id)));
end;
$$;

drop policy if exists smyl_appointments_read on public.smyl_appointments;
create policy smyl_appointments_read on public.smyl_appointments for select to authenticated
  using (
    tenant_id in (select public.smyl_tenants_with_permission('schedule.read'))
    and (
      tenant_id in (select public.smyl_tenants_with_scope('schedule', array['clinic']))
      or (
        tenant_id in (select public.smyl_tenants_with_scope('schedule', array['own']))
        and (tenant_id, professional_id) in (select m.tenant_id, m.professional_id from public.smyl_my_professional_ids() m)
        and (branch_id is null or exists (select 1 from public.smyl_my_branch_ids(tenant_id) b(id) where b.id = smyl_appointments.branch_id))
      )
      or (
        tenant_id in (select public.smyl_tenants_with_scope('schedule', array['branches', 'care_team']))
        and public.smyl_can_access_schedule_row(tenant_id, branch_id, professional_id, patient_id)
      )
    )
  );

create or replace function public.smyl_validate_service_appointment_slot(
  p_tenant_id uuid,
  p_appointment_id uuid,
  p_request_id uuid,
  p_service_id uuid,
  p_branch_id uuid,
  p_professional_id uuid,
  p_room_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_extra_minutes integer default 0
) returns void
language plpgsql
security definer
set search_path=pg_catalog,public
as $$
declare
  v_timezone text;
  v_local_start timestamp;
  v_local_end timestamp;
  v_weekday integer;
  v_duration integer;
  v_before integer;
  v_after integer;
begin
  if p_tenant_id is null or p_service_id is null or p_branch_id is null
     or p_professional_id is null or p_starts_at is null or p_ends_at is null
     or p_starts_at>=p_ends_at then
    raise exception using errcode='22023',message='La selección de agenda está incompleta.';
  end if;

  select s.duration_minutes,s.buffer_before_minutes,s.buffer_after_minutes
    into v_duration,v_before,v_after
  from public.smyl_services s
  where s.tenant_id=p_tenant_id and s.id=p_service_id and s.active;
  if not found then
    raise exception using errcode='P0002',message='El servicio no existe o está inactivo.';
  end if;
  if coalesce(p_extra_minutes,0)<0 or p_extra_minutes>240 or p_extra_minutes%15<>0 then
    raise exception using errcode='22023',message='El tiempo adicional debe ser de 0 a 240 minutos, en bloques de 15.';
  end if;
  if p_ends_at<>p_starts_at+make_interval(mins=>v_duration+coalesce(p_extra_minutes,0)) then
    raise exception using errcode='23514',message='La duración no coincide con el servicio seleccionado.';
  end if;

  select b.timezone into v_timezone
  from public.smyl_branches b
  where b.tenant_id=p_tenant_id and b.id=p_branch_id and b.active;
  if not found then
    raise exception using errcode='P0002',message='La sucursal no existe o está inactiva.';
  end if;

  v_local_start:=p_starts_at at time zone v_timezone;
  v_local_end:=p_ends_at at time zone v_timezone;
  v_weekday:=extract(dow from v_local_start)::integer;
  if v_local_end::date<>v_local_start::date then
    raise exception using errcode='22023',message='Una cita no puede cruzar al día siguiente.';
  end if;

  if not exists(
    select 1 from public.smyl_professional_branches pb
    where pb.tenant_id=p_tenant_id and pb.professional_id=p_professional_id
      and pb.branch_id=p_branch_id
  ) then
    raise exception using errcode='23514',message='El profesional no está asignado a esa sucursal.';
  end if;
  if exists(
    select 1 from public.smyl_professional_services ps
    where ps.tenant_id=p_tenant_id and ps.professional_id=p_professional_id
  ) and not exists(
    select 1 from public.smyl_professional_services ps
    where ps.tenant_id=p_tenant_id and ps.professional_id=p_professional_id
      and ps.service_id=p_service_id
  ) then
    raise exception using errcode='23514',message='El profesional no ofrece ese servicio.';
  end if;

  if p_room_id is not null and not exists(
    select 1 from public.smyl_rooms r
    where r.tenant_id=p_tenant_id and r.id=p_room_id
      and r.branch_id=p_branch_id and r.active
  ) then
    raise exception using errcode='23514',message='El sillón no pertenece a esa sucursal o está inactivo.';
  end if;
  if p_room_id is null and exists(
    select 1 from public.smyl_rooms r
    where r.tenant_id=p_tenant_id and r.branch_id=p_branch_id and r.active
  ) then
    raise exception using errcode='23514',message='Selecciona un sillón o consultorio disponible.';
  end if;

  if not exists(
    select 1 from public.smyl_clinic_hours h
    where h.tenant_id=p_tenant_id and h.branch_id=p_branch_id
      and h.weekday=v_weekday and h.active
      and v_local_start::time>=h.starts_at and v_local_end::time<=h.ends_at
  ) then
    raise exception using errcode='23514',message='La cita está fuera del horario de la clínica.';
  end if;
  if not exists(
    select 1 from public.smyl_professional_hours h
    where h.tenant_id=p_tenant_id and h.professional_id=p_professional_id
      and h.branch_id=p_branch_id and h.weekday=v_weekday and h.active
      and v_local_start::time>=h.starts_at and v_local_end::time<=h.ends_at
  ) then
    raise exception using errcode='23514',message='La cita está fuera de la disponibilidad del profesional.';
  end if;

  if exists(
    select 1
    from public.smyl_appointments a
    join public.smyl_services s on s.tenant_id=a.tenant_id and s.id=a.service_id
    where a.tenant_id=p_tenant_id and a.professional_id=p_professional_id
      and a.id<>coalesce(p_appointment_id,'00000000-0000-0000-0000-000000000000')::uuid
      and a.status in ('confirmed','arrived','in_progress')
      and p_starts_at-make_interval(mins=>v_before)<a.ends_at+make_interval(mins=>s.buffer_after_minutes)
      and p_ends_at+make_interval(mins=>v_after)>a.starts_at-make_interval(mins=>s.buffer_before_minutes)
  ) then
    raise exception using errcode='23P01',message='El profesional ya tiene una cita o tiempo clínico reservado.';
  end if;

  if p_room_id is not null and exists(
    select 1
    from public.smyl_appointments a
    join public.smyl_services s on s.tenant_id=a.tenant_id and s.id=a.service_id
    where a.tenant_id=p_tenant_id and a.room_id=p_room_id
      and a.id<>coalesce(p_appointment_id,'00000000-0000-0000-0000-000000000000')::uuid
      and a.status in ('confirmed','arrived','in_progress')
      and p_starts_at-make_interval(mins=>v_before)<a.ends_at+make_interval(mins=>s.buffer_after_minutes)
      and p_ends_at+make_interval(mins=>v_after)>a.starts_at-make_interval(mins=>s.buffer_before_minutes)
  ) then
    raise exception using errcode='23P01',message='El sillón o consultorio ya está reservado.';
  end if;

  if exists(
    select 1 from public.smyl_schedule_blocks b
    where b.tenant_id=p_tenant_id and b.active
      and (b.professional_id=p_professional_id or (b.branch_id=p_branch_id and p_room_id is not null and b.room_id=p_room_id))
      and p_starts_at-make_interval(mins=>v_before)<b.ends_at
      and p_ends_at+make_interval(mins=>v_after)>b.starts_at
  ) then
    raise exception using errcode='23P01',message='El horario está bloqueado.';
  end if;

  if exists(
    select 1
    from public.smyl_appointment_requests r
    join public.smyl_services s on s.tenant_id=r.tenant_id and s.id=r.service_id
    where r.tenant_id=p_tenant_id and r.status='pending'
      and r.slot_hold_expires_at>clock_timestamp()
      and r.id<>coalesce(p_request_id,'00000000-0000-0000-0000-000000000000')::uuid
      and (r.preferred_professional_id=p_professional_id
           or (p_room_id is not null and r.preferred_room_id=p_room_id))
      and p_starts_at-make_interval(mins=>v_before)<r.requested_end+make_interval(mins=>s.buffer_after_minutes)
      and p_ends_at+make_interval(mins=>v_after)>r.requested_start-make_interval(mins=>s.buffer_before_minutes)
  ) then
    raise exception using errcode='23P01',message='Ese horario está temporalmente apartado por otro paciente.';
  end if;
end;
$$;

create or replace function public.smyl_professional_branch_remove_guard()
returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if auth.uid() is null or auth.role() = 'service_role' or pg_trigger_depth() > 1 then return old; end if;
  if exists (select 1 from public.smyl_appointments a
              where a.tenant_id = old.tenant_id and a.professional_id = old.professional_id and a.branch_id = old.branch_id
                and a.status in ('confirmed', 'arrived', 'in_progress')
                and (a.starts_at > now() or a.status in ('arrived', 'in_progress'))) then
    raise exception using errcode = '23503', message = 'Este profesional tiene citas futuras o en curso en esta sucursal. Reasígnalas o ciérralas antes de quitarlo.';
  end if;
  return old;
end $$;
revoke all on function public.smyl_professional_branch_remove_guard() from public, anon, authenticated;
drop trigger if exists smyl_professional_branch_remove_guard on public.smyl_professional_branches;
create trigger smyl_professional_branch_remove_guard before delete on public.smyl_professional_branches
  for each row execute function public.smyl_professional_branch_remove_guard();

-- Horas libres: la misma regla de bloqueos que smyl_validate_service_appointment_slot (el bloqueo de un
-- profesional vale en todas sus sucursales). Copias de la última definición de cada función; solo se quitó la
-- condición de sucursal en el bloque de bloqueos del profesional.
-- smyl_schedule_free_slots: original 20261027120000_smyl_schedule_free_slots.sql
create or replace function public.smyl_schedule_free_slots(
  p_service_id uuid,
  p_from timestamptz,
  p_to timestamptz,
  p_branch_id uuid,
  p_professional_id uuid,
  p_room_id uuid default null,
  p_extra_minutes integer default 0,
  p_exclude_appointment_id uuid default null,
  p_limit integer default 200
)
returns table (slot_start timestamptz, slot_end timestamptz, slot_room_id uuid, slot_room_name text)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_limit integer := least(greatest(coalesce(p_limit, 200), 1), 500);
  v_extra integer := coalesce(p_extra_minutes, 0);
  v_duration integer;
  v_before integer;
  v_after integer;
  v_timezone text;
  v_total integer;
  v_has_rooms boolean;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'schedule.manage') then
    raise exception using errcode = '42501', message = 'No tienes permiso para consultar horarios libres.';
  end if;
  if p_service_id is null or p_branch_id is null or p_professional_id is null
     or p_from is null or p_to is null or p_from >= p_to
     or p_to - p_from > interval '8 days'
     or v_extra < 0 or v_extra > 240 or v_extra % 15 <> 0 then
    raise exception using errcode = '22023', message = 'La consulta de horarios libres no es válida.';
  end if;

  -- Lo que no existe, está inactivo o no está asignado no es un error: simplemente no hay horarios.
  select s.duration_minutes, s.buffer_before_minutes, s.buffer_after_minutes
    into v_duration, v_before, v_after
  from public.smyl_services s
  where s.tenant_id = v_tenant and s.id = p_service_id and s.active;
  if not found then return; end if;

  select b.timezone into v_timezone
  from public.smyl_branches b
  where b.tenant_id = v_tenant and b.id = p_branch_id and b.active;
  if not found then return; end if;

  if not exists (
    select 1 from public.smyl_professionals p
    join public.smyl_professional_branches pb
      on pb.tenant_id = p.tenant_id and pb.professional_id = p.id and pb.branch_id = p_branch_id
    where p.tenant_id = v_tenant and p.id = p_professional_id and p.active
  ) then return; end if;

  if exists (select 1 from public.smyl_professional_services ps
             where ps.tenant_id = v_tenant and ps.professional_id = p_professional_id)
     and not exists (select 1 from public.smyl_professional_services ps
                     where ps.tenant_id = v_tenant and ps.professional_id = p_professional_id
                       and ps.service_id = p_service_id) then
    return;
  end if;

  if p_room_id is not null and not exists (
    select 1 from public.smyl_rooms r
    where r.tenant_id = v_tenant and r.id = p_room_id and r.branch_id = p_branch_id and r.active
  ) then return; end if;

  v_has_rooms := exists (
    select 1 from public.smyl_rooms r
    where r.tenant_id = v_tenant and r.branch_id = p_branch_id and r.active
  );
  v_total := v_duration + v_extra;

  return query
  with local_days as (
    select d::date as day_value
    from generate_series(
      (p_from at time zone v_timezone)::date,
      ((p_to - interval '1 second') at time zone v_timezone)::date,
      interval '1 day'
    ) d
  ), candidates as (
    select slot.starts_at as c_start,
           slot.starts_at + make_interval(mins => v_total) as c_end
    from local_days ld
    join public.smyl_professional_hours ph
      on ph.tenant_id = v_tenant and ph.professional_id = p_professional_id
     and ph.branch_id = p_branch_id and ph.active
     and ph.weekday = extract(dow from ld.day_value)::integer
    cross join lateral generate_series(
      (ld.day_value + ph.starts_at) at time zone v_timezone,
      ((ld.day_value + ph.ends_at) at time zone v_timezone) - make_interval(mins => v_total),
      interval '15 minutes'
    ) slot(starts_at)
  ), free_professional as (
    select c.c_start, c.c_end
    from candidates c
    where c.c_start >= greatest(p_from, clock_timestamp()) and c.c_end <= p_to
      -- Horario de la clínica en la hora local de la sucursal.
      and exists (
        select 1 from public.smyl_clinic_hours ch
        where ch.tenant_id = v_tenant and ch.branch_id = p_branch_id and ch.active
          and ch.weekday = extract(dow from c.c_start at time zone v_timezone)::integer
          and (c.c_start at time zone v_timezone)::time >= ch.starts_at
          and (c.c_end at time zone v_timezone)::time <= ch.ends_at
      )
      -- Citas del profesional (con la preparación de cada una).
      and not exists (
        select 1 from public.smyl_appointments a
        join public.smyl_services old_s on old_s.tenant_id = a.tenant_id and old_s.id = a.service_id
        where a.tenant_id = v_tenant and a.professional_id = p_professional_id
          and (p_exclude_appointment_id is null or a.id <> p_exclude_appointment_id)
          and a.status in ('confirmed', 'arrived', 'in_progress')
          and c.c_start - make_interval(mins => v_before) < a.ends_at + make_interval(mins => old_s.buffer_after_minutes)
          and c.c_end + make_interval(mins => v_after) > a.starts_at - make_interval(mins => old_s.buffer_before_minutes)
      )
      -- Bloqueos del profesional.
      and not exists (
        select 1 from public.smyl_schedule_blocks bl
        where bl.tenant_id = v_tenant and bl.active
          and bl.professional_id = p_professional_id
          and c.c_start - make_interval(mins => v_before) < bl.ends_at
          and c.c_end + make_interval(mins => v_after) > bl.starts_at
      )
      -- Apartados vigentes de solicitudes pendientes.
      and not exists (
        select 1 from public.smyl_appointment_requests req
        join public.smyl_services held_s on held_s.tenant_id = req.tenant_id and held_s.id = req.service_id
        where req.tenant_id = v_tenant and req.status = 'pending'
          and req.slot_hold_expires_at > clock_timestamp()
          and req.preferred_professional_id = p_professional_id
          and c.c_start - make_interval(mins => v_before) < req.requested_end + make_interval(mins => held_s.buffer_after_minutes)
          and c.c_end + make_interval(mins => v_after) > req.requested_start - make_interval(mins => held_s.buffer_before_minutes)
      )
  )
  select f.c_start, f.c_end, room_choice.id, room_choice.name
  from free_professional f
  left join lateral (
    select r.id, r.name
    from public.smyl_rooms r
    where r.tenant_id = v_tenant and r.branch_id = p_branch_id and r.active
      and (p_room_id is null or r.id = p_room_id)
      and not exists (
        select 1 from public.smyl_appointments a
        join public.smyl_services old_s on old_s.tenant_id = a.tenant_id and old_s.id = a.service_id
        where a.tenant_id = v_tenant and a.room_id = r.id
          and (p_exclude_appointment_id is null or a.id <> p_exclude_appointment_id)
          and a.status in ('confirmed', 'arrived', 'in_progress')
          and f.c_start - make_interval(mins => v_before) < a.ends_at + make_interval(mins => old_s.buffer_after_minutes)
          and f.c_end + make_interval(mins => v_after) > a.starts_at - make_interval(mins => old_s.buffer_before_minutes)
      )
      and not exists (
        select 1 from public.smyl_schedule_blocks bl
        where bl.tenant_id = v_tenant and bl.active and bl.branch_id = p_branch_id and bl.room_id = r.id
          and f.c_start - make_interval(mins => v_before) < bl.ends_at
          and f.c_end + make_interval(mins => v_after) > bl.starts_at
      )
      and not exists (
        select 1 from public.smyl_appointment_requests req
        join public.smyl_services held_s on held_s.tenant_id = req.tenant_id and held_s.id = req.service_id
        where req.tenant_id = v_tenant and req.status = 'pending'
          and req.slot_hold_expires_at > clock_timestamp() and req.preferred_room_id = r.id
          and f.c_start - make_interval(mins => v_before) < req.requested_end + make_interval(mins => held_s.buffer_after_minutes)
          and f.c_end + make_interval(mins => v_after) > req.requested_start - make_interval(mins => held_s.buffer_before_minutes)
      )
    order by r.name, r.id
    limit 1
  ) room_choice on true
  where not v_has_rooms or room_choice.id is not null
  order by f.c_start
  limit v_limit;
end;
$$;

revoke all on function public.smyl_schedule_free_slots(uuid, timestamptz, timestamptz, uuid, uuid, uuid, integer, uuid, integer)
  from public, anon;
grant execute on function public.smyl_schedule_free_slots(uuid, timestamptz, timestamptz, uuid, uuid, uuid, integer, uuid, integer)
  to authenticated;

-- smyl_inbox_available_slots_v2: original 20261217100000_smyl_tenant_suspension_block.sql:452-619
create or replace function public.smyl_inbox_available_slots_v2(
  p_tenant_id uuid,
  p_actor_id uuid,
  p_service_id uuid,
  p_from timestamptz,
  p_to timestamptz,
  p_branch_id uuid default null,
  p_professional_id uuid default null,
  p_limit integer default 12
) returns table(
  starts_at timestamptz,
  ends_at timestamptz,
  branch_id uuid,
  branch_name text,
  timezone text,
  professional_id uuid,
  professional_name text,
  specialty text,
  room_id uuid,
  room_name text,
  service_id uuid,
  service_name text,
  duration_minutes integer,
  buffer_before_minutes integer,
  buffer_after_minutes integer
)
language plpgsql
security definer
set search_path=pg_catalog,public
as $$
declare v_limit integer:=least(greatest(coalesce(p_limit,12),1),30);
begin
  if p_tenant_id is null or p_actor_id is null or p_service_id is null
     or p_from is null or p_to is null or p_from>=p_to
     or p_to-p_from>interval '31 days' then
    raise exception using errcode='22023',message='El periodo de disponibilidad no es válido.';
  end if;
  if not public.smyl_tenant_active(p_tenant_id) or not (
    exists(select 1 from public.camila_tenants t where t.id=p_tenant_id and t.id=p_actor_id and t.activo)
    or exists(
      select 1 from public.camila_usuarios u
      join public.smyl_member_roles mr on mr.tenant_id=u.tenant_id and mr.user_id=u.id
      join public.smyl_roles r on r.tenant_id=mr.tenant_id and r.id=mr.role_id and r.active
      join public.smyl_role_permissions rp on rp.tenant_id=r.tenant_id and rp.role_id=r.id
      where u.id=p_actor_id and u.tenant_id=p_tenant_id and u.activo
        and rp.permission_key='schedule.read'
    )
  ) then
    raise exception using errcode='42501',message='No tienes permiso para consultar disponibilidad.';
  end if;

  return query
  with service as (
    select s.id,s.name,s.duration_minutes,s.buffer_before_minutes,s.buffer_after_minutes
    from public.smyl_services s
    where s.tenant_id=p_tenant_id and s.id=p_service_id and s.active
  ), candidates as (
    select slot.starts_at,
           slot.starts_at+make_interval(mins=>s.duration_minutes) as ends_at,
           b.id as branch_id,b.name as branch_name,b.timezone,
           p.id as professional_id,p.display_name as professional_name,p.specialty,
           s.id as service_id,s.name as service_name,s.duration_minutes,
           s.buffer_before_minutes,s.buffer_after_minutes
    from service s
    join public.smyl_professional_services ps
      on ps.tenant_id=p_tenant_id and ps.service_id=s.id
    join public.smyl_professionals p
      on p.tenant_id=ps.tenant_id and p.id=ps.professional_id and p.active
    join public.smyl_professional_hours ph
      on ph.tenant_id=p.tenant_id and ph.professional_id=p.id and ph.active
    join public.smyl_branches b
      on b.tenant_id=ph.tenant_id and b.id=ph.branch_id and b.active
    cross join lateral generate_series(
      (p_from at time zone b.timezone)::date,
      ((p_to-interval '1 second') at time zone b.timezone)::date,
      interval '1 day'
    ) day_row(day_value)
    cross join lateral generate_series(
      (day_row.day_value::date+ph.starts_at) at time zone b.timezone,
      ((day_row.day_value::date+ph.ends_at) at time zone b.timezone)-make_interval(mins=>s.duration_minutes),
      interval '15 minutes'
    ) slot(starts_at)
    where (p_branch_id is null or b.id=p_branch_id)
      and (p_professional_id is null or p.id=p_professional_id)
      and extract(dow from day_row.day_value)::integer=ph.weekday
  ), free_professional as (
    select c.*
    from candidates c
    where c.starts_at>=greatest(p_from,clock_timestamp()) and c.ends_at<=p_to
      and exists(
        select 1 from public.smyl_clinic_hours ch
        where ch.tenant_id=p_tenant_id and ch.branch_id=c.branch_id
          and ch.weekday=extract(dow from c.starts_at at time zone c.timezone)::integer and ch.active
          and (c.starts_at at time zone c.timezone)::time>=ch.starts_at
          and (c.ends_at at time zone c.timezone)::time<=ch.ends_at
      )
      and not exists(
        select 1 from public.smyl_appointments a
        join public.smyl_services old_s on old_s.tenant_id=a.tenant_id and old_s.id=a.service_id
        where a.tenant_id=p_tenant_id and a.professional_id=c.professional_id
          and a.status in ('confirmed','arrived','in_progress')
          and c.starts_at-make_interval(mins=>c.buffer_before_minutes)<a.ends_at+make_interval(mins=>old_s.buffer_after_minutes)
          and c.ends_at+make_interval(mins=>c.buffer_after_minutes)>a.starts_at-make_interval(mins=>old_s.buffer_before_minutes)
      )
      and not exists(
        select 1 from public.smyl_schedule_blocks bl
        where bl.tenant_id=p_tenant_id and bl.active
          and bl.professional_id=c.professional_id
          and c.starts_at-make_interval(mins=>c.buffer_before_minutes)<bl.ends_at
          and c.ends_at+make_interval(mins=>c.buffer_after_minutes)>bl.starts_at
      )
      and not exists(
        select 1 from public.smyl_appointment_requests req
        join public.smyl_services held_s on held_s.tenant_id=req.tenant_id and held_s.id=req.service_id
        where req.tenant_id=p_tenant_id and req.status='pending'
          and req.slot_hold_expires_at>clock_timestamp()
          and req.preferred_professional_id=c.professional_id
          and c.starts_at-make_interval(mins=>c.buffer_before_minutes)<req.requested_end+make_interval(mins=>held_s.buffer_after_minutes)
          and c.ends_at+make_interval(mins=>c.buffer_after_minutes)>req.requested_start-make_interval(mins=>held_s.buffer_before_minutes)
      )
  )
  select c.starts_at,c.ends_at,c.branch_id,c.branch_name,c.timezone,
         c.professional_id,c.professional_name,c.specialty,
         room_choice.id,room_choice.name,
         c.service_id,c.service_name,c.duration_minutes,
         c.buffer_before_minutes,c.buffer_after_minutes
  from free_professional c
  left join lateral (
    select r.id,r.name
    from public.smyl_rooms r
    where r.tenant_id=p_tenant_id and r.branch_id=c.branch_id and r.active
      and not exists(
        select 1 from public.smyl_appointments a
        join public.smyl_services old_s on old_s.tenant_id=a.tenant_id and old_s.id=a.service_id
        where a.tenant_id=p_tenant_id and a.room_id=r.id
          and a.status in ('confirmed','arrived','in_progress')
          and c.starts_at-make_interval(mins=>c.buffer_before_minutes)<a.ends_at+make_interval(mins=>old_s.buffer_after_minutes)
          and c.ends_at+make_interval(mins=>c.buffer_after_minutes)>a.starts_at-make_interval(mins=>old_s.buffer_before_minutes)
      )
      and not exists(
        select 1 from public.smyl_schedule_blocks bl
        where bl.tenant_id=p_tenant_id and bl.active and bl.branch_id=c.branch_id
          and bl.room_id=r.id
          and c.starts_at-make_interval(mins=>c.buffer_before_minutes)<bl.ends_at
          and c.ends_at+make_interval(mins=>c.buffer_after_minutes)>bl.starts_at
      )
      and not exists(
        select 1 from public.smyl_appointment_requests req
        join public.smyl_services held_s on held_s.tenant_id=req.tenant_id and held_s.id=req.service_id
        where req.tenant_id=p_tenant_id and req.status='pending'
          and req.slot_hold_expires_at>clock_timestamp() and req.preferred_room_id=r.id
          and c.starts_at-make_interval(mins=>c.buffer_before_minutes)<req.requested_end+make_interval(mins=>held_s.buffer_after_minutes)
          and c.ends_at+make_interval(mins=>c.buffer_after_minutes)>req.requested_start-make_interval(mins=>held_s.buffer_before_minutes)
      )
    order by r.name,r.id
    limit 1
  ) room_choice on true
  where not exists(
    select 1 from public.smyl_rooms configured
    where configured.tenant_id=p_tenant_id and configured.branch_id=c.branch_id and configured.active
  ) or room_choice.id is not null
  order by c.starts_at,c.professional_name,c.branch_name
  limit v_limit;
end;
$$;
revoke all on function public.smyl_inbox_available_slots_v2(uuid,uuid,uuid,timestamptz,timestamptz,uuid,uuid,integer)
  from public,anon,authenticated;
grant execute on function public.smyl_inbox_available_slots_v2(uuid,uuid,uuid,timestamptz,timestamptz,uuid,uuid,integer)
  to service_role;

commit;
