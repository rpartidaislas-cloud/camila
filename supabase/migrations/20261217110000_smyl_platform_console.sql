-- SMYL · Consola de la plataforma (API privada servidor a servidor para el dueño de SMYL, desde LANA).
--
-- Propósito: que la consola del dueño de la plataforma vea TODAS las clínicas de SMYL como clientes (plan, estado,
-- vencimiento, suscripción, conteos) y actúe sobre ellas (suspender / reactivar), más un registro de prospectos
-- comerciales (clínicas que podrían comprar SMYL; NO son pacientes). SMYL es el dueño de los datos y TODA mutación queda
-- en una bitácora que no se puede editar ni borrar.
--
-- Qué NUNCA sale de aquí: datos de pacientes, contenido clínico, chats, secretos ni valores de configuración
-- (camila_tenants.config no se devuelve; solo un booleano «lana_connected»). Solo se devuelven datos de la clínica como
-- cliente y conteos agregados.
--
-- Acceso: SOLO el rol de servicio (la Edge Function `smyl-platform`, que valida un secreto compartido). Las tablas tienen
-- RLS sin políticas y sin permisos para anon/authenticated; las funciones no se ejecutan desde el navegador.
--
-- Qué crea (todo aditivo e idempotente):
--   * smyl_platform_leads        prospectos comerciales de SMYL.
--   * smyl_platform_audit        bitácora solo de agregado (trigger bloquea UPDATE, DELETE y TRUNCATE).
--   * smyl_platform_clinics()                              una entrada por clínica, en un solo jsonb.
--   * smyl_platform_set_tenant_active(uuid,boolean,text,text)   suspende / reactiva (activo) y audita.
--   * smyl_platform_leads_list()                           hasta 500 prospectos, el más reciente primero.
--   * smyl_platform_lead_save(jsonb,text)                  alta / edición con lista blanca de campos y bitácora.
--
-- Requiere 20261215100000 (activo = false es suspensión administrativa). Aplicar a mano en Supabase → SQL Editor.
-- No borra ni reescribe datos existentes. Escala esperada: cientos de clínicas (consultas por conjuntos, sin bucles).

begin;

-- 1. Prospectos comerciales ---------------------------------------------------------------------------------------------
create table if not exists public.smyl_platform_leads (
  id uuid primary key default gen_random_uuid(),
  nombre text not null check (char_length(btrim(nombre)) between 1 and 120),
  clinica text not null default '' check (char_length(clinica) <= 160),
  telefono text not null default '' check (char_length(telefono) <= 30),
  email text not null default '' check (char_length(email) <= 200),
  ciudad text not null default '' check (char_length(ciudad) <= 120),
  origen text not null default 'otro' check (origen in ('sitio', 'whatsapp', 'referido', 'registro', 'otro')),
  etapa text not null default 'nuevo' check (etapa in ('nuevo', 'contactado', 'demo', 'prueba', 'convertido', 'descartado')),
  siguiente_accion text not null default '' check (char_length(siguiente_accion) <= 300),
  demo_at timestamptz,
  notas text not null default '' check (char_length(notas) <= 2000),
  tenant_id uuid references public.camila_tenants(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint smyl_platform_leads_contacto check (telefono <> '' or email <> '')
);
create index if not exists smyl_platform_leads_etapa_idx on public.smyl_platform_leads (etapa, updated_at desc);
-- Un mismo correo no se registra dos veces como prospecto vivo (los descartados no estorban y pueden volver a entrar).
create unique index if not exists smyl_platform_leads_email_uidx on public.smyl_platform_leads (lower(email))
  where email <> '' and etapa <> 'descartado';

alter table public.smyl_platform_leads enable row level security;
revoke all on public.smyl_platform_leads from public, anon, authenticated;
grant select, insert, update on public.smyl_platform_leads to service_role;

-- 2. Bitácora de la consola (solo agregar) ------------------------------------------------------------------------------
create table if not exists public.smyl_platform_audit (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  actor text not null check (char_length(actor) between 1 and 200),
  action text not null check (action in ('clinic_suspend', 'clinic_reactivate', 'lead_create', 'lead_update')),
  tenant_id uuid,
  lead_id uuid,
  motivo text,
  before jsonb,
  after jsonb
);
create index if not exists smyl_platform_audit_tenant_idx on public.smyl_platform_audit (tenant_id, created_at desc);

alter table public.smyl_platform_audit enable row level security;
revoke all on public.smyl_platform_audit from public, anon, authenticated;
grant select, insert on public.smyl_platform_audit to service_role;

create or replace function public.smyl_platform_audit_immutable()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
  raise exception using errcode = '55000', message = 'La bitácora de la consola no se puede modificar ni borrar.';
end;
$$;
revoke all on function public.smyl_platform_audit_immutable() from public, anon, authenticated;
drop trigger if exists smyl_platform_audit_no_change on public.smyl_platform_audit;
create trigger smyl_platform_audit_no_change before update or delete on public.smyl_platform_audit
  for each row execute function public.smyl_platform_audit_immutable();
drop trigger if exists smyl_platform_audit_no_truncate on public.smyl_platform_audit;
create trigger smyl_platform_audit_no_truncate before truncate on public.smyl_platform_audit
  for each statement execute function public.smyl_platform_audit_immutable();

-- 3. Clínicas como clientes ---------------------------------------------------------------------------------------------
-- Una sola consulta por conjuntos. Devuelve únicamente datos de la clínica y conteos; nunca config ni datos de pacientes.
-- «team» cuenta las filas activas de camila_usuarios de la clínica (incluye al titular si tiene fila propia).
-- last_activity = último inicio de sesión (solo auth.users.last_sign_in_at) del titular y del personal ACTIVO.
create or replace function public.smyl_platform_clinics()
returns jsonb
language sql stable security definer set search_path = pg_catalog, public as $$
  with br as (
    select tenant_id, count(*)::int n from public.smyl_branches where active group by tenant_id
  ), tm as (
    select tenant_id, count(*)::int n from public.camila_usuarios where activo group by tenant_id
  ), pt as (
    select tenant_id, count(*)::int n from public.camila_pacientes group by tenant_id
  ), act as (
    select x.tenant_id, max(x.at) at from (
      select t.id tenant_id, u.last_sign_in_at at from public.camila_tenants t join auth.users u on u.id = t.id
      union all
      select cu.tenant_id, u.last_sign_in_at from public.camila_usuarios cu join auth.users u on u.id = cu.id where cu.activo
    ) x group by x.tenant_id
  ), bill as (
    select distinct on (s.tenant_id) s.tenant_id, s.environment, s.status, s.plan_key, s.periodo, s.next_charge_date,
           s.period_end_date, s.cancel_at_period_end
    from public.smyl_billing_subscriptions s
    order by s.tenant_id, (s.environment = 'production') desc
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id,
    'nombre', t.nombre,
    'email', t.email,
    'plan', t.plan,
    'activo', t.activo,
    'vence_en', t.vence_en,
    'created_at', t.created_at,
    'branches', coalesce(br.n, 0),
    'team', coalesce(tm.n, 0),
    'patients', coalesce(pt.n, 0),
    'last_activity', act.at,
    'lana_connected', (
      coalesce(t.config #>> '{integraciones,lana,api_key_ciphertext}', '') <> ''
      and coalesce(t.config #>> '{integraciones,lana,api_key_iv}', '') <> ''
      and coalesce(t.config #>> '{integraciones,lana,fingerprint}', '') <> ''
    ),
    'billing', case when bill.tenant_id is null then null else jsonb_build_object(
      'environment', bill.environment, 'status', bill.status, 'plan_key', bill.plan_key, 'periodo', bill.periodo,
      'next_charge_date', bill.next_charge_date, 'period_end_date', bill.period_end_date,
      'cancel_at_period_end', bill.cancel_at_period_end) end
  ) order by t.created_at desc nulls last, t.id), '[]'::jsonb)
  from public.camila_tenants t
  left join br on br.tenant_id = t.id
  left join tm on tm.tenant_id = t.id
  left join pt on pt.tenant_id = t.id
  left join act on act.tenant_id = t.id
  left join bill on bill.tenant_id = t.id
$$;
revoke all on function public.smyl_platform_clinics() from public, anon, authenticated;
grant execute on function public.smyl_platform_clinics() to service_role;

-- 4. Suspender / reactivar ----------------------------------------------------------------------------------------------
-- El guardián de cuota (camila_proteger_cuota_tenant) solo frena a authenticated/anon; esta función es security definer
-- (corre como su dueño), así que puede cambiar activo. Repetir el mismo estado no cambia nada ni escribe bitácora.
create or replace function public.smyl_platform_set_tenant_active(p_tenant uuid, p_activo boolean, p_motivo text, p_actor text)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_motivo text := btrim(coalesce(p_motivo, ''));
  v_actor text := btrim(coalesce(p_actor, ''));
  v_before boolean;
begin
  if p_activo is null then raise exception using errcode = '22023', message = 'Indica si la clínica debe quedar activa o suspendida.'; end if;
  if char_length(v_motivo) < 3 or char_length(v_motivo) > 500 then
    raise exception using errcode = '22023', message = 'El motivo debe tener entre 3 y 500 caracteres.';
  end if;
  if char_length(v_actor) < 1 or char_length(v_actor) > 200 then
    raise exception using errcode = '22023', message = 'Falta quién realiza la acción.';
  end if;
  select t.activo into v_before from public.camila_tenants t where t.id = p_tenant for update;
  if not found then raise exception using errcode = 'P0002', message = 'La clínica no existe.'; end if;
  if v_before is not distinct from p_activo then
    return jsonb_build_object('changed', false, 'activo', v_before);
  end if;
  update public.camila_tenants set activo = p_activo where id = p_tenant;
  insert into public.smyl_platform_audit (actor, action, tenant_id, motivo, before, after)
  values (v_actor, case when p_activo then 'clinic_reactivate' else 'clinic_suspend' end, p_tenant, v_motivo,
          jsonb_build_object('activo', v_before), jsonb_build_object('activo', p_activo));
  return jsonb_build_object('changed', true, 'activo', p_activo);
end;
$$;
revoke all on function public.smyl_platform_set_tenant_active(uuid, boolean, text, text) from public, anon, authenticated;
grant execute on function public.smyl_platform_set_tenant_active(uuid, boolean, text, text) to service_role;

-- 5. Prospectos ---------------------------------------------------------------------------------------------------------
create or replace function public.smyl_platform_lead_snapshot(l public.smyl_platform_leads)
returns jsonb language sql immutable set search_path = pg_catalog, public as $$
  select jsonb_build_object('nombre', l.nombre, 'clinica', l.clinica, 'telefono', l.telefono, 'email', l.email,
    'ciudad', l.ciudad, 'origen', l.origen, 'etapa', l.etapa, 'siguiente_accion', l.siguiente_accion,
    'demo_at', l.demo_at, 'notas', l.notas, 'tenant_id', l.tenant_id)
$$;
revoke all on function public.smyl_platform_lead_snapshot(public.smyl_platform_leads) from public, anon, authenticated;

create or replace function public.smyl_platform_leads_list()
returns jsonb
language sql stable security definer set search_path = pg_catalog, public as $$
  select coalesce(jsonb_agg(to_jsonb(x) order by x.updated_at desc, x.id), '[]'::jsonb)
  from (select * from public.smyl_platform_leads order by updated_at desc, id limit 500) x
$$;
revoke all on function public.smyl_platform_leads_list() from public, anon, authenticated;
grant execute on function public.smyl_platform_leads_list() to service_role;

-- Con «id» edita (solo los campos de la lista blanca que vengan en p_lead; el resto se conserva); sin «id» crea.
-- Si la edición no cambia nada, devuelve el prospecto tal cual: sin tocar updated_at y sin bitácora.
-- Las longitudes, etapa y origen los exige la propia tabla (check); un correo repetido de un prospecto vivo, el índice único.
create or replace function public.smyl_platform_lead_save(p_lead jsonb, p_actor text)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_actor text := btrim(coalesce(p_actor, ''));
  v_id uuid;
  v_old public.smyl_platform_leads;
  v_new public.smyl_platform_leads;
  v_tenant uuid;
  v_has_tenant boolean;
begin
  if char_length(v_actor) < 1 or char_length(v_actor) > 200 then
    raise exception using errcode = '22023', message = 'Falta quién realiza la acción.';
  end if;
  if p_lead is null or jsonb_typeof(p_lead) <> 'object' then
    raise exception using errcode = '22023', message = 'Los datos del prospecto no son válidos.';
  end if;
  v_has_tenant := p_lead ? 'tenant_id';
  if v_has_tenant then
    v_tenant := nullif(btrim(coalesce(p_lead ->> 'tenant_id', '')), '')::uuid;
    if v_tenant is not null and not exists (select 1 from public.camila_tenants t where t.id = v_tenant) then
      raise exception using errcode = 'P0002', message = 'La clínica indicada no existe.';
    end if;
  end if;
  if coalesce(p_lead ->> 'id', '') <> '' then
    v_id := (p_lead ->> 'id')::uuid;
    select * into v_old from public.smyl_platform_leads where id = v_id for update;
    if not found then raise exception using errcode = 'P0002', message = 'El prospecto no existe.'; end if;
    -- Se calcula el resultado en memoria: si no cambia nada, no se actualiza (no se mueve updated_at) ni se audita.
    v_new := v_old;
    if p_lead ? 'nombre' then v_new.nombre := btrim(coalesce(p_lead ->> 'nombre', '')); end if;
    if p_lead ? 'clinica' then v_new.clinica := btrim(coalesce(p_lead ->> 'clinica', '')); end if;
    if p_lead ? 'telefono' then v_new.telefono := btrim(coalesce(p_lead ->> 'telefono', '')); end if;
    if p_lead ? 'email' then v_new.email := lower(btrim(coalesce(p_lead ->> 'email', ''))); end if;
    if p_lead ? 'ciudad' then v_new.ciudad := btrim(coalesce(p_lead ->> 'ciudad', '')); end if;
    if p_lead ? 'origen' then v_new.origen := coalesce(p_lead ->> 'origen', ''); end if;
    if p_lead ? 'etapa' then v_new.etapa := coalesce(p_lead ->> 'etapa', ''); end if;
    if p_lead ? 'siguiente_accion' then v_new.siguiente_accion := btrim(coalesce(p_lead ->> 'siguiente_accion', '')); end if;
    if p_lead ? 'demo_at' then v_new.demo_at := nullif(btrim(coalesce(p_lead ->> 'demo_at', '')), '')::timestamptz; end if;
    if p_lead ? 'notas' then v_new.notas := btrim(coalesce(p_lead ->> 'notas', '')); end if;
    if v_has_tenant then v_new.tenant_id := v_tenant; end if;
    if public.smyl_platform_lead_snapshot(v_new) = public.smyl_platform_lead_snapshot(v_old) then
      return to_jsonb(v_old);
    end if;
    update public.smyl_platform_leads l set
      nombre = v_new.nombre, clinica = v_new.clinica, telefono = v_new.telefono, email = v_new.email, ciudad = v_new.ciudad,
      origen = v_new.origen, etapa = v_new.etapa, siguiente_accion = v_new.siguiente_accion, demo_at = v_new.demo_at,
      notas = v_new.notas, tenant_id = v_new.tenant_id, updated_at = now()
    where l.id = v_id returning * into v_new;
    insert into public.smyl_platform_audit (actor, action, lead_id, tenant_id, before, after)
    values (v_actor, 'lead_update', v_id, v_new.tenant_id, public.smyl_platform_lead_snapshot(v_old), public.smyl_platform_lead_snapshot(v_new));
  else
    insert into public.smyl_platform_leads (nombre, clinica, telefono, email, ciudad, origen, etapa, siguiente_accion, demo_at, notas, tenant_id)
    values (
      btrim(coalesce(p_lead ->> 'nombre', '')),
      btrim(coalesce(p_lead ->> 'clinica', '')),
      btrim(coalesce(p_lead ->> 'telefono', '')),
      lower(btrim(coalesce(p_lead ->> 'email', ''))),
      btrim(coalesce(p_lead ->> 'ciudad', '')),
      coalesce(nullif(p_lead ->> 'origen', ''), 'otro'),
      coalesce(nullif(p_lead ->> 'etapa', ''), 'nuevo'),
      btrim(coalesce(p_lead ->> 'siguiente_accion', '')),
      nullif(btrim(coalesce(p_lead ->> 'demo_at', '')), '')::timestamptz,
      btrim(coalesce(p_lead ->> 'notas', '')),
      v_tenant)
    returning * into v_new;
    insert into public.smyl_platform_audit (actor, action, lead_id, tenant_id, before, after)
    values (v_actor, 'lead_create', v_new.id, v_new.tenant_id, null, public.smyl_platform_lead_snapshot(v_new));
  end if;
  return to_jsonb(v_new);
end;
$$;
revoke all on function public.smyl_platform_lead_save(jsonb, text) from public, anon, authenticated;
grant execute on function public.smyl_platform_lead_save(jsonb, text) to service_role;

commit;
