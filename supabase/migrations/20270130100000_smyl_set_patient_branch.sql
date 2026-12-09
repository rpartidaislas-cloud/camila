-- SMYL · Sucursales · Fase 5A-bis: asignar o cambiar la sucursal de UN paciente desde su ficha o desde su chat.
--
-- Una sola puerta para la pantalla:
--  · Paciente SIN sucursal: puede asignarla el perfil global, o quien tiene patients.manage, YA puede acceder al paciente y
--    pertenece a la sucursal de destino (no se puede «regalar» un paciente a una sucursal ajena). Queda en el registro.
--  · Paciente CON sucursal: es un traslado y se delega en smyl_transfer_patient_branch (perfil global, o miembro de la
--    sucursal de origen Y de la de destino).
-- Solo cambia branch_id (dato administrativo); nunca toca historia clínica.

begin;

-- smyl_patient_branch_guard: original 20261214100000_smyl_branch_scope_core.sql:279-302; solo cambia la rama de UPDATE
-- (un paciente sin sucursal puede recibirla quien pertenece a la sucursal de destino).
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
    -- Paciente sin sucursal: basta pertenecer a la de destino, pero SOLO cuando el cambio viene de smyl_set_patient_branch
    -- (que deja registro). Una edición directa (p. ej. corregir un teléfono) no reclama al paciente en silencio.
    if old.branch_id is null and current_setting('smyl.assign_patient_branch', true) = new.id::text then
      if not public.smyl_is_branch_member(new.tenant_id, new.branch_id) then
        raise exception using errcode='42501', message='Para asignar la sucursal del paciente necesitas pertenecer a ella.';
      end if;
    elsif not (public.smyl_is_branch_member(new.tenant_id, old.branch_id) and public.smyl_is_branch_member(new.tenant_id, new.branch_id)) then
      raise exception using errcode='42501', message='Para cambiar la sucursal del paciente necesitas acceso a la de origen y a la de destino.';
    end if;
  end if;
  return new;
end $$;

-- p_reason solo se guarda en el traslado (smyl_transfer_patient_branch); la asignación de un paciente sin sucursal queda en
-- smyl_patient_branch_backfill_log (quién y cuándo) con basis 'manual'.
create or replace function public.smyl_set_patient_branch(p_patient_id uuid, p_branch_id uuid, p_reason text default '')
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_tenant uuid := public.smyl_current_tenant(); v_home uuid; v_global boolean; v_basis text; v_proposed uuid; v_rows integer;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'patients.manage') then
    raise exception using errcode='42501', message='No tienes permiso para asignar la sucursal de un paciente.';
  end if;
  v_global := public.smyl_is_global_actor(v_tenant);
  -- Quien no es global no distingue «no existe» de «no lo veo».
  if not v_global and not public.smyl_can_access_patient(v_tenant, p_patient_id, 'patients') then
    raise exception using errcode='42501', message='No tienes acceso a ese paciente.';
  end if;
  select p.branch_id into v_home from public.camila_pacientes p where p.tenant_id = v_tenant and p.id = p_patient_id;
  if not found then raise exception using errcode='P0002', message='El paciente no existe.'; end if;
  if not exists (select 1 from public.smyl_branches b where b.tenant_id = v_tenant and b.id = p_branch_id and b.active) then
    raise exception using errcode='P0002', message='La sucursal no existe o está inactiva.';
  end if;
  if v_home is not null then
    return public.smyl_transfer_patient_branch(p_patient_id, p_branch_id, p_reason);
  end if;
  if not v_global then
    if not public.smyl_is_branch_member(v_tenant, p_branch_id) then
      raise exception using errcode='42501', message='Para asignar sucursal necesitas pertenecer a esa sucursal.';
    end if;
    -- Con evidencia de atención en otras sucursales (citas en varias, o en una distinta a la elegida) lo asigna el perfil global.
    select rw.basis, rw.proposed_branch_id into v_basis, v_proposed
      from public.smyl_patient_branch_backfill_rows(v_tenant) rw where rw.patient_id = p_patient_id;
    if v_basis = 'ultima_cita' or (v_basis = 'citas' and v_proposed is distinct from p_branch_id) then
      raise exception using errcode='42501', message='Este paciente tiene citas en otra sucursal. Pide al perfil «Todas las sucursales» que lo asigne.';
    end if;
  end if;
  perform set_config('smyl.assign_patient_branch', p_patient_id::text, true);
  update public.camila_pacientes set branch_id = p_branch_id, updated_at = now()
   where tenant_id = v_tenant and id = p_patient_id and branch_id is null;
  get diagnostics v_rows = row_count;
  perform set_config('smyl.assign_patient_branch', '', true);
  if v_rows = 0 then
    raise exception using errcode='40001', message='El paciente ya tiene sucursal. Vuelve a abrir su ficha.';
  end if;
  insert into public.smyl_patient_branch_backfill_log (tenant_id, patient_id, previous_home, assigned_home, basis, applied_by)
  values (v_tenant, p_patient_id, null, p_branch_id, 'manual', auth.uid());
  return jsonb_build_object('ok', true, 'patient_id', p_patient_id, 'from', null, 'to', p_branch_id);
end $$;

revoke all on function public.smyl_set_patient_branch(uuid, uuid, text) from public, anon;
grant execute on function public.smyl_set_patient_branch(uuid, uuid, text) to authenticated;

commit;
