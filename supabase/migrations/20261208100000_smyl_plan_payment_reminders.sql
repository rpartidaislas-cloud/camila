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
