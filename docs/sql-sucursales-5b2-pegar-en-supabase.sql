
begin;

alter table public.camila_casos add column if not exists paciente_id uuid;
alter table public.camila_casos add column if not exists user_id uuid;
alter table public.camila_casos add column if not exists es_prospecto boolean not null default false;

do $$
begin
  if (select data_type from information_schema.columns where table_schema = 'public' and table_name = 'camila_casos' and column_name = 'paciente_id') <> 'uuid'
     or (select data_type from information_schema.columns where table_schema = 'public' and table_name = 'camila_casos' and column_name = 'user_id') <> 'uuid' then
    raise exception 'camila_casos.paciente_id y user_id deben ser uuid. Revisa el esquema antes de aplicar.';
  end if;
end $$;

create index if not exists camila_lana_handoffs_case_idx on public.camila_lana_handoffs (tenant_id, case_id, created_at desc);

create or replace function public.smyl_case_visible(p_tenant uuid, p_case uuid, p_paciente uuid, p_user uuid)
returns boolean
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare v_patient uuid := p_paciente;
begin
  if p_tenant is null or p_tenant is distinct from public.smyl_current_tenant() then return false; end if;
  if public.smyl_is_global_actor(p_tenant) then return true; end if;
  if v_patient is null and p_case is not null then
    select h.patient_id into v_patient from public.camila_lana_handoffs h
     where h.tenant_id = p_tenant and h.case_id = p_case order by h.created_at desc limit 1;
  end if;
  if v_patient is not null then return public.smyl_can_access_patient(p_tenant, v_patient, 'clinical'); end if;
  return p_user is null or p_user = auth.uid();
end $$;
revoke all on function public.smyl_case_visible(uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.smyl_case_visible(uuid, uuid, uuid, uuid) to authenticated;

create or replace function public.smyl_actor_case_visible_explicit(p_actor uuid, p_tenant uuid, p_case uuid, p_paciente uuid, p_user uuid)
returns boolean
language plpgsql stable security definer set search_path = pg_catalog, public as $$
declare v_patient uuid := p_paciente;
begin
  if p_actor is null or p_tenant is null then return false; end if;
  if public.smyl_actor_is_global_explicit(p_actor, p_tenant) then return true; end if;
  if v_patient is null and p_case is not null then
    select h.patient_id into v_patient from public.camila_lana_handoffs h
     where h.tenant_id = p_tenant and h.case_id = p_case order by h.created_at desc limit 1;
  end if;
  if v_patient is not null then return public.smyl_actor_can_access_patient_explicit(p_actor, p_tenant, v_patient, 'clinical'); end if;
  return p_user is null or p_user = p_actor;
end $$;
revoke all on function public.smyl_actor_case_visible_explicit(uuid, uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.smyl_actor_case_visible_explicit(uuid, uuid, uuid, uuid, uuid) to service_role;

create or replace function public.smyl_camila_casos_guard()
returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if auth.uid() is null or auth.role() = 'service_role' then return new; end if;
  if tg_op = 'INSERT' then
    new.user_id := auth.uid();
    new.es_prospecto := false;
    return new;
  end if;
  if public.smyl_is_global_actor(public.camila_uuid_seguro(old.tenant_id)) then return new; end if;
  if old.paciente_id is not null and new.paciente_id is null then
    raise exception using errcode = '42501', message = 'No se puede quitar el paciente de un caso.';
  end if;
  if coalesce(new.es_prospecto, false) and not coalesce(old.es_prospecto, false) then
    raise exception using errcode = '42501', message = 'Solo el servicio marca un caso como prospecto.';
  end if;
  new.user_id := old.user_id;
  return new;
end $$;
revoke all on function public.smyl_camila_casos_guard() from public, anon, authenticated;
drop trigger if exists smyl_camila_casos_guard on public.camila_casos;
create trigger smyl_camila_casos_guard before insert or update on public.camila_casos
  for each row execute function public.smyl_camila_casos_guard();

drop policy if exists camila_casos_scope_read on public.camila_casos;
create policy camila_casos_scope_read on public.camila_casos as restrictive for select to authenticated
  using (public.smyl_case_visible(public.camila_uuid_seguro(tenant_id), id, paciente_id, user_id));

drop policy if exists camila_casos_scope_update on public.camila_casos;
create policy camila_casos_scope_update on public.camila_casos as restrictive for update to authenticated
  using (public.smyl_case_visible(public.camila_uuid_seguro(tenant_id), id, paciente_id, user_id))
  with check (public.smyl_case_visible(public.camila_uuid_seguro(tenant_id), id, paciente_id, user_id));

drop policy if exists camila_casos_scope_insert on public.camila_casos;
create policy camila_casos_scope_insert on public.camila_casos as restrictive for insert to authenticated
  with check (public.smyl_case_visible(public.camila_uuid_seguro(tenant_id), id, paciente_id, user_id));

create or replace function public.smyl_file_uploaded_by_me(p_bucket text, p_path text)
returns boolean language sql stable security definer set search_path = pg_catalog, public as $$
  select auth.uid() is not null and exists (
    select 1 from public.smyl_file_security s where s.bucket_id = p_bucket and s.object_path = p_path and s.uploaded_by = auth.uid())
$$;
revoke all on function public.smyl_file_uploaded_by_me(text, text) from public, anon;
grant execute on function public.smyl_file_uploaded_by_me(text, text) to authenticated;

create or replace function public.smyl_proposal_photo_path_allowed(p_name text)
returns boolean language plpgsql stable security invoker set search_path = pg_catalog, public as $$
declare v_parts text[]; v_tenant uuid; v_proposal uuid;
begin
  v_parts := string_to_array(p_name, '/');
  if array_length(v_parts, 1) is null or array_length(v_parts, 1) < 3
     or v_parts[1] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or v_parts[2] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
  v_tenant := v_parts[1]::uuid; v_proposal := v_parts[2]::uuid;
  return v_tenant = public.smyl_current_tenant()
    and (exists (select 1 from public.smyl_proposals p where p.tenant_id = v_tenant and p.id = v_proposal)
         or public.smyl_file_uploaded_by_me('smyl-proposal-photos', p_name));
end $$;
revoke all on function public.smyl_proposal_photo_path_allowed(text) from public, anon;
grant execute on function public.smyl_proposal_photo_path_allowed(text) to authenticated;

drop policy if exists proposal_photos_permission_read on storage.objects;
create policy proposal_photos_permission_read on storage.objects for select to authenticated
  using (bucket_id = 'smyl-proposal-photos'
    and (storage.foldername(name))[1] = public.smyl_current_tenant()::text
    and public.smyl_has_permission(public.smyl_current_tenant(), 'proposal.read')
    and public.smyl_file_is_usable(bucket_id, name)
    and public.smyl_proposal_photo_path_allowed(name));

commit;
