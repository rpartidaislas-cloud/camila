-- La oferta, la solicitud y el aviso al profesional forman una sola transacción.
-- No se reenvían conversaciones anteriores a la instalación. No se copian datos de contacto.
begin;
set local lock_timeout='5s';

create table if not exists public.smyl_chat_request_notices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  request_id uuid not null,
  kind text not null check (kind in ('professional','patient')),
  status text not null default 'pending' check (status in ('pending','processing','sent','skipped','failed','resolved')),
  conversation_id uuid,
  appointment_id uuid,
  approved_by uuid,
  approved_at timestamptz,
  resolved_by uuid,
  reason text,
  attempts smallint not null default 0,
  claim_id uuid,
  available_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique(tenant_id,request_id,kind),
  foreign key(tenant_id,request_id) references public.smyl_appointment_requests(tenant_id,id) on delete cascade,
  constraint smyl_request_patient_needs_appointment check (kind='professional' or appointment_id is not null)
);
create index if not exists smyl_chat_request_notice_due on public.smyl_chat_request_notices(available_at)
  where status in ('pending','processing');
alter table public.smyl_chat_request_notices enable row level security;
revoke all on public.smyl_chat_request_notices from public, anon, authenticated, service_role;

create or replace function public.smyl_whatsapp_create_request(
  p_tenant_id uuid,p_lana_tenant_id uuid,p_conversation_id uuid,p_offer_key uuid,p_option_index integer,
  p_name text,p_contact text,p_consent boolean,p_notice_version text
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  o public.smyl_assistant_slot_offers%rowtype;
  r public.smyl_appointment_requests%rowtype;
  s jsonb; receipt jsonb; target uuid; lead_hours int;
begin
  if p_offer_key is null or p_option_index is null or p_option_index not between 1 and 3 or p_consent is not true
     or p_notice_version is distinct from 'chat-appointment-v1' or coalesce(p_contact,'') !~ '^[+]?[0-9]{10,15}$' then
    raise exception 'SMYL_INVALID_REQUEST';
  end if;
  select a.min_lead_hours into lead_hours from public.smyl_ai_scheduling_settings a
    join public.camila_tenants t on t.id=a.tenant_id
    where a.tenant_id=p_tenant_id and a.level in ('request','book') and public.smyl_tenant_active(t.id)
      and t.config#>>'{integraciones,lana,estado}'='conectada'
      and lower(t.config#>>'{integraciones,lana,lana_tenant_id}')=p_lana_tenant_id::text;
  if not found then raise exception 'SMYL_INVALID_REQUEST'; end if;
  select * into o from public.smyl_assistant_slot_offers
    where tenant_id=p_tenant_id and lana_tenant_id=p_lana_tenant_id and lana_conversation_id=p_conversation_id
      and offer_key=p_offer_key for update;
  if not found then raise exception 'SMYL_OFFER_NOT_FOUND'; end if;
  s:=o.slots->(p_option_index-1);
  if s is null or (s->>'service_id')::uuid is distinct from o.service_id then raise exception 'SMYL_OFFER_NOT_FOUND'; end if;
  if o.request_id is null then
    if o.expires_at<=clock_timestamp() or (s->>'starts_at')::timestamptz<clock_timestamp()+make_interval(hours=>lead_hours)
       or exists(select 1 from public.smyl_assistant_slot_offers n where n.tenant_id=o.tenant_id
         and n.lana_conversation_id=o.lana_conversation_id and n.created_at>o.created_at) then
      raise exception 'SMYL_OFFER_EXPIRED';
    end if;
    if not exists(select 1 from public.smyl_ai_scheduling_services a
      join public.smyl_professional_services ps on ps.tenant_id=a.tenant_id and ps.service_id=a.service_id
      join public.smyl_professionals p on p.tenant_id=ps.tenant_id and p.id=ps.professional_id and p.active
      where a.tenant_id=o.tenant_id and a.service_id=o.service_id and ps.professional_id=(s->>'professional_id')::uuid) then
      raise exception using errcode='23P01',message='El servicio ya no está disponible con ese profesional.';
    end if;
  end if;
  receipt:=public.smyl_ai_scheduling_create_request(p_tenant_id,p_lana_tenant_id,p_conversation_id,p_offer_key,p_option_index,
    p_name,p_contact,p_consent,p_notice_version);
  select * into r from public.smyl_appointment_requests where tenant_id=o.tenant_id and id=(receipt->>'request_id')::uuid
    and source='assistant' and lana_conversation_id=o.lana_conversation_id and chat_consent_at is not null for update;
  if not found or r.status<>'pending' or r.requester_contact is distinct from p_contact
     or r.requested_start is distinct from (s->>'starts_at')::timestamptz or r.requested_end is distinct from (s->>'ends_at')::timestamptz
     or r.preferred_professional_id is distinct from (s->>'professional_id')::uuid or r.preferred_branch_id is distinct from (s->>'branch_id')::uuid
     or r.service_id is distinct from o.service_id then raise exception 'SMYL_OFFER_ALREADY_USED'; end if;
  select w.lana_conversation_id into target from public.smyl_professional_whatsapp_links w
    where w.tenant_id=r.tenant_id and w.professional_id=r.preferred_professional_id and w.active and w.verified_at is not null
      and w.lana_conversation_id<>r.lana_conversation_id;
  insert into public.smyl_chat_request_notices(tenant_id,request_id,kind,conversation_id,status,reason)
    values (r.tenant_id,r.id,'professional',target,case when target is null then 'skipped' else 'pending' end,
      case when target is null then 'no_professional_link' end)
    on conflict (tenant_id,request_id,kind) do nothing;
  return receipt;
end $$;
revoke all on function public.smyl_whatsapp_create_request(uuid,uuid,uuid,uuid,integer,text,text,boolean,text) from public,anon,authenticated;
grant execute on function public.smyl_whatsapp_create_request(uuid,uuid,uuid,uuid,integer,text,text,boolean,text) to service_role;

-- Cuando un contacto se vincula después de pedir la cita, se muestra el vínculo actual.
-- La persona debe verificarlo, nunca se empareja el nombre del chat por coincidencia de texto.
create or replace function public.smyl_chat_request_reviews()
returns table(request_id uuid,can_approve boolean,assigned_to_me boolean,professional_has_account boolean,
  professional_has_whatsapp boolean,patient_linked boolean,delivery_status text,requires_manual_verification boolean,
  linked_patient_id uuid,linked_patient_name text)
language sql stable security definer set search_path=pg_catalog,public as $$
  select r.id, coalesce(public.smyl_has_permission(r.tenant_id,'schedule.manage') and p.active and c.id is not null
    and r.requested_start>now() and r.requester_expires_at>now() and r.chat_consent_at is not null
    and (r.patient_id is null or r.patient_id=c.id)
    and public.smyl_can_access_schedule_row(r.tenant_id,r.preferred_branch_id,r.preferred_professional_id,c.id),false),
    coalesce(p.user_id=auth.uid(),false),p.user_id is not null,
    exists (select 1 from public.smyl_professional_whatsapp_links w where w.tenant_id=r.tenant_id
      and w.professional_id=p.id and w.active and w.verified_at is not null and w.lana_conversation_id<>r.lana_conversation_id),
    c.id is not null and (r.patient_id is null or r.patient_id=c.id),j.status,
    c.id is null or coalesce(h.link_kind='created_contact',true) or lower(btrim(concat_ws(' ',c.nombre,c.apellido))) is distinct from lower(btrim(r.requester_name)),
    c.id, nullif(btrim(concat_ws(' ',c.nombre,c.apellido)),'')
  from public.smyl_appointment_requests r
  join public.smyl_chat_request_notices j on j.tenant_id=r.tenant_id and j.request_id=r.id and j.kind='professional'
  join public.smyl_professionals p on p.tenant_id=r.tenant_id and p.id=r.preferred_professional_id
  left join public.camila_lana_handoffs h on h.tenant_id=r.tenant_id and h.lana_conversation_id=r.lana_conversation_id and h.lana_channel='whatsapp'
  left join public.camila_pacientes c on c.tenant_id=r.tenant_id and c.id=h.patient_id
    and public.smyl_has_permission(r.tenant_id,'patients.read') and public.smyl_can_access_patient(r.tenant_id,h.patient_id,'patients')
  where r.tenant_id=public.smyl_current_tenant() and r.status='pending' and public.smyl_tenant_active(r.tenant_id)
    and public.smyl_has_permission(r.tenant_id,'schedule.read') and public.smyl_actor_in_branch(r.tenant_id,r.preferred_branch_id)
    and public.smyl_can_access_schedule_row(r.tenant_id,r.preferred_branch_id,r.preferred_professional_id,r.patient_id)
$$;
revoke all on function public.smyl_chat_request_reviews() from public,anon;
grant execute on function public.smyl_chat_request_reviews() to authenticated;

-- Sólo las solicitudes nuevas de esta ruta exigen el paso de revisión. Un cliente desactualizado
-- no puede confirmar desde el chat saltándose la verificación del profesional y el contacto.
create or replace function public.smyl_review_chat_request_guard()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare j public.smyl_chat_request_notices%rowtype;
begin
  if tg_table_name='smyl_appointment_negotiations' then
    if exists(select 1 from public.smyl_chat_request_notices where tenant_id=new.tenant_id and request_id=new.request_id and kind='professional') then
      raise exception using errcode='23514',message='Revisa esta solicitud de WhatsApp en Agenda → Por aprobar.';
    end if;
    return new;
  end if;
  if old.status='pending' then
    select * into j from public.smyl_chat_request_notices where tenant_id=old.tenant_id and request_id=old.id and kind='professional';
    if found and ((old.requested_start,old.requested_end,old.service_id,old.preferred_professional_id,old.preferred_branch_id)
         is distinct from (new.requested_start,new.requested_end,new.service_id,new.preferred_professional_id,new.preferred_branch_id)
      or (new.status='accepted' and (j.approved_by is null or j.approved_by is distinct from new.decided_by
        or j.appointment_id is distinct from new.appointment_id))) then
      raise exception using errcode='23514',message='Verifica al paciente y el visto bueno del profesional en Agenda → Por aprobar.';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.smyl_review_chat_request_guard() from public,anon,authenticated;
drop trigger if exists smyl_review_chat_request_guard on public.smyl_appointment_requests;
create trigger smyl_review_chat_request_guard before update of status,requested_start,requested_end,service_id,preferred_professional_id,preferred_branch_id on public.smyl_appointment_requests
  for each row execute function public.smyl_review_chat_request_guard();
drop trigger if exists smyl_review_chat_negotiation_guard on public.smyl_appointment_negotiations;
create trigger smyl_review_chat_negotiation_guard before insert or update of tenant_id,request_id on public.smyl_appointment_negotiations
  for each row execute function public.smyl_review_chat_request_guard();

create or replace function public.smyl_approve_chat_request(
  p_request_id uuid,p_appointment_id uuid,p_verified boolean,p_linked_patient_id uuid
) returns uuid language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  t uuid:=public.smyl_current_tenant(); actor uuid:=auth.uid(); r public.smyl_appointment_requests%rowtype;
  saved uuid; linked uuid;
begin
  if actor is null or t is null or p_verified is not true or p_appointment_id is null or p_linked_patient_id is null
    or not public.smyl_tenant_active(t) or not public.smyl_has_permission(t,'schedule.manage')
    or not public.smyl_has_permission(t,'schedule.read') then raise insufficient_privilege; end if;
  select * into r from public.smyl_appointment_requests where tenant_id=t and id=p_request_id for update;
  if not found or r.source<>'assistant' or r.chat_consent_at is null or r.lana_conversation_id is null
    or not public.smyl_actor_in_branch(t,r.preferred_branch_id)
    or not public.smyl_can_access_schedule_row(t,r.preferred_branch_id,r.preferred_professional_id,r.patient_id)
    or not public.smyl_has_permission(t,'patients.read') or not public.smyl_can_access_patient(t,p_linked_patient_id,'patients')
    then raise insufficient_privilege; end if;
  if r.status='accepted' and r.appointment_id=p_appointment_id and r.patient_id=p_linked_patient_id
    and exists(select 1 from public.smyl_chat_request_notices where tenant_id=t and request_id=r.id and kind='patient'
        and appointment_id=p_appointment_id and approved_by=actor) then return r.appointment_id; end if;
  if r.status<>'pending' or not exists(select 1 from public.smyl_chat_request_reviews() x
    where x.request_id=r.id and x.can_approve and x.linked_patient_id=p_linked_patient_id)
    or exists(select 1 from public.smyl_appointment_negotiations n where n.tenant_id=t and n.request_id=r.id)
    then raise exception 'La solicitud cambió o no se puede aprobar. Actualiza la agenda.'; end if;
  select patient_id into linked from public.camila_lana_handoffs where tenant_id=t
    and lana_conversation_id=r.lana_conversation_id and lana_channel='whatsapp' for update;
  if linked is distinct from p_linked_patient_id or (r.patient_id is not null and r.patient_id<>linked) then
    raise exception 'Cambió el vínculo del paciente. Revisa la conversación.'; end if;
  if not exists(select 1 from public.smyl_professional_services ps join public.smyl_professionals p
    on p.tenant_id=ps.tenant_id and p.id=ps.professional_id and p.active
    join public.smyl_services s on s.tenant_id=ps.tenant_id and s.id=ps.service_id and s.active
    where ps.tenant_id=t and ps.professional_id=r.preferred_professional_id and ps.service_id=r.service_id
      and r.requested_end=r.requested_start+make_interval(mins=>s.duration_minutes) and r.requested_start>clock_timestamp())
    then raise exception 'Revisa el horario y la asignación del tratamiento antes de aprobar.'; end if;
  if exists(select 1 from public.smyl_appointments where tenant_id=t and id=p_appointment_id)
    then raise exception 'Esa referencia de cita ya está en uso.'; end if;
  if r.patient_id is null then
    update public.smyl_appointment_requests set patient_id=linked where tenant_id=t and id=r.id;
  end if;
  update public.smyl_chat_request_notices set approved_by=actor,approved_at=clock_timestamp(),appointment_id=p_appointment_id,
    status=case when status='pending' then 'skipped' else status end,updated_at=now()
    where tenant_id=t and request_id=r.id and kind='professional' and approved_by is null;
  if not found then raise exception 'La solicitud ya no está pendiente.'; end if;
  -- La función existente toma los bloqueos de profesional y consultorio y valida de nuevo contra la agenda.
  saved:=public.smyl_inbox_confirm_appointment_request(t,actor,r.id,p_appointment_id);
  if saved is distinct from p_appointment_id or not exists(select 1 from public.smyl_appointment_requests q
     join public.smyl_appointments a on a.tenant_id=q.tenant_id and a.id=q.appointment_id and a.status='confirmed'
     where q.tenant_id=t and q.id=r.id and q.status='accepted' and q.appointment_id=saved and a.patient_id=linked
       and a.starts_at=r.requested_start and a.ends_at=r.requested_end and a.professional_id=r.preferred_professional_id
       and a.branch_id=r.preferred_branch_id and a.service_id=r.service_id)
    then raise exception 'No se pudo verificar la cita en la agenda.'; end if;
  insert into public.smyl_chat_request_notices(tenant_id,request_id,kind,conversation_id,appointment_id,approved_by,approved_at)
    values(t,r.id,'patient',r.lana_conversation_id,saved,actor,clock_timestamp());
  return saved;
end $$;
revoke all on function public.smyl_approve_chat_request(uuid,uuid,boolean,uuid) from public,anon;
grant execute on function public.smyl_approve_chat_request(uuid,uuid,boolean,uuid) to authenticated;

-- Una identidad de envío por solicitud y destinatario. Una recuperación tras caída
-- conserva la misma clave en LANA, aun si el proveedor ya aceptó el mensaje.
create or replace function public.smyl_chat_notice_worker(p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  j public.smyl_chat_request_notices%rowtype; r public.smyl_appointment_requests%rowtype;
  a public.smyl_appointments%rowtype; outbox jsonb; why text; final_status text;
begin
  if p_action='claim' then
    with ready as (
      select id from public.smyl_chat_request_notices where status in ('pending','processing')
        and available_at<=clock_timestamp() order by available_at,id limit 6 for update skip locked
    ), claimed as (
      update public.smyl_chat_request_notices n set status='processing',claim_id=gen_random_uuid(),
        attempts=attempts+1,available_at=clock_timestamp()+interval '5 minutes',updated_at=clock_timestamp()
      from ready where n.id=ready.id returning n.id,n.claim_id
    ) select coalesce(jsonb_agg(to_jsonb(claimed)),'[]'::jsonb) into outbox from claimed;
    return outbox;
  end if;
  select * into j from public.smyl_chat_request_notices where id=(p_data->>'id')::uuid and status='processing'
    and claim_id=(p_data->>'claim_id')::uuid and available_at>clock_timestamp() for update;
  if not found then return null; end if;
  if p_action='finish' then
    why:=left(regexp_replace(coalesce(p_data->>'reason','unknown'),'[^a-z0-9_]','','g'),64);
    final_status:=case when p_data->>'status'='sent' then 'sent'
      when p_data->>'status'='retry' and j.attempts<4 then 'pending' else 'failed' end;
    update public.smyl_chat_request_notices set status=final_status,claim_id=null,
      reason=case when final_status='sent' then null else why end,
      available_at=clock_timestamp()+make_interval(mins=>least(j.attempts*2,10)),updated_at=clock_timestamp()
      where id=j.id;
    return jsonb_build_object('status',final_status);
  end if;
  if p_action<>'prepare' then raise exception 'Acción de aviso inválida.'; end if;
  select * into r from public.smyl_appointment_requests where tenant_id=j.tenant_id and id=j.request_id;
  if not found or not public.smyl_tenant_active(j.tenant_id) or r.requested_start<=clock_timestamp()
    or (j.kind='professional' and r.status<>'pending') or (j.kind='patient' and r.status<>'accepted') then
    why:='no_longer_current';
  elsif j.attempts>4 then why:='attempts_exhausted';
  elsif j.kind='professional' then
    if not exists(select 1 from public.smyl_professional_whatsapp_links w where w.tenant_id=r.tenant_id
      and w.professional_id=r.preferred_professional_id and w.active and w.verified_at is not null
      and w.lana_conversation_id=j.conversation_id and w.lana_conversation_id<>r.lana_conversation_id) then
      why:='professional_link_changed';
    end if;
  else
    select * into a from public.smyl_appointments where tenant_id=j.tenant_id and id=j.appointment_id;
    if not found or a.status<>'confirmed' or a.id is distinct from r.appointment_id or a.patient_id is distinct from r.patient_id
       or a.professional_id is distinct from r.preferred_professional_id or a.service_id is distinct from r.service_id
       or a.branch_id is distinct from r.preferred_branch_id or a.starts_at is distinct from r.requested_start
       or a.ends_at is distinct from r.requested_end then why:='no_longer_current';
    elsif r.chat_consent_at is null or r.requester_expires_at is null or r.requester_expires_at<=now()
      or r.requester_contact is null or j.conversation_id is distinct from r.lana_conversation_id or not exists(
       select 1 from public.camila_lana_handoffs h where h.tenant_id=j.tenant_id and h.patient_id=a.patient_id
         and h.lana_conversation_id=j.conversation_id and h.lana_channel='whatsapp')
      then why:='patient_link_changed';
    end if;
  end if;
  if why is null then
    select jsonb_build_object('tenant_id',j.tenant_id,'conversation_id',j.conversation_id,'kind',j.kind,
      'branch',b.name,'timezone',b.timezone,'professional',p.display_name,'starts_at',r.requested_start,
      'expected_phone',case when j.kind='patient' then r.requester_contact end) into outbox
      from public.smyl_branches b join public.smyl_professionals p on p.tenant_id=b.tenant_id
      where b.tenant_id=j.tenant_id and b.id=r.preferred_branch_id and b.active and p.id=r.preferred_professional_id and p.active;
    if outbox is not null then return outbox; end if;
    why:='directory_changed';
  end if;
  update public.smyl_chat_request_notices set status=case when why='no_longer_current' then 'skipped' else 'failed' end,
    reason=why,claim_id=null,updated_at=clock_timestamp() where id=j.id;
  return null;
end $$;
revoke all on function public.smyl_chat_notice_worker(text,jsonb) from public,anon,authenticated;
grant execute on function public.smyl_chat_notice_worker(text,jsonb) to service_role;

create or replace function public.smyl_chat_confirmation_issues()
returns table(request_id uuid, appointment_id uuid, lana_conversation_id uuid, starts_at timestamptz, branch_id uuid, professional_id uuid, reason text)
language sql stable security definer set search_path=pg_catalog,public as $$
  select j.request_id,a.id,case when public.smyl_chat_visible(j.tenant_id,auth.uid(),j.conversation_id) then j.conversation_id end,
    a.starts_at,a.branch_id,a.professional_id,j.reason
  from public.smyl_chat_request_notices j join public.smyl_appointments a on a.tenant_id=j.tenant_id and a.id=j.appointment_id
  join public.smyl_appointment_requests r on r.tenant_id=j.tenant_id and r.id=j.request_id and r.appointment_id=a.id
  where j.tenant_id=public.smyl_current_tenant() and j.kind='patient' and j.status='failed'
    and a.status='confirmed' and a.starts_at>now() and a.starts_at=r.requested_start
    and public.smyl_tenant_active(j.tenant_id) and public.smyl_has_permission(j.tenant_id,'schedule.manage')
    and public.smyl_actor_in_branch(j.tenant_id,a.branch_id)
    and public.smyl_can_access_schedule_row(j.tenant_id,a.branch_id,a.professional_id,a.patient_id)
$$;
revoke all on function public.smyl_chat_confirmation_issues() from public,anon;
grant execute on function public.smyl_chat_confirmation_issues() to authenticated;

create or replace function public.smyl_resolve_chat_confirmation(p_request_id uuid)
returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  update public.smyl_chat_request_notices j set status='resolved',resolved_by=auth.uid(),updated_at=clock_timestamp()
    where j.tenant_id=public.smyl_current_tenant() and j.request_id=p_request_id and j.kind='patient' and j.status='failed'
      and exists(select 1 from public.smyl_chat_confirmation_issues() i where i.request_id=p_request_id and i.appointment_id=j.appointment_id);
  if not found then raise exception 'No se encontró un aviso pendiente dentro de tu agenda.'; end if;
  return true;
end $$;
revoke all on function public.smyl_resolve_chat_confirmation(uuid) from public,anon;
grant execute on function public.smyl_resolve_chat_confirmation(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
