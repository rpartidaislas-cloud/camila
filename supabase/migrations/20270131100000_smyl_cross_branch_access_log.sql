-- SMYL · Sucursales · Fase 5B-1: registro de accesos entre sucursales.
--
-- Cuando alguien abre la ficha de un paciente (perfil o chat) que está registrado en una sucursal a la que esa persona NO
-- pertenece (le llegó por una cita, un compartido o el equipo tratante), queda una fila: quién, qué paciente, de qué sucursal
-- y desde dónde. Lo lee solo el perfil «Todas las sucursales».
--
-- LÍMITE HONESTO: es un registro de uso de la aplicación, no un control de acceso. Lo escribe la pantalla al abrir la ficha;
-- una lectura directa por la API no pasa por aquí. Lo que impide el acceso son los candados de sucursal (Fases 1 a 4).
-- No cambia permisos ni lo que cada quien puede ver. Aditiva e idempotente. El acceso se evalúa con el dominio «patients»
-- aunque se abra desde el chat, y la anti-repetición de una hora no distingue ficha de chat (queda el primero).

begin;

create table if not exists public.smyl_patient_access_log (
  id bigserial primary key,
  tenant_id uuid not null,
  patient_id uuid not null,
  home_branch uuid,
  actor_id uuid not null,
  via text not null check (via in ('ficha', 'chat')),
  accessed_at timestamptz not null default now()
);
create index if not exists smyl_patient_access_log_tenant_idx on public.smyl_patient_access_log (tenant_id, accessed_at desc);
create index if not exists smyl_patient_access_log_patient_idx on public.smyl_patient_access_log (tenant_id, patient_id, actor_id, accessed_at desc);
alter table public.smyl_patient_access_log enable row level security;
drop policy if exists smyl_patient_access_log_read on public.smyl_patient_access_log;
create policy smyl_patient_access_log_read on public.smyl_patient_access_log for select to authenticated
  using (public.smyl_is_global_actor(tenant_id));
revoke all on public.smyl_patient_access_log from public, anon, authenticated;
grant select on public.smyl_patient_access_log to authenticated;

-- La pantalla la llama al abrir una ficha. Nunca lanza error por un caso normal: devuelve si registró o no.
-- Registra solo si el paciente tiene sucursal, el actor puede acceder a él, NO es global y NO pertenece a esa sucursal
-- (ni por su persona ni por su perfil profesional), y no hay otro registro suyo del mismo paciente en la última hora.
create or replace function public.smyl_log_patient_access(p_patient_id uuid, p_via text)
returns boolean
language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_tenant uuid := public.smyl_current_tenant(); v_home uuid;
begin
  if p_via is null or p_via not in ('ficha', 'chat') then
    raise exception using errcode='22023', message='Origen de acceso no válido.';
  end if;
  if v_tenant is null or auth.uid() is null then return false; end if;
  select p.branch_id into v_home from public.camila_pacientes p where p.tenant_id = v_tenant and p.id = p_patient_id;
  if v_home is null then return false; end if;
  if public.smyl_is_global_actor(v_tenant) then return false; end if;
  if not public.smyl_can_access_patient(v_tenant, p_patient_id, 'patients') then return false; end if;
  if exists (select 1 from public.smyl_my_branch_ids(v_tenant) b(id) where b.id = v_home) then return false; end if;
  perform pg_advisory_xact_lock(hashtext(auth.uid()::text || p_patient_id::text));
  if exists (select 1 from public.smyl_patient_access_log l
              where l.tenant_id = v_tenant and l.patient_id = p_patient_id and l.actor_id = auth.uid()
                and l.accessed_at > now() - interval '1 hour') then return false; end if;
  insert into public.smyl_patient_access_log (tenant_id, patient_id, home_branch, actor_id, via)
  values (v_tenant, p_patient_id, v_home, auth.uid(), p_via);
  return true;
end $$;

-- Reporte para el perfil global con permiso de pacientes (devuelve nombres de pacientes y de personas; más recientes primero).
create or replace function public.smyl_cross_branch_access_report(p_days integer default 30, p_limit integer default 200)
returns table (accessed_at timestamptz, actor_id uuid, actor_name text, patient_id uuid, patient_name text,
               home_branch_id uuid, home_branch_name text, via text)
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare v_tenant uuid := public.smyl_current_tenant();
begin
  if v_tenant is null or not public.smyl_is_global_actor(v_tenant) or not public.smyl_has_permission(v_tenant, 'patients.read') then
    raise exception using errcode='42501', message='Solo el perfil «Todas las sucursales» con permiso de pacientes puede ver los accesos entre sucursales.';
  end if;
  return query
  select l.accessed_at, l.actor_id, coalesce(nullif(btrim(u.nombre), ''), u.email, 'Persona'),
         l.patient_id, nullif(btrim(coalesce(p.nombre, '') || ' ' || coalesce(p.apellido, '')), ''),
         l.home_branch, b.name, l.via
  from public.smyl_patient_access_log l
  left join public.camila_usuarios u on u.id = l.actor_id and u.tenant_id = l.tenant_id
  left join public.camila_pacientes p on p.id = l.patient_id and p.tenant_id = l.tenant_id
  left join public.smyl_branches b on b.id = l.home_branch and b.tenant_id = l.tenant_id
  where l.tenant_id = v_tenant and l.accessed_at > now() - make_interval(days => greatest(least(coalesce(p_days, 30), 365), 1))
  order by l.accessed_at desc
  limit greatest(least(coalesce(p_limit, 200), 1000), 1);
end $$;

revoke all on function public.smyl_log_patient_access(uuid, text), public.smyl_cross_branch_access_report(integer, integer) from public, anon;
grant execute on function public.smyl_log_patient_access(uuid, text), public.smyl_cross_branch_access_report(integer, integer) to authenticated;

commit;
