-- SMYL · Sucursales · Fase 4 (doctores por sucursal) — REVISIÓN (solo lectura). Pégalo bloque por bloque en el SQL Editor
-- ANTES de aplicar 20270128120000_smyl_doctor_branch_scope.sql. No modifica nada.

-- ── Bloque 1 · Doctores con citas en una sucursal que NO tienen asignada (la verían desaparecer) ───────────────────
-- «Asignada» = su persona está en esa sucursal (Equipo > Personas) o su perfil profesional atiende ahí (Equipo > ficha del doctor).
-- Si sale alguien, asígnale esa sucursal antes de aplicar. Vacío = nadie pierde nada.
select t.nombre as clinica, pr.display_name as profesional, b.name as sucursal, count(*) as citas,
       count(*) filter (where a.starts_at > now() and a.status in ('confirmed','arrived','in_progress')) as citas_futuras
from public.smyl_appointments a
join public.camila_tenants t on t.id = a.tenant_id
join public.smyl_professionals pr on pr.tenant_id = a.tenant_id and pr.id = a.professional_id and pr.user_id is not null
join public.smyl_branches b on b.tenant_id = a.tenant_id and b.id = a.branch_id
where not exists (select 1 from public.smyl_member_branches mb where mb.tenant_id = a.tenant_id and mb.user_id = pr.user_id and mb.branch_id = a.branch_id)
  and not exists (select 1 from public.smyl_professional_branches pb where pb.tenant_id = a.tenant_id and pb.professional_id = pr.id and pb.branch_id = a.branch_id)
group by 1, 2, 3 order by 4 desc;

-- ── Bloque 2 · Doctores con acceso que no tienen NINGUNA sucursal (con alcance propio no verían ninguna cita) ──────
select t.nombre as clinica, pr.display_name as profesional, coalesce(cu.nombre, cu.email) as persona
from public.smyl_professionals pr
join public.camila_tenants t on t.id = pr.tenant_id
join public.camila_usuarios cu on cu.tenant_id = pr.tenant_id and cu.id = pr.user_id and cu.activo
where pr.active
  and not exists (select 1 from public.smyl_member_branches mb where mb.tenant_id = pr.tenant_id and mb.user_id = pr.user_id)
  and not exists (select 1 from public.smyl_professional_branches pb where pb.tenant_id = pr.tenant_id and pb.professional_id = pr.id);

-- ── Bloque 3 · Bloqueos de horario de un profesional (ahora valen en todas las sucursales) ─────────────────────────
select t.nombre as clinica, pr.display_name as profesional, b.name as sucursal, count(*) as bloqueos_vigentes
from public.smyl_schedule_blocks sb
join public.camila_tenants t on t.id = sb.tenant_id
join public.smyl_professionals pr on pr.tenant_id = sb.tenant_id and pr.id = sb.professional_id
join public.smyl_branches b on b.tenant_id = sb.tenant_id and b.id = sb.branch_id
where sb.active and sb.ends_at > now()
group by 1, 2, 3 order by 4 desc;

-- ── Bloque 4 · Asignaciones profesional-sucursal con citas futuras (ya no se podrán quitar hasta reasignarlas) ───────
select t.nombre as clinica, pr.display_name as profesional, b.name as sucursal, count(*) as citas_futuras
from public.smyl_professional_branches pb
join public.camila_tenants t on t.id = pb.tenant_id
join public.smyl_professionals pr on pr.tenant_id = pb.tenant_id and pr.id = pb.professional_id
join public.smyl_branches b on b.tenant_id = pb.tenant_id and b.id = pb.branch_id
join public.smyl_appointments a on a.tenant_id = pb.tenant_id and a.professional_id = pb.professional_id and a.branch_id = pb.branch_id
where (a.starts_at > now() or a.status in ('arrived','in_progress')) and a.status in ('confirmed','arrived','in_progress')
group by 1, 2, 3 order by 4 desc;
