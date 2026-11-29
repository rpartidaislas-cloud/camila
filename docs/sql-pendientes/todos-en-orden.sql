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
-- SMYL · Plan de pagos (mensualidades) sobre los cargos de una cotización aceptada.
--
-- Es un CALENDARIO acordado con el paciente, no cargos nuevos: los cargos, pagos y recibos siguen siendo los de Cobros y caja y nada se
-- cobra solo. Un plan se ata al lote de cargos que creó la cotización (smyl_proposal_charge_batches) y guarda cuánto toca pagar y cuándo:
-- un anticipo opcional (parcialidad 0, el día que se crea) y N parcialidades iguales (la última absorbe los centavos de la división).
-- El estado de cada parcialidad (pagada, parcial, vencida, próxima) se calcula en la pantalla comparando lo pagado en los cargos de ese lote
-- con lo acumulado del calendario; por eso no hay que ligar cada pago a una parcialidad y los pagos hechos con el flujo normal cuentan solos.
--
-- Escritura solo con funciones (permiso finance.manage); lectura con finance.read. Aditiva e idempotente.

begin;

create table if not exists public.smyl_payment_plans (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.camila_tenants(id) on delete cascade,
  patient_id uuid not null,
  batch_id uuid not null,
  frequency text not null check (frequency in ('weekly', 'biweekly', 'monthly')),
  installment_count integer not null check (installment_count between 1 and 24),
  down_amount numeric(12,2) not null default 0 check (down_amount >= 0),
  base_amount numeric(12,2) not null check (base_amount > 0),
  first_due_on date not null,
  created_by uuid not null references auth.users(id),
  updated_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, batch_id),
  foreign key (tenant_id, batch_id) references public.smyl_proposal_charge_batches(tenant_id, id) on delete restrict,
  foreign key (tenant_id, patient_id) references public.camila_pacientes(tenant_id, id) on delete restrict
);

create table if not exists public.smyl_payment_plan_installments (
  tenant_id uuid not null references public.camila_tenants(id) on delete cascade,
  plan_id uuid not null,
  n integer not null check (n between 0 and 24),
  due_on date not null,
  amount numeric(12,2) not null check (amount > 0),
  primary key (plan_id, n),
  foreign key (tenant_id, plan_id) references public.smyl_payment_plans(tenant_id, id) on delete cascade
);
create index if not exists smyl_payment_plan_installments_due_idx on public.smyl_payment_plan_installments (tenant_id, due_on);

alter table public.smyl_payment_plans enable row level security;
alter table public.smyl_payment_plan_installments enable row level security;
revoke all on public.smyl_payment_plans from public, anon, authenticated;
revoke all on public.smyl_payment_plan_installments from public, anon, authenticated;
grant select on public.smyl_payment_plans to authenticated;
grant select on public.smyl_payment_plan_installments to authenticated;

drop policy if exists smyl_payment_plans_read on public.smyl_payment_plans;
create policy smyl_payment_plans_read on public.smyl_payment_plans for select to authenticated
  using (public.smyl_has_permission(tenant_id, 'finance.read'));
drop policy if exists smyl_payment_plan_installments_read on public.smyl_payment_plan_installments;
create policy smyl_payment_plan_installments_read on public.smyl_payment_plan_installments for select to authenticated
  using (public.smyl_has_permission(tenant_id, 'finance.read'));

drop trigger if exists smyl_payment_plans_touch on public.smyl_payment_plans;
create trigger smyl_payment_plans_touch before update on public.smyl_payment_plans
  for each row execute function public.smyl_touch_updated_at();
drop trigger if exists smyl_payment_plans_audit on public.smyl_payment_plans;
create trigger smyl_payment_plans_audit after insert or update or delete on public.smyl_payment_plans
  for each row execute function public.smyl_audit_row();

-- Crea o reemplaza el plan de un lote de cargos. El importe base es el total del lote; el anticipo (si hay) se resta y el resto se reparte.
create or replace function public.smyl_payment_plan_save(
  p_batch_id uuid, p_count integer, p_frequency text, p_first_due date, p_down numeric default 0
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_batch public.smyl_proposal_charge_batches;
  v_today date := (now() at time zone 'America/Mexico_City')::date;
  v_total_c bigint; v_down_c bigint; v_rest_c bigint; v_each_c bigint; v_plan public.smyl_payment_plans; v_n integer; v_due date; v_amount_c bigint;
begin
  if auth.uid() is null or v_tenant is null or not public.smyl_has_permission(v_tenant, 'finance.manage') then
    raise exception using errcode = '42501', message = 'Tu rol no puede crear planes de pago.';
  end if;
  if p_batch_id is null or p_count is null or p_count not between 1 and 24
     or p_frequency is null or p_frequency not in ('weekly', 'biweekly', 'monthly') or p_first_due is null then
    raise exception using errcode = '22023', message = 'El plan necesita de 1 a 24 parcialidades, una frecuencia y la fecha de la primera.';
  end if;
  if p_first_due < v_today or p_first_due > v_today + 366 then
    raise exception using errcode = '22023', message = 'La primera parcialidad debe vencer entre hoy y dentro de un año.';
  end if;
  select * into v_batch from public.smyl_proposal_charge_batches where id = p_batch_id and tenant_id = v_tenant for update;
  if not found then
    raise exception using errcode = '42501', message = 'Ese tratamiento no existe en tu clínica.';
  end if;
  v_total_c := round(v_batch.total_amount * 100)::bigint;
  v_down_c := round(coalesce(p_down, 0) * 100)::bigint;
  if v_down_c < 0 or v_down_c >= v_total_c then
    raise exception using errcode = '22023', message = 'El anticipo debe ser menor al total del tratamiento.';
  end if;
  v_rest_c := v_total_c - v_down_c;
  v_each_c := v_rest_c / p_count;
  if v_each_c < 100 then
    raise exception using errcode = '22023', message = 'Cada parcialidad debe ser de al menos $1.00: baja el número de pagos.';
  end if;

  insert into public.smyl_payment_plans (tenant_id, patient_id, batch_id, frequency, installment_count, down_amount, base_amount, first_due_on, created_by, updated_by)
  values (v_tenant, v_batch.patient_id, v_batch.id, p_frequency, p_count, v_down_c / 100.0, v_total_c / 100.0, p_first_due, auth.uid(), auth.uid())
  on conflict (tenant_id, batch_id) do update
     set frequency = excluded.frequency, installment_count = excluded.installment_count, down_amount = excluded.down_amount,
         base_amount = excluded.base_amount, first_due_on = excluded.first_due_on, updated_by = auth.uid()
  returning * into v_plan;
  delete from public.smyl_payment_plan_installments where plan_id = v_plan.id and tenant_id = v_tenant;

  if v_down_c > 0 then
    insert into public.smyl_payment_plan_installments (tenant_id, plan_id, n, due_on, amount) values (v_tenant, v_plan.id, 0, v_today, v_down_c / 100.0);
  end if;
  for v_n in 1..p_count loop
    v_due := case p_frequency
      when 'weekly' then p_first_due + 7 * (v_n - 1)
      when 'biweekly' then p_first_due + 14 * (v_n - 1)
      else (p_first_due + make_interval(months => v_n - 1))::date end;
    v_amount_c := case when v_n = p_count then v_rest_c - v_each_c * (p_count - 1) else v_each_c end;
    insert into public.smyl_payment_plan_installments (tenant_id, plan_id, n, due_on, amount) values (v_tenant, v_plan.id, v_n, v_due, v_amount_c / 100.0);
  end loop;

  return jsonb_build_object('id', v_plan.id, 'batch_id', v_plan.batch_id, 'installments', (
    select jsonb_agg(jsonb_build_object('n', i.n, 'due_on', i.due_on, 'amount', i.amount) order by i.n)
      from public.smyl_payment_plan_installments i where i.plan_id = v_plan.id));
end $$;

create or replace function public.smyl_payment_plan_delete(p_batch_id uuid)
returns boolean
language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_tenant uuid := public.smyl_current_tenant();
begin
  if auth.uid() is null or v_tenant is null or not public.smyl_has_permission(v_tenant, 'finance.manage') then
    raise exception using errcode = '42501', message = 'Tu rol no puede quitar planes de pago.';
  end if;
  delete from public.smyl_payment_plans where batch_id = p_batch_id and tenant_id = v_tenant;
  return found;
end $$;

revoke all on function public.smyl_payment_plan_save(uuid, integer, text, date, numeric) from public, anon;
revoke all on function public.smyl_payment_plan_delete(uuid) from public, anon;
grant execute on function public.smyl_payment_plan_save(uuid, integer, text, date, numeric) to authenticated;
grant execute on function public.smyl_payment_plan_delete(uuid) to authenticated;

commit;
-- SMYL · Plan de pagos: recordatorio automático por WhatsApp de cada parcialidad.
--
-- Aditivo e idempotente; apagado por omisión. Unos días antes de que venza cada parcialidad de un plan de pagos (smyl_payment_plans), si sigue sin
-- pagarse, SMYL manda UNA plantilla aprobada por Meta con el monto que falta y la fecha. Reglas de seguridad:
--   · solo parcialidades que vencen desde que se enciende la función (plan_pay_since) y que aún no vencen; nunca cobra ni crea cargos;
--   · una parcialidad pagada (lo pagado en los cargos del lote cubre lo acumulado del calendario) no recibe recordatorio, y uno pendiente se cancela
--     si el pago entra, si el plan se cambia (ya no existe esa parcialidad con ese número y fecha; el monto se calcula al enviar) o si el plan se quita;
--   · a lo más un mensaje por parcialidad y fecha (clave única).
-- Requiere haber aplicado antes 20261207100000_smyl_payment_plans.sql y 20261206100000_smyl_quote_auto_followup.sql. Publicar la migración antes que la
-- función no rompe nada.

begin;

alter table public.smyl_reminder_settings
  add column if not exists plan_pay_enabled boolean not null default false,
  add column if not exists plan_pay_template_id uuid,
  add column if not exists plan_pay_template_name text not null default '' check (char_length(plan_pay_template_name) <= 200),
  add column if not exists plan_pay_template_language text not null default '' check (char_length(plan_pay_template_language) <= 20),
  add column if not exists plan_pay_variables jsonb not null default '[]'::jsonb
    check (jsonb_typeof(plan_pay_variables) = 'array' and jsonb_array_length(plan_pay_variables) <= 20),
  add column if not exists plan_pay_days_before smallint not null default 2 check (plan_pay_days_before between 0 and 7),
  add column if not exists plan_pay_since timestamptz;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'smyl_reminder_settings_plan_pay_template_check') then
    alter table public.smyl_reminder_settings
      add constraint smyl_reminder_settings_plan_pay_template_check check (not plan_pay_enabled or plan_pay_template_id is not null);
  end if;
end $$;

create table if not exists public.smyl_plan_payment_reminders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.camila_tenants(id) on delete cascade,
  plan_id uuid not null,
  n integer not null check (n between 1 and 24),
  due_on date not null,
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
  unique (plan_id, n, due_on),
  foreign key (tenant_id, plan_id) references public.smyl_payment_plans(tenant_id, id) on delete cascade
);
create index if not exists smyl_plan_payment_reminders_queue_idx
  on public.smyl_plan_payment_reminders (tenant_id, status, scheduled_for);

alter table public.smyl_plan_payment_reminders enable row level security;
revoke all on public.smyl_plan_payment_reminders from public, anon, authenticated;

drop trigger if exists smyl_plan_payment_reminders_touch on public.smyl_plan_payment_reminders;
create trigger smyl_plan_payment_reminders_touch before update on public.smyl_plan_payment_reminders
  for each row execute function public.smyl_touch_updated_at();

comment on table public.smyl_plan_payment_reminders is
  'Cola y bitácora de recordatorios de parcialidades por WhatsApp. Solo la Edge Function (service_role) la lee y escribe.';

-- Lo pagado (en centavos) en los cargos de un lote de cotización: pagos asignados menos devoluciones, sin contar cargos anulados.
create or replace function public.smyl_plan_batch_paid_cents(p_tenant_id uuid, p_batch_id uuid)
returns bigint language sql stable security definer set search_path = pg_catalog, public as $$
  select coalesce((
           select sum(round(a.amount * 100))::bigint
             from public.smyl_finance_payment_allocations a
             join public.smyl_finance_charges c on c.tenant_id = a.tenant_id and c.id = a.charge_id
            where c.tenant_id = p_tenant_id and c.proposal_batch_id = p_batch_id and c.status <> 'voided'), 0)
       - coalesce((
           select sum(round(r.amount * 100))::bigint
             from public.smyl_finance_refund_allocations r
             join public.smyl_finance_charges c on c.tenant_id = r.tenant_id and c.id = r.charge_id
            where c.tenant_id = p_tenant_id and c.proposal_batch_id = p_batch_id and c.status <> 'voided'), 0);
$$;
revoke all on function public.smyl_plan_batch_paid_cents(uuid, uuid) from public, anon, authenticated;
grant execute on function public.smyl_plan_batch_paid_cents(uuid, uuid) to service_role;


-- Parcialidades con su acumulado y lo pagado: una parcialidad está pagada cuando lo pagado en el lote cubre su acumulado.
create or replace function public.smyl_plan_installment_state(p_tenant_id uuid)
returns table (plan_id uuid, n integer, due_on date, amount numeric, cumulative numeric, paid numeric)
language sql stable security definer set search_path = pg_catalog, public as $$
  select i.plan_id, i.n, i.due_on, i.amount,
         sum(i.amount) over (partition by i.plan_id order by i.n),
         public.smyl_plan_batch_paid_cents(p.tenant_id, p.batch_id) / 100.0
    from public.smyl_payment_plan_installments i
    join public.smyl_payment_plans p on p.tenant_id = i.tenant_id and p.id = i.plan_id
   where i.tenant_id = p_tenant_id;
$$;
revoke all on function public.smyl_plan_installment_state(uuid) from public, anon, authenticated;
grant execute on function public.smyl_plan_installment_state(uuid) to service_role;

drop function if exists public.smyl_claim_plan_payment_reminders(uuid, integer);
create function public.smyl_claim_plan_payment_reminders(p_tenant_id uuid, p_limit integer default 25)
returns table (
  reminder_id uuid,
  plan_id uuid,
  n integer,
  due_on date,
  amount_due numeric,
  installment_count integer,
  attempt_count integer,
  scheduled_for timestamptz,
  patient_id uuid,
  patient_first_name text,
  patient_last_name text,
  branch_id uuid,
  branch_timezone text,
  whatsapp_consent boolean
)
language plpgsql security definer set search_path = pg_catalog, public as $$
#variable_conflict use_column
declare v_today date := (now() at time zone 'America/Mexico_City')::date;
begin
  -- Lo pendiente que ya no aplica: el plan cambió o ya no existe esa parcialidad, ya está pagada, o ya venció.
  update public.smyl_plan_payment_reminders m
     set status = 'cancelled', next_attempt_at = null,
         last_error = 'Se omitió: la parcialidad ya se pagó, venció o el plan cambió.'
   where m.tenant_id = p_tenant_id and m.status = 'pending'
     and not exists (select 1 from public.smyl_plan_installment_state(p_tenant_id) s
                      where s.plan_id = m.plan_id and s.n = m.n and s.due_on = m.due_on and s.due_on >= v_today and s.paid < s.cumulative);

  -- Parcialidades por avisar: sin pagar, que vencen entre hoy y «días antes» y desde que se encendió la función. Se omite el anticipo (n = 0).
  insert into public.smyl_plan_payment_reminders(tenant_id, plan_id, n, due_on, scheduled_for)
  select p_tenant_id, s.plan_id, s.n, s.due_on, now()
    from public.smyl_plan_installment_state(p_tenant_id) s
    join public.smyl_reminder_settings cfg on cfg.tenant_id = p_tenant_id
   where cfg.plan_pay_enabled and cfg.plan_pay_template_id is not null and cfg.plan_pay_since is not null
     and s.n >= 1 and s.paid < s.cumulative
     and s.due_on >= v_today and s.due_on - cfg.plan_pay_days_before::integer <= v_today
     and s.due_on >= (cfg.plan_pay_since at time zone 'America/Mexico_City')::date
  on conflict (plan_id, n, due_on) do nothing;

  -- Reclamos interrumpidos antes de llegar a LANA: se reintentan con la misma clave de idempotencia.
  update public.smyl_plan_payment_reminders m
     set status = 'pending'
   where m.tenant_id = p_tenant_id and m.status = 'processing'
     and m.provider_reference is null and m.updated_at < now() - interval '10 minutes';

  return query
  with picked as (
    select m.id
      from public.smyl_plan_payment_reminders m
     where m.tenant_id = p_tenant_id and m.status = 'pending'
       and (m.next_attempt_at is null or m.next_attempt_at <= now())
     order by m.scheduled_for
     limit greatest(1, least(coalesce(p_limit, 25), 50))
     for update of m skip locked
  ), claimed as (
    update public.smyl_plan_payment_reminders m
       set status = 'processing', attempt_count = least(m.attempt_count + 1, 20), next_attempt_at = null
      from picked
     where m.id = picked.id
    returning m.id, m.plan_id, m.n, m.due_on, m.attempt_count, m.scheduled_for
  )
  select c.id, c.plan_id, c.n, c.due_on,
         round(greatest(0, least(s.amount, s.cumulative - s.paid)), 2),
         p.installment_count, c.attempt_count, c.scheduled_for,
         p.patient_id, pa.nombre, pa.apellido,
         b.branch_id, br.timezone, pa.consentimiento_whatsapp
    from claimed c
    join public.smyl_plan_installment_state(p_tenant_id) s on s.plan_id = c.plan_id and s.n = c.n
    join public.smyl_payment_plans p on p.tenant_id = p_tenant_id and p.id = c.plan_id
    join public.smyl_proposal_charge_batches b on b.tenant_id = p_tenant_id and b.id = p.batch_id
    join public.camila_pacientes pa on pa.tenant_id = p_tenant_id and pa.id = p.patient_id
    left join public.smyl_branches br on br.tenant_id = p_tenant_id and br.id = b.branch_id
   order by c.scheduled_for;
end;
$$;
revoke all on function public.smyl_claim_plan_payment_reminders(uuid, integer) from public, anon, authenticated;
grant execute on function public.smyl_claim_plan_payment_reminders(uuid, integer) to service_role;

commit;
