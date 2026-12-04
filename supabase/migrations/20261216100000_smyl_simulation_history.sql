-- SMYL · Simulador de sonrisa, fase 2: historial de cada generación de imagen y consentimiento firmado (INTERNO / perfil).
--
-- Qué agrega (aditivo e idempotente; no toca expedientes, notas clínicas ni tablas existentes):
--   1. smyl_simulation_consents    firma en pantalla del paciente (o su tutor) para simulaciones SIN paciente ligado. Inmutable.
--   2. smyl_record_simulation_consent(...)   registra esa firma (cualquier integrante activo de la clínica; el simulador lo usa todo el equipo).
--   3. smyl_simulation_generations  una fila por solicitud de imagen (éxito o error) con prompt, proveedor, modelo, uso, tiempos y consentimiento.
--                                   Solo la escribe la Edge Function (rol de servicio). Después solo cambian el estado (aceptada/descartada) y la calificación.
--   4. smyl_simulation_generation_feedback(...)  aceptar / descartar y calificar «¿Cómo salió?».
--   5. smyl_simulation_cost_summary(from, to)    generaciones y costo estimado por mes y modelo (solo quien administra la clínica).
-- Las simulaciones viven aparte del expediente clínico: aquí no se guarda la imagen resultante ni se escribe en notas.
-- Se aplica a mano en el SQL Editor de SMYL.

begin;

-- ── 1. Consentimientos firmados ─────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.smyl_simulation_consents (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.camila_tenants(id),
  patient_id uuid,
  signer_name text not null check (char_length(btrim(signer_name)) between 2 and 120),
  signer_role text not null check (signer_role in ('paciente', 'tutor')),
  method text not null default 'firma_en_pantalla' check (method in ('firma_en_pantalla')),
  text_version text not null check (char_length(text_version) between 1 and 40),
  document_sha256 text not null check (document_sha256 ~ '^[a-f0-9]{64}$'),
  signature_png text not null check (signature_png like 'data:image/png;base64,%' and char_length(signature_png) <= 400000),
  signature_sha256 text not null check (signature_sha256 ~ '^[a-f0-9]{64}$'),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, patient_id) references public.camila_pacientes (tenant_id, id)
);
create index if not exists smyl_simulation_consents_tenant_idx on public.smyl_simulation_consents (tenant_id, created_at desc);

create or replace function public.smyl_simulation_consents_immutable()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  raise exception using errcode = '55000', message = 'Una autorización firmada del simulador no se modifica ni se elimina.';
end;
$$;
drop trigger if exists smyl_simulation_consents_immutable on public.smyl_simulation_consents;
create trigger smyl_simulation_consents_immutable before update or delete on public.smyl_simulation_consents
  for each row execute function public.smyl_simulation_consents_immutable();

alter table public.smyl_simulation_consents enable row level security;
revoke all on public.smyl_simulation_consents from public, anon, authenticated;
grant select on public.smyl_simulation_consents to authenticated;
grant select, insert on public.smyl_simulation_consents to service_role;

drop policy if exists smyl_simulation_consents_read on public.smyl_simulation_consents;
create policy smyl_simulation_consents_read on public.smyl_simulation_consents for select to authenticated
  using (
    -- Quien la creó solo mientras siga activo en la clínica (una baja ya no ve las firmas que capturó).
    ((created_by = auth.uid() and public.camila_es_miembro(tenant_id)) or public.smyl_has_permission(tenant_id, 'clinic.manage'))
    and (patient_id is null or public.smyl_can_access_patient(tenant_id, patient_id, 'clinical'))
  );

-- ── 2. Registrar la firma ───────────────────────────────────────────────────────────────────────────────────────────────────
-- Quién: cualquier integrante activo de la clínica (camila_es_miembro): el simulador lo usa todo el equipo, incluida recepción.
-- Si se liga a un paciente se exige alcance sobre él en el dominio «patients» (el mismo que abre su ficha), no el permiso suelto.
create or replace function public.smyl_record_simulation_consent(
  p_signer_name text, p_signer_role text, p_text_version text, p_document_sha256 text,
  p_signature_png text, p_signature_sha256 text, p_patient_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_actor uuid := auth.uid();
  v_id uuid;
  v_png_hash text;
  -- Versión del texto → huella SHA-256 (UTF-8) del texto exacto que se mostró. Una versión nueva del texto agrega una fila aquí.
  v_expected_doc text := case p_text_version
    when 'sim-consent-v1' then '8de4889b4f93e3b1ff8bd8c11f793794e63e44ab61889401fd075f999d1bad22'
    else null end;
begin
  if v_actor is null or v_tenant is null or not public.camila_es_miembro(v_tenant) then
    raise exception using errcode = '42501', message = 'No tienes permiso para registrar autorizaciones del simulador.';
  end if;
  if p_patient_id is not null and not (
       exists (select 1 from public.camila_pacientes where tenant_id = v_tenant and id = p_patient_id)
       and public.smyl_can_access_patient(v_tenant, p_patient_id, 'patients')) then
    raise exception using errcode = '42501', message = 'No tienes acceso a este paciente.';
  end if;
  if char_length(btrim(coalesce(p_signer_name, ''))) not between 2 and 120
     or coalesce(p_signer_role, '') not in ('paciente', 'tutor')
     or coalesce(p_text_version, '') !~ '^[A-Za-z0-9._-]{1,40}$'
     or coalesce(p_document_sha256, '') !~ '^[a-f0-9]{64}$'
     or coalesce(p_signature_sha256, '') !~ '^[a-f0-9]{64}$' then
    raise exception using errcode = '22023', message = 'Faltan datos de la autorización o no son válidos.';
  end if;
  if v_expected_doc is null or p_document_sha256 is distinct from v_expected_doc then
    raise exception using errcode = '22023', message = 'El texto de la autorización no corresponde a una versión válida. Actualiza la página.';
  end if;
  if coalesce(p_signature_png, '') !~ '^data:image/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$'
     or char_length(p_signature_png) not between 300 and 400000 then
    raise exception using errcode = '22023', message = 'La firma no es válida. Vuelve a firmar.';
  end if;
  -- La huella declarada debe ser la de los bytes del PNG recibido (no se acepta una huella ajena a la imagen).
  begin
    v_png_hash := encode(sha256(decode(substr(p_signature_png, char_length('data:image/png;base64,') + 1), 'base64')), 'hex');
  exception when others then
    raise exception using errcode = '22023', message = 'La firma no es válida. Vuelve a firmar.';
  end;
  if v_png_hash is distinct from p_signature_sha256 then
    raise exception using errcode = '22023', message = 'La huella de la firma no coincide con la imagen. Vuelve a firmar.';
  end if;
  -- Freno sencillo contra abuso: cada fila pesa hasta 400 KB.
  if (select count(*) from public.smyl_simulation_consents c
       where c.tenant_id = v_tenant and c.created_by = v_actor and c.created_at > now() - interval '1 hour') >= 60 then
    raise exception using errcode = '54000', message = 'Demasiadas firmas en poco tiempo. Espera unos minutos.';
  end if;

  insert into public.smyl_simulation_consents (tenant_id, patient_id, signer_name, signer_role, method, text_version,
    document_sha256, signature_png, signature_sha256, created_by)
  values (v_tenant, p_patient_id, btrim(p_signer_name), p_signer_role, 'firma_en_pantalla', p_text_version,
    p_document_sha256, p_signature_png, p_signature_sha256, v_actor)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.smyl_record_simulation_consent(text, text, text, text, text, text, uuid) from public, anon;
grant execute on function public.smyl_record_simulation_consent(text, text, text, text, text, text, uuid) to authenticated;

-- ── 3. Historial de generaciones ────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.smyl_simulation_generations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.camila_tenants(id),
  actor_id uuid,
  patient_id uuid,
  consent_id uuid,
  consent_attested_at timestamptz,
  patient_ai_permission text check (patient_ai_permission is null or patient_ai_permission in ('allowed', 'missing', 'revoked', 'unavailable')),
  request_id text not null check (char_length(request_id) between 1 and 120),
  request_reason text check (request_reason is null or char_length(request_reason) <= 80),
  contract_version text check (contract_version is null or char_length(contract_version) <= 40),
  params jsonb not null default '{}'::jsonb check (jsonb_typeof(params) = 'object'),
  prompt text check (prompt is null or char_length(prompt) <= 20000),
  prompt_sha256 text check (prompt_sha256 is null or prompt_sha256 ~ '^[a-f0-9]{64}$'),
  provider text check (provider is null or char_length(provider) <= 40),
  model text check (model is null or char_length(model) <= 120),
  quality text check (quality is null or char_length(quality) <= 40),
  provider_request_id text check (provider_request_id is null or char_length(provider_request_id) <= 120),
  elapsed_ms integer check (elapsed_ms is null or elapsed_ms >= 0),
  usage jsonb check (usage is null or jsonb_typeof(usage) = 'object'),
  input_bytes integer check (input_bytes is null or input_bytes >= 0),
  output_bytes integer check (output_bytes is null or output_bytes >= 0),
  outcome text not null check (outcome in ('success', 'error')),
  error_code text check (error_code is null or char_length(error_code) <= 80),
  status text not null default 'generated' check (status in ('generated', 'failed', 'accepted', 'discarded')),
  status_at timestamptz,
  rating text check (rating is null or rating in ('up', 'down')),
  rating_reason text check (rating_reason is null or rating_reason in ('no_quito_aparato', 'cambio_encia', 'cambio_rostro', 'tono_incorrecto', 'dientes_alterados', 'poco_cambio', 'otro')),
  rating_note text check (rating_note is null or char_length(rating_note) <= 300),
  rated_by uuid,
  rated_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenant_id, request_id),
  check (rating_reason is null or rating = 'down'),
  check (rating is not null or (rating_note is null and rated_at is null)),
  foreign key (tenant_id, consent_id) references public.smyl_simulation_consents (tenant_id, id),
  foreign key (tenant_id, patient_id) references public.camila_pacientes (tenant_id, id)
);
create index if not exists smyl_simulation_generations_tenant_idx on public.smyl_simulation_generations (tenant_id, created_at desc);

-- Solo cambian el estado y la calificación. El estado avanza una vez: generated → accepted | discarded; failed no cambia.
-- Solo una imagen generada con éxito puede calificarse. No se borra nada.
create or replace function public.smyl_simulation_generations_guard()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_open text[] := array['status', 'status_at', 'rating', 'rating_reason', 'rating_note', 'rated_by', 'rated_at'];
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '55000', message = 'El historial de simulaciones no se elimina.';
  end if;
  if (to_jsonb(new) - v_open) is distinct from (to_jsonb(old) - v_open) then
    raise exception using errcode = '55000', message = 'El historial de simulaciones solo admite cambiar el estado y la calificación.';
  end if;
  if new.status is distinct from old.status then
    if old.status <> 'generated' or new.status not in ('accepted', 'discarded') then
      raise exception using errcode = '55000', message = 'Esta simulación ya tiene un estado final.';
    end if;
    new.status_at := now();
  elsif new.status_at is distinct from old.status_at then
    raise exception using errcode = '55000', message = 'La fecha del estado no se edita.';
  end if;
  if (new.rating, new.rating_reason, new.rating_note) is distinct from (old.rating, old.rating_reason, old.rating_note)
     and old.outcome <> 'success' then
    raise exception using errcode = '55000', message = 'Solo se califica una imagen que sí se generó.';
  end if;
  return new;
end;
$$;
drop trigger if exists smyl_simulation_generations_guard on public.smyl_simulation_generations;
create trigger smyl_simulation_generations_guard before update or delete on public.smyl_simulation_generations
  for each row execute function public.smyl_simulation_generations_guard();

alter table public.smyl_simulation_generations enable row level security;
revoke all on public.smyl_simulation_generations from public, anon, authenticated;
grant select on public.smyl_simulation_generations to authenticated;
grant select, insert on public.smyl_simulation_generations to service_role;

drop policy if exists smyl_simulation_generations_read on public.smyl_simulation_generations;
create policy smyl_simulation_generations_read on public.smyl_simulation_generations for select to authenticated
  using (
    public.smyl_has_permission(tenant_id, 'clinical.read')
    and (patient_id is null or public.smyl_can_access_patient(tenant_id, patient_id, 'clinical'))
  );

-- ── 4. Aceptar / descartar y calificar ──────────────────────────────────────────────────────────────────────────────────────
-- Estado: lo cambia quien generó la imagen o quien tiene clinical.write. Calificar exige clinical.write.
-- Con paciente ligado se respeta su alcance (quien generó puede además usar el alcance de «patients»).
create or replace function public.smyl_simulation_generation_feedback(
  p_request_id text, p_status text default null, p_rating text default null, p_reason text default null, p_note text default null)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_actor uuid := auth.uid();
  v_row public.smyl_simulation_generations%rowtype;
  v_writer boolean;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_actor is null or v_tenant is null then
    raise exception using errcode = '42501', message = 'Inicia sesión para continuar.';
  end if;
  if p_status is null and p_rating is null then
    raise exception using errcode = '22023', message = 'No hay nada que registrar.';
  end if;
  if p_status is not null and p_status not in ('accepted', 'discarded') then
    raise exception using errcode = '22023', message = 'Estado no válido.';
  end if;
  if p_rating is not null and p_rating not in ('up', 'down') then
    raise exception using errcode = '22023', message = 'Calificación no válida.';
  end if;
  if p_reason is not null and (p_rating is distinct from 'down' or p_reason not in
       ('no_quito_aparato', 'cambio_encia', 'cambio_rostro', 'tono_incorrecto', 'dientes_alterados', 'poco_cambio', 'otro')) then
    raise exception using errcode = '22023', message = 'Motivo no válido.';
  end if;
  if v_note is not null and (p_rating is null or char_length(v_note) > 300) then
    raise exception using errcode = '22023', message = 'La nota no es válida.';
  end if;

  select * into v_row from public.smyl_simulation_generations g
   where g.tenant_id = v_tenant and g.request_id = left(coalesce(p_request_id, ''), 120)
   for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'No se encontró esa simulación.';
  end if;

  v_writer := public.smyl_has_permission(v_tenant, 'clinical.write');
  if v_row.patient_id is not null and not (
       public.smyl_can_access_patient(v_tenant, v_row.patient_id, 'clinical')
       or (v_row.actor_id = v_actor and public.smyl_can_access_patient(v_tenant, v_row.patient_id, 'patients'))) then
    raise exception using errcode = '42501', message = 'No tienes acceso a este paciente.';
  end if;
  if p_status is not null and not (v_row.actor_id = v_actor or v_writer) then
    raise exception using errcode = '42501', message = 'No tienes permiso para cambiar esta simulación.';
  end if;
  if p_rating is not null and not v_writer then
    raise exception using errcode = '42501', message = 'No tienes permiso para calificar simulaciones.';
  end if;
  if p_rating is not null and v_row.outcome <> 'success' then
    raise exception using errcode = '22023', message = 'Solo se califica una imagen que sí se generó.';
  end if;
  if p_status is not null and v_row.status <> p_status and v_row.status <> 'generated' then
    raise exception using errcode = '55000', message = 'Esta simulación ya tiene un estado final.';
  end if;

  update public.smyl_simulation_generations g set
    status = coalesce(p_status, g.status),
    rating = coalesce(p_rating, g.rating),
    rating_reason = case when p_rating is null then g.rating_reason when p_rating = 'down' then p_reason else null end,
    rating_note = case when p_rating is null then g.rating_note else v_note end,
    rated_by = case when p_rating is null then g.rated_by else v_actor end,
    rated_at = case when p_rating is null then g.rated_at else now() end
   where g.id = v_row.id;
end;
$$;
revoke all on function public.smyl_simulation_generation_feedback(text, text, text, text, text) from public, anon;
grant execute on function public.smyl_simulation_generation_feedback(text, text, text, text, text) to authenticated;

-- ── 5. Costo real por mes y modelo (medir 0.7) ──────────────────────────────────────────────────────────────────────────────
-- Costo estimado = imágenes generadas con éxito × precio por imagen vigente ese día (smyl_provider_prices, métrica «image»).
-- Si falta el precio de algún mes/modelo, el costo sale vacío (null) y no se inventa.
create or replace function public.smyl_simulation_cost_summary(p_from date, p_to date)
returns table (month date, provider text, model text, generations bigint, successes bigint, errors bigint,
               accepted bigint, discarded bigint, cost_mxn numeric)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'clinic.manage') then
    raise exception using errcode = '42501', message = 'No tienes permiso para ver el costo de las simulaciones.';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 800 then
    raise exception using errcode = '22023', message = 'Elige un rango de fechas válido (hasta 800 días).';
  end if;
  return query
  select date_trunc('month', x.created_at at time zone 'UTC')::date,
         x.provider, x.model,
         count(*)::bigint,
         count(*) filter (where x.outcome = 'success')::bigint,
         count(*) filter (where x.outcome = 'error')::bigint,
         count(*) filter (where x.status = 'accepted')::bigint,
         count(*) filter (where x.status = 'discarded')::bigint,
         case
           when count(*) filter (where x.outcome = 'success') = 0 then 0::numeric
           when bool_or(x.outcome = 'success' and x.unit is null) then null::numeric
           else sum(x.unit) filter (where x.outcome = 'success')
         end
    from (
      select g.created_at, g.provider, g.model, g.outcome, g.status,
             public.smyl_price_per_unit_mxn(g.provider, g.model, 'image', (g.created_at at time zone 'UTC')::date) as unit
        from public.smyl_simulation_generations g
       where g.tenant_id = v_tenant
         and g.created_at >= p_from::timestamptz
         and g.created_at < (p_to + 1)::timestamptz
    ) x
   group by 1, x.provider, x.model
   order by 1 desc, x.provider, x.model;
end;
$$;
revoke all on function public.smyl_simulation_cost_summary(date, date) from public, anon;
grant execute on function public.smyl_simulation_cost_summary(date, date) to authenticated;

commit;
