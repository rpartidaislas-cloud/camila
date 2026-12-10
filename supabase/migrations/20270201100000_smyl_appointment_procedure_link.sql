-- SMYL · Fase 6 (SQL): una cita ligada a UN procedimiento aceptado del plan.
--
-- Hoy la cita no sabe qué parte del plan de tratamiento realiza. Esta migración deja ligar una cita a una ejecución
-- (smyl_procedure_executions: renglón ACEPTADO de una cotización) para que:
--   * al agendar desde la lista de procedimientos aceptados, la cita sepa qué parte del plan es;
--   * la consulta de esa cita traiga pieza, caras y servicio y, al firmar la nota, cierre la ejecución con la cadena que ya
--     existe (smyl_create_procedure_note_v1 -> firma -> smyl_complete_procedure_on_note_signature -> realización).
-- Reglas: solo ejecuciones en «accepted»; una parte por cita; una ejecución solo en una cita viva a la vez.
-- La tabla es operativa (no historia clínica): el vínculo se puede quitar mientras la ejecución no tenga nota (accepted, deferred o cancelled).
-- NO altera smyl_appointments ni smyl_procedure_executions. Si el renglón ya tiene cargo, liga también la cita a ese renglón en
-- smyl_appointment_quote_links (reutiliza smyl_link_appointment_quote_item) para que la consulta lo vea «cubierto».
-- Aditiva e idempotente. Se aplica a mano en el SQL Editor de SMYL.
begin;

create table if not exists public.smyl_appointment_procedures (
  id uuid not null default gen_random_uuid(),
  tenant_id uuid not null references public.camila_tenants(id) on delete cascade,
  appointment_id uuid not null,
  execution_id uuid not null,
  patient_id uuid not null,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  -- true solo si ESTE vínculo creó el enlace cita↔renglón en smyl_appointment_quote_links (al quitar la parte se retira ese enlace).
  quote_link_created boolean not null default false,
  primary key (tenant_id, appointment_id),
  unique (tenant_id, id),
  foreign key (tenant_id, appointment_id) references public.smyl_appointments(tenant_id, id) on delete cascade,
  foreign key (tenant_id, execution_id) references public.smyl_procedure_executions(tenant_id, id) on delete restrict,
  foreign key (tenant_id, patient_id) references public.camila_pacientes(tenant_id, id) on delete restrict
);
alter table public.smyl_appointment_procedures add column if not exists quote_link_created boolean not null default false;
create index if not exists smyl_appointment_procedures_execution_idx
  on public.smyl_appointment_procedures (tenant_id, execution_id);
create index if not exists smyl_appointment_procedures_patient_idx
  on public.smyl_appointment_procedures (tenant_id, patient_id);

alter table public.smyl_appointment_procedures enable row level security;
drop policy if exists smyl_appointment_procedures_read on public.smyl_appointment_procedures;
create policy smyl_appointment_procedures_read on public.smyl_appointment_procedures
  for select to authenticated
  using (
    (public.smyl_has_permission(tenant_id, 'clinical.read') and public.smyl_can_access_patient(tenant_id, patient_id, 'clinical'))
    or (public.smyl_has_permission(tenant_id, 'schedule.read') and public.smyl_can_access_patient(tenant_id, patient_id, 'schedule'))
  );
revoke all on public.smyl_appointment_procedures from public, anon, authenticated;
grant select on public.smyl_appointment_procedures to authenticated;

drop trigger if exists smyl_appointment_procedures_audit on public.smyl_appointment_procedures;
create trigger smyl_appointment_procedures_audit after insert or delete on public.smyl_appointment_procedures
  for each row execute function public.smyl_audit_row();

-- Auxiliar interno: arreglo de texto limpio a partir de un jsonb (arreglo o texto separado por comas). No se expone.
create or replace function public.smyl_appt_proc_text_array(p_value jsonb)
returns text[]
language sql
immutable
set search_path = pg_catalog, public
as $$
  select coalesce(array_agg(x order by ord), '{}'::text[]) from (
    select btrim(e) as x, row_number() over () as ord
      from (
        select jsonb_array_elements_text(p_value) as e where jsonb_typeof(p_value) = 'array'
        union all
        select regexp_split_to_table(p_value #>> '{}', '[,;[:space:]]+') where jsonb_typeof(p_value) = 'string'
      ) s
  ) t where x <> '';
$$;
revoke all on function public.smyl_appt_proc_text_array(jsonb) from public, anon, authenticated;

-- Liga la cita a una ejecución aceptada.
create or replace function public.smyl_link_appointment_procedure(p_appointment_id uuid, p_execution_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_appt public.smyl_appointments;
  v_exec public.smyl_procedure_executions;
  v_existing uuid;
  v_quote boolean := false;
  v_created boolean := false;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'schedule.manage') then
    raise exception using errcode = '42501', message = 'No tienes permiso para ligar citas a procedimientos.';
  end if;
  if p_appointment_id is null or p_execution_id is null then
    raise exception using errcode = '22023', message = 'Falta la cita o el procedimiento.';
  end if;
  select * into v_appt from public.smyl_appointments where id = p_appointment_id and tenant_id = v_tenant for update;
  if not found or v_appt.patient_id is null then
    raise exception using errcode = '22023', message = 'La cita no existe o no tiene paciente vinculado.';
  end if;
  if not public.smyl_can_access_schedule_row(v_tenant, v_appt.branch_id, v_appt.professional_id, v_appt.patient_id)
     or not public.smyl_can_access_patient(v_tenant, v_appt.patient_id, 'schedule') then
    raise exception using errcode = '42501', message = 'No tienes acceso a esta cita.';
  end if;
  if v_appt.status in ('cancelled', 'no_show', 'completed') then
    raise exception using errcode = '22023', message = 'No se puede ligar una cita cancelada, con inasistencia o completada.';
  end if;
  -- Bloqueo por ejecución: dos personas no pueden ligar la misma parte a dos citas a la vez.
  perform pg_advisory_xact_lock(hashtextextended('smyl_appointment_procedure:' || p_execution_id::text, 0));
  select * into v_exec from public.smyl_procedure_executions where id = p_execution_id and tenant_id = v_tenant;
  if not found then
    raise exception using errcode = '22023', message = 'El procedimiento no existe.';
  end if;
  if v_exec.patient_id is distinct from v_appt.patient_id then
    raise exception using errcode = '22023', message = 'El procedimiento no es de este paciente.';
  end if;
  select ap.execution_id into v_existing from public.smyl_appointment_procedures ap
   where ap.tenant_id = v_tenant and ap.appointment_id = p_appointment_id;
  if v_existing is not null and v_existing <> p_execution_id then
    raise exception using errcode = '23505', message = 'Esta cita ya está ligada a otro procedimiento.';
  end if;
  if v_existing is null then
    if v_exec.status <> 'accepted' then
      raise exception using errcode = '22023', message = 'Solo se puede ligar un procedimiento aceptado y pendiente.';
    end if;
    if exists (
      select 1 from public.smyl_appointment_procedures ap
        join public.smyl_appointments a on a.tenant_id = ap.tenant_id and a.id = ap.appointment_id
       where ap.tenant_id = v_tenant and ap.execution_id = p_execution_id and ap.appointment_id <> p_appointment_id
         and a.status not in ('cancelled', 'no_show', 'completed')
    ) then
      raise exception using errcode = '23505', message = 'Ese procedimiento ya está ligado a otra cita.';
    end if;
    insert into public.smyl_appointment_procedures (tenant_id, appointment_id, execution_id, patient_id, created_by)
    values (v_tenant, p_appointment_id, p_execution_id, v_appt.patient_id, auth.uid());
  end if;

  -- Si el renglón de la cotización ya tiene cargo, la cita queda también ligada a él («cubierta»: no se cobra dos veces).
  if exists (select 1 from public.smyl_appointment_quote_links l
              where l.tenant_id = v_tenant and l.appointment_id = p_appointment_id and l.proposal_item_id = v_exec.proposal_item_id) then
    v_quote := true;
  else
    begin
      perform public.smyl_link_appointment_quote_item(p_appointment_id, v_exec.proposal_id, v_exec.proposal_item_id);
      v_quote := true;
      v_created := true;
    exception when others then
      v_quote := false;
    end;
  end if;
  -- Recuerda que este RPC creó el enlace de cotización (para retirarlo al quitar la parte; nunca uno que ya existía).
  if v_created then
    update public.smyl_appointment_procedures set quote_link_created = true
     where tenant_id = v_tenant and appointment_id = p_appointment_id;
  end if;
  return jsonb_build_object('ok', true, 'execution_id', p_execution_id, 'quote_linked', v_quote);
end;
$function$;

-- Quita el vínculo mientras la ejecución no tenga nota (accepted, deferred o cancelled; las dos últimas evitan una cita atascada).
-- Si este vínculo creó el enlace cita↔renglón en smyl_appointment_quote_links (quote_link_created), lo retira para liberar la unidad
-- del renglón (si no, ligar luego en otra cita lo dejaría sin cubrir y se cobraría doble). Si la cita ya tiene un cargo vigente
-- (smyl_finance_charges.appointment_id, status <> 'voided') el enlace se conserva: ese cargo ya depende de la cobertura.
create or replace function public.smyl_unlink_appointment_procedure(p_appointment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_appt public.smyl_appointments;
  v_link public.smyl_appointment_procedures;
  v_status text;
  v_exec public.smyl_procedure_executions;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'schedule.manage') then
    raise exception using errcode = '42501', message = 'No tienes permiso para quitar el procedimiento de la cita.';
  end if;
  select * into v_appt from public.smyl_appointments where id = p_appointment_id and tenant_id = v_tenant for update;
  if not found or v_appt.patient_id is null then
    raise exception using errcode = '22023', message = 'La cita no existe o no tiene paciente vinculado.';
  end if;
  if not public.smyl_can_access_schedule_row(v_tenant, v_appt.branch_id, v_appt.professional_id, v_appt.patient_id)
     or not public.smyl_can_access_patient(v_tenant, v_appt.patient_id, 'schedule') then
    raise exception using errcode = '42501', message = 'No tienes acceso a esta cita.';
  end if;
  select * into v_link from public.smyl_appointment_procedures where tenant_id = v_tenant and appointment_id = p_appointment_id;
  if not found then
    return jsonb_build_object('ok', true, 'removed', false);
  end if;
  perform pg_advisory_xact_lock(hashtextextended('smyl_appointment_procedure:' || v_link.execution_id::text, 0));
  select * into v_exec from public.smyl_procedure_executions e where e.tenant_id = v_tenant and e.id = v_link.execution_id for share;
  v_status := v_exec.status;
  if v_status is null or v_status not in ('accepted', 'deferred', 'cancelled') then
    raise exception using errcode = '55000', message = 'El procedimiento ya está en curso o cerrado: no se puede quitar de la cita.';
  end if;
  delete from public.smyl_appointment_procedures where tenant_id = v_tenant and appointment_id = p_appointment_id;
  if v_link.quote_link_created
     and not exists (select 1 from public.smyl_finance_charges c
                      where c.tenant_id = v_tenant and c.appointment_id = p_appointment_id and c.status <> 'voided') then
    delete from public.smyl_appointment_quote_links
     where tenant_id = v_tenant and appointment_id = p_appointment_id and proposal_item_id = v_exec.proposal_item_id;
  end if;
  return jsonb_build_object('ok', true, 'removed', true);
end;
$function$;

-- Para la consulta: la parte del plan que esta cita realiza (o null).
create or replace function public.smyl_appointment_procedure(p_appointment_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_patient uuid;
  v_exec public.smyl_procedure_executions;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'clinical.read') then
    raise exception using errcode = '42501', message = 'No tienes acceso clínico a esta cita.';
  end if;
  select a.patient_id into v_patient from public.smyl_appointments a where a.id = p_appointment_id and a.tenant_id = v_tenant;
  if v_patient is null then return null; end if;
  if not public.smyl_can_access_patient(v_tenant, v_patient, 'clinical') then
    raise exception using errcode = '42501', message = 'No tienes acceso clínico a esta cita.';
  end if;
  select e.* into v_exec
    from public.smyl_appointment_procedures ap
    join public.smyl_procedure_executions e on e.tenant_id = ap.tenant_id and e.id = ap.execution_id
   where ap.tenant_id = v_tenant and ap.appointment_id = p_appointment_id and e.patient_id = v_patient;
  if not found then return null; end if;
  return jsonb_build_object(
    'execution_id', v_exec.id,
    'status', v_exec.status,
    'label', nullif(btrim(coalesce(v_exec.item_snapshot->>'label', '')), ''),
    'service_id', nullif(v_exec.item_snapshot->>'service_id', ''),
    'teeth', to_jsonb(public.smyl_appt_proc_text_array(coalesce(v_exec.item_snapshot->'teeth', v_exec.item_snapshot->'metadata'->'teeth'))),
    'surfaces', to_jsonb(public.smyl_appt_proc_text_array(coalesce(v_exec.item_snapshot->'surfaces', v_exec.item_snapshot->'metadata'->'surfaces'))),
    'plan_item_id', v_exec.plan_item_id,
    'proposal_id', v_exec.proposal_id,
    'proposal_item_id', v_exec.proposal_item_id
  );
end;
$function$;

-- Para la lista de procedimientos aceptados de un paciente: sus citas vivas ligadas.
create or replace function public.smyl_patient_procedure_appointments(p_patient_id uuid)
returns table (execution_id uuid, appointment_id uuid, starts_at timestamptz, appointment_status text)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $function$
declare v_tenant uuid := public.smyl_current_tenant();
begin
  if v_tenant is null or p_patient_id is null
     or not ((public.smyl_has_permission(v_tenant, 'clinical.read') and public.smyl_can_access_patient(v_tenant, p_patient_id, 'clinical'))
          or (public.smyl_has_permission(v_tenant, 'schedule.read') and public.smyl_can_access_patient(v_tenant, p_patient_id, 'schedule'))) then
    raise exception using errcode = '42501', message = 'No tienes acceso a las citas de este paciente.';
  end if;
  return query
  select ap.execution_id, ap.appointment_id, a.starts_at, a.status::text
    from public.smyl_appointment_procedures ap
    join public.smyl_appointments a on a.tenant_id = ap.tenant_id and a.id = ap.appointment_id
   where ap.tenant_id = v_tenant and ap.patient_id = p_patient_id
     and public.smyl_can_access_schedule_row(v_tenant, a.branch_id, a.professional_id, a.patient_id)
     and a.status not in ('cancelled', 'no_show', 'completed')
   order by a.starts_at, ap.appointment_id;
end;
$function$;

revoke all on function public.smyl_link_appointment_procedure(uuid, uuid) from public, anon;
revoke all on function public.smyl_unlink_appointment_procedure(uuid) from public, anon;
revoke all on function public.smyl_appointment_procedure(uuid) from public, anon;
revoke all on function public.smyl_patient_procedure_appointments(uuid) from public, anon;
grant execute on function public.smyl_link_appointment_procedure(uuid, uuid) to authenticated;
grant execute on function public.smyl_unlink_appointment_procedure(uuid) to authenticated;
grant execute on function public.smyl_appointment_procedure(uuid) to authenticated;
grant execute on function public.smyl_patient_procedure_appointments(uuid) to authenticated;

commit;
