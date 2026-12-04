-- SMYL · Sucursales · Fase 2A — REVISIÓN (solo lectura). Pégalo bloque por bloque en el SQL Editor de Supabase
-- ANTES de aplicar 20261214200000_smyl_branch_locks.sql. No modifica nada.

-- ── Bloque 1 · Piezas que la migración necesita (todas deben decir true) ───────────────────────────────────────────
select pieza, ok from (
  select 'Fase 1 aplicada: smyl_is_global_actor' as pieza, exists(select 1 from pg_proc where pronamespace='public'::regnamespace and proname='smyl_is_global_actor') as ok
  union all select 'smyl_current_professional_id', exists(select 1 from pg_proc where pronamespace='public'::regnamespace and proname='smyl_current_professional_id')
  union all select 'smyl_can_access_finance_patient', exists(select 1 from pg_proc where pronamespace='public'::regnamespace and proname='smyl_can_access_finance_patient')
  union all select 'smyl_inventory_location_visible', exists(select 1 from pg_proc where pronamespace='public'::regnamespace and proname='smyl_inventory_location_visible')
  union all select 'smyl_inventory_movement_visible', exists(select 1 from pg_proc where pronamespace='public'::regnamespace and proname='smyl_inventory_movement_visible')
  union all select 'smyl_executive_dashboard(date,date,uuid)', to_regprocedure('public.smyl_executive_dashboard(date,date,uuid)') is not null
  union all select 'smyl_treatment_operations(date,date)', to_regprocedure('public.smyl_treatment_operations(date,date)') is not null
  union all select 'smyl_finance_account_balances(uuid,date)', to_regprocedure('public.smyl_finance_account_balances(uuid,date)') is not null
  union all select 'smyl_appointment_billing(uuid[])', to_regprocedure('public.smyl_appointment_billing(uuid[])') is not null
  union all select 'smyl_inventory_lot_stock(uuid)', to_regprocedure('public.smyl_inventory_lot_stock(uuid)') is not null
  union all select 'smyl_inventory_last_movements(uuid)', to_regprocedure('public.smyl_inventory_last_movements(uuid)') is not null
) x order by ok, pieza;

-- ── Bloque 2 · Profesionales con citas en una sucursal que NO tienen asignada ──────────────────────────────────────
-- Tras aplicar, estas personas ya no podrían modificar esas citas (ni cobrarlas). Si sale alguien, asígnale la sucursal
-- en Equipo antes de aplicar. Vacío = nadie queda bloqueado.
select pr.display_name as profesional, b.name as sucursal, count(*) as citas
from public.smyl_appointments a
join public.smyl_professionals pr on pr.tenant_id = a.tenant_id and pr.id = a.professional_id and pr.user_id is not null
join public.smyl_branches b on b.tenant_id = a.tenant_id and b.id = a.branch_id
where not exists (select 1 from public.smyl_member_branches mb where mb.tenant_id = a.tenant_id and mb.user_id = pr.user_id and mb.branch_id = a.branch_id)
  and not exists (select 1 from public.smyl_professional_branches pb where pb.tenant_id = a.tenant_id and pb.professional_id = pr.id and pb.branch_id = a.branch_id)
  and not exists (select 1 from public.camila_usuarios u where u.id = pr.user_id and u.rol = 'dueño')
  and not exists (select 1 from public.smyl_member_roles mr join public.smyl_role_permissions rp on rp.tenant_id = mr.tenant_id and rp.role_id = mr.role_id and rp.permission_key = 'branches.all' where mr.tenant_id = a.tenant_id and mr.user_id = pr.user_id)
group by 1, 2 order by 3 desc;

-- ── Bloque 3 · Registros sin sucursal (NULL) en las tablas que se protegen ─────────────────────────────────────────
-- Siguen visibles para todos (no se reclasifican). Sirve para saber cuánto queda por asignar en la Fase 5.
select t.table_name as tabla,
       (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from public.%I where %I is null', t.table_name, t.column_name), false, true, '')))[1]::text::int as sin_sucursal
from information_schema.columns t
where t.table_schema = 'public'
  and ((t.column_name = 'branch_id' and t.table_name in (
        'smyl_appointments','smyl_schedule_blocks','smyl_professional_hours','smyl_clinic_hours','smyl_rooms','smyl_finance_charges','smyl_finance_payments',
        'smyl_cash_sessions','smyl_proposal_charge_batches','smyl_proposals','smyl_waitlist_entries','smyl_payment_links','smyl_prescriptions',
        'smyl_procedure_executions','smyl_procedure_performances','smyl_encounters','smyl_sterilization_logs','smyl_rpbi_logs','smyl_sanitation_assets',
        'smyl_sanitation_logs','smyl_service_branch_prices','smyl_appointment_negotiation_proposals','smyl_staff_invitations'))
    or (t.column_name = 'refund_branch_id' and t.table_name = 'smyl_finance_refunds')
    or (t.column_name = 'preferred_branch_id' and t.table_name = 'smyl_appointment_requests'))
order by 2 desc, 1;

-- ── Bloque 4 · Quién quedará limitado a qué sucursales (para avisar al equipo) ────────────────────────────────────
select coalesce(cu.nombre, cu.id::text) as persona,
       coalesce(string_agg(distinct b.name, ', ' order by b.name) filter (where b.id is not null), '— sin sucursal —') as sucursales,
       (cu.rol = 'dueño' or exists (select 1 from public.smyl_member_roles mr join public.smyl_role_permissions rp on rp.tenant_id = mr.tenant_id and rp.role_id = mr.role_id and rp.permission_key = 'branches.all' where mr.tenant_id = cu.tenant_id and mr.user_id = cu.id)) as ve_todas
from public.camila_usuarios cu
left join public.smyl_member_branches mb on mb.tenant_id = cu.tenant_id and mb.user_id = cu.id
left join public.smyl_branches b on b.tenant_id = mb.tenant_id and b.id = mb.branch_id
where cu.activo
group by cu.id, cu.nombre, cu.tenant_id, cu.rol
order by ve_todas desc, persona;
