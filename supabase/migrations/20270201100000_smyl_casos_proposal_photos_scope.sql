-- SMYL · Sucursales · 5B-2: dos fugas ALTAS de la prueba de fugas (docs/AUDITORIA_SUCURSALES.md §10).
--
--  1. camila_casos (simulaciones: foto frontal, nombre, teléfono, correo, diagnóstico): hasta ahora se leían y modificaban en
--     toda la clínica con solo clinical.read / clinical.write. Se agregan políticas RESTRICTIVAS (se suman a las existentes):
--       · caso con paciente: solo quien puede acceder a ese paciente (smyl_can_access_patient, dominio clinical);
--       · caso de un prospecto (es_prospecto, aún sin paciente; no pertenece a ninguna sucursal): como hasta ahora, quien tiene
--         clinical.read/write; al vincularlo a un paciente rige la regla del paciente;
--       · otro caso sin paciente: quien lo creó (user_id) y el perfil «Todas las sucursales».
--     El perfil global lo ve todo. No borra ni reescribe ningún caso.
--  2. Bucket smyl-proposal-photos (fotos «antes» y simulación): la lectura exigía solo tenant + proposal.read, así que se
--     podían listar y bajar las fotos de todas las sucursales. Ahora la ruta (tenant/propuesta/archivo) debe corresponder a una
--     propuesta que la persona puede ver (con la RLS de smyl_proposals, que ya aplica paciente y sucursal) o a un archivo que
--     la propia persona subió (al CREAR una propuesta las fotos se suben y se verifican antes de que exista la fila).
-- Aditiva e idempotente. Escribir en el bucket no cambia (sigue por tenant + proposal.write).

begin;

-- 1. camila_casos -------------------------------------------------------------------------------------------------------
-- paciente_id existe en producción pero no lo crea ninguna migración; se asegura aquí (idempotente) junto con las otras dos.
alter table public.camila_casos add column if not exists paciente_id uuid;
alter table public.camila_casos add column if not exists user_id uuid;
alter table public.camila_casos add column if not exists es_prospecto boolean not null default false;

drop policy if exists camila_casos_scope_read on public.camila_casos;
create policy camila_casos_scope_read on public.camila_casos as restrictive for select to authenticated
  using (
    public.smyl_is_global_actor(public.camila_uuid_seguro(tenant_id))
    or (paciente_id is not null and public.smyl_can_access_patient(public.camila_uuid_seguro(tenant_id), paciente_id, 'clinical'))
    or (paciente_id is null and (user_id = auth.uid() or coalesce(es_prospecto, false)))
  );

drop policy if exists camila_casos_scope_update on public.camila_casos;
create policy camila_casos_scope_update on public.camila_casos as restrictive for update to authenticated
  using (
    public.smyl_is_global_actor(public.camila_uuid_seguro(tenant_id))
    or (paciente_id is not null and public.smyl_can_access_patient(public.camila_uuid_seguro(tenant_id), paciente_id, 'clinical'))
    or (paciente_id is null and (user_id = auth.uid() or coalesce(es_prospecto, false)))
  )
  with check (
    public.smyl_is_global_actor(public.camila_uuid_seguro(tenant_id))
    or (paciente_id is not null and public.smyl_can_access_patient(public.camila_uuid_seguro(tenant_id), paciente_id, 'clinical'))
    or (paciente_id is null and (user_id = auth.uid() or coalesce(es_prospecto, false)))
  );

drop policy if exists camila_casos_scope_insert on public.camila_casos;
create policy camila_casos_scope_insert on public.camila_casos as restrictive for insert to authenticated
  with check (
    public.smyl_is_global_actor(public.camila_uuid_seguro(tenant_id))
    or paciente_id is null
    or public.smyl_can_access_patient(public.camila_uuid_seguro(tenant_id), paciente_id, 'clinical')
  );

-- 2. smyl-proposal-photos -----------------------------------------------------------------------------------------------
-- SECURITY INVOKER a propósito: la consulta a smyl_proposals se hace con la RLS de quien pregunta, así que «ve la propuesta»
-- significa exactamente lo que la base ya decide (paciente y sucursal). El archivo registrado como subido por la propia
-- persona se puede leer aunque la propuesta todavía no exista (flujo de creación).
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
  if array_length(v_parts, 1) < 3 or v_parts[1] !~ '^[0-9a-f-]{36}$' or v_parts[2] !~ '^[0-9a-f-]{36}$' then return false; end if;
  v_tenant := v_parts[1]::uuid; v_proposal := v_parts[2]::uuid;
  return v_tenant = public.smyl_current_tenant()
    and (exists (select 1 from public.smyl_proposals p where p.tenant_id = v_tenant and p.id = v_proposal)
         or public.smyl_file_uploaded_by_me('smyl-proposal-photos', p_name));
exception when others then return false;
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
