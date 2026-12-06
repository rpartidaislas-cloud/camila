-- SMYL · Entrevista inicial: voz de MILA (ElevenLabs) para el botón «Escuchar» de las pantallas.
-- Función nueva, SOLO LECTURA (salvo lo que ya hace la guardia: contar intentos fallidos de dispositivo):
--   smyl_interview_intake_screen_tts_check(p_id, p_device_hash) -> {ok:false} | {ok:true, tenant_id, voice_consent}
-- La llama la Edge Function smyl-intake-interview (service_role). Valida id + dispositivo con smyl_interview_intake_guard
-- (rechaza enlaces vencidos, revocados, enviados, bloqueados o de clínica inactiva). voice_consent es true si la persona ya dio
-- su consentimiento de voz en esta entrevista; el servidor lo exige para leer la pantalla de revisión (lo que MILA entendió).
-- No modifica la fila. Ninguna migración anterior se edita.

begin;

create or replace function public.smyl_interview_intake_screen_tts_check(p_id uuid, p_device_hash text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
begin
  if v.id is null then return jsonb_build_object('ok', false); end if;
  return jsonb_build_object(
    'ok', true,
    'tenant_id', v.tenant_id,
    'voice_consent', coalesce(v.voice->>'consent_at', '') <> ''
  );
end;
$$;

revoke all on function public.smyl_interview_intake_screen_tts_check(uuid, text) from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_screen_tts_check(uuid, text) to service_role;

commit;
