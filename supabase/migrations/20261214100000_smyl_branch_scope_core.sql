-- SMYL · Separación por sucursal — Fase 1: modelo y punto central (aditiva; no reclasifica datos existentes).
--
-- Regla de negocio: cada sucursal ve y opera solo lo suyo. Solo quien es dueño de la cuenta o tiene `branches.all`
-- («Todas las sucursales») ve y opera todas.
--
--  1. smyl_is_global_actor(): dueño o `branches.all`.
--  2. smyl_effective_scope(): el alcance «clinic» (Toda la clínica) deja de ignorar la sucursal. Quien no es global y tiene
--     «clinic» pasa a «branches» (solo sus sucursales asignadas). Todas las políticas y funciones que usan este alcance
--     (pacientes, agenda, finanzas, clínico, mensajes) heredan el cambio sin tocarlas.
--  3. Un paciente pertenece a una sucursal de registro (camila_pacientes.branch_id) y puede COMPARTIRSE con otras
--     (smyl_patient_branch_shares). En el alcance «branches» un paciente es visible si se registró en tu sucursal, si está
--     compartido con ella o si ya tiene una cita en ella (criterio anterior, se conserva).
--  4. Al crear un paciente, la sucursal se completa con la del actor y se valida que tenga acceso a ella.
--  5. Asignar personas o profesionales a sucursales exige acceso a esa sucursal (antes: cualquier `clinic.manage` en cualquiera).
--
-- Efecto esperado al aplicarla: Recepción, Finanzas y similares sin `branches.all` dejan de ver las demás sucursales.
-- Las cuentas con una sola sucursal no cambian. Los pacientes sin sucursal y sin citas quedan visibles solo para quien
-- tiene `branches.all` hasta que se les asigne (Fase 5).
begin;

-- 1. Perfil global ------------------------------------------------------------------------------------------------------
create or replace function public.smyl_is_global_actor(p_tenant uuid)
returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select p_tenant is not null and (
       exists (select 1 from public.camila_tenants ct where ct.id = p_tenant and ct.id = auth.uid() and ct.activo)
    or exists (select 1 from public.camila_usuarios u where u.id = auth.uid() and u.tenant_id = p_tenant and u.activo and u.rol = 'dueño')
    or public.smyl_has_permission(p_tenant, 'branches.all')
  )
$$;
revoke all on function public.smyl_is_global_actor(uuid) from public, anon;
grant execute on function public.smyl_is_global_actor(uuid) to authenticated;

-- 2. Alcance efectivo: «clinic» solo para el perfil global -------------------------------------------------------------
create or replace function public.smyl_effective_scope(p_tenant uuid, p_domain text)
returns text
language plpgsql stable security definer set search_path = pg_catalog, public as $function$
declare v_scope text;
begin
  if p_tenant is not null and p_tenant = auth.uid() and exists (
    select 1 from public.camila_tenants ct where ct.id = p_tenant and ct.activo
  ) then
    return 'clinic';
  end if;
  if exists(select 1 from public.camila_usuarios u where u.id=auth.uid() and u.tenant_id=p_tenant and u.activo and u.rol='dueño') then
    return 'clinic';
  end if;
  select rs.scope into v_scope
  from public.smyl_member_roles mr
  join public.smyl_roles r on r.tenant_id=mr.tenant_id and r.id=mr.role_id and r.active
  left join public.smyl_role_scopes rs on rs.tenant_id=r.tenant_id and rs.role_id=r.id and rs.domain=p_domain
  where mr.tenant_id=p_tenant and mr.user_id=auth.uid()
  order by public.smyl_scope_rank(coalesce(rs.scope,'own')) desc limit 1;
  v_scope := coalesce(v_scope, 'own');
  -- «Toda la clínica» solo para quien puede ver todas las sucursales; el resto queda limitado a las suyas.
  if v_scope = 'clinic' and not public.smyl_has_permission(p_tenant, 'branches.all') then
    v_scope := 'branches';
  end if;
  return v_scope;
end;
$function$;

-- 3. Pacientes compartidos entre sucursales ----------------------------------------------------------------------------
create table if not exists public.smyl_patient_branch_shares (
  tenant_id uuid not null references public.camila_tenants(id) on delete cascade,
  patient_id uuid not null,
  branch_id uuid not null,
  shared_by uuid references auth.users(id) on delete set null,
  shared_at timestamptz not null default now(),
  reason text not null default '' check (char_length(reason) <= 300),
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete set null,
  primary key (tenant_id, patient_id, branch_id),
  foreign key (tenant_id, patient_id) references public.camila_pacientes(tenant_id, id) on delete cascade,
  foreign key (tenant_id, branch_id) references public.smyl_branches(tenant_id, id) on delete cascade
);
create index if not exists smyl_patient_branch_shares_branch_idx
  on public.smyl_patient_branch_shares (tenant_id, branch_id) where revoked_at is null;

alter table public.smyl_patient_branch_shares enable row level security;
drop policy if exists smyl_patient_branch_shares_read on public.smyl_patient_branch_shares;
create policy smyl_patient_branch_shares_read on public.smyl_patient_branch_shares for select to authenticated
  using (public.smyl_is_global_actor(tenant_id) or public.smyl_branch_access(tenant_id, branch_id)
         or public.smyl_can_access_patient(tenant_id, patient_id, 'patients'));
revoke all on table public.smyl_patient_branch_shares from public, anon, authenticated;
grant select on table public.smyl_patient_branch_shares to authenticated;

drop trigger if exists smyl_patient_branch_shares_audit on public.smyl_patient_branch_shares;
create trigger smyl_patient_branch_shares_audit after insert or update or delete on public.smyl_patient_branch_shares
  for each row execute function public.smyl_audit_row();

-- ¿Pertenezco a esta sucursal? (sin atajo de perfil global; para reglas de «sucursal dueña»)
create or replace function public.smyl_is_branch_member(p_tenant uuid, p_branch uuid)
returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select p_branch is not null and exists (
    select 1 from public.smyl_member_branches mb
    join public.camila_usuarios u on u.tenant_id = mb.tenant_id and u.id = mb.user_id and u.activo
    where mb.tenant_id = p_tenant and mb.branch_id = p_branch and mb.user_id = auth.uid()
  )
$$;
revoke all on function public.smyl_is_branch_member(uuid, uuid) from public, anon;
grant execute on function public.smyl_is_branch_member(uuid, uuid) to authenticated;

-- Pacientes visibles con alcance «branches»: registrados en mi sucursal, compartidos con ella o con cita en ella.
create or replace function public.smyl_patient_in_my_branches(p_tenant uuid, p_patient uuid)
returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select exists (
      select 1 from public.camila_pacientes p
      join public.smyl_member_branches mb on mb.tenant_id = p.tenant_id and mb.branch_id = p.branch_id and mb.user_id = auth.uid()
      where p.tenant_id = p_tenant and p.id = p_patient)
    or exists (
      select 1 from public.smyl_patient_branch_shares s
      join public.smyl_member_branches mb on mb.tenant_id = s.tenant_id and mb.branch_id = s.branch_id and mb.user_id = auth.uid()
      where s.tenant_id = p_tenant and s.patient_id = p_patient and s.revoked_at is null)
    or exists (
      select 1 from public.smyl_appointments a
      join public.smyl_member_branches mb on mb.tenant_id = a.tenant_id and mb.branch_id = a.branch_id and mb.user_id = auth.uid()
      where a.tenant_id = p_tenant and a.patient_id = p_patient)
$$;
revoke all on function public.smyl_patient_in_my_branches(uuid, uuid) from public, anon;
grant execute on function public.smyl_patient_in_my_branches(uuid, uuid) to authenticated;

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
    or exists(select 1 from public.smyl_appointments a where a.tenant_id=p_tenant and a.patient_id=p_patient and a.professional_id=v_professional);
end;
$$;

create or replace function public.smyl_can_access_finance_patient(p_tenant uuid,p_patient uuid,p_branch uuid default null) returns boolean
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v_scope text:=public.smyl_effective_scope(p_tenant,'finance');
begin
  if p_tenant is null or p_patient is null then return false; end if;
  if v_scope='clinic' then return true; end if;
  if v_scope='branches' then
    if p_branch is not null and public.smyl_can_access_finance_branch(p_tenant,p_branch) then return true; end if;
    return public.smyl_patient_in_my_branches(p_tenant,p_patient);
  end if;
  return public.smyl_can_access_patient(p_tenant,p_patient,'finance');
end $$;

-- La política de lectura de pacientes usa este conjunto cuando el alcance no es «clinic».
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
          where a.tenant_id = r.t and a.professional_id = v_prof;
      end if;
    end if;
  end loop;
end
$$;

-- RPC: compartir, dejar de compartir y trasladar --------------------------------------------------------------------------
create or replace function public.smyl_share_patient_with_branch(p_patient_id uuid, p_branch_id uuid, p_reason text default '')
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_tenant uuid := public.smyl_current_tenant(); v_home uuid;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'patients.manage') then
    raise exception using errcode='42501', message='No tienes permiso para compartir pacientes.';
  end if;
  select branch_id into v_home from public.camila_pacientes where tenant_id = v_tenant and id = p_patient_id;
  if not found then raise exception using errcode='P0002', message='El paciente no existe.'; end if;
  if not (public.smyl_is_global_actor(v_tenant) or (v_home is not null and public.smyl_is_branch_member(v_tenant, v_home))) then
    raise exception using errcode='42501', message='Solo la sucursal de registro del paciente o el perfil «Todas las sucursales» puede compartirlo.';
  end if;
  if not exists (select 1 from public.smyl_branches where tenant_id = v_tenant and id = p_branch_id and active) then
    raise exception using errcode='P0002', message='La sucursal no existe o está inactiva.';
  end if;
  if v_home is not distinct from p_branch_id then
    raise exception using errcode='22023', message='El paciente ya pertenece a esa sucursal.';
  end if;
  insert into public.smyl_patient_branch_shares (tenant_id, patient_id, branch_id, shared_by, reason)
  values (v_tenant, p_patient_id, p_branch_id, auth.uid(), left(btrim(coalesce(p_reason, '')), 300))
  on conflict (tenant_id, patient_id, branch_id) do update
    set shared_by = auth.uid(), shared_at = now(), reason = excluded.reason, revoked_at = null, revoked_by = null;
  return jsonb_build_object('ok', true, 'patient_id', p_patient_id, 'branch_id', p_branch_id);
end $$;

create or replace function public.smyl_unshare_patient_branch(p_patient_id uuid, p_branch_id uuid)
returns boolean
language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_tenant uuid := public.smyl_current_tenant(); v_home uuid; v_n integer;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'patients.manage') then
    raise exception using errcode='42501', message='No tienes permiso para cambiar los pacientes compartidos.';
  end if;
  select branch_id into v_home from public.camila_pacientes where tenant_id = v_tenant and id = p_patient_id;
  if not found then raise exception using errcode='P0002', message='El paciente no existe.'; end if;
  if not (public.smyl_is_global_actor(v_tenant) or public.smyl_is_branch_member(v_tenant, v_home) or public.smyl_is_branch_member(v_tenant, p_branch_id)) then
    raise exception using errcode='42501', message='No puedes cambiar este acceso compartido.';
  end if;
  update public.smyl_patient_branch_shares set revoked_at = now(), revoked_by = auth.uid()
   where tenant_id = v_tenant and patient_id = p_patient_id and branch_id = p_branch_id and revoked_at is null;
  get diagnostics v_n = row_count;
  return v_n > 0;
end $$;

create or replace function public.smyl_transfer_patient_branch(p_patient_id uuid, p_to_branch uuid, p_reason text default '')
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_tenant uuid := public.smyl_current_tenant(); v_from uuid;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'patients.manage') then
    raise exception using errcode='42501', message='No tienes permiso para trasladar pacientes.';
  end if;
  select branch_id into v_from from public.camila_pacientes where tenant_id = v_tenant and id = p_patient_id;
  if not found then raise exception using errcode='P0002', message='El paciente no existe.'; end if;
  if not exists (select 1 from public.smyl_branches where tenant_id = v_tenant and id = p_to_branch and active) then
    raise exception using errcode='P0002', message='La sucursal de destino no existe o está inactiva.';
  end if;
  if v_from is not distinct from p_to_branch then
    raise exception using errcode='22023', message='El paciente ya pertenece a esa sucursal.';
  end if;
  if not (public.smyl_is_global_actor(v_tenant) or (public.smyl_is_branch_member(v_tenant, v_from) and public.smyl_is_branch_member(v_tenant, p_to_branch))) then
    raise exception using errcode='42501', message='Para trasladar un paciente necesitas acceso a la sucursal de origen y a la de destino.';
  end if;
  update public.camila_pacientes set branch_id = p_to_branch, updated_at = now() where tenant_id = v_tenant and id = p_patient_id;
  insert into public.smyl_patient_branch_shares (tenant_id, patient_id, branch_id, shared_by, reason, revoked_at, revoked_by)
  select v_tenant, p_patient_id, v_from, auth.uid(), left('Traslado: ' || btrim(coalesce(p_reason, '')), 300), now(), auth.uid()
   where v_from is not null
  on conflict (tenant_id, patient_id, branch_id) do update set revoked_at = now(), revoked_by = auth.uid();
  update public.smyl_patient_branch_shares set revoked_at = now(), revoked_by = auth.uid()
   where tenant_id = v_tenant and patient_id = p_patient_id and branch_id = p_to_branch and revoked_at is null;
  return jsonb_build_object('ok', true, 'patient_id', p_patient_id, 'from', v_from, 'to', p_to_branch);
end $$;

revoke all on function public.smyl_share_patient_with_branch(uuid, uuid, text), public.smyl_unshare_patient_branch(uuid, uuid),
  public.smyl_transfer_patient_branch(uuid, uuid, text) from public, anon;
grant execute on function public.smyl_share_patient_with_branch(uuid, uuid, text), public.smyl_unshare_patient_branch(uuid, uuid),
  public.smyl_transfer_patient_branch(uuid, uuid, text) to authenticated;

-- 4. Sucursal de registro del paciente ----------------------------------------------------------------------------------
-- Alta: si no se indica, se usa la sucursal del actor (la principal o la única). Quien no es global solo puede registrar en
-- sucursales a las que pertenece. Cambiar de sucursal exige acceso a la de origen y a la de destino (o ser global).
-- El servicio (service_role) y las sesiones sin usuario no se alteran.
create or replace function public.smyl_patient_branch_guard()
returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_default uuid;
begin
  if auth.uid() is null or auth.role() = 'service_role' then return new; end if;
  if public.smyl_is_global_actor(new.tenant_id) then return new; end if;
  if tg_op = 'INSERT' then
    if new.branch_id is null then
      select mb.branch_id into v_default
      from public.smyl_member_branches mb join public.smyl_branches b on b.tenant_id = mb.tenant_id and b.id = mb.branch_id and b.active
      where mb.tenant_id = new.tenant_id and mb.user_id = auth.uid()
      order by mb.is_primary desc, b.is_default desc, b.created_at, b.id limit 1;
      new.branch_id := v_default;
    elsif not public.smyl_is_branch_member(new.tenant_id, new.branch_id) then
      raise exception using errcode='42501', message='No puedes registrar pacientes en una sucursal a la que no perteneces.';
    end if;
  elsif new.branch_id is distinct from old.branch_id then
    if not (public.smyl_is_branch_member(new.tenant_id, old.branch_id) and public.smyl_is_branch_member(new.tenant_id, new.branch_id)) then
      raise exception using errcode='42501', message='Para cambiar la sucursal del paciente necesitas acceso a la de origen y a la de destino.';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.smyl_patient_branch_guard() from public, anon, authenticated;
drop trigger if exists smyl_patient_branch_guard on public.camila_pacientes;
create trigger smyl_patient_branch_guard before insert or update of branch_id on public.camila_pacientes
  for each row execute function public.smyl_patient_branch_guard();

-- 5. Asignar personas y profesionales a sucursales ---------------------------------------------------------------------
-- Antes cualquier `clinic.manage` podía asignar a cualquiera a cualquier sucursal (o autoasignarse). Ahora hace falta
-- además acceso a la sucursal en cuestión (el perfil global lo tiene en todas).
drop policy if exists smyl_member_branches_insert on public.smyl_member_branches;
create policy smyl_member_branches_insert on public.smyl_member_branches for insert to authenticated
  with check (public.smyl_has_permission(tenant_id, 'clinic.manage') and public.smyl_branch_access(tenant_id, branch_id));
drop policy if exists smyl_member_branches_update on public.smyl_member_branches;
create policy smyl_member_branches_update on public.smyl_member_branches for update to authenticated
  using (public.smyl_has_permission(tenant_id, 'clinic.manage') and public.smyl_branch_access(tenant_id, branch_id))
  with check (public.smyl_has_permission(tenant_id, 'clinic.manage') and public.smyl_branch_access(tenant_id, branch_id));
drop policy if exists smyl_member_branches_delete on public.smyl_member_branches;
create policy smyl_member_branches_delete on public.smyl_member_branches for delete to authenticated
  using (public.smyl_has_permission(tenant_id, 'clinic.manage') and public.smyl_branch_access(tenant_id, branch_id));

drop policy if exists smyl_professional_branches_insert on public.smyl_professional_branches;
create policy smyl_professional_branches_insert on public.smyl_professional_branches for insert to authenticated
  with check (public.smyl_has_permission(tenant_id, 'clinic.manage') and public.smyl_branch_access(tenant_id, branch_id));
drop policy if exists smyl_professional_branches_delete on public.smyl_professional_branches;
create policy smyl_professional_branches_delete on public.smyl_professional_branches for delete to authenticated
  using (public.smyl_has_permission(tenant_id, 'clinic.manage') and public.smyl_branch_access(tenant_id, branch_id));

commit;
