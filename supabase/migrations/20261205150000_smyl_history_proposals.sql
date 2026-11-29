-- SMYL · Consulta fase 5: propuestas de actualización de antecedentes (longitudinal).
--
-- Desde una nota o una atención, una persona clínica PROPONE un cambio a los antecedentes o a la historia clínica; otra persona
-- (o la misma, si lo propuesto salió de dictado/IA y ella lo revisó) lo CONFIRMA, y solo entonces se guarda, con las mismas RPC de
-- siempre y con procedencia (nota fuente, quién propuso, quién confirmó, revisión resultante). Nada se promueve solo:
--   * un texto de dictado o de IA queda como propuesta `origin = 'dictation' | 'ai'` y NO cambia antecedentes hasta que una persona
--     con `clinical.approve` + `clinical.write` lo confirme;
--   * las propuestas hechas por una persona (`origin = 'professional'`) exigen que confirme OTRA persona;
--   * la nota firmada no se toca: la confirmación crea una revisión nueva del documento de destino.
-- Solo cambios aditivos y acotados: agregar un registro a alergias/condiciones/medicamentos, o agregar una línea fechada a un campo de
-- texto de la historia clínica. Quitar o reescribir datos NO es una propuesta (se hace con la edición normal del expediente).
begin;

create table if not exists public.smyl_history_proposals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.camila_tenants(id) on delete restrict,
  patient_id uuid not null,
  source_note_id uuid,
  encounter_id uuid,
  target text not null check (target in ('history', 'background')),
  op text not null check (op in ('add_record', 'append_text')),
  field text not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 2000),
  base_revision integer not null default 0 check (base_revision >= 0),
  origin text not null check (origin in ('professional', 'dictation', 'ai')),
  status text not null default 'proposed' check (status in ('proposed', 'confirmed', 'rejected', 'withdrawn')),
  idempotency_key uuid not null,
  proposed_by uuid not null references auth.users(id) on delete restrict,
  proposed_at timestamptz not null default now(),
  decided_by uuid references auth.users(id) on delete restrict,
  decided_at timestamptz,
  decision_note text not null default '' check (char_length(decision_note) <= 500),
  applied_revision integer,
  unique (tenant_id, id),
  unique (tenant_id, idempotency_key),
  check ((target = 'history' and op = 'add_record' and field in ('allergy_records', 'condition_records', 'medication_records'))
      or (target = 'background' and op = 'append_text' and field in ('family_notes', 'soft_tissue', 'tmj', 'other'))),
  check ((status = 'proposed' and decided_by is null and decided_at is null and applied_revision is null)
      or (status = 'confirmed' and decided_by is not null and decided_at is not null and applied_revision is not null)
      or (status in ('rejected', 'withdrawn') and decided_by is not null and decided_at is not null and applied_revision is null)),
  foreign key (tenant_id, patient_id) references public.camila_pacientes(tenant_id, id) on delete restrict,
  foreign key (tenant_id, source_note_id) references public.smyl_clinical_notes(tenant_id, id) on delete restrict,
  foreign key (tenant_id, encounter_id) references public.smyl_encounters(tenant_id, id) on delete restrict
);
create index if not exists smyl_history_proposals_patient_idx on public.smyl_history_proposals(tenant_id, patient_id, status, proposed_at desc);

alter table public.smyl_history_proposals enable row level security;
drop policy if exists smyl_history_proposals_read on public.smyl_history_proposals;
create policy smyl_history_proposals_read on public.smyl_history_proposals for select to authenticated
  using (public.smyl_has_permission(tenant_id, 'clinical.read') and public.smyl_can_access_patient(tenant_id, patient_id, 'clinical'));
revoke all on public.smyl_history_proposals from public, anon, authenticated;
grant select on public.smyl_history_proposals to authenticated;

-- Una propuesta decidida no cambia; el contenido nunca cambia.
create or replace function public.smyl_history_proposal_guard()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '55000', message = 'Las propuestas no se eliminan.';
  end if;
  if old.status <> 'proposed' then
    raise exception using errcode = '55000', message = 'La propuesta ya fue decidida.';
  end if;
  if new.tenant_id is distinct from old.tenant_id or new.patient_id is distinct from old.patient_id
     or new.source_note_id is distinct from old.source_note_id or new.encounter_id is distinct from old.encounter_id
     or new.target is distinct from old.target or new.op is distinct from old.op or new.field is distinct from old.field
     or new.payload is distinct from old.payload or new.base_revision is distinct from old.base_revision
     or new.origin is distinct from old.origin or new.idempotency_key is distinct from old.idempotency_key
     or new.proposed_by is distinct from old.proposed_by or new.proposed_at is distinct from old.proposed_at then
    raise exception using errcode = '55000', message = 'El contenido de la propuesta no se edita.';
  end if;
  return new;
end;
$$;
drop trigger if exists smyl_history_proposal_guard on public.smyl_history_proposals;
create trigger smyl_history_proposal_guard before update or delete on public.smyl_history_proposals
  for each row execute function public.smyl_history_proposal_guard();
drop trigger if exists smyl_history_proposals_audit on public.smyl_history_proposals;
create trigger smyl_history_proposals_audit after insert or update on public.smyl_history_proposals
  for each row execute function public.smyl_audit_row();

-- Campo principal de cada tipo de registro (el que no puede venir vacío) y campos permitidos.
create or replace function public.smyl_history_record_clean(p_field text, p_payload jsonb)
returns jsonb language plpgsql immutable set search_path = pg_catalog as $$
declare
  v_keys text[]; v_primary text; v_out jsonb := '{}'::jsonb; v_key text;
begin
  if p_field = 'allergy_records' then v_keys := array['substance', 'reaction', 'severity']; v_primary := 'substance';
  elsif p_field = 'condition_records' then v_keys := array['name', 'diagnosed_at', 'status']; v_primary := 'name';
  elsif p_field = 'medication_records' then v_keys := array['name', 'dose', 'frequency', 'changed_at']; v_primary := 'name';
  else return null; end if;
  foreach v_key in array v_keys loop
    if jsonb_typeof(p_payload -> v_key) in ('string', 'number') then
      v_out := v_out || jsonb_build_object(v_key, left(btrim(p_payload ->> v_key), case when v_key = v_primary then 120 else 200 end));
    end if;
  end loop;
  if coalesce(v_out ->> v_primary, '') = '' then return null; end if;
  return v_out;
end;
$$;

create or replace function public.smyl_propose_history_change(
  p_patient_id uuid,
  p_source_note_id uuid,
  p_target text,
  p_op text,
  p_field text,
  p_payload jsonb,
  p_origin text,
  p_idempotency_key uuid,
  p_encounter_id uuid default null
) returns public.smyl_history_proposals
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_row public.smyl_history_proposals;
  v_payload jsonb;
  v_base integer := 0;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'clinical.write')
     or not public.smyl_can_access_patient(v_tenant, p_patient_id, 'clinical') then
    raise exception using errcode = '42501', message = 'No tienes permiso para proponer cambios a los antecedentes de este paciente.';
  end if;
  if p_idempotency_key is null or p_origin not in ('professional', 'dictation', 'ai') then
    raise exception using errcode = '22023', message = 'La propuesta no es válida.';
  end if;
  select * into v_row from public.smyl_history_proposals where tenant_id = v_tenant and idempotency_key = p_idempotency_key;
  if found then
    if v_row.patient_id <> p_patient_id then raise exception using errcode = '23505', message = 'Esa clave ya pertenece a otra propuesta.'; end if;
    return v_row;
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception using errcode = '22023', message = 'La propuesta no es válida.';
  end if;
  if p_target = 'history' and p_op = 'add_record' and p_field in ('allergy_records', 'condition_records', 'medication_records') then
    v_payload := public.smyl_history_record_clean(p_field, p_payload);
    if v_payload is null then raise exception using errcode = '22023', message = 'Falta el dato principal del registro.'; end if;
    select coalesce(max(h.revision), 0) into v_base from public.smyl_patient_histories h where h.tenant_id = v_tenant and h.patient_id = p_patient_id;
  elsif p_target = 'background' and p_op = 'append_text' and p_field in ('family_notes', 'soft_tissue', 'tmj', 'other') then
    if jsonb_typeof(p_payload -> 'text') <> 'string' or char_length(btrim(p_payload ->> 'text')) < 3 then
      raise exception using errcode = '22023', message = 'Escribe el texto que se agregará.';
    end if;
    v_payload := jsonb_build_object('text', left(btrim(p_payload ->> 'text'), 1000));
    select coalesce(max(b.revision), 0) into v_base from public.smyl_patient_clinical_background b where b.tenant_id = v_tenant and b.patient_id = p_patient_id;
  else
    raise exception using errcode = '22023', message = 'Ese cambio no se puede proponer: solo se agregan registros o líneas de texto.';
  end if;
  if p_source_note_id is not null and not exists (
       select 1 from public.smyl_clinical_notes n where n.tenant_id = v_tenant and n.id = p_source_note_id and n.patient_id = p_patient_id) then
    raise exception using errcode = '23514', message = 'La nota fuente no pertenece a este paciente.';
  end if;
  if p_encounter_id is not null and not exists (
       select 1 from public.smyl_encounters e where e.tenant_id = v_tenant and e.id = p_encounter_id and e.patient_id = p_patient_id) then
    raise exception using errcode = '23514', message = 'La atención no pertenece a este paciente.';
  end if;
  insert into public.smyl_history_proposals(tenant_id, patient_id, source_note_id, encounter_id, target, op, field, payload, base_revision, origin, idempotency_key, proposed_by)
  values (v_tenant, p_patient_id, p_source_note_id, p_encounter_id, p_target, p_op, p_field, v_payload, v_base, p_origin, p_idempotency_key, auth.uid())
  returning * into v_row;
  return v_row;
end;
$$;

-- Retira la propuesta (solo quien la hizo, mientras siga propuesta).
create or replace function public.smyl_withdraw_history_proposal(p_id uuid)
returns public.smyl_history_proposals
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_row public.smyl_history_proposals;
begin
  select * into v_row from public.smyl_history_proposals where tenant_id = v_tenant and id = p_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'La propuesta no existe.'; end if;
  if v_row.proposed_by <> auth.uid() then raise exception using errcode = '42501', message = 'Solo quien hizo la propuesta puede retirarla.'; end if;
  if v_row.status <> 'proposed' then return v_row; end if;
  update public.smyl_history_proposals set status = 'withdrawn', decided_by = auth.uid(), decided_at = now()
   where tenant_id = v_tenant and id = p_id returning * into v_row;
  return v_row;
end;
$$;

-- Confirma o rechaza. Confirmar aplica el cambio con las RPC de guardado de siempre (misma validación, versión nueva con quien confirma).
create or replace function public.smyl_decide_history_proposal(p_id uuid, p_decision text, p_note text default '')
returns public.smyl_history_proposals
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_row public.smyl_history_proposals;
  v_note text := left(btrim(coalesce(p_note, '')), 500);
  v_doc jsonb; v_rev integer := 0; v_clean jsonb; v_list jsonb; v_names text; v_key text; v_flag text; v_status text; v_text text; v_saved integer;
begin
  if p_decision not in ('confirm', 'reject') then raise exception using errcode = '22023', message = 'La decisión no es válida.'; end if;
  select * into v_row from public.smyl_history_proposals where tenant_id = v_tenant and id = p_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'La propuesta no existe.'; end if;
  if not public.smyl_has_permission(v_tenant, 'clinical.approve') or not public.smyl_can_access_patient(v_tenant, v_row.patient_id, 'clinical') then
    raise exception using errcode = '42501', message = 'No tienes permiso para decidir sobre este cambio.';
  end if;
  if v_row.status <> 'proposed' then raise exception using errcode = '23514', message = 'La propuesta ya fue decidida.'; end if;
  if p_decision = 'reject' then
    update public.smyl_history_proposals set status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = v_note
     where tenant_id = v_tenant and id = p_id returning * into v_row;
    return v_row;
  end if;
  if v_row.origin = 'professional' and v_row.proposed_by = auth.uid() then
    raise exception using errcode = '42501', message = 'Otra persona clínica debe confirmar un cambio que tú propusiste.';
  end if;
  if not public.smyl_has_permission(v_tenant, 'clinical.write') then
    raise exception using errcode = '42501', message = 'Para confirmar necesitas permiso de edición clínica.';
  end if;

  if v_row.target = 'history' then
    perform pg_advisory_xact_lock(hashtextextended(v_tenant::text || ':' || v_row.patient_id::text || ':history', 0));
    select h.revision, h.document into v_rev, v_doc from public.smyl_patient_histories h where h.tenant_id = v_tenant and h.patient_id = v_row.patient_id;
    if not found then v_rev := 0; v_doc := '{}'::jsonb; end if;
    v_clean := public.smyl_history_record_clean(v_row.field, v_row.payload);
    v_key := case v_row.field when 'allergy_records' then 'substance' else 'name' end;
    v_list := coalesce(v_doc -> v_row.field, '[]'::jsonb);
    if jsonb_typeof(v_list) <> 'array' then v_list := '[]'::jsonb; end if;
    if not exists (select 1 from jsonb_array_elements(v_list) e where lower(btrim(e ->> v_key)) = lower(v_clean ->> v_key)) then
      v_list := v_list || jsonb_build_array(v_clean);
    end if;
    v_doc := v_doc || jsonb_build_object(v_row.field, v_list);
    -- Lista corta heredada (alergias/condiciones/medicamentos) y estado: se mantienen en sincronía con los registros.
    v_flag := case v_row.field when 'allergy_records' then 'allergies' when 'condition_records' then 'conditions' else 'medications' end;
    select coalesce(jsonb_agg(e ->> v_key), '[]'::jsonb) into v_list from jsonb_array_elements(v_doc -> v_row.field) e where coalesce(e ->> v_key, '') <> '';
    v_doc := v_doc || jsonb_build_object(v_flag, v_list, v_flag || '_status', 'yes');
    v_saved := (public.smyl_save_patient_history(v_row.patient_id, v_rev, v_doc)).revision;
  else
    perform pg_advisory_xact_lock(hashtextextended(v_tenant::text || ':' || v_row.patient_id::text || ':background', 0));
    select b.revision, b.document into v_rev, v_doc from public.smyl_patient_clinical_background b where b.tenant_id = v_tenant and b.patient_id = v_row.patient_id;
    if not found then v_rev := 0; v_doc := '{}'::jsonb; end if;
    v_text := coalesce(v_doc ->> v_row.field, '');
    v_text := case when v_text = '' then '' else v_text || E'\n' end || to_char(now() at time zone 'utc', 'YYYY-MM-DD') || ': ' || (v_row.payload ->> 'text');
    v_doc := v_doc || jsonb_build_object(v_row.field, left(v_text, 3000));
    v_saved := public.smyl_save_clinical_background(v_row.patient_id, v_rev, v_doc);
  end if;

  update public.smyl_history_proposals set status = 'confirmed', decided_by = auth.uid(), decided_at = now(), decision_note = v_note, applied_revision = v_saved
   where tenant_id = v_tenant and id = p_id returning * into v_row;
  return v_row;
end;
$$;

revoke all on function public.smyl_history_proposal_guard() from public, anon, authenticated;
revoke all on function public.smyl_history_record_clean(text, jsonb) from public, anon, authenticated;
revoke all on function public.smyl_propose_history_change(uuid, uuid, text, text, text, jsonb, text, uuid, uuid) from public, anon;
revoke all on function public.smyl_withdraw_history_proposal(uuid) from public, anon;
revoke all on function public.smyl_decide_history_proposal(uuid, text, text) from public, anon;
grant execute on function public.smyl_propose_history_change(uuid, uuid, text, text, text, jsonb, text, uuid, uuid) to authenticated;
grant execute on function public.smyl_withdraw_history_proposal(uuid) to authenticated;
grant execute on function public.smyl_decide_history_proposal(uuid, text, text) to authenticated;

commit;
