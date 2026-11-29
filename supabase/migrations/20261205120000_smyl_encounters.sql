-- SMYL · Consulta fase 2: ancla mínima de atención (`smyl_encounters`).
--
-- Una atención es el «hoy, en este consultorio, con este paciente». Hasta ahora ese contexto vivía solo en el navegador
-- (`endVisit()` no escribía nada) y cada nota/procedimiento se ataba, a lo más, a una cita. La atención:
--   * NO copia nada de la cita ni cambia su estado (cerrarla no toca Agenda);
--   * NO crea citas, avisos ni pendientes de cobro (una atención sin cita es válida);
--   * exige sucursal (se hereda de la cita; sin cita, de la única sucursal del usuario o la que indique);
--   * es idempotente: la misma clave devuelve la misma atención y una cita tiene como máximo UNA atención abierta,
--     aunque se abra desde dos pestañas.
-- Se liga a las notas (`encounter_id`, nullable: lo histórico no cambia) y a las realizaciones. Las notas con cita se ligan
-- solas a la atención abierta de esa cita; las demás, con `smyl_link_note_to_encounter`.
begin;

create table if not exists public.smyl_encounters (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.camila_tenants(id) on delete restrict,
  patient_id uuid not null,
  branch_id uuid not null,
  appointment_id uuid,
  lead_professional_id uuid,
  source text not null check (source in ('appointment', 'walk_in', 'consulta', 'tratamiento', 'legacy')),
  status text not null default 'open' check (status in ('open', 'closed')),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 80),
  revision integer not null default 1 check (revision > 0),
  opened_at timestamptz not null default now(),
  opened_by uuid not null references auth.users(id) on delete restrict,
  closed_at timestamptz,
  closed_by uuid references auth.users(id) on delete restrict,
  unique (tenant_id, id),
  unique (tenant_id, idempotency_key),
  check ((status = 'open' and closed_at is null) or (status = 'closed' and closed_at is not null)),
  check ((source = 'appointment') = (appointment_id is not null)),
  foreign key (tenant_id, patient_id) references public.camila_pacientes(tenant_id, id) on delete restrict,
  foreign key (tenant_id, branch_id) references public.smyl_branches(tenant_id, id) on delete restrict,
  foreign key (tenant_id, appointment_id) references public.smyl_appointments(tenant_id, id) on delete restrict,
  foreign key (tenant_id, lead_professional_id) references public.smyl_professionals(tenant_id, id) on delete restrict
);
-- Una cita, una sola atención abierta (respaldo de la serialización de `smyl_open_encounter`).
create unique index if not exists smyl_encounters_open_appointment_uq
  on public.smyl_encounters(tenant_id, appointment_id) where appointment_id is not null and status = 'open';
create index if not exists smyl_encounters_patient_idx
  on public.smyl_encounters(tenant_id, patient_id, status, opened_at desc);

alter table public.smyl_encounters enable row level security;
drop policy if exists smyl_encounters_read on public.smyl_encounters;
create policy smyl_encounters_read on public.smyl_encounters
  for select to authenticated
  using (
    public.smyl_has_permission(tenant_id, 'clinical.read')
    and public.smyl_can_access_patient(tenant_id, patient_id, 'clinical')
    and public.smyl_can_access_schedule_row(tenant_id, branch_id, lead_professional_id, patient_id)
  );
revoke all on public.smyl_encounters from public, anon, authenticated;
grant select on public.smyl_encounters to authenticated;

create or replace function public.smyl_encounter_guard()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '55000', message = 'La atención no se elimina.';
  end if;
  if new.tenant_id is distinct from old.tenant_id or new.patient_id is distinct from old.patient_id
     or new.branch_id is distinct from old.branch_id or new.appointment_id is distinct from old.appointment_id
     or new.source is distinct from old.source or new.idempotency_key is distinct from old.idempotency_key
     or new.opened_at is distinct from old.opened_at or new.opened_by is distinct from old.opened_by then
    raise exception using errcode = '55000', message = 'El origen de la atención es inmutable.';
  end if;
  if old.status = 'closed' and new.status is distinct from 'closed' then
    raise exception using errcode = '55000', message = 'Una atención cerrada no se reabre.';
  end if;
  return new;
end;
$$;
drop trigger if exists smyl_encounter_guard on public.smyl_encounters;
create trigger smyl_encounter_guard before update or delete on public.smyl_encounters
  for each row execute function public.smyl_encounter_guard();
drop trigger if exists smyl_encounters_audit on public.smyl_encounters;
create trigger smyl_encounters_audit after insert or update on public.smyl_encounters
  for each row execute function public.smyl_audit_row();

-- Abre (o recupera) la atención. No crea citas, avisos ni cobros.
create or replace function public.smyl_open_encounter(
  p_patient_id uuid,
  p_appointment_id uuid default null,
  p_branch_id uuid default null,
  p_idempotency_key text default null,
  p_source text default 'walk_in'
) returns public.smyl_encounters
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_appt record;
  v_branch uuid := p_branch_id;
  v_source text;
  v_row public.smyl_encounters;
  v_branches uuid[];
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'clinical.write')
     or not public.smyl_can_access_patient(v_tenant, p_patient_id, 'clinical') then
    raise exception using errcode = '42501', message = 'No tienes permiso para abrir una atención de este paciente.';
  end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 80 then
    raise exception using errcode = '22023', message = 'Falta la clave de la atención.';
  end if;

  -- Reintento con la misma clave: la misma atención (y del mismo paciente).
  select * into v_row from public.smyl_encounters where tenant_id = v_tenant and idempotency_key = p_idempotency_key;
  if found then
    if v_row.patient_id <> p_patient_id then
      raise exception using errcode = '23505', message = 'Esa clave ya pertenece a la atención de otro paciente.';
    end if;
    return v_row;
  end if;

  if p_appointment_id is not null then
    -- Serializa la apertura por cita: dos pestañas no crean dos atenciones.
    perform pg_advisory_xact_lock(hashtextextended(v_tenant::text || ':' || p_appointment_id::text, 0));
    select a.id, a.patient_id, a.branch_id, a.status into v_appt
      from public.smyl_appointments a where a.tenant_id = v_tenant and a.id = p_appointment_id;
    if not found or v_appt.patient_id is distinct from p_patient_id then
      raise exception using errcode = '23514', message = 'La cita no pertenece a este paciente.';
    end if;
    if v_appt.status in ('cancelled', 'no_show') then
      raise exception using errcode = '23514', message = 'La cita está cancelada o el paciente no asistió.';
    end if;
    if v_branch is not null and v_appt.branch_id is not null and v_branch <> v_appt.branch_id then
      raise exception using errcode = '23514', message = 'La sucursal no coincide con la de la cita.';
    end if;
    v_branch := coalesce(v_appt.branch_id, v_branch);
    select * into v_row from public.smyl_encounters
     where tenant_id = v_tenant and appointment_id = p_appointment_id and status = 'open';
    if found then return v_row; end if;
    v_source := 'appointment';
  else
    v_source := case when p_source in ('walk_in', 'consulta', 'tratamiento') then p_source else 'walk_in' end;
  end if;

  if v_branch is null then
    select array_agg(mb.branch_id) into v_branches
      from public.smyl_member_branches mb where mb.tenant_id = v_tenant and mb.user_id = auth.uid();
    if coalesce(array_length(v_branches, 1), 0) = 1 then v_branch := v_branches[1]; end if;
  end if;
  if v_branch is null then
    raise exception using errcode = '22023', message = 'Elige la sucursal de la atención.';
  end if;
  if not exists (select 1 from public.smyl_branches b where b.tenant_id = v_tenant and b.id = v_branch) then
    raise exception using errcode = 'P0002', message = 'La sucursal no existe.';
  end if;

  insert into public.smyl_encounters(tenant_id, patient_id, branch_id, appointment_id, lead_professional_id, source, idempotency_key, opened_by)
  values (v_tenant, p_patient_id, v_branch, p_appointment_id, public.smyl_current_professional_id(v_tenant), v_source, p_idempotency_key, auth.uid())
  returning * into v_row;
  return v_row;
end;
$$;

-- Cierra la atención. No cambia el estado de la cita (sigue siendo de Agenda). Idempotente.
create or replace function public.smyl_close_encounter(p_encounter_id uuid)
returns public.smyl_encounters
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_row public.smyl_encounters;
begin
  select * into v_row from public.smyl_encounters where tenant_id = v_tenant and id = p_encounter_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'La atención no existe.'; end if;
  if not public.smyl_has_permission(v_tenant, 'clinical.write')
     or not public.smyl_can_access_patient(v_tenant, v_row.patient_id, 'clinical') then
    raise exception using errcode = '42501', message = 'No tienes permiso para cerrar esta atención.';
  end if;
  if v_row.status = 'closed' then return v_row; end if;
  update public.smyl_encounters
     set status = 'closed', closed_at = now(), closed_by = auth.uid(), revision = revision + 1
   where tenant_id = v_tenant and id = p_encounter_id returning * into v_row;
  return v_row;
end;
$$;

-- Para reanudar: la atención abierta de la cita o, sin cita, la más reciente que abrió esta persona.
create or replace function public.smyl_find_open_encounter(p_patient_id uuid, p_appointment_id uuid default null)
returns public.smyl_encounters
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_row public.smyl_encounters;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'clinical.read')
     or not public.smyl_can_access_patient(v_tenant, p_patient_id, 'clinical') then
    return null;
  end if;
  if p_appointment_id is not null then
    select * into v_row from public.smyl_encounters
     where tenant_id = v_tenant and patient_id = p_patient_id and appointment_id = p_appointment_id and status = 'open';
  else
    select * into v_row from public.smyl_encounters
     where tenant_id = v_tenant and patient_id = p_patient_id and status = 'open' and opened_by = auth.uid()
     order by opened_at desc limit 1;
  end if;
  if not found then return null; end if;
  return v_row;
end;
$$;

-- Notas y realizaciones apuntan a la atención (nullable: lo histórico no cambia).
alter table public.smyl_clinical_notes add column if not exists encounter_id uuid;
alter table public.smyl_procedure_performances add column if not exists encounter_id uuid;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'smyl_clinical_notes_encounter_fk') then
    alter table public.smyl_clinical_notes add constraint smyl_clinical_notes_encounter_fk
      foreign key (tenant_id, encounter_id) references public.smyl_encounters(tenant_id, id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'smyl_procedure_performances_encounter_fk') then
    alter table public.smyl_procedure_performances add constraint smyl_procedure_performances_encounter_fk
      foreign key (tenant_id, encounter_id) references public.smyl_encounters(tenant_id, id) on delete restrict;
  end if;
end $$;
create index if not exists smyl_clinical_notes_encounter_idx on public.smyl_clinical_notes(tenant_id, encounter_id) where encounter_id is not null;

-- La nota hereda la atención: con cita se liga sola a la atención ABIERTA de esa cita; con `encounter_id` explícito se valida.
-- Una vez puesto, no cambia (ni a otra atención ni a nulo).
create or replace function public.smyl_note_encounter_guard()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_enc public.smyl_encounters;
begin
  if tg_op = 'INSERT' then
    if new.encounter_id is null and new.appointment_id is not null then
      select e.id into new.encounter_id from public.smyl_encounters e
       where e.tenant_id = new.tenant_id and e.patient_id = new.patient_id and e.appointment_id = new.appointment_id and e.status = 'open';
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
drop trigger if exists smyl_note_encounter_guard on public.smyl_clinical_notes;
create trigger smyl_note_encounter_guard before insert or update on public.smyl_clinical_notes
  for each row execute function public.smyl_note_encounter_guard();

create or replace function public.smyl_link_note_to_encounter(p_note_id uuid, p_encounter_id uuid)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_note record;
begin
  select n.id, n.patient_id, n.encounter_id into v_note from public.smyl_clinical_notes n where n.tenant_id = v_tenant and n.id = p_note_id;
  if not found then raise exception using errcode = 'P0002', message = 'La nota no existe.'; end if;
  if not public.smyl_has_permission(v_tenant, 'clinical.write')
     or not public.smyl_can_access_patient(v_tenant, v_note.patient_id, 'clinical') then
    raise exception using errcode = '42501', message = 'No tienes permiso para ligar esta nota.';
  end if;
  if v_note.encounter_id = p_encounter_id then return p_encounter_id; end if;
  update public.smyl_clinical_notes set encounter_id = p_encounter_id where tenant_id = v_tenant and id = p_note_id;
  return p_encounter_id;
end;
$$;

-- La realización hereda la atención de su nota (misma proyección de la fase 1, con `encounter_id`).
create or replace function public.smyl_project_procedure_performance()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_note record;
  v_tooth text;
  v_sites jsonb := '[]'::jsonb;
begin
  if new.status <> 'completed' or old.status = 'completed' then return new; end if;
  select n.signed_hash, n.signed_at, n.signed_by, n.document, n.encounter_id into v_note
    from public.smyl_clinical_notes n
   where n.tenant_id = new.tenant_id and n.id = new.clinical_note_id;
  v_tooth := nullif(btrim(coalesce(v_note.document #>> '{procedure,site,tooth}', '')), '');
  if v_tooth is not null then
    select coalesce(jsonb_agg(btrim(s)) filter (where btrim(s) <> ''), '[]'::jsonb) into v_sites
      from unnest(regexp_split_to_array(v_tooth, '\s*(,|\sy\s)\s*')) as s;
  end if;
  insert into public.smyl_procedure_performances(
    tenant_id, patient_id, treatment_id, execution_id, proposal_id, proposal_item_id, note_id, kind, quantity, sites,
    performed_at, branch_id, professional_id, informed_consent_id, note_signed_hash, encounter_id, created_by)
  values (new.tenant_id, new.patient_id, new.treatment_id, new.id, new.proposal_id, new.proposal_item_id, new.clinical_note_id,
          'performed', new.accepted_quantity, v_sites, coalesce(new.completed_at, v_note.signed_at, now()), new.branch_id,
          new.professional_id, coalesce(new.informed_consent_id, nullif(v_note.document #>> '{procedure,informed_consent_id}', '')::uuid),
          v_note.signed_hash, v_note.encounter_id, coalesce(v_note.signed_by, new.updated_by))
  on conflict (tenant_id, execution_id) do nothing;
  return new;
end;
$$;
revoke all on function public.smyl_project_procedure_performance() from public, anon, authenticated;

revoke all on function public.smyl_encounter_guard() from public, anon, authenticated;
revoke all on function public.smyl_note_encounter_guard() from public, anon, authenticated;
revoke all on function public.smyl_open_encounter(uuid, uuid, uuid, text, text) from public, anon;
revoke all on function public.smyl_close_encounter(uuid) from public, anon;
revoke all on function public.smyl_find_open_encounter(uuid, uuid) from public, anon;
revoke all on function public.smyl_link_note_to_encounter(uuid, uuid) from public, anon;
grant execute on function public.smyl_open_encounter(uuid, uuid, uuid, text, text) to authenticated;
grant execute on function public.smyl_close_encounter(uuid) to authenticated;
grant execute on function public.smyl_find_open_encounter(uuid, uuid) to authenticated;
grant execute on function public.smyl_link_note_to_encounter(uuid, uuid) to authenticated;

commit;
