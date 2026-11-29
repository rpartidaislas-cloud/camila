-- Plantillas de tratamiento: edición concurrente y retiro reversible.
--
-- Una plantilla aplicada a un paciente ya se convierte en una copia del plan con
-- snapshots de sus servicios. Esta migración protege la plantilla reutilizable:
-- evita que dos usuarios se sobrescriban y permite retirarla sin destruir su
-- historial ni los registros de auditoría.

alter table public.smyl_plan_templates
  add column if not exists revision integer not null default 1,
  add column if not exists archived_at timestamptz;

alter table public.smyl_plan_templates
  drop constraint if exists smyl_plan_templates_revision_check;
alter table public.smyl_plan_templates
  add constraint smyl_plan_templates_revision_check check (revision >= 1);

create index if not exists smyl_plan_templates_active_idx
  on public.smyl_plan_templates (tenant_id, updated_at desc)
  where archived_at is null;

-- El nombre debe ser único entre las plantillas activas. Una plantilla retirada
-- no impide crear una nueva versión con el mismo nombre.
drop index if exists public.smyl_plan_templates_name_idx;
create unique index smyl_plan_templates_name_idx
  on public.smyl_plan_templates (tenant_id, lower(btrim(name)))
  where archived_at is null;

-- Se reemplaza la firma anterior. El quinto argumento es opcional para que los
-- flujos existentes de «Guardar como plantilla» sigan funcionando.
drop function if exists public.smyl_plan_template_save(uuid, text, text, jsonb);
create or replace function public.smyl_plan_template_save(
  p_id uuid,
  p_name text,
  p_description text,
  p_steps jsonb,
  p_expected_revision integer default null
)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_tenant uuid := public.smyl_current_tenant(); v_manage boolean; v_create boolean;
  v_row public.smyl_plan_templates; v_step jsonb; v_clean jsonb := '[]'::jsonb; v_teeth jsonb; v_tooth text;
begin
  if auth.uid() is null or v_tenant is null then
    raise exception using errcode = '42501', message = 'Inicia sesión para guardar plantillas.';
  end if;
  v_manage := public.smyl_has_permission(v_tenant, 'catalog.manage');
  v_create := v_manage or public.smyl_has_permission(v_tenant, 'clinical.write');
  if not v_create then
    raise exception using errcode = '42501', message = 'Tu rol no puede crear plantillas.';
  end if;
  if p_id is null or p_name is null or char_length(btrim(p_name)) not between 2 and 80
     or char_length(coalesce(p_description, '')) > 240 then
    raise exception using errcode = '22023', message = 'Ponle un nombre de 2 a 80 letras a la plantilla.';
  end if;
  if p_steps is null or jsonb_typeof(p_steps) <> 'array' or jsonb_array_length(p_steps) not between 1 and 20 then
    raise exception using errcode = '22023', message = 'Una plantilla lleva de 1 a 20 servicios.';
  end if;
  for v_step in select value from jsonb_array_elements(p_steps) loop
    if jsonb_typeof(v_step) <> 'object' or coalesce(v_step->>'service_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception using errcode = '22023', message = 'Un paso de la plantilla no es válido.';
    end if;
    if not exists (select 1 from public.smyl_services s where s.tenant_id = v_tenant and s.id = (v_step->>'service_id')::uuid and s.active) then
      raise exception using errcode = '23503', message = 'Un servicio de la plantilla ya no está activo en tu catálogo.';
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

  select * into v_row from public.smyl_plan_templates where id = p_id for update;
  if found then
    if v_row.tenant_id <> v_tenant then
      raise exception using errcode = '42501', message = 'Esa plantilla no existe en tu clínica.';
    end if;
    if not v_manage and v_row.created_by <> auth.uid() then
      raise exception using errcode = '42501', message = 'Solo quien creó la plantilla o quien administra el catálogo puede editarla.';
    end if;
    if p_expected_revision is not null and v_row.revision <> p_expected_revision then
      raise exception using errcode = '40001', message = 'Otra persona actualizó esta plantilla. Ciérrala y vuelve a abrirla para conservar los cambios más recientes.';
    end if;
    update public.smyl_plan_templates
       set name = btrim(p_name), description = btrim(coalesce(p_description, '')), steps = v_clean,
           revision = revision + 1, updated_by = auth.uid()
     where id = p_id returning * into v_row;
  else
    insert into public.smyl_plan_templates (id, tenant_id, name, description, steps, created_by, updated_by)
    values (p_id, v_tenant, btrim(p_name), btrim(coalesce(p_description, '')), v_clean, auth.uid(), auth.uid())
    returning * into v_row;
  end if;
  return jsonb_build_object('id', v_row.id, 'name', v_row.name, 'description', v_row.description, 'steps', v_row.steps,
    'mine', v_row.created_by = auth.uid(), 'can_edit', true, 'updated_at', v_row.updated_at,
    'revision', v_row.revision, 'archived_at', v_row.archived_at);
exception when unique_violation then
  raise exception using errcode = '23505', message = 'Ya tienes una plantilla con ese nombre. Cámbiaselo o edita la que ya existe.';
end $$;

create or replace function public.smyl_plan_template_archive(p_id uuid, p_archived boolean default true)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_tenant uuid := public.smyl_current_tenant(); v_manage boolean; v_create boolean; v_row public.smyl_plan_templates;
begin
  if auth.uid() is null or v_tenant is null then
    raise exception using errcode = '42501', message = 'Inicia sesión para actualizar plantillas.';
  end if;
  v_manage := public.smyl_has_permission(v_tenant, 'catalog.manage');
  v_create := v_manage or public.smyl_has_permission(v_tenant, 'clinical.write');
  select * into v_row from public.smyl_plan_templates where id = p_id and tenant_id = v_tenant for update;
  if not found then raise exception using errcode = 'P0002', message = 'La plantilla ya no existe.'; end if;
  if not v_manage and not (v_create and v_row.created_by = auth.uid()) then
    raise exception using errcode = '42501', message = 'Tu rol no puede retirar esta plantilla.';
  end if;
  update public.smyl_plan_templates
     set archived_at = case when p_archived then now() else null end,
         revision = revision + 1, updated_by = auth.uid()
   where id = p_id returning * into v_row;
  return jsonb_build_object('id', v_row.id, 'archived_at', v_row.archived_at, 'revision', v_row.revision);
exception when unique_violation then
  raise exception using errcode = '23505', message = 'Ya existe una plantilla activa con ese nombre. Edítala o cambia el nombre antes de restaurar esta versión.';
end $$;

-- Los clientes con la versión anterior todavía llaman «delete». Conservamos la
-- firma, pero desde ahora también retira de forma reversible en lugar de borrar.
create or replace function public.smyl_plan_template_delete(p_id uuid)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  perform public.smyl_plan_template_archive(p_id, true);
  return true;
end $$;

-- La lista expone el ciclo de vida y la revisión para que la interfaz pueda
-- filtrar y guardar sin sobrescribir a otra persona.
create or replace function public.smyl_plan_templates_list()
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare v_tenant uuid := public.smyl_current_tenant(); v_manage boolean; v_create boolean;
begin
  if auth.uid() is null or v_tenant is null then
    raise exception using errcode = '42501', message = 'Inicia sesión para consultar las plantillas.';
  end if;
  v_manage := public.smyl_has_permission(v_tenant, 'catalog.manage');
  v_create := v_manage or public.smyl_has_permission(v_tenant, 'clinical.write');
  if not (v_create or public.smyl_has_permission(v_tenant, 'clinical.read')) then
    raise exception using errcode = '42501', message = 'Tu rol no puede consultar las plantillas.';
  end if;
  return jsonb_build_object(
    'can_create', v_create, 'can_manage', v_manage,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'name', t.name, 'description', t.description, 'steps', t.steps,
        'mine', t.created_by = auth.uid(), 'can_edit', v_manage or (v_create and t.created_by = auth.uid()),
        'updated_at', t.updated_at, 'revision', t.revision, 'archived_at', t.archived_at)
        order by (t.archived_at is not null), lower(t.name))
      from public.smyl_plan_templates t where t.tenant_id = v_tenant), '[]'::jsonb));
end $$;

revoke all on function public.smyl_plan_template_save(uuid, text, text, jsonb, integer) from public, anon;
revoke all on function public.smyl_plan_template_archive(uuid, boolean) from public, anon;
grant execute on function public.smyl_plan_template_save(uuid, text, text, jsonb, integer) to authenticated;
grant execute on function public.smyl_plan_template_archive(uuid, boolean) to authenticated;
