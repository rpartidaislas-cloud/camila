-- SMYL · Sucursales Fase 1 — REVISIÓN ANTES DE APLICAR (solo lectura; no cambia nada).
-- Pega y ejecuta cada bloque por separado y revisa los resultados ANTES de aplicar 20261214100000.

-- 1) Personas que dejarán de ver todas las sucursales: tienen un rol con alcance «Toda la clínica»
--    pero NO tienen el permiso «Todas las sucursales» (branches.all) y no son el dueño de la cuenta.
select u.tenant_id, coalesce(u.nombre, u.email) as persona, r.name as rol,
       string_agg(distinct s.domain, ', ' order by s.domain) as areas_con_toda_la_clinica,
       (select count(*) from public.smyl_member_branches mb where mb.tenant_id = u.tenant_id and mb.user_id = u.id) as sucursales_asignadas
from public.camila_usuarios u
join public.smyl_member_roles mr on mr.tenant_id = u.tenant_id and mr.user_id = u.id
join public.smyl_roles r on r.tenant_id = mr.tenant_id and r.id = mr.role_id and r.active
join public.smyl_role_scopes s on s.tenant_id = r.tenant_id and s.role_id = r.id and s.scope = 'clinic'
where u.activo and u.rol <> 'dueño'
  and not exists (select 1 from public.smyl_role_permissions rp where rp.tenant_id = r.tenant_id and rp.role_id = r.id and rp.permission_key = 'branches.all')
group by u.tenant_id, u.nombre, u.email, u.id, r.name
order by u.tenant_id, persona;

-- 2) ALERTA: personas de ese grupo SIN ninguna sucursal asignada. Tras aplicar no verían nada.
--    Si aparece alguien aquí, asígnale su sucursal en Configuración → Equipo antes de aplicar.
select u.tenant_id, coalesce(u.nombre, u.email) as persona
from public.camila_usuarios u
where u.activo and u.rol <> 'dueño'
  and not exists (select 1 from public.smyl_member_branches mb where mb.tenant_id = u.tenant_id and mb.user_id = u.id)
  and not exists (select 1 from public.smyl_member_roles mr join public.smyl_role_permissions rp on rp.tenant_id = mr.tenant_id and rp.role_id = mr.role_id
                  where mr.tenant_id = u.tenant_id and mr.user_id = u.id and rp.permission_key = 'branches.all')
order by u.tenant_id, persona;

-- 3) Pacientes sin sucursal y sin ninguna cita: quedarán visibles solo para quien tenga «Todas las sucursales»
--    hasta que se les asigne sucursal (Fase 5).
select p.tenant_id, count(*) as pacientes_sin_sucursal_ni_citas
from public.camila_pacientes p
where p.branch_id is null
  and not exists (select 1 from public.smyl_appointments a where a.tenant_id = p.tenant_id and a.patient_id = p.id)
group by p.tenant_id;

-- 4) Pacientes sin sucursal que SÍ tienen citas (seguirán visibles en las sucursales donde tuvieron cita).
select p.tenant_id, count(*) as pacientes_sin_sucursal_con_citas
from public.camila_pacientes p
where p.branch_id is null
  and exists (select 1 from public.smyl_appointments a where a.tenant_id = p.tenant_id and a.patient_id = p.id)
group by p.tenant_id;

-- 5) Quién tiene hoy «Todas las sucursales» (el dueño siempre lo tiene).
select r.tenant_id, r.name as rol, count(distinct mr.user_id) as personas
from public.smyl_roles r
join public.smyl_role_permissions rp on rp.tenant_id = r.tenant_id and rp.role_id = r.id and rp.permission_key = 'branches.all'
left join public.smyl_member_roles mr on mr.tenant_id = r.tenant_id and mr.role_id = r.id
group by r.tenant_id, r.name order by r.tenant_id, r.name;
