-- SMYL · Separación por sucursal · Fase 2B: ayudas con ACTOR EXPLÍCITO para las funciones edge.
--
-- Las funciones edge usan la llave de servicio: `auth.uid()` es nulo y las ayudas de la Fase 1/2A
-- (smyl_actor_in_branch, smyl_can_access_patient…) no sirven ahí. Aquí van sus equivalentes con el actor como
-- parámetro, ejecutables solo por service_role, y se alinea `smyl_actor_can_access_patient_explicit` con la regla
-- de la Fase 1: «Toda la clínica» sin `branches.all` se degrada a «Sucursales asignadas».
--  1. smyl_actor_is_global_explicit(actor, tenant)
--  2. smyl_actor_branch_ids_explicit(actor, tenant)  → sucursales del actor (asignadas o del profesional ligado)
--  3. smyl_actor_in_branch_explicit(actor, tenant, branch)
--  4. smyl_actor_patient_in_branches_explicit(actor, tenant, patient) → registrado, compartido o con cita en sus sucursales
--  5. smyl_actor_can_access_patient_explicit: degrada `clinic` y usa (4) en `branches`.
--  6. smyl_lana_patient_candidates(…, p_actor): con actor, solo candidatos que ese actor puede ver.
--  7. camila_confirmar_lana_handoff: el paciente creado desde un chat nace con sucursal (la del chat, la principal del actor o,
--     como último recurso, la predeterminada de la clínica).
-- ORDEN DE DESPLIEGUE: primero esta migración y después las funciones edge (las funciones nuevas llaman a estas ayudas).
-- Aditiva e idempotente. No reclasifica datos.

begin;

create or replace function public.smyl_actor_is_global_explicit(p_actor uuid, p_tenant uuid)
returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select p_actor is not null and p_tenant is not null and public.smyl_tenant_active(p_tenant) and (
       exists (select 1 from public.camila_tenants t where t.id = p_tenant and t.id = p_actor and t.activo)
    or exists (select 1 from public.camila_usuarios u where u.id = p_actor and u.tenant_id = p_tenant and u.activo and u.rol = 'dueño')
    or (exists (select 1 from public.camila_usuarios u where u.id = p_actor and u.tenant_id = p_tenant and u.activo)
        and public.smyl_actor_has_permission_explicit(p_actor, p_tenant, 'branches.all'))
  )
$$;

create or replace function public.smyl_actor_branch_ids_explicit(p_actor uuid, p_tenant uuid)
returns setof uuid
language sql stable security definer set search_path = pg_catalog, public as $$
  select mb.branch_id
    from public.smyl_member_branches mb
    join public.camila_usuarios u on u.tenant_id = mb.tenant_id and u.id = mb.user_id and u.activo
   where mb.tenant_id = p_tenant and mb.user_id = p_actor and public.smyl_tenant_active(p_tenant)
  union
  select pb.branch_id
    from public.smyl_professional_branches pb
    join public.smyl_professionals p on p.tenant_id = pb.tenant_id and p.id = pb.professional_id and p.user_id = p_actor and p.active
    join public.camila_usuarios u on u.tenant_id = p.tenant_id and u.id = p.user_id and u.activo
   where pb.tenant_id = p_tenant and public.smyl_tenant_active(p_tenant)
$$;

create or replace function public.smyl_actor_in_branch_explicit(p_actor uuid, p_tenant uuid, p_branch uuid)
returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  select p_actor is not null and p_tenant is not null and p_branch is not null and (
       public.smyl_actor_is_global_explicit(p_actor, p_tenant)
    or exists (select 1 from public.smyl_actor_branch_ids_explicit(p_actor, p_tenant) b(id) where b.id = p_branch)
  )
$$;

create or replace function public.smyl_actor_patient_in_branches_explicit(p_actor uuid, p_tenant uuid, p_patient uuid)
returns boolean
language sql stable security definer set search_path = pg_catalog, public as $$
  -- Igual que smyl_patient_in_my_branches (la RLS): solo cuentan las sucursales ASIGNADAS a la persona.
  with mine as (
    select mb.branch_id from public.smyl_member_branches mb
      join public.camila_usuarios u on u.tenant_id = mb.tenant_id and u.id = mb.user_id and u.activo
     where mb.tenant_id = p_tenant and mb.user_id = p_actor
  )
  select p_actor is not null and p_tenant is not null and p_patient is not null and public.smyl_tenant_active(p_tenant) and (
       exists (select 1 from public.camila_pacientes p join mine on mine.branch_id = p.branch_id
               where p.tenant_id = p_tenant and p.id = p_patient)
    or exists (select 1 from public.smyl_patient_branch_shares s join mine on mine.branch_id = s.branch_id
               where s.tenant_id = p_tenant and s.patient_id = p_patient and s.revoked_at is null)
    or exists (select 1 from public.smyl_appointments a join mine on mine.branch_id = a.branch_id
               where a.tenant_id = p_tenant and a.patient_id = p_patient)
  )
$$;

revoke all on function public.smyl_actor_is_global_explicit(uuid, uuid) from public, anon, authenticated;
revoke all on function public.smyl_actor_branch_ids_explicit(uuid, uuid) from public, anon, authenticated;
revoke all on function public.smyl_actor_in_branch_explicit(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.smyl_actor_patient_in_branches_explicit(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.smyl_actor_is_global_explicit(uuid, uuid) to service_role;
grant execute on function public.smyl_actor_branch_ids_explicit(uuid, uuid) to service_role;
grant execute on function public.smyl_actor_in_branch_explicit(uuid, uuid, uuid) to service_role;
grant execute on function public.smyl_actor_patient_in_branches_explicit(uuid, uuid, uuid) to service_role;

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
      where a.tenant_id=p_tenant and a.patient_id=p_patient and a.professional_id=v_professional);
end;
$$;

-- Candidatos para vincular un chat: con actor, solo pacientes que esa persona puede ver (antes devolvía nombre, correo
-- y teléfono de cualquier sucursal). Sin actor (vinculación automática del sistema) se comporta como antes.
do $cand$
begin
  if to_regprocedure('public.smyl_lana_patient_candidates(uuid,text,text)') is not null then
    drop function public.smyl_lana_patient_candidates(uuid, text, text);
  end if;
end
$cand$;

create or replace function public.smyl_lana_patient_candidates(
  p_tenant_id uuid,
  p_email text default '',
  p_telefono text default '',
  p_actor uuid default null
)
returns table (id uuid, name text, email text, phone text)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  with identity as (
    select
      lower(trim(coalesce(p_email, ''))) as email_key,
      public.smyl_normalize_contact_phone(p_telefono) as phone_key
  )
  select
    p.id,
    trim(concat_ws(' ', p.nombre, p.apellido)) as name,
    p.email,
    p.telefono as phone
  from public.camila_pacientes p
  cross join identity i
  where p.tenant_id = p_tenant_id
    and (
      (i.email_key <> '' and lower(trim(coalesce(p.email, ''))) = i.email_key)
      or (i.phone_key <> '' and public.smyl_normalize_contact_phone(p.telefono) = i.phone_key)
    )
    and (p_actor is null or public.smyl_actor_can_access_patient_explicit(p_actor, p_tenant_id, p.id, 'patients'))
  order by p.updated_at desc, p.id
  limit 6
$$;

revoke all on function public.smyl_lana_patient_candidates(uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.smyl_lana_patient_candidates(uuid, text, text, uuid) to service_role;

-- El paciente que se crea desde un chat nace en la sucursal del chat (o la principal de quien lo confirma).
create or replace function public.camila_confirmar_lana_handoff(
  p_tenant_id uuid,
  p_actor_id uuid,
  p_lana_conversation_id uuid,
  p_lana_channel text,
  p_nombre text,
  p_email text default '',
  p_telefono text default '',
  p_patient_id uuid default null
)
returns table (patient_id uuid, case_id uuid, reused_patient boolean, existing_link boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_link public.camila_lana_handoffs%rowtype;
  v_patient_id uuid;
  v_case_id uuid;
  v_name text := left(trim(coalesce(p_nombre, '')), 150);
  v_email text := left(lower(trim(coalesce(p_email, ''))), 254);
  v_phone text := left(trim(coalesce(p_telefono, '')), 60);
  v_reused boolean := false;
  v_branch uuid;
begin
  if p_lana_channel not in ('whatsapp', 'messenger', 'instagram') then
    raise exception 'INVALID_LANA_CHANNEL';
  end if;
  if not public.smyl_actor_has_permission_explicit(p_actor_id, p_tenant_id, 'patients.manage') then
    raise exception 'PATIENT_LINK_ACCESS_DENIED' using errcode = '42501';
  end if;
  if v_name = '' then v_name := 'Paciente de redes sociales'; end if;

  perform pg_advisory_xact_lock(hashtextextended(
    'smyl-lana-conversation:' || p_tenant_id::text || ':' || p_lana_conversation_id::text, 0
  ));

  select * into v_link
  from public.camila_lana_handoffs h
  where h.tenant_id = p_tenant_id
    and h.lana_conversation_id = p_lana_conversation_id
  for update;

  if found then
    if v_link.case_id is null then
      insert into public.camila_casos (
        tenant_id, nombre_paciente, telefono, email, notas_doctor, es_prospecto
      )
      select
        p_tenant_id::text,
        trim(concat_ws(' ', p.nombre, p.apellido)),
        p.telefono,
        p.email,
        'Caso iniciado por una acción explícita desde el chat. El historial de mensajes no se copió.',
        true
      from public.camila_pacientes p
      where p.tenant_id = p_tenant_id and p.id = v_link.patient_id
      returning id into v_case_id;

      update public.camila_lana_handoffs
      set case_id = v_case_id, link_kind = 'confirmed', updated_at = now()
      where id = v_link.id;
      v_link.case_id := v_case_id;
    end if;
    return query select v_link.patient_id, v_link.case_id, true, true;
    return;
  end if;

  if p_patient_id is not null then
    select p.id into v_patient_id
    from public.camila_pacientes p
    where p.tenant_id = p_tenant_id and p.id = p_patient_id;
    if v_patient_id is null then raise exception 'PATIENT_NOT_IN_TENANT'; end if;
    v_reused := true;
  else
    -- Sucursal de registro: la del chat si ya tiene una; si no, la principal de quien lo confirma. Sin esto el paciente
    -- nacía sin sucursal y quien lo registró dejaba de verlo (la función corre con llave de servicio: el trigger no actúa).
    select coalesce(
      (select cb.branch_id from public.smyl_conversation_branches cb
         join public.smyl_branches cbb on cbb.tenant_id = cb.tenant_id and cbb.id = cb.branch_id and cbb.active
        where cb.tenant_id = p_tenant_id and cb.conversation_id = p_lana_conversation_id),
      (select mb.branch_id from public.smyl_member_branches mb
         join public.smyl_branches b on b.tenant_id = mb.tenant_id and b.id = mb.branch_id and b.active
        where mb.tenant_id = p_tenant_id and mb.user_id = p_actor_id
        order by mb.is_primary desc, b.is_default desc, b.created_at, b.id limit 1),
      (select b.id from public.smyl_branches b
        where b.tenant_id = p_tenant_id and b.active order by b.is_default desc, b.created_at, b.id limit 1)
    ) into v_branch;
    insert into public.camila_pacientes (tenant_id, nombre, apellido, email, telefono, notas, branch_id)
    values (
      p_tenant_id, v_name, '', v_email, v_phone,
      'Paciente creado después de una confirmación explícita desde el chat.', v_branch
    )
    returning id into v_patient_id;
  end if;

  insert into public.camila_casos (
    tenant_id, nombre_paciente, telefono, email, notas_doctor, es_prospecto
  )
  select
    p_tenant_id::text,
    trim(concat_ws(' ', p.nombre, p.apellido)),
    p.telefono,
    p.email,
    'Caso iniciado por una acción explícita desde el chat. El historial de mensajes no se copió.',
    true
  from public.camila_pacientes p
  where p.tenant_id = p_tenant_id and p.id = v_patient_id
  returning id into v_case_id;

  insert into public.camila_lana_handoffs (
    tenant_id, lana_conversation_id, lana_channel, patient_id, case_id, created_by, link_kind
  ) values (
    p_tenant_id, p_lana_conversation_id, p_lana_channel,
    v_patient_id, v_case_id, p_actor_id, 'confirmed'
  );

  return query select v_patient_id, v_case_id, v_reused, false;
end;
$$;

revoke all on function public.camila_confirmar_lana_handoff(uuid, uuid, uuid, text, text, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.camila_confirmar_lana_handoff(uuid, uuid, uuid, text, text, text, text, uuid)
  to service_role;

commit;
