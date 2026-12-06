-- Solicitudes directas y reiteraciones breves con contexto de tratamiento.
begin;

create or replace function public.smyl_auto_media_matches(p_rule jsonb,p_message text,p_channel text,p_mime text)
returns boolean language plpgsql immutable set search_path=pg_catalog,public as $$
declare
  current_text text := public.smyl_media_words(reverse(split_part(reverse(btrim(coalesce(p_message,''))),chr(10),1)));
  all_text text := public.smyl_media_words(coalesce(p_message,''));
  requested text[] := public.smyl_media_requested_formats(p_message);
  kind text := case when p_mime in ('image/jpeg','image/png') then 'image' when p_mime='video/mp4' then 'video' end;
  mixed_text text;
begin
  if length(coalesce(p_message,''))>4000 or current_text='' or kind is null
    or coalesce(jsonb_typeof(p_rule->'auto_channels'),'')<>'array'
    or not coalesce(p_rule->'auto_channels' ? p_channel,false)
    or cardinality(requested)<>1 or kind<>requested[1]
    or not coalesce(public.smyl_media_applies(p_rule,p_message,p_channel),false)
    or not coalesce(public.smyl_media_has_phrase(current_text,p_rule->'requests'),false) then return false; end if;

  -- Fallar cerrado ante rechazo, reclamo, información clínica/personal o una
  -- descripción de algo visto/recibido, incluso si aparece en el turno anterior.
  if all_text ~ '\m(no|nunca|tampoco|basta|baja|cancelar|cancela|olvidalo|detente|rechazo|reclamo|queja|estafa|devolucion|reembolso|problema|error|sirve|fallo|dolor|duele|doliendo|sangra|sangrado|hinchado|hinchada|inflamacion|infeccion|urgencia|emergencia|medicamento|medicina|dosis|receta|diagnostico|diagnosticar|diagnostiques|revisar|revises|interpretar|interpretes|expediente|radiografia|radiografias|tomografia|rx|mis|mio|mia|mios|mias|precio|costo|presupuesto|pago|cobro)\M'
    or all_text ~ '\m(en mi|para mi|mi diente|mi muela|mi boca|mi sonrisa|mi caso|mi foto|mi video|me quedaria|me quedarian|sin fotos|sin imagenes|sin video|sin videos|sin audio|sin audios)\M'
    or all_text ~ '\m(te mando|te envio|te comparto|te adjunto|me mandaron|me enviaste|me enviaron|ya recibi|ya vi|borrar|eliminar|retirar|quiero enviar|quiero mandar|puedo enviar|puedo mandar)\M'
    or current_text ~ '\m(ayer|vi|vimos|visto|recibi|recibimos|mandaron|mandaste|enviaron|enviaste|mire|adjunto|adjunte|grabado|grabe|editar|crear|hacer|te|ti|ustedes)\M'
    or current_text ~ '\m(quiero|quisiera|puedo|podria) (enviar|mandar|compartir|adjuntar|mostrar|ensenar)\M' then return false; end if;

  -- En v1 no se elige por el paciente entre temas o formatos mezclados.
  mixed_text := all_text;
  if current_text like 'y %' then
    mixed_text := left(all_text,greatest(0,length(all_text)-length(current_text)))||substr(current_text,3);
    current_text := substr(current_text,3);
  end if;
  if replace(mixed_text,'antes y despues','antes despues') ~ '\m(y|e|o|u|ademas|tambien|ambos|diferentes)\M' then return false; end if;

  -- Acepta peticiones cortas nominales y verbos de solicitud. Mencionar que
  -- existe un video o una foto, por sí solo, no es permiso para enviar material.
  if current_text !~ '\m(quiero|quisiera|gustaria|manda|mandame|mandan|mandas|mandar|mandarme|mandarias|mandarian|envia|enviame|envian|envias|enviar|enviarme|enviarias|envien|comparte|comparteme|comparten|compartes|compartir|compartirme|compartan|muestra|muestrame|muestran|muestras|mostrar|mostrarme|ensena|ensename|ensenan|ensenas|ensenar|ensenarme|pasa|pasame|pasar|pasarme|tienes|tienen|tendras|tendran|hay)\M'
    and current_text !~ '^(hola |por favor |buenos dias |buenas tardes |buenas noches )*(le |les )?(solicito|necesito|deseo|me interesa ver|puedo ver|podria ver) (ver |recibir |que me envien |que me manden )?(un |una |unos |unas |el |la |los |las )?(foto|fotos|fotografia|fotografias|imagen|imagenes|video|videos|videito|videitos|clip|clips)\M'
    and current_text !~ '^(si |por favor )?(la|las|el|los) (foto|fotos|fotografia|fotografias|imagen|imagenes|video|videos|videito|videitos|clip|clips)( por favor| porfa| gracias)?$'
    and current_text !~ '^(un |una |unos |unas )?(foto|fotos|fotografia|fotografias|imagen|imagenes|video|videos|videito|videitos|clip|clips)\M' then return false; end if;

  -- Sólo una petición elíptica hereda tema del turno anterior. Si la solicitud
  -- actual nombra otro tratamiento, debe coincidir con esta regla por sí misma.
  if not public.smyl_media_has_phrase(current_text,p_rule->'topics') and exists (
    select 1 from regexp_split_to_table(current_text,' +') token
    where token not in ('a','al','algo','algun','alguna','algunos','algunas','antes','asi','audio','audios','clip','clips','como','comparte','comparten','compartes','compartir','compartirme','compartan','comparteme','con','de','del','despues','el','en','ensena','ensename','ensenan','ensenas','ensenar','ensenarme','envie','envia','envien','enviame','envian','envias','enviar','enviarme','enviarias','ejemplo','ejemplos','eso','esa','ese','estas','estos','esto','esos','esas','favor','foto','fotos','fotografia','fotografias','gracias','gustaria','hay','hola','imagen','imagenes','la','las','lo','los','luce','lucen','manda','mandame','mandan','mandas','mandar','mandarme','mandarias','mandarian','me','muestra','muestrame','muestran','muestras','mostrar','mostrarme','mas','nota','notas','para','pasa','pasame','pasar','pasarme','por','porfa','podrias','podrian','podria','posible','puede','pueden','puedes','queda','quedan','quiero','quisiera','recibir','respecto','se','si','sobre','solicito','necesito','deseo','interesa','puedo','tienen','tiene','tienes','tendras','tendran','un','una','unas','unos','ver','vemos','ve','ven','video','videos','videito','videitos','voz','ya')
  ) then return false; end if;
  return true;
end;
$$;

commit;
