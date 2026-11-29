-- SMYL · Consulta fase 4: relaciones de la atención.
--   1) Recetas e inventario guardan `encounter_id` (nullable: lo histórico no cambia). Una receta o un consumo con cita se ligan solos a
--      la atención ABIERTA de esa cita. La receta, además, puede ligarse una vez (nulo → valor) con `smyl_link_prescription_to_encounter`;
--      el inventario es inmutable, así que solo se liga al insertarse.
--   2) `smyl_note_context_refs`: al firmar una nota se anota, DESDE EL SERVIDOR, qué revisión de historia y de antecedentes tenía el
--      paciente en ese momento. Es una tabla aparte (anexar): la nota firmada y su hash no se tocan. NO se registra revisión de
--      odontograma: hoy no existe una revisión de odontograma que citar.
--   3) La lectura de la atención (`smyl_encounter_overview`) ya usa `encounter_id` (con la cita como respaldo para lo histórico) y la
--      evidencia incluye los estudios ligados a las realizaciones de la atención (`smyl_link_procedure_evidence_v1` ya existía, sin
--      llamador en la interfaz).
-- Consentimiento v2 (alcance estructurado) NO está en esta migración: toca registros legales firmados y depende de la lectura legal y
-- de la decisión del propietario (informe, secciones 2.4 y 10).
begin;

alter table public.smyl_prescriptions add column if not exists encounter_id uuid;
alter table public.smyl_inventory_movements add column if not exists encounter_id uuid;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'smyl_prescriptions_encounter_fk') then
    alter table public.smyl_prescriptions add constraint smyl_prescriptions_encounter_fk
      foreign key (tenant_id, encounter_id) references public.smyl_encounters(tenant_id, id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'smyl_inventory_movements_encounter_fk') then
    alter table public.smyl_inventory_movements add constraint smyl_inventory_movements_encounter_fk
      foreign key (tenant_id, encounter_id) references public.smyl_encounters(tenant_id, id) on delete restrict;
  end if;
end $$;
create index if not exists smyl_prescriptions_encounter_idx on public.smyl_prescriptions(tenant_id, encounter_id) where encounter_id is not null;
create index if not exists smyl_inventory_movements_encounter_idx on public.smyl_inventory_movements(tenant_id, encounter_id) where encounter_id is not null;

-- Una receta/consumo hereda la atención abierta de su cita (del mismo paciente). Con `encounter_id` explícito se valida; una vez puesto no cambia.
create or replace function public.smyl_record_encounter_guard()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_enc public.smyl_encounters;
begin
  if tg_op = 'INSERT' then
    if new.encounter_id is null and new.appointment_id is not null and new.patient_id is not null then
      select e.id into new.encounter_id from public.smyl_encounters e
       where e.tenant_id = new.tenant_id and e.patient_id = new.patient_id and e.appointment_id = new.appointment_id and e.status = 'open';
    end if;
  elsif new.encounter_id is not distinct from old.encounter_id then
    return new;
  elsif old.encounter_id is not null then
    raise exception using errcode = '55000', message = 'El registro ya pertenece a una atención.';
  end if;
  if new.encounter_id is not null then
    select * into v_enc from public.smyl_encounters e where e.tenant_id = new.tenant_id and e.id = new.encounter_id;
    if not found or v_enc.patient_id is distinct from new.patient_id or v_enc.status <> 'open' then
      raise exception using errcode = '23514', message = 'La atención no existe, es de otro paciente o ya está cerrada.';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.smyl_record_encounter_guard() from public, anon, authenticated;
drop trigger if exists smyl_prescriptions_encounter_guard on public.smyl_prescriptions;
create trigger smyl_prescriptions_encounter_guard before insert or update on public.smyl_prescriptions
  for each row execute function public.smyl_record_encounter_guard();
drop trigger if exists smyl_inventory_movements_encounter_guard on public.smyl_inventory_movements;
create trigger smyl_inventory_movements_encounter_guard before insert on public.smyl_inventory_movements
  for each row execute function public.smyl_record_encounter_guard();

create or replace function public.smyl_link_prescription_to_encounter(p_prescription_id uuid, p_encounter_id uuid)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_rx record;
begin
  select r.id, r.patient_id, r.encounter_id, r.status into v_rx from public.smyl_prescriptions r where r.tenant_id = v_tenant and r.id = p_prescription_id;
  if not found then raise exception using errcode = 'P0002', message = 'La receta no existe.'; end if;
  if not public.smyl_has_permission(v_tenant, 'clinical.write') or not public.smyl_can_access_patient(v_tenant, v_rx.patient_id, 'clinical') then
    raise exception using errcode = '42501', message = 'No tienes permiso para ligar esta receta.';
  end if;
  if v_rx.encounter_id = p_encounter_id then return p_encounter_id; end if;
  update public.smyl_prescriptions set encounter_id = p_encounter_id where tenant_id = v_tenant and id = p_prescription_id;
  return p_encounter_id;
end;
$$;

-- Contexto de la nota firmada: revisiones que el paciente tenía al firmar. Solo anexar.
create table if not exists public.smyl_note_context_refs (
  tenant_id uuid not null references public.camila_tenants(id) on delete restrict,
  note_id uuid not null,
  patient_id uuid not null,
  history_revision integer,
  background_revision integer,
  captured_at timestamptz not null default now(),
  primary key (tenant_id, note_id),
  foreign key (tenant_id, note_id) references public.smyl_clinical_notes(tenant_id, id) on delete restrict
);
alter table public.smyl_note_context_refs enable row level security;
drop policy if exists smyl_note_context_refs_read on public.smyl_note_context_refs;
create policy smyl_note_context_refs_read on public.smyl_note_context_refs for select to authenticated
  using (public.smyl_has_permission(tenant_id, 'clinical.read') and public.smyl_can_access_patient(tenant_id, patient_id, 'clinical'));
revoke all on public.smyl_note_context_refs from public, anon, authenticated;
grant select on public.smyl_note_context_refs to authenticated;
create or replace function public.smyl_note_context_refs_guard()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
  raise exception using errcode = '55000', message = 'El contexto de una nota firmada no se edita ni se elimina.';
end;
$$;
drop trigger if exists smyl_note_context_refs_guard on public.smyl_note_context_refs;
create trigger smyl_note_context_refs_guard before update or delete on public.smyl_note_context_refs
  for each row execute function public.smyl_note_context_refs_guard();

create or replace function public.smyl_capture_note_context()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if new.status = 'signed' and old.status is distinct from 'signed' then
    insert into public.smyl_note_context_refs(tenant_id, note_id, patient_id, history_revision, background_revision)
    values (new.tenant_id, new.id, new.patient_id,
      (select h.revision from public.smyl_patient_histories h where h.tenant_id = new.tenant_id and h.patient_id = new.patient_id),
      (select b.revision from public.smyl_patient_clinical_background b where b.tenant_id = new.tenant_id and b.patient_id = new.patient_id))
    on conflict (tenant_id, note_id) do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.smyl_capture_note_context() from public, anon, authenticated;
drop trigger if exists smyl_capture_note_context on public.smyl_clinical_notes;
create trigger smyl_capture_note_context after update of status on public.smyl_clinical_notes
  for each row execute function public.smyl_capture_note_context();

-- Lectura de la atención: recetas e inventario por `encounter_id` (respaldo: la cita, para lo histórico sin atención);
-- evidencia de notas Y de realizaciones; cada realización trae su `execution_id` para ligar estudios.
create or replace function public.smyl_encounter_overview(p_encounter_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_enc public.smyl_encounters;
  v_inv boolean; v_fin boolean;
  v_appt jsonb;
  v_note_ids uuid[]; v_exec_ids uuid[];
  v_clinical jsonb; v_evidence jsonb; v_rx jsonb; v_inventory jsonb; v_finance jsonb;
begin
  select * into v_enc from public.smyl_encounters where tenant_id = v_tenant and id = p_encounter_id;
  if v_tenant is null or not found
     or not public.smyl_has_permission(v_tenant, 'clinical.read')
     or not public.smyl_can_access_patient(v_tenant, v_enc.patient_id, 'clinical')
     or not public.smyl_can_access_schedule_row(v_tenant, v_enc.branch_id, v_enc.lead_professional_id, v_enc.patient_id) then
    raise exception using errcode = '42501', message = 'No tienes acceso a esta atención.';
  end if;
  v_inv := public.smyl_has_permission(v_tenant, 'inventory.read');
  v_fin := public.smyl_has_permission(v_tenant, 'finance.read')
           and public.smyl_can_access_finance_patient(v_tenant, v_enc.patient_id, v_enc.branch_id);

  select to_jsonb(x) into v_appt from (
    select a.id, a.status, a.starts_at from public.smyl_appointments a where a.tenant_id = v_tenant and a.id = v_enc.appointment_id) x;
  select coalesce(array_agg(n.id), '{}') into v_note_ids from public.smyl_clinical_notes n where n.tenant_id = v_tenant and n.encounter_id = v_enc.id;
  select coalesce(array_agg(p.execution_id), '{}') into v_exec_ids from public.smyl_procedure_performances p where p.tenant_id = v_tenant and p.encounter_id = v_enc.id;

  -- Clínico, evidencia y recetas comparten clinical.read, que ya se exigió arriba para entrar a la atención.
  v_clinical := jsonb_build_object('restricted', false,
    'notes', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'note_type', n.note_type, 'status', n.status,
               'revision', n.revision, 'signed_at', n.signed_at, 'created_at', n.created_at,
               'history_revision', r.history_revision, 'background_revision', r.background_revision) order by n.created_at)
               from public.smyl_clinical_notes n
               left join public.smyl_note_context_refs r on r.tenant_id = n.tenant_id and r.note_id = n.id
              where n.tenant_id = v_tenant and n.encounter_id = v_enc.id), '[]'::jsonb),
    'performances', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'execution_id', p.execution_id, 'kind', p.kind, 'quantity', p.quantity,
               'sites', p.sites, 'proposal_item_id', p.proposal_item_id, 'performed_at', p.performed_at) order by p.performed_at)
               from public.smyl_procedure_performances p where p.tenant_id = v_tenant and p.encounter_id = v_enc.id), '[]'::jsonb));
  v_evidence := jsonb_build_object('restricted', false,
    'links', coalesce((select jsonb_agg(jsonb_build_object('study_id', l.study_id, 'name', s.display_name, 'context_type', l.context_type,
               'context_id', l.context_id, 'relationship', l.relationship) order by l.created_at)
               from public.smyl_clinical_evidence_context_links l
               join public.smyl_clinical_evidence_studies s on s.tenant_id = l.tenant_id and s.id = l.study_id
              where l.tenant_id = v_tenant and l.patient_id = v_enc.patient_id and l.revoked_at is null
                and ((l.context_type = 'clinical_note' and l.context_id = any (v_note_ids))
                  or (l.context_type = 'procedure_execution' and l.context_id = any (v_exec_ids)))), '[]'::jsonb));
  v_rx := jsonb_build_object('restricted', false, 'linked_by', 'encounter',
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'folio', r.folio, 'status', r.status, 'issued_at', r.issued_at,
               'has_antibiotic', r.has_antibiotic, 'via', case when r.encounter_id is not null then 'encounter' else 'appointment' end) order by r.issued_at)
               from public.smyl_prescriptions r
              where r.tenant_id = v_tenant and r.patient_id = v_enc.patient_id
                and (r.encounter_id = v_enc.id or (r.encounter_id is null and v_enc.appointment_id is not null and r.appointment_id = v_enc.appointment_id))), '[]'::jsonb));

  if not v_inv then v_inventory := jsonb_build_object('restricted', true);
  else
    v_inventory := jsonb_build_object('restricted', false, 'linked_by', 'encounter',
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'movement_type', m.movement_type, 'occurred_at', m.occurred_at,
                 'via', case when m.encounter_id is not null then 'encounter' else 'appointment' end) order by m.occurred_at)
                 from public.smyl_inventory_movements m
                where m.tenant_id = v_tenant and m.patient_id = v_enc.patient_id
                  and (m.encounter_id = v_enc.id or (m.encounter_id is null and v_enc.appointment_id is not null and m.appointment_id = v_enc.appointment_id))), '[]'::jsonb));
  end if;

  -- Cobros: aún se asocian solo por la cita (los cargos no guardan atención).
  if not v_fin then v_finance := jsonb_build_object('restricted', true);
  elsif v_enc.appointment_id is null then v_finance := jsonb_build_object('restricted', false, 'linked_by', 'none', 'charges', 0, 'total', 0);
  else
    select jsonb_build_object('restricted', false, 'linked_by', 'appointment', 'charges', count(*), 'total', coalesce(sum(c.total_amount), 0))
      into v_finance from public.smyl_finance_charges c
     where c.tenant_id = v_tenant and c.patient_id = v_enc.patient_id and c.appointment_id = v_enc.appointment_id and c.status <> 'voided';
  end if;

  return jsonb_build_object(
    'encounter', jsonb_build_object('id', v_enc.id, 'patient_id', v_enc.patient_id, 'branch_id', v_enc.branch_id, 'source', v_enc.source,
      'status', v_enc.status, 'opened_at', v_enc.opened_at, 'closed_at', v_enc.closed_at, 'appointment', v_appt),
    'clinical', v_clinical, 'evidence', v_evidence, 'prescriptions', v_rx, 'inventory', v_inventory, 'finance', v_finance);
end;
$$;

revoke all on function public.smyl_link_prescription_to_encounter(uuid, uuid) from public, anon;
revoke all on function public.smyl_encounter_overview(uuid) from public, anon;
grant execute on function public.smyl_link_prescription_to_encounter(uuid, uuid) to authenticated;
grant execute on function public.smyl_encounter_overview(uuid) to authenticated;

commit;
