-- SMYL · Medicamentos, etapa 2b: foto de la caja o la receta en la entrevista inicial pública. Aditiva e idempotente.
-- Decisiones del dueño: la IA NO lee las fotos; las fotos se BORRAN junto con la entrevista y NUNCA pasan al expediente.
--  * Bucket privado `smyl-intake-photos` (solo JPEG, 2 MB). Solo service_role (la Edge Function y el mantenimiento) sube y borra.
--  * Tabla smyl_interview_intake_photos: RLS activada SIN políticas y sin permisos para anon/authenticated.
--  * Flujo público (solo service_role): reserve → (la función sube el archivo) → uploaded; remove; list_public. Todo pasa por
--    smyl_interview_intake_guard (enlace vigente + dispositivo correcto). Tope: 4 fotos activas y 12 filas por entrevista.
--  * Clínica: smyl_interview_intake_photos(p_id) con las mismas comprobaciones que smyl_interview_intake_get (patients.manage, sucursal)
--    y, para ver las fotos, clinical.read o clinical.write (si no, «Sin acceso»). La política de lectura de storage.objects usa
--    smyl_interview_intake_photo_readable con las mismas reglas.
--  * Limpieza (solo service_role): candidatos y marca de borrado, para file-lifecycle-maintenance. El archivo se borra en la siguiente
--    pasada del mantenimiento de la clínica, no al instante.
--  * No reemplaza ninguna función existente.

begin;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('smyl-intake-photos', 'smyl-intake-photos', false, 2097152, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.smyl_interview_intake_photos (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  intake_id uuid not null references public.smyl_interview_intakes(id) on delete cascade,
  object_path text not null unique,
  bytes integer check (bytes between 1 and 2097152),
  created_at timestamptz not null default clock_timestamp(),
  uploaded_at timestamptz,
  removed_at timestamptz,
  storage_deleted_at timestamptz
);
create index if not exists smyl_interview_intake_photos_intake_idx on public.smyl_interview_intake_photos(intake_id);
alter table public.smyl_interview_intake_photos enable row level security;
revoke all on table public.smyl_interview_intake_photos from public, anon, authenticated;

-- Público: reservar el lugar de una foto (la función sube el archivo a la ruta devuelta) --------------------------------------------
create or replace function public.smyl_interview_intake_photo_reserve(p_id uuid, p_device_hash text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
  v_active integer;
  v_total integer;
  v_photo uuid := gen_random_uuid();
  v_path text;
begin
  if v.id is null then return jsonb_build_object('ok', false); end if;
  if v.contact is null or v.privacy_consent_at is null then
    raise exception using errcode = '23514', message = 'Faltan tus datos o aceptar el aviso de privacidad.';
  end if;
  select count(*) filter (where removed_at is null), count(*) into v_active, v_total
  from public.smyl_interview_intake_photos where intake_id = v.id;
  if v_active >= 4 or v_total >= 12 then
    raise exception using errcode = '54000', message = 'Ya alcanzó el máximo de fotos.';
  end if;
  v_path := v.tenant_id::text || '/' || v.id::text || '/' || v_photo::text || '.jpg';
  insert into public.smyl_interview_intake_photos(id, tenant_id, intake_id, object_path) values (v_photo, v.tenant_id, v.id, v_path);
  return jsonb_build_object('ok', true, 'photo_id', v_photo, 'path', v_path);
end;
$$;

-- Público: confirmar que el archivo ya quedó guardado -----------------------------------------------------------------------------
create or replace function public.smyl_interview_intake_photo_uploaded(p_id uuid, p_device_hash text, p_photo uuid, p_bytes integer)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
  v_rows integer;
begin
  if v.id is null then return jsonb_build_object('ok', false); end if;
  if p_photo is null or p_bytes is null or p_bytes < 1 or p_bytes > 2097152 then
    raise exception using errcode = '22023', message = 'La foto no es válida.';
  end if;
  update public.smyl_interview_intake_photos
  set uploaded_at = coalesce(uploaded_at, clock_timestamp()), bytes = p_bytes
  where id = p_photo and intake_id = v.id and removed_at is null;
  get diagnostics v_rows = row_count;
  return jsonb_build_object('ok', v_rows = 1);
end;
$$;

-- Público: quitar una foto (idempotente). El archivo se borra en la siguiente pasada del mantenimiento -------------------------------
create or replace function public.smyl_interview_intake_photo_remove(p_id uuid, p_device_hash text, p_photo uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
  v_rows integer;
begin
  if v.id is null then return jsonb_build_object('ok', false); end if;
  update public.smyl_interview_intake_photos
  set removed_at = coalesce(removed_at, clock_timestamp())
  where id = p_photo and intake_id = v.id;
  get diagnostics v_rows = row_count;
  return jsonb_build_object('ok', v_rows = 1);
end;
$$;

-- Público: las fotos ya enviadas (para mostrarlas al volver a abrir el enlace) --------------------------------------------------------
create or replace function public.smyl_interview_intake_photo_list_public(p_id uuid, p_device_hash text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
  v_items jsonb;
begin
  if v.id is null then return jsonb_build_object('ok', false); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'created_at', p.created_at) order by p.created_at, p.id), '[]'::jsonb) into v_items
  from public.smyl_interview_intake_photos p
  where p.intake_id = v.id and p.uploaded_at is not null and p.removed_at is null and p.storage_deleted_at is null;
  return jsonb_build_object('ok', true, 'photos', v_items);
end;
$$;

-- Clínica: fotos de una entrevista enviada o aceptada (mismas comprobaciones que smyl_interview_intake_get) -----------------------------
create or replace function public.smyl_interview_intake_photos(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v public.smyl_interview_intakes;
  v_items jsonb;
begin
  if auth.uid() is null or v_tenant is null or not public.smyl_has_permission(v_tenant, 'patients.manage') then
    raise exception using errcode = '42501', message = 'No tienes permiso para revisar entrevistas iniciales.';
  end if;
  select * into v from public.smyl_interview_intakes where tenant_id = v_tenant and id = p_id;
  if not found or not public.smyl_branch_access(v_tenant, v.branch_id) then
    raise exception using errcode = 'P0002', message = 'La entrevista no existe o no tienes acceso.';
  end if;
  if v.status not in ('submitted','accepted') or v.purged_at is not null or v.retention_expires_at <= clock_timestamp() then
    return jsonb_build_object('ok', true, 'photos', '[]'::jsonb);
  end if;
  if not (public.smyl_has_permission(v_tenant, 'clinical.read') or public.smyl_has_permission(v_tenant, 'clinical.write')) then
    return jsonb_build_object('ok', true, 'photos', null, 'photos_hidden', true);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'path', p.object_path, 'created_at', p.created_at) order by p.created_at, p.id), '[]'::jsonb) into v_items
  from public.smyl_interview_intake_photos p
  where p.intake_id = v.id and p.uploaded_at is not null and p.removed_at is null and p.storage_deleted_at is null;
  return jsonb_build_object('ok', true, 'photos', v_items, 'photos_hidden', false);
end;
$$;

-- Lectura del archivo (política de storage.objects): mismas reglas que la función anterior ------------------------------------------
create or replace function public.smyl_interview_intake_photo_readable(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_intake_tenant uuid;
  v_branch uuid;
begin
  if auth.uid() is null or v_tenant is null or p_name is null then return false; end if;
  select i.tenant_id, i.branch_id into v_intake_tenant, v_branch
  from public.smyl_interview_intake_photos p
  join public.smyl_interview_intakes i on i.id = p.intake_id
  where p.object_path = p_name and p.uploaded_at is not null and p.removed_at is null and p.storage_deleted_at is null
    and i.tenant_id = v_tenant and i.status in ('submitted','accepted') and i.purged_at is null
    and i.retention_expires_at > clock_timestamp();
  if not found then return false; end if;
  return public.smyl_has_permission(v_tenant, 'patients.manage')
    and public.smyl_branch_access(v_tenant, v_branch)
    and (public.smyl_has_permission(v_tenant, 'clinical.read') or public.smyl_has_permission(v_tenant, 'clinical.write'));
exception when others then
  return false;
end;
$$;

-- Limpieza (mantenimiento de archivos) ------------------------------------------------------------------------------------------------
-- Fotos cuyo archivo debe borrarse: quitadas; de una entrevista rechazada, vencida, revocada o depurada (sus respuestas ya se borraron);
-- de un enlace abierto cuyo plazo venció (nadie lo marca «vencido» si no se vuelve a abrir); reservas que nunca se subieron (más de 1 hora);
-- y, como tope propio de las fotos, las de cualquier entrevista cuyo retention_expires_at ya pasó (la depuración general de entrevistas,
-- smyl_purge_expired_interview_intakes, NO está programada). Una entrevista ACEPTADA conserva sus fotos mientras conserve las respuestas
-- y no pase su retention_expires_at: la clínica revisa la historia después de aceptar.
-- El archivo se borra en la siguiente pasada de file-lifecycle-maintenance (se lanza cuando alguien de la clínica abre la app), no al instante.
create or replace function public.smyl_interview_intake_photo_cleanup_candidates(p_tenant uuid, p_limit integer default 50)
returns table(id uuid, object_path text)
language sql
security definer
set search_path = pg_catalog, public
as $$
  select p.id, p.object_path
  from public.smyl_interview_intake_photos p
  join public.smyl_interview_intakes i on i.id = p.intake_id
  where p.tenant_id = p_tenant and p.storage_deleted_at is null
    and (
      p.removed_at is not null
      or i.purged_at is not null
      or i.status in ('rejected','expired','revoked')
      or (i.status in ('sent','in_progress') and i.expires_at <= clock_timestamp())
      or i.retention_expires_at <= clock_timestamp()
      or (p.uploaded_at is null and p.created_at < clock_timestamp() - interval '1 hour')
    )
  order by p.created_at, p.id
  limit greatest(1, least(coalesce(p_limit, 50), 200));
$$;

create or replace function public.smyl_interview_intake_photo_mark_deleted(p_photo uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare v_rows integer;
begin
  update public.smyl_interview_intake_photos
  set storage_deleted_at = clock_timestamp(), removed_at = coalesce(removed_at, clock_timestamp())
  where id = p_photo and storage_deleted_at is null;
  get diagnostics v_rows = row_count;
  return v_rows = 1;
end;
$$;

-- Permisos ---------------------------------------------------------------------------------------------------------------------------
revoke all on function public.smyl_interview_intake_photo_reserve(uuid, text) from public, anon, authenticated;
revoke all on function public.smyl_interview_intake_photo_uploaded(uuid, text, uuid, integer) from public, anon, authenticated;
revoke all on function public.smyl_interview_intake_photo_remove(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.smyl_interview_intake_photo_list_public(uuid, text) from public, anon, authenticated;
revoke all on function public.smyl_interview_intake_photo_cleanup_candidates(uuid, integer) from public, anon, authenticated;
revoke all on function public.smyl_interview_intake_photo_mark_deleted(uuid) from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_photo_reserve(uuid, text) to service_role;
grant execute on function public.smyl_interview_intake_photo_uploaded(uuid, text, uuid, integer) to service_role;
grant execute on function public.smyl_interview_intake_photo_remove(uuid, text, uuid) to service_role;
grant execute on function public.smyl_interview_intake_photo_list_public(uuid, text) to service_role;
grant execute on function public.smyl_interview_intake_photo_cleanup_candidates(uuid, integer) to service_role;
grant execute on function public.smyl_interview_intake_photo_mark_deleted(uuid) to service_role;
revoke all on function public.smyl_interview_intake_photos(uuid) from public, anon;
grant execute on function public.smyl_interview_intake_photos(uuid) to authenticated;
revoke all on function public.smyl_interview_intake_photo_readable(text) from public, anon;
grant execute on function public.smyl_interview_intake_photo_readable(text) to authenticated;

drop policy if exists smyl_intake_photos_read on storage.objects;
create policy smyl_intake_photos_read on storage.objects for select to authenticated
  using (bucket_id = 'smyl-intake-photos' and public.smyl_interview_intake_photo_readable(name));

commit;
