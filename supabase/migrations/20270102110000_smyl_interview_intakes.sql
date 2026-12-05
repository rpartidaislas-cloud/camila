-- SMYL · Entrevista inicial SIN paciente (fase 1).
-- La clínica genera un enlace de UN SOLO USO por persona y por sucursal. Quien lo abre escribe sus datos, acepta el aviso de
-- privacidad y contesta la entrevista por formulario; queda guardada «por revisar». En esta fase NO se crea paciente ni se toca
-- el expediente: la bandeja de revisión y «Crear paciente» son la fase 2 (por eso linked_patient_id queda siempre nulo).
--
--  * Tabla cerrada: RLS activada, sin políticas y sin permisos para anon/authenticated. Todo pasa por RPC security definer.
--  * Clínica (usuario autenticado): create / list / revoke. El permiso (patients.manage) y el alcance por sucursal
--    (smyl_branch_access) se validan AQUÍ, en la base; un valor que mande el navegador no decide nada.
--  * Flujo público (sólo service_role, lo llama la Edge Function smyl-intake-interview): pair / contact / consent / submit.
--    El token vive únicamente como sha256; el dispositivo, como hash de un secreto que rota en cada reentrada.
--  * Retención: enlaces vencidos sin enviar se borran al vencer; lo enviado y no aceptado, a los 30 días. La depuración
--    (smyl_purge_expired_interview_intakes) conserva la fila SIN datos personales y NO está programada: se activará cuando
--    la clínica apruebe el plazo, igual que la de captaciones públicas de citas.
--  * La bitácora registra el ciclo de vida (estado, sucursal, consentimiento) y nunca nombre, contacto ni respuestas.

begin;

create table if not exists public.smyl_interview_intakes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.camila_tenants(id) on delete cascade,
  branch_id uuid not null,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  device_hash text check (device_hash is null or device_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default (clock_timestamp() + interval '7 days'),
  status text not null default 'sent'
    check (status in ('sent','in_progress','submitted','accepted','rejected','expired','revoked')),
  contact jsonb check (contact is null or jsonb_typeof(contact) = 'object'),
  privacy_notice_version text check (privacy_notice_version is null or privacy_notice_version ~ '^[a-z0-9][a-z0-9.-]{2,79}$'),
  privacy_notice_sha256 text check (privacy_notice_sha256 is null or privacy_notice_sha256 ~ '^[0-9a-f]{64}$'),
  privacy_consent_at timestamptz,
  answers jsonb check (answers is null or jsonb_typeof(answers) = 'object'),
  submitted_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  linked_patient_id uuid,
  retention_expires_at timestamptz not null default (clock_timestamp() + interval '30 days'),
  failed_attempts integer not null default 0 check (failed_attempts >= 0),
  locked_until timestamptz,
  purged_at timestamptz,
  updated_at timestamptz not null default clock_timestamp(),
  unique (tenant_id, id),
  foreign key (tenant_id, branch_id) references public.smyl_branches(tenant_id, id) on delete cascade,
  foreign key (tenant_id, linked_patient_id) references public.camila_pacientes(tenant_id, id) on delete restrict
);

create index if not exists smyl_interview_intakes_branch_idx
  on public.smyl_interview_intakes(tenant_id, branch_id, created_at desc);
create index if not exists smyl_interview_intakes_retention_idx
  on public.smyl_interview_intakes(retention_expires_at, id) where purged_at is null;

alter table public.smyl_interview_intakes enable row level security;
revoke all on table public.smyl_interview_intakes from public, anon, authenticated;

-- Bitácora sin datos personales -------------------------------------------------------------------------------------------
create or replace function public.smyl_audit_interview_intake()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid;
  v_id uuid;
  v_before jsonb;
  v_after jsonb;
begin
  if tg_op = 'UPDATE'
     and new.status is not distinct from old.status
     and new.privacy_consent_at is not distinct from old.privacy_consent_at
     and new.reviewed_at is not distinct from old.reviewed_at
     and new.linked_patient_id is not distinct from old.linked_patient_id then
    return new;
  end if;
  if tg_op = 'DELETE' then v_tenant := old.tenant_id; v_id := old.id;
  else v_tenant := new.tenant_id; v_id := new.id; end if;
  v_before := case when tg_op = 'INSERT' then null else jsonb_build_object(
    'status', old.status, 'branch_id', old.branch_id,
    'privacy_consent_at', old.privacy_consent_at, 'privacy_notice_version', old.privacy_notice_version,
    'submitted_at', old.submitted_at, 'reviewed_at', old.reviewed_at, 'retention_expires_at', old.retention_expires_at
  ) end;
  v_after := case when tg_op = 'DELETE' then null else jsonb_build_object(
    'status', new.status, 'branch_id', new.branch_id,
    'privacy_consent_at', new.privacy_consent_at, 'privacy_notice_version', new.privacy_notice_version,
    'submitted_at', new.submitted_at, 'reviewed_at', new.reviewed_at, 'retention_expires_at', new.retention_expires_at
  ) end;
  insert into public.smyl_audit_events(tenant_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_tenant, auth.uid(), lower(tg_op), tg_table_name, v_id::text, v_before, v_after);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.smyl_audit_interview_intake() from public, anon, authenticated;

drop trigger if exists smyl_interview_intakes_audit on public.smyl_interview_intakes;
create trigger smyl_interview_intakes_audit
  after insert or update or delete on public.smyl_interview_intakes
  for each row execute function public.smyl_audit_interview_intake();

-- Clínica: crear ----------------------------------------------------------------------------------------------------------
create or replace function public.smyl_interview_intake_create(p_branch uuid, p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_uid uuid := auth.uid();
  v_tenant uuid := public.smyl_current_tenant();
  v_branch uuid := p_branch;
  v_active integer;
  v_row public.smyl_interview_intakes;
begin
  if v_uid is null or v_tenant is null or not public.smyl_has_permission(v_tenant, 'patients.manage') then
    raise exception using errcode = '42501', message = 'No tienes permiso para crear entrevistas iniciales.';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'El enlace no es válido.';
  end if;
  if v_branch is null then
    select mb.branch_id into v_branch
    from public.smyl_member_branches mb
    join public.smyl_branches b on b.tenant_id = mb.tenant_id and b.id = mb.branch_id and b.active
    where mb.tenant_id = v_tenant and mb.user_id = v_uid and mb.is_primary
    limit 1;
    if v_branch is null then
      select b.id into v_branch
      from public.smyl_branches b
      where b.tenant_id = v_tenant and b.active and b.is_default
        and public.smyl_branch_access(v_tenant, b.id)
      limit 1;
    end if;
    if v_branch is null then
      raise exception using errcode = '22023', message = 'Elige la sucursal de la entrevista.';
    end if;
  end if;
  if not public.smyl_branch_access(v_tenant, v_branch) then
    raise exception using errcode = '42501', message = 'No tienes acceso a esa sucursal.';
  end if;

  -- Tope por clínica: serializa la cuenta para que dos altas simultáneas no lo rebasen.
  perform pg_advisory_xact_lock(hashtextextended('smyl_interview_intake:' || v_tenant::text, 0));
  select count(*) into v_active
  from public.smyl_interview_intakes i
  where i.tenant_id = v_tenant
    and ((i.status in ('sent','in_progress') and i.expires_at > clock_timestamp()) or i.status = 'submitted');
  if v_active >= 300 then
    raise exception using errcode = '54000',
      message = 'Hay demasiadas entrevistas pendientes. Revisa o revoca algunas antes de crear otra.';
  end if;

  insert into public.smyl_interview_intakes(tenant_id, branch_id, token_hash, created_by)
  values (v_tenant, v_branch, p_token_hash, v_uid)
  returning * into v_row;
  return jsonb_build_object('id', v_row.id, 'expires_at', v_row.expires_at, 'branch_id', v_row.branch_id);
end;
$$;

-- Clínica: listar (sin respuestas) ------------------------------------------------------------------------------------------
create or replace function public.smyl_interview_intake_list()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_items jsonb;
begin
  if auth.uid() is null or v_tenant is null or not public.smyl_has_permission(v_tenant, 'patients.manage') then
    raise exception using errcode = '42501', message = 'No tienes permiso para ver las entrevistas iniciales.';
  end if;
  select coalesce(jsonb_agg(x.item order by x.created_at desc), '[]'::jsonb) into v_items
  from (
    select i.created_at,
           jsonb_build_object(
             'id', i.id,
             'branch_id', i.branch_id,
             'branch_name', b.name,
             'status', case when i.status in ('sent','in_progress') and i.expires_at <= clock_timestamp() then 'expired' else i.status end,
             'created_at', i.created_at,
             'expires_at', i.expires_at,
             'submitted_at', i.submitted_at,
             'contact_name', case when i.status in ('submitted','accepted') and i.contact is not null
               then nullif(btrim(concat_ws(' ', i.contact->>'nombre', i.contact->>'apellido')), '') else null end
           ) as item
    from public.smyl_interview_intakes i
    join public.smyl_branches b on b.tenant_id = i.tenant_id and b.id = i.branch_id
    where i.tenant_id = v_tenant
      and public.smyl_branch_access(v_tenant, i.branch_id)
    order by i.created_at desc
    limit 100
  ) x;
  return v_items;
end;
$$;

-- Clínica: revocar un enlace que aún no se envió ----------------------------------------------------------------------------
create or replace function public.smyl_interview_intake_revoke(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v public.smyl_interview_intakes;
begin
  if auth.uid() is null or v_tenant is null or not public.smyl_has_permission(v_tenant, 'patients.manage') then
    raise exception using errcode = '42501', message = 'No tienes permiso para revocar entrevistas iniciales.';
  end if;
  select * into v from public.smyl_interview_intakes where tenant_id = v_tenant and id = p_id for update;
  -- Fuera de alcance responde igual que «no existe»: no revela enlaces de otras sucursales.
  if not found or not public.smyl_branch_access(v_tenant, v.branch_id) then
    raise exception using errcode = 'P0002', message = 'La entrevista no existe o no tienes acceso.';
  end if;
  if v.status = 'revoked' then
    return jsonb_build_object('ok', true);
  end if;
  if v.status = 'expired' then
    -- Vencida sin enviar: si todavía conserva datos (alguien alcanzó a escribirlos), se borran ya.
    update public.smyl_interview_intakes
    set device_hash = null, contact = null, answers = null,
        purged_at = coalesce(purged_at, clock_timestamp()), updated_at = clock_timestamp()
    where id = v.id;
    return jsonb_build_object('ok', true);
  end if;
  if v.status not in ('sent','in_progress') then
    raise exception using errcode = '23514', message = 'Esta entrevista ya fue enviada; revísala en la bandeja.';
  end if;
  update public.smyl_interview_intakes
  set status = 'revoked', device_hash = null, contact = null, answers = null,
      purged_at = clock_timestamp(), updated_at = clock_timestamp()
  where id = v.id;
  return jsonb_build_object('ok', true);
end;
$$;

-- Público: abrir (valida token, rota dispositivo) ---------------------------------------------------------------------------
-- Cualquier causa de rechazo devuelve {"ok":false}, sin distinguir inexistente, vencido, consumido o revocado.
create or replace function public.smyl_interview_intake_pair(p_token_hash text, p_device_hash text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_device_hash is null or p_device_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('ok', false);
  end if;
  select * into v from public.smyl_interview_intakes where token_hash = p_token_hash for update;
  if not found then return jsonb_build_object('ok', false); end if;
  if v.status in ('sent','in_progress') and v.expires_at <= clock_timestamp() then
    update public.smyl_interview_intakes
    set status = 'expired', device_hash = null, contact = null, answers = null,
        purged_at = coalesce(purged_at, clock_timestamp()), updated_at = clock_timestamp()
    where id = v.id;
    return jsonb_build_object('ok', false);
  end if;
  if v.status not in ('sent','in_progress') then return jsonb_build_object('ok', false); end if;
  if v.locked_until is not null and v.locked_until > clock_timestamp() then return jsonb_build_object('ok', false); end if;
  if not exists (select 1 from public.camila_tenants t where t.id = v.tenant_id and t.activo) then
    return jsonb_build_object('ok', false);
  end if;

  update public.smyl_interview_intakes
  set device_hash = p_device_hash, status = 'in_progress', failed_attempts = 0, locked_until = null,
      updated_at = clock_timestamp()
  where id = v.id;

  return jsonb_build_object(
    'ok', true,
    'id', v.id,
    'status', 'in_progress',
    'expires_at', v.expires_at,
    'clinic_name', (select t.nombre from public.camila_tenants t where t.id = v.tenant_id),
    'branch_name', (select b.name from public.smyl_branches b where b.tenant_id = v.tenant_id and b.id = v.branch_id),
    'contact', v.contact,
    'consent', v.privacy_consent_at is not null
  );
end;
$$;

-- Interna: valida id + dispositivo. Devuelve la fila bloqueada o una fila vacía (id nulo). Nunca lanza error, para que el
-- contador de intentos fallidos no se deshaga con la transacción.
create or replace function public.smyl_interview_intake_guard(p_id uuid, p_device_hash text)
returns public.smyl_interview_intakes
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes;
  v_none public.smyl_interview_intakes;
begin
  if p_id is null or p_device_hash is null or p_device_hash !~ '^[0-9a-f]{64}$' then return v_none; end if;
  select * into v from public.smyl_interview_intakes where id = p_id for update;
  if not found then return v_none; end if;
  if v.status not in ('sent','in_progress') or v.expires_at <= clock_timestamp() or v.device_hash is null then
    return v_none;
  end if;
  if v.locked_until is not null and v.locked_until > clock_timestamp() then return v_none; end if;
  if not exists (select 1 from public.camila_tenants t where t.id = v.tenant_id and t.activo) then return v_none; end if;
  if v.device_hash <> p_device_hash then
    update public.smyl_interview_intakes
    set failed_attempts = failed_attempts + 1,
        locked_until = case when failed_attempts + 1 >= 10 then clock_timestamp() + interval '15 minutes' else locked_until end,
        updated_at = clock_timestamp()
    where id = v.id;
    return v_none;
  end if;
  return v;
end;
$$;
revoke all on function public.smyl_interview_intake_guard(uuid, text) from public, anon, authenticated;

-- Público: datos de contacto ------------------------------------------------------------------------------------------------
create or replace function public.smyl_interview_intake_contact(p_id uuid, p_device_hash text, p_contact jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
  v_key text;
  v_nombre text;
  v_apellido text;
  v_tel text;
  v_email text;
  v_fecha text;
  v_genero text;
  v_date date;
  v_clean jsonb;
begin
  if v.id is null then return jsonb_build_object('ok', false); end if;
  if p_contact is null or jsonb_typeof(p_contact) <> 'object' then
    raise exception using errcode = '22023', message = 'Los datos de contacto no son válidos.';
  end if;
  for v_key in select jsonb_object_keys(p_contact) loop
    if v_key not in ('nombre','apellido','telefono','email','fecha_nacimiento','genero') then
      raise exception using errcode = '22023', message = 'Los datos de contacto no son válidos.';
    end if;
    if jsonb_typeof(p_contact->v_key) not in ('string','null') then
      raise exception using errcode = '22023', message = 'Los datos de contacto no son válidos.';
    end if;
  end loop;
  v_nombre := btrim(coalesce(p_contact->>'nombre', ''));
  v_apellido := btrim(coalesce(p_contact->>'apellido', ''));
  v_tel := btrim(coalesce(p_contact->>'telefono', ''));
  v_email := lower(btrim(coalesce(p_contact->>'email', '')));
  v_fecha := btrim(coalesce(p_contact->>'fecha_nacimiento', ''));
  v_genero := btrim(coalesce(p_contact->>'genero', ''));
  if char_length(v_nombre) not between 1 and 150 or char_length(v_apellido) > 150 then
    raise exception using errcode = '22023', message = 'Escribe tu nombre.';
  end if;
  if v_tel = '' and v_email = '' then
    raise exception using errcode = '22023', message = 'Déjanos un teléfono o un correo.';
  end if;
  if v_tel <> '' and (char_length(v_tel) > 30 or v_tel !~ '^[0-9+()\-.[:space:]]+$'
       or char_length(regexp_replace(v_tel, '[^0-9]', '', 'g')) < 7) then
    raise exception using errcode = '22023', message = 'El teléfono no es válido.';
  end if;
  if v_email <> '' and (char_length(v_email) > 254 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]{2,}$') then
    raise exception using errcode = '22023', message = 'El correo no es válido.';
  end if;
  if v_genero <> '' and v_genero not in ('femenino','masculino','otro') then
    raise exception using errcode = '22023', message = 'El género no es válido.';
  end if;
  if v_fecha <> '' then
    if v_fecha !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception using errcode = '22023', message = 'La fecha de nacimiento no es válida.';
    end if;
    begin
      v_date := v_fecha::date;
    exception when others then
      raise exception using errcode = '22023', message = 'La fecha de nacimiento no es válida.';
    end;
    if to_char(v_date, 'YYYY-MM-DD') <> v_fecha or v_date < date '1900-01-01' or v_date > current_date then
      raise exception using errcode = '22023', message = 'La fecha de nacimiento no es válida.';
    end if;
  end if;

  v_clean := jsonb_build_object('nombre', v_nombre)
    || case when v_apellido <> '' then jsonb_build_object('apellido', v_apellido) else '{}'::jsonb end
    || case when v_tel <> '' then jsonb_build_object('telefono', v_tel) else '{}'::jsonb end
    || case when v_email <> '' then jsonb_build_object('email', v_email) else '{}'::jsonb end
    || case when v_fecha <> '' then jsonb_build_object('fecha_nacimiento', v_fecha) else '{}'::jsonb end
    || case when v_genero <> '' then jsonb_build_object('genero', v_genero) else '{}'::jsonb end;

  update public.smyl_interview_intakes
  set contact = v_clean, failed_attempts = 0, locked_until = null, updated_at = clock_timestamp()
  where id = v.id;
  return jsonb_build_object('ok', true);
end;
$$;

-- Público: aceptación del aviso de privacidad ---------------------------------------------------------------------------------
-- La lista de versiones aceptadas vive en la Edge Function (_shared/smyl-intake-core.mjs); aquí sólo se valida el formato.
create or replace function public.smyl_interview_intake_consent(
  p_id uuid, p_device_hash text, p_notice_version text, p_notice_sha256 text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
begin
  if v.id is null then return jsonb_build_object('ok', false); end if;
  if p_notice_version is null or p_notice_version !~ '^[a-z0-9][a-z0-9.-]{2,79}$'
     or p_notice_sha256 is null or p_notice_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'No se pudo registrar la aceptación del aviso de privacidad.';
  end if;
  update public.smyl_interview_intakes
  set privacy_notice_version = p_notice_version, privacy_notice_sha256 = p_notice_sha256,
      privacy_consent_at = clock_timestamp(), failed_attempts = 0, locked_until = null, updated_at = clock_timestamp()
  where id = v.id;
  return jsonb_build_object('ok', true);
end;
$$;

-- Público: enviar (consume el enlace) -------------------------------------------------------------------------------------------
create or replace function public.smyl_interview_intake_submit(p_id uuid, p_device_hash text, p_answers jsonb)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.smyl_interview_intakes := public.smyl_interview_intake_guard(p_id, p_device_hash);
begin
  if v.id is null then return jsonb_build_object('ok', false); end if;
  if v.contact is null or v.privacy_consent_at is null then
    raise exception using errcode = '23514', message = 'Faltan tus datos o aceptar el aviso de privacidad.';
  end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'object'
     or jsonb_typeof(p_answers->'document') is distinct from 'object'
     or jsonb_typeof(p_answers->'coverage') is distinct from 'object'
     or p_answers->>'source' is distinct from 'form'
     or char_length(p_answers::text) > 60000 then
    raise exception using errcode = '22023', message = 'Las respuestas no son válidas.';
  end if;
  update public.smyl_interview_intakes
  set answers = p_answers, status = 'submitted', submitted_at = clock_timestamp(),
      retention_expires_at = clock_timestamp() + interval '30 days',
      device_hash = null, failed_attempts = 0, locked_until = null, updated_at = clock_timestamp()
  where id = v.id;
  return jsonb_build_object('ok', true);
end;
$$;

-- Depuración: borra datos personales vencidos y conserva la fila sin ellos -------------------------------------------------------
create or replace function public.smyl_purge_expired_interview_intakes(p_limit integer default 250)
returns table(expired_links integer, wiped_rows integer)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_limit integer := coalesce(p_limit, 250);
  v_expired integer := 0;
  v_wiped integer := 0;
begin
  if v_limit < 1 or v_limit > 1000 then
    raise exception using errcode = '22023', message = 'El límite debe estar entre 1 y 1000.';
  end if;
  with candidates as (
    select i.id, i.status as old_status
    from public.smyl_interview_intakes i
    where i.purged_at is null
      and i.status <> 'accepted'
      and (
        (i.status in ('sent','in_progress','expired') and i.expires_at <= clock_timestamp())
        or (i.status in ('submitted','rejected','revoked') and i.retention_expires_at <= clock_timestamp())
      )
    order by i.retention_expires_at, i.id
    limit v_limit
    for update skip locked
  ), done as (
    update public.smyl_interview_intakes t
    set status = case when c.old_status in ('sent','in_progress','submitted') then 'expired' else t.status end,
        contact = null, answers = null, device_hash = null,
        purged_at = clock_timestamp(), updated_at = clock_timestamp()
    from candidates c
    where t.id = c.id
    returning c.old_status
  )
  select count(*) filter (where old_status in ('sent','in_progress','submitted')), count(*)
  into v_expired, v_wiped
  from done;
  return query select v_expired, v_wiped;
end;
$$;

-- Permisos ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.smyl_interview_intake_create(uuid, text) from public, anon;
revoke all on function public.smyl_interview_intake_list() from public, anon;
revoke all on function public.smyl_interview_intake_revoke(uuid) from public, anon;
grant execute on function public.smyl_interview_intake_create(uuid, text) to authenticated;
grant execute on function public.smyl_interview_intake_list() to authenticated;
grant execute on function public.smyl_interview_intake_revoke(uuid) to authenticated;

revoke all on function public.smyl_interview_intake_pair(text, text) from public, anon, authenticated;
revoke all on function public.smyl_interview_intake_contact(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.smyl_interview_intake_consent(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.smyl_interview_intake_submit(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.smyl_purge_expired_interview_intakes(integer) from public, anon, authenticated;
grant execute on function public.smyl_interview_intake_pair(text, text) to service_role;
grant execute on function public.smyl_interview_intake_contact(uuid, text, jsonb) to service_role;
grant execute on function public.smyl_interview_intake_consent(uuid, text, text, text) to service_role;
grant execute on function public.smyl_interview_intake_submit(uuid, text, jsonb) to service_role;
grant execute on function public.smyl_purge_expired_interview_intakes(integer) to service_role;

comment on table public.smyl_interview_intakes is
  'Entrevista inicial sin paciente: enlace de un solo uso por sucursal. Separada del expediente; fase 2 la revisa y crea el paciente.';
comment on column public.smyl_interview_intakes.retention_expires_at is
  'Fecha máxima de conservación de contacto y respuestas; la depuración (smyl_purge_expired_interview_intakes) no está programada hasta que la clínica apruebe el plazo.';
comment on function public.smyl_purge_expired_interview_intakes(integer) is
  'Marca como vencidas y BORRA contacto/respuestas de entrevistas iniciales vencidas o fuera de retención; conserva la fila sin datos personales. Sólo service_role; sin cron.';

commit;
