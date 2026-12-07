-- SMYL · Ensayo por WhatsApp del protocolo «Después de la consulta».
-- La cuenta de la clínica genera un código de un solo uso (30 min). Quien lo
-- manda al WhatsApp de la clínica recibe las indicaciones del protocolo y la
-- pregunta de seguimiento como demostración. No hay paciente, nota, envío
-- programado ni expediente involucrado: solo el texto que escribió la clínica.
-- Aditiva e idempotente: no toca smyl_aftercare ni smyl_aftercare_worker.
begin;
set local lock_timeout='4s';

create table if not exists public.smyl_aftercare_trials (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  service_id uuid not null,
  code text not null check (code ~ '^[0-9A-F]{6}$'),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_event text check (used_event ~ '^[a-f0-9]{64}$'),
  used_lana_tenant_id uuid,
  check ((used_at is null) = (used_event is null))
);
create unique index if not exists smyl_aftercare_trials_code on public.smyl_aftercare_trials(tenant_id,code);
create index if not exists smyl_aftercare_trials_recent on public.smyl_aftercare_trials(tenant_id,created_at desc);
alter table public.smyl_aftercare_trials enable row level security;
revoke all on public.smyl_aftercare_trials from public,anon,authenticated,service_role;

-- Solo la cuenta de la clínica (como en «Configurar»). El protocolo puede estar inactivo:
-- el ensayo sirve justo para revisarlo antes de activarlo.
create or replace function public.smyl_aftercare_trial(p_data jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  t uuid:=public.smyl_current_tenant(); actor uuid:=auth.uid(); sid uuid; v_code text; v_name text; v_exp timestamptz;
begin
  -- smyl:ensayo-posconsulta
  if t is null or actor is null or actor<>t or (p_data->>'tenant_id')::uuid is distinct from t
    or not public.smyl_tenant_active(t) or pg_column_size(p_data)>2000 then raise insufficient_privilege; end if;
  sid:=(p_data->>'service_id')::uuid;
  select s.name into v_name from public.smyl_aftercare_protocols c
    join public.smyl_services s on s.tenant_id=c.tenant_id and s.id=c.service_id
    where c.tenant_id=t and c.service_id=sid;
  if v_name is null then raise exception 'Guarda primero el protocolo de este tratamiento.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('care-trial:'||t::text,0));
  if (select count(*) from public.smyl_aftercare_trials where tenant_id=t and created_at>now()-interval '1 hour')>=10 then
    raise exception 'Generaste muchos códigos de prueba en la última hora. Espera un poco antes de generar otro.'; end if;
  v_exp:=now()+interval '30 minutes';
  for i in 1..20 loop
    v_code:=upper(left(replace(gen_random_uuid()::text,'-',''),6));
    begin
      insert into public.smyl_aftercare_trials(tenant_id,service_id,code,created_by,expires_at) values(t,sid,v_code,actor,v_exp);
      return jsonb_build_object('code',v_code,'expires_at',v_exp,'service_name',v_name);
    exception when unique_violation then null;
    end;
  end loop;
  raise exception 'No se pudo generar el código. Intenta de nuevo.';
end;
$$;

-- Servicio privado (lana-aftercare, con firma de LANA). Un mismo evento de WhatsApp
-- reintentado recibe la misma respuesta; cualquier otro uso del código ya canjeado
-- responde «used». Nunca devuelve datos de pacientes.
create or replace function public.smyl_aftercare_trial_redeem(p_data jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  t uuid; ln uuid; v_code text:=upper(coalesce(p_data->>'code','')); v_event text:=p_data->>'event_id';
  r public.smyl_aftercare_trials; v_name text; v_text text;
begin
  -- smyl:ensayo-posconsulta
  begin t:=(p_data->>'tenant_id')::uuid; ln:=(p_data->>'lana_tenant_id')::uuid;
  exception when others then return jsonb_build_object('status','unknown'); end;
  if t is null or ln is null or v_code !~ '^[0-9A-F]{6}$' or coalesce(v_event,'') !~ '^[a-f0-9]{64}$'
    or not coalesce(public.smyl_auto_media_linked(t,ln),false) or not coalesce(public.smyl_tenant_active(t),false) then
    return jsonb_build_object('status','unknown'); end if;
  select * into r from public.smyl_aftercare_trials where tenant_id=t and code=v_code for update;
  if not found then return jsonb_build_object('status','unknown'); end if;
  if r.used_at is not null and r.used_event is distinct from v_event then return jsonb_build_object('status','used'); end if;
  if r.used_at is null and r.expires_at<=now() then return jsonb_build_object('status','expired'); end if;
  select s.name,c.instructions into v_name,v_text from public.smyl_aftercare_protocols c
    join public.smyl_services s on s.tenant_id=c.tenant_id and s.id=c.service_id
    where c.tenant_id=t and c.service_id=r.service_id;
  if v_name is null then return jsonb_build_object('status','unknown'); end if;
  if r.used_at is null then
    update public.smyl_aftercare_trials set used_at=now(),used_event=v_event,used_lana_tenant_id=ln where id=r.id;
  end if;
  return jsonb_build_object('status','valid','service_name',v_name,'instructions',v_text);
end;
$$;

revoke all on function public.smyl_aftercare_trial(jsonb),public.smyl_aftercare_trial_redeem(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.smyl_aftercare_trial(jsonb) to authenticated;
grant execute on function public.smyl_aftercare_trial_redeem(jsonb) to service_role;
commit;
