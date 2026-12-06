-- Storage rechaza el carácter ~ en las cargas. Conservar la lectura de los
-- nombres heredados y el mismo control de propietario, carpeta y longitud.
begin;
set local lock_timeout='3s';
alter policy assistant_asset_upload on storage.objects with check (
  bucket_id='smyl-assistant-media' and public.smyl_current_tenant()=auth.uid()
  and split_part(name,'/',1)=auth.uid()::text and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}(--|~)[a-zA-Z0-9._-]{1,120}$');

-- Alcance opcional de una prueba interna, nunca asignable por el editor público.
-- Sin un chat y caducidad válidos, no reserva, no firma ni sugiere el material.
create or replace function public.smyl_media_in_scope(p_rule jsonb,p_chat uuid,p_channel text)
returns boolean language sql stable set search_path=pg_catalog as $$
  select case when not (p_rule ? 'private_trial') then true else coalesce(
    p_channel='whatsapp' and p_rule #>> '{private_trial,chat}'=p_chat::text
    and jsonb_typeof(p_rule #> '{private_trial,until_epoch}')='number'
    and p_rule #> '{private_trial,until_epoch}'>to_jsonb(extract(epoch from statement_timestamp())),false) end;
$$;
revoke all on function public.smyl_media_in_scope(jsonb,uuid,text) from public,anon,authenticated,service_role;

create or replace function public.smyl_suggest_media_reply(p_message text,p_channel text)
returns table(id uuid,title text,reply_text text,asset text)
language sql stable security definer set search_path=pg_catalog,public as $$
  select r.id,r.active_version->>'title',r.active_version->>'text',r.active_version->>'asset'
    from public.smyl_media_rules r where r.tenant_id=public.smyl_current_tenant()
    and public.smyl_has_permission(r.tenant_id,'messages.respond') and r.active_version is not null
    and not (r.active_version ? 'private_trial')
    and public.smyl_media_applies(r.active_version,p_message,p_channel) order by r.active_version->>'title',r.id;
$$;

create or replace function public.smyl_preview_auto_media(p_message text,p_channel text) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare clinic uuid:=public.smyl_current_tenant(); ids uuid[];
begin
  if clinic is null or auth.uid() is distinct from clinic then raise insufficient_privilege; end if;
  select array_agg(rule_id order by rule_id) into ids from public.smyl_auto_media_candidates(clinic,p_message,p_channel) c where not (c.rule_snapshot ? 'private_trial');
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
  select count(*) into n from public.smyl_auto_media_candidates(p_tenant_id,p_message,p_channel) c
    where public.smyl_media_in_scope(c.rule_snapshot,p_conversation_id,p_channel);
  if n=0 then return jsonb_build_object('status','none'); end if;
  if n>1 then return jsonb_build_object('status','ambiguous'); end if;
  select * into candidate from public.smyl_auto_media_candidates(p_tenant_id,p_message,p_channel) c
    where public.smyl_media_in_scope(c.rule_snapshot,p_conversation_id,p_channel);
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
      and public.smyl_media_in_scope(d.rule_snapshot,p_conversation_id,d.channel)
      and r.active_revision=d.rule_revision and r.active_version=d.rule_snapshot
      and r.active_version->'auto_channels' ? d.channel and split_part(o.name,'/',1)=p_tenant_id::text
      and ((d.kind='image' and ((o.metadata->>'mimetype'='image/jpeg' and o.name ~* '\.jpe?g$') or (o.metadata->>'mimetype'='image/png' and o.name ~* '\.png$')))
        or (d.kind='video' and o.metadata->>'mimetype'='video/mp4' and o.name ~* '\.mp4$'))
      and exists(select 1 from public.smyl_services s where s.tenant_id=p_tenant_id and s.id::text=r.active_version->>'service_id' and s.active)
  );
$$;

-- CREATE OR REPLACE conserva los permisos de las funciones existentes.
commit;
