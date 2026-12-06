-- SMYL · Entrevista inicial: cuentas de prueba sin los límites de uso de la voz (Aditiva e idempotente; una función nueva).
--  * smyl_interview_intake_voice_exempt(p_id, p_device_hash, p_emails) -> boolean: true solo si el enlace (validado con id + dispositivo
--    por smyl_interview_intake_guard) lo creó una cuenta cuyo correo está en p_emails. No devuelve el correo ni ningún otro dato.
--  * La lista NO vive en la base ni en el código: es el secreto SMYL_INTAKE_VOICE_UNLIMITED_EMAILS de la Edge Function.
--  * Solo service_role (la llama la Edge Function smyl-intake-interview). Ninguna migración anterior se edita.

begin;

create or replace function public.smyl_interview_intake_voice_exempt(p_id uuid, p_device_hash text, p_emails text[])
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
begin
  -- smyl:voz-cuentas-de-prueba
  if v.id is null or v.created_by is null or p_emails is null or coalesce(array_length(p_emails, 1), 0) = 0 or array_length(p_emails, 1) > 20 then
    return false;
  end if;
  return exists (
    select 1 from auth.users u
    where u.id = v.created_by
      and u.email is not null
      and lower(btrim(u.email)) in (select lower(btrim(e)) from unnest(p_emails) as e where e is not null and btrim(e) <> '')
  );
end;
$$;

revoke all on function public.smyl_interview_intake_voice_exempt(uuid, text, text[]) from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_voice_exempt(uuid, text, text[]) to service_role;

commit;
