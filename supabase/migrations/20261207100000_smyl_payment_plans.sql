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
