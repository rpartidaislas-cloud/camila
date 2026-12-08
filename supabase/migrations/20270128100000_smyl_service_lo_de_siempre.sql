-- SMYL · «Lo de siempre» por servicio del catálogo.
-- Cada servicio puede guardar los valores habituales de la nota de consulta (consulta_defaults) y cada cuánto sugerir la próxima cita
-- (next_visit_days). null = sin sugerencia: la Consulta se comporta como hasta hoy. Sin backfill: la clínica decide qué servicios llenar.
-- Aditiva e idempotente. Sin políticas, grants ni funciones nuevos: las columnas caen bajo las políticas vigentes de smyl_services
-- (smyl_services_read: schedule.read, settings.manage o catalog.manage; smyl_services_manage: settings.manage o catalog.manage, con
-- tenant_id = smyl_current_tenant()), definidas en 20261109090000_smyl_catalog_price_permission.sql. Los disparadores existentes no cambian:
--   · smyl_capture_service_version guarda to_jsonb(new), así que las columnas entran solas en la copia de versión.
--   · smyl_service_catalog_revision compara una lista fija de columnas (precio, nombre, fiscal…). Estos datos son operativos (una sugerencia
--     para la nota y la agenda, igual que consulta_tipo, en_consulta y requires_quote), no cambian lo que se cobró ni se cotizó:
--     NO suben la revisión, para no invalidar cotizaciones ni cargos ya congelados. Por eso no se reemplaza esa función.
--   · smyl_services_price_guard solo mira reference_price.
begin;

alter table public.smyl_services add column if not exists consulta_defaults jsonb;
alter table public.smyl_services add column if not exists next_visit_days integer;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'smyl_services_consulta_defaults_check' and conrelid = 'public.smyl_services'::regclass) then
    alter table public.smyl_services add constraint smyl_services_consulta_defaults_check
      check (consulta_defaults is null or (jsonb_typeof(consulta_defaults) = 'object' and octet_length(consulta_defaults::text) <= 4000));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'smyl_services_next_visit_days_check' and conrelid = 'public.smyl_services'::regclass) then
    alter table public.smyl_services add constraint smyl_services_next_visit_days_check
      check (next_visit_days is null or next_visit_days between 1 and 730);
  end if;
end;
$$;

comment on column public.smyl_services.consulta_defaults is 'Valores habituales de la nota de consulta para este servicio: objeto {clave_de_plantilla: "opción" | ["opción", …] | "texto"}, con las claves de la plantilla de su consulta_tipo. Lo valida el cliente con las opciones de smyl-consulta-plantillas.js. Es una sugerencia que el doctor revisa y firma, no una regla clínica. null = sin valores habituales.';
comment on column public.smyl_services.next_visit_days is 'Cada cuántos días sugerir la próxima cita tras este servicio (1 a 730). Es una sugerencia que la persona que atiende puede cambiar. null = sin sugerencia.';

commit;
