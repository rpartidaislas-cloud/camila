-- SMYL · Umbral de diferencias de caja y «revisado por» — PEGAR EN EL SQL EDITOR DE SUPABASE (proyecto de SMYL), UNA VEZ.
-- Aditivo e idempotente: si lo repites no pasa nada. Aplícalo ANTES de publicar la web.

-- SMYL · Caja: umbral de diferencias y «revisado por» en los cortes.
-- Antes un corte con una diferencia grande se veía igual que uno que cuadró. Ahora la clínica define un monto (umbral): un corte cuya diferencia
-- (suma de las diferencias de TODAS las formas de pago, en valor absoluto) lo supera queda «Por revisar» hasta que un supervisor de caja lo revise
-- y deje cómo se explicó. Quien abrió o cerró esa caja no puede revisar su propio corte (solo el titular de la clínica puede).
--   * smyl_finance_settings.cash_variance_threshold (default $100; 0 = todo corte con diferencia queda por revisar). Escribe smyl_set_cash_variance_threshold (finance.manage, auditado).
--   * smyl_cash_reviews: un registro por corte revisado. Solo se escribe con smyl_review_cash_cut (finance.cash.supervise, auditado).
-- Aditiva e idempotente: no cambia cortes, pagos ni cajas existentes.

begin;

alter table public.smyl_finance_settings
  add column if not exists cash_variance_threshold numeric(12,2) not null default 100 check (cash_variance_threshold >= 0 and cash_variance_threshold <= 1000000);

-- Diferencia de un corte: suma de las diferencias absolutas por forma de pago (cortes con conciliación estructurada) o la del efectivo (cortes anteriores).
create or replace function public.smyl_cash_cut_difference(p_session public.smyl_cash_sessions)
returns numeric language sql stable set search_path = pg_catalog, public as $$
  select case
    when jsonb_typeof(p_session.close_reconciliation -> 'methods') = 'array' and jsonb_array_length(p_session.close_reconciliation -> 'methods') > 0
      then coalesce((select sum(abs(coalesce((m ->> 'variance')::numeric, 0))) from jsonb_array_elements(p_session.close_reconciliation -> 'methods') m), 0)
    else abs(coalesce(p_session.variance, 0))
  end
$$;
revoke all on function public.smyl_cash_cut_difference(public.smyl_cash_sessions) from public, anon;
grant execute on function public.smyl_cash_cut_difference(public.smyl_cash_sessions) to authenticated;

create or replace function public.smyl_set_cash_variance_threshold(p_amount numeric)
returns numeric language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_before numeric;
  v_amount numeric(12,2) := round(coalesce(p_amount, 0), 2);
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'finance.manage') then
    raise exception using errcode = '42501', message = 'Sin permiso para cambiar el umbral de diferencias de caja.';
  end if;
  if v_amount < 0 or v_amount > 1000000 then
    raise exception using errcode = '22003', message = 'El monto no es válido.';
  end if;
  select s.cash_variance_threshold into v_before from public.smyl_finance_settings s where s.tenant_id = v_tenant;
  insert into public.smyl_finance_settings (tenant_id, cash_variance_threshold, updated_by, updated_at)
  values (v_tenant, v_amount, auth.uid(), now())
  on conflict (tenant_id) do update set cash_variance_threshold = excluded.cash_variance_threshold, updated_by = excluded.updated_by, updated_at = excluded.updated_at;
  insert into public.smyl_audit_events (tenant_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values (v_tenant, auth.uid(), case when v_before is null then 'insert' else 'update' end, 'cash_variance_threshold', v_tenant::text,
          case when v_before is null then null else jsonb_build_object('cash_variance_threshold', v_before) end, jsonb_build_object('cash_variance_threshold', v_amount));
  return v_amount;
end;
$$;
revoke all on function public.smyl_set_cash_variance_threshold(numeric) from public, anon;
grant execute on function public.smyl_set_cash_variance_threshold(numeric) to authenticated;

create table if not exists public.smyl_cash_reviews (
  tenant_id uuid not null references public.camila_tenants(id) on delete cascade,
  session_id uuid not null,
  reviewed_by uuid not null references auth.users(id),
  reviewed_at timestamptz not null default now(),
  note text not null default '' check (char_length(note) <= 500),
  difference numeric(12,2) not null default 0,
  threshold numeric(12,2) not null default 0,
  primary key (tenant_id, session_id),
  foreign key (tenant_id, session_id) references public.smyl_cash_sessions (tenant_id, id) on delete restrict
);
alter table public.smyl_cash_reviews enable row level security;
revoke all on public.smyl_cash_reviews from public, anon, authenticated;
grant select on public.smyl_cash_reviews to authenticated;
drop policy if exists smyl_cash_reviews_read on public.smyl_cash_reviews;
create policy smyl_cash_reviews_read on public.smyl_cash_reviews for select to authenticated
  using (public.smyl_has_permission(tenant_id, 'finance.read') and exists (
    select 1 from public.smyl_cash_sessions s
    where s.tenant_id = smyl_cash_reviews.tenant_id and s.id = smyl_cash_reviews.session_id and public.smyl_can_access_finance_branch(s.tenant_id, s.branch_id)));

create or replace function public.smyl_review_cash_cut(p_session_id uuid, p_note text default '')
returns public.smyl_cash_reviews language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
  v_session public.smyl_cash_sessions;
  v_threshold numeric(12,2);
  v_diff numeric(12,2);
  v_note text := left(btrim(coalesce(p_note, '')), 500);
  v_row public.smyl_cash_reviews;
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'finance.cash.supervise') then
    raise exception using errcode = '42501', message = 'Solo un supervisor de caja puede revisar un corte.';
  end if;
  select * into v_session from public.smyl_cash_sessions where tenant_id = v_tenant and id = p_session_id;
  if not found or v_session.status <> 'closed' then
    raise exception using errcode = 'P0002', message = 'El corte no existe o todavía no se cierra.';
  end if;
  if not public.smyl_can_access_finance_branch(v_tenant, v_session.branch_id) then
    raise exception using errcode = '42501', message = 'No tienes acceso a la sucursal de este corte.';
  end if;
  -- Quien abrió o cerró la caja no revisa su propio corte; el titular de la clínica sí puede.
  if auth.uid() <> v_tenant and (auth.uid() = v_session.opened_by or auth.uid() = v_session.closed_by) then
    raise exception using errcode = '42501', message = 'No puedes revisar un corte de tu propia caja: debe hacerlo otra persona.';
  end if;
  select * into v_row from public.smyl_cash_reviews where tenant_id = v_tenant and session_id = p_session_id;
  if found then return v_row; end if;
  select coalesce((select s.cash_variance_threshold from public.smyl_finance_settings s where s.tenant_id = v_tenant), 100) into v_threshold;
  v_diff := round(public.smyl_cash_cut_difference(v_session), 2);
  if v_diff > v_threshold and char_length(v_note) < 3 then
    raise exception using errcode = '22023', message = 'Escribe cómo se explicó la diferencia antes de marcar el corte como revisado.';
  end if;
  insert into public.smyl_cash_reviews (tenant_id, session_id, reviewed_by, note, difference, threshold)
  values (v_tenant, p_session_id, auth.uid(), v_note, v_diff, v_threshold) returning * into v_row;
  insert into public.smyl_audit_events (tenant_id, actor_id, action, entity_type, entity_id, after_data)
  values (v_tenant, auth.uid(), 'insert', 'cash_cut_review', p_session_id::text, jsonb_build_object('difference', v_diff, 'threshold', v_threshold, 'has_note', v_note <> ''));
  return v_row;
end;
$$;
revoke all on function public.smyl_review_cash_cut(uuid, text) from public, anon;
grant execute on function public.smyl_review_cash_cut(uuid, text) to authenticated;

commit;
