-- Isolated local database. Only auth, memberships and supporting tables are fixtures.
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.actor',true),'')::uuid $$;
create function smyl_current_tenant() returns uuid language sql as $$select current_setting('test.tenant')::uuid$$;
create function smyl_tenant_active(uuid) returns boolean language sql as $$select $1=smyl_current_tenant()$$;
create function smyl_has_permission(uuid,text) returns boolean language sql as $$select $1=smyl_current_tenant() and current_setting('test.permissions')='allowed'$$;
create function smyl_actor_in_branch(uuid,uuid) returns boolean language sql as $$select $2=current_setting('test.branch')::uuid$$;
create function smyl_can_access_schedule_row(uuid,uuid,uuid,uuid) returns boolean language sql as $$select smyl_actor_in_branch($1,$2)$$;
create function smyl_can_access_patient(uuid,uuid,text) returns boolean language sql as $$select $1=smyl_current_tenant()$$;
create function smyl_chat_visible(uuid,uuid,uuid) returns boolean language sql as $$select $1=smyl_current_tenant()$$;
create table camila_tenants(id uuid primary key, activo boolean default true, config jsonb);
create table camila_usuarios(tenant_id uuid,id uuid,activo boolean);
create table smyl_member_roles(tenant_id uuid,user_id uuid,role_id uuid);
create table smyl_roles(tenant_id uuid,id uuid,active boolean);
create table smyl_role_permissions(tenant_id uuid,role_id uuid,permission_key text);
create table smyl_ai_scheduling_settings(tenant_id uuid,level text,min_lead_hours int);
create table smyl_ai_scheduling_services(tenant_id uuid,service_id uuid);
create table smyl_professionals(tenant_id uuid,id uuid,user_id uuid,display_name text,active boolean,specialty text);
create table smyl_professional_services(tenant_id uuid,professional_id uuid,service_id uuid);
create table smyl_professional_branches(tenant_id uuid,professional_id uuid,branch_id uuid);
create table smyl_professional_whatsapp_links(tenant_id uuid,professional_id uuid,lana_conversation_id uuid,active boolean,verified_at timestamptz);
create table smyl_services(tenant_id uuid,id uuid,name text,duration_minutes int,active boolean,buffer_before_minutes int,buffer_after_minutes int);
create table smyl_branches(tenant_id uuid,id uuid,name text,timezone text,active boolean);
create table smyl_rooms(tenant_id uuid,id uuid,branch_id uuid,name text,active boolean);
create table smyl_clinic_hours(tenant_id uuid,branch_id uuid,weekday int,starts_at time,ends_at time,active boolean);
create table smyl_professional_hours(tenant_id uuid,professional_id uuid,branch_id uuid,weekday int,starts_at time,ends_at time,active boolean);
create table smyl_schedule_blocks(tenant_id uuid,professional_id uuid,branch_id uuid,room_id uuid,starts_at timestamptz,ends_at timestamptz,active boolean);
create table smyl_assistant_slot_offers(id uuid default gen_random_uuid(),tenant_id uuid,lana_tenant_id uuid,lana_conversation_id uuid,
 offer_key uuid, service_id uuid,slots jsonb,expires_at timestamptz,selected_index int,request_id uuid,updated_at timestamptz,created_at timestamptz default now());
create table camila_pacientes(tenant_id uuid,id uuid,nombre text,apellido text);
create table camila_lana_handoffs(tenant_id uuid,lana_conversation_id uuid,patient_id uuid,lana_channel text,link_kind text);
create table smyl_appointments(id uuid primary key,tenant_id uuid,branch_id uuid,patient_id uuid,professional_id uuid,service_id uuid,
 room_id uuid,starts_at timestamptz,ends_at timestamptz,status text,source text,notes text,created_by uuid,updated_by uuid);
create table smyl_appointment_requests(id uuid default gen_random_uuid(),tenant_id uuid,patient_id uuid,service_id uuid,preferred_branch_id uuid,
 preferred_professional_id uuid,preferred_room_id uuid,lana_conversation_id uuid,requested_start timestamptz,requested_end timestamptz,
 slot_hold_expires_at timestamptz,source text,external_request_key text,patient_message text,status text default 'pending',created_at timestamptz default now(),
 updated_at timestamptz,appointment_id uuid references smyl_appointments(id),decided_by uuid,decided_at timestamptz,
 requester_name text,requester_contact text,chat_consent_at timestamptz,chat_privacy_notice_version text,requester_expires_at timestamptz,unique(tenant_id,id));
create table smyl_appointment_negotiations(tenant_id uuid,request_id uuid);
create table smyl_audit_events(tenant_id uuid,actor_id uuid,action text,entity_type text,entity_id text,after_data jsonb);
create table smyl_appointment_events(tenant_id uuid,appointment_id uuid,event_type text,to_status text,actor_id uuid,event_data jsonb);
create table smyl_appointment_reminders(tenant_id uuid,appointment_id uuid,scheduled_for timestamptz);
