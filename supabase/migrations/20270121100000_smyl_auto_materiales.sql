-- Materiales automáticos opt-in. Conserva la edición y las sugerencias manuales.
-- Nunca conserva el mensaje del paciente: sólo la revisión probada y una reserva
-- privada por evento entrante, con snapshot de la regla aprobada por su dueño.
begin;

alter table public.smyl_media_rules add column if not exists auto_tested_revision integer;
alter table public.smyl_media_rules add column if not exists auto_tested_channel text;
alter table public.smyl_media_rules add column if not exists auto_tested_kind text;

create or replace function public.smyl_media_requested_formats(p_message text) returns text[]
language sql immutable set search_path=pg_catalog,public as $$
  select array_remove(array[
    case when current_text ~ '\m(foto|fotos|fotografia|fotografias|imagen|imagenes)\M' then 'image' end,
    case when current_text ~ '\m(video|videos|videito|videitos|clip|clips)\M' then 'video' end,
    case when current_text ~ '\m(audio|audios|nota de voz|notas de voz)\M' then 'audio' end
  ],null)
  from (select public.smyl_media_words(reverse(split_part(reverse(btrim(coalesce(p_message,''))),chr(10),1))) current_text) q;
$$;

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
    and current_text !~ '^(un |una |unos |unas )?(foto|fotos|fotografia|fotografias|imagen|imagenes|video|videos|videito|videitos|clip|clips)\M' then return false; end if;

  -- Sólo una petición elíptica hereda tema del turno anterior. Si la solicitud
  -- actual nombra otro tratamiento, debe coincidir con esta regla por sí misma.
  if not public.smyl_media_has_phrase(current_text,p_rule->'topics') and exists (
    select 1 from regexp_split_to_table(current_text,' +') token
    where token not in ('a','al','algo','algun','alguna','algunos','algunas','antes','asi','audio','audios','clip','clips','como','comparte','comparten','compartes','compartir','compartirme','compartan','comparteme','con','de','del','despues','el','en','ensena','ensename','ensenan','ensenas','ensenar','ensenarme','envie','envia','envien','enviame','envian','envias','enviar','enviarme','enviarias','ejemplo','ejemplos','eso','esa','ese','estas','estos','esto','esos','esas','favor','foto','fotos','fotografia','fotografias','gracias','gustaria','hay','hola','imagen','imagenes','la','las','lo','los','luce','lucen','manda','mandame','mandan','mandas','mandar','mandarme','mandarias','mandarian','me','muestra','muestrame','muestran','muestras','mostrar','mostrarme','mas','nota','notas','para','pasa','pasame','pasar','pasarme','por','porfa','podrias','podrian','podria','posible','puede','pueden','puedes','queda','quedan','quiero','quisiera','recibir','respecto','se','si','sobre','tienen','tiene','tienes','tendras','tendran','un','una','unas','unos','ver','vemos','ve','ven','video','videos','videito','videitos','voz','ya')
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
    p_draft := jsonb_build_object('title',trim(p_draft->>'title'),'text',trim(p_draft->>'text'),
      'asset',asset,'topics',p_draft->'topics','requests',p_draft->'requests','exclude',p_draft->'exclude','channels',p_draft->'channels',
      'service_id',service,'auto_channels',auto_channels);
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
          if p_draft is distinct from jsonb_build_object('auto_confirmed',true,'service_id',service,'auto_channels',auto_channels,'asset',asset) then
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

-- La previsualización y la reserva usan exactamente el mismo conjunto elegible.
create or replace function public.smyl_auto_media_candidates(p_tenant_id uuid,p_message text,p_channel text)
returns table(rule_id uuid,rule_revision integer,rule_snapshot jsonb,asset text,kind text,reply_text text)
language sql stable security definer set search_path=pg_catalog,public as $$
  select r.id,r.active_revision,r.active_version,o.name,
    case when o.metadata->>'mimetype' in ('image/jpeg','image/png') then 'image' else 'video' end,r.active_version->>'text'
  from public.smyl_media_rules r join storage.objects o on o.bucket_id='smyl-assistant-media' and o.name=r.active_version->>'asset'
    join storage.buckets b on b.id=o.bucket_id and not b.public
  where r.tenant_id=p_tenant_id and r.active_version is not null and r.active_revision is not null
    and split_part(o.name,'/',1)=p_tenant_id::text
    and ((o.metadata->>'mimetype'='image/jpeg' and o.name ~* '\.jpe?g$') or (o.metadata->>'mimetype'='image/png' and o.name ~* '\.png$') or (o.metadata->>'mimetype'='video/mp4' and o.name ~* '\.mp4$'))
    and exists(select 1 from public.smyl_services s where s.tenant_id=p_tenant_id and s.id::text=r.active_version->>'service_id' and s.active)
    and public.smyl_auto_media_matches(r.active_version,p_message,p_channel,o.metadata->>'mimetype');
$$;

create table if not exists public.smyl_auto_media_deliveries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.camila_tenants(id) on delete cascade,
  lana_tenant_id uuid not null,
  conversation_id uuid not null,
  channel text not null check(channel in ('whatsapp','instagram','messenger')),
  event_id text not null check(event_id ~ '^[a-f0-9]{64}$'),
  rule_id uuid references public.smyl_media_rules(id) on delete set null,
  rule_revision integer not null,
  rule_snapshot jsonb not null,
  asset text not null,
  kind text not null check(kind in ('image','video')),
  status text not null default 'claimed' check(status in ('claimed','accepted','failed','unknown','cancelled')),
  provider_id text not null default '' check(length(provider_id)<=512),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique(tenant_id,event_id)
);
alter table public.smyl_auto_media_deliveries enable row level security;
revoke all on table public.smyl_auto_media_deliveries from public,anon,authenticated;
grant select,insert,update on table public.smyl_auto_media_deliveries to service_role;
create index if not exists smyl_auto_media_repeat_idx on public.smyl_auto_media_deliveries(tenant_id,conversation_id,asset,created_at desc);

create or replace function public.smyl_auto_media_linked(p_tenant_id uuid,p_lana_tenant_id uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
  select p_tenant_id is not null and p_lana_tenant_id is not null and exists(select 1 from public.camila_tenants t
    where t.id=p_tenant_id and t.config #>> '{integraciones,lana,estado}'='conectada'
      and lower(t.config #>> '{integraciones,lana,lana_tenant_id}')=p_lana_tenant_id::text);
$$;

create or replace function public.smyl_preview_auto_media(p_message text,p_channel text) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare clinic uuid:=public.smyl_current_tenant(); ids uuid[];
begin
  if clinic is null or auth.uid() is distinct from clinic then raise insufficient_privilege; end if;
  select array_agg(rule_id order by rule_id) into ids from public.smyl_auto_media_candidates(clinic,p_message,p_channel);
  if coalesce(cardinality(ids),0)=0 then return jsonb_build_object('status','none'); end if;
  if cardinality(ids)>1 then return jsonb_build_object('status','ambiguous'); end if;
  return jsonb_build_object('status','match','rule_id',ids[1]);
end;
$$;

create or replace function public.smyl_claim_auto_media(p_tenant_id uuid,p_lana_tenant_id uuid,p_conversation_id uuid,p_channel text,p_event_id text,p_message text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare candidate record; n integer; claim_id uuid; event_key text:=lower(btrim(coalesce(p_event_id,'')));
begin
  if not public.smyl_auto_media_linked(p_tenant_id,p_lana_tenant_id) or p_conversation_id is null
    or p_channel not in ('whatsapp','instagram','messenger') or p_channel is null or event_key !~ '^[a-f0-9]{64}$' then return jsonb_build_object('status','none'); end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('smyl:auto-media-rules:'||p_tenant_id::text,0));
  perform pg_advisory_xact_lock(hashtextextended('smyl:auto-media:'||p_tenant_id::text||':'||p_conversation_id::text,0));
  if exists(select 1 from public.smyl_auto_media_deliveries d where d.tenant_id=p_tenant_id and d.event_id=event_key) then return jsonb_build_object('status','duplicate'); end if;
  select count(*) into n from public.smyl_auto_media_candidates(p_tenant_id,p_message,p_channel);
  if n=0 then return jsonb_build_object('status','none'); end if;
  if n>1 then return jsonb_build_object('status','ambiguous'); end if;
  select * into candidate from public.smyl_auto_media_candidates(p_tenant_id,p_message,p_channel);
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

create or replace function public.smyl_check_auto_media(p_tenant_id uuid,p_lana_tenant_id uuid,p_conversation_id uuid,p_claim_id uuid)
returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
  select public.smyl_auto_media_linked(p_tenant_id,p_lana_tenant_id) and exists(
    select 1 from public.smyl_auto_media_deliveries d join public.smyl_media_rules r on r.id=d.rule_id and r.tenant_id=d.tenant_id
      join storage.objects o on o.bucket_id='smyl-assistant-media' and o.name=d.asset
      join storage.buckets b on b.id=o.bucket_id and not b.public
    where d.id=p_claim_id and d.tenant_id=p_tenant_id and d.lana_tenant_id=p_lana_tenant_id and d.conversation_id=p_conversation_id and d.status='claimed'
      and r.active_revision=d.rule_revision and r.active_version=d.rule_snapshot
      and r.active_version->'auto_channels' ? d.channel and split_part(o.name,'/',1)=p_tenant_id::text
      and ((d.kind='image' and ((o.metadata->>'mimetype'='image/jpeg' and o.name ~* '\.jpe?g$') or (o.metadata->>'mimetype'='image/png' and o.name ~* '\.png$')))
        or (d.kind='video' and o.metadata->>'mimetype'='video/mp4' and o.name ~* '\.mp4$'))
      and exists(select 1 from public.smyl_services s where s.tenant_id=p_tenant_id and s.id::text=r.active_version->>'service_id' and s.active)
  );
$$;

create or replace function public.smyl_finish_auto_media(p_tenant_id uuid,p_lana_tenant_id uuid,p_conversation_id uuid,p_claim_id uuid,p_status text,p_provider_id text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare delivery public.smyl_auto_media_deliveries; provider text:=btrim(coalesce(p_provider_id,''));
begin
  if p_status is null or p_status not in ('accepted','failed','unknown','cancelled') or length(provider)>512 or (p_status='accepted' and provider='') then raise exception 'Resultado de envío no válido.'; end if;
  select * into delivery from public.smyl_auto_media_deliveries d where d.id=p_claim_id and d.tenant_id=p_tenant_id
    and d.lana_tenant_id=p_lana_tenant_id and d.conversation_id=p_conversation_id for update;
  if not found then return jsonb_build_object('status','none'); end if;
  -- Even if disconnected after the send, record its actual outcome. A terminal
  -- result cannot be downgraded to make a retry send the same file again.
  if delivery.status='claimed' then
    update public.smyl_auto_media_deliveries set status=p_status,provider_id=provider,finished_at=now() where id=delivery.id returning * into delivery;
  end if;
  return jsonb_build_object('status',delivery.status);
end;
$$;

revoke all on function public.smyl_media_requested_formats(text),public.smyl_auto_media_matches(jsonb,text,text,text),public.smyl_auto_media_candidates(uuid,text,text),public.smyl_auto_media_linked(uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function public.smyl_edit_media_rule(text,uuid,integer,jsonb,text,text),public.smyl_preview_auto_media(text,text) from public,anon;
grant execute on function public.smyl_edit_media_rule(text,uuid,integer,jsonb,text,text),public.smyl_preview_auto_media(text,text) to authenticated;
revoke all on function public.smyl_claim_auto_media(uuid,uuid,uuid,text,text,text),public.smyl_check_auto_media(uuid,uuid,uuid,uuid),public.smyl_finish_auto_media(uuid,uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.smyl_claim_auto_media(uuid,uuid,uuid,text,text,text),public.smyl_check_auto_media(uuid,uuid,uuid,uuid),public.smyl_finish_auto_media(uuid,uuid,uuid,uuid,text,text) to service_role;

comment on table public.smyl_auto_media_deliveries is 'Reservas privadas por hash de evento. No guarda mensajes del paciente. Estado unknown bloquea insistencias durante 24 horas.';
commit;
