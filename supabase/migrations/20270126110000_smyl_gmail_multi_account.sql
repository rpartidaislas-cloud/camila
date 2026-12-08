-- SMYL · Gmail multicuenta por clínica y sucursal.
-- Aditiva sobre 20261012370000: conserva la conexión y los envíos existentes.
-- La identidad de cada cuenta se obtiene de Google OpenID; el navegador nunca recibe tokens.
begin;

alter table public.smyl_gmail_connections
  add column if not exists id uuid default gen_random_uuid(),
  add column if not exists google_subject text,
  add column if not exists display_name text not null default '',
  add column if not exists is_tenant_default boolean not null default false,
  add column if not exists all_branches boolean not null default true;

update public.smyl_gmail_connections set id=gen_random_uuid() where id is null;
alter table public.smyl_gmail_connections alter column id set not null;
alter table public.smyl_gmail_connections drop constraint if exists smyl_gmail_connections_pkey;
alter table public.smyl_gmail_connections add constraint smyl_gmail_connections_pkey primary key(id);
alter table public.smyl_gmail_connections add constraint smyl_gmail_connections_tenant_id_id_key unique(tenant_id,id);
alter table public.smyl_gmail_connections drop constraint if exists smyl_gmail_connections_sender_email_check;
alter table public.smyl_gmail_connections drop constraint if exists smyl_gmail_connections_scope_check;
alter table public.smyl_gmail_connections add constraint smyl_gmail_connections_sender_email_check check (
  length(sender_email) between 3 and 254 and sender_email=lower(sender_email) and sender_email !~ '[\r\n]'
  and sender_email ~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$'
);
alter table public.smyl_gmail_connections add constraint smyl_gmail_connections_scope_check
  check (position('https://www.googleapis.com/auth/gmail.send' in scope)>0);
alter table public.smyl_gmail_connections add constraint smyl_gmail_connections_google_subject_check
  check (google_subject is null or length(google_subject) between 1 and 255);
alter table public.smyl_gmail_connections add constraint smyl_gmail_connections_display_name_check
  check (length(display_name) between 0 and 120 and display_name !~ '[\r\n]');

create unique index smyl_gmail_connections_email_idx
  on public.smyl_gmail_connections(tenant_id,lower(sender_email));
create unique index smyl_gmail_connections_google_idx
  on public.smyl_gmail_connections(tenant_id,google_subject) where google_subject is not null;
create unique index smyl_gmail_connections_tenant_default_idx
  on public.smyl_gmail_connections(tenant_id) where is_tenant_default;

-- La conexión histórica queda como predeterminada. No se cambia su token ni su estado.
update public.smyl_gmail_connections c set is_tenant_default=true
where c.id=(select x.id from public.smyl_gmail_connections x where x.tenant_id=c.tenant_id order by x.connected_at nulls last,x.id limit 1);

create table public.smyl_gmail_connection_branches(
  tenant_id uuid not null references public.camila_tenants(id) on delete cascade,
  connection_id uuid not null,
  branch_id uuid not null,
  is_default boolean not null default false,
  assigned_by uuid references auth.users(id) on delete set null,
  assigned_at timestamptz not null default now(),
  primary key(tenant_id,connection_id,branch_id),
  foreign key(tenant_id,connection_id) references public.smyl_gmail_connections(tenant_id,id) on delete cascade,
  foreign key(tenant_id,branch_id) references public.smyl_branches(tenant_id,id) on delete cascade
);
create unique index smyl_gmail_connection_branches_default_idx
  on public.smyl_gmail_connection_branches(tenant_id,branch_id) where is_default;
alter table public.smyl_gmail_connection_branches enable row level security;
revoke all on public.smyl_gmail_connection_branches from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.smyl_gmail_connection_branches to service_role;

alter table public.smyl_gmail_oauth_states add column if not exists connection_id uuid;
alter table public.smyl_gmail_oauth_states add constraint smyl_gmail_oauth_states_connection_fk
  foreign key(tenant_id,connection_id) references public.smyl_gmail_connections(tenant_id,id) on delete cascade;

alter table public.smyl_gmail_deliveries
  add column if not exists connection_id uuid,
  add column if not exists sender_email text,
  add column if not exists branch_id uuid;
update public.smyl_gmail_deliveries d set connection_id=c.id,sender_email=c.sender_email
from public.smyl_gmail_connections c where c.tenant_id=d.tenant_id and c.is_tenant_default and d.connection_id is null;
update public.smyl_gmail_deliveries d set branch_id=coalesce(
  (select q.branch_id from public.smyl_proposals q
    where q.id=d.proposal_id and q.tenant_id=d.tenant_id),
  (select p.branch_id from public.camila_pacientes p
    where p.tenant_id=d.tenant_id and p.id=d.patient_id)
)
where d.branch_id is null;
alter table public.smyl_gmail_deliveries alter column connection_id set not null;
alter table public.smyl_gmail_deliveries alter column sender_email set not null;
alter table public.smyl_gmail_deliveries add constraint smyl_gmail_deliveries_connection_fk
  foreign key(tenant_id,connection_id) references public.smyl_gmail_connections(tenant_id,id) on delete restrict;
alter table public.smyl_gmail_deliveries add constraint smyl_gmail_deliveries_branch_fk
  foreign key(tenant_id,branch_id) references public.smyl_branches(tenant_id,id) on delete restrict;
alter table public.smyl_gmail_deliveries add constraint smyl_gmail_deliveries_sender_check
  check (length(sender_email) between 3 and 254 and sender_email=lower(sender_email) and sender_email !~ '[\r\n]');
create index smyl_gmail_deliveries_connection_date on public.smyl_gmail_deliveries(connection_id,created_at desc);
create index smyl_gmail_deliveries_branch_date on public.smyl_gmail_deliveries(tenant_id,branch_id,created_at desc);

create or replace function public.smyl_gmail_save_connection_settings(
  p_actor uuid,p_tenant uuid,p_connection uuid,p_display_name text,p_all_branches boolean,
  p_tenant_default boolean,p_branch_ids uuid[],p_default_branch_ids uuid[]
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  c public.smyl_gmail_connections;
  branch uuid;
  clean_name text:=left(regexp_replace(trim(coalesce(p_display_name,'')),'[\r\n]+',' ','g'),120);
  branches uuid[]:=coalesce(p_branch_ids,array[]::uuid[]);
  defaults uuid[]:=coalesce(p_default_branch_ids,array[]::uuid[]);
begin
  if p_actor is null or p_tenant is null or p_connection is null
    or not public.smyl_actor_has_permission_explicit(p_actor,p_tenant,'messages.manage')
    or not (p_actor=p_tenant or public.smyl_actor_has_permission_explicit(p_actor,p_tenant,'branches.all'))
  then raise exception 'Gmail settings denied' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_tenant::text,43));
  select * into c from public.smyl_gmail_connections where tenant_id=p_tenant and id=p_connection for update;
  if not found then raise exception 'Gmail connection unavailable' using errcode='42501'; end if;
  if not coalesce(p_all_branches,false) and cardinality(branches)=0 then
    raise exception 'Choose at least one branch' using errcode='22023';
  end if;
  if exists(select 1 from unnest(branches) x where not exists(
    select 1 from public.smyl_branches b where b.tenant_id=p_tenant and b.id=x and b.active
  )) or exists(select 1 from unnest(defaults) x where not (x=any(branches))) then
    raise exception 'Invalid branch selection' using errcode='22023';
  end if;
  if c.is_tenant_default and not coalesce(p_tenant_default,false) and not exists(
    select 1 from public.smyl_gmail_connections x
    where x.tenant_id=p_tenant and x.id<>p_connection and x.is_tenant_default
  ) then
    raise exception 'Keep one tenant default Gmail account' using errcode='22023';
  end if;
  if coalesce(p_tenant_default,false) then
    update public.smyl_gmail_connections set is_tenant_default=false,updated_at=clock_timestamp()
    where tenant_id=p_tenant and is_tenant_default and id<>p_connection;
  end if;
  update public.smyl_gmail_connections set display_name=clean_name,all_branches=coalesce(p_all_branches,false),
    is_tenant_default=coalesce(p_tenant_default,false),updated_at=clock_timestamp()
  where tenant_id=p_tenant and id=p_connection returning * into c;
  delete from public.smyl_gmail_connection_branches where tenant_id=p_tenant and connection_id=p_connection;
  foreach branch in array defaults loop
    update public.smyl_gmail_connection_branches set is_default=false
    where tenant_id=p_tenant and branch_id=branch and is_default;
  end loop;
  insert into public.smyl_gmail_connection_branches(tenant_id,connection_id,branch_id,is_default,assigned_by)
  select p_tenant,p_connection,x,x=any(defaults),p_actor from unnest(branches) x;
  insert into public.smyl_audit_events(tenant_id,actor_id,action,entity_type,entity_id,after_data)
  values(p_tenant,p_actor,'update','gmail_connection',p_connection::text,
    jsonb_build_object('sender_email',c.sender_email,'all_branches',c.all_branches,'tenant_default',c.is_tenant_default,
      'branch_count',cardinality(branches),'default_branch_count',cardinality(defaults)));
  return jsonb_build_object('id',c.id,'sender_email',c.sender_email,'display_name',c.display_name,
    'all_branches',c.all_branches,'is_tenant_default',c.is_tenant_default);
end;$$;
revoke all on function public.smyl_gmail_save_connection_settings(uuid,uuid,uuid,text,boolean,boolean,uuid[],uuid[]) from public,anon,authenticated;
grant execute on function public.smyl_gmail_save_connection_settings(uuid,uuid,uuid,text,boolean,boolean,uuid[],uuid[]) to service_role;

create or replace function public.smyl_gmail_claim_delivery(
  p_actor_id uuid,p_tenant_id uuid,p_id uuid,p_share_id uuid,p_token_hash text,
  p_consent_confirmed boolean,p_connection_id uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  existing public.smyl_gmail_deliveries;
  connection public.smyl_gmail_connections;
  share public.smyl_portal_shares;
  patient public.camila_pacientes;
  proposal public.smyl_proposals;
  include_budget boolean;
  proposal_id uuid;
  proposal_revision integer;
  chosen_branch uuid;
  stamp timestamptz:=clock_timestamp();
begin
  if p_actor_id is null or p_tenant_id is null or p_id is null or p_share_id is null
    or p_consent_confirmed is distinct from true or coalesce(p_token_hash,'') !~ '^[a-f0-9]{64}$'
    or not public.smyl_actor_has_permission_explicit(p_actor_id,p_tenant_id,'messages.respond')
  then raise exception 'Gmail delivery denied' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_tenant_id::text,41));
  select * into existing from public.smyl_gmail_deliveries where id=p_id for update;
  if found then
    if existing.tenant_id is distinct from p_tenant_id or existing.actor_id is distinct from p_actor_id
      or existing.share_id is distinct from p_share_id
      or (p_connection_id is not null and existing.connection_id is distinct from p_connection_id)
    then raise exception 'Idempotency identity mismatch' using errcode='42501'; end if;
    return jsonb_build_object('id',existing.id,'status',existing.status,'should_send',existing.status='claimed',
      'connection_id',existing.connection_id,'sender_email',existing.sender_email,'branch_id',existing.branch_id,
      'accepted_at',existing.accepted_at,'failed_at',existing.failed_at,'error_code',existing.error_code);
  end if;
  select * into share from public.smyl_portal_shares where id=p_share_id and tenant_id=p_tenant_id for update;
  if not found or share.revoked_at is not null or share.expires_at<=stamp or share.token_hash<>p_token_hash
    or share.selection->'approved' is distinct from 'true'::jsonb or share.approved_by is null
    or not exists(select 1 from public.smyl_portal_activation a where a.tenant_id=p_tenant_id and a.enabled)
    or not exists(select 1 from public.smyl_case_activation a where a.tenant_id=p_tenant_id and a.enabled)
  then raise exception 'Approved mySmyl access required' using errcode='PT412'; end if;
  if not exists(select 1 from public.smyl_clinical_plans p where p.patient_id=share.patient_id and p.tenant_id=share.tenant_id
    and p.status='reviewed' and to_jsonb(p.revision)=share.selection->'plan_revision')
    or (exists(select 1 from jsonb_array_elements(share.selection->'observations') x where x->>'source'='photo')
      and not exists(select 1 from public.smyl_photo_reviews p where p.case_id=share.case_id and to_jsonb(p.revision)=share.selection->'photo_revision'))
    or (exists(select 1 from jsonb_array_elements(share.selection->'observations') x where x->>'source'='manual')
      and not exists(select 1 from public.smyl_dental_records d where d.patient_id=share.patient_id and to_jsonb(d.revision)=share.selection->'dental_revision'))
  then raise exception 'mySmyl source changed' using errcode='PT409'; end if;
  include_budget:=coalesce((share.selection->>'include_budget')::boolean,false);
  if include_budget then
    begin proposal_id:=(share.selection->>'proposal_id')::uuid;proposal_revision:=(share.selection->>'proposal_revision')::integer;
    exception when others then raise exception 'Approved budget required' using errcode='PT412'; end;
    select * into proposal from public.smyl_proposals q where q.id=proposal_id and q.tenant_id=share.tenant_id
      and q.patient_id=share.patient_id and q.status='approved' and q.revision=proposal_revision
      and q.plan_revision=(share.selection->>'plan_revision')::integer
      and (q.document->>'valid_until')::date>=(stamp at time zone 'America/Mexico_City')::date;
    if not found or not (share.document ? 'budget') then raise exception 'Approved budget required' using errcode='PT412'; end if;
  else
    proposal_id:=null;proposal_revision:=null;
    if share.document ? 'budget' then raise exception 'Unexpected budget' using errcode='PT412'; end if;
  end if;
  select * into patient from public.camila_pacientes where tenant_id=share.tenant_id and id=share.patient_id;
  if not found or length(trim(patient.email)) not between 3 and 254 or patient.email ~ '[\r\n]'
    or lower(trim(patient.email)) !~ '^[a-z0-9.!#$%&''*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$'
  then raise exception 'Valid patient email required' using errcode='22023'; end if;
  chosen_branch:=coalesce(proposal.branch_id,patient.branch_id);
  if chosen_branch is not null and not (
    p_actor_id=p_tenant_id or public.smyl_actor_has_permission_explicit(p_actor_id,p_tenant_id,'branches.all')
    or exists(select 1 from public.smyl_member_branches mb where mb.tenant_id=p_tenant_id and mb.user_id=p_actor_id and mb.branch_id=chosen_branch)
  ) then raise exception 'Branch access denied' using errcode='42501'; end if;
  if p_connection_id is not null then
    select * into connection from public.smyl_gmail_connections c where c.tenant_id=p_tenant_id and c.id=p_connection_id
      and c.status='active' and c.identity_status='verified_by_send' and c.refresh_token_ciphertext is not null
      and (c.all_branches or (chosen_branch is not null and exists(select 1 from public.smyl_gmail_connection_branches cb
        where cb.tenant_id=p_tenant_id and cb.connection_id=c.id and cb.branch_id=chosen_branch))) for update;
  else
    select c.* into connection from public.smyl_gmail_connections c
    left join public.smyl_gmail_connection_branches cb on cb.tenant_id=c.tenant_id and cb.connection_id=c.id and cb.branch_id=chosen_branch
    where c.tenant_id=p_tenant_id and c.status='active' and c.identity_status='verified_by_send' and c.refresh_token_ciphertext is not null
      and (c.all_branches or (chosen_branch is not null and cb.branch_id is not null))
    order by coalesce(cb.is_default,false) desc,c.is_tenant_default desc,c.connected_at nulls last,c.id limit 1 for update of c;
  end if;
  if not found then raise exception 'Gmail reconnect required' using errcode='PT412'; end if;
  if (select count(*) from public.smyl_gmail_deliveries where connection_id=connection.id and created_at>stamp-interval '1 hour')>=10
    or (select count(*) from public.smyl_gmail_deliveries where tenant_id=p_tenant_id and created_at>stamp-interval '1 day')>=50
    or (select count(*) from public.smyl_gmail_deliveries where share_id=p_share_id and created_at>stamp-interval '1 day')>=3
  then raise exception 'Gmail delivery limit reached' using errcode='PT429'; end if;
  insert into public.smyl_gmail_deliveries(id,tenant_id,actor_id,patient_id,case_id,share_id,share_version,plan_revision,
    proposal_id,proposal_revision,include_budget,consent_confirmed_at,status,connection_id,sender_email,branch_id)
  values(p_id,p_tenant_id,p_actor_id,share.patient_id,share.case_id,share.id,share.version,(share.selection->>'plan_revision')::integer,
    proposal_id,proposal_revision,include_budget,stamp,'claimed',connection.id,connection.sender_email,chosen_branch);
  return jsonb_build_object('id',p_id,'status','claimed','should_send',true,'recipient_email',lower(trim(patient.email)),
    'connection_id',connection.id,'sender_email',connection.sender_email,'branch_id',chosen_branch,
    'refresh_token_ciphertext',connection.refresh_token_ciphertext);
end;$$;

-- Compatibilidad temporal con una función Edge anterior durante un despliegue escalonado.
create or replace function public.smyl_gmail_claim_delivery(
  p_actor_id uuid,p_tenant_id uuid,p_id uuid,p_share_id uuid,p_token_hash text,p_consent_confirmed boolean
) returns jsonb language sql security definer set search_path='' as $$
  select public.smyl_gmail_claim_delivery(p_actor_id,p_tenant_id,p_id,p_share_id,p_token_hash,p_consent_confirmed,null::uuid);
$$;
revoke all on function public.smyl_gmail_claim_delivery(uuid,uuid,uuid,uuid,text,boolean,uuid),
  public.smyl_gmail_claim_delivery(uuid,uuid,uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.smyl_gmail_claim_delivery(uuid,uuid,uuid,uuid,text,boolean,uuid),
  public.smyl_gmail_claim_delivery(uuid,uuid,uuid,uuid,text,boolean) to service_role;

comment on table public.smyl_gmail_connections is 'Cuentas Google autorizadas por clínica. Tokens cifrados; gmail.send + identidad OpenID; nunca legibles por navegador.';
comment on table public.smyl_gmail_connection_branches is 'Disponibilidad y cuenta predeterminada por sucursal. Una cuenta puede servir a varias sedes.';
comment on table public.smyl_gmail_deliveries is 'Audita aceptación del proveedor, remitente y sucursal; no guarda cuerpo, token, PIN ni dirección del destinatario.';
commit;
