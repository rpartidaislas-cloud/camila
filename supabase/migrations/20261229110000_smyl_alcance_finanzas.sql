-- SMYL · Alcance por sucursal/paciente en Finanzas (auditoría de seguridad, CR-05 y CR-06 — dominio Finanzas y lista de espera).
--
-- Las tablas de cargos y pagos ya filtraban por sucursal/paciente, pero otras puertas a los mismos datos no:
--  · RPC `security definer` de lectura (`smyl_finance_account_balances`, `smyl_appointment_billing`, `smyl_patient_simulation_billing`)
--    saltaban la RLS y devolvían montos de pacientes de otras sucursales. Ahora aplican `smyl_can_access_finance_patient`
--    (el mismo predicado de las tablas hermanas).
--  · Políticas de lectura que solo pedían el permiso de dominio: planes de pago y sus parcialidades, aplicaciones de crédito,
--    recordatorios de cobro y su preferencia (alcance finanzas por paciente) y la lista de espera (alcance de agenda; el motivo
--    es texto libre y puede ser clínico).
--
-- Aditiva e idempotente (create or replace / drop policy if exists). No toca datos. Efecto: Finanzas y Recepción sin «Todas las sucursales»
-- ven saldos, planes y listas de espera solo de su sucursal; el dueño y `branches.all` ven todo. Las cuentas de una sola sucursal no cambian.
begin;

-- RPC de lectura con alcance
CREATE OR REPLACE FUNCTION public.smyl_finance_account_balances(p_patient_id uuid DEFAULT NULL::uuid, p_today date DEFAULT CURRENT_DATE)
 RETURNS TABLE(patient_id uuid, total_amount numeric, paid_amount numeric, due_amount numeric, overdue_amount numeric, open_total_amount numeric, credit_amount numeric, open_charges integer, overdue_since date, next_due_on date, last_paid_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_tenant uuid:=public.smyl_current_tenant();
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant,'finance.read') then raise exception using errcode='42501',message='Sin permiso para consultar saldos.'; end if;
  return query
  with ch as (
    select c.patient_id,c.total_amount,c.due_on,
           coalesce((select sum(a.amount) from public.smyl_finance_payment_allocations a where a.tenant_id=c.tenant_id and a.charge_id=c.id),0)
           -coalesce((select sum(ra.amount) from public.smyl_finance_refund_allocations ra where ra.tenant_id=c.tenant_id and ra.charge_id=c.id),0) as paid
    from public.smyl_finance_charges c
    where c.tenant_id=v_tenant and c.status<>'voided' and (p_patient_id is null or c.patient_id=p_patient_id)
      and public.smyl_can_access_finance_patient(c.tenant_id,c.patient_id,c.branch_id)
  ), cb as (
    select ch.patient_id,ch.total_amount,ch.paid,ch.due_on,greatest(0,ch.total_amount-ch.paid) as bal from ch
  ), agg as (
    select cb.patient_id,
           sum(cb.total_amount) as total_amount,sum(cb.paid) as paid_amount,sum(cb.bal) as due_amount,
           coalesce(sum(cb.bal) filter(where cb.bal>0 and cb.due_on<p_today),0) as overdue_amount,
           coalesce(sum(cb.total_amount) filter(where cb.bal>0),0) as open_total_amount,
           (count(*) filter(where cb.bal>0))::integer as open_charges,
           min(cb.due_on) filter(where cb.bal>0 and cb.due_on<p_today) as overdue_since,
           min(cb.due_on) filter(where cb.bal>0 and cb.due_on is not null) as next_due_on
    from cb group by cb.patient_id
  ), pay as (
    select p.patient_id,
           sum(p.amount)
           -coalesce(sum((select sum(r.amount) from public.smyl_finance_refunds r where r.tenant_id=p.tenant_id and r.payment_id=p.id)),0)
           -coalesce(sum((select sum(a.amount) from public.smyl_finance_payment_allocations a where a.tenant_id=p.tenant_id and a.payment_id=p.id)),0) as credit,
           max(p.paid_at) as last_paid_at
    from public.smyl_finance_payments p
    where p.tenant_id=v_tenant and (p_patient_id is null or p.patient_id=p_patient_id)
      and public.smyl_can_access_finance_patient(p.tenant_id,p.patient_id,p.branch_id)
    group by p.patient_id
  )
  select coalesce(agg.patient_id,pay.patient_id),coalesce(agg.total_amount,0),coalesce(agg.paid_amount,0),coalesce(agg.due_amount,0),coalesce(agg.overdue_amount,0),
         coalesce(agg.open_total_amount,0),greatest(0,coalesce(pay.credit,0)),coalesce(agg.open_charges,0),agg.overdue_since,agg.next_due_on,pay.last_paid_at
  from agg full join pay on pay.patient_id=agg.patient_id;
end $function$;

CREATE OR REPLACE FUNCTION public.smyl_appointment_billing(p_appointment_ids uuid[])
 RETURNS TABLE(appointment_id uuid, billing_state text, charged_amount numeric, due_amount numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_fee numeric(12,2);
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'finance.read') then
    return;
  end if;
  if coalesce(array_length(p_appointment_ids, 1), 0) = 0 then
    return;
  end if;
  if array_length(p_appointment_ids, 1) > 300 then
    raise exception using errcode = '22023', message = 'Demasiadas citas en una sola consulta.';
  end if;
  select coalesce((select s.no_show_fee from public.smyl_finance_settings s where s.tenant_id = v_tenant), 0) into v_fee;
  return query
  with charges as (
    select c.appointment_id as aid,
           sum(c.total_amount) as total,
           sum(greatest(c.total_amount
                 - (coalesce((select sum(x.amount) from public.smyl_finance_payment_allocations x where x.tenant_id = c.tenant_id and x.charge_id = c.id), 0)
                  - coalesce((select sum(r.amount) from public.smyl_finance_refund_allocations r where r.tenant_id = c.tenant_id and r.charge_id = c.id), 0)), 0)) as due
      from public.smyl_finance_charges c
     where c.tenant_id = v_tenant and c.appointment_id = any (p_appointment_ids) and c.status <> 'voided'
     group by c.appointment_id
  ), concept as (
    -- Por concepto cotizado ligado a alguna de estas citas: lo cargado, las unidades y lo que aún falta por cobrar (pagos menos reembolsos).
    select c.proposal_id as pid, c.proposal_item_id as iid, sum(c.total_amount) as total, sum(c.quantity) as qty,
           sum(greatest(c.total_amount
                 - (coalesce((select sum(x.amount) from public.smyl_finance_payment_allocations x where x.tenant_id = c.tenant_id and x.charge_id = c.id), 0)
                  - coalesce((select sum(r.amount) from public.smyl_finance_refund_allocations r where r.tenant_id = c.tenant_id and r.charge_id = c.id), 0)), 0)) as bal
      from public.smyl_finance_charges c
     where c.tenant_id = v_tenant and c.status <> 'voided' and c.proposal_item_id is not null
       and exists (select 1 from public.smyl_appointment_quote_links l
                    where l.tenant_id = c.tenant_id and l.proposal_id = c.proposal_id and l.proposal_item_id = c.proposal_item_id
                      and l.appointment_id = any (p_appointment_ids))
     group by c.proposal_id, c.proposal_item_id
  ), ranked as (
    -- Citas ligadas a cada concepto, en el orden en que se realizan: el anticipo cubre primero las más antiguas.
    select l.appointment_id as aid, l.proposal_id as pid, l.proposal_item_id as iid,
           row_number() over (partition by l.proposal_id, l.proposal_item_id order by a2.starts_at, a2.id) as rn
      from public.smyl_appointment_quote_links l
      join public.smyl_appointments a2 on a2.id = l.appointment_id and a2.tenant_id = l.tenant_id
     where l.tenant_id = v_tenant and a2.status not in ('cancelled', 'no_show')
       and exists (select 1 from public.smyl_appointment_quote_links x
                    where x.tenant_id = l.tenant_id and x.proposal_id = l.proposal_id and x.proposal_item_id = l.proposal_item_id
                      and x.appointment_id = any (p_appointment_ids))
  ), linked as (
    -- Lo que toca cobrar al realizar cada cita: su unidad del concepto menos lo que ya se pagó (anticipo incluido), sin pasar de una unidad.
    select rk.aid as aid,
           least(cn.total / nullif(cn.qty, 0), greatest(cn.total / nullif(cn.qty, 0) * rk.rn - (cn.total - cn.bal), 0)) as due_part
      from ranked rk
      join concept cn on cn.pid = rk.pid and cn.iid = rk.iid
     where rk.aid = any (p_appointment_ids)
  )
  select a.id,
         case when ch.aid is not null then case when ch.due > 0 then 'due' else 'paid' end
              when n.appointment_id is not null then 'no_charge'
              when exists (select 1 from public.smyl_appointment_quote_links l where l.tenant_id = a.tenant_id and l.appointment_id = a.id) then
                case when coalesce(lk.due_part, 0) >= 0.01 then 'due' else 'covered' end
              when a.status = 'no_show' then case when v_fee > 0 then 'no_show_pending' else 'free' end
              when s.reference_price is not null and s.reference_price = 0 then 'free'
              else 'pending' end,
         coalesce(ch.total, 0)::numeric,
         case when ch.aid is not null then coalesce(ch.due, 0) else round(coalesce(lk.due_part, 0), 2) end::numeric
    from public.smyl_appointments a
    left join charges ch on ch.aid = a.id
    left join (select aid, sum(due_part) as due_part from linked group by aid) lk on lk.aid = a.id
    left join public.smyl_appointment_no_charge n on n.tenant_id = a.tenant_id and n.appointment_id = a.id
    left join public.smyl_services s on s.tenant_id = a.tenant_id and s.id = a.service_id
   where a.tenant_id = v_tenant
     and a.id = any (p_appointment_ids)
     and a.status in ('arrived', 'in_progress', 'completed', 'no_show')
     and public.smyl_can_access_finance_patient(a.tenant_id, a.patient_id, a.branch_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.smyl_patient_simulation_billing(p_patient_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare v_tenant uuid:=public.smyl_current_tenant(); v_service public.smyl_services;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant,'finance.read')
  then raise exception using errcode='42501',message='Sin permiso para consultar cobros.'; end if;
  select * into v_service from public.smyl_services where tenant_id=v_tenant and template_key='aesthetic-smile-simulation' and active;
  return jsonb_build_object(
    'price', case when found then v_service.reference_price else null end,
    'can_charge', public.smyl_has_permission(v_tenant,'finance.manage'),
    'charges', coalesce((
      select jsonb_agg(jsonb_build_object(
        'charge_id', c.id, 'case_id', c.simulation_case_id, 'total', c.total_amount, 'created_at', c.created_at,
        'paid', coalesce((select sum(a.amount) from public.smyl_finance_payment_allocations a where a.tenant_id=v_tenant and a.charge_id=c.id),0)
              - coalesce((select sum(r.amount) from public.smyl_finance_refund_allocations r where r.tenant_id=v_tenant and r.charge_id=c.id),0),
        'credited_charge_id', (select d.id from public.smyl_finance_charges d where d.tenant_id=v_tenant and d.simulation_credit_charge_id=c.id and d.status='open' limit 1),
        'credited_amount', (select d.discount_amount from public.smyl_finance_charges d where d.tenant_id=v_tenant and d.simulation_credit_charge_id=c.id and d.status='open' limit 1)
      ) order by c.created_at desc)
      from public.smyl_finance_charges c
      where c.tenant_id=v_tenant and c.patient_id=p_patient_id and c.simulation_case_id is not null and c.status='open'
        and public.smyl_can_access_finance_patient(c.tenant_id,c.patient_id,c.branch_id)
    ), '[]'::jsonb));
end $function$;

-- Planes de pago y parcialidades
drop policy if exists smyl_payment_plans_read on public.smyl_payment_plans;
create policy smyl_payment_plans_read on public.smyl_payment_plans for select to authenticated
  using (public.smyl_has_permission(tenant_id, 'finance.read') and public.smyl_can_access_finance_patient(tenant_id, patient_id, null));
drop policy if exists smyl_payment_plan_installments_read on public.smyl_payment_plan_installments;
create policy smyl_payment_plan_installments_read on public.smyl_payment_plan_installments for select to authenticated
  using (public.smyl_has_permission(tenant_id, 'finance.read')
    and exists (select 1 from public.smyl_payment_plans p where p.tenant_id = smyl_payment_plan_installments.tenant_id and p.id = smyl_payment_plan_installments.plan_id));

-- Crédito aplicado, recordatorios de cobro y su preferencia
drop policy if exists smyl_finance_credit_applications_read on public.smyl_finance_credit_applications;
create policy smyl_finance_credit_applications_read on public.smyl_finance_credit_applications for select to authenticated
  using (public.smyl_has_permission(tenant_id, 'finance.read') and public.smyl_can_access_finance_patient(tenant_id, patient_id, null));
drop policy if exists smyl_collection_reminders_read on public.smyl_collection_reminders;
create policy smyl_collection_reminders_read on public.smyl_collection_reminders for select to authenticated
  using (public.smyl_has_permission(tenant_id, 'finance.read') and public.smyl_can_access_finance_patient(tenant_id, patient_id, null));
drop policy if exists smyl_collection_prefs_read on public.smyl_collection_prefs;
create policy smyl_collection_prefs_read on public.smyl_collection_prefs for select to authenticated
  using (public.smyl_has_permission(tenant_id, 'finance.read') and public.smyl_can_access_finance_patient(tenant_id, patient_id, null));

-- Lista de espera: alcance de agenda (la fila de la sucursal/profesional) o paciente visible para quien consulta
drop policy if exists smyl_waitlist_entries_read on public.smyl_waitlist_entries;
create policy smyl_waitlist_entries_read on public.smyl_waitlist_entries for select to authenticated
  using (public.smyl_has_permission(tenant_id, 'schedule.read')
    and (public.smyl_can_access_schedule_row(tenant_id, branch_id, professional_id, patient_id)
         or public.smyl_can_access_patient(tenant_id, patient_id, 'schedule')));

commit;
