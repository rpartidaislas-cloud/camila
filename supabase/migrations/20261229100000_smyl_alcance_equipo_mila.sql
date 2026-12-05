-- SMYL · Alcance dentro de la clínica (auditoría de seguridad, oleada «alcance»): equipo tratante, altas de personal y MILA.
--
--  1. N1 (CR-03): `smyl_bootstrap_clinic` re-otorgaba el rol Recepción y la sucursal principal a TODO el personal activo cada vez que
--     se invitaba a alguien. Ahora solo siembra a la persona nueva (parámetro `p_only_user`), y, al sembrar a toda la clínica
--     (alta de la clínica), solo a quien no tiene ningún rol / ninguna sucursal. El propietario conserva su rol de siempre.
--  2. CR-02: `smyl_assign_patient_professional` ya no permite a cualquiera con `patients.manage`/`team.manage` asignarse (ni asignar a
--     otro) a un paciente al que no tiene acceso: exige acceso al paciente, prohíbe la autoasignación (salvo perfil global) y exige que
--     la persona asignada comparta sucursal con quien asigna. Cada alta/cambio/baja en el equipo tratante queda en la bitácora.
--  3. CR-01: las seis tablas de MILA se leían con solo `clinical.read`. Ahora además exigen ser el autor de la sesión, tener acceso
--     al paciente (`smyl_can_access_patient`) o ser perfil global. Las tablas hijas heredan la regla de su sesión.
--
-- Aditiva e idempotente. No toca datos. Efecto esperado: un doctor con alcance «solo mis pacientes» deja de leer dictados y notas
-- de MILA de pacientes/sesiones ajenos; quien ya veía solo lo suyo no nota cambios. Ninguna pantalla lee las tablas de MILA directo.
begin;

-- 1. N1: sembrar solo a quien corresponde ---------------------------------------------------------------------------------
drop function if exists public.smyl_bootstrap_clinic(uuid);
create or replace function public.smyl_bootstrap_clinic(p_tenant_id uuid, p_only_user uuid default null)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_default_branch uuid;
begin
  insert into public.smyl_roles (tenant_id, code, name, description, system_role)
  values
    (p_tenant_id, 'propietario', 'Propietario', 'Control total de la clínica.', true),
    (p_tenant_id, 'administrador', 'Administrador', 'Operación general sin gestión de suscripción.', true),
    (p_tenant_id, 'odontologo', 'Odontólogo', 'Atención clínica, pacientes y agenda.', true),
    (p_tenant_id, 'recepcion', 'Recepción', 'Pacientes, agenda y mensajes.', true),
    (p_tenant_id, 'asistente', 'Asistente clínico', 'Apoyo clínico y operativo.', true),
    (p_tenant_id, 'inventario', 'Inventario', 'Compras, existencias y consumos.', true),
    (p_tenant_id, 'finanzas', 'Finanzas', 'Caja, cobros y reportes financieros.', true)
  on conflict (tenant_id, code) do nothing;

  insert into public.smyl_role_permissions (tenant_id, role_id, permission_key)
  select p_tenant_id, r.id, p.permission_key
  from public.smyl_roles r
  join (values
    ('propietario','clinic.read'), ('propietario','clinic.manage'),
    ('propietario','team.read'), ('propietario','team.manage'), ('propietario','audit.read'),
    ('propietario','schedule.read'), ('propietario','schedule.manage'),
    ('propietario','patients.read'), ('propietario','patients.manage'),
    ('propietario','clinical.read'), ('propietario','clinical.write'), ('propietario','clinical.approve'),
    ('propietario','messages.read'), ('propietario','messages.respond'), ('propietario','messages.manage'),
    ('propietario','inventory.read'), ('propietario','inventory.manage'),
    ('propietario','finance.read'), ('propietario','finance.manage'), ('propietario','settings.manage'),
    ('administrador','clinic.read'), ('administrador','clinic.manage'),
    ('administrador','team.read'), ('administrador','team.manage'), ('administrador','audit.read'),
    ('administrador','schedule.read'), ('administrador','schedule.manage'),
    ('administrador','patients.read'), ('administrador','patients.manage'),
    ('administrador','clinical.read'), ('administrador','clinical.write'), ('administrador','clinical.approve'),
    ('administrador','messages.read'), ('administrador','messages.respond'), ('administrador','messages.manage'),
    ('administrador','inventory.read'), ('administrador','inventory.manage'),
    ('administrador','finance.read'), ('administrador','finance.manage'), ('administrador','settings.manage'),
    ('odontologo','clinic.read'), ('odontologo','team.read'),
    ('odontologo','schedule.read'), ('odontologo','schedule.manage'),
    ('odontologo','patients.read'), ('odontologo','patients.manage'),
    ('odontologo','clinical.read'), ('odontologo','clinical.write'), ('odontologo','clinical.approve'),
    ('odontologo','messages.read'), ('odontologo','messages.respond'), ('odontologo','inventory.read'),
    ('recepcion','clinic.read'), ('recepcion','team.read'),
    ('recepcion','schedule.read'), ('recepcion','schedule.manage'),
    ('recepcion','patients.read'), ('recepcion','patients.manage'),
    ('recepcion','messages.read'), ('recepcion','messages.respond'),
    ('asistente','clinic.read'), ('asistente','team.read'), ('asistente','schedule.read'),
    ('asistente','patients.read'), ('asistente','patients.manage'),
    ('asistente','clinical.read'), ('asistente','clinical.write'), ('asistente','inventory.read'),
    ('inventario','clinic.read'), ('inventario','team.read'),
    ('inventario','inventory.read'), ('inventario','inventory.manage'),
    ('finanzas','clinic.read'), ('finanzas','team.read'), ('finanzas','patients.read'),
    ('finanzas','finance.read'), ('finanzas','finance.manage')
  ) as p(role_code, permission_key)
    on p.role_code = r.code
  where r.tenant_id = p_tenant_id
  on conflict do nothing;

  insert into public.smyl_branches (tenant_id, name, is_default)
  values (p_tenant_id, 'Clínica principal', true)
  on conflict do nothing;

  select b.id into v_default_branch
  from public.smyl_branches b
  where b.tenant_id = p_tenant_id and b.is_default and b.active
  order by b.created_at
  limit 1;

  -- Rol base: el propietario siempre; el resto de personal solo si no tiene NINGÚN rol (nunca se le devuelve uno que el propietario
  -- le quitó) y, con `p_only_user`, solo esa persona.
  insert into public.smyl_member_roles (tenant_id, user_id, role_id)
  select cu.tenant_id, cu.id, r.id
  from public.camila_usuarios cu
  join public.smyl_roles r
    on r.tenant_id = cu.tenant_id
   and r.code = case when cu.rol = 'dueño' then 'propietario' else 'recepcion' end
  where cu.tenant_id = p_tenant_id and cu.activo
    and (p_only_user is null or cu.id = p_only_user)
    and (cu.rol = 'dueño' or not exists (
      select 1 from public.smyl_member_roles mr where mr.tenant_id = cu.tenant_id and mr.user_id = cu.id))
  on conflict do nothing;

  if v_default_branch is not null then
    insert into public.smyl_member_branches (tenant_id, user_id, branch_id, is_primary)
    select cu.tenant_id, cu.id, v_default_branch, true
    from public.camila_usuarios cu
    where cu.tenant_id = p_tenant_id and cu.activo
      and (p_only_user is null or cu.id = p_only_user)
      and not exists (
        select 1 from public.smyl_member_branches mb where mb.tenant_id = cu.tenant_id and mb.user_id = cu.id)
    on conflict do nothing;
  end if;
end;
$$;
revoke all on function public.smyl_bootstrap_clinic(uuid, uuid) from public, anon, authenticated;

create or replace function public.smyl_bootstrap_member_trigger()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_role_id uuid;
begin
  perform public.smyl_bootstrap_clinic(new.tenant_id, new.id);

  if new.rol <> 'dueño' then
    select r.id into v_role_id
    from public.smyl_roles r
    where r.tenant_id = new.tenant_id and r.code = 'recepcion' and r.active;

    if v_role_id is not null then
      delete from public.smyl_member_roles
      where tenant_id = new.tenant_id and user_id = new.id;

      insert into public.smyl_member_roles (tenant_id, user_id, role_id)
      values (new.tenant_id, new.id, v_role_id);
    end if;
  end if;

  return new;
end;
$$;
revoke all on function public.smyl_bootstrap_member_trigger() from public, anon, authenticated;

-- 2. CR-02: equipo tratante ---------------------------------------------------------------------------------------------
create or replace function public.smyl_assign_patient_professional(p_patient uuid, p_professional uuid, p_relationship text, p_active boolean default true)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_global boolean;
begin
  if v_tenant is null or not (public.smyl_has_permission(v_tenant,'patients.manage') or public.smyl_has_permission(v_tenant,'team.manage')) then
    raise exception using errcode='42501', message='No tienes permiso para administrar el equipo tratante.';
  end if;
  if p_relationship not in ('primary','treating','specialist','assistant','cover') then
    raise exception using errcode='22023', message='La relación clínica no es válida.';
  end if;
  if not exists(select 1 from public.camila_pacientes where tenant_id=v_tenant and id=p_patient)
     or not exists(select 1 from public.smyl_professionals where tenant_id=v_tenant and id=p_professional and active) then
    raise exception using errcode='P0002', message='Paciente o profesional no disponible.';
  end if;
  v_global := public.smyl_is_global_actor(v_tenant);
  if not v_global then
    -- Asignar equipo concede acceso clínico al expediente: solo a pacientes a los que ya tienes acceso, nunca a ti mismo,
    -- y solo a profesionales de tu misma sucursal.
    if not public.smyl_can_access_patient(v_tenant, p_patient, 'patients') then
      raise exception using errcode='42501', message='No tienes acceso a este paciente.';
    end if;
    if exists(select 1 from public.smyl_professionals where tenant_id=v_tenant and id=p_professional and user_id = auth.uid()) then
      raise exception using errcode='42501', message='No puedes asignarte a ti mismo al equipo de un paciente.';
    end if;
    if not exists(
      select 1 from public.smyl_professional_branches pb
      join public.smyl_member_branches mb on mb.tenant_id = pb.tenant_id and mb.branch_id = pb.branch_id and mb.user_id = auth.uid()
      where pb.tenant_id = v_tenant and pb.professional_id = p_professional
    ) then
      raise exception using errcode='42501', message='El profesional no pertenece a tu sucursal.';
    end if;
  end if;
  insert into public.smyl_patient_care_team(tenant_id,patient_id,professional_id,relationship,active,assigned_by,ends_at)
  values(v_tenant,p_patient,p_professional,p_relationship,p_active,auth.uid(),case when p_active then null else now() end)
  on conflict(tenant_id,patient_id,professional_id) do update set relationship=excluded.relationship,active=excluded.active,ends_at=excluded.ends_at,assigned_by=auth.uid();
end $$;
revoke all on function public.smyl_assign_patient_professional(uuid,uuid,text,boolean) from public, anon;
grant execute on function public.smyl_assign_patient_professional(uuid,uuid,text,boolean) to authenticated;

drop trigger if exists smyl_patient_care_team_audit on public.smyl_patient_care_team;
create trigger smyl_patient_care_team_audit after insert or update or delete on public.smyl_patient_care_team
  for each row execute function public.smyl_audit_row();

-- 3. CR-01: MILA con alcance --------------------------------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.mila_sessions') is not null then
    drop policy if exists mila_sessions_select_miembros on public.mila_sessions;
    create policy mila_sessions_select_miembros on public.mila_sessions for select to authenticated
      using (public.smyl_has_permission(tenant_id, 'clinical.read') and (
        user_id = auth.uid()
        or public.smyl_is_global_actor(tenant_id)
        or (paciente_id is not null and public.smyl_can_access_patient(tenant_id, paciente_id, 'clinical'))
      ));
  end if;
  -- Hijas por sesión: la política de la sesión (que se aplica como a quien consulta) decide.
  if to_regclass('public.mila_recordings') is not null then
    drop policy if exists mila_recordings_select_miembros on public.mila_recordings;
    create policy mila_recordings_select_miembros on public.mila_recordings for select to authenticated
      using (public.smyl_has_permission(tenant_id, 'clinical.read')
        and exists (select 1 from public.mila_sessions s where s.id = session_id and s.tenant_id = mila_recordings.tenant_id));
  end if;
  if to_regclass('public.mila_transcripts') is not null then
    drop policy if exists mila_transcripts_select_miembros on public.mila_transcripts;
    create policy mila_transcripts_select_miembros on public.mila_transcripts for select to authenticated
      using (public.smyl_has_permission(tenant_id, 'clinical.read')
        and exists (select 1 from public.mila_sessions s where s.id = session_id and s.tenant_id = mila_transcripts.tenant_id));
  end if;
  if to_regclass('public.mila_clinical_notes') is not null then
    drop policy if exists mila_notes_select_miembros on public.mila_clinical_notes;
    create policy mila_notes_select_miembros on public.mila_clinical_notes for select to authenticated
      using (public.smyl_has_permission(tenant_id, 'clinical.read')
        and exists (select 1 from public.mila_sessions s where s.id = session_id and s.tenant_id = mila_clinical_notes.tenant_id));
  end if;
  -- Confirmaciones y llamadas a herramientas: son de quien las hizo (o del perfil global).
  if to_regclass('public.mila_confirmations') is not null then
    drop policy if exists mila_confirmations_select_miembros on public.mila_confirmations;
    create policy mila_confirmations_select_miembros on public.mila_confirmations for select to authenticated
      using (public.smyl_has_permission(tenant_id, 'clinical.read') and (user_id = auth.uid() or public.smyl_is_global_actor(tenant_id)));
  end if;
  if to_regclass('public.mila_tool_calls') is not null then
    drop policy if exists mila_tool_calls_select_miembros on public.mila_tool_calls;
    create policy mila_tool_calls_select_miembros on public.mila_tool_calls for select to authenticated
      using (public.smyl_has_permission(tenant_id, 'clinical.read') and (user_id = auth.uid() or public.smyl_is_global_actor(tenant_id)));
  end if;
end;
$$;

commit;
