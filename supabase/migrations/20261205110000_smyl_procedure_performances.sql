-- SMYL · Consulta fase 1: libro de realizaciones (`smyl_procedure_performances`).
--
-- Regla común de «realizado»: un procedimiento está realizado cuando existe una realización firmada, NO cuando una cita
-- quedó `completed` (eso es un hecho de agenda). El libro:
--   * es de solo anexar (no se edita ni se borra);
--   * se proyecta desde el servidor cuando una ejecución pasa a `completed` (es decir, al firmar su nota), nunca desde lo que
--     mande el navegador;
--   * copia el hash de la nota firmada, el consentimiento vinculado, el profesional y las piezas/zonas.
-- Migración conservadora: las ejecuciones que ya están `completed` se proyectan como `legacy_execution` (el modelo anterior era
-- de todo o nada). Las citas `completed` NO se convierten en realizaciones.
-- No cambia `smyl_procedure_executions` ni sus restricciones (cantidades parciales y varias notas por ejecución quedan para una
-- fase posterior, porque exigen relajar CHECK/UNIQUE y probarlo en una copia de producción).
begin;

create table if not exists public.smyl_procedure_performances (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.camila_tenants(id) on delete restrict,
  patient_id uuid not null,
  treatment_id uuid not null,
  execution_id uuid not null,
  proposal_id uuid not null,
  proposal_item_id text not null,
  note_id uuid,
  kind text not null check (kind in ('performed', 'legacy_execution')),
  quantity numeric(10,3) not null check (quantity > 0),
  sites jsonb not null default '[]'::jsonb check (jsonb_typeof(sites) = 'array'),
  performed_at timestamptz not null,
  branch_id uuid,
  professional_id uuid,
  informed_consent_id uuid,
  note_signed_hash text,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, patient_id) references public.camila_pacientes(tenant_id, id) on delete restrict,
  foreign key (tenant_id, execution_id) references public.smyl_procedure_executions(tenant_id, id) on delete restrict
);
-- Una ejecución completada produce una sola realización (todo o nada hasta la fase de cantidades parciales).
create unique index if not exists smyl_procedure_performances_execution_uq
  on public.smyl_procedure_performances(tenant_id, execution_id);
create index if not exists smyl_procedure_performances_concept_idx
  on public.smyl_procedure_performances(tenant_id, patient_id, proposal_id, proposal_item_id);

alter table public.smyl_procedure_performances enable row level security;
drop policy if exists smyl_procedure_performances_read on public.smyl_procedure_performances;
create policy smyl_procedure_performances_read on public.smyl_procedure_performances
  for select to authenticated
  using (public.smyl_has_permission(tenant_id, 'clinical.read') and public.smyl_can_access_patient(tenant_id, patient_id, 'clinical'));
revoke all on public.smyl_procedure_performances from public, anon, authenticated;
grant select on public.smyl_procedure_performances to authenticated;

create or replace function public.smyl_procedure_performance_guard()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
  raise exception using errcode = '55000', message = 'El libro de realizaciones es de solo anexar: una realización no se edita ni se elimina.';
end;
$$;
drop trigger if exists smyl_procedure_performance_guard on public.smyl_procedure_performances;
create trigger smyl_procedure_performance_guard
  before update or delete on public.smyl_procedure_performances
  for each row execute function public.smyl_procedure_performance_guard();
drop trigger if exists smyl_procedure_performances_audit on public.smyl_procedure_performances;
create trigger smyl_procedure_performances_audit
  after insert on public.smyl_procedure_performances
  for each row execute function public.smyl_audit_row();

-- Proyección: cuando una ejecución pasa a `completed` (la nota ya está firmada: lo exige el guard de la ejecución).
create or replace function public.smyl_project_procedure_performance()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_note record;
  v_tooth text;
  v_sites jsonb := '[]'::jsonb;
begin
  if new.status <> 'completed' or old.status = 'completed' then return new; end if;
  select n.signed_hash, n.signed_at, n.signed_by, n.document into v_note
    from public.smyl_clinical_notes n
   where n.tenant_id = new.tenant_id and n.id = new.clinical_note_id;
  v_tooth := nullif(btrim(coalesce(v_note.document #>> '{procedure,site,tooth}', '')), '');
  if v_tooth is not null then
    select coalesce(jsonb_agg(btrim(s)) filter (where btrim(s) <> ''), '[]'::jsonb) into v_sites
      from unnest(regexp_split_to_array(v_tooth, '\s*(,|\sy\s)\s*')) as s;
  end if;
  insert into public.smyl_procedure_performances(
    tenant_id, patient_id, treatment_id, execution_id, proposal_id, proposal_item_id, note_id, kind, quantity, sites,
    performed_at, branch_id, professional_id, informed_consent_id, note_signed_hash, created_by)
  values (new.tenant_id, new.patient_id, new.treatment_id, new.id, new.proposal_id, new.proposal_item_id, new.clinical_note_id,
          'performed', new.accepted_quantity, v_sites, coalesce(new.completed_at, v_note.signed_at, now()), new.branch_id,
          new.professional_id, coalesce(new.informed_consent_id, nullif(v_note.document #>> '{procedure,informed_consent_id}', '')::uuid),
          v_note.signed_hash, coalesce(v_note.signed_by, new.updated_by))
  on conflict (tenant_id, execution_id) do nothing;
  return new;
end;
$$;
revoke all on function public.smyl_project_procedure_performance() from public, anon, authenticated;
drop trigger if exists smyl_project_procedure_performance on public.smyl_procedure_executions;
create trigger smyl_project_procedure_performance
  after update of status on public.smyl_procedure_executions
  for each row execute function public.smyl_project_procedure_performance();

-- Respaldo histórico: ejecuciones ya completadas → realización total `legacy_execution`. Idempotente.
insert into public.smyl_procedure_performances(
  tenant_id, patient_id, treatment_id, execution_id, proposal_id, proposal_item_id, note_id, kind, quantity, sites,
  performed_at, branch_id, professional_id, informed_consent_id, note_signed_hash, created_by)
select e.tenant_id, e.patient_id, e.treatment_id, e.id, e.proposal_id, e.proposal_item_id, e.clinical_note_id, 'legacy_execution',
       e.accepted_quantity, '[]'::jsonb, coalesce(e.completed_at, e.updated_at), e.branch_id, e.professional_id,
       e.informed_consent_id, n.signed_hash, e.updated_by
  from public.smyl_procedure_executions e
  left join public.smyl_clinical_notes n on n.tenant_id = e.tenant_id and n.id = e.clinical_note_id
 where e.status = 'completed'
on conflict (tenant_id, execution_id) do nothing;

-- Avance del tratamiento v3: «realizado» sale del libro de realizaciones. Una cita `completed` ligada al concepto, sin
-- realización firmada, NO mueve el avance: se informa aparte como «cita cerrada sin registro clínico».
create or replace function public.smyl_treatment_progress(p_patient_id uuid, p_treatment_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_fin boolean;
  v_result jsonb;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'proposal.read')
     or not public.smyl_can_access_patient(v_tenant, p_patient_id, 'clinical') then
    return null;
  end if;
  v_fin := public.smyl_has_permission(v_tenant, 'finance.read') and public.smyl_can_access_finance_patient(v_tenant, p_patient_id);

  with r as (
    select c.proposal_id as pid, c.proposal_item_id as iid, max(c.concept) as label, sum(c.quantity) as qty, sum(c.total_amount) as amount,
           sum(coalesce((select sum(x.amount) from public.smyl_finance_payment_allocations x where x.tenant_id = c.tenant_id and x.charge_id = c.id), 0)
             - coalesce((select sum(rf.amount) from public.smyl_finance_refund_allocations rf where rf.tenant_id = c.tenant_id and rf.charge_id = c.id), 0)) as paid,
           coalesce((select sum(pf.quantity) from public.smyl_procedure_performances pf
                      where pf.tenant_id = v_tenant and pf.patient_id = p_patient_id and pf.proposal_id = c.proposal_id and pf.proposal_item_id = c.proposal_item_id), 0) as done,
           (select count(*) from public.smyl_appointment_quote_links l join public.smyl_appointments a on a.id = l.appointment_id and a.tenant_id = l.tenant_id
             where l.tenant_id = v_tenant and l.proposal_id = c.proposal_id and l.proposal_item_id = c.proposal_item_id and a.status not in ('completed', 'cancelled', 'no_show'))::integer as scheduled,
           (select count(*) from public.smyl_appointment_quote_links l join public.smyl_appointments a on a.id = l.appointment_id and a.tenant_id = l.tenant_id
             where l.tenant_id = v_tenant and l.proposal_id = c.proposal_id and l.proposal_item_id = c.proposal_item_id and a.status = 'completed')::integer as closed_appts
      from public.smyl_finance_charges c
      join public.smyl_proposals p on p.tenant_id = c.tenant_id and p.id = c.proposal_id
     where c.tenant_id = v_tenant and c.patient_id = p_patient_id and c.status <> 'voided' and c.proposal_item_id is not null
       and (p_treatment_id is null or (to_jsonb(p)->>'treatment_id') = p_treatment_id::text)
     group by c.proposal_id, c.proposal_item_id
  )
  select jsonb_build_object(
    'basis', 'performances',
    'concepts', coalesce((select jsonb_agg(jsonb_build_object(
        'proposal_id', pid, 'item_id', iid, 'label', label, 'quantity', qty, 'done', least(done, qty), 'scheduled', scheduled,
        'closed_without_record', closed_appts > 0 and done = 0,
        'amount', case when v_fin then amount end, 'paid', case when v_fin then paid end) order by label) from r), '[]'::jsonb),
    'totals', jsonb_build_object(
      'units', coalesce((select sum(qty) from r), 0),
      'done', coalesce((select sum(least(done, qty)) from r), 0),
      'closed_without_record', (select count(*) from r where closed_appts > 0 and done = 0),
      'charged', case when v_fin then coalesce((select sum(amount) from r), 0) end,
      'paid', case when v_fin then coalesce((select sum(paid) from r), 0) end,
      'due', case when v_fin then greatest(coalesce((select sum(amount) from r), 0) - coalesce((select sum(paid) from r), 0), 0) end,
      'realized_value', case when v_fin then round(coalesce((select sum(case when qty > 0 then amount * least(done, qty) / qty else 0 end) from r), 0), 2) end))
  into v_result;
  return v_result;
end;
$function$;
revoke all on function public.smyl_treatment_progress(uuid, uuid) from public, anon;
grant execute on function public.smyl_treatment_progress(uuid, uuid) to authenticated;

commit;
