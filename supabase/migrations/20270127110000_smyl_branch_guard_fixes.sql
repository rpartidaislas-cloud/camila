-- SMYL · Separación por sucursal · Correcciones a la Fase 2A (revisión posterior de 20261214200000).
--
-- La revisión encontró flujos legítimos que el trigger de sucursal bloqueaba:
--  1. Efectos secundarios de OTROS triggers (marcar la lista de espera como «agendada» al crear una cita; proyectar la
--     firma de una nota a ejecuciones y desempeños) los pagaba la persona: la cita o la firma fallaban si la fila
--     afectada era de otra sucursal. Ahora el guard solo revisa escrituras directas (pg_trigger_depth() = 1).
--  2. Tablas clínicas (ejecuciones, desempeños, atenciones, recetas): además de la sucursal se acepta el acceso clínico
--     al paciente para INSERTAR (cotización de otra sede) y MODIFICAR sin cambiar la sucursal; nunca para borrar ni mover.
--  3. smyl_waitlist_add avisa claro cuando el paciente ya espera en otra sucursal.
--  4. smyl_guard_patient_write: el perfil global pasa sin más y los efectos secundarios no se revisan.
--  5. smyl_treatment_operations: una clínica con una sola sucursal (activa o no) no bloquea a sus usuarios.
-- Aditiva e idempotente. No reclasifica datos. No re-ejecutes 20261214200000: está superada por esta y por
-- cambios posteriores (20261229110000/120000 reemplazaron varias de las lecturas envueltas y añadieron el corte de costos de inventario).

begin;

create or replace function public.smyl_guard_branch_write()
returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_col text := coalesce(nullif(tg_argv[0], ''), 'branch_id');
  v_clinical boolean := coalesce(tg_argv[1], '') = 'patient';
  v_old uuid; v_new uuid; v_patient uuid;
begin
  if auth.uid() is null or auth.role() = 'service_role' or pg_trigger_depth() > 1 then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op <> 'INSERT' then
    v_old := nullif(to_jsonb(old) ->> v_col, '')::uuid;
    if v_old is not null and not public.smyl_actor_in_branch(old.tenant_id, v_old) then
      -- Tablas clínicas: quien puede ver clínicamente al paciente puede MODIFICAR la fila sin cambiarla de sucursal;
      -- no puede borrarla ni cambiarle la sucursal.
      v_patient := case when v_clinical and tg_op = 'UPDATE'
                          and nullif(to_jsonb(new) ->> v_col, '') is not distinct from nullif(to_jsonb(old) ->> v_col, '')
                        then nullif(to_jsonb(old) ->> 'patient_id', '')::uuid end;
      if v_patient is null or not public.smyl_can_access_patient(old.tenant_id, v_patient, 'clinical') then
        raise exception using errcode = '42501', message = 'Ese registro es de otra sucursal a la que no perteneces.';
      end if;
    end if;
  end if;
  if tg_op = 'INSERT' then
    v_new := nullif(to_jsonb(new) ->> v_col, '')::uuid;
    if v_new is not null and not public.smyl_actor_in_branch(new.tenant_id, v_new) then
      -- Insertar con la sucursal de la cotización de otra sede (p. ej. ejecuciones de procedimientos): vale con acceso clínico.
      v_patient := case when v_clinical then nullif(to_jsonb(new) ->> 'patient_id', '')::uuid end;
      if v_patient is null or not public.smyl_can_access_patient(new.tenant_id, v_patient, 'clinical') then
        raise exception using errcode = '42501', message = 'No puedes registrar datos en una sucursal a la que no perteneces.';
      end if;
    end if;
  elsif tg_op = 'UPDATE' then
    v_new := nullif(to_jsonb(new) ->> v_col, '')::uuid;
    if v_new is not null and v_new is distinct from v_old and not public.smyl_actor_in_branch(new.tenant_id, v_new) then
      raise exception using errcode = '42501', message = 'No puedes registrar datos en una sucursal a la que no perteneces.';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke all on function public.smyl_guard_branch_write() from public, anon, authenticated;

create or replace function public.smyl_guard_patient_write()
returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_tenant uuid;
begin
  if auth.uid() is null or auth.role() = 'service_role' or pg_trigger_depth() > 1 then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op = 'DELETE' then v_tenant := old.tenant_id; else v_tenant := new.tenant_id; end if;
  if public.smyl_is_global_actor(v_tenant) then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op <> 'INSERT' then
    if not public.smyl_can_access_finance_patient(old.tenant_id, old.patient_id) then
      raise exception using errcode = '42501', message = 'Ese paciente queda fuera de tus sucursales.';
    end if;
  end if;
  if tg_op <> 'DELETE' then
    if not public.smyl_can_access_finance_patient(new.tenant_id, new.patient_id) then
      raise exception using errcode = '42501', message = 'Ese paciente queda fuera de tus sucursales.';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
revoke all on function public.smyl_guard_patient_write() from public, anon, authenticated;

-- Tablas clínicas con branch_id: el trigger acepta, además de la sucursal, el acceso clínico al paciente.
do $guard$
declare t text;
begin
  foreach t in array array['smyl_procedure_executions','smyl_procedure_performances','smyl_encounters','smyl_prescriptions'] loop
    if to_regclass('public.' || t) is not null
       and exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t and c.column_name = 'branch_id')
       and exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t and c.column_name = 'patient_id')
       and exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t and c.column_name = 'tenant_id') then
      execute format('drop trigger if exists smyl_branch_guard on public.%I', t);
      execute format('create trigger smyl_branch_guard before insert or update or delete on public.%I for each row execute function public.smyl_guard_branch_write(%L, %L)', t, 'branch_id', 'patient');
    end if;
  end loop;
end
$guard$;

create or replace function public.smyl_waitlist_add(
  p_patient_id uuid, p_service_id uuid, p_branch_id uuid default null, p_professional_id uuid default null,
  p_daypart text default 'any', p_not_before date default null, p_not_after date default null,
  p_priority text default 'normal', p_note text default '', p_source text default 'manual'
) returns public.smyl_waitlist_entries
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_row public.smyl_waitlist_entries;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'schedule.manage') then
    raise exception using errcode = '42501', message = 'No tienes permiso para administrar la lista de espera.';
  end if;
  if p_daypart not in ('any', 'morning', 'afternoon') or p_priority not in ('normal', 'urgent') or p_source not in ('manual', 'chat')
     or char_length(coalesce(p_note, '')) > 300 or (p_not_before is not null and p_not_after is not null and p_not_after < p_not_before) then
    raise exception using errcode = '22023', message = 'Datos de la lista de espera no válidos.';
  end if;
  if not exists (select 1 from public.camila_pacientes where tenant_id = v_tenant and id = p_patient_id) then
    raise exception using errcode = 'P0002', message = 'El paciente no existe.';
  end if;
  if not exists (select 1 from public.smyl_services where tenant_id = v_tenant and id = p_service_id and active) then
    raise exception using errcode = 'P0002', message = 'El servicio no está disponible.';
  end if;
  -- Si el paciente ya espera ese servicio en una sucursal que no es de quien lo anota, se dice claro (antes el candado de
  -- sucursal respondía con un mensaje genérico). Quien tiene acceso a esa sucursal sí puede actualizar la entrada.
  if exists (select 1 from public.smyl_waitlist_entries w
              where w.tenant_id = v_tenant and w.patient_id = p_patient_id and w.service_id = p_service_id
                and w.status in ('waiting', 'offered') and w.expires_at >= now() and w.branch_id is not null
                and not public.smyl_actor_in_branch(v_tenant, w.branch_id)) then
    raise exception using errcode = '42501', message = 'Este paciente ya está en la lista de espera de otra sucursal.';
  end if;
  -- Entradas vencidas no estorban para volver a anotar al paciente.
  update public.smyl_waitlist_entries set status = 'expired'
   where tenant_id = v_tenant and patient_id = p_patient_id and service_id = p_service_id
     and status in ('waiting', 'offered') and expires_at < now();
  insert into public.smyl_waitlist_entries(tenant_id, patient_id, service_id, branch_id, professional_id, daypart, not_before, not_after, priority, note, source, created_by)
  values (v_tenant, p_patient_id, p_service_id, p_branch_id, p_professional_id, p_daypart, p_not_before, p_not_after, p_priority, btrim(coalesce(p_note, '')), p_source, auth.uid())
  on conflict (tenant_id, patient_id, service_id) where status in ('waiting', 'offered')
  do update set branch_id = excluded.branch_id, professional_id = excluded.professional_id, daypart = excluded.daypart,
    not_before = excluded.not_before, not_after = excluded.not_after, priority = excluded.priority, note = excluded.note,
    status = 'waiting', expires_at = now() + interval '60 days'
  returning * into v_row;
  return v_row;
end;
$$;

create or replace function public.smyl_treatment_operations(p_from date, p_to date)
returns jsonb
language plpgsql security definer stable set search_path = pg_catalog, public as $$
declare v_tenant uuid := public.smyl_current_tenant();
begin
  if v_tenant is not null and not public.smyl_is_global_actor(v_tenant)
     and (select count(*) from public.smyl_branches b where b.tenant_id = v_tenant) > 1 then
    raise exception using errcode = '42501', message = 'Este reporte abarca todas las sucursales y es del perfil «Todas las sucursales».';
  end if;
  return public.smyl_treatment_operations_unscoped(p_from, p_to);
end $$;
revoke all on function public.smyl_treatment_operations(date, date) from public, anon;
grant execute on function public.smyl_treatment_operations(date, date) to authenticated;

commit;
