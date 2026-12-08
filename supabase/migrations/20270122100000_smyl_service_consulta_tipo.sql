-- SMYL · «Tipo de consulta» por servicio del catálogo.
-- Cada servicio puede declarar qué plantilla pide la Consulta al atenderlo (limpieza, resina, extracción, endodoncia u otro).
-- null = «Automático (por el nombre)»: la Consulta sigue adivinando por el nombre del servicio, como hasta hoy. Sin backfill.
-- Aditiva e idempotente. Sin políticas ni funciones nuevas: la escritura la siguen cubriendo las políticas vigentes de smyl_services
-- (smyl_services_manage). Los disparadores existentes no necesitan cambios:
--   · smyl_capture_service_version guarda to_jsonb(new), así que la columna entra sola en la copia de versión.
--   · smyl_service_catalog_revision compara una lista fija de columnas (precio, nombre, fiscal…); este dato operativo no sube la revisión
--     (igual que requires_quote y prep_instructions), por lo que no cambia cotizaciones ni cargos ya congelados.
--   · smyl_services_price_guard solo mira reference_price.
begin;

alter table public.smyl_services add column if not exists consulta_tipo text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'smyl_services_consulta_tipo_check' and conrelid = 'public.smyl_services'::regclass) then
    alter table public.smyl_services add constraint smyl_services_consulta_tipo_check
      check (consulta_tipo is null or consulta_tipo in ('limpieza', 'resina', 'extraccion', 'endodoncia', 'otro'));
  end if;
end;
$$;

comment on column public.smyl_services.consulta_tipo is 'Plantilla de la Consulta para este servicio: limpieza, resina, extraccion, endodoncia u otro. null = automático (por el nombre).';

commit;
