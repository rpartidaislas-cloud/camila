-- SMYL · Entrevista inicial: perfil mínimo para que MILA no haga preguntas que no aplican (p. ej. embarazo a un hombre).
-- Función nueva, SOLO LECTURA (salvo lo que ya hace la guardia: contar intentos fallidos de dispositivo):
--   smyl_interview_intake_voice_profile(p_id, p_device_hash) -> {ok:false} | {ok:true, sexo, edad}
-- sexo: lo que la persona indicó en «Sus datos» (femenino / masculino / otro) o null. edad: años cumplidos, calculados aquí con la
-- fecha de nacimiento (hoy en hora de Ciudad de México), o null si no la indicó. NO devuelve la fecha ni ningún otro dato.
-- La llama la Edge Function smyl-intake-interview (service_role); valida id + dispositivo con smyl_interview_intake_guard.
-- Ninguna migración anterior se edita.

begin;

create or replace function public.smyl_interview_intake_voice_profile(p_id uuid, p_device_hash text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
  v_sexo text;
  v_fecha_txt text;
  v_edad integer;
begin
  if v.id is null then return jsonb_build_object('ok', false); end if;
  v_sexo := nullif(btrim(coalesce(v.contact->>'genero', '')), '');
  if v_sexo is not null and v_sexo not in ('femenino', 'masculino', 'otro') then v_sexo := null; end if;
  v_fecha_txt := btrim(coalesce(v.contact->>'fecha_nacimiento', ''));
  if v_fecha_txt ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    begin
      v_edad := extract(year from age((now() at time zone 'America/Mexico_City')::date, v_fecha_txt::date))::integer;
      if v_edad < 0 then v_edad := null; end if;
    exception when others then
      v_edad := null;
    end;
  end if;
  return jsonb_build_object('ok', true, 'sexo', v_sexo, 'edad', v_edad);
end;
$$;

revoke all on function public.smyl_interview_intake_voice_profile(uuid, text) from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_voice_profile(uuid, text) to service_role;

commit;
