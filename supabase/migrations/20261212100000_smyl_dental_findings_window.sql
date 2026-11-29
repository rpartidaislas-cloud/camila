-- SMYL · Hallazgos del odontograma registrados dentro de una ventana de tiempo (solo lectura).
--
-- Los hallazgos viven en una lista de solo alta dentro del documento dental del paciente y no traen fecha ni consulta, pero cada guardado
-- deja una versión completa con su fecha (smyl_dental_versions). Esta función compara la última versión ANTERIOR al inicio de la ventana con
-- la última versión DENTRO de la ventana y devuelve los hallazgos que aparecen en la segunda y no en la primera: lo registrado, corregido o
-- resuelto en ese lapso. Sirve para armar la impresión diagnóstica con «lo de esta consulta». La pantalla usa como inicio el comienzo del día en que se
-- abrió la consulta, porque la consulta nace con la primera nota, receta o consumo y los hallazgos suelen marcarse antes.
--
--   · No escribe nada, no cambia el guardado del odontograma ni ninguna tabla. Es aproximada por diseño: una consulta abierta varios días
--     incluye todo ese lapso y dos visitas el mismo día se mezclan; el cliente lo dice así («registrados desde el inicio del día en que abriste esta consulta»).
--   · Lee dos documentos como máximo. Permisos: clinical.read y acceso clínico al paciente (los mismos que la lectura de versiones).
-- Aditiva e idempotente. Requiere 20261113120000_smyl_dental_findings_v2.sql (hallazgos v2).

begin;

create or replace function public.smyl_dental_findings_between(p_patient_id uuid, p_from timestamptz, p_to timestamptz default null)
returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_to timestamptz := coalesce(p_to, now());
  v_base public.smyl_dental_versions;
  v_end public.smyl_dental_versions;
  v_base_ids text[] := array[]::text[];
  v_events jsonb;
begin
  if auth.uid() is null or v_tenant is null
     or not public.smyl_has_permission(v_tenant, 'clinical.read')
     or not exists (select 1 from public.camila_pacientes where id = p_patient_id and tenant_id = v_tenant)
     or not public.smyl_can_access_patient(v_tenant, p_patient_id, 'clinical')
  then
    raise exception using errcode = '42501', message = 'No tienes acceso al odontograma de este paciente.';
  end if;
  if p_from is null or p_from > v_to then
    raise exception using errcode = '22023', message = 'La ventana de fechas no es válida.';
  end if;

  select * into v_base from public.smyl_dental_versions
   where tenant_id = v_tenant and patient_id = p_patient_id and updated_at < p_from
   order by updated_at desc, revision desc limit 1;
  select * into v_end from public.smyl_dental_versions
   where tenant_id = v_tenant and patient_id = p_patient_id and updated_at >= p_from and updated_at <= v_to
   order by updated_at desc, revision desc limit 1;

  -- Nada se guardó dentro de la ventana.
  if v_end.patient_id is null then
    return jsonb_build_object('baseline_revision', v_base.revision, 'end_revision', null, 'events', '[]'::jsonb);
  end if;

  if v_base.patient_id is not null and jsonb_typeof(v_base.document #> '{findings,events}') = 'array' then
    select coalesce(array_agg(e->>'id'), array[]::text[]) into v_base_ids from jsonb_array_elements(v_base.document #> '{findings,events}') e;
  end if;

  -- Eventos del final que no estaban al inicio; si reemplazan a uno anterior, se adjunta qué decía (antes de la corrección).
  select coalesce(jsonb_agg(
           jsonb_build_object(
             'id', e->>'id', 'tooth', e->>'tooth', 'surface', e->>'surface', 'conditionCode', e->>'conditionCode', 'condition', e->>'condition',
             'state', e->>'state', 'capture', e->>'capture', 'supersedes', e->'supersedes',
             'replaces', (select jsonb_build_object('condition', p->>'condition', 'state', p->>'state')
                            from jsonb_array_elements(v_end.document #> '{findings,events}') p
                           where e->>'supersedes' is not null and p->>'id' = e->>'supersedes' limit 1))
           order by ord), '[]'::jsonb)
    into v_events
    from jsonb_array_elements(case when jsonb_typeof(v_end.document #> '{findings,events}') = 'array' then v_end.document #> '{findings,events}' else '[]'::jsonb end)
         with ordinality as t(e, ord)
   where not ((e->>'id') = any(v_base_ids));

  return jsonb_build_object('baseline_revision', v_base.revision, 'end_revision', v_end.revision, 'events', v_events);
end;
$$;

revoke all on function public.smyl_dental_findings_between(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.smyl_dental_findings_between(uuid, timestamptz, timestamptz) to authenticated;

comment on function public.smyl_dental_findings_between(uuid, timestamptz, timestamptz) is
  'Hallazgos del odontograma nuevos entre dos fechas (comparando versiones guardadas). Solo lectura y aproximada; ver la migración.';

commit;
