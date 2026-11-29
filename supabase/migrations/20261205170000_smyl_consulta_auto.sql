-- SMYL · Consulta fase B: la consulta nace con el primer registro clínico (no por abrir una pantalla).
--
--   * `smyl_ensure_encounter(...)`: asegura la consulta de un registro clínico, en la MISMA transacción del registro y de forma idempotente:
--       - con cita válida: la consulta abierta de esa cita (o la crea, con la sucursal de la cita);
--       - sin cita: la consulta abierta de esta persona con este paciente en las últimas 18 h (o la crea). Al crear una nueva se cierran las
--         abiertas anteriores sin cita de la misma persona y paciente, para que no queden consultas abiertas de días pasados;
--       - la sucursal sale de la cita, del registro, de la única sucursal de la persona o de la única sucursal de la clínica; si no hay una
--         sola, NO se crea consulta y el registro se guarda igual (nunca se bloquea un registro clínico por esto).
--       - exige permiso de escritura clínica y alcance sobre el paciente; sin ellos no hace nada.
--   * Disparan la creación: notas, recetas, consumos/mermas de inventario con paciente y estudios de evidencia (nueva columna `encounter_id`).
--   * `smyl_encounter_has_content`: marca si una consulta tiene algo (notas, realizaciones, recetas, consumos, estudios o propuestas), sin
--     depender de quién mira. `smyl_patient_encounters` la devuelve como `has_content` para ocultar las vacías SIN borrarlas.
--   * La lectura de la consulta incluye los estudios capturados en ella.
-- No modifica filas existentes (salvo cerrar, al crear una nueva, la consulta sin cita abierta de días anteriores de la misma persona).
begin;

alter table public.smyl_clinical_evidence_studies add column if not exists encounter_id uuid;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'smyl_clinical_evidence_studies_encounter_fk') then
    alter table public.smyl_clinical_evidence_studies add constraint smyl_clinical_evidence_studies_encounter_fk
      foreign key (tenant_id, encounter_id) references public.smyl_encounters(tenant_id, id) on delete restrict;
  end if;
end $$;
create index if not exists smyl_clinical_evidence_studies_encounter_idx on public.smyl_clinical_evidence_studies(tenant_id, encounter_id) where encounter_id is not null;

create or replace function public.smyl_ensure_encounter(p_tenant uuid, p_patient uuid, p_appointment uuid, p_branch uuid default null)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_uid uuid := auth.uid();
  v_appt record;
  v_branch uuid := p_branch;
  v_id uuid;
  v_branches uuid[];
begin
  if v_uid is null or p_tenant is null or p_patient is null then return null; end if;
  if not public.smyl_has_permission(p_tenant, 'clinical.write') or not public.smyl_can_access_patient(p_tenant, p_patient, 'clinical') then
    return null;
  end if;
  begin
    if p_appointment is not null then
      perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':' || p_appointment::text, 0));
      select a.id, a.branch_id, a.status into v_appt from public.smyl_appointments a
       where a.tenant_id = p_tenant and a.id = p_appointment and a.patient_id = p_patient;
      if found and v_appt.status not in ('cancelled', 'no_show') then
        select e.id into v_id from public.smyl_encounters e where e.tenant_id = p_tenant and e.appointment_id = p_appointment and e.status = 'open';
        if found then return v_id; end if;
        v_branch := coalesce(v_appt.branch_id, v_branch);
        if v_branch is not null and exists (select 1 from public.smyl_branches b where b.tenant_id = p_tenant and b.id = v_branch) then
          insert into public.smyl_encounters(tenant_id, patient_id, branch_id, appointment_id, lead_professional_id, source, idempotency_key, opened_by)
          values (p_tenant, p_patient, v_branch, p_appointment, public.smyl_current_professional_id(p_tenant), 'appointment', 'auto-' || gen_random_uuid()::text, v_uid)
          returning id into v_id;
          return v_id;
        end if;
      end if;
      v_branch := p_branch; -- cita no válida o sin sucursal: se sigue como consulta sin cita
    end if;

    perform pg_advisory_xact_lock(hashtextextended(p_tenant::text || ':' || p_patient::text || ':' || v_uid::text || ':walkin', 0));
    select e.id into v_id from public.smyl_encounters e
     where e.tenant_id = p_tenant and e.patient_id = p_patient and e.appointment_id is null and e.status = 'open'
       and e.opened_by = v_uid and e.opened_at > now() - interval '18 hours'
     order by e.opened_at desc limit 1;
    if found then return v_id; end if;

    if v_branch is null or not exists (select 1 from public.smyl_branches b where b.tenant_id = p_tenant and b.id = v_branch) then
      v_branch := null;
      select array_agg(mb.branch_id) into v_branches from public.smyl_member_branches mb where mb.tenant_id = p_tenant and mb.user_id = v_uid;
      if coalesce(array_length(v_branches, 1), 0) = 1 then v_branch := v_branches[1];
      elsif coalesce(array_length(v_branches, 1), 0) = 0 then
        select array_agg(b.id) into v_branches from public.smyl_branches b where b.tenant_id = p_tenant;
        if coalesce(array_length(v_branches, 1), 0) = 1 then v_branch := v_branches[1]; end if;
      end if;
    end if;
    if v_branch is null then return null; end if;

    update public.smyl_encounters set status = 'closed', closed_at = now(), closed_by = v_uid, revision = revision + 1
     where tenant_id = p_tenant and patient_id = p_patient and appointment_id is null and status = 'open' and opened_by = v_uid;
    insert into public.smyl_encounters(tenant_id, patient_id, branch_id, appointment_id, lead_professional_id, source, idempotency_key, opened_by)
    values (p_tenant, p_patient, v_branch, null, public.smyl_current_professional_id(p_tenant), 'walk_in', 'auto-' || gen_random_uuid()::text, v_uid)
    returning id into v_id;
    return v_id;
  exception when others then
    raise warning 'smyl_ensure_encounter: %', sqlerrm; -- el registro clínico se guarda igual, sin consulta
    return null;
  end;
end;
$$;
revoke all on function public.smyl_ensure_encounter(uuid, uuid, uuid, uuid) from public, anon, authenticated;

create or replace function public.smyl_encounter_has_content(p_tenant uuid, p_encounter uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (select 1 from public.smyl_clinical_notes x where x.tenant_id = p_tenant and x.encounter_id = p_encounter)
      or exists (select 1 from public.smyl_procedure_performances x where x.tenant_id = p_tenant and x.encounter_id = p_encounter)
      or exists (select 1 from public.smyl_prescriptions x where x.tenant_id = p_tenant and x.encounter_id = p_encounter)
      or exists (select 1 from public.smyl_inventory_movements x where x.tenant_id = p_tenant and x.encounter_id = p_encounter)
      or exists (select 1 from public.smyl_clinical_evidence_studies x where x.tenant_id = p_tenant and x.encounter_id = p_encounter)
      or exists (select 1 from public.smyl_history_proposals x where x.tenant_id = p_tenant and x.encounter_id = p_encounter)
$$;
revoke all on function public.smyl_encounter_has_content(uuid, uuid) from public, anon, authenticated;

create or replace function public.smyl_note_encounter_guard()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_enc public.smyl_encounters;
begin
  if tg_op = 'INSERT' then
    if new.encounter_id is null and new.appointment_id is not null then
      select e.id into new.encounter_id from public.smyl_encounters e
       where e.tenant_id = new.tenant_id and e.patient_id = new.patient_id and e.appointment_id = new.appointment_id and e.status = 'open';
    end if;
    -- Fase B: el primer registro clínico abre la consulta (misma transacción; si no se puede, la nota se guarda igual sin consulta).
    if new.encounter_id is null then
      new.encounter_id := public.smyl_ensure_encounter(new.tenant_id, new.patient_id, new.appointment_id, null);
    end if;
    if new.encounter_id is not null then
      select * into v_enc from public.smyl_encounters e where e.tenant_id = new.tenant_id and e.id = new.encounter_id;
      if not found or v_enc.patient_id <> new.patient_id or v_enc.status <> 'open' then
        raise exception using errcode = '23514', message = 'La atención no existe, es de otro paciente o ya está cerrada.';
      end if;
    end if;
    return new;
  end if;
  if new.encounter_id is distinct from old.encounter_id then
    if old.encounter_id is not null then
      raise exception using errcode = '55000', message = 'La nota ya pertenece a una atención.';
    end if;
    if old.status <> 'draft' then
      raise exception using errcode = '55000', message = 'Una nota firmada no se liga a una atención.';
    end if;
    select * into v_enc from public.smyl_encounters e where e.tenant_id = new.tenant_id and e.id = new.encounter_id;
    if not found or v_enc.patient_id <> new.patient_id or v_enc.status <> 'open' then
      raise exception using errcode = '23514', message = 'La atención no existe, es de otro paciente o ya está cerrada.';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.smyl_record_encounter_guard()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_enc public.smyl_encounters;
begin
  if tg_op = 'INSERT' then
    if new.encounter_id is null and new.appointment_id is not null and new.patient_id is not null then
      select e.id into new.encounter_id from public.smyl_encounters e
       where e.tenant_id = new.tenant_id and e.patient_id = new.patient_id and e.appointment_id = new.appointment_id and e.status = 'open';
    end if;
    -- Fase B: si no hay una consulta abierta, el primer registro la abre. Del inventario solo cuentan consumos y mermas con paciente.
    if new.encounter_id is null and new.patient_id is not null
       and (tg_table_name <> 'smyl_inventory_movements' or coalesce(to_jsonb(new) ->> 'movement_type', '') in ('consumption', 'waste')) then
      new.encounter_id := public.smyl_ensure_encounter(new.tenant_id, new.patient_id, new.appointment_id, nullif(to_jsonb(new) ->> 'branch_id', '')::uuid);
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
    'links', coalesce((select jsonb_agg(x.item order by x.at) from (
               select jsonb_build_object('study_id', l.study_id, 'name', s.display_name, 'context_type', l.context_type,
                      'context_id', l.context_id, 'relationship', l.relationship) as item, l.created_at as at
                 from public.smyl_clinical_evidence_context_links l
                 join public.smyl_clinical_evidence_studies s on s.tenant_id = l.tenant_id and s.id = l.study_id
                where l.tenant_id = v_tenant and l.patient_id = v_enc.patient_id and l.revoked_at is null
                  and ((l.context_type = 'clinical_note' and l.context_id = any (v_note_ids))
                    or (l.context_type = 'procedure_execution' and l.context_id = any (v_exec_ids)))
               union all
               -- Estudios capturados en esta consulta (fase B), aunque todavía no estén ligados a una nota o procedimiento.
               select jsonb_build_object('study_id', s.id, 'name', s.display_name, 'context_type', 'encounter', 'context_id', v_enc.id, 'relationship', 'captured'), s.created_at
                 from public.smyl_clinical_evidence_studies s
                where s.tenant_id = v_tenant and s.patient_id = v_enc.patient_id and s.encounter_id = v_enc.id
                  and not exists (select 1 from public.smyl_clinical_evidence_context_links l2
                                   where l2.tenant_id = s.tenant_id and l2.study_id = s.id and l2.revoked_at is null
                                     and ((l2.context_type = 'clinical_note' and l2.context_id = any (v_note_ids))
                                       or (l2.context_type = 'procedure_execution' and l2.context_id = any (v_exec_ids))))
             ) x), '[]'::jsonb));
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

create or replace function public.smyl_patient_encounters(p_patient_id uuid, p_limit integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_limit integer := least(greatest(coalesce(p_limit, 30), 1), 100);
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'clinical.read')
     or not public.smyl_can_access_patient(v_tenant, p_patient_id, 'clinical') then
    raise exception using errcode = '42501', message = 'No tienes acceso clínico a este paciente.';
  end if;
  return jsonb_build_object(
    'encounters', coalesce((select jsonb_agg(row_to_json(e)::jsonb order by e.opened_at desc) from (
        select x.id, x.status, x.source, x.branch_id, x.appointment_id, x.opened_at, x.closed_at,
               (select count(*) from public.smyl_clinical_notes n where n.tenant_id = x.tenant_id and n.encounter_id = x.id)::integer as notes,
               public.smyl_encounter_has_content(x.tenant_id, x.id) as has_content
          from public.smyl_encounters x
         where x.tenant_id = v_tenant and x.patient_id = p_patient_id
           and public.smyl_can_access_schedule_row(v_tenant, x.branch_id, x.lead_professional_id, x.patient_id)
         order by x.opened_at desc limit v_limit) e), '[]'::jsonb),
    -- Histórico virtual: notas con cita y sin atención, agrupadas por cita (no se crea ninguna fila).
    'legacy', coalesce((select jsonb_agg(row_to_json(g)::jsonb order by g.starts_at desc) from (
        select n.appointment_id, a.starts_at, a.status as appointment_status, count(*)::integer as notes,
               count(*) filter (where n.status = 'signed')::integer as signed
          from public.smyl_clinical_notes n
          join public.smyl_appointments a on a.tenant_id = n.tenant_id and a.id = n.appointment_id
         where n.tenant_id = v_tenant and n.patient_id = p_patient_id and n.encounter_id is null and n.appointment_id is not null
           and public.smyl_can_access_schedule_row(v_tenant, a.branch_id, a.professional_id, a.patient_id)
         group by n.appointment_id, a.starts_at, a.status order by a.starts_at desc limit v_limit) g), '[]'::jsonb),
    -- Citas cerradas sin ninguna nota: no se convierten en nada; se informan.
    'closed_without_record', coalesce((select jsonb_agg(jsonb_build_object('appointment_id', a.id, 'starts_at', a.starts_at) order by a.starts_at desc)
        from (select aa.* from public.smyl_appointments aa
               where aa.tenant_id = v_tenant and aa.patient_id = p_patient_id and aa.status = 'completed'
                 and not exists (select 1 from public.smyl_clinical_notes n where n.tenant_id = aa.tenant_id and n.appointment_id = aa.id)
                 and not exists (select 1 from public.smyl_encounters e where e.tenant_id = aa.tenant_id and e.appointment_id = aa.id)
                 and public.smyl_can_access_schedule_row(v_tenant, aa.branch_id, aa.professional_id, aa.patient_id)
               order by aa.starts_at desc limit v_limit) a), '[]'::jsonb),
    'without_encounter', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'note_type', n.note_type, 'status', n.status,
        'appointment_id', n.appointment_id, 'created_at', n.created_at) order by n.created_at desc)
        from (select * from public.smyl_clinical_notes where tenant_id = v_tenant and patient_id = p_patient_id and encounter_id is null and appointment_id is null
               order by created_at desc limit 50) n), '[]'::jsonb));
end;
$$;

drop trigger if exists smyl_clinical_evidence_studies_encounter_guard on public.smyl_clinical_evidence_studies;
create trigger smyl_clinical_evidence_studies_encounter_guard before insert or update on public.smyl_clinical_evidence_studies
  for each row execute function public.smyl_record_encounter_guard();

revoke all on function public.smyl_encounter_overview(uuid) from public, anon;
revoke all on function public.smyl_patient_encounters(uuid, integer) from public, anon;
grant execute on function public.smyl_encounter_overview(uuid) to authenticated;
grant execute on function public.smyl_patient_encounters(uuid, integer) to authenticated;

commit;
