-- SMYL · Cotizaciones: seguimiento automático por WhatsApp.
--
-- Aditivo e idempotente; apagado por omisión. Cuando una cotización presentada sigue esperando respuesta, SMYL manda UNA plantilla
-- aprobada por Meta a los 3, 7 y 15 días (los mismos escalones que ya sugiere la pantalla de Cotizaciones), sin repetir si el equipo ya dio
-- seguimiento a mano. Reglas de seguridad:
--   · nunca en retroactivo: solo cotizaciones presentadas desde que la clínica enciende la función (quote_since);
--   · solo la versión aprobada vigente, con la última presentación registrada y sin decisión, sin aceptación ni interés desde el enlace
--     del paciente, y con la vigencia sin vencer;
--   · a lo más un mensaje por escalón (clave única), y cada envío queda anotado también como seguimiento (smyl_proposal_followups, canal WhatsApp)
--     para que el tablero cuente el escalón y el equipo no lo repita.
-- Publicar la migración antes que la función no rompe nada.

begin;

alter table public.smyl_reminder_settings
  add column if not exists quote_enabled boolean not null default false,
  add column if not exists quote_template_id uuid,
  add column if not exists quote_template_name text not null default '' check (char_length(quote_template_name) <= 200),
  add column if not exists quote_template_language text not null default '' check (char_length(quote_template_language) <= 20),
  add column if not exists quote_variables jsonb not null default '[]'::jsonb
    check (jsonb_typeof(quote_variables) = 'array' and jsonb_array_length(quote_variables) <= 20),
  add column if not exists quote_since timestamptz;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'smyl_reminder_settings_quote_template_check') then
    alter table public.smyl_reminder_settings
      add constraint smyl_reminder_settings_quote_template_check check (not quote_enabled or quote_template_id is not null);
  end if;
end $$;

create table if not exists public.smyl_quote_followup_messages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.camila_tenants(id) on delete cascade,
  proposal_id uuid not null references public.smyl_proposals(id) on delete cascade,
  proposal_revision integer not null check (proposal_revision > 0),
  step integer not null check (step between 1 and 3),
  status text not null default 'pending' check (status in ('pending', 'processing', 'sent', 'failed', 'cancelled')),
  scheduled_for timestamptz not null default now(),
  attempt_count integer not null default 0,
  next_attempt_at timestamptz,
  provider_reference text,
  provider_conversation_id text,
  provider_status text not null default '',
  last_error text not null default '' check (char_length(last_error) <= 500),
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (proposal_id, proposal_revision, step)
);
create index if not exists smyl_quote_followup_messages_queue_idx
  on public.smyl_quote_followup_messages (tenant_id, status, scheduled_for);

alter table public.smyl_quote_followup_messages enable row level security;
revoke all on public.smyl_quote_followup_messages from public, anon, authenticated;

drop trigger if exists smyl_quote_followup_messages_touch on public.smyl_quote_followup_messages;
create trigger smyl_quote_followup_messages_touch before update on public.smyl_quote_followup_messages
  for each row execute function public.smyl_touch_updated_at();

comment on table public.smyl_quote_followup_messages is
  'Cola y bitácora del seguimiento automático de cotizaciones por WhatsApp. Solo la Edge Function (service_role) la lee y escribe.';

-- Una cotización «espera respuesta» cuando su última presentación (de la versión aprobada vigente) no tiene decisión ni señales del paciente.
create or replace function public.smyl_quote_followup_waiting(p_proposal_id uuid)
returns boolean language sql stable security definer set search_path = pg_catalog, public as $$
  select exists (
    select 1
      from public.smyl_proposals p
     where p.id = p_proposal_id and p.status = 'approved'
       and (select e.event_type from public.smyl_proposal_events e
             where e.tenant_id = p.tenant_id and e.proposal_id = p.id and e.proposal_revision = p.revision
             order by e.occurred_at desc, e.created_at desc limit 1) = 'presented'
       and not exists (select 1 from public.smyl_proposal_decisions d
                        where d.tenant_id = p.tenant_id and d.proposal_id = p.id and d.proposal_revision = p.revision)
       and not exists (select 1 from public.smyl_proposal_shares s
                        where s.tenant_id = p.tenant_id and s.proposal_id = p.id and s.proposal_revision = p.revision
                          and (s.accepted_at is not null or s.interested_at is not null))
       and (coalesce(p.document->>'valid_until', '') !~ '^\d{4}-\d{2}-\d{2}$'
            or (p.document->>'valid_until')::date >= (now() at time zone 'America/Mexico_City')::date)
  );
$$;
revoke all on function public.smyl_quote_followup_waiting(uuid) from public, anon, authenticated;
grant execute on function public.smyl_quote_followup_waiting(uuid) to service_role;

drop function if exists public.smyl_claim_quote_followups(uuid, integer);
create function public.smyl_claim_quote_followups(p_tenant_id uuid, p_limit integer default 25)
returns table (
  message_id uuid,
  proposal_id uuid,
  proposal_revision integer,
  step integer,
  attempt_count integer,
  scheduled_for timestamptz,
  patient_id uuid,
  patient_first_name text,
  patient_last_name text,
  proposal_title text,
  clinic_name text,
  branch_id uuid,
  branch_timezone text,
  whatsapp_consent boolean
)
language plpgsql security definer set search_path = pg_catalog, public as $$
#variable_conflict use_column
begin
  -- Lo pendiente que ya no aplica: la cotización cambió de versión, ya se decidió, el paciente reaccionó, venció, o el equipo ya dio ese seguimiento a mano.
  update public.smyl_quote_followup_messages m
     set status = 'cancelled', next_attempt_at = null,
         last_error = 'Se omitió: la cotización ya no espera respuesta o ya se dio ese seguimiento.'
   where m.tenant_id = p_tenant_id and m.status = 'pending'
     and (not exists (select 1 from public.smyl_proposals p
                       where p.id = m.proposal_id and p.tenant_id = m.tenant_id and p.status = 'approved' and p.revision = m.proposal_revision)
          or not public.smyl_quote_followup_waiting(m.proposal_id)
          or m.step <= (select count(*) from public.smyl_proposal_followups f
                         where f.tenant_id = m.tenant_id and f.proposal_id = m.proposal_id and f.proposal_revision = m.proposal_revision));

  -- Escalones vencidos. k = seguimientos ya dados (a mano o automáticos); el siguiente toca a los 3, 7 o 15 días de la presentación
  -- y, después del primero, al menos 3 días tras el último. Solo presentaciones posteriores a que se encendió la función y de los últimos 45 días.
  insert into public.smyl_quote_followup_messages(tenant_id, proposal_id, proposal_revision, step, scheduled_for)
  select due.tenant_id, due.id, due.revision, due.k + 1, now()
    from (
      select p.tenant_id, p.id, p.revision,
             ev.occurred_at as presented_at,
             (select count(*)::integer from public.smyl_proposal_followups f
               where f.tenant_id = p.tenant_id and f.proposal_id = p.id and f.proposal_revision = p.revision) as k,
             (select max(f.followed_at) from public.smyl_proposal_followups f
               where f.tenant_id = p.tenant_id and f.proposal_id = p.id and f.proposal_revision = p.revision) as last_at
        from public.smyl_proposals p
        join public.smyl_reminder_settings s on s.tenant_id = p.tenant_id
        join lateral (select e.occurred_at from public.smyl_proposal_events e
                       where e.tenant_id = p.tenant_id and e.proposal_id = p.id and e.proposal_revision = p.revision
                       order by e.occurred_at desc, e.created_at desc limit 1) ev on true
       where p.tenant_id = p_tenant_id and p.status = 'approved'
         and s.quote_enabled and s.quote_template_id is not null and s.quote_since is not null
         and ev.occurred_at >= s.quote_since and ev.occurred_at >= now() - interval '45 days'
         and public.smyl_quote_followup_waiting(p.id)
    ) due
   where due.k < 3
     and now() >= due.presented_at + ((array[3, 7, 15])[due.k + 1] * interval '1 day')
     and (due.k = 0 or due.last_at <= now() - interval '3 days')
  on conflict (proposal_id, proposal_revision, step) do nothing;

  -- Reclamos interrumpidos antes de llegar a LANA: se reintentan con la misma clave de idempotencia.
  update public.smyl_quote_followup_messages m
     set status = 'pending'
   where m.tenant_id = p_tenant_id and m.status = 'processing'
     and m.provider_reference is null and m.updated_at < now() - interval '10 minutes';

  return query
  with picked as (
    select m.id
      from public.smyl_quote_followup_messages m
     where m.tenant_id = p_tenant_id and m.status = 'pending'
       and (m.next_attempt_at is null or m.next_attempt_at <= now())
     order by m.scheduled_for
     limit greatest(1, least(coalesce(p_limit, 25), 50))
     for update of m skip locked
  ), claimed as (
    update public.smyl_quote_followup_messages m
       set status = 'processing', attempt_count = least(m.attempt_count + 1, 20), next_attempt_at = null
      from picked
     where m.id = picked.id
    returning m.id, m.proposal_id, m.proposal_revision, m.step, m.attempt_count, m.scheduled_for
  )
  select c.id, c.proposal_id, c.proposal_revision, c.step, c.attempt_count, c.scheduled_for,
         p.patient_id, pa.nombre, pa.apellido,
         nullif(btrim(p.document->>'title'), ''), p.clinic_name,
         p.branch_id, b.timezone, pa.consentimiento_whatsapp
    from claimed c
    join public.smyl_proposals p on p.tenant_id = p_tenant_id and p.id = c.proposal_id
    join public.camila_pacientes pa on pa.tenant_id = p_tenant_id and pa.id = p.patient_id
    left join public.smyl_branches b on b.tenant_id = p_tenant_id and b.id = p.branch_id
   order by c.scheduled_for;
end;
$$;
revoke all on function public.smyl_claim_quote_followups(uuid, integer) from public, anon, authenticated;
grant execute on function public.smyl_claim_quote_followups(uuid, integer) to service_role;

commit;
