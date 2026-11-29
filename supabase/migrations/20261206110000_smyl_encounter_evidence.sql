-- SMYL · Revisión profesional fase 2: evidencia ligada a la Atención.
--
-- Una Atención (`smyl_encounters`) es la evaluación de un día. Hasta ahora la revisión profesional contaba los pendientes de
-- TODA la evidencia del paciente, así que una radiografía vieja sin revisar bloqueaba la evaluación de hoy.
-- Esta tabla sólo dice «esta evidencia forma parte de esta Atención»:
--   * no copia archivos ni hallazgos (liga por fuente + id, igual que las categorías de evidencia);
--   * no cambia la evidencia, su revisión ni sus decisiones de IA;
--   * sólo se liga o se quita mientras la Atención está abierta; una Atención cerrada queda fija;
--   * no se borra: quitar un vínculo lo revoca (queda auditado);
--   * la fuente debe existir y ser del mismo paciente.
-- Aditiva e idempotente. Requiere 20261205120000_smyl_encounters.sql.
begin;

create table if not exists public.smyl_encounter_evidence_links (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.camila_tenants(id) on delete restrict,
  patient_id uuid not null,
  encounter_id uuid not null,
  source_type text not null check (source_type in ('patient_file', 'clinical_photo_study', 'dental_record')),
  source_id text not null check (char_length(btrim(source_id)) between 1 and 120),
  linked_at timestamptz not null default clock_timestamp(),
  linked_by uuid not null references auth.users(id) on delete restrict,
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete restrict,
  check ((revoked_at is null) = (revoked_by is null)),
  foreign key (tenant_id, patient_id) references public.camila_pacientes(tenant_id, id) on delete restrict,
  foreign key (tenant_id, encounter_id) references public.smyl_encounters(tenant_id, id) on delete restrict
);
create unique index if not exists smyl_encounter_evidence_links_active_uq
  on public.smyl_encounter_evidence_links(tenant_id, encounter_id, source_type, source_id) where revoked_at is null;
create index if not exists smyl_encounter_evidence_links_patient_idx
  on public.smyl_encounter_evidence_links(tenant_id, patient_id, encounter_id) where revoked_at is null;

alter table public.smyl_encounter_evidence_links enable row level security;
drop policy if exists smyl_encounter_evidence_links_read on public.smyl_encounter_evidence_links;
create policy smyl_encounter_evidence_links_read on public.smyl_encounter_evidence_links
  for select to authenticated
  using (
    public.smyl_has_permission(tenant_id, 'clinical.read')
    and public.smyl_can_access_patient(tenant_id, patient_id, 'clinical')
    and exists (
      select 1 from public.smyl_encounters e
       where e.tenant_id = smyl_encounter_evidence_links.tenant_id
         and e.id = smyl_encounter_evidence_links.encounter_id
         and public.smyl_can_access_schedule_row(e.tenant_id, e.branch_id, e.lead_professional_id, e.patient_id)
    )
  );
revoke all on public.smyl_encounter_evidence_links from public, anon, authenticated;
grant select on public.smyl_encounter_evidence_links to authenticated;

-- Sin borrados; lo único que cambia es la revocación, una sola vez.
create or replace function public.smyl_encounter_evidence_link_guard()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '55000', message = 'Los vínculos de una atención no se borran; se quitan.';
  end if;
  if old.revoked_at is null and new.revoked_at is not null and new.revoked_by is not null
     and (to_jsonb(new) - 'revoked_at' - 'revoked_by') = (to_jsonb(old) - 'revoked_at' - 'revoked_by') then
    return new;
  end if;
  raise exception using errcode = '55000', message = 'Un vínculo de atención sólo puede quitarse una vez.';
end;
$$;
drop trigger if exists smyl_encounter_evidence_link_guard on public.smyl_encounter_evidence_links;
create trigger smyl_encounter_evidence_link_guard before update or delete on public.smyl_encounter_evidence_links
  for each row execute function public.smyl_encounter_evidence_link_guard();
drop trigger if exists smyl_encounter_evidence_links_audit on public.smyl_encounter_evidence_links;
create trigger smyl_encounter_evidence_links_audit after insert or update on public.smyl_encounter_evidence_links
  for each row execute function public.smyl_audit_row();

-- Liga (p_active = true) o quita (false) una evidencia de la Atención abierta. Idempotente.
create or replace function public.smyl_set_encounter_evidence(
  p_encounter_id uuid,
  p_source_type text,
  p_source_id text,
  p_active boolean default true
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_enc public.smyl_encounters;
  v_source text := btrim(coalesce(p_source_id, ''));
  v_link public.smyl_encounter_evidence_links;
  v_exists boolean;
begin
  if p_source_type not in ('patient_file', 'clinical_photo_study', 'dental_record')
     or char_length(v_source) not between 1 and 120 then
    raise exception using errcode = '22023', message = 'La evidencia no es válida.';
  end if;
  select * into v_enc from public.smyl_encounters where tenant_id = v_tenant and id = p_encounter_id for update;
  if v_tenant is null or not found then
    raise exception using errcode = 'P0002', message = 'La atención no existe.';
  end if;
  if not public.smyl_has_permission(v_tenant, 'clinical.write')
     or not public.smyl_can_access_patient(v_tenant, v_enc.patient_id, 'clinical')
     or not public.smyl_can_access_schedule_row(v_tenant, v_enc.branch_id, v_enc.lead_professional_id, v_enc.patient_id) then
    raise exception using errcode = '42501', message = 'No tienes permiso para cambiar la evidencia de esta atención.';
  end if;
  if v_enc.status <> 'open' then
    raise exception using errcode = '55000', message = 'La atención está cerrada; su evidencia ya no cambia.';
  end if;

  if coalesce(p_active, true) then
    -- La fuente debe existir y ser de este paciente.
    if p_source_type = 'patient_file' then
      select exists (select 1 from public.smyl_patient_files f
                      where f.tenant_id = v_tenant and f.patient_id = v_enc.patient_id and f.id::text = v_source) into v_exists;
    elsif p_source_type = 'clinical_photo_study' then
      select exists (select 1 from public.smyl_clinical_evidence_studies s
                      where s.tenant_id = v_tenant and s.patient_id = v_enc.patient_id and s.id::text = v_source) into v_exists;
    else
      select exists (select 1 from public.smyl_dental_records r,
                            jsonb_array_elements(case when jsonb_typeof(r.document -> 'studies') = 'array' then r.document -> 'studies' else '[]'::jsonb end) st
                      where r.tenant_id = v_tenant and r.patient_id = v_enc.patient_id and st ->> 'id' = v_source) into v_exists;
    end if;
    if not coalesce(v_exists, false) then
      raise exception using errcode = '23503', message = 'La evidencia no pertenece a este paciente.';
    end if;
    select * into v_link from public.smyl_encounter_evidence_links
     where tenant_id = v_tenant and encounter_id = v_enc.id and source_type = p_source_type and source_id = v_source and revoked_at is null;
    if not found then
      insert into public.smyl_encounter_evidence_links(tenant_id, patient_id, encounter_id, source_type, source_id, linked_by)
      values (v_tenant, v_enc.patient_id, v_enc.id, p_source_type, v_source, auth.uid())
      returning * into v_link;
    end if;
  else
    update public.smyl_encounter_evidence_links
       set revoked_at = clock_timestamp(), revoked_by = auth.uid()
     where tenant_id = v_tenant and encounter_id = v_enc.id and source_type = p_source_type and source_id = v_source and revoked_at is null
    returning * into v_link;
  end if;

  return jsonb_build_object('encounterId', v_enc.id, 'sourceType', p_source_type, 'sourceId', v_source,
                            'active', coalesce(p_active, true), 'linkId', v_link.id);
end;
$$;

revoke all on function public.smyl_set_encounter_evidence(uuid, text, text, boolean) from public, anon;
grant execute on function public.smyl_set_encounter_evidence(uuid, text, text, boolean) to authenticated;

commit;
