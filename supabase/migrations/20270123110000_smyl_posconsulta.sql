-- Autorización explícita por nota firmada. El turno clínico no se modifica.
begin;
set local lock_timeout='4s';
create table if not exists public.smyl_aftercare_protocols (
  tenant_id uuid not null, service_id uuid not null, revision integer not null check(revision>0),
  enabled boolean not null default false, branch_id uuid, professional_id uuid,
  instructions text not null check(length(instructions) between 1 and 1000), asset text not null default '',
  followup_hours integer not null check(followup_hours between 1 and 168),
  instructions_template_id uuid, instructions_template_body text, instructions_template_name text,
  followup_template_id uuid, followup_template_body text, followup_template_name text,
  updated_by uuid not null, updated_at timestamptz not null default now(),
  primary key(tenant_id,service_id)
);
create table if not exists public.smyl_aftercare_jobs (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null, note_id uuid not null,
  patient_id uuid not null, conversation_id uuid not null, lana_tenant_id uuid not null,
  service_id uuid not null, service_name text not null, revision integer not null,
  kind text not null check(kind in ('instructions','followup')),
  status text not null default 'queued' check(status in ('queued','processing','sent','cancelled','unknown','blocked')),
  text text not null check(length(text) between 1 and 1000), asset text not null default '',
  template_id uuid, template_body text, created_by uuid not null, created_at timestamptz not null default now(),
  scheduled_for timestamptz not null, claimed_at timestamptz, sent_at timestamptz,
  mode text check(mode in ('image','video','template','text')), media_sent boolean not null default false,
  reason text, provider_id text, cancelled_by uuid, cancelled_at timestamptz,
  answer text check(answer in ('well','discomfort','contact','review')), answered_at timestamptz,
  resolved_by uuid, resolved_at timestamptz
);
create unique index if not exists smyl_aftercare_once on public.smyl_aftercare_jobs(tenant_id,note_id,kind)
  where status not in ('cancelled','blocked');
create index if not exists smyl_aftercare_due on public.smyl_aftercare_jobs(scheduled_for) where status='queued';
create index if not exists smyl_aftercare_thread on public.smyl_aftercare_jobs(tenant_id,conversation_id,created_at desc);
create index if not exists smyl_aftercare_note on public.smyl_aftercare_jobs(tenant_id,note_id);
create index if not exists smyl_aftercare_processing on public.smyl_aftercare_jobs(claimed_at) where status='processing';
create table if not exists public.smyl_aftercare_replies(
  tenant_id uuid not null, job_id uuid not null references public.smyl_aftercare_jobs(id),
  event_id text not null check(event_id~'^[a-f0-9]{64}$'), created_at timestamptz not null default now(),
  answer text not null check(answer in ('well','discomfort','contact','review')), primary key(tenant_id,event_id)
);
alter table public.smyl_aftercare_protocols enable row level security;
alter table public.smyl_aftercare_jobs enable row level security;
alter table public.smyl_aftercare_replies enable row level security;
revoke all on public.smyl_aftercare_protocols,public.smyl_aftercare_jobs,public.smyl_aftercare_replies from public,anon,authenticated,service_role;

create or replace function public.smyl_aftercare_asset(t uuid, f text) returns text
language sql stable security definer set search_path=pg_catalog,public as $$
  select case when lower(f) ~ '\.mp4$' and o.metadata->>'mimetype'='video/mp4' then 'video'
    when (lower(f) ~ '\.jpe?g$' and o.metadata->>'mimetype'='image/jpeg')
      or (lower(f) ~ '\.png$' and o.metadata->>'mimetype'='image/png') then 'image' end
  from storage.objects o join storage.buckets b on o.bucket_id=b.id and b.public is false
  where o.bucket_id='smyl-assistant-media' and o.name=f and split_part(f,'/',1)=t::text
    and f ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}(--|~)[a-zA-Z0-9._-]{1,120}$'
    and case when o.metadata->>'size' ~ '^[0-9]{1,10}$' then (o.metadata->>'size')::bigint between 1 and
      case when o.metadata->>'mimetype'='video/mp4' then 16777216 else 5242880 end else false end
$$;

-- A single, unambiguous WhatsApp link is required. A new binding never redirects an existing job.
create or replace function public.smyl_aftercare_target(t uuid, p uuid)
returns table(chat uuid,lana uuid,phone text,consent boolean)
language sql stable security definer set search_path=pg_catalog,public as $$
  with contact as (
    select regexp_replace(coalesce(c.telefono,''),'[^0-9]','','g') as digits, c.consentimiento_whatsapp is true as consent,
      case when ct.config #>> '{integraciones,lana,estado}'='conectada'
        and ct.config #>> '{integraciones,lana,lana_tenant_id}' ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
        then (ct.config #>> '{integraciones,lana,lana_tenant_id}')::uuid end as ln
    from public.camila_pacientes c join public.camila_tenants ct on ct.id=c.tenant_id
    where c.tenant_id=t and c.id=p
  ), link as (select (array_agg(distinct h.lana_conversation_id))[1] as cid from public.camila_lana_handoffs h
      where h.tenant_id=t and h.patient_id=p and h.lana_channel='whatsapp'
      having count(distinct h.lana_conversation_id)=1)
  select case when ln is not null and digits ~ '^[0-9]{10,15}$' and not exists(
      select 1 from public.camila_lana_handoffs h where h.tenant_id=t and h.lana_conversation_id=cid and h.lana_channel='whatsapp' and h.patient_id is distinct from p
    ) then cid end, ln,
    case when length(digits)=10 then '52'||digits when length(digits)=13 and left(digits,3)='521' then '52'||right(digits,10) else digits end,consent
  from contact left join link on true
$$;

create or replace function public.smyl_aftercare(p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  t uuid:=public.smyl_current_tenant(); actor uuid:=auth.uid(); sid uuid; nid uuid; cid uuid; j public.smyl_aftercare_jobs;
  n public.smyl_clinical_notes; cfg public.smyl_aftercare_protocols; target record;
  a_branch uuid; a_service uuid; can_send boolean; can_read boolean; protocols jsonb; jobs jsonb;
  k text; f text; msg text; v int; v_active boolean; has_i boolean; has_f boolean;
  prompt constant text:='¿Cómo te sientes después de tu consulta? Responde con una opción.
1. Me siento bien
2. Tengo molestias
3. Quiero hablar con el doctor';
begin
  if t is null or actor is null or ((p_action is distinct from 'inbox' or p_data ? 'tenant_id') and (p_data->>'tenant_id')::uuid is distinct from t) or not public.smyl_tenant_active(t)
    or pg_column_size(p_data)>32000 then raise insufficient_privilege; end if;
  if p_action in ('list','save') then
    if actor<>t then raise insufficient_privilege; end if;
    if p_action='list' then
      return jsonb_build_object('protocols',coalesce((select jsonb_agg((to_jsonb(c)-'tenant_id'-'updated_by')||jsonb_build_object('service_name',s.name) order by s.name)
        from public.smyl_aftercare_protocols c join public.smyl_services s on s.id=c.service_id and s.tenant_id=t where c.tenant_id=t),'[]'::jsonb),
        'branches',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'name',b.name) order by b.name) from public.smyl_branches b where b.tenant_id=t and b.active),'[]'::jsonb),
        'professionals',coalesce((select jsonb_agg(jsonb_build_object('id',pr.id,'name',pr.display_name) order by pr.display_name) from public.smyl_professionals pr where pr.tenant_id=t and pr.active),'[]'::jsonb));
    end if;
    sid:=(p_data->>'service_id')::uuid;
    if sid is null then raise exception 'Elige el tratamiento.'; end if;
    perform pg_advisory_xact_lock(hashtextextended('care:'||t::text||sid::text,0));
    select * into cfg from public.smyl_aftercare_protocols where tenant_id=t and service_id=sid for update;
    v:=coalesce(cfg.revision,0);
    if (p_data->>'revision')::integer is distinct from v then raise exception 'La configuración cambió. Vuelve a abrirla.'; end if;
    v_active:=p_data->'enabled'='true'::jsonb;
    if not exists(select 1 from public.smyl_services s where s.id=sid and s.tenant_id=t and (s.active or not v_active))
      then raise exception 'Tratamiento no disponible.'; end if;
    cfg.tenant_id:=t; cfg.service_id:=sid; cfg.revision:=v+1; cfg.updated_by:=actor; cfg.updated_at:=now();
    cfg.enabled:=coalesce(v_active,false); cfg.branch_id:=nullif(p_data->>'branch_id','')::uuid;
    cfg.professional_id:=nullif(p_data->>'professional_id','')::uuid;
    cfg.instructions:=btrim(coalesce(p_data->>'instructions','')); cfg.asset:=coalesce(p_data->>'asset','');
    cfg.followup_hours:=(p_data->>'followup_hours')::int;
    if length(cfg.instructions) not between 1 and 1000 or cfg.followup_hours is null or cfg.followup_hours not between 1 and 168 then
      raise exception 'Revisa las indicaciones y el plazo de seguimiento.'; end if;
    if cfg.branch_id is not null and not exists(select 1 from public.smyl_branches b where b.tenant_id=t and b.id=cfg.branch_id and (b.active or not cfg.enabled)) then raise exception 'Sucursal no disponible.'; end if;
    if cfg.professional_id is not null and not exists(select 1 from public.smyl_professionals pr where pr.tenant_id=t and pr.id=cfg.professional_id and (pr.active or not cfg.enabled)) then raise exception 'Profesional no disponible.'; end if;
    if cfg.asset<>'' and public.smyl_aftercare_asset(t,cfg.asset) is null and (cfg.enabled or v=0 or cfg.asset is distinct from (select asset from public.smyl_aftercare_protocols where tenant_id=t and service_id=sid)) then raise exception 'Elige una imagen o un video disponible de tu biblioteca.'; end if;
    cfg.instructions_template_id:=nullif(p_data->>'instructions_template_id','')::uuid;
    cfg.followup_template_id:=nullif(p_data->>'followup_template_id','')::uuid;
    cfg.instructions_template_name:=case when cfg.instructions_template_id is not null then left(p_data->>'instructions_template_name',200) end;
    cfg.instructions_template_body:=case when cfg.instructions_template_id is not null then btrim(p_data->>'instructions_template_body') end;
    cfg.followup_template_name:=case when cfg.followup_template_id is not null then left(p_data->>'followup_template_name',200) end;
    cfg.followup_template_body:=case when cfg.followup_template_id is not null then btrim(p_data->>'followup_template_body') end;
    if (cfg.instructions_template_id is not null and length(coalesce(cfg.instructions_template_body,'')) not between 1 and 2000)
      or (cfg.followup_template_id is not null and (length(coalesce(cfg.followup_template_body,'')) not between 1 and 2000
        or cfg.followup_template_body !~* '1.*bien.*2.*molest.*3.*(doctor|equipo)')) then raise exception 'Revisa las plantillas seleccionadas.'; end if;
    insert into public.smyl_aftercare_protocols select cfg.* on conflict(tenant_id,service_id) do update set
      revision=excluded.revision,enabled=excluded.enabled,instructions=excluded.instructions,asset=excluded.asset,branch_id=excluded.branch_id,professional_id=excluded.professional_id,
      followup_hours=excluded.followup_hours,updated_by=actor,updated_at=now(),
      instructions_template_id=excluded.instructions_template_id,instructions_template_name=excluded.instructions_template_name,instructions_template_body=excluded.instructions_template_body,
      followup_template_id=excluded.followup_template_id,followup_template_name=excluded.followup_template_name,followup_template_body=excluded.followup_template_body;
    update public.smyl_aftercare_jobs set status='cancelled',cancelled_at=now(),cancelled_by=actor,reason='La configuración cambió. Revisa y vuelve a programar.'
      where tenant_id=t and service_id=sid and status='queued';
    return jsonb_build_object('protocol', (to_jsonb(cfg)-'tenant_id'-'updated_by')||jsonb_build_object('service_name',(select name from public.smyl_services where id=sid and tenant_id=t)));
  end if;
  if p_action='inbox' then
    cid:=(p_data->>'conversation_id')::uuid;
    if not coalesce(public.smyl_has_permission(t,'messages.read') and public.smyl_chat_visible(t,actor,cid),false) then raise insufficient_privilege; end if;
    return jsonb_build_object('pending',exists(select 1 from public.smyl_aftercare_jobs z where z.tenant_id=t and z.conversation_id=cid and z.resolved_at is null
      and (z.answer in ('discomfort','contact','review') or z.status in ('blocked','unknown')) and exists(select 1 from public.camila_lana_handoffs h where h.tenant_id=t and h.patient_id=z.patient_id and h.lana_conversation_id=cid and h.lana_channel='whatsapp')));
  end if;
  if p_action in ('cancel','resolve') then
    select * into j from public.smyl_aftercare_jobs where tenant_id=t and id=(p_data->>'job_id')::uuid for update;
    if not found then raise insufficient_privilege; end if;
    nid:=j.note_id;
  elsif p_action in ('note','enqueue') then nid:=(p_data->>'note_id')::uuid;
  else raise exception 'Acción no disponible.'; end if;
  select * into n from public.smyl_clinical_notes where tenant_id=t and id=nid;
  if not found or n.status is distinct from 'signed' or n.signed_by is null or n.signed_at is null then raise exception 'Se necesita una nota firmada.'; end if;
  can_read:=coalesce(public.smyl_has_permission(t,'clinical.read') and public.smyl_can_access_patient(t,n.patient_id,'clinical'),false);
  if not can_read then raise insufficient_privilege; end if;
  can_send:=coalesce(public.smyl_has_permission(t,'clinical.approve') and (actor=t or actor=n.signed_by)
    and exists(select 1 from public.smyl_professionals pr where pr.tenant_id=t and pr.user_id=actor and pr.active and length(btrim(pr.license_number))>=4),false);
  if p_action in ('resolve','cancel') then
    if not can_send and actor<>t then raise insufficient_privilege; end if;
    if p_action='cancel' then
      update public.smyl_aftercare_jobs set status='cancelled',cancelled_by=actor,cancelled_at=now(),reason='Cancelado por el equipo.'
       where tenant_id=t and id=j.id and status='queued';
    else
      update public.smyl_aftercare_jobs set resolved_by=actor,resolved_at=now() where tenant_id=t and id=j.id and resolved_at is null
        and (status in ('blocked','unknown') or answer in ('discomfort','review','contact'));
    end if;
    if not found then raise exception 'El estado cambió. Actualiza la consulta.'; end if;
    return jsonb_build_object('ok',true);
  end if;
  select * into target from public.smyl_aftercare_target(t,n.patient_id);
  select a.branch_id,a.service_id into a_branch,a_service from public.smyl_appointments a where a.tenant_id=t and a.id=n.appointment_id and a.patient_id=n.patient_id;
  if a_branch is null then select branch_id into a_branch from public.camila_pacientes where id=n.patient_id and tenant_id=t; end if;
  if p_action='enqueue' then
    if not can_send or p_data->'confirmed' is distinct from 'true'::jsonb then raise insufficient_privilege; end if;
    if not coalesce(target.consent,false) or target.chat is null then raise exception 'Revisa el consentimiento y el chat de WhatsApp vinculado.'; end if;
    sid:=(p_data->>'service_id')::uuid;
    select * into cfg from public.smyl_aftercare_protocols where tenant_id=t and service_id=sid and enabled for share;
    if not found or cfg.revision is distinct from (p_data->>'revision')::int
      or (cfg.branch_id is not null and cfg.branch_id is distinct from a_branch)
      or (cfg.professional_id is not null and cfg.professional_id is distinct from n.professional_id) then raise exception 'Revisa el protocolo vigente para esta consulta.'; end if;
    has_i:=coalesce(p_data->'instructions'='true'::jsonb,false); has_f:=coalesce(p_data->'followup'='true'::jsonb,false);
    if not (has_i or has_f) then raise exception 'Elige al menos una acción.'; end if;
    perform pg_advisory_xact_lock(hashtextextended('care-note:'||t::text||nid::text,0));
    if exists(select 1 from public.smyl_aftercare_jobs z where z.tenant_id=t and z.note_id=nid and z.status not in ('cancelled','blocked')
      and ((has_i and z.kind='instructions') or (has_f and z.kind='followup'))) then raise exception 'Esta acción ya se registró. Actualiza la consulta.'; end if;
    foreach k in array array['instructions','followup'] loop
      if (k='instructions' and not has_i) or (k='followup' and not has_f) then continue; end if;
      msg:=case when k='instructions' then coalesce(nullif(btrim(p_data->>'text'),''),cfg.instructions) else prompt end;
      if length(msg)>1000 then raise exception 'El mensaje supera los 1000 caracteres.'; end if;
      f:=case when k='instructions' and p_data->'include_media'='true'::jsonb then cfg.asset else '' end;
      if f<>'' and public.smyl_aftercare_asset(t,f) is null then raise exception 'El archivo ya no está disponible.'; end if;
      insert into public.smyl_aftercare_jobs(tenant_id,note_id,patient_id,conversation_id,lana_tenant_id,service_id,service_name,revision,kind,text,asset,template_id,template_body,created_by,scheduled_for)
        select t,nid,n.patient_id,target.chat,target.lana,sid,s.name,cfg.revision,k,msg,f,
          case when k='followup' then cfg.followup_template_id when msg=cfg.instructions then cfg.instructions_template_id end,
          case when k='followup' then cfg.followup_template_body when msg=cfg.instructions then cfg.instructions_template_body end,
          actor,case when k='instructions' then now() else now()+make_interval(hours=>cfg.followup_hours) end
        from public.smyl_services s where s.id=sid and s.tenant_id=t and s.active;
      if not found then raise exception 'El tratamiento ya no está disponible.'; end if;
    end loop;
  end if;
  select coalesce(jsonb_agg((to_jsonb(c)-'tenant_id'-'updated_by')||jsonb_build_object('service_name',s.name) order by s.name),'[]'::jsonb) into protocols
    from public.smyl_aftercare_protocols c join public.smyl_services s on s.id=c.service_id and s.tenant_id=t and s.active
    where c.tenant_id=t and c.enabled and (c.branch_id is null or c.branch_id=a_branch) and (c.professional_id is null or c.professional_id=n.professional_id);
  select coalesce(jsonb_agg((to_jsonb(z)-'tenant_id'-'patient_id'-'provider_id'-'conversation_id'-'lana_tenant_id'-'created_by'-'cancelled_by'-'resolved_by') order by z.created_at desc,z.kind),'[]'::jsonb)
    into jobs from public.smyl_aftercare_jobs z where z.tenant_id=t and z.note_id=nid;
  return jsonb_build_object('protocols',protocols,'can_send',can_send,'linked',target.chat is not null,'consent',coalesce(target.consent,false),'jobs',jobs,'suggested_service_id',a_service);
end;
$$;

-- Servicio privado. Nunca se transfiere el texto de la respuesta de WhatsApp al expediente.
create or replace function public.smyl_aftercare_worker(p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare j public.smyl_aftercare_jobs; target record; why text; mime text; result text; answer_in text; stamp timestamptz:=clock_timestamp();
begin
  if p_action='claim' then
    update public.smyl_aftercare_jobs set status='unknown',reason='Entrega sin confirmar. Verifica el chat antes de contactar al paciente.'
      where status='processing' and claimed_at < stamp-interval '5 minutes';
    select * into j from public.smyl_aftercare_jobs where status='queued' and scheduled_for<=stamp
      order by scheduled_for,id limit 1 for update skip locked;
    if not found then return jsonb_build_object('status','empty'); end if;
    update public.smyl_aftercare_jobs set status='processing',claimed_at=stamp where id=j.id;
  else
    select * into j from public.smyl_aftercare_jobs where id=(p_data->>'job_id')::uuid for update;
    if not found then return jsonb_build_object('status','missing'); end if;
  end if;
  if p_action in ('claim','check') then
    if p_action='check' and (j.status<>'processing' or j.claimed_at<stamp-interval '4 minutes') then return jsonb_build_object('status','skip'); end if;
    select * into target from public.smyl_aftercare_target(j.tenant_id,j.patient_id);
    if not coalesce(public.smyl_tenant_active(j.tenant_id),false) or not coalesce(target.consent,false)
      or target.chat is distinct from j.conversation_id or target.lana is distinct from j.lana_tenant_id then
      why:='Revisa el consentimiento y la vinculación de WhatsApp.';
    elsif j.scheduled_for<stamp-interval '3 hours' then why:='El horario previsto ya pasó. Revisa la consulta.';
    elsif not exists(select 1 from public.smyl_aftercare_protocols c
      join public.smyl_services s on s.tenant_id=c.tenant_id and s.id=c.service_id and s.active
      join public.smyl_clinical_notes n on n.tenant_id=c.tenant_id and n.id=j.note_id and n.patient_id=j.patient_id and n.status='signed'
      join public.camila_pacientes p on p.tenant_id=c.tenant_id and p.id=n.patient_id
      left join public.smyl_appointments a on a.tenant_id=c.tenant_id and a.patient_id=p.id and a.id=n.appointment_id
      join public.smyl_professionals pr on pr.tenant_id=c.tenant_id and pr.user_id=j.created_by and pr.active and length(btrim(pr.license_number))>=4
      where c.tenant_id=j.tenant_id and c.service_id=j.service_id and c.enabled and c.revision=j.revision
        and (c.branch_id is null or (c.branch_id=coalesce(a.branch_id,p.branch_id) and exists(
          select 1 from public.smyl_branches b where b.id=c.branch_id and b.tenant_id=c.tenant_id and b.active)))
        and (c.professional_id is null or (c.professional_id=n.professional_id and exists(
          select 1 from public.smyl_professionals d where d.id=c.professional_id and d.tenant_id=c.tenant_id and d.active)))
        and (j.created_by=j.tenant_id or (n.signed_by=j.created_by and exists(
          select 1 from public.camila_usuarios u join public.smyl_member_roles mr on mr.tenant_id=u.tenant_id and mr.user_id=u.id
          join public.smyl_roles r on r.tenant_id=u.tenant_id and r.id=mr.role_id and r.active
          join public.smyl_role_permissions rp on rp.tenant_id=u.tenant_id and rp.role_id=r.id
          where u.tenant_id=j.tenant_id and u.id=j.created_by and u.activo and rp.permission_key in ('clinical.approve','clinical.read')
          having count(distinct rp.permission_key)=2)))) then why:='Revisa la nota, el tratamiento y los permisos del profesional.';
    elsif j.asset<>'' then
      mime:=public.smyl_aftercare_asset(j.tenant_id,j.asset);
      if mime is null then why:='El material aprobado ya no está disponible.'; end if;
    end if;
    if why is not null then
      update public.smyl_aftercare_jobs set status='blocked',reason=why where id=j.id;
      return jsonb_build_object('status','blocked');
    end if;
    return jsonb_build_object('status','ready','job_id',j.id,'tenant_id',j.tenant_id,'conversation_id',j.conversation_id,
      'expected_phone',target.phone,'kind',j.kind,'text',j.text,'asset',j.asset,'media_kind',mime,'template_id',j.template_id,'template_body',j.template_body);
  elsif p_action='finish' then
    result:=p_data->>'status';
    if j.status<>'processing' or result is null or result not in ('sent','blocked','unknown') then return jsonb_build_object('status','skip'); end if;
    if result='sent' and (length(coalesce(p_data->>'provider_id','')) not between 1 and 512 or
      coalesce(p_data->>'mode','') not in ('image','video','template','text')) then raise exception 'Falta el acuse de envío.'; end if;
    update public.smyl_aftercare_jobs set status=result, reason=case when result<>'sent' then left(p_data->>'reason',240) end,
      provider_id=case when result='sent' then p_data->>'provider_id' end,mode=case when result='sent' then p_data->>'mode' end,
      media_sent=(result='sent' and coalesce(p_data->'media_sent'='true'::jsonb,false)), sent_at=case when result='sent' then stamp end where id=j.id;
    return jsonb_build_object('status',result);
  elsif p_action='reply' then
    answer_in:=p_data->>'answer';
    if j.kind<>'followup' or j.status not in ('sent','processing','unknown') or coalesce(j.sent_at,j.claimed_at) < stamp-interval '49 hours'
      or j.tenant_id is distinct from (p_data->>'tenant_id')::uuid or j.lana_tenant_id is distinct from (p_data->>'lana_tenant_id')::uuid
      or j.conversation_id is distinct from (p_data->>'conversation_id')::uuid
      or not public.smyl_auto_media_linked(j.tenant_id,j.lana_tenant_id) or not public.smyl_tenant_active(j.tenant_id)
      or not exists(select 1 from public.smyl_aftercare_target(j.tenant_id,j.patient_id) b where b.chat=j.conversation_id)
      or coalesce(answer_in,'') not in ('well','discomfort','contact','review') then return jsonb_build_object('status','skip'); end if;
    insert into public.smyl_aftercare_replies(tenant_id,job_id,event_id,answer) values(j.tenant_id,j.id,p_data->>'event_id',answer_in) on conflict do nothing;
    if found and (j.answer is null or answer_in<>'well') then
      update public.smyl_aftercare_jobs set answer=answer_in,answered_at=stamp,resolved_at=null,resolved_by=null where id=j.id;
    end if;
    return jsonb_build_object('status','recorded');
  end if;
  raise exception 'Acción inválida.';
end;
$$;
revoke all on function public.smyl_aftercare_asset(uuid,text),public.smyl_aftercare_target(uuid,uuid),public.smyl_aftercare(text,jsonb),public.smyl_aftercare_worker(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.smyl_aftercare(text,jsonb) to authenticated;
grant execute on function public.smyl_aftercare_worker(text,jsonb) to service_role;
commit;
