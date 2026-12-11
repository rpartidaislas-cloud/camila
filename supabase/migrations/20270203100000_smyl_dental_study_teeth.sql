-- SMYL · Radiografía ligada a una o varias piezas al guardarla desde «Agregar evidencia».
--
-- El documento dental (smyl_dental_records) y su validador NO se tocan. La liga vive en una tabla aparte:
--   · public.smyl_dental_study_teeth          estado vigente por estudio (piezas FDI y revisión). Vaciar la lista quita la liga: la fila
--                                              queda con teeth '{}' (no se borra nada).
--   · public.smyl_dental_study_teeth_versions historia append-only: cada cambio inserta una versión; update/delete bloqueados.
-- Lectura: clinical.read y alcance clínico sobre el paciente (RLS). Sin escritura directa: solo la RPC smyl_set_dental_study_teeth
-- (security definer): exige clinical.write, paciente de la clínica, alcance clínico (42501), estudio existente y no archivado en el expediente dental
-- del paciente (22023) y piezas FDI válidas, distintas, 0..32 (22023).
-- Además reemplaza smyl_consulta_tooth_evidence (última definición: 20270202100000): copia exacta salvo que las piezas ligadas aquí
-- cuentan como piezas del estudio en rx_s.linked (una radiografía archivada sigue sin salir). Aditiva e idempotente.
-- Requiere 20261108120000 (smyl_evidence_forbid_change, smyl_evidence_fdi_valid) y 20261109110000 (smyl_dental_study_archives).

begin;

create table if not exists public.smyl_dental_study_teeth (
  tenant_id uuid not null,
  patient_id uuid not null,
  study_id uuid not null,
  teeth text[] not null,
  revision integer not null check (revision >= 1),
  updated_at timestamptz not null default clock_timestamp(),
  updated_by uuid not null references auth.users(id),
  primary key (tenant_id, patient_id, study_id),
  foreign key (tenant_id, patient_id) references public.camila_pacientes(tenant_id, id) on delete cascade
);

create table if not exists public.smyl_dental_study_teeth_versions (
  tenant_id uuid not null,
  patient_id uuid not null,
  study_id uuid not null,
  teeth text[] not null,
  revision integer not null check (revision >= 1),
  updated_at timestamptz not null default clock_timestamp(),
  updated_by uuid not null references auth.users(id),
  primary key (tenant_id, patient_id, study_id, revision),
  foreign key (tenant_id, patient_id) references public.camila_pacientes(tenant_id, id) on delete cascade
);

drop trigger if exists smyl_dental_study_teeth_versions_immutable on public.smyl_dental_study_teeth_versions;
create trigger smyl_dental_study_teeth_versions_immutable before update or delete on public.smyl_dental_study_teeth_versions
  for each row execute function public.smyl_evidence_forbid_change();

alter table public.smyl_dental_study_teeth enable row level security;
alter table public.smyl_dental_study_teeth_versions enable row level security;
revoke all on public.smyl_dental_study_teeth from public, anon, authenticated;
revoke all on public.smyl_dental_study_teeth_versions from public, anon, authenticated;
grant select on public.smyl_dental_study_teeth to authenticated;
grant select on public.smyl_dental_study_teeth_versions to authenticated;

drop policy if exists smyl_dental_study_teeth_read on public.smyl_dental_study_teeth;
create policy smyl_dental_study_teeth_read on public.smyl_dental_study_teeth
  for select to authenticated using (
    public.smyl_has_permission(tenant_id, 'clinical.read')
    and public.smyl_can_access_patient(tenant_id, patient_id, 'clinical')
  );
drop policy if exists smyl_dental_study_teeth_versions_read on public.smyl_dental_study_teeth_versions;
create policy smyl_dental_study_teeth_versions_read on public.smyl_dental_study_teeth_versions
  for select to authenticated using (
    public.smyl_has_permission(tenant_id, 'clinical.read')
    and public.smyl_can_access_patient(tenant_id, patient_id, 'clinical')
  );

create or replace function public.smyl_set_dental_study_teeth(p_patient_id uuid, p_study_id uuid, p_teeth text[])
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_actor uuid := auth.uid();
  v_teeth text[];
  v_rev integer;
begin
  if v_actor is null or v_tenant is null
     or not public.smyl_has_permission(v_tenant, 'clinical.write')
     or not exists (select 1 from public.camila_pacientes where id = p_patient_id and tenant_id = v_tenant)
     or not public.smyl_can_access_patient(v_tenant, p_patient_id, 'clinical')
  then
    raise exception using errcode = '42501', message = 'No tienes permiso para ligar piezas a esta radiografía.';
  end if;
  if p_study_id is null or p_teeth is null or cardinality(p_teeth) > 32 or exists (select 1 from unnest(p_teeth) x where x is null) then
    raise exception using errcode = '22023', message = 'La lista de piezas no es válida.';
  end if;
  select coalesce(array_agg(t order by t), array[]::text[]) into v_teeth
    from (select distinct btrim(x) as t from unnest(p_teeth) x) s;
  if exists (select 1 from unnest(v_teeth) t where not public.smyl_evidence_fdi_valid(t)) then
    raise exception using errcode = '22023', message = 'Alguna pieza no es una pieza FDI válida.';
  end if;
  -- El estudio debe existir en el expediente dental de este paciente (mismo criterio que smyl_archive_dental_study, con `for share`
  -- sobre el expediente) y no estar archivado.
  perform 1 from public.smyl_dental_records where tenant_id = v_tenant and patient_id = p_patient_id for share;
  if not exists (
    select 1 from public.smyl_dental_records r,
      jsonb_array_elements(case when jsonb_typeof(r.document->'studies') = 'array' then r.document->'studies' else '[]'::jsonb end) s(value)
     where r.tenant_id = v_tenant and r.patient_id = p_patient_id and s.value->>'id' = p_study_id::text
  ) then
    raise exception using errcode = '22023', message = 'La radiografía no existe en el expediente de este paciente.';
  end if;
  if exists (select 1 from public.smyl_dental_study_archives a
              where a.tenant_id = v_tenant and a.patient_id = p_patient_id and a.study_id = p_study_id and a.status = 'archived') then
    raise exception using errcode = '22023', message = 'La radiografía está archivada; restáurala antes de ligarla a una pieza.';
  end if;

  perform 1 from public.smyl_dental_study_teeth
    where tenant_id = v_tenant and patient_id = p_patient_id and study_id = p_study_id for update;
  insert into public.smyl_dental_study_teeth(tenant_id, patient_id, study_id, teeth, revision, updated_at, updated_by)
    values (v_tenant, p_patient_id, p_study_id, v_teeth, 1, clock_timestamp(), v_actor)
  on conflict (tenant_id, patient_id, study_id) do update set
    teeth = excluded.teeth, revision = public.smyl_dental_study_teeth.revision + 1,
    updated_at = excluded.updated_at, updated_by = excluded.updated_by
  returning revision into v_rev;
  insert into public.smyl_dental_study_teeth_versions(tenant_id, patient_id, study_id, teeth, revision, updated_at, updated_by)
    values (v_tenant, p_patient_id, p_study_id, v_teeth, v_rev, clock_timestamp(), v_actor);
  return jsonb_build_object('study_id', p_study_id, 'teeth', to_jsonb(v_teeth), 'revision', v_rev);
end;
$$;

revoke all on function public.smyl_set_dental_study_teeth(uuid, uuid, text[]) from public, anon;
grant execute on function public.smyl_set_dental_study_teeth(uuid, uuid, text[]) to authenticated;

comment on table public.smyl_dental_study_teeth is 'Piezas FDI ligadas a una radiografía del expediente dental (estado vigente). Solo escribe smyl_set_dental_study_teeth.';
comment on table public.smyl_dental_study_teeth_versions is 'Historia append-only de las piezas ligadas a cada radiografía; no se actualiza ni se borra.';

create or replace function public.smyl_consulta_tooth_evidence(p_patient_id uuid, p_teeth text[] default null)
returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_teeth text[];
  v_all boolean;
  v_studies jsonb;
  v_findings jsonb;
  v_study_total integer;
  v_finding_total integer;
begin
  if auth.uid() is null or v_tenant is null
     or not public.smyl_has_permission(v_tenant, 'clinical.read')
     or not exists (select 1 from public.camila_pacientes where id = p_patient_id and tenant_id = v_tenant)
     or not public.smyl_can_access_patient(v_tenant, p_patient_id, 'clinical')
  then
    raise exception using errcode = '42501', message = 'No tienes acceso a la evidencia clínica de este paciente.';
  end if;
  if p_teeth is not null and (cardinality(p_teeth) > 32
     or exists (select 1 from unnest(p_teeth) x where x is null or char_length(btrim(x)) > 8)) then
    raise exception using errcode = '22023', message = 'La lista de piezas no es válida.';
  end if;
  select coalesce(array_agg(t order by t), array[]::text[]) into v_teeth
    from (select distinct btrim(x) as t from unnest(coalesce(p_teeth, array[]::text[])) x where btrim(x) <> '') s;
  v_all := cardinality(v_teeth) = 0;

  with
  dr as (select document from public.smyl_dental_records where tenant_id = v_tenant and patient_id = p_patient_id),
  -- Hallazgos del centro de evidencia con su estado efectivo (última decisión, o el inicial) y su anatomía vigente.
  ev as (
    select f.id, f.study_id, s.modality, s.display_name,
           coalesce(s.acquired_at, s.created_at) as at,
           coalesce((select d.state from public.smyl_clinical_evidence_decisions d
                      where d.tenant_id = v_tenant and d.finding_id = f.id order by d.revision desc limit 1), f.initial_state) as eff,
           (select d.correction from public.smyl_clinical_evidence_decisions d
             where d.tenant_id = v_tenant and d.finding_id = f.id order by d.revision desc limit 1) as corr,
           f.anatomy, f.label
      from public.smyl_clinical_evidence_findings f
      join public.smyl_clinical_evidence_studies s on s.tenant_id = f.tenant_id and s.id = f.study_id
     where f.tenant_id = v_tenant and f.patient_id = p_patient_id
       and s.status in ('ready', 'under_review', 'signed')
       and s.modality in ('photograph', 'radiograph_2d')
  ),
  ev_ok as (
    select id, study_id, modality, at,
           case when eff = 'corrected' and jsonb_typeof(corr->'anatomy') = 'object' then corr->'anatomy' else anatomy end as anat,
           case when eff = 'corrected' and jsonb_typeof(corr->'label') = 'string' and btrim(corr->>'label') <> '' then btrim(corr->>'label') else label end as txt
      from ev where eff in ('confirmed', 'corrected')
  ),
  ev_f as (
    select modality, study_id, at, anat->>'fdi' as tooth, anat->>'surface' as surface, txt from ev_ok where public.smyl_evidence_fdi_valid(anat->>'fdi')
  ),
  ev_s as (
    select s.id::text as id, case when s.modality = 'photograph' then 'photo' else 'radiograph' end as source,
           s.subtype as type, coalesce(s.acquired_at, s.created_at) as at, s.display_name as label,
           (select coalesce(array_agg(distinct t), array[]::text[]) from (
              select s.region->>'fdi' as t
              union all select l.fdi from public.smyl_clinical_evidence_anatomy_links l
                         where l.tenant_id = v_tenant and l.study_id = s.id and l.revoked_at is null
              union all select e.tooth from ev_f e where e.study_id = s.id) q where public.smyl_evidence_fdi_valid(t)) as linked
      from public.smyl_clinical_evidence_studies s
     where s.tenant_id = v_tenant and s.patient_id = p_patient_id
       and s.status in ('ready', 'under_review', 'signed') and s.modality in ('photograph', 'radiograph_2d')
  ),
  -- Radiografías del expediente dental y sus notas confirmadas.
  rx_raw as (
    select s.value as st, nullif(s.value->>'id', '') as id
      from dr, jsonb_array_elements(case when jsonb_typeof(dr.document->'studies') = 'array' then dr.document->'studies' else '[]'::jsonb end) s(value)
     where not exists (select 1 from public.smyl_dental_study_archives a
                        where a.tenant_id = v_tenant and a.patient_id = p_patient_id and a.study_id::text = s.value->>'id' and a.status = 'archived')
  ),
  rx_items as (
    select r.study_id::text as id, i.value->>'tooth' as tooth, btrim(i.value->>'text') as txt
      from public.smyl_radiograph_reviews r,
           jsonb_array_elements(case when jsonb_typeof(r.document->'items') = 'array' then r.document->'items' else '[]'::jsonb end) i(value)
     where r.tenant_id = v_tenant and r.patient_id = p_patient_id and i.value->>'state' = 'confirmed'
       and nullif(btrim(i.value->>'tooth'), '') is not null and btrim(coalesce(i.value->>'text', '')) <> ''
       and exists (select 1 from rx_raw x where x.id = r.study_id::text)
  ),
  rx_s as (
    select x.id, 'radiograph'::text as source, x.st->>'type' as type,
           case when x.st->>'date' ~ '^\d{4}-\d{2}-\d{2}$' then (x.st->>'date')::date::timestamptz end as at,
           coalesce(nullif(btrim(x.st->>'label'), ''), x.st->>'type') as label,
           (select coalesce(array_agg(distinct t), array[]::text[]) from (
              select nullif(btrim(m.value->>'tooth'), '') as t
                from jsonb_array_elements(case when jsonb_typeof(x.st->'marks') = 'array' then x.st->'marks' else '[]'::jsonb end) m(value)
              union all select btrim(ri.tooth) from rx_items ri where ri.id = x.id
              -- Piezas ligadas al guardar la radiografía (smyl_dental_study_teeth); x.id es texto libre, por eso se compara como texto.
              union all select t from public.smyl_dental_study_teeth st, unnest(st.teeth) t
                         where st.tenant_id = v_tenant and st.patient_id = p_patient_id and st.study_id::text = x.id
                           and public.smyl_evidence_fdi_valid(t)) q where t is not null) as linked
      from rx_raw x
  ),
  all_s as (select id, source, type, at, label, linked from ev_s union all select id, source, type, at, label, linked from rx_s),
  sel_s as (
    select id, source, type, at, label,
           case when v_all then linked else (select coalesce(array_agg(t order by t), array[]::text[]) from unnest(linked) t where t = any(v_teeth)) end as teeth
      from all_s
     where v_all or linked && v_teeth
  ),
  -- Hallazgos de las tres fuentes.
  odo as (
    select 'odontogram'::text as source, btrim(e.value->>'tooth') as tooth, nullif(e.value->>'surface', '') as surface,
           btrim(coalesce(nullif(e.value->>'condition', ''), e.value->>'conditionCode', '')) as txt, null::timestamptz as at, null::text as study_id
      from dr, jsonb_array_elements(case when jsonb_typeof(dr.document #> '{findings,events}') = 'array' then dr.document #> '{findings,events}' else '[]'::jsonb end) e(value)
     where coalesce(e.value->>'state', '') <> 'resolved'
       and not exists (select 1 from jsonb_array_elements(dr.document #> '{findings,events}') o(value) where o.value->>'supersedes' = e.value->>'id')
  ),
  all_f as (
    select case when modality = 'photograph' then 'photo' else 'radiograph' end as source, tooth, surface, txt, at, study_id::text as study_id from ev_f
    union all
    select 'radiograph', btrim(ri.tooth), null, ri.txt, (select s.at from rx_s s where s.id = ri.id), ri.id from rx_items ri
    union all
    select source, tooth, surface, txt, at, study_id from odo
  ),
  sel_f as (
    select * from all_f
     where nullif(tooth, '') is not null and txt <> '' and (v_all or tooth = any(v_teeth))
  )
  select
    (select count(*) from sel_s), (select count(*) from sel_f),
    (select coalesce(jsonb_agg(jsonb_build_object('source', source, 'id', id, 'type', type, 'date', to_char(at, 'YYYY-MM-DD'), 'teeth', to_jsonb(teeth), 'label', label)
                    order by at desc nulls last, id), '[]'::jsonb)
       from (select * from sel_s order by at desc nulls last, id limit 12) z),
    (select coalesce(jsonb_agg(jsonb_build_object('source', source, 'tooth', tooth, 'surface', surface, 'text', txt, 'date', to_char(at, 'YYYY-MM-DD'), 'study_id', study_id)
                    order by at desc nulls last, tooth, txt), '[]'::jsonb)
       from (select * from sel_f order by at desc nulls last, tooth, txt limit 30) z)
  into v_study_total, v_finding_total, v_studies, v_findings;

  return jsonb_build_object('teeth', to_jsonb(v_teeth), 'studies', v_studies, 'findings', v_findings,
                            'truncated', v_study_total > 12 or v_finding_total > 30);
end;
$$;

revoke all on function public.smyl_consulta_tooth_evidence(uuid, text[]) from public, anon;
grant execute on function public.smyl_consulta_tooth_evidence(uuid, text[]) to authenticated;

comment on function public.smyl_consulta_tooth_evidence(uuid, text[]) is
  'Imágenes y hallazgos ya confirmados de las piezas indicadas (solo lectura); nunca incluye hallazgos de IA pendientes o rechazados. Ver la migración.';

commit;
