-- SMYL · «Mostrar como botón en la consulta» por servicio del catálogo.
-- Cada servicio declara, al darlo de alta o editarlo en Configuración › Servicios, si sale como botón al llenar la nota de la consulta.
-- false = no sale (los servicios ya existentes quedan así; no hay backfill: la clínica decide cuáles activar).
-- Aditiva e idempotente. Sin políticas, grants ni funciones nuevos: la columna cae bajo las políticas y permisos de tabla vigentes de smyl_services
-- (smyl_services_manage para escribir). Los disparadores existentes no necesitan cambios:
--   · smyl_capture_service_version guarda to_jsonb(new), así que la columna entra sola en la copia de versión.
--   · smyl_service_catalog_revision compara una lista fija de columnas; este dato operativo no sube la revisión
--     (igual que consulta_tipo y requires_quote), por lo que no cambia cotizaciones ni cargos ya congelados.
--   · smyl_services_price_guard solo mira reference_price.
begin;

alter table public.smyl_services add column if not exists en_consulta boolean not null default false;

comment on column public.smyl_services.en_consulta is 'true = el servicio sale como botón al llenar la nota de la consulta. false = solo aparece en «Más servicios…». Lo decide la clínica en Configuración › Servicios.';

commit;
