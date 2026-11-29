-- Planes tipo de la clínica: secuencias de servicios del catálogo que se agregan al plan de un paciente con un toque.
--
-- Cada paso es {service_id, teeth[]}; el orden del arreglo es el orden del plan. El precio NO se guarda: siempre sale del
-- catálogo vigente (y de la sucursal), así un cambio de tarifa se refleja en los planes sin tocarlos.
--
-- Permisos (los decide la base de datos, no la pantalla):
--   · leer:   clinical.read, clinical.write o catalog.manage.
--   · crear:  clinical.write o catalog.manage.
--   · editar y borrar: catalog.manage cualquiera; quien solo tiene clinical.write, únicamente los que creó.
-- La tabla no tiene políticas para clientes: todo pasa por las funciones de abajo (security definer).

create table if not exists public.smyl_plan_templates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.camila_tenants(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 80),
  description text not null default '' check (char_length(description) <= 240),
  steps jsonb not null check (jsonb_typeof(steps) = 'array' and jsonb_array_length(steps) between 1 and 20),
  created_by uuid not null references auth.users(id),
  updated_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id)
);
create unique index if not exists smyl_plan_templates_name_idx on public.smyl_plan_templates (tenant_id, lower(btrim(name)));

alter table public.smyl_plan_templates enable row level security;
revoke all on public.smyl_plan_templates from public, anon, authenticated;

drop trigger if exists smyl_plan_templates_touch on public.smyl_plan_templates;
create trigger smyl_plan_templates_touch before update on public.smyl_plan_templates
  for each row execute function public.smyl_touch_updated_at();
drop trigger if exists smyl_plan_templates_audit on public.smyl_plan_templates;
create trigger smyl_plan_templates_audit after insert or update or delete on public.smyl_plan_templates
  for each row execute function public.smyl_audit_row();

comment on table public.smyl_plan_templates is
  'Planes tipo de la clínica (pasos = servicios del catálogo, en orden). Solo se accede por smyl_plan_template_* (security definer).';

-- Lista: planes de la clínica y qué puede hacer quien consulta.
create or replace function public.smyl_plan_templates_list()
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare v_tenant uuid := public.smyl_current_tenant(); v_manage boolean; v_create boolean;
begin
  if auth.uid() is null or v_tenant is null then
    raise exception using errcode = '42501', message = 'Inicia sesión para consultar los planes.';
  end if;
  v_manage := public.smyl_has_permission(v_tenant, 'catalog.manage');
  v_create := v_manage or public.smyl_has_permission(v_tenant, 'clinical.write');
  if not (v_create or public.smyl_has_permission(v_tenant, 'clinical.read')) then
    raise exception using errcode = '42501', message = 'Tu rol no puede consultar los planes.';
  end if;
  return jsonb_build_object(
    'can_create', v_create, 'can_manage', v_manage,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'name', t.name, 'description', t.description, 'steps', t.steps,
        'mine', t.created_by = auth.uid(), 'can_edit', v_manage or (v_create and t.created_by = auth.uid()),
        'updated_at', t.updated_at) order by lower(t.name))
      from public.smyl_plan_templates t where t.tenant_id = v_tenant), '[]'::jsonb));
end $$;

-- Crear o editar. p_id lo genera quien llama (idempotente: reintentar no duplica).
create or replace function public.smyl_plan_template_save(p_id uuid, p_name text, p_description text, p_steps jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_tenant uuid := public.smyl_current_tenant(); v_manage boolean; v_create boolean;
  v_row public.smyl_plan_templates; v_step jsonb; v_clean jsonb := '[]'::jsonb; v_teeth jsonb; v_tooth text;
begin
  if auth.uid() is null or v_tenant is null then
    raise exception using errcode = '42501', message = 'Inicia sesión para guardar planes.';
  end if;
  v_manage := public.smyl_has_permission(v_tenant, 'catalog.manage');
  v_create := v_manage or public.smyl_has_permission(v_tenant, 'clinical.write');
  if not v_create then
    raise exception using errcode = '42501', message = 'Tu rol no puede crear planes.';
  end if;
  if p_id is null or p_name is null or char_length(btrim(p_name)) not between 2 and 80
     or char_length(coalesce(p_description, '')) > 240 then
    raise exception using errcode = '22023', message = 'Ponle un nombre de 2 a 80 letras al plan.';
  end if;
  if p_steps is null or jsonb_typeof(p_steps) <> 'array' or jsonb_array_length(p_steps) not between 1 and 20 then
    raise exception using errcode = '22023', message = 'Un plan lleva de 1 a 20 servicios.';
  end if;
  for v_step in select value from jsonb_array_elements(p_steps) loop
    if jsonb_typeof(v_step) <> 'object' or coalesce(v_step->>'service_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception using errcode = '22023', message = 'Un paso del plan no es válido.';
    end if;
    if not exists (select 1 from public.smyl_services s where s.tenant_id = v_tenant and s.id = (v_step->>'service_id')::uuid and s.active) then
      raise exception using errcode = '23503', message = 'Un servicio del plan ya no está activo en tu catálogo.';
    end if;
    v_teeth := coalesce(v_step->'teeth', '[]'::jsonb);
    if jsonb_typeof(v_teeth) <> 'array' or jsonb_array_length(v_teeth) > 32 then
      raise exception using errcode = '22023', message = 'Las piezas de un paso no son válidas.';
    end if;
    for v_tooth in select jsonb_array_elements_text(v_teeth) loop
      if v_tooth !~ '^([1-4][1-8]|[5-8][1-5])$' then
        raise exception using errcode = '22023', message = 'Una pieza dental no es válida.';
      end if;
    end loop;
    v_clean := v_clean || jsonb_build_array(jsonb_build_object('service_id', v_step->>'service_id', 'teeth', v_teeth));
  end loop;

  select * into v_row from public.smyl_plan_templates where id = p_id;
  if found then
    if v_row.tenant_id <> v_tenant then
      raise exception using errcode = '42501', message = 'Ese plan no existe en tu clínica.';
    end if;
    if not v_manage and v_row.created_by <> auth.uid() then
      raise exception using errcode = '42501', message = 'Solo quien creó el plan o quien administra el catálogo puede editarlo.';
    end if;
    update public.smyl_plan_templates
       set name = btrim(p_name), description = btrim(coalesce(p_description, '')), steps = v_clean, updated_by = auth.uid()
     where id = p_id returning * into v_row;
  else
    insert into public.smyl_plan_templates (id, tenant_id, name, description, steps, created_by, updated_by)
    values (p_id, v_tenant, btrim(p_name), btrim(coalesce(p_description, '')), v_clean, auth.uid(), auth.uid())
    returning * into v_row;
  end if;
  return jsonb_build_object('id', v_row.id, 'name', v_row.name, 'description', v_row.description, 'steps', v_row.steps,
    'mine', v_row.created_by = auth.uid(), 'can_edit', true, 'updated_at', v_row.updated_at);
exception when unique_violation then
  raise exception using errcode = '23505', message = 'Ya tienes un plan con ese nombre. Cámbiaselo o edita el que ya existe.';
end $$;

create or replace function public.smyl_plan_template_delete(p_id uuid)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_tenant uuid := public.smyl_current_tenant(); v_manage boolean; v_row public.smyl_plan_templates;
begin
  if auth.uid() is null or v_tenant is null then
    raise exception using errcode = '42501', message = 'Inicia sesión para borrar planes.';
  end if;
  v_manage := public.smyl_has_permission(v_tenant, 'catalog.manage');
  select * into v_row from public.smyl_plan_templates where id = p_id and tenant_id = v_tenant;
  if not found then return false; end if;
  if not v_manage and not (public.smyl_has_permission(v_tenant, 'clinical.write') and v_row.created_by = auth.uid()) then
    raise exception using errcode = '42501', message = 'Solo quien creó el plan o quien administra el catálogo puede borrarlo.';
  end if;
  delete from public.smyl_plan_templates where id = p_id and tenant_id = v_tenant;
  return true;
end $$;

revoke all on function public.smyl_plan_templates_list() from public, anon;
revoke all on function public.smyl_plan_template_save(uuid, text, text, jsonb) from public, anon;
revoke all on function public.smyl_plan_template_delete(uuid) from public, anon;
grant execute on function public.smyl_plan_templates_list() to authenticated;
grant execute on function public.smyl_plan_template_save(uuid, text, text, jsonb) to authenticated;
grant execute on function public.smyl_plan_template_delete(uuid) to authenticated;
