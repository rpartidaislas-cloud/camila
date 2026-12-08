-- SMYL · Piezas temporales en fotografías, radiografías y marcas (2027-01-01, Fase 3c de dentición temporal).
--
-- Antes: la revisión de fotografías clínicas, su análisis, la revisión de radiografías, el almacén del análisis de fotos con IA y las
-- marcas de radiografía del registro dental sólo aceptaban piezas permanentes (FDI 11-48). Ahora aceptan también las temporales
-- 51-55, 61-65, 71-75 y 81-85, igual que notas y hallazgos del odontograma (20261230100000) y el plan (20261231100000).
-- El centro de evidencia (smyl_evidence_fdi_valid) y los reportes de radiografía (smyl_radiograph_fdi_valid) ya aceptaban temporales.
--
-- Cambio mínimo: en cada función SOLO el patrón de pieza pasa de '^[1-4][1-8]$' a '^([1-4][1-8]|[5-8][1-5])$'. Cuerpo, firma, permisos,
-- alcance, límites, `security definer` y `search_path` quedan idénticos a la última definición de cada una:
--   * smyl_validate_photo_analysis: 20261006000000_smyl_photo_analysis_workflow.sql
--   * smyl_save_photo_review: 20261014181000_smyl_security_lint_cleanup.sql
--   * smyl_validate_radiograph_review: 20261031140000_smyl_radiograph_item_box.sql
--   * smyl_store_clinical_photo_ai_analysis: 20261110120000_smyl_clinical_photo_analysis.sql
--   * smyl_save_dental_record: 20261230100000_smyl_dental_primary_teeth.sql
-- No cambia el periodontograma (smyl_validate_periodontal_exam) ni el índice de placa (smyl_add_oral_exam_record): siguen sólo con permanentes.
-- La IA de fotos y radiografías sigue proponiendo sólo permanentes; lo que se amplía es que el profesional pueda asignar o corregir una pieza
-- temporal y que, si una salida llegara con pieza temporal, el servidor la acepte en vez de rechazar todo el documento.
-- Aditiva e idempotente: sólo reemplaza esos cuerpos; no toca datos.
begin;

create or replace function public.smyl_validate_photo_analysis(a jsonb, views text[], max_findings integer)
returns void language plpgsql set search_path='' as $$
declare r jsonb; i jsonb; f jsonb; images text[]:=array[]::text[]; findings text[]:=array[]::text[];
begin
 if a<>'null'::jsonb then
  if jsonb_typeof(a) is distinct from 'object' or a-array['model','at','requestId','report']<>'{}'::jsonb
  or not(a ?& array['model','at','requestId','report']) or a->>'model' is distinct from 'claude-sonnet-4-6'
  or jsonb_typeof(a->'at') is distinct from 'string' or coalesce(a->>'at','') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$'
  or jsonb_typeof(a->'requestId') is distinct from 'string' or (a->>'requestId'<>'' and a->>'requestId' !~ '^msg_[a-zA-Z0-9_-]{1,100}$')
  then raise exception 'Invalid analysis metadata' using errcode='22023'; end if;
  perform (a->>'at')::timestamptz; r:=a->'report';
  if jsonb_typeof(r) is distinct from 'object' or r-array['schema','images','findings','limitations']<>'{}'::jsonb
  or r->'schema' is distinct from '1'::jsonb or jsonb_typeof(r->'images') is distinct from 'array'
  or jsonb_typeof(r->'findings') is distinct from 'array' or jsonb_typeof(r->'limitations') is distinct from 'array'
  then raise exception 'Invalid analysis report' using errcode='22023'; end if;
  if jsonb_array_length(r->'images')<>cardinality(views) or jsonb_array_length(r->'findings')>max_findings or jsonb_array_length(r->'limitations')>8
  then raise exception 'Invalid report size' using errcode='22023'; end if;
  for i in select value from jsonb_array_elements(r->'images') loop
   if jsonb_typeof(i) is distinct from 'object' or i-array['view','quality','note']<>'{}'::jsonb
   or not coalesce(i->>'view'=any(views),false) or i->>'view'=any(images)
   or coalesce(i->>'quality','') not in ('usable','limited','unusable')
   or jsonb_typeof(i->'note') is distinct from 'string' or length(trim(i->>'note')) not between 1 and 300
   then raise exception 'Invalid image quality' using errcode='22023'; end if;
   images:=array_append(images,i->>'view');
  end loop;
  for f in select value from jsonb_array_elements(r->'findings') loop
   if jsonb_typeof(f) is distinct from 'object' or f-array['id','view','tooth','category','observation','evidence']<>'{}'::jsonb
   or not(f ?& array['id','view','tooth','category','observation','evidence'])
   or coalesce(f->>'id','') !~ '^f[1-9][0-9]?$' or f->>'id'=any(findings)
   or not coalesce(f->>'view'=any(views),false)
   or not(f->'tooth'='null'::jsonb or (jsonb_typeof(f->'tooth')='string' and f->>'tooth' ~ '^([1-4][1-8]|[5-8][1-5])$'))
   or coalesce(f->>'category','') not in ('deposit','color','wear','position','gap','soft_tissue','other')
   or jsonb_typeof(f->'observation') is distinct from 'string' or length(trim(f->>'observation')) not between 1 and 400
   or jsonb_typeof(f->'evidence') is distinct from 'string' or length(trim(f->>'evidence')) not between 1 and 250
   or exists(select 1 from jsonb_array_elements(r->'images') q where q->>'view'=f->>'view' and q->>'quality'='unusable')
   then raise exception 'Invalid suggestion' using errcode='22023'; end if;
   findings:=array_append(findings,f->>'id');
  end loop;
  for i in select value from jsonb_array_elements(r->'limitations') loop
   if jsonb_typeof(i) is distinct from 'string' or length(trim(i#>>'{}')) not between 1 and 300
   then raise exception 'Invalid limitation' using errcode='22023'; end if;
  end loop;
 end if;

end;$$;
revoke all on function public.smyl_validate_photo_analysis(jsonb,text[],integer) from public,anon,authenticated;

create or replace function public.smyl_save_photo_review(p_case_id uuid,p_expected_revision integer,p_document jsonb)
returns public.smyl_photo_reviews language plpgsql security definer set search_path='' as $$
declare t uuid:=auth.uid(); c public.smyl_patient_case_archive; old public.smyl_photo_reviews;
 result public.smyl_photo_reviews; p jsonb; a jsonb; r jsonb; i jsonb; prior jsonb;
 views text[]:=array[]::text[]; ids text[]:=array[]::text[]; sources text[]:=array[]::text[];
 findings text[]:=array[]::text[];
 expected_evidence jsonb; previous_evidence jsonb; next_item jsonb; analysis_views text[];
begin
 if not public.smyl_case_owner() then raise exception 'Photo review access denied' using errcode='42501'; end if;
 select * into c from public.smyl_patient_case_archive where id=p_case_id and tenant_id=t;
 if not found then raise exception 'Foreign case' using errcode='42501'; end if;
 if p_expected_revision is null or p_expected_revision<0 or p_document is null
 or jsonb_typeof(p_document) is distinct from 'object' or octet_length(p_document::text)>250000
 or p_document-(array['schema','photos','analysis','items'] || case when p_document->'schema'='3'::jsonb then array['workflow'] else array[]::text[] end)<>'{}'::jsonb
 or not(p_document ?& array['schema','photos','analysis','items'])
 or coalesce(p_document->'schema','null'::jsonb) not in ('1'::jsonb,'2'::jsonb,'3'::jsonb)
 or jsonb_typeof(p_document->'photos') is distinct from 'array'
 or jsonb_typeof(p_document->'items') is distinct from 'array'
 then raise exception 'Invalid review' using errcode='22023'; end if;
 if jsonb_array_length(p_document->'photos') not between 1 and 8 or jsonb_array_length(p_document->'items')>64
 then raise exception 'Invalid review size' using errcode='22023'; end if;
 for p in select value from jsonb_array_elements(p_document->'photos') loop
  if jsonb_typeof(p) is distinct from 'object' or p-array['view','sha256']<>'{}'::jsonb
  or jsonb_typeof(p->'view') is distinct from 'string' or jsonb_typeof(p->'sha256') is distinct from 'string'
  or coalesce(p->>'sha256','') !~ '^[a-f0-9]{64}$' or (p->>'view')=any(views)
  then raise exception 'Invalid photo' using errcode='22023'; end if;
  if not exists(select 1 from jsonb_array_elements(c.document->'views') v where v->>'view'=p->>'view' and v->'original'->>'sha256'=p->>'sha256')
  then raise exception 'Foreign original' using errcode='42501'; end if;
  views:=array_append(views,p->>'view');
 end loop;
 a:=p_document->'analysis';
 analysis_views:=views;
 if p_document->'schema'='3'::jsonb then
  if public.smyl_workflow_analysis(p_document->'workflow',p_document->'photos') is distinct from a
  then raise exception 'Aggregate does not match stage evidence' using errcode='22023'; end if;
  select coalesce(array_agg(value->>'view'),array[]::text[]) into analysis_views from jsonb_array_elements(a->'report'->'images');
  if (select count(*) from jsonb_array_elements(p_document->'items') v where v->>'sourceId'='')>34
  then raise exception 'Reserve space for pending specialists' using errcode='22023'; end if;
 end if;
 perform public.smyl_validate_photo_analysis(a,analysis_views,32);
 if a<>'null'::jsonb then
  r:=a->'report';
  select coalesce(array_agg(value->>'id'),array[]::text[]) into findings from jsonb_array_elements(r->'findings');
 end if;
 for i in select value from jsonb_array_elements(p_document->'items') loop
  if jsonb_typeof(i) is distinct from 'object' or i-(array['id','sourceId','view','tooth','text','state'] || case when p_document->'schema' in ('2'::jsonb,'3'::jsonb) then array['evidence'] else array[]::text[] end)<>'{}'::jsonb
  or not(i ?& array['id','sourceId','view','tooth','text','state'])
  or coalesce(i->>'id','') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' or i->>'id'=any(ids)
  or jsonb_typeof(i->'sourceId') is distinct from 'string' or length(i->>'sourceId')>4
  or not coalesce(i->>'view'=any(views),false)
  or jsonb_typeof(i->'tooth') is distinct from 'string' or (i->>'tooth'<>'' and i->>'tooth' !~ '^([1-4][1-8]|[5-8][1-5])$')
  or jsonb_typeof(i->'text') is distinct from 'string' or length(i->>'text')>600
  or coalesce(i->>'state','') not in ('pending','confirmed','rejected')
  or (i->>'state'='confirmed' and (i->>'tooth'='' or trim(i->>'text')=''))
  then raise exception 'Invalid review item' using errcode='22023'; end if;
  if p_document->'schema' in ('2'::jsonb,'3'::jsonb) then
   if jsonb_typeof(i->'evidence') is distinct from 'array' then raise exception 'Invalid evidence list' using errcode='22023'; end if;
   if jsonb_array_length(i->'evidence') not between 1 and cardinality(views)
   or not exists(select 1 from jsonb_array_elements(i->'evidence') e where e->>'view'=i->>'view')
   then raise exception 'Keep origin evidence' using errcode='22023'; end if;
   select coalesce(jsonb_agg(src.value order by src.ordinality),'[]'::jsonb) into expected_evidence
   from jsonb_array_elements(p_document->'photos') with ordinality src
   where exists(select 1 from jsonb_array_elements(i->'evidence') e where e->>'view'=src.value->>'view');
   if i->'evidence'<>expected_evidence then raise exception 'Invalid or foreign evidence' using errcode='22023'; end if;
  end if;
  ids:=array_append(ids,i->>'id');
  if i->>'sourceId'<>'' then
   if i->>'sourceId'=any(sources) or not exists(select 1 from jsonb_array_elements(r->'findings') as source_finding(value) where source_finding.value->>'id'=i->>'sourceId' and source_finding.value->>'view'=i->>'view')
   then raise exception 'Invalid suggestion source' using errcode='22023'; end if;
   sources:=array_append(sources,i->>'sourceId');
  end if;
 end loop;
 if cardinality(sources)<>cardinality(findings) then raise exception 'Missing suggestion' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_case_id::text,19));
 select * into old from public.smyl_photo_reviews where case_id=p_case_id for update;
 if old.revision=p_expected_revision+1 and old.document=p_document then return old; end if;
 if coalesce(old.revision,0)<>p_expected_revision then raise exception 'Review revision conflict' using errcode='PT409'; end if;
 if p_document->'schema'='3'::jsonb then perform public.smyl_check_workflow_transition(old.document,p_document); end if;
 if old.revision is not null then
  if (old.document->>'schema')::integer>(p_document->>'schema')::integer
  then raise exception 'Evidence schema cannot be downgraded' using errcode='22023'; end if;
  if old.document->'photos'<>p_document->'photos' or (p_document->'schema'<>'3'::jsonb and old.document->'analysis'<>p_document->'analysis')
  then raise exception 'Original analysis is immutable' using errcode='22023'; end if;
  for prior in select value from jsonb_array_elements(old.document->'items') loop
   if not exists(select 1 from jsonb_array_elements(p_document->'items') v where v->>'id'=prior->>'id' and v->'sourceId'=prior->'sourceId' and v->'view'=prior->'view')
   then raise exception 'Keep item identity; use rejected state' using errcode='22023'; end if;
  end loop;
 end if;
 -- Evidence changes must first commit as pending. A separate save may confirm them.
 if p_document->'schema' in ('2'::jsonb,'3'::jsonb) then
  for next_item in select value from jsonb_array_elements(p_document->'items') loop
   select value into prior from jsonb_array_elements(coalesce(old.document->'items','[]'::jsonb)) where value->>'id'=next_item->>'id';
   if prior is not null and old.document->'schema' in ('2'::jsonb,'3'::jsonb) then previous_evidence:=prior->'evidence';
   else select jsonb_agg(value) into previous_evidence from jsonb_array_elements(p_document->'photos') where value->>'view'=next_item->>'view'; end if;
   if previous_evidence is distinct from next_item->'evidence' and next_item->>'state'<>'pending'
   then raise exception 'Changed evidence requires pending review' using errcode='22023'; end if;
  end loop;
 end if;
 insert into public.smyl_photo_reviews(case_id,tenant_id,patient_id,revision,document,updated_at,updated_by)
 values(p_case_id,t,c.patient_id,p_expected_revision+1,p_document,clock_timestamp(),t)
 on conflict(case_id) do update set revision=excluded.revision,document=excluded.document,updated_at=excluded.updated_at,updated_by=excluded.updated_by returning * into result;
 insert into public.smyl_photo_review_versions select result.*;
 return result;
end;$$;
revoke all on function public.smyl_save_photo_review(uuid,integer,jsonb) from public,anon;
grant execute on function public.smyl_save_photo_review(uuid,integer,jsonb) to authenticated;

create or replace function public.smyl_validate_radiograph_review(p_document jsonb,p_study jsonb)
returns void language plpgsql set search_path='' as $$
declare w jsonb; a jsonb; r jsonb; o jsonb; i jsonb; id_list text[]:=array[]::text[]; source_list text[]:=array[]::text[]; report_ids text[]:=array[]::text[];
begin
 if p_document is null or jsonb_typeof(p_document) is distinct from 'object' or octet_length(p_document::text)>120000
 or p_document-array['schema','study','workflow','analysis','items']<>'{}'::jsonb
 or not(p_document ?& array['schema','study','workflow','analysis','items']) or p_document->'schema' is distinct from '1'::jsonb
 or jsonb_typeof(p_document->'study') is distinct from 'object' or (p_document->'study')-array['id','type','sha256']<>'{}'::jsonb
 or p_document->'study'->>'id' is distinct from p_study->>'id' or p_document->'study'->>'type' is distinct from p_study->>'type'
 or p_document->'study'->>'sha256' is distinct from p_study->'asset'->>'sha256'
 or jsonb_typeof(p_document->'items') is distinct from 'array' or jsonb_array_length(p_document->'items')>12
 then raise exception 'Invalid radiograph review' using errcode='22023'; end if;
 w:=p_document->'workflow';
 if jsonb_typeof(w) is distinct from 'object' or w-array['state','attempt']<>'{}'::jsonb or not(w ?& array['state','attempt'])
 or coalesce(w->>'state','') not in ('ready','requested','completed','unconfirmed')
 or jsonb_typeof(w->'attempt') is distinct from 'number' or coalesce(w->>'attempt','') !~ '^[01]$'
 then raise exception 'Invalid radiograph workflow' using errcode='22023'; end if;
 if (w->>'state'='ready' and ((w->>'attempt')::integer<>0 or p_document->'analysis'<>'null'::jsonb or jsonb_array_length(p_document->'items')<>0))
 or (w->>'state' in ('requested','unconfirmed') and ((w->>'attempt')::integer<>1 or p_document->'analysis'<>'null'::jsonb or jsonb_array_length(p_document->'items')<>0))
 then raise exception 'Invalid radiograph workflow state' using errcode='22023'; end if;
 a:=p_document->'analysis';
 if w->>'state'='completed' then
  if (w->>'attempt')::integer<>1 or jsonb_typeof(a) is distinct from 'object' or a-array['model','at','requestId','report']<>'{}'::jsonb
  or not(a ?& array['model','at','requestId','report']) or a->>'model' not in ('claude-sonnet-4-6','claude-opus-5-5')
  or jsonb_typeof(a->'at') is distinct from 'string' or coalesce(a->>'at','') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$'
  or jsonb_typeof(a->'requestId') is distinct from 'string' or (a->>'requestId'<>'' and a->>'requestId' !~ '^msg_[a-zA-Z0-9_-]{1,100}$')
  then raise exception 'Invalid radiograph analysis' using errcode='22023'; end if;
  perform (a->>'at')::timestamptz; r:=a->'report';
  if jsonb_typeof(r) is distinct from 'object' or r-array['schema','quality','qualityNote','observations','limitations']<>'{}'::jsonb
  or not(r ?& array['schema','quality','qualityNote','observations','limitations']) or r->'schema' is distinct from '1'::jsonb
  or coalesce(r->>'quality','') not in ('usable','limited','unusable') or jsonb_typeof(r->'qualityNote') is distinct from 'string' or length(trim(r->>'qualityNote')) not between 1 and 400
  or jsonb_typeof(r->'observations') is distinct from 'array' or jsonb_array_length(r->'observations')>12
  or jsonb_typeof(r->'limitations') is distinct from 'array' or jsonb_array_length(r->'limitations')>8
  then raise exception 'Invalid radiograph report' using errcode='22023'; end if;
  if r->>'quality'='unusable' and jsonb_array_length(r->'observations')<>0 then raise exception 'Unusable image cannot have observations' using errcode='22023'; end if;
  for o in select value from jsonb_array_elements(r->'observations') loop
   if jsonb_typeof(o) is distinct from 'object' or o-array['id','category','tooth','observation','evidence']<>'{}'::jsonb
   or not(o ?& array['id','category','tooth','observation','evidence']) or coalesce(o->>'id','') !~ '^r([1-9]|1[0-2])$' or o->>'id'=any(report_ids)
   or coalesce(o->>'category','') not in ('density','contour','restoration','support','development','other')
   or not(o->'tooth'='null'::jsonb or (jsonb_typeof(o->'tooth')='string' and o->>'tooth' ~ '^([1-4][1-8]|[5-8][1-5])$'))
   or jsonb_typeof(o->'observation') is distinct from 'string' or length(trim(o->>'observation')) not between 1 and 500
   or jsonb_typeof(o->'evidence') is distinct from 'string' or length(trim(o->>'evidence')) not between 1 and 300
   then raise exception 'Invalid radiograph observation' using errcode='22023'; end if;
   report_ids:=array_append(report_ids,o->>'id');
  end loop;
  for o in select value from jsonb_array_elements(r->'limitations') loop
   if jsonb_typeof(o) is distinct from 'string' or length(trim(o#>>'{}')) not between 1 and 300 then raise exception 'Invalid radiograph limitation' using errcode='22023'; end if;
  end loop;
 elsif a<>'null'::jsonb then raise exception 'Unexpected radiograph analysis' using errcode='22023';
 end if;
 for i in select value from jsonb_array_elements(p_document->'items') loop
  if jsonb_typeof(i) is distinct from 'object' or i-array['id','sourceId','tooth','text','x','y','state','w','h']<>'{}'::jsonb
  or not(i ?& array['id','sourceId','tooth','text','x','y','state'])
  or ((i ? 'w') is distinct from (i ? 'h'))
  or ((i ? 'w') and not (case when jsonb_typeof(i->'w')='number' and jsonb_typeof(i->'h')='number'
       then (i->>'w')::numeric between 0.02 and 0.6 and (i->>'h')::numeric between 0.02 and 0.6 and i->'x'<>'null'::jsonb else false end))
  or coalesce(i->>'id','') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' or i->>'id'=any(id_list)
  or coalesce(i->>'sourceId','') !~ '^r([1-9]|1[0-2])$' or i->>'sourceId'=any(source_list) or not(i->>'sourceId'=any(report_ids))
  or jsonb_typeof(i->'tooth') is distinct from 'string' or (i->>'tooth'<>'' and i->>'tooth' !~ '^([1-4][1-8]|[5-8][1-5])$')
  or jsonb_typeof(i->'text') is distinct from 'string' or length(i->>'text')>600 or coalesce(i->>'state','') not in ('pending','confirmed','rejected')
  or not((i->'x'='null'::jsonb and i->'y'='null'::jsonb) or (jsonb_typeof(i->'x')='number' and jsonb_typeof(i->'y')='number' and (i->>'x')::numeric between 0 and 1 and (i->>'y')::numeric between 0 and 1))
  or (i->>'state'='confirmed' and (trim(i->>'text')='' or i->'x'='null'::jsonb))
  then raise exception 'Invalid reviewed radiograph item' using errcode='22023'; end if;
  id_list:=array_append(id_list,i->>'id');source_list:=array_append(source_list,i->>'sourceId');
 end loop;
 if cardinality(source_list)<>cardinality(report_ids) then raise exception 'Missing radiograph suggestion' using errcode='22023'; end if;
end;$$;
revoke all on function public.smyl_validate_radiograph_review(jsonb,jsonb) from public,anon,authenticated;

create or replace function public.smyl_store_clinical_photo_ai_analysis(
  p_tenant uuid,
  p_actor uuid,
  p_request_id text,
  p_provider text,
  p_model text,
  p_report jsonb
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_run public.smyl_clinical_photo_analysis_runs;
  v_request public.smyl_clinical_photo_analysis_requests;
  v_image jsonb;
  v_finding jsonb;
  v_limit jsonb;
  v_study public.smyl_clinical_evidence_studies;
  v_patient uuid;
  v_study_id uuid;
  v_study_ids uuid[] := '{}'::uuid[];
  v_image_ids uuid[] := '{}'::uuid[];
  v_finding_ids uuid[] := '{}'::uuid[];
  v_source_ids text[] := '{}'::text[];
  v_quality_by_study jsonb := '{}'::jsonb;
  v_quality text;
  v_view text;
  v_tooth text;
  v_category text;
  v_db_category text;
  v_finding_id uuid;
  v_summary jsonb;
  v_count integer := 0;
begin
  if p_tenant is null or p_actor is null
     or not public.smyl_actor_has_permission_explicit(p_actor,p_tenant,'clinical.write') then
    raise exception using errcode='42501',message='Backend clínico no autorizado.';
  end if;

  if char_length(btrim(coalesce(p_request_id,''))) not between 1 and 120
     or char_length(btrim(coalesce(p_provider,''))) not between 1 and 60
     or char_length(btrim(coalesce(p_model,''))) not between 1 and 100
     or jsonb_typeof(p_report) is distinct from 'object' or octet_length(p_report::text)>65536
     or not (p_report ?& array['schema','images','findings','limitations'])
     or p_report - array['schema','images','findings','limitations'] <> '{}'::jsonb
     or p_report->'schema' is distinct from '1'::jsonb
     or jsonb_typeof(p_report->'images') is distinct from 'array'
     or jsonb_array_length(p_report->'images') not between 1 and 4
     or jsonb_typeof(p_report->'findings') is distinct from 'array'
     or jsonb_array_length(p_report->'findings')>32
     or jsonb_typeof(p_report->'limitations') is distinct from 'array'
     or jsonb_array_length(p_report->'limitations')>8 then
    raise exception using errcode='22023',message='El análisis fotográfico no cumple el contrato clínico.';
  end if;

  for v_limit in select value from jsonb_array_elements(p_report->'limitations') loop
    if jsonb_typeof(v_limit) is distinct from 'string'
       or char_length(btrim(v_limit #>> '{}')) not between 1 and 300
       or (v_limit #>> '{}') ~* '(caries|periodontitis|gingivitis|infecci[oó]n|absceso|fractura|necrosis|pulpitis|patolog[ií]a|diagn[oó]stico|tratamiento|urgencia|pron[oó]stico|tumor|quiste)' then
      raise exception using errcode='22023',message='Una limitación técnica no es válida.';
    end if;
  end loop;

  perform pg_advisory_xact_lock(hashtextextended('clinical-photo:'||p_tenant::text||':'||btrim(p_request_id),43));

  select * into v_run from public.smyl_clinical_photo_analysis_runs
   where tenant_id=p_tenant and request_id=btrim(p_request_id);
  if found then
    if v_run.actor_id<>p_actor or v_run.provider<>btrim(p_provider) or v_run.model<>btrim(p_model)
       or v_run.report<>p_report then
      raise exception using errcode='22023',message='El identificador del análisis ya fue utilizado.';
    end if;
    return v_run.result_summary;
  end if;

  for v_image in select value from jsonb_array_elements(p_report->'images') loop
    if jsonb_typeof(v_image) is distinct from 'object'
       or v_image - array['studyId','view','quality','note'] <> '{}'::jsonb
       or jsonb_typeof(v_image->'studyId') is distinct from 'string'
       or jsonb_typeof(v_image->'view') is distinct from 'string'
       or jsonb_typeof(v_image->'quality') is distinct from 'string'
       or jsonb_typeof(v_image->'note') is distinct from 'string'
       or char_length(btrim(v_image->>'note')) not between 1 and 300
       or (v_image->>'note') ~* '(caries|periodontitis|gingivitis|infecci[oó]n|absceso|fractura|necrosis|pulpitis|patolog[ií]a|diagn[oó]stico|tratamiento|urgencia|pron[oó]stico|tumor|quiste)' then
      raise exception using errcode='22023',message='Una evaluación de calidad no es válida.';
    end if;
    begin v_study_id := (v_image->>'studyId')::uuid;
    exception when others then raise exception using errcode='22023',message='Identificador de fotografía no válido.'; end;
    if v_study_id=any(v_image_ids) then
      raise exception using errcode='22023',message='El análisis repite una fotografía.';
    end if;
    v_view := v_image->>'view';
    v_quality := v_image->>'quality';
    if v_quality not in ('usable','limited','unusable')
       or not public.smyl_evidence_subtype_allowed('photograph',v_view) then
      raise exception using errcode='22023',message='La calidad o vista fotográfica no es válida.';
    end if;
    select * into v_study from public.smyl_clinical_evidence_studies
     where tenant_id=p_tenant and id=v_study_id for update;
    if not found or v_study.modality<>'photograph' or v_study.subtype<>v_view
       or v_study.status not in ('ready','under_review') then
      raise exception using errcode='42501',message='La fotografía no está disponible para análisis.';
    end if;
    if v_study.metadata->'analysis'->>'completed'='true' then
      raise exception using errcode='23514',message='La fotografía ya cuenta con un análisis conservado.';
    end if;
    if v_patient is null then
      v_patient:=v_study.patient_id;
      if not public.smyl_actor_can_access_patient_explicit(p_actor,p_tenant,v_patient,'clinical') then
        raise exception using errcode='42501',message='El paciente no está disponible para el rol clínico del actor.';
      end if;
    elsif v_patient<>v_study.patient_id then
      raise exception using errcode='23514',message='Todas las fotografías deben pertenecer al mismo paciente.';
    end if;
    if not exists(
      select 1 from public.smyl_clinical_evidence_assets a
      join public.smyl_patient_files f on f.tenant_id=a.tenant_id and f.id=a.patient_file_id
      where a.tenant_id=p_tenant and a.study_id=v_study_id and a.asset_role='original'
        and f.patient_id=v_study.patient_id and f.status='active' and f.category='clinical_photo'
        and f.mime_type in ('image/jpeg','image/png','image/webp') and f.sha256 is not null
    ) then raise exception using errcode='23514',message='La fotografía original no está disponible.'; end if;
    v_image_ids:=array_append(v_image_ids,v_study_id);
    v_study_ids:=array_append(v_study_ids,v_study_id);
    v_quality_by_study:=v_quality_by_study||jsonb_build_object(v_study_id::text,v_quality);
  end loop;

  select array_agg(x order by x) into v_study_ids from unnest(v_study_ids) x;
  select * into v_request from public.smyl_clinical_photo_analysis_requests
   where tenant_id=p_tenant and request_id=btrim(p_request_id) for update;
  if not found or v_request.status<>'processing' or v_request.actor_id<>p_actor
     or v_request.patient_id<>v_patient or v_request.model<>btrim(p_model)
     or v_request.study_ids<>v_study_ids then
    raise exception using errcode='42501',message='La reserva del análisis no está vigente.';
  end if;

  for v_finding in select value from jsonb_array_elements(p_report->'findings') loop
    if jsonb_typeof(v_finding) is distinct from 'object'
       or not (v_finding ?& array['id','studyId','view','tooth','category','observation','evidence','confidence'])
       or v_finding - array['id','studyId','view','tooth','category','observation','evidence','confidence'] <> '{}'::jsonb
       or jsonb_typeof(v_finding->'id') is distinct from 'string'
       or (v_finding->>'id') !~ '^f([1-9]|[12][0-9]|3[0-2])$'
       or jsonb_typeof(v_finding->'studyId') is distinct from 'string'
       or jsonb_typeof(v_finding->'view') is distinct from 'string'
       or jsonb_typeof(v_finding->'category') is distinct from 'string'
       or jsonb_typeof(v_finding->'observation') is distinct from 'string'
       or jsonb_typeof(v_finding->'evidence') is distinct from 'string'
       or jsonb_typeof(v_finding->'confidence') is distinct from 'number'
       or (v_finding->'tooth'<>'null'::jsonb and jsonb_typeof(v_finding->'tooth') is distinct from 'string')
       or char_length(btrim(v_finding->>'observation')) not between 1 and 400
       or char_length(btrim(v_finding->>'evidence')) not between 1 and 250
       or (v_finding->>'observation') ~* '(caries|periodontitis|gingivitis|infecci[oó]n|absceso|fractura|necrosis|pulpitis|patolog[ií]a|diagn[oó]stico|tratamiento|urgencia|pron[oó]stico|tumor|quiste)'
       or (v_finding->>'evidence') ~* '(caries|periodontitis|gingivitis|infecci[oó]n|absceso|fractura|necrosis|pulpitis|patolog[ií]a|diagn[oó]stico|tratamiento|urgencia|pron[oó]stico|tumor|quiste)'
       or (v_finding->>'confidence')::numeric not between 0 and 1 then
      raise exception using errcode='22023',message='Una sugerencia fotográfica no es válida.';
    end if;
    if (v_finding->>'id')=any(v_source_ids) then
      raise exception using errcode='22023',message='El análisis repite una sugerencia.';
    end if;
    begin v_study_id := (v_finding->>'studyId')::uuid;
    exception when others then raise exception using errcode='22023',message='Identificador de fotografía no válido.'; end;
    v_view:=v_finding->>'view';
    v_category:=v_finding->>'category';
    v_tooth:=nullif(v_finding->>'tooth','');
    if not (v_study_id=any(v_image_ids)) or coalesce(v_quality_by_study->>v_study_id::text,'')='unusable'
       or v_category not in ('deposit','color','wear','position','gap','soft_tissue','other')
       or (v_tooth is not null and v_tooth !~ '^([1-4][1-8]|[5-8][1-5])$') then
      raise exception using errcode='22023',message='La sugerencia no corresponde a una fotografía utilizable.';
    end if;
    select * into v_study from public.smyl_clinical_evidence_studies
     where tenant_id=p_tenant and id=v_study_id;
    if v_study.subtype<>v_view then
      raise exception using errcode='22023',message='La sugerencia no conserva su vista de origen.';
    end if;
    v_db_category:=case
      when v_category in ('position','gap') then 'orthodontic'
      when v_category='soft_tissue' then 'soft_tissue'
      when v_category='wear' then 'occlusion'
      else 'other' end;
    v_finding_id:=gen_random_uuid();
    insert into public.smyl_clinical_evidence_findings(
      id,tenant_id,patient_id,study_id,origin,category,evidence_level,label,description,
      anatomy,confidence,initial_state,model,payload,created_by,created_professional_id
    ) values (
      v_finding_id,p_tenant,v_patient,v_study_id,'ai',v_db_category,'model_candidate',
      case v_category
        when 'deposit' then 'Depósito visible por comprobar'
        when 'color' then 'Cambio de color por comprobar'
        when 'wear' then 'Desgaste aparente por comprobar'
        when 'position' then 'Posición aparente por comprobar'
        when 'gap' then 'Espacio visible por comprobar'
        when 'soft_tissue' then 'Tejido blando por comprobar'
        else 'Observación visual por comprobar' end,
      btrim(v_finding->>'observation'),
      case when v_tooth is null then '{"scope":"whole_mouth"}'::jsonb
           else jsonb_build_object('scope','tooth','fdi',v_tooth) end,
      (v_finding->>'confidence')::numeric,'pending',
      jsonb_build_object('provider',btrim(p_provider),'name',btrim(p_model),'requestId',btrim(p_request_id)),
      jsonb_build_object(
        'schema',1,'sourceId',v_finding->>'id','photoCategory',v_category,
        'evidence',v_finding->>'evidence','view',v_view,'requestId',btrim(p_request_id)
      ),p_actor,null
    );
    v_finding_ids:=array_append(v_finding_ids,v_finding_id);
    v_source_ids:=array_append(v_source_ids,v_finding->>'id');
    v_count:=v_count+1;
    insert into public.smyl_clinical_evidence_access_events(
      tenant_id,patient_id,study_id,action,actor_id,actor_professional_id,reference_id
    ) values (
      p_tenant,v_patient,v_study_id,'finding',p_actor,
      (select p.id from public.smyl_professionals p where p.tenant_id=p_tenant and p.user_id=p_actor and p.active limit 1),
      v_finding_id
    );
  end loop;

  for v_image in select value from jsonb_array_elements(p_report->'images') loop
    v_study_id:=(v_image->>'studyId')::uuid;
    update public.smyl_clinical_evidence_studies set
      quality=case when quality->>'status'='pending'
        then jsonb_build_object('status',v_image->>'quality','flags','[]'::jsonb,'notes',v_image->>'note')
        else quality end,
      metadata=metadata||jsonb_build_object('analysis',jsonb_build_object(
        'schema',1,'completed',true,'requestId',btrim(p_request_id),'provider',btrim(p_provider),
        'model',btrim(p_model),'quality',v_image->>'quality','qualityNote',v_image->>'note','findingCount',(
          select count(*) from jsonb_array_elements(p_report->'findings') f
          where f->>'studyId'=v_study_id::text
        ),'limitations',p_report->'limitations','completedAt',clock_timestamp()
      )),status='under_review',revision=revision+1,updated_by=p_actor,updated_at=clock_timestamp()
     where tenant_id=p_tenant and id=v_study_id;
    insert into public.smyl_clinical_evidence_access_events(
      tenant_id,patient_id,study_id,action,actor_id,actor_professional_id,reference_id
    ) values (
      p_tenant,v_patient,v_study_id,'update',p_actor,
      (select p.id from public.smyl_professionals p where p.tenant_id=p_tenant and p.user_id=p_actor and p.active limit 1),
      v_study_id
    );
  end loop;

  v_summary:=jsonb_build_object(
    'schema',1,'requestId',btrim(p_request_id),'patientId',v_patient,'studyIds',to_jsonb(v_study_ids),
    'findingIds',to_jsonb(v_finding_ids),'findingCount',v_count,'limitations',p_report->'limitations','persisted',true
  );
  insert into public.smyl_clinical_photo_analysis_runs(
    tenant_id,patient_id,request_id,provider,model,study_ids,report,result_summary,actor_id
  ) values (
    p_tenant,v_patient,btrim(p_request_id),btrim(p_provider),btrim(p_model),v_study_ids,p_report,v_summary,p_actor
  );
  update public.smyl_clinical_photo_analysis_requests set
    status='completed',lease_until=null,last_error='',updated_at=clock_timestamp()
   where tenant_id=p_tenant and request_id=btrim(p_request_id);
  return v_summary;
end;
$$;
revoke all on function public.smyl_store_clinical_photo_ai_analysis(uuid,uuid,text,text,text,jsonb)
  from public, anon, authenticated;
grant execute on function public.smyl_store_clinical_photo_ai_analysis(uuid,uuid,text,text,text,jsonb)
  to service_role;

create or replace function public.smyl_save_dental_record(p_patient_id uuid,p_expected_revision integer,p_document jsonb)
returns public.smyl_dental_records language plpgsql security definer set search_path = pg_catalog, public as $$
declare
 v_tenant uuid:=public.smyl_current_tenant(); v_actor uuid:=auth.uid(); result public.smyl_dental_records;
 item jsonb; k text; a jsonb; mark jsonb; seen text[]:=array[]::text[]; mark_ids text[];
 expected text; metadata jsonb; old_study jsonb;
 finding_event jsonb; source_ref jsonb;
 prior_finding jsonb;
 old_event jsonb; old_events jsonb; new_events jsonb; old_event_index bigint;
 v_events_by_id jsonb:='{}'::jsonb; v_superseded jsonb:='{}'::jsonb;
begin
 if v_actor is null or v_tenant is null
    or not public.smyl_has_permission(v_tenant,'clinical.write')
    or not exists(select 1 from public.camila_pacientes where id=p_patient_id and tenant_id=v_tenant)
    or not public.smyl_can_access_patient(v_tenant,p_patient_id,'clinical')
 then raise exception 'Dental access denied' using errcode='42501'; end if;

 if p_expected_revision is null or p_expected_revision<0 or p_document is null
 or jsonb_typeof(p_document) is distinct from 'object' or octet_length(p_document::text)>500000
 or p_document->'schema' is distinct from '1'::jsonb
 or jsonb_typeof(p_document->'teeth') is distinct from 'object'
 or jsonb_typeof(p_document->'studies') is distinct from 'array'
 or p_document-array['schema','teeth','studies','findings','periodontogram','dentition']<>'{}'::jsonb
 or (p_document ? 'dentition' and (jsonb_typeof(p_document->'dentition') is distinct from 'string'
   or p_document->>'dentition' not in ('permanent','mixed','primary')))
 then raise exception 'Invalid dental record' using errcode='22023'; end if;

 if p_document ? 'periodontogram' then
  perform public.smyl_validate_periodontal_exam(p_document->'periodontogram');
 end if;
 -- Límites de crecimiento (2026-12-10): 60 radiografías (las originales no se quitan del expediente, archivadas incluidas)
 -- y 1000 eventos de hallazgos (historial sólo de alta). El tope real sigue siendo el tamaño del documento (500 KB).
 if jsonb_array_length(p_document->'studies')>60 then
  raise exception 'El expediente dental alcanzó el máximo de 60 radiografías.' using errcode='22023';
 end if;
 for k,item in select key,value from jsonb_each(p_document->'teeth') loop
  if k !~ '^([1-4][1-8]|[5-8][1-5])$' or jsonb_typeof(item) is distinct from 'object'
   or item-array['observation','action','status']<>'{}'::jsonb
   or jsonb_typeof(item->'observation') is distinct from 'string' or length(item->>'observation')>2000
   or jsonb_typeof(item->'action') is distinct from 'string' or length(item->>'action')>2000
   or coalesce(item->>'status','') not in ('pending','following','done')
  then raise exception 'Invalid tooth note' using errcode='22023'; end if;
 end loop;

 if p_document ? 'findings' then
  if jsonb_typeof(p_document->'findings') is distinct from 'object'
   or (p_document->'findings')-array['schema','events']<>'{}'::jsonb
   or p_document->'findings'->'schema' is distinct from '2'::jsonb
   or jsonb_typeof(p_document->'findings'->'events') is distinct from 'array'
  then raise exception 'Invalid dental findings' using errcode='22023'; end if;
  if jsonb_array_length(p_document->'findings'->'events')>1000 then
   raise exception 'El historial de hallazgos alcanzó el máximo de 1000 registros.' using errcode='22023';
  end if;

  for finding_event in select value from jsonb_array_elements(p_document->'findings'->'events') loop
   if jsonb_typeof(finding_event) is distinct from 'object'
    or finding_event-array['id','tooth','surface','conditionCode','condition','state','capture','supersedes','sourceRef']<>'{}'::jsonb
    or coalesce(finding_event->>'id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or v_events_by_id ? (finding_event->>'id')
    or coalesce(finding_event->>'tooth','') !~ '^([1-4][1-8]|[5-8][1-5])$'
    or coalesce(finding_event->>'surface','') not in ('whole','M','D','V','L','O','I')
    or coalesce(finding_event->>'conditionCode','') not in ('caries','restoration','crown','endodontics','missing','implant','fracture','sealant','other')
    or jsonb_typeof(finding_event->'condition') is distinct from 'string'
    or btrim(coalesce(finding_event->>'condition',''))=''
    or length(finding_event->>'condition')>180
    or coalesce(finding_event->>'state','') not in ('active','following','resolved')
    or coalesce(finding_event->>'capture','') not in ('touch','voice')
    or not (finding_event ? 'supersedes')
    or not (finding_event ? 'sourceRef')
   then raise exception 'Invalid dental finding' using errcode='22023'; end if;

   if finding_event->>'surface'='O' and right(finding_event->>'tooth',1)::integer<4
   then raise exception 'Invalid occlusal surface' using errcode='22023'; end if;
   if finding_event->>'surface'='I' and right(finding_event->>'tooth',1)::integer>3
   then raise exception 'Invalid incisal surface' using errcode='22023'; end if;

   if finding_event->'supersedes'<>'null'::jsonb then
    if jsonb_typeof(finding_event->'supersedes') is distinct from 'string'
     or coalesce(finding_event->>'supersedes','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or not (v_events_by_id ? (finding_event->>'supersedes'))
     or v_superseded ? (finding_event->>'supersedes')
    then raise exception 'Invalid superseded finding' using errcode='22023'; end if;
    prior_finding:=v_events_by_id->(finding_event->>'supersedes');
    if prior_finding->>'tooth' is distinct from finding_event->>'tooth'
     or prior_finding->>'surface' is distinct from finding_event->>'surface'
     or prior_finding->'sourceRef' is distinct from finding_event->'sourceRef'
    then raise exception 'Invalid superseded finding target' using errcode='22023'; end if;
    v_superseded:=v_superseded||jsonb_build_object(finding_event->>'supersedes',true);
   end if;

   source_ref:=finding_event->'sourceRef';
   if source_ref<>'null'::jsonb and (
      jsonb_typeof(source_ref) is distinct from 'object'
      or source_ref-array['type','id']<>'{}'::jsonb
      or source_ref->>'type' is distinct from 'evidence_finding'
      or coalesce(source_ref->>'id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   ) then raise exception 'Invalid dental finding source' using errcode='22023'; end if;
   if source_ref<>'null'::jsonb and not exists(
      select 1 from public.smyl_clinical_evidence_findings f
      where f.tenant_id=v_tenant and f.patient_id=p_patient_id and f.id=(source_ref->>'id')::uuid
   ) then raise exception 'Foreign dental finding source' using errcode='42501'; end if;

   v_events_by_id:=v_events_by_id||jsonb_build_object(finding_event->>'id',finding_event);
  end loop;
 end if;

 for item in select value from jsonb_array_elements(p_document->'studies') loop
  if jsonb_typeof(item) is distinct from 'object' or item-array['id','type','label','date','asset','notes','marks']<>'{}'::jsonb
   or coalesce(item->>'id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   or (item->>'id')=any(seen) or coalesce(item->>'type','') not in ('panoramic','periapical','bitewing','other')
   or jsonb_typeof(item->'label') is distinct from 'string' or length(item->>'label')>100
   or jsonb_typeof(item->'notes') is distinct from 'string' or length(item->>'notes')>4000
   or jsonb_typeof(item->'date') is distinct from 'string' or (item->>'date'<>'' and item->>'date' !~ '^\d{4}-\d{2}-\d{2}$')
   or jsonb_typeof(item->'marks') is distinct from 'array'
  then raise exception 'Invalid study' using errcode='22023'; end if;
  seen:=array_append(seen,item->>'id');
  if item->>'date'<>'' then perform (item->>'date')::date; end if;
  a:=item->'asset';
  if a is null or jsonb_typeof(a) is distinct from 'object' or a-array['path','sha256','mime','bytes']<>'{}'::jsonb
   or coalesce(a->>'sha256','') !~ '^[0-9a-f]{64}$' or coalesce(a->>'mime','') not in ('image/png','image/jpeg')
   or jsonb_typeof(a->'bytes') is distinct from 'number' or coalesce(a->>'bytes','') !~ '^[0-9]{1,8}$'
  then raise exception 'Invalid radiograph' using errcode='22023'; end if;
  if (a->>'bytes')::bigint not between 16 and 20971520 then raise exception 'Invalid size' using errcode='22023'; end if;
  expected:=v_tenant::text||'/'||p_patient_id::text||'/'||(item->>'id')||'/'||(a->>'sha256')||'.'||split_part(a->>'mime','/',2);
  if a->>'path' is distinct from expected then raise exception 'Foreign radiograph' using errcode='42501'; end if;
  select o.metadata into metadata from storage.objects o where bucket_id='smyl-radiographs' and name=expected;
  if not found or metadata->>'mimetype' is distinct from a->>'mime' or (metadata->>'size')::bigint is distinct from (a->>'bytes')::bigint
  then raise exception 'Radiograph unavailable' using errcode='22023'; end if;
  if jsonb_array_length(item->'marks')>50 then raise exception 'Too many marks' using errcode='22023'; end if;
  mark_ids:=array[]::text[];
  for mark in select value from jsonb_array_elements(item->'marks') loop
   if jsonb_typeof(mark) is distinct from 'object' or mark-array['id','x','y','tooth','note']<>'{}'::jsonb
    or coalesce(mark->>'id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or (mark->>'id')=any(mark_ids)
    or jsonb_typeof(mark->'x') is distinct from 'number' or jsonb_typeof(mark->'y') is distinct from 'number'
    or jsonb_typeof(mark->'note') is distinct from 'string' or length(mark->>'note')>2000
    or jsonb_typeof(mark->'tooth') is distinct from 'string' or (mark->>'tooth'<>'' and mark->>'tooth' !~ '^([1-4][1-8]|[5-8][1-5])$')
   then raise exception 'Invalid mark' using errcode='22023'; end if;
   if (mark->>'x')::numeric not between 0 and 1 or (mark->>'y')::numeric not between 0 and 1 then raise exception 'Invalid coordinates' using errcode='22023'; end if;
   mark_ids:=array_append(mark_ids,mark->>'id');
  end loop;
 end loop;

 perform pg_advisory_xact_lock(hashtextextended(p_patient_id::text,13));
 select * into result from public.smyl_dental_records where tenant_id=v_tenant and patient_id=p_patient_id for update;
 -- Idempotent acknowledgement of a successful save whose response was lost.
 if result.revision=p_expected_revision+1 and result.document=p_document then return result; end if;
 if coalesce(result.revision,0)<>p_expected_revision then raise exception 'Dental revision conflict' using errcode='40001'; end if;

 -- Under the same patient lock as the odontogram, preserve closed visits and
 -- refuse to replace unfinished work or erase it from a stale/legacy client.
 if result.document ? 'periodontogram' and not (p_document ? 'periodontogram') then
  raise exception 'Periodontal exam missing; reload the dental record' using errcode='40001';
 end if;
 if p_document ? 'periodontogram' then
  if (result.document #>> '{periodontogram,id}') is distinct from (p_document #>> '{periodontogram,id}') then
   if result.document #>> '{periodontogram,status}' = 'draft' then
    raise exception 'Current periodontal exam is still open' using errcode='22023';
   end if;
   if exists(select 1 from public.smyl_dental_versions v where v.tenant_id=v_tenant
      and v.patient_id=p_patient_id and v.document #>> '{periodontogram,status}'='closed'
      and v.document #>> '{periodontogram,id}'=p_document #>> '{periodontogram,id}') then
    raise exception 'Periodontal exam already finalized' using errcode='22023';
   end if;
  elsif result.document #>> '{periodontogram,status}'='closed'
    and result.document->'periodontogram' is distinct from p_document->'periodontogram' then
   raise exception 'Closed periodontal exam is immutable' using errcode='22023';
  end if;
 end if;

 old_events:=coalesce(result.document->'findings'->'events','[]'::jsonb);
 new_events:=coalesce(p_document->'findings'->'events','[]'::jsonb);
 if jsonb_typeof(old_events) is distinct from 'array'
  or jsonb_typeof(new_events) is distinct from 'array'
  or jsonb_array_length(new_events)<jsonb_array_length(old_events)
  or (result.document ? 'findings' and not (p_document ? 'findings'))
 then raise exception 'Dental findings are append only' using errcode='22023'; end if;
 for old_event,old_event_index in
  select value,ordinality from jsonb_array_elements(old_events) with ordinality
 loop
  if new_events->((old_event_index-1)::integer) is distinct from old_event
  then raise exception 'Dental findings are append only' using errcode='22023'; end if;
 end loop;

 for old_study in select value from jsonb_array_elements(coalesce(result.document->'studies','[]'::jsonb)) loop
  if not exists(select 1 from jsonb_array_elements(p_document->'studies') v where v->>'id'=old_study->>'id' and v->'asset'=old_study->'asset')
  then raise exception 'Original radiographs are immutable' using errcode='22023'; end if;
 end loop;
 insert into public.smyl_dental_records(patient_id,tenant_id,revision,document,updated_by,updated_at)
 values(p_patient_id,v_tenant,p_expected_revision+1,p_document,v_actor,clock_timestamp())
 on conflict(patient_id) do update set revision=excluded.revision,document=excluded.document,updated_by=excluded.updated_by,updated_at=excluded.updated_at
   where smyl_dental_records.tenant_id=excluded.tenant_id
 returning * into result;
 if result.patient_id is null then raise exception 'Dental access denied' using errcode='42501'; end if;
 insert into public.smyl_dental_versions select result.*;
 return result;
end;
$$;
revoke all on function public.smyl_save_dental_record(uuid,integer,jsonb) from public,anon;
grant execute on function public.smyl_save_dental_record(uuid,integer,jsonb) to authenticated;

commit;
