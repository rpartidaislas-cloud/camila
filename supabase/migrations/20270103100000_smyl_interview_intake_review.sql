-- SMYL · Entrevista inicial SIN paciente (fase 2): bandeja «por revisar» y «Crear paciente con estas respuestas».
-- Sobre la tabla de la fase 1 (20270102110000, ya aplicada; no se edita). Aditiva e idempotente: sólo funciones nuevas y el
-- reemplazo de dos funciones de la fase 1 (list y la bitácora) con la misma firma.
--
--  * get      : contacto y respuestas de UNA entrevista enviada/aceptada. Exige patients.manage Y alcance de sucursal en la base.
--  * accept   : en UNA transacción (fila bloqueada) crea el paciente (prospecto, sucursal de la entrevista, datos «por verificar»)
--               o lo vincula a uno existente SIN modificarlo. Idempotente: una segunda llamada devuelve el mismo paciente.
--               Si hay un paciente con el mismo teléfono o correo, no crea nada y devuelve las coincidencias para que la persona decida.
--               NO escribe historia clínica: las respuestas médicas se aplican después en el editor de historia (que crea la versión
--               sólo al pulsar «Guardar historia»).
--  * reject   : descarta una entrevista enviada y BORRA contacto y respuestas (la fila queda sin datos personales).
--  * release  : tras aplicar (o renunciar a) las respuestas de una entrevista aceptada, borra la copia temporal de contacto y respuestas.
--  * list     : mismas columnas de la fase 1 + has_answers, possible_duplicate y linked_patient_id (sin datos clínicos).
--  * La bitácora sigue sin nombre, contacto ni respuestas; ahora también anota el paciente vinculado (sólo su id) y la depuración.

begin;

-- Bitácora (reemplaza la de la fase 1; única definición previa: 20270102110000) --------------------------------------------------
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
     and new.linked_patient_id is not distinct from old.linked_patient_id
     and new.purged_at is not distinct from old.purged_at then
    return new;
  end if;
  if tg_op = 'DELETE' then v_tenant := old.tenant_id; v_id := old.id;
  else v_tenant := new.tenant_id; v_id := new.id; end if;
  v_before := case when tg_op = 'INSERT' then null else jsonb_build_object(
    'status', old.status, 'branch_id', old.branch_id,
    'privacy_consent_at', old.privacy_consent_at, 'privacy_notice_version', old.privacy_notice_version,
    'submitted_at', old.submitted_at, 'reviewed_at', old.reviewed_at, 'retention_expires_at', old.retention_expires_at,
    'linked_patient_id', old.linked_patient_id, 'purged_at', old.purged_at
  ) end;
  v_after := case when tg_op = 'DELETE' then null else jsonb_build_object(
    'status', new.status, 'branch_id', new.branch_id,
    'privacy_consent_at', new.privacy_consent_at, 'privacy_notice_version', new.privacy_notice_version,
    'submitted_at', new.submitted_at, 'reviewed_at', new.reviewed_at, 'retention_expires_at', new.retention_expires_at,
    'linked_patient_id', new.linked_patient_id, 'purged_at', new.purged_at
  ) end;
  insert into public.smyl_audit_events(tenant_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_tenant, auth.uid(), lower(tg_op), tg_table_name, v_id::text, v_before, v_after);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.smyl_audit_interview_intake() from public, anon, authenticated;

-- Interna: pacientes de la clínica con el mismo teléfono (últimos 10 dígitos) o el mismo correo ---------------------------------
-- «visible» = la persona que llama puede abrir esa ficha (alcance de pacientes). Las no visibles sólo se cuentan, nunca se nombran.
create or replace function public.smyl_interview_intake_matches(p_tenant uuid, p_contact jsonb)
returns table(id uuid, nombre text, apellido text, visible boolean)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_digits text := regexp_replace(coalesce(p_contact->>'telefono', ''), '\D', '', 'g');
  v_email text := lower(btrim(coalesce(p_contact->>'email', '')));
begin
  if p_tenant is null or (char_length(v_digits) < 7 and v_email = '') then return; end if;
  return query
    select p.id, p.nombre::text, coalesce(p.apellido, '')::text,
           public.smyl_can_access_patient(p_tenant, p.id, 'patients')
    from public.camila_pacientes p
    where p.tenant_id = p_tenant
      and (
        (v_email <> '' and lower(btrim(coalesce(p.email, ''))) = v_email)
        or (char_length(v_digits) >= 10
            and char_length(regexp_replace(coalesce(p.telefono, ''), '\D', '', 'g')) >= 10
            and right(regexp_replace(coalesce(p.telefono, ''), '\D', '', 'g'), 10) = right(v_digits, 10))
        or (char_length(v_digits) between 7 and 9
            and regexp_replace(coalesce(p.telefono, ''), '\D', '', 'g') = v_digits)
      )
    order by p.created_at, p.id
    limit 6;
end;
$$;
revoke all on function public.smyl_interview_intake_matches(uuid, jsonb) from public, anon, authenticated;

-- Clínica: listar (misma firma; agrega campos mínimos para la bandeja, sin respuestas) -----------------------------------------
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
               then nullif(btrim(concat_ws(' ', i.contact->>'nombre', i.contact->>'apellido')), '') else null end,
             'has_answers', i.status in ('submitted','accepted') and i.answers is not null,
             'possible_duplicate', i.status = 'submitted' and i.contact is not null
               and exists (select 1 from public.smyl_interview_intake_matches(i.tenant_id, i.contact)),
             'linked_patient_id', i.linked_patient_id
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

-- Clínica: ver contacto y respuestas de una entrevista enviada o aceptada ---------------------------------------------------------
create or replace function public.smyl_interview_intake_get(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v public.smyl_interview_intakes;
  v_can_health boolean;
begin
  if auth.uid() is null or v_tenant is null or not public.smyl_has_permission(v_tenant, 'patients.manage') then
    raise exception using errcode = '42501', message = 'No tienes permiso para revisar entrevistas iniciales.';
  end if;
  select * into v from public.smyl_interview_intakes where tenant_id = v_tenant and id = p_id;
  -- Fuera de alcance responde igual que «no existe».
  if not found or not public.smyl_branch_access(v_tenant, v.branch_id) then
    raise exception using errcode = 'P0002', message = 'La entrevista no existe o no tienes acceso.';
  end if;
  if v.status not in ('submitted','accepted') or v.contact is null then
    return jsonb_build_object('ok', false);
  end if;
  v_can_health := public.smyl_has_permission(v_tenant, 'clinical.read') or public.smyl_has_permission(v_tenant, 'clinical.write');
  return jsonb_build_object(
    'ok', true,
    'id', v.id,
    'status', v.status,
    'branch_id', v.branch_id,
    'branch_name', (select b.name from public.smyl_branches b where b.tenant_id = v.tenant_id and b.id = v.branch_id),
    'submitted_at', v.submitted_at,
    'reviewed_at', v.reviewed_at,
    'privacy_consent_at', v.privacy_consent_at,
    'privacy_notice_version', v.privacy_notice_version,
    'linked_patient_id', v.linked_patient_id,
    'contact', v.contact,
    'answers', case when v_can_health then v.answers else null end,
    'answers_hidden', not v_can_health
  );
end;
$$;

-- Clínica: crear el paciente (o vincular a uno existente) con estas respuestas -------------------------------------------------------
create or replace function public.smyl_interview_intake_accept(
  p_id uuid, p_force_new boolean default false, p_link_existing uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_uid uuid := auth.uid();
  v_tenant uuid := public.smyl_current_tenant();
  v public.smyl_interview_intakes;
  v_patient uuid;
  v_created boolean := false;
  v_matches jsonb;
  v_hidden integer;
  v_fecha date;
begin
  if v_uid is null or v_tenant is null or not public.smyl_has_permission(v_tenant, 'patients.manage') then
    raise exception using errcode = '42501', message = 'No tienes permiso para crear pacientes desde una entrevista inicial.';
  end if;
  -- La fila queda bloqueada hasta el final: dos llamadas simultáneas no pueden crear dos pacientes.
  select * into v from public.smyl_interview_intakes where tenant_id = v_tenant and id = p_id for update;
  if not found or not public.smyl_branch_access(v_tenant, v.branch_id) then
    raise exception using errcode = 'P0002', message = 'La entrevista no existe o no tienes acceso.';
  end if;
  if v.status = 'accepted' and v.linked_patient_id is not null then
    return jsonb_build_object('ok', true, 'patient_id', v.linked_patient_id, 'already', true, 'created', false,
                              'has_answers', v.answers is not null);
  end if;
  if v.status <> 'submitted' or v.contact is null then
    raise exception using errcode = '23514', message = 'Esta entrevista ya no está por revisar.';
  end if;

  if p_link_existing is not null then
    -- Vincular: la ficha debe existir en la clínica y la persona debe poder abrirla. No se modifica ningún dato del paciente.
    if not exists (select 1 from public.camila_pacientes p where p.tenant_id = v_tenant and p.id = p_link_existing)
       or not public.smyl_can_access_patient(v_tenant, p_link_existing, 'patients') then
      raise exception using errcode = 'P0002', message = 'El paciente no existe o no tienes acceso.';
    end if;
    v_patient := p_link_existing;
  else
    if not coalesce(p_force_new, false) then
      select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'nombre', btrim(concat_ws(' ', m.nombre, m.apellido)))) filter (where m.visible), '[]'::jsonb),
             count(*) filter (where not m.visible)
        into v_matches, v_hidden
      from public.smyl_interview_intake_matches(v_tenant, v.contact) m;
      if jsonb_array_length(v_matches) > 0 or v_hidden > 0 then
        return jsonb_build_object('ok', false, 'reason', 'duplicates', 'matches', v_matches, 'hidden_matches', v_hidden);
      end if;
    end if;
    v_fecha := nullif(v.contact->>'fecha_nacimiento', '')::date;
    -- Prospecto en la sucursal de la entrevista; los datos los escribió la propia persona, así que quedan «por verificar».
    insert into public.camila_pacientes(tenant_id, nombre, apellido, email, telefono, fecha_nacimiento, genero, branch_id, ciclo_vida, registro_estado)
    values (v_tenant, btrim(v.contact->>'nombre'), btrim(coalesce(v.contact->>'apellido', '')), coalesce(v.contact->>'email', ''),
            coalesce(v.contact->>'telefono', ''), v_fecha, nullif(v.contact->>'genero', ''), v.branch_id, 'prospecto', 'por_verificar')
    returning id into v_patient;
    v_created := true;
  end if;

  update public.smyl_interview_intakes
  set status = 'accepted', linked_patient_id = v_patient, reviewed_by = v_uid, reviewed_at = clock_timestamp(),
      retention_expires_at = clock_timestamp() + interval '30 days', updated_at = clock_timestamp()
  where id = v.id;
  return jsonb_build_object('ok', true, 'patient_id', v_patient, 'already', false, 'created', v_created, 'has_answers', v.answers is not null);
end;
$$;

-- Clínica: descartar una entrevista enviada (borra contacto y respuestas) -------------------------------------------------------------
create or replace function public.smyl_interview_intake_reject(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_uid uuid := auth.uid();
  v_tenant uuid := public.smyl_current_tenant();
  v public.smyl_interview_intakes;
begin
  if v_uid is null or v_tenant is null or not public.smyl_has_permission(v_tenant, 'patients.manage') then
    raise exception using errcode = '42501', message = 'No tienes permiso para descartar entrevistas iniciales.';
  end if;
  select * into v from public.smyl_interview_intakes where tenant_id = v_tenant and id = p_id for update;
  if not found or not public.smyl_branch_access(v_tenant, v.branch_id) then
    raise exception using errcode = 'P0002', message = 'La entrevista no existe o no tienes acceso.';
  end if;
  if v.status = 'rejected' then return jsonb_build_object('ok', true); end if;
  if v.status <> 'submitted' then
    raise exception using errcode = '23514', message = 'Esta entrevista ya no está por revisar.';
  end if;
  update public.smyl_interview_intakes
  set status = 'rejected', device_hash = null, contact = null, answers = null,
      reviewed_by = v_uid, reviewed_at = clock_timestamp(), purged_at = clock_timestamp(), updated_at = clock_timestamp()
  where id = v.id;
  return jsonb_build_object('ok', true);
end;
$$;

-- Clínica: ya se aplicaron (o se renuncia a aplicar) las respuestas de una entrevista aceptada → borrar la copia temporal ------------------
create or replace function public.smyl_interview_intake_release(p_id uuid)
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
    raise exception using errcode = '42501', message = 'No tienes permiso para cerrar entrevistas iniciales.';
  end if;
  select * into v from public.smyl_interview_intakes where tenant_id = v_tenant and id = p_id for update;
  if not found or not public.smyl_branch_access(v_tenant, v.branch_id) then
    raise exception using errcode = 'P0002', message = 'La entrevista no existe o no tienes acceso.';
  end if;
  if v.status <> 'accepted' then
    raise exception using errcode = '23514', message = 'Esta entrevista no está aceptada.';
  end if;
  if v.purged_at is null then
    update public.smyl_interview_intakes
    set contact = null, answers = null, device_hash = null, purged_at = clock_timestamp(), updated_at = clock_timestamp()
    where id = v.id;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Depuración (reemplaza la de la fase 1; misma firma y grants): ahora también vacía las ACEPTADAS cuya retención venció.
-- Conserva status y linked_patient_id; sigue sin programarse.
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
      and (
        (i.status in ('sent','in_progress','expired') and i.expires_at <= clock_timestamp())
        or (i.status in ('submitted','rejected','revoked','accepted') and i.retention_expires_at <= clock_timestamp())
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
revoke all on function public.smyl_purge_expired_interview_intakes(integer) from public, anon, authenticated;
grant execute on function public.smyl_purge_expired_interview_intakes(integer) to service_role;

-- Permisos ---------------------------------------------------------------------------------------------------------------------
revoke all on function public.smyl_interview_intake_list() from public, anon;
revoke all on function public.smyl_interview_intake_get(uuid) from public, anon;
revoke all on function public.smyl_interview_intake_accept(uuid, boolean, uuid) from public, anon;
revoke all on function public.smyl_interview_intake_reject(uuid) from public, anon;
revoke all on function public.smyl_interview_intake_release(uuid) from public, anon;
grant execute on function public.smyl_interview_intake_list() to authenticated;
grant execute on function public.smyl_interview_intake_get(uuid) to authenticated;
grant execute on function public.smyl_interview_intake_accept(uuid, boolean, uuid) to authenticated;
grant execute on function public.smyl_interview_intake_reject(uuid) to authenticated;
grant execute on function public.smyl_interview_intake_release(uuid) to authenticated;

comment on function public.smyl_interview_intake_accept(uuid, boolean, uuid) is
  'Crea el paciente (prospecto, datos por verificar) o vincula uno existente con una entrevista inicial enviada. Atómica e idempotente; no escribe historia clínica.';

commit;
