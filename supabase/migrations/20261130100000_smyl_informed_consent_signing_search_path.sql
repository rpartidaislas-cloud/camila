-- Firma del consentimiento: gen_random_bytes() vive en pgcrypto, que en Supabase está en el esquema `extensions`.
-- Las funciones de firma se crearon con search_path = pg_catalog, public, así que al generar el código del QR (y el folio
-- de la firma local) fallaban con «function gen_random_bytes(integer) does not exist» (42883). La migración de reseñas
-- verificadas ya usa pg_catalog, public, extensions por la misma razón. Idempotente y sin cambiar cuerpos ni permisos.
begin;

create extension if not exists pgcrypto with schema extensions;

alter function public.smyl_create_informed_consent_signature_link(uuid, text, text, text, text, text)
  set search_path = pg_catalog, public, extensions;
alter function public.smyl_finalize_informed_consent_signature(uuid, text, text, text, text, text, text, text, uuid, boolean, boolean)
  set search_path = pg_catalog, public, extensions;

commit;
