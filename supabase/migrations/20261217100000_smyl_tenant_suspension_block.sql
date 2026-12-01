-- SMYL · Suspensión administrativa de una clínica = bloqueo TOTAL en el servidor.
--
-- Hay dos casos que hasta hoy compartían `camila_tenants.activo = false` y que a partir de aquí se separan:
--
--   1. SUSPENSIÓN ADMINISTRATIVA (la decide solo el dueño de la plataforma): `activo = false`.
--      Ninguna persona de esa clínica (ni el titular ni el personal) conserva acceso en el servidor: la clínica deja de
--      resolverse (smyl_current_tenant), los permisos y alcances se niegan, las políticas de lectura no devuelven filas y
--      las funciones que usan las Edge Functions con el rol de servicio también la rechazan. Hasta hoy esto solo lo hacía
--      el navegador (app.html cerraba la sesión del titular); en el servidor titular y personal seguían operando.
--      Lo único que sigue visible es la propia fila de camila_tenants (con `activo = false`), para que la app pueda
--      mostrar «clínica suspendida» en vez de un error.
--
--   2. FALTA DE PAGO = vencimiento comercial (`vence_en` en el pasado). NO toca `activo`: el panel sigue disponible para
--      consultar, exportar y renovar, y solo se bloquea el consumo de pago (supabase/functions/_shared/limits.ts). El
--      código de cobro (Openpay / Stripe) deja de escribir `activo`: así un pago nunca deshace una suspensión
--      administrativa y un pago atrasado nunca deja a una clínica sin acceso a su expediente.
--
-- Qué hace esta migración:
--   * Crea smyl_tenant_active(uuid) y smyl_tenant_member_can_read(uuid) (ayudantes security definer).
--   * Vuelve a definir, con el cuerpo vigente MÁS la condición «la clínica está activa», los ayudantes de autorización
--     que usan las políticas RLS y las funciones del panel, y los ayudantes con actor explícito que usan las Edge
--     Functions. No cambia ninguna otra política de tabla: todas llaman a estos ayudantes.
--   * Reemplaza la política de lectura de camila_tenants para que titular y personal activo sigan leyendo SOLO la fila de
--     su propia clínica aunque esté suspendida.
--   * Cierra tres huecos laterales: el personal de una clínica suspendida sigue leyendo su propia fila de camila_usuarios y no
--     puede crear una clínica nueva; camila_tenants no se edita si está suspendida; smyl_case_owner exige clínica activa; las
--     versiones 1 heredadas de smyl_save_clinical_plan / smyl_save_proposal pierden el permiso de ejecución del navegador.
--   * No borra ni reescribe datos. No toca camila_usuarios.activo (eso dispararía la salida del chat y perdería el
--     estado individual de cada persona).
--
-- Aplicar a mano en Supabase → SQL Editor. Es idempotente (create or replace / drop policy if exists).
-- ANTES de aplicarla, revisa qué clínicas están hoy con activo = false (ver docs/HANDOFF.md): las que estén así por falta
-- de pago deben pasar a activo = true con vence_en en el pasado, o quedarán suspendidas por completo.

begin;

-- 1. Ayudantes ------------------------------------------------------------------------------------------------------
create or replace function public.smyl_tenant_active(p_tenant uuid)
returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select exists (select 1 from public.camila_tenants t where t.id = p_tenant and t.activo)
$$;
revoke all on function public.smyl_tenant_active(uuid) from public, anon;
grant execute on function public.smyl_tenant_active(uuid) to authenticated, service_role;

-- ¿Puede esta sesión LEER la fila de su clínica (activa o suspendida)? Titular, o miembro activo de camila_usuarios.
-- security definer para no recursar en las políticas de camila_tenants / camila_usuarios.
create or replace function public.smyl_tenant_member_can_read(p_tenant uuid)
returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select p_tenant is not null and auth.uid() is not null and (
    p_tenant = auth.uid()
    or exists (select 1 from public.camila_usuarios u where u.tenant_id = p_tenant and u.id = auth.uid() and u.activo)
  )
$$;
revoke all on function public.smyl_tenant_member_can_read(uuid) from public, anon;
grant execute on function public.smyl_tenant_member_can_read(uuid) to authenticated;

-- 2. Lectura de camila_tenants: la propia fila siempre, aunque la clínica esté suspendida ----------------------------
drop policy if exists camila_tenants_select_miembros on public.camila_tenants;
drop policy if exists camila_tenants_select_propia on public.camila_tenants;
create policy camila_tenants_select_propia on public.camila_tenants
  for select to authenticated
  using (public.smyl_tenant_member_can_read(id));

-- 3. Autorización con sesión (auth.uid()) -----------------------------------------------------------------------------
-- smyl_current_tenant: original 20261012190000_smyl_clinic_core.sql:212-229
create or replace function public.smyl_current_tenant()
returns uuid
language sql
security definer
stable
set search_path = pg_catalog, public
as $$
  select coalesce(
    (select cu.tenant_id
     from public.camila_usuarios cu
     where cu.id = auth.uid() and cu.activo and public.smyl_tenant_active(cu.tenant_id)
     limit 1),
    (select ct.id
     from public.camila_tenants ct
     where ct.id = auth.uid() and ct.activo
     limit 1)
  );
$$;

-- smyl_has_permission: original 20261118150000_smyl_chat_access_and_private_handoff.sql:227-239
create or replace function public.smyl_has_permission(p_tenant_id uuid,p_permission text) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
  select public.smyl_tenant_active(p_tenant_id) and (case
    when p_permission in ('messages.read','messages.respond') then public.smyl_chat_mode(p_tenant_id,auth.uid()) in ('agent','coordinator')
    when p_permission='messages.manage' then public.smyl_chat_mode(p_tenant_id,auth.uid())='coordinator'
    else exists(select 1 from public.camila_tenants ct where ct.id=p_tenant_id and ct.id=auth.uid() and ct.activo)
      or exists(select 1 from public.camila_usuarios cu
        join public.smyl_member_roles mr on mr.tenant_id=cu.tenant_id and mr.user_id=cu.id
        join public.smyl_roles r on r.tenant_id=mr.tenant_id and r.id=mr.role_id and r.active
        join public.smyl_role_permissions rp on rp.tenant_id=r.tenant_id and rp.role_id=r.id
        where cu.id=auth.uid() and cu.tenant_id=p_tenant_id and cu.activo and rp.permission_key=p_permission)
    end)
$$;
revoke all on function public.smyl_current_tenant() from public, anon;
revoke all on function public.smyl_has_permission(uuid, text) from public, anon;
grant execute on function public.smyl_current_tenant() to authenticated;
grant execute on function public.smyl_has_permission(uuid, text) to authenticated;

-- smyl_tenants_with_permission: original 20261118150000_smyl_chat_access_and_private_handoff.sql:272-278
create or replace function public.smyl_tenants_with_permission(p_permission text) returns setof uuid
language sql stable security definer set search_path=pg_catalog,public as $$
  select t.id from (
    select id from public.camila_tenants where id=auth.uid() and activo
    union select tenant_id from public.camila_usuarios where id=auth.uid() and activo
  ) as t where public.smyl_tenant_active(t.id) and public.smyl_has_permission(t.id,p_permission)
$$;

-- smyl_tenants_with_scope: original 20261106110000_smyl_rls_read_policies_set_based.sql:32-43
create or replace function public.smyl_tenants_with_scope(p_domain text, p_scopes text[])
returns setof uuid
language sql stable security definer
set search_path = pg_catalog, public
as $$
  select c.t from (
    select ct.id as t from public.camila_tenants ct where ct.id = auth.uid()
    union
    select cu.tenant_id from public.camila_usuarios cu where cu.id = auth.uid()
  ) c
  where public.smyl_tenant_active(c.t)
    and public.smyl_effective_scope(c.t, p_domain) = any (p_scopes)
$$;

-- smyl_my_professional_ids: original 20261106110000_smyl_rls_read_policies_set_based.sql:45-50
create or replace function public.smyl_my_professional_ids()
returns table (tenant_id uuid, professional_id uuid)
language sql stable security definer
set search_path = pg_catalog, public
as $$
  select p.tenant_id, p.id from public.smyl_professionals p
  where p.user_id = auth.uid() and p.active and public.smyl_tenant_active(p.tenant_id)
$$;

-- smyl_patient_ids_in_scope: original 20261214100000_smyl_branch_scope_core.sql:153-193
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
          where a.tenant_id = r.t and a.professional_id = v_prof;
      end if;
    end if;
  end loop;
end
$$;

revoke all on function public.smyl_tenants_with_permission(text), public.smyl_tenants_with_scope(text, text[]),
  public.smyl_my_professional_ids(), public.smyl_patient_ids_in_scope(text) from public, anon;
grant execute on function public.smyl_tenants_with_permission(text), public.smyl_tenants_with_scope(text, text[]),
  public.smyl_my_professional_ids(), public.smyl_patient_ids_in_scope(text) to authenticated;

-- smyl_effective_scope: original 20261214100000_smyl_branch_scope_core.sql:35-61
-- Clínica suspendida: devuelve 'own', el valor mínimo que la propia función ya usaba cuando nada coincide; sin
-- profesional vinculado (smyl_current_professional_id también devuelve null) 'own' no da acceso a ningún paciente.
create or replace function public.smyl_effective_scope(p_tenant uuid, p_domain text)
returns text
language plpgsql stable security definer set search_path = pg_catalog, public as $function$
declare v_scope text;
begin
  if p_tenant is null or not public.smyl_tenant_active(p_tenant) then return 'own'; end if;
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

-- smyl_is_global_actor: original 20261214100000_smyl_branch_scope_core.sql:22-30
create or replace function public.smyl_is_global_actor(p_tenant uuid)
returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select p_tenant is not null and public.smyl_tenant_active(p_tenant) and (
       exists (select 1 from public.camila_tenants ct where ct.id = p_tenant and ct.id = auth.uid() and ct.activo)
    or exists (select 1 from public.camila_usuarios u where u.id = auth.uid() and u.tenant_id = p_tenant and u.activo and u.rol = 'dueño')
    or public.smyl_has_permission(p_tenant, 'branches.all')
  )
$$;
revoke all on function public.smyl_is_global_actor(uuid) from public, anon;
grant execute on function public.smyl_is_global_actor(uuid) to authenticated;

-- smyl_is_branch_member: original 20261214100000_smyl_branch_scope_core.sql:93-101
create or replace function public.smyl_is_branch_member(p_tenant uuid, p_branch uuid)
returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select p_branch is not null and public.smyl_tenant_active(p_tenant) and exists (
    select 1 from public.smyl_member_branches mb
    join public.camila_usuarios u on u.tenant_id = mb.tenant_id and u.id = mb.user_id and u.activo
    where mb.tenant_id = p_tenant and mb.branch_id = p_branch and mb.user_id = auth.uid()
  )
$$;
revoke all on function public.smyl_is_branch_member(uuid, uuid) from public, anon;
grant execute on function public.smyl_is_branch_member(uuid, uuid) to authenticated;

-- smyl_patient_in_my_branches: original 20261214100000_smyl_branch_scope_core.sql:106-121
create or replace function public.smyl_patient_in_my_branches(p_tenant uuid, p_patient uuid)
returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select public.smyl_tenant_active(p_tenant) and (
      exists (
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
  )
$$;
revoke all on function public.smyl_patient_in_my_branches(uuid, uuid) from public, anon;
grant execute on function public.smyl_patient_in_my_branches(uuid, uuid) to authenticated;

-- smyl_branch_access: original 20261118140000_smyl_branch_scope.sql:67-83
create or replace function public.smyl_branch_access(p_tenant_id uuid, p_branch_id uuid)
returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select public.smyl_tenant_active(p_tenant_id)
     and exists (
           select 1 from public.smyl_branches b
           where b.tenant_id = p_tenant_id and b.id = p_branch_id and b.active
         )
     and (
           public.smyl_has_permission(p_tenant_id, 'branches.all')
        or exists (
             select 1 from public.smyl_member_branches mb
             join public.camila_usuarios cu on cu.tenant_id = mb.tenant_id and cu.id = mb.user_id
             where mb.tenant_id = p_tenant_id and mb.branch_id = p_branch_id
               and mb.user_id = auth.uid() and cu.activo
           )
         );
$$;
revoke all on function public.smyl_branch_access(uuid, uuid) from public, anon;
grant execute on function public.smyl_branch_access(uuid, uuid) to authenticated;

-- smyl_current_professional_id: original 20261015040000_smyl_role_data_scopes.sql:49-54
create or replace function public.smyl_current_professional_id(p_tenant uuid) returns uuid
language sql stable security definer set search_path = pg_catalog,public
as $$
  select p.id from public.smyl_professionals p
  where p.tenant_id=p_tenant and p.user_id=auth.uid() and p.active and public.smyl_tenant_active(p_tenant) limit 1
$$;

-- smyl_can_access_schedule_row: original 20261015040000_smyl_role_data_scopes.sql:95-103
create or replace function public.smyl_can_access_schedule_row(p_tenant uuid,p_branch uuid,p_professional uuid,p_patient uuid default null) returns boolean
language plpgsql stable security definer set search_path = pg_catalog,public
as $$
declare v_scope text:=public.smyl_effective_scope(p_tenant,'schedule'); v_own uuid:=public.smyl_current_professional_id(p_tenant);
begin
  if not public.smyl_tenant_active(p_tenant) then return false; end if;
  if v_scope='clinic' then return true; end if;
  if v_scope='branches' then return exists(select 1 from public.smyl_member_branches mb where mb.tenant_id=p_tenant and mb.user_id=auth.uid() and mb.branch_id=p_branch); end if;
  if v_scope='care_team' and p_patient is not null and public.smyl_can_access_patient(p_tenant,p_patient,'clinical') then return true; end if;
  return v_own is not null and p_professional=v_own;
end;
$$;

-- camila_es_dueno / camila_es_miembro: originales en camila_team.sql:42-64 (misma semántica + clínica activa)
create or replace function public.camila_es_dueno(p_tenant_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select p_tenant_id = auth.uid() and public.smyl_tenant_active(p_tenant_id);
$$;

create or replace function public.camila_es_miembro(p_tenant_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select public.smyl_tenant_active(p_tenant_id) and (
    p_tenant_id = auth.uid()
    or exists (
      select 1 from public.camila_usuarios
      where tenant_id = p_tenant_id and id = auth.uid() and activo
    )
  );
$$;
revoke execute on function public.camila_es_dueno(uuid) from public;
grant execute on function public.camila_es_dueno(uuid) to authenticated;
revoke execute on function public.camila_es_miembro(uuid) from public;
grant execute on function public.camila_es_miembro(uuid) to authenticated;

-- 4. Actor explícito (Edge Functions con rol de servicio) -------------------------------------------------------------
-- smyl_actor_has_permission_explicit: original 20261014170000_smyl_security_monitoring.sql:58-68
create or replace function public.smyl_actor_has_permission_explicit(p_actor uuid,p_tenant uuid,p_permission text)
returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
  select public.smyl_tenant_active(p_tenant) and (
    exists(select 1 from public.camila_tenants t where t.id=p_tenant and t.id=p_actor and t.activo)
    or exists(
      select 1 from public.camila_usuarios u
      join public.smyl_member_roles mr on mr.tenant_id=u.tenant_id and mr.user_id=u.id
      join public.smyl_roles r on r.tenant_id=mr.tenant_id and r.id=mr.role_id and r.active
      join public.smyl_role_permissions rp on rp.tenant_id=r.tenant_id and rp.role_id=r.id
      where u.id=p_actor and u.tenant_id=p_tenant and u.activo and rp.permission_key=p_permission
    )
  );
$$;
revoke all on function public.smyl_actor_has_permission_explicit(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.smyl_actor_has_permission_explicit(uuid,uuid,text) to service_role;

-- mila_actor_has_permission: original 20261015160000_mila_core_and_consumables.sql:138-168
create or replace function public.mila_actor_has_permission(
  p_tenant_id uuid,
  p_actor_id uuid,
  p_permission text
) returns boolean
language sql
security definer
stable
set search_path = pg_catalog, public
as $$
  select public.smyl_tenant_active(p_tenant_id) and (
    exists (
      select 1 from public.camila_tenants t
      where t.id = p_tenant_id and t.id = p_actor_id and t.activo
    )
    or exists (
      select 1
      from public.camila_usuarios u
      join public.smyl_member_roles mr
        on mr.tenant_id = u.tenant_id and mr.user_id = u.id
      join public.smyl_roles r
        on r.tenant_id = mr.tenant_id and r.id = mr.role_id and r.active
      join public.smyl_role_permissions rp
        on rp.tenant_id = r.tenant_id and rp.role_id = r.id
      where u.id = p_actor_id
        and u.tenant_id = p_tenant_id
        and u.activo
        and rp.permission_key = p_permission
    )
  );
$$;
revoke all on function public.mila_actor_has_permission(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.mila_actor_has_permission(uuid,uuid,text) to service_role;

-- smyl_actor_can_access_patient_explicit: original 20261110120000_smyl_clinical_photo_analysis.sql:298-345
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
  if v_scope='clinic' then return true; end if;
  if v_scope='branches' then
    return exists(select 1 from public.smyl_appointments a
      join public.smyl_member_branches mb
        on mb.tenant_id=a.tenant_id and mb.branch_id=a.branch_id and mb.user_id=p_actor
      where a.tenant_id=p_tenant and a.patient_id=p_patient);
  end if;
  select p.id into v_professional from public.smyl_professionals p
    where p.tenant_id=p_tenant and p.user_id=p_actor and p.active limit 1;
  if v_professional is null then return false; end if;
  return exists(select 1 from public.smyl_patient_care_team ct
      where ct.tenant_id=p_tenant and ct.patient_id=p_patient and ct.professional_id=v_professional
        and ct.active and (ct.ends_at is null or ct.ends_at>now()))
    or exists(select 1 from public.smyl_appointments a
      where a.tenant_id=p_tenant and a.patient_id=p_patient and a.professional_id=v_professional);
end;
$$;

-- Reserva una ejecución antes de llamar al proveedor. Una reserva viva impide
-- el gasto duplicado; una reserva abandonada puede retomarse tras cinco minutos.
revoke all on function public.smyl_actor_can_access_patient_explicit(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.smyl_actor_can_access_patient_explicit(uuid,uuid,uuid,text) to service_role;

-- smyl_inbox_available_slots_v2: original 20261015020000_smyl_schedule_integrity_v2.sql:183-347 (solo se agrega la
-- compuerta «clínica activa», que se niega con el mismo error que un actor sin permiso)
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
        where bl.tenant_id=p_tenant_id and bl.active and bl.branch_id=c.branch_id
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

-- smyl_inbox_create_appointment_request: original 20261015020000_smyl_schedule_integrity_v2.sql:462-509 (misma compuerta)
create or replace function public.smyl_inbox_create_appointment_request(
  p_tenant_id uuid,p_actor_id uuid,p_conversation_id uuid,p_service_id uuid,
  p_branch_id uuid,p_professional_id uuid,p_starts_at timestamptz,p_external_key uuid
) returns uuid
language plpgsql security definer set search_path=pg_catalog,public
as $$
declare
  v_patient_id uuid; v_ends_at timestamptz; v_room_id uuid;
  v_request_id uuid; v_existing uuid;
begin
  if p_external_key is null then raise exception using errcode='22023',message='Falta la clave idempotente.'; end if;
  if not public.smyl_tenant_active(p_tenant_id) or not (
    p_actor_id=p_tenant_id or exists(
      select 1 from public.camila_usuarios u
      join public.smyl_member_roles mr on mr.tenant_id=u.tenant_id and mr.user_id=u.id
      join public.smyl_roles r on r.tenant_id=mr.tenant_id and r.id=mr.role_id and r.active
      join public.smyl_role_permissions rp on rp.tenant_id=r.tenant_id and rp.role_id=r.id
      where u.id=p_actor_id and u.tenant_id=p_tenant_id and u.activo and rp.permission_key='schedule.manage'
    )
  ) then raise exception using errcode='42501',message='No tienes permiso para administrar la agenda.'; end if;
  select id into v_existing from public.smyl_appointment_requests
  where tenant_id=p_tenant_id and source='inbox' and external_request_key=p_external_key::text;
  if v_existing is not null then return v_existing; end if;
  select h.patient_id into v_patient_id from public.camila_lana_handoffs h
  where h.tenant_id=p_tenant_id and h.lana_conversation_id=p_conversation_id;
  if v_patient_id is null then raise exception using errcode='23514',message='Vincula un paciente antes de registrar su elección.'; end if;

  perform pg_advisory_xact_lock(hashtextextended(p_tenant_id::text||':'||p_professional_id::text||':'||p_starts_at::date::text,0));
  select slot.ends_at,slot.room_id into v_ends_at,v_room_id
  from public.smyl_inbox_available_slots_v2(p_tenant_id,p_actor_id,p_service_id,p_starts_at,p_starts_at+interval '1 day',p_branch_id,p_professional_id,30) slot
  where slot.starts_at=p_starts_at and slot.branch_id=p_branch_id and slot.professional_id=p_professional_id
  limit 1;
  if v_ends_at is null then raise exception using errcode='23P01',message='Ese horario ya no está disponible. Consulta la agenda nuevamente.'; end if;
  if v_room_id is not null then perform pg_advisory_xact_lock(hashtextextended(p_tenant_id::text||':'||v_room_id::text||':'||p_starts_at::date::text,0)); end if;
  perform public.smyl_validate_service_appointment_slot(p_tenant_id,null,null,p_service_id,p_branch_id,p_professional_id,v_room_id,p_starts_at,v_ends_at);

  insert into public.smyl_appointment_requests(
    tenant_id,patient_id,service_id,preferred_branch_id,preferred_professional_id,preferred_room_id,
    lana_conversation_id,requested_start,requested_end,slot_hold_expires_at,
    source,external_request_key,patient_message
  ) values(
    p_tenant_id,v_patient_id,p_service_id,p_branch_id,p_professional_id,v_room_id,
    p_conversation_id,p_starts_at,v_ends_at,clock_timestamp()+interval '10 minutes',
    'inbox',p_external_key::text,'Horario elegido en conversación; pendiente de confirmación humana.'
  ) returning id into v_request_id;
  return v_request_id;
end;
$$;
revoke all on function public.smyl_inbox_create_appointment_request(uuid,uuid,uuid,uuid,uuid,uuid,timestamptz,uuid) from public,anon,authenticated;
grant execute on function public.smyl_inbox_create_appointment_request(uuid,uuid,uuid,uuid,uuid,uuid,timestamptz,uuid) to service_role;

-- smyl_inbox_confirm_appointment_request: original 20261117120000_smyl_inbox_confirm_request_order.sql:13-55 (misma compuerta)
create or replace function public.smyl_inbox_confirm_appointment_request(
  p_tenant_id uuid,p_actor_id uuid,p_request_id uuid,p_appointment_id uuid
) returns uuid
language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_req public.smyl_appointment_requests; v_duration integer; v_ends_at timestamptz;
begin
  if p_appointment_id is null then raise exception using errcode='22023',message='Falta la clave idempotente de la cita.'; end if;
  if not public.smyl_tenant_active(p_tenant_id) or not (
    p_actor_id=p_tenant_id or exists(
      select 1 from public.camila_usuarios u
      join public.smyl_member_roles mr on mr.tenant_id=u.tenant_id and mr.user_id=u.id
      join public.smyl_roles r on r.tenant_id=mr.tenant_id and r.id=mr.role_id and r.active
      join public.smyl_role_permissions rp on rp.tenant_id=r.tenant_id and rp.role_id=r.id
      where u.id=p_actor_id and u.tenant_id=p_tenant_id and u.activo and rp.permission_key='schedule.manage'
    )
  ) then raise exception using errcode='42501',message='No tienes permiso para confirmar citas.'; end if;
  if exists(select 1 from public.smyl_appointments a where a.tenant_id=p_tenant_id and a.id=p_appointment_id) then return p_appointment_id; end if;
  select * into v_req from public.smyl_appointment_requests where tenant_id=p_tenant_id and id=p_request_id for update;
  if not found or v_req.status<>'pending' then raise exception using errcode='23514',message='La solicitud ya fue atendida o no existe.'; end if;
  if v_req.patient_id is null or v_req.service_id is null or v_req.preferred_branch_id is null
     or v_req.preferred_professional_id is null or v_req.requested_start is null then
    raise exception using errcode='23514',message='La solicitud no contiene una selección completa.';
  end if;
  select duration_minutes into v_duration from public.smyl_services where tenant_id=p_tenant_id and id=v_req.service_id and active;
  if not found then raise exception using errcode='P0002',message='El servicio ya no está disponible.'; end if;
  v_ends_at:=v_req.requested_start+make_interval(mins=>v_duration);
  perform pg_advisory_xact_lock(hashtextextended(p_tenant_id::text||':'||v_req.preferred_professional_id::text||':'||v_req.requested_start::date::text,0));
  if v_req.preferred_room_id is not null then perform pg_advisory_xact_lock(hashtextextended(p_tenant_id::text||':'||v_req.preferred_room_id::text||':'||v_req.requested_start::date::text,0)); end if;
  perform public.smyl_validate_service_appointment_slot(p_tenant_id,p_appointment_id,p_request_id,v_req.service_id,v_req.preferred_branch_id,v_req.preferred_professional_id,v_req.preferred_room_id,v_req.requested_start,v_ends_at);
  insert into public.smyl_appointments(id,tenant_id,branch_id,patient_id,professional_id,service_id,room_id,starts_at,ends_at,status,source,notes,created_by,updated_by)
  values(p_appointment_id,p_tenant_id,v_req.preferred_branch_id,v_req.patient_id,v_req.preferred_professional_id,v_req.service_id,v_req.preferred_room_id,v_req.requested_start,v_ends_at,'confirmed','inbox','Elección confirmada por el equipo desde Mensajes.',p_actor_id,p_actor_id);
  update public.smyl_appointment_requests set status='accepted',appointment_id=p_appointment_id,decided_by=p_actor_id,decided_at=clock_timestamp()
  where tenant_id=p_tenant_id and id=p_request_id;
  insert into public.smyl_appointment_events(tenant_id,appointment_id,event_type,to_status,actor_id,event_data)
  values(p_tenant_id,p_appointment_id,'request_accepted','confirmed',p_actor_id,jsonb_build_object('request_id',p_request_id,'source','inbox'));
  if v_req.requested_start-interval '24 hours'>clock_timestamp() then
    insert into public.smyl_appointment_reminders(tenant_id,appointment_id,scheduled_for)
    values(p_tenant_id,p_appointment_id,v_req.requested_start-interval '24 hours') on conflict do nothing;
  end if;
  return p_appointment_id;
end;
$$;
revoke all on function public.smyl_inbox_confirm_appointment_request(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.smyl_inbox_confirm_appointment_request(uuid,uuid,uuid,uuid) to service_role;

-- 5. Que el personal de una clínica suspendida NO se confunda con un titular nuevo ------------------------------------
-- app.html decide si eres titular o personal leyendo tu fila de camila_usuarios. Con camila_es_miembro() ya cerrada para
-- clínicas suspendidas, esa lectura devolvía vacío y la app creaba una clínica nueva por la política de inserción.
-- (a) Cualquier persona autenticada puede leer SU PROPIA fila de membresía (activa o no), nunca la de otra persona.
drop policy if exists camila_usuarios_select_propia on public.camila_usuarios;
create policy camila_usuarios_select_propia on public.camila_usuarios
  for select to authenticated
  using (id = (select auth.uid()));

-- (b) Quien ya pertenece a OTRA clínica no puede crear una clínica propia. Se permite la fila de camila_usuarios del
-- propio titular (tenant_id = su id), que es el caso legítimo de quien confirmó su correo y vuelve a entrar.
create or replace function public.smyl_member_of_other_tenant()
returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select exists (
    select 1 from public.camila_usuarios cu
    where cu.id = auth.uid() and cu.tenant_id <> auth.uid()
  )
$$;
revoke all on function public.smyl_member_of_other_tenant() from public, anon;
grant execute on function public.smyl_member_of_other_tenant() to authenticated;

-- camila_tenants_insert_own: original camila_tenants.sql:36-38
drop policy if exists camila_tenants_insert_own on public.camila_tenants;
create policy camila_tenants_insert_own on public.camila_tenants
  for insert to authenticated
  with check (id = (select auth.uid()) and not public.smyl_member_of_other_tenant());

-- camila_tenants_update_own: original camila_tenants.sql:40-43. Una clínica suspendida tampoco se edita desde el navegador.
drop policy if exists camila_tenants_update_own on public.camila_tenants;
create policy camila_tenants_update_own on public.camila_tenants
  for update to authenticated
  using (id = (select auth.uid()) and public.smyl_tenant_active(id))
  with check (id = (select auth.uid()) and public.smyl_tenant_active(id));

-- 6. Módulo de casos: solo para clínicas activas -----------------------------------------------------------------------
-- smyl_case_owner: original 20260930000000_smyl_patient_cases.sql:26-31 (única definición)
create or replace function public.smyl_case_owner() returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null
    and exists (select 1 from auth.users u where u.id=auth.uid() and u.is_anonymous=false)
    and exists (select 1 from public.smyl_case_activation a where a.tenant_id=auth.uid() and a.enabled)
    and public.smyl_tenant_active(auth.uid());
$$;
revoke all on function public.smyl_case_owner() from public,anon;
grant execute on function public.smyl_case_owner() to authenticated;

-- 7. Versiones 1 heredadas de guardar plan / cotización -------------------------------------------------------------
-- Ningún cliente ni Edge Function las llama (el cliente usa v2/v3/v4); su acceso solo se verifica por tenant_id =
-- auth.uid(), sin mirar si la clínica está activa. Se retira el permiso de ejecución al navegador (la función y los datos
-- no se tocan). Solo si existen en esta base.
do $$
begin
  if to_regprocedure('public.smyl_save_clinical_plan(uuid,uuid,integer,jsonb,boolean)') is not null then
    revoke all on function public.smyl_save_clinical_plan(uuid,uuid,integer,jsonb,boolean) from public, anon, authenticated;
  end if;
  if to_regprocedure('public.smyl_save_proposal(uuid,uuid,uuid,integer,integer,jsonb,boolean)') is not null then
    revoke all on function public.smyl_save_proposal(uuid,uuid,uuid,integer,integer,jsonb,boolean) from public, anon, authenticated;
  end if;
end $$;

commit;
