-- Galería opcional por tratamiento, sin habilitar ni reclasificar reglas existentes.

begin;

set local lock_timeout='3s';

-- The same guard applies to rule tests, normal automatic requests, synthetic
-- gallery choices and short follow-ups. Input has been normalized to words.
create or replace function public.smyl_media_declined_or_clinical(p_words text) returns boolean
language sql immutable strict set search_path=pg_catalog as $$
  select p_words ~ '\m(dejen?|dejas?|dejad|dejar|dejame|dejenme|evit(a|an|ar|as|e|en|emos)|paren?|parar|par[ae]n? de|ces[ae]n?|basta|baja|stop|desuscrib[a-z]*|cancel[a-z]*|deten[a-z]*|suspend[a-z]*|rechaz[a-z]*|prohib[a-z]*|nada de|ni una?|sangr[a-z]*|hemorrag[a-z]*|ahog[a-z]*|asfix[a-z]*|disnea|respir(a|ar|o|as|an|aba|ando|acion|atorias?|atorios?)|falta (el |de )?(aire|aliento)|cuesta (mucho )?(tragar|respirar)|dificultad(es)? (para |al )?(tragar|respirar)|dolor[a-z]*|duel(e|en|a|an)|hinch[a-z]*|inflam[a-z]*|infeccion[a-z]*|fiebre|urgente|urgencias?|emergencias?|desmay[a-z]*|alerg[a-z]*|ni|presion en (el |mi )?pecho|opresion en (el |mi )?pecho|contactar[a-z]*|recepcion[a-z]*|comunicarme|comuniqueme|comuniquenme|asesor[a-z]*|atencion humana|persona real|hablar con|equipo humano)\M';
$$;
revoke all on function public.smyl_media_declined_or_clinical(text) from public,anon,authenticated,service_role;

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
  if public.smyl_media_declined_or_clinical(all_text)
    or all_text ~ '\m(no|nunca|tampoco|basta|baja|cancelar|cancela|olvidalo|detente|rechazo|reclamo|queja|estafa|devolucion|reembolso|problema|error|sirve|fallo|dolor|duele|doliendo|sangra|sangrado|hinchado|hinchada|inflamacion|infeccion|urgencia|emergencia|medicamento|medicina|dosis|receta|diagnostico|diagnosticar|diagnostiques|revisar|revises|interpretar|interpretes|expediente|radiografia|radiografias|tomografia|rx|mis|mio|mia|mios|mias|precio|costo|presupuesto|pago|cobro)\M'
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

create or replace function public.smyl_edit_media_rule(p_action text,p_id uuid,p_revision integer,
  p_draft jsonb default null,p_message text default '',p_channel text default 'whatsapp')
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  clinic uuid := public.smyl_current_tenant();
  r public.smyl_media_rules;
  k text; mime text; asset text; service text; auto_channels jsonb;
  matches boolean; auto_matches boolean; formats text[]; kind text; private_bucket boolean;
begin
  if clinic is null or auth.uid() is distinct from clinic then raise insufficient_privilege; end if;
  if p_action in ('activate','pause') then
    perform pg_advisory_xact_lock(hashtextextended('smyl:auto-media-rules:'||clinic::text,0));
  end if;
  if p_action='save' then
    if p_draft is null or jsonb_typeof(p_draft)<>'object' or pg_column_size(p_draft)>20000
      or length(trim(coalesce(p_draft->>'title',''))) not between 1 and 80
      or length(trim(coalesce(p_draft->>'text',''))) not between 1 and 1000 then
      raise exception 'Escribe un título y una respuesta.'; end if;
    foreach k in array array['topics','requests','exclude','channels'] loop
      if coalesce(jsonb_typeof(p_draft->k),'')<>'array' then raise exception 'Revisa las condiciones.'; end if;
      if jsonb_array_length(p_draft->k)>30 or (k<>'exclude' and jsonb_array_length(p_draft->k)=0)
        or exists(select 1 from jsonb_array_elements(p_draft->k) as x(v)
          where jsonb_typeof(v)<>'string' or length(btrim(v#>>'{}')) not between 1 and 80 or public.smyl_media_words(v#>>'{}')='') then
        raise exception 'Revisa las palabras y los canales de la regla.'; end if;
    end loop;
    if exists(select 1 from jsonb_array_elements_text(p_draft->'channels') as x(v)
      where v not in ('whatsapp','instagram','messenger')) then raise exception 'Canal desconocido.'; end if;
    service := case when p_draft ? 'service_id' then btrim(p_draft->>'service_id') else '' end;
    if (p_draft ? 'service_id' and jsonb_typeof(p_draft->'service_id')<>'string') or service is null then raise exception 'Tratamiento no válido.'; end if;
    if service<>'' then
      if service !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then raise exception 'Tratamiento no válido.'; end if;
      service := service::uuid::text;
      if not exists(select 1 from public.smyl_services s where s.id=service::uuid and s.tenant_id=clinic and s.active) then raise exception 'Elige un tratamiento activo de esta clínica.'; end if;
    end if;
    auto_channels := case when p_draft ? 'auto_channels' then p_draft->'auto_channels' else '[]'::jsonb end;
    if jsonb_typeof(auto_channels) is distinct from 'array' then raise exception 'Revisa los canales automáticos.'; end if;
    if jsonb_array_length(auto_channels)>3 or exists(select 1 from jsonb_array_elements(auto_channels) x(v)
      where jsonb_typeof(v)<>'string' or not (p_draft->'channels' ? (v#>>'{}')))
      or (select count(*)<>count(distinct v) from jsonb_array_elements_text(auto_channels) x(v)) then raise exception 'Los canales automáticos deben estar incluidos en los canales de la regla.'; end if;
    asset := coalesce(p_draft->>'asset','');
    if asset<>'' then
      select o.metadata->>'mimetype',not b.public into mime,private_bucket from storage.objects o join storage.buckets b on b.id=o.bucket_id
        where o.bucket_id='smyl-assistant-media' and o.name=asset and split_part(o.name,'/',1)=clinic::text;
      if mime is null then raise exception 'Selecciona un archivo de esta clínica.'; end if;
      if mime not in ('image/jpeg','image/png','video/mp4','audio/mpeg','audio/mp4') then raise exception 'El formato del archivo no es compatible.'; end if;
    end if;
    if jsonb_array_length(auto_channels)>0 and (not coalesce(private_bucket,false) or not (
      (mime='image/jpeg' and asset ~* '\.jpe?g$') or (mime='image/png' and asset ~* '\.png$') or (mime='video/mp4' and asset ~* '\.mp4$')
    )) then raise exception 'El envío automático requiere una imagen JPG/PNG o un video MP4 de la biblioteca privada.'; end if;
    if p_draft ? 'gallery' then
      if jsonb_array_length(auto_channels)=0 or service='' then raise exception 'La galería necesita tratamiento y canal automático.'; end if;
      if not public.smyl_media_has_phrase(case when mime='video/mp4' then 'video' else 'foto' end,p_draft->'requests') then
        raise exception 'Incluye foto o video en las palabras de solicitud de la galería.'; end if;
      if jsonb_typeof(p_draft->'gallery') is distinct from 'object' or coalesce(p_draft#>>'{gallery,category}','') not in ('results','procedure','types','care','overview')
        or coalesce(p_draft#>>'{gallery,origin}','') not in ('case','educational')
        or jsonb_typeof(p_draft#>'{gallery,consent}') is distinct from 'boolean'
        or (p_draft#>>'{gallery,origin}'='case' and p_draft#>'{gallery,consent}' is distinct from 'true'::jsonb)
        or p_draft->'gallery' is distinct from jsonb_build_object('category',p_draft#>>'{gallery,category}','origin',p_draft#>>'{gallery,origin}','consent',p_draft#>'{gallery,consent}')
        then raise exception 'Revisa la categoría y confirma la autorización de uso del caso antes de publicar.'; end if;
    end if;
    p_draft := jsonb_build_object('title',trim(p_draft->>'title'),'text',trim(p_draft->>'text'),
      'asset',asset,'topics',p_draft->'topics','requests',p_draft->'requests','exclude',p_draft->'exclude','channels',p_draft->'channels',
      'service_id',service,'auto_channels',auto_channels) || case when p_draft ? 'gallery' then jsonb_build_object('gallery',p_draft->'gallery') else '{}'::jsonb end;
    if p_revision=0 then
      insert into public.smyl_media_rules(id,tenant_id,draft) values(p_id,clinic,p_draft) returning * into r;
    else
      update public.smyl_media_rules set draft=p_draft,revision=revision+1,tested_revision=null,
        auto_tested_revision=null,auto_tested_channel=null,auto_tested_kind=null
        where id=p_id and tenant_id=clinic and revision=p_revision returning * into r;
    end if;
  else
    select * into r from public.smyl_media_rules where id=p_id and tenant_id=clinic and revision=p_revision for update;
    if found then
      if p_action in ('test','activate') then
        asset := coalesce(r.draft->>'asset',''); service := coalesce(r.draft->>'service_id','');
        auto_channels := coalesce(r.draft->'auto_channels','[]'::jsonb);
        select o.metadata->>'mimetype',not b.public into mime,private_bucket from storage.objects o join storage.buckets b on b.id=o.bucket_id
          where o.bucket_id='smyl-assistant-media' and o.name=asset and split_part(o.name,'/',1)=clinic::text;
        if asset='' or mime is null then raise exception 'Elige un archivo vigente de la biblioteca para probar.'; end if;
        if mime not in ('image/jpeg','image/png','video/mp4','audio/mpeg','audio/mp4') then raise exception 'El formato del archivo no es compatible.'; end if;
        if service<>'' and not exists(select 1 from public.smyl_services s where s.tenant_id=clinic and s.id::text=service and s.active) then raise exception 'El tratamiento ya no está disponible.'; end if;
        kind := case when mime like 'image/%' then 'image' when mime like 'video/%' then 'video' when mime like 'audio/%' then 'audio' end;
      end if;
      if p_action='test' then
        formats := public.smyl_media_requested_formats(p_message);
        matches := coalesce(public.smyl_media_applies(r.draft,p_message,p_channel),false) and (cardinality(formats)=0 or kind=any(formats));
        auto_matches := matches and service<>'' and coalesce(private_bucket,false) and (
          (mime='image/jpeg' and asset ~* '\.jpe?g$') or (mime='image/png' and asset ~* '\.png$') or (mime='video/mp4' and asset ~* '\.mp4$')
        ) and public.smyl_auto_media_matches(r.draft,p_message,p_channel,mime);
        update public.smyl_media_rules set tested_revision=case when matches then revision end,
          auto_tested_revision=case when auto_matches then revision end,auto_tested_channel=case when auto_matches then p_channel end,
          auto_tested_kind=case when auto_matches then kind end where id=r.id returning * into r;
        return jsonb_build_object('rule',to_jsonb(r),'matched',matches,'auto_matched',coalesce(auto_matches,false));
      elsif p_action='activate' then
        if r.tested_revision is distinct from r.revision then raise exception 'Prueba esta versión con una pregunta que coincida.'; end if;
        if jsonb_array_length(auto_channels)>0 then
          if service='' then raise exception 'Elige un tratamiento activo para el envío automático.'; end if;
          if r.auto_tested_revision is distinct from r.revision or not coalesce(auto_channels ? r.auto_tested_channel,false)
            or r.auto_tested_kind is distinct from kind or not coalesce(private_bucket,false)
            or not ((mime='image/jpeg' and asset ~* '\.jpe?g$') or (mime='image/png' and asset ~* '\.png$') or (mime='video/mp4' and asset ~* '\.mp4$')) then
            raise exception 'Prueba el envío automático con una solicitud explícita en uno de sus canales.'; end if;
          if p_draft is distinct from (jsonb_build_object('auto_confirmed',true,'service_id',service,'auto_channels',auto_channels,'asset',asset) ||
              case when r.draft ? 'gallery' then jsonb_build_object('gallery',r.draft->'gallery') else '{}'::jsonb end) then
            raise exception 'Confirma expresamente el tratamiento, archivo y canales automáticos de esta versión.'; end if;
        end if;
        update public.smyl_media_rules set active_version=draft,active_revision=revision where id=r.id returning * into r;
      elsif p_action='pause' then
        update public.smyl_media_rules set active_version=null,active_revision=null where id=r.id returning * into r;
      else raise exception 'Acción desconocida.'; end if;
    end if;
  end if;
  if r.id is null then raise exception using errcode='40001',message='La regla cambió. Vuelve a abrirla.'; end if;
  return jsonb_build_object('rule',to_jsonb(r));
end;
$$;


-- Only this resolver can rotate several answers. An untagged answer retains
-- the original unambiguous-match contract. No contact text leaves the RPC.
create or replace function public.smyl_gallery_pick(p_clinic uuid,p_chat uuid,p_channel text,p_message text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare
  current_words text := public.smyl_media_words(reverse(split_part(reverse(btrim(coalesce(p_message,''))),chr(10),1)));
  words text := public.smyl_media_words(coalesce(p_message,''));
  formats text[] := public.smyl_media_requested_formats(p_message);
  previous_words text := case when strpos(p_message,chr(10))>0 then public.smyl_media_words(split_part(p_message,chr(10),1)) else '' end;
  prompt text := p_message;
  prev public.smyl_auto_media_deliveries;
  more boolean; ask boolean; category text; formats_menu jsonb; selected jsonb; count_candidates int; distinct_services int;
  all_gallery boolean; kinds int; categories int; use_gallery boolean:=false;
  empty_result constant jsonb := '{"status":"none"}';
  conflict constant jsonb := '{"status":"ambiguous"}';
begin
  if public.smyl_media_declined_or_clinical(words) or length(coalesce(p_message,''))>1600 or current_words='' or cardinality(formats)>1 or 'audio'=any(formats) then return empty_result; end if;
  more := current_words ~ '^(quiero |quisiera |puedo |me muestras |me mandas |me envias |muestrame |mandame |enviame )?(ver )?(otra|otro|otras|otros|mas) (fotos?|imagenes|imagen|fotografias?|videos?|clips?|ejemplos?)( por favor| porfa| gracias)?$';
  ask := cardinality(formats)=0 and current_words ~ '^(hola )?(quiero |quisiera |puedo |me gustaria |me muestras |me mandas |me envias |muestrame |mandame |enviame |tienen |tienes )?(ver )?(la |los |unos |unas |mas )?(ejemplos?|galeria|resultados|antes y despues)( de .+)?$';
  ask := ask or (cardinality(formats)=0 and current_words ~ '^(hola )?((me gustaria|quiero|quisiera|puedo) (saber|conocer)( mas)? (de|sobre)|((me gustaria|quiero|quisiera|me dan|me das|me pueden dar) )?(mas )?informacion (de|sobre)|me (interesa|interesan)) (el |la |los |las )?[a-z]+( [a-z]+){0,5}$');
  if cardinality(formats)=0 and not (ask or more) then return empty_result; end if;
  if more or ask then
    use_gallery := true;
    if words ~ '\m(mi|mis|escaneo|contacto|persona|asesora?|doctora?|clinica privada|privado|privada|pacientes?|fiebre|urgente|cita|agendar|cotizacion|simulacion|queja)\M'
       or p_message ~ '(@|https?:|[0-9]{6})' then return empty_result; end if;
    if more then
      -- A message with no preceding patient turn might follow an intervention,
      -- a deleted message or a pause. Never recover an older topic in that case.
      if previous_words='' or p_chat is null then return empty_result; end if;
      select d.* into prev from public.smyl_auto_media_deliveries d
        where d.tenant_id=p_clinic and d.conversation_id=p_chat and d.channel=p_channel and d.status='accepted'
          and d.created_at>=statement_timestamp()-interval '30 minutes'
        order by d.created_at desc,d.id limit 1;
      if prev.id is null or not (prev.rule_snapshot ? 'gallery') or prev.rule_snapshot ? 'private_trial' then return empty_result; end if;
      if not public.smyl_media_has_phrase(previous_words,prev.rule_snapshot->'topics')
        and previous_words !~ '^(quiero |quisiera |me muestras |me mandas |me envias |muestrame |mandame |enviame |puedo )?(ver )?(otra |otro |otras |otros |mas |la |el |las |los |una |un )?(fotos?|imagenes|imagen|fotografias?|videos?|clips?|ejemplos?)( de (resultados|procedimiento|cuidados|tipos|general))?( por favor| porfa| gracias)?$'
        then return empty_result; end if;
      if cardinality(formats)=0 then formats := array[prev.kind]; end if;
      prompt:=previous_words||' '||(prev.rule_snapshot->'topics'->>0)||chr(10)||'quiero '||
        case when formats[1]='video' then 'video' else 'foto' end||' de '||(prev.rule_snapshot->'topics'->>0);
    end if;
  end if;
  category:=case when current_words ~ '\m(resultados?|antes y despues)\M' then 'results'
    when current_words ~ '\m(procedimiento|proceso|como se hace)\M' then 'procedure'
    when current_words ~ '\m(cuidados|mantenimiento)\M' then 'care'
    when current_words ~ '\m(tipos|opciones)\M' then 'types'
    when current_words ~ '\m(general)\M' then 'overview' end;
  if more and formats[1]=prev.kind then category:=prev.rule_snapshot#>>'{gallery,category}'; end if;
  if not more and category is not null and previous_words<>'' and current_words ~ '^(la |el |una |un )?(foto|video|imagen)( de)? (resultados|procedimiento|cuidados|tipos|general)$' then
    prompt:=previous_words||chr(10)||'quiero '||current_words||' de '||previous_words;
    use_gallery:=true;
  end if;

  with requests as (
    select prompt as msg where cardinality(formats)=1
    union all select 'quiero '||kind||' de '||words from (values('foto'),('video')) as x(kind) where cardinality(formats)=0
  ), available as (
    select c.*,q.msg,c.rule_snapshot#>>'{gallery,category}' as cat, c.rule_snapshot->>'service_id' as service,
      exists(select 1 from public.smyl_auto_media_deliveries d where d.tenant_id=p_clinic and d.conversation_id=p_chat
        and d.asset=c.asset and d.status in ('accepted','unknown','claimed') and d.created_at>=now()-interval '24 hours') as used
      from requests q cross join lateral public.smyl_auto_media_candidates(p_clinic,q.msg,p_channel) c
      where public.smyl_media_in_scope(c.rule_snapshot,p_chat,p_channel)
        and (not use_gallery or (c.rule_snapshot ? 'gallery' and not (c.rule_snapshot ? 'private_trial')))
        and (not more or c.rule_snapshot->>'service_id'=prev.rule_snapshot->>'service_id')
        and (not (c.rule_snapshot ? 'gallery') or (not public.smyl_media_has_phrase(words,c.rule_snapshot->'exclude')
          and (c.rule_snapshot#>>'{gallery,origin}'='educational' or c.rule_snapshot#>'{gallery,consent}'='true'::jsonb)))
  ), qualified as (
    select * from available where cat is null or category is null or category=cat
  )
  select count(*),count(distinct service),bool_and(cat is not null),count(distinct kind),count(distinct cat),
    jsonb_agg(distinct kind||':'||cat) filter(where cat is not null),
    (jsonb_agg(jsonb_build_object('rule_id',rule_id,'message',msg,'used',used) order by used,rule_id))->0
    into count_candidates,distinct_services,all_gallery,kinds,categories,formats_menu,selected from qualified;
  if count_candidates=0 then return empty_result; end if;
  if distinct_services>1 or (count_candidates>1 and not all_gallery) then return conflict; end if;
  if all_gallery and (cardinality(formats)=0 or categories>1 or kinds>1) then
    return jsonb_build_object('status','menu','choices',formats_menu); end if;
  if (selected->>'used')::boolean then
    if all_gallery then return '{"status":"exhausted"}'; end if;
    return '{"status":"repeat"}'; end if;
  return selected||'{"status":"match"}'::jsonb;
end;
$$;
revoke all on function public.smyl_gallery_pick(uuid,uuid,text,text) from public,anon,authenticated,service_role;


create or replace function public.smyl_preview_auto_media(p_message text,p_channel text) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare clinic uuid:=public.smyl_current_tenant(); picked jsonb;
begin
  if clinic is null or auth.uid() is distinct from clinic then raise insufficient_privilege; end if;
  picked:=public.smyl_gallery_pick(clinic,null,p_channel,p_message);
  return picked-'message'-'used';
end;
$$;

create or replace function public.smyl_claim_auto_media(p_tenant_id uuid,p_lana_tenant_id uuid,p_conversation_id uuid,p_channel text,p_event_id text,p_message text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare candidate record; picked jsonb; claim_id uuid; event_key text:=lower(btrim(coalesce(p_event_id,'')));
begin
  if not public.smyl_auto_media_linked(p_tenant_id,p_lana_tenant_id) or p_conversation_id is null
    or p_channel not in ('whatsapp','instagram','messenger') or p_channel is null or event_key !~ '^[a-f0-9]{64}$' then return jsonb_build_object('status','none'); end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('smyl:auto-media-rules:'||p_tenant_id::text,0));
  perform pg_advisory_xact_lock(hashtextextended('smyl:auto-media:'||p_tenant_id::text||':'||p_conversation_id::text,0));
  if exists(select 1 from public.smyl_auto_media_deliveries d where d.tenant_id=p_tenant_id and d.event_id=event_key) then return jsonb_build_object('status','duplicate'); end if;
  picked:=public.smyl_gallery_pick(p_tenant_id,p_conversation_id,p_channel,p_message);
  if picked->>'status'<>'match' then return picked; end if;
  p_message:=picked->>'message';
  select * into candidate from public.smyl_auto_media_candidates(p_tenant_id,p_message,p_channel) c
    where c.rule_id=(picked->>'rule_id')::uuid and public.smyl_media_in_scope(c.rule_snapshot,p_conversation_id,p_channel);
  if not found then return jsonb_build_object('status','none'); end if;
  -- Serialize activation/pause with this claim; a later change is checked again
  -- by smyl_check_auto_media immediately before the Edge calls its provider.
  perform 1 from public.smyl_media_rules r where r.id=candidate.rule_id and r.tenant_id=p_tenant_id for share;
  if not exists(select 1 from public.smyl_auto_media_candidates(p_tenant_id,p_message,p_channel) c where c.rule_id=candidate.rule_id and c.rule_revision=candidate.rule_revision and c.rule_snapshot=candidate.rule_snapshot) then return jsonb_build_object('status','none'); end if;
  if exists(select 1 from public.smyl_auto_media_deliveries d where d.tenant_id=p_tenant_id and d.conversation_id=p_conversation_id and d.asset=candidate.asset
    and d.status in ('claimed','accepted','unknown') and d.created_at>=now()-interval '24 hours') then return jsonb_build_object('status','repeat'); end if;
  insert into public.smyl_auto_media_deliveries(tenant_id,lana_tenant_id,conversation_id,channel,event_id,rule_id,rule_revision,rule_snapshot,asset,kind)
    values(p_tenant_id,p_lana_tenant_id,p_conversation_id,p_channel,event_key,candidate.rule_id,candidate.rule_revision,candidate.rule_snapshot,candidate.asset,candidate.kind)
    on conflict(tenant_id,event_id) do nothing returning id into claim_id;
  if claim_id is null then return jsonb_build_object('status','duplicate'); end if;
  return jsonb_build_object('status','claimed','claim_id',claim_id,'asset',candidate.asset,'kind',candidate.kind,'reply_text',candidate.reply_text);
end;
$$;

commit;
