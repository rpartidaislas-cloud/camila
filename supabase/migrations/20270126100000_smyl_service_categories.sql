-- SMYL · Categorías de servicios propias de cada clínica.
-- Las 14 categorías de siempre (Valoración y diagnóstico, Prevención y limpieza…) viven en el cliente como valores por omisión.
-- Esta tabla guarda solo CAMBIOS y ADICIONES por clínica: renombrar, reordenar u ocultar una de las 14 = una fila con su clave;
-- una categoría propia = una fila con clave «c_…». Sin siembra ni backfill: ningún servicio existente cambia de categoría.
-- Aditiva e idempotente. Mismos permisos que smyl_services (lectura: schedule.read / settings.manage / catalog.manage; escritura:
-- settings.manage / catalog.manage, con alcance a la clínica del usuario). Mover un servicio sigue siendo un update de
-- smyl_services.category con su política vigente (smyl_services_manage).
-- Reglas en el servidor: la clave y la clínica no cambian; no se borra una categoría de las 14 de siempre (solo se renombra u oculta);
-- no se borra una categoría que algún servicio de la clínica (activo o no) todavía use.
begin;

create table if not exists public.smyl_service_categories (
  tenant_id uuid not null references public.camila_tenants(id) on delete cascade,
  key text not null check (char_length(key) between 2 and 50 and key ~ '^[a-z0-9_]+$'),
  name text not null check (char_length(name) between 1 and 60 and name = btrim(name)),
  sort_order integer not null default 0,
  hidden boolean not null default false,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, key)
);

comment on table public.smyl_service_categories is 'Cambios y adiciones de categorías de servicios por clínica. Las 14 de siempre existen implícitas en el cliente; una fila con su clave las renombra, reordena u oculta.';
comment on column public.smyl_service_categories.key is 'Clave de smyl_services.category. Las 14 de siempre usan su clave; las propias usan «c_» + texto corto.';

create or replace function public.smyl_service_category_defaults()
returns text[] language sql immutable set search_path = pg_catalog as $$
  select array['diagnostic','preventive','restorative','endodontic','periodontic','surgery','prosthodontic','aesthetic','orthodontic','implantology','pediatric','emergency','imaging','other']::text[]
$$;

create or replace function public.smyl_service_categories_guard()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if tg_op = 'DELETE' then
    -- Solo un borrado en cascada de la clínica completa (la clínica ya no existe) se salta estas reglas; otro trigger no puede usarlo.
    if pg_trigger_depth() > 1 and not exists (select 1 from public.camila_tenants t where t.id = old.tenant_id) then return old; end if;
    if old.key = any (public.smyl_service_category_defaults()) then
      raise exception 'Las categorías de siempre no se borran: renómbrala u ocúltala.' using errcode = '23514';
    end if;
    if exists (select 1 from public.smyl_services s where s.tenant_id = old.tenant_id and s.category = old.key) then
      raise exception 'Esta categoría todavía tiene servicios: muévelos a otra antes de borrarla.' using errcode = '23503';
    end if;
    return old;
  end if;
  new.name := btrim(new.name);
  if tg_op = 'INSERT' then
    new.created_by := auth.uid(); new.created_at := now(); new.updated_at := now();
  end if;
  if tg_op = 'UPDATE' then
    if new.key is distinct from old.key or new.tenant_id is distinct from old.tenant_id then
      raise exception 'La clave y la clínica de una categoría no cambian.' using errcode = '23514';
    end if;
    new.created_at := old.created_at; new.created_by := old.created_by;
    new.updated_at := now();
  end if;
  return new;
end $$;

drop trigger if exists smyl_service_categories_guard_biu on public.smyl_service_categories;
create trigger smyl_service_categories_guard_biu before insert or update on public.smyl_service_categories
  for each row execute function public.smyl_service_categories_guard();
drop trigger if exists smyl_service_categories_guard_bd on public.smyl_service_categories;
create trigger smyl_service_categories_guard_bd before delete on public.smyl_service_categories
  for each row execute function public.smyl_service_categories_guard();

revoke all on function public.smyl_service_categories_guard() from public, anon, authenticated;
grant execute on function public.smyl_service_category_defaults() to authenticated;

alter table public.smyl_service_categories enable row level security;

drop policy if exists smyl_service_categories_read on public.smyl_service_categories;
create policy smyl_service_categories_read on public.smyl_service_categories for select to authenticated
  using (
    public.smyl_has_permission(tenant_id, 'schedule.read')
    or public.smyl_has_permission(tenant_id, 'settings.manage')
    or public.smyl_has_permission(tenant_id, 'catalog.manage')
  );
drop policy if exists smyl_service_categories_manage on public.smyl_service_categories;
create policy smyl_service_categories_manage on public.smyl_service_categories for all to authenticated
  using (
    public.smyl_has_permission(tenant_id, 'settings.manage')
    or public.smyl_has_permission(tenant_id, 'catalog.manage')
  )
  with check (
    tenant_id = public.smyl_current_tenant()
    and (
      public.smyl_has_permission(tenant_id, 'settings.manage')
      or public.smyl_has_permission(tenant_id, 'catalog.manage')
    )
  );

revoke all on table public.smyl_service_categories from anon;
grant select, insert, update, delete on public.smyl_service_categories to authenticated;

commit;
