// La lista de sentinelas vive en supabase/functions/_shared/migration-sentinels.mjs (la usa también la Edge Function smyl-platform).
// Este archivo solo la reexporta para el workflow y las pruebas que ya lo importan.
export * from '../supabase/functions/_shared/migration-sentinels.mjs';
