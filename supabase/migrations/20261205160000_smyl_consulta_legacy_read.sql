-- SMYL · Consulta fase 6: migración histórica CONSERVADORA (solo lectura).
--
-- Principios (informe, fase 6):
--   * NO se convierten citas `completed` en realizaciones ni en atenciones: una cita cerrada sin nota firmada se informa como
--     «cita cerrada sin registro clínico», no se rellena. (Las ejecuciones ya completadas con nota firmada ya se respaldaron como
--     `legacy_execution` en la fase 1.)
--   * La atención histórica es VIRTUAL: se agrupa en la lectura por cita (`smyl_patient_encounters.legacy`) y se puede abrir con
--     `smyl_appointment_clinical_overview`; NO se crea ninguna fila. Solo se crea una atención real cuando alguien actúa
--     (`smyl_open_encounter` sobre esa cita). Las notas firmadas no se re-ligan (su `encounter_id` es inmutable): lo anterior queda
--     como está.
--   * Esta migración no inserta ni modifica datos.
-- Además: `smyl_consulta_migration_report()` (conteos, sin datos personales, solo alcance clínico de toda la clínica) para dimensionar
-- lo que hay sin tener que correr consultas a mano.
begin;

-- Lectura de lo histórico de una cita sin atención real (mismo formato de bloques que `smyl_encounter_overview`).
create or replace function public.smyl_appointment_clinical_overview(p_patient_id uuid, p_appointment_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_appt record;
  v_inv boolean; v_fin boolean;
  v_note_ids uuid[]; v_exec_ids uuid[];
begin
  select a.id, a.patient_id, a.branch_id, a.professional_id, a.status, a.starts_at into v_appt
    from public.smyl_appointments a where a.tenant_id = v_tenant and a.id = p_appointment_id and a.patient_id = p_patient_id;
  if v_tenant is null or not found
     or not public.smyl_has_permission(v_tenant, 'clinical.read')
     or not public.smyl_can_access_patient(v_tenant, p_patient_id, 'clinical')
     or not public.smyl_can_access_schedule_row(v_tenant, v_appt.branch_id, v_appt.professional_id, p_patient_id) then
    raise exception using errcode = '42501', message = 'No tienes acceso a esta cita.';
  end if;
  v_inv := public.smyl_has_permission(v_tenant, 'inventory.read');
  v_fin := public.smyl_has_permission(v_tenant, 'finance.read') and public.smyl_can_access_finance_patient(v_tenant, p_patient_id, v_appt.branch_id);
  select coalesce(array_agg(n.id), '{}') into v_note_ids from public.smyl_clinical_notes n
   where n.tenant_id = v_tenant and n.patient_id = p_patient_id and n.appointment_id = p_appointment_id and n.encounter_id is null;
  select coalesce(array_agg(p.execution_id), '{}') into v_exec_ids from public.smyl_procedure_performances p
   where p.tenant_id = v_tenant and p.patient_id = p_patient_id and p.note_id = any (v_note_ids);

  return jsonb_build_object(
    'encounter', jsonb_build_object('id', null, 'virtual', true, 'source', 'legacy', 'status', 'closed', 'patient_id', p_patient_id,
      'branch_id', v_appt.branch_id, 'opened_at', v_appt.starts_at,
      'appointment', jsonb_build_object('id', v_appt.id, 'status', v_appt.status, 'starts_at', v_appt.starts_at)),
    'clinical', jsonb_build_object('restricted', false,
      'notes', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'note_type', n.note_type, 'status', n.status, 'revision', n.revision,
                 'signed_at', n.signed_at, 'created_at', n.created_at, 'history_revision', r.history_revision, 'background_revision', r.background_revision) order by n.created_at)
                 from public.smyl_clinical_notes n
                 left join public.smyl_note_context_refs r on r.tenant_id = n.tenant_id and r.note_id = n.id
                where n.id = any (v_note_ids)), '[]'::jsonb),
      'performances', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'execution_id', p.execution_id, 'kind', p.kind, 'quantity', p.quantity,
                 'sites', p.sites, 'proposal_item_id', p.proposal_item_id, 'performed_at', p.performed_at) order by p.performed_at)
                 from public.smyl_procedure_performances p where p.tenant_id = v_tenant and p.execution_id = any (v_exec_ids)), '[]'::jsonb)),
    'evidence', jsonb_build_object('restricted', false,
      'links', coalesce((select jsonb_agg(jsonb_build_object('study_id', l.study_id, 'name', s.display_name, 'context_type', l.context_type,
                 'context_id', l.context_id, 'relationship', l.relationship) order by l.created_at)
                 from public.smyl_clinical_evidence_context_links l
                 join public.smyl_clinical_evidence_studies s on s.tenant_id = l.tenant_id and s.id = l.study_id
                where l.tenant_id = v_tenant and l.patient_id = p_patient_id and l.revoked_at is null
                  and ((l.context_type = 'clinical_note' and l.context_id = any (v_note_ids))
                    or (l.context_type = 'procedure_execution' and l.context_id = any (v_exec_ids)))), '[]'::jsonb)),
    'prescriptions', jsonb_build_object('restricted', false, 'linked_by', 'appointment',
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'folio', r.folio, 'status', r.status, 'issued_at', r.issued_at,
                 'has_antibiotic', r.has_antibiotic, 'via', 'appointment') order by r.issued_at)
                 from public.smyl_prescriptions r where r.tenant_id = v_tenant and r.patient_id = p_patient_id and r.appointment_id = p_appointment_id
                  and r.encounter_id is null), '[]'::jsonb)),
    'inventory', case when not v_inv then jsonb_build_object('restricted', true)
      else jsonb_build_object('restricted', false, 'linked_by', 'appointment',
        'items', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'movement_type', m.movement_type, 'occurred_at', m.occurred_at, 'via', 'appointment') order by m.occurred_at)
                   from public.smyl_inventory_movements m where m.tenant_id = v_tenant and m.patient_id = p_patient_id and m.appointment_id = p_appointment_id
                    and m.encounter_id is null), '[]'::jsonb)) end,
    'finance', case when not v_fin then jsonb_build_object('restricted', true)
      else (select jsonb_build_object('restricted', false, 'linked_by', 'appointment', 'charges', count(*), 'total', coalesce(sum(c.total_amount), 0))
              from public.smyl_finance_charges c where c.tenant_id = v_tenant and c.patient_id = p_patient_id and c.appointment_id = p_appointment_id and c.status <> 'voided') end);
end;
$$;

-- Lista de atenciones: reales, históricas virtuales (por cita), citas cerradas sin registro clínico y notas sin cita.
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
               (select count(*) from public.smyl_clinical_notes n where n.tenant_id = x.tenant_id and n.encounter_id = x.id)::integer as notes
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

-- Conteos para dimensionar lo anterior (sin datos personales). Solo con alcance clínico de toda la clínica.
create or replace function public.smyl_consulta_migration_report()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'clinical.approve')
     or public.smyl_effective_scope(v_tenant, 'clinical') <> 'clinic' then
    raise exception using errcode = '42501', message = 'Este informe es para el equipo clínico con alcance de toda la clínica.';
  end if;
  return jsonb_build_object(
    'notes', jsonb_build_object(
      'total', (select count(*) from public.smyl_clinical_notes where tenant_id = v_tenant),
      'signed', (select count(*) from public.smyl_clinical_notes where tenant_id = v_tenant and status = 'signed'),
      'draft', (select count(*) from public.smyl_clinical_notes where tenant_id = v_tenant and status = 'draft'),
      'without_encounter', (select count(*) from public.smyl_clinical_notes where tenant_id = v_tenant and encounter_id is null),
      'without_encounter_with_appointment', (select count(*) from public.smyl_clinical_notes where tenant_id = v_tenant and encounter_id is null and appointment_id is not null),
      'signed_procedure_without_execution', (select count(*) from public.smyl_clinical_notes n where n.tenant_id = v_tenant and n.status = 'signed' and n.document ? 'procedure'
          and not exists (select 1 from public.smyl_procedure_executions e where e.tenant_id = n.tenant_id and e.clinical_note_id = n.id)),
      'signed_surgery_without_consent', (select count(*) from public.smyl_clinical_notes n where n.tenant_id = v_tenant and n.status = 'signed'
          and n.document #>> '{procedure,type}' = 'surgery' and coalesce(n.document #>> '{procedure,informed_consent_id}', '') = ''),
      'draft_procedure_with_invalid_block', (select count(*) from public.smyl_clinical_notes n where n.tenant_id = v_tenant and n.status = 'draft' and n.document ? 'procedure'
          and public.smyl_procedure_block_issue(n.document -> 'procedure') is not null)),
    'appointments', jsonb_build_object(
      'completed_without_note', (select count(*) from public.smyl_appointments a where a.tenant_id = v_tenant and a.status = 'completed'
          and not exists (select 1 from public.smyl_clinical_notes n where n.tenant_id = a.tenant_id and n.appointment_id = a.id)),
      -- Lo que BAJA en el avance al pasar de «citas completadas» a «nota firmada»:
      'completed_linked_to_concept_without_performance', (select count(distinct l.appointment_id) from public.smyl_appointment_quote_links l
          join public.smyl_appointments a on a.tenant_id = l.tenant_id and a.id = l.appointment_id and a.status = 'completed'
         where l.tenant_id = v_tenant and not exists (select 1 from public.smyl_procedure_performances p
                 where p.tenant_id = l.tenant_id and p.proposal_id = l.proposal_id and p.proposal_item_id = l.proposal_item_id))),
    'executions', jsonb_build_object(
      'total', (select count(*) from public.smyl_procedure_executions where tenant_id = v_tenant),
      'completed', (select count(*) from public.smyl_procedure_executions where tenant_id = v_tenant and status = 'completed')),
    'performances', jsonb_build_object(
      'performed', (select count(*) from public.smyl_procedure_performances where tenant_id = v_tenant and kind = 'performed'),
      'legacy_execution', (select count(*) from public.smyl_procedure_performances where tenant_id = v_tenant and kind = 'legacy_execution')),
    'encounters', jsonb_build_object(
      'total', (select count(*) from public.smyl_encounters where tenant_id = v_tenant),
      'open', (select count(*) from public.smyl_encounters where tenant_id = v_tenant and status = 'open')),
    'proposals_pending', (select count(*) from public.smyl_history_proposals where tenant_id = v_tenant and status = 'proposed'));
end;
$$;

revoke all on function public.smyl_appointment_clinical_overview(uuid, uuid) from public, anon;
revoke all on function public.smyl_patient_encounters(uuid, integer) from public, anon;
revoke all on function public.smyl_consulta_migration_report() from public, anon;
grant execute on function public.smyl_appointment_clinical_overview(uuid, uuid) to authenticated;
grant execute on function public.smyl_patient_encounters(uuid, integer) to authenticated;
grant execute on function public.smyl_consulta_migration_report() to authenticated;

commit;
