-- SMYL · Consulta fase 3: lectura por bloques de una atención.
--
-- `smyl_encounter_overview(atención)` entrega, en una sola llamada, lo que pasó en la atención. CADA bloque se decide con su
-- propio permiso y alcance: un bloque sin acceso devuelve `restricted: true` (no ceros ni vacío, que se leerían como «no hubo»).
--   clínico → clinical.read           evidencia → clinical.read      recetas → clinical.read
--   inventario → inventory.read       cobros → finance.read + alcance financiero del paciente/sucursal
-- La atención en sí exige acceso clínico al paciente y alcance de agenda de su sucursal (la misma regla que su RLS): sin eso, error.
-- Recetas, inventario y cobros se asocian HOY por la cita de la atención (`linked_by: 'appointment'`); sin cita no hay vínculo y se
-- dice (`linked_by: 'none'`). La fase 4 agrega `encounter_id` a esas tablas; esta función no copia diagnóstico ni indicaciones.
--
-- `smyl_patient_encounters(paciente)` lista las atenciones y, aparte, las notas SIN atención («sin atención asociada»), para no
-- presentar lo histórico como si fuera una atención.
begin;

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
  v_note_ids uuid[];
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

  select coalesce(array_agg(n.id), '{}') into v_note_ids from public.smyl_clinical_notes n
   where n.tenant_id = v_tenant and n.encounter_id = v_enc.id;

  -- Clínico, evidencia y recetas comparten clinical.read, que ya se exigió arriba para entrar a la atención.
  -- Notas y realizaciones de ESTA atención.
  begin
    v_clinical := jsonb_build_object('restricted', false,
      'notes', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'note_type', n.note_type, 'status', n.status,
                 'revision', n.revision, 'signed_at', n.signed_at, 'created_at', n.created_at) order by n.created_at)
                 from public.smyl_clinical_notes n where n.tenant_id = v_tenant and n.encounter_id = v_enc.id), '[]'::jsonb),
      'performances', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'quantity', p.quantity, 'sites', p.sites,
                 'proposal_item_id', p.proposal_item_id, 'performed_at', p.performed_at) order by p.performed_at)
                 from public.smyl_procedure_performances p where p.tenant_id = v_tenant and p.encounter_id = v_enc.id), '[]'::jsonb));
    v_evidence := jsonb_build_object('restricted', false,
      'links', coalesce((select jsonb_agg(jsonb_build_object('study_id', l.study_id, 'note_id', l.context_id, 'relationship', l.relationship) order by l.created_at)
                 from public.smyl_clinical_evidence_context_links l
                where l.tenant_id = v_tenant and l.patient_id = v_enc.patient_id and l.context_type = 'clinical_note'
                  and l.revoked_at is null and l.context_id = any (v_note_ids)), '[]'::jsonb));
    v_rx := case when v_enc.appointment_id is null then jsonb_build_object('restricted', false, 'linked_by', 'none', 'items', '[]'::jsonb)
      else jsonb_build_object('restricted', false, 'linked_by', 'appointment',
        'items', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'folio', r.folio, 'status', r.status, 'issued_at', r.issued_at,
                   'has_antibiotic', r.has_antibiotic) order by r.issued_at)
                   from public.smyl_prescriptions r where r.tenant_id = v_tenant and r.patient_id = v_enc.patient_id
                    and r.appointment_id = v_enc.appointment_id), '[]'::jsonb)) end;
  end;

  -- Inventario: movimientos de consumo de la cita, sin costos.
  if not v_inv then v_inventory := jsonb_build_object('restricted', true);
  elsif v_enc.appointment_id is null then v_inventory := jsonb_build_object('restricted', false, 'linked_by', 'none', 'items', '[]'::jsonb);
  else
    v_inventory := jsonb_build_object('restricted', false, 'linked_by', 'appointment',
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'movement_type', m.movement_type, 'occurred_at', m.occurred_at) order by m.occurred_at)
                 from public.smyl_inventory_movements m where m.tenant_id = v_tenant and m.patient_id = v_enc.patient_id
                  and m.appointment_id = v_enc.appointment_id), '[]'::jsonb));
  end if;

  -- Cobros: importes solo con permiso y alcance financiero; sin ellos, bloque restringido (no «0»).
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
               (select count(*) from public.smyl_clinical_notes n where n.tenant_id = x.tenant_id and n.encounter_id = x.id)::integer as notes
          from public.smyl_encounters x
         where x.tenant_id = v_tenant and x.patient_id = p_patient_id
           and public.smyl_can_access_schedule_row(v_tenant, x.branch_id, x.lead_professional_id, x.patient_id)
         order by x.opened_at desc limit v_limit) e), '[]'::jsonb),
    'without_encounter', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'note_type', n.note_type, 'status', n.status,
        'appointment_id', n.appointment_id, 'created_at', n.created_at) order by n.created_at desc)
        from (select * from public.smyl_clinical_notes where tenant_id = v_tenant and patient_id = p_patient_id and encounter_id is null
               order by created_at desc limit 50) n), '[]'::jsonb));
end;
$$;

revoke all on function public.smyl_encounter_overview(uuid) from public, anon;
revoke all on function public.smyl_patient_encounters(uuid, integer) from public, anon;
grant execute on function public.smyl_encounter_overview(uuid) to authenticated;
grant execute on function public.smyl_patient_encounters(uuid, integer) to authenticated;

commit;
