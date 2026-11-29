-- SMYL · Consulta fase E: política de confirmación de cambios a los antecedentes, por clínica.
--
-- Problema (análisis de Consulta, 2026-11-29): la regla «lo que propone una persona lo confirma otra» bloquea a quien trabaja solo, y la
-- excepción para «dictado/IA» dependía de `origin`, un dato que declara el navegador (cualquiera podía etiquetar su propuesta como `ai`).
--
--   * `smyl_clinical_policies` (una fila por clínica): `history_proposal_review` = 'self_confirm' (predeterminada) o 'double_review'.
--       - self_confirm: quien tiene `clinical.approve` + `clinical.write` puede confirmar su PROPIA propuesta, solo con una acción explícita
--         (`p_acknowledge_self`), y queda registrado (`self_confirmed`).
--       - double_review: nadie confirma lo que propuso; siempre otra persona con permiso.
--     En ambos casos confirmar sigue exigiendo `clinical.approve` y `clinical.write` y alcance sobre el paciente: **no se amplía ningún permiso**.
--   * El `origin` (profesional/dictado/IA) se conserva solo para trazabilidad y como dato DECLARADO: ya no decide quién puede confirmar.
--   * `smyl_get_clinical_policy()` (clinical.read) y `smyl_set_clinical_policy(...)` (settings.manage; auditada y con revisión).
--   * `smyl_decide_history_proposal` gana el parámetro `p_acknowledge_self` (por omisión falso). Se reemplaza la función de 3 parámetros
--     por la de 4 para que no existan dos sobrecargas ambiguas; las llamadas con 3 argumentos siguen funcionando.
-- Aditiva e idempotente. No modifica propuestas existentes.
begin;

create table if not exists public.smyl_clinical_policies (
  tenant_id uuid primary key references public.camila_tenants(id) on delete cascade,
  history_proposal_review text not null default 'self_confirm' check (history_proposal_review in ('self_confirm', 'double_review')),
  revision integer not null default 1 check (revision > 0),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.smyl_clinical_policies enable row level security;
drop policy if exists smyl_clinical_policies_read on public.smyl_clinical_policies;
create policy smyl_clinical_policies_read on public.smyl_clinical_policies for select to authenticated
  using (public.smyl_has_permission(tenant_id, 'clinical.read'));
revoke all on public.smyl_clinical_policies from public, anon, authenticated;
grant select on public.smyl_clinical_policies to authenticated;
drop trigger if exists smyl_clinical_policies_audit on public.smyl_clinical_policies;
create trigger smyl_clinical_policies_audit after insert or update on public.smyl_clinical_policies
  for each row execute function public.smyl_audit_row();

alter table public.smyl_history_proposals add column if not exists self_confirmed boolean not null default false;

create or replace function public.smyl_get_clinical_policy()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_row public.smyl_clinical_policies;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'clinical.read') then return null; end if;
  select * into v_row from public.smyl_clinical_policies where tenant_id = v_tenant;
  return jsonb_build_object('history_proposal_review', coalesce(v_row.history_proposal_review, 'self_confirm'),
    'revision', coalesce(v_row.revision, 0), 'updated_at', v_row.updated_at,
    'can_manage', public.smyl_has_permission(v_tenant, 'settings.manage'));
end;
$$;

create or replace function public.smyl_set_clinical_policy(p_history_proposal_review text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare v_tenant uuid := public.smyl_current_tenant();
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'settings.manage') then
    raise exception using errcode = '42501', message = 'No tienes permiso para cambiar la política clínica de la clínica.';
  end if;
  if p_history_proposal_review is null or p_history_proposal_review not in ('self_confirm', 'double_review') then
    raise exception using errcode = '22023', message = 'La política no es válida.';
  end if;
  insert into public.smyl_clinical_policies(tenant_id, history_proposal_review, updated_by)
  values (v_tenant, p_history_proposal_review, auth.uid())
  on conflict (tenant_id) do update
    set history_proposal_review = excluded.history_proposal_review, revision = public.smyl_clinical_policies.revision + 1,
        updated_by = auth.uid(), updated_at = now()
    where public.smyl_clinical_policies.history_proposal_review is distinct from excluded.history_proposal_review;
  return public.smyl_get_clinical_policy();
end;
$$;

drop function if exists public.smyl_decide_history_proposal(uuid, text, text);

create or replace function public.smyl_decide_history_proposal(p_id uuid, p_decision text, p_note text default '', p_acknowledge_self boolean default false)
returns public.smyl_history_proposals
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_row public.smyl_history_proposals;
  v_note text := left(btrim(coalesce(p_note, '')), 500);
  v_self boolean; v_policy text;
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
  if not public.smyl_has_permission(v_tenant, 'clinical.write') then
    raise exception using errcode = '42501', message = 'Para confirmar necesitas permiso de edición clínica.';
  end if;
  -- Confirmar lo que uno mismo propuso depende de la POLÍTICA de la clínica, nunca del «origen» declarado por el navegador.
  v_self := v_row.proposed_by = auth.uid();
  if v_self then
    v_policy := coalesce((select p.history_proposal_review from public.smyl_clinical_policies p where p.tenant_id = v_tenant), 'self_confirm');
    if v_policy = 'double_review' then
      raise exception using errcode = '42501', message = 'La política de la clínica exige que otra persona confirme este cambio.';
    end if;
    if not coalesce(p_acknowledge_self, false) then
      raise exception using errcode = '42501', message = 'Estás confirmando un cambio que tú mismo propusiste. Confírmalo de forma explícita.';
    end if;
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

  update public.smyl_history_proposals set status = 'confirmed', decided_by = auth.uid(), decided_at = now(), decision_note = v_note, applied_revision = v_saved, self_confirmed = v_self
   where tenant_id = v_tenant and id = p_id returning * into v_row;
  return v_row;
end;
$$;

revoke all on function public.smyl_get_clinical_policy() from public, anon;
revoke all on function public.smyl_set_clinical_policy(text) from public, anon;
revoke all on function public.smyl_decide_history_proposal(uuid, text, text, boolean) from public, anon;
grant execute on function public.smyl_get_clinical_policy() to authenticated;
grant execute on function public.smyl_set_clinical_policy(text) to authenticated;
grant execute on function public.smyl_decide_history_proposal(uuid, text, text, boolean) to authenticated;

commit;
