-- SMYL · Marca de clínica «interna / de prueba» para la consola de la plataforma.
--
-- Propósito: que el dueño de SMYL pueda ocultar de la cartera de clientes las clínicas internas y las cuentas de prueba
-- automatizadas. La marca solo la cambia la consola (rol de servicio); una clínica NUNCA puede cambiarla.
--
-- Qué hace (todo aditivo e idempotente; no borra ni reescribe datos clínicos):
--   1. camila_tenants.is_internal (boolean, por defecto false) e internal_marked_at (timestamptz, nulo).
--   2. Redefine el guardián camila_proteger_cuota_tenant() (última definición: 20261026240000) copiando su cuerpo y
--      agregando solo la protección de las dos columnas nuevas frente a authenticated/anon (el titular puede actualizar
--      su propia fila por RLS; sin esto podría quitarse la marca).
--   3. Relleno inicial: SOLO las cuentas cuyo correo termina en «.invalid» (incluye «@example.invalid»), que son las
--      cuentas de prueba automatizadas. Se calcula con lower(coalesce(email,'')) like '%.invalid'. NO se marcan
--      automáticamente las cuentas sin nombre ni la llamada «dr»: eso lo decide el dueño a mano desde la consola.
--      Solo pone true; nunca desmarca.
--   4. Amplía el CHECK de smyl_platform_audit.action con 'clinic_mark_internal' y 'clinic_unmark_internal'.
--   5. smyl_platform_set_tenant_internal(uuid, boolean, text, text): marca / desmarca y audita (solo rol de servicio).
--   6. smyl_platform_clinics() devuelve además «internal» e «internal_marked_at» (misma forma, sin config ni pacientes).
--
-- Requiere 20261217110000. Aplicar a mano en Supabase → SQL Editor. Solo cambia la función `smyl-platform` (la protección es de base).

begin;

-- 1. Columnas -----------------------------------------------------------------------------------------------------------
alter table public.camila_tenants add column if not exists is_internal boolean not null default false;
alter table public.camila_tenants add column if not exists internal_marked_at timestamptz;

-- 2. Guardián de cuota: cuerpo idéntico al de 20261026240000 + las dos columnas nuevas ----------------------------------
create or replace function public.camila_proteger_cuota_tenant()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_limites constant jsonb := '{"esencial":15,"profesional":40,"premium":100}'::jsonb;
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.plan is null or not (v_limites ? new.plan) then
      new.plan := 'profesional';
    end if;
    new.limite_diagnosticos := (v_limites ->> new.plan)::integer;
    new.diagnosticos_usados := 0;
    new.activo := true;
    if new.vence_en is null or new.vence_en > now() + interval '32 days' then
      new.vence_en := now() + interval '1 month';
    end if;
    new.stripe_customer_id := null;
    new.stripe_subscription_id := null;
    new.is_internal := false;
    new.internal_marked_at := null;
  else
    new.id := old.id;
    new.plan := old.plan;
    new.limite_diagnosticos := old.limite_diagnosticos;
    new.diagnosticos_usados := old.diagnosticos_usados;
    new.activo := old.activo;
    new.vence_en := old.vence_en;
    new.stripe_customer_id := old.stripe_customer_id;
    new.stripe_subscription_id := old.stripe_subscription_id;
    new.created_at := old.created_at;
    new.is_internal := old.is_internal;
    new.internal_marked_at := old.internal_marked_at;
  end if;
  return new;
end;
$$;

drop trigger if exists camila_proteger_cuota_tenant on public.camila_tenants;
create trigger camila_proteger_cuota_tenant
  before insert or update on public.camila_tenants
  for each row execute function public.camila_proteger_cuota_tenant();

-- 3. Relleno inicial (solo pone true; correos terminados en .invalid) ---------------------------------------------------
update public.camila_tenants
   set is_internal = true, internal_marked_at = now()
 where is_internal = false
   and (lower(coalesce(email, '')) like '%@example.invalid' or lower(coalesce(email, '')) like '%.invalid');

-- 4. Bitácora: acciones nuevas ------------------------------------------------------------------------------------------
alter table public.smyl_platform_audit drop constraint if exists smyl_platform_audit_action_check;
alter table public.smyl_platform_audit add constraint smyl_platform_audit_action_check
  check (action in ('clinic_suspend', 'clinic_reactivate', 'lead_create', 'lead_update', 'clinic_mark_internal', 'clinic_unmark_internal'));

-- 5. Marcar / desmarcar -------------------------------------------------------------------------------------------------
-- Repetir el mismo estado no cambia nada ni escribe bitácora. El guardián solo frena a authenticated/anon; esta función
-- es security definer (corre como su dueño) y puede cambiar la marca.
create or replace function public.smyl_platform_set_tenant_internal(p_tenant uuid, p_internal boolean, p_motivo text, p_actor text)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_motivo text := btrim(coalesce(p_motivo, ''));
  v_actor text := btrim(coalesce(p_actor, ''));
  v_before boolean;
begin
  if p_internal is null then raise exception using errcode = '22023', message = 'Indica si la clínica debe marcarse como interna o no.'; end if;
  if char_length(v_motivo) < 3 or char_length(v_motivo) > 500 then
    raise exception using errcode = '22023', message = 'El motivo debe tener entre 3 y 500 caracteres.';
  end if;
  if char_length(v_actor) < 1 or char_length(v_actor) > 200 then
    raise exception using errcode = '22023', message = 'Falta quién realiza la acción.';
  end if;
  select t.is_internal into v_before from public.camila_tenants t where t.id = p_tenant for update;
  if not found then raise exception using errcode = 'P0002', message = 'La clínica no existe.'; end if;
  if v_before is not distinct from p_internal then
    return jsonb_build_object('changed', false, 'internal', v_before);
  end if;
  update public.camila_tenants
     set is_internal = p_internal, internal_marked_at = case when p_internal then now() else null end
   where id = p_tenant;
  insert into public.smyl_platform_audit (actor, action, tenant_id, motivo, before, after)
  values (v_actor, case when p_internal then 'clinic_mark_internal' else 'clinic_unmark_internal' end, p_tenant, v_motivo,
          jsonb_build_object('is_internal', v_before), jsonb_build_object('is_internal', p_internal));
  return jsonb_build_object('changed', true, 'internal', p_internal);
end;
$$;
revoke all on function public.smyl_platform_set_tenant_internal(uuid, boolean, text, text) from public, anon, authenticated;
grant execute on function public.smyl_platform_set_tenant_internal(uuid, boolean, text, text) to service_role;

-- 6. Clínicas como clientes (cuerpo de 20261217110000 + internal / internal_marked_at) ---------------------------------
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
    'internal', t.is_internal,
    'internal_marked_at', t.internal_marked_at,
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

commit;
