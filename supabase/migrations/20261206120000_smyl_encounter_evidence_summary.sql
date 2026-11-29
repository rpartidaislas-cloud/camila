-- SMYL · Revisión profesional fase 3: la evidencia ligada se ve dentro de cada Atención.
--
-- Sólo lectura. Resume `smyl_encounter_evidence_links` (fase 2) con el nombre y la fecha de cada fuente para el bloque
-- «Evidencia» del panel de Atenciones. La relación radiografía → cita se obtiene así (radiografía → vínculo → Atención → cita),
-- sin agregar columnas a `smyl_radiograph_sources` (sus archivos son inmutables) ni duplicar datos.
-- Mismo control de acceso que `smyl_encounter_overview`. Si una fuente ya no existe (archivada o reemplazada), se muestra
-- como «no disponible»: el vínculo histórico no se oculta.
-- Aditiva e idempotente. Requiere 20261206110000_smyl_encounter_evidence.sql.
begin;

create or replace function public.smyl_encounter_evidence_summary(p_encounter_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_enc public.smyl_encounters;
begin
  select * into v_enc from public.smyl_encounters where tenant_id = v_tenant and id = p_encounter_id;
  if v_tenant is null or not found
     or not public.smyl_has_permission(v_tenant, 'clinical.read')
     or not public.smyl_can_access_patient(v_tenant, v_enc.patient_id, 'clinical')
     or not public.smyl_can_access_schedule_row(v_tenant, v_enc.branch_id, v_enc.lead_professional_id, v_enc.patient_id) then
    raise exception using errcode = '42501', message = 'No tienes acceso a esta atención.';
  end if;

  return jsonb_build_object(
    'encounter_id', v_enc.id,
    'status', v_enc.status,
    'appointment_id', v_enc.appointment_id,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
               'source_type', l.source_type,
               'source_id', l.source_id,
               'linked_at', l.linked_at,
               'kind', coalesce(src.kind, 'unknown'),
               'label', src.label,
               'date', src.taken_on,
               'available', src.kind is not null)
             order by l.linked_at)
        from public.smyl_encounter_evidence_links l
        left join lateral (
          select case f.category when 'clinical_photo' then 'photograph' when 'radiograph' then 'radiograph' else 'document' end as kind,
                 f.display_name as label, (f.captured_at at time zone 'UTC')::date::text as taken_on
            from public.smyl_patient_files f
           where l.source_type = 'patient_file' and f.tenant_id = l.tenant_id and f.patient_id = l.patient_id and f.id::text = l.source_id
          union all
          select case s.modality when 'photograph' then 'photograph' when 'radiograph_2d' then 'radiograph' else 'document' end,
                 s.display_name, (s.acquired_at at time zone 'UTC')::date::text
            from public.smyl_clinical_evidence_studies s
           where l.source_type = 'clinical_photo_study' and s.tenant_id = l.tenant_id and s.patient_id = l.patient_id and s.id::text = l.source_id
          union all
          select 'radiograph', nullif(st ->> 'label', ''), nullif(st ->> 'date', '')
            from public.smyl_dental_records r,
                 jsonb_array_elements(case when jsonb_typeof(r.document -> 'studies') = 'array' then r.document -> 'studies' else '[]'::jsonb end) st
           where l.source_type = 'dental_record' and r.tenant_id = l.tenant_id and r.patient_id = l.patient_id and st ->> 'id' = l.source_id
          limit 1
        ) src on true
       where l.tenant_id = v_tenant and l.encounter_id = v_enc.id and l.revoked_at is null), '[]'::jsonb));
end;
$$;

revoke all on function public.smyl_encounter_evidence_summary(uuid) from public, anon;
grant execute on function public.smyl_encounter_evidence_summary(uuid) to authenticated;

commit;
