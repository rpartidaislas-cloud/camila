-- SMYL · Sucursales · Fase 5A (pacientes existentes sin sucursal) — REVISIÓN (solo lectura). Pégalo bloque por bloque en
-- el SQL Editor. No modifica nada y se puede correr antes o después de aplicar 20270129100000.

-- ── Bloque 1 · Cuántos pacientes no tienen sucursal, por clínica ─────────────────────────────────────────────────────
-- Con la separación estricta solo los ve el perfil «Todas las sucursales» hasta que se les asigne una.
select t.nombre as clinica,
       count(*) filter (where p.branch_id is null) as sin_sucursal,
       count(*) as pacientes_total,
       (select count(*) from public.smyl_branches b where b.tenant_id = t.id and b.active) as sucursales_activas
from public.camila_pacientes p
join public.camila_tenants t on t.id = p.tenant_id
group by t.id, t.nombre
order by sin_sucursal desc;

-- ── Bloque 2 · De los que no tienen sucursal, con qué evidencia podrían asignarse ────────────────────────────────────
-- unica_sucursal: la clínica solo tiene una sucursal activa. citas: todas sus citas atendidas (completada, con llegada o en
-- curso) están en una misma sucursal activa. ultima_cita: las tiene en varias (se propone la más reciente; requiere revisión).
-- sin_evidencia: sin citas atendidas en una sucursal activa (hay que asignarlo a mano).
with orphan as (
  select p.id, p.tenant_id from public.camila_pacientes p where p.branch_id is null
), per_branch as (
  select a.tenant_id, a.patient_id, a.branch_id from public.smyl_appointments a
  join orphan o on o.id = a.patient_id and o.tenant_id = a.tenant_id
  join public.smyl_branches br on br.tenant_id = a.tenant_id and br.id = a.branch_id and br.active
  where a.status in ('completed', 'arrived', 'in_progress')
  group by 1, 2, 3
), summary as (
  select tenant_id, patient_id, count(*) as sucursales from per_branch group by 1, 2
), active as (
  select tenant_id, count(*) as n from public.smyl_branches where active group by 1
)
select t.nombre as clinica,
       case when coalesce(ac.n, 0) = 1 then 'unica_sucursal'
            when s.patient_id is null then 'sin_evidencia'
            when s.sucursales = 1 then 'citas' else 'ultima_cita' end as evidencia,
       count(*) as pacientes
from orphan o
join public.camila_tenants t on t.id = o.tenant_id
left join active ac on ac.tenant_id = o.tenant_id
left join summary s on s.patient_id = o.id and s.tenant_id = o.tenant_id
group by 1, 2 order by 1, 3 desc;

-- ── Bloque 3 · Quién ve hoy a los pacientes sin sucursal (perfil «Todas las sucursales», la cuenta titular y quien tiene rol dueño) ──
select t.nombre as clinica, coalesce(cu.nombre, cu.email) as persona, r.name as perfil
from public.smyl_role_permissions rp
join public.smyl_roles r on r.tenant_id = rp.tenant_id and r.id = rp.role_id and r.active
join public.smyl_member_roles mr on mr.tenant_id = rp.tenant_id and mr.role_id = rp.role_id
join public.camila_usuarios cu on cu.tenant_id = mr.tenant_id and cu.id = mr.user_id and cu.activo
join public.camila_tenants t on t.id = rp.tenant_id
where rp.permission_key = 'branches.all'
union
select t.nombre, coalesce(cu.nombre, cu.email), 'dueño'
from public.camila_usuarios cu join public.camila_tenants t on t.id = cu.tenant_id
where cu.activo and cu.rol = 'dueño'
order by 1, 2;
