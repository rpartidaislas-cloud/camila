-- SMYL · Tipo de cambio USD→MXN automático (FIX del Banco de México).
-- Aditiva e idempotente. La Edge Function `fx-update` (rol de servicio) guarda el FIX puro en smyl_cost_settings.fx_usd_mxn y lo anota
-- en smyl_fx_history. El margen de seguridad vive SOLO en fx_buffer_pct (no se toca aquí). El horario (pg_cron) NO se programa en esta
-- migración porque necesita secretos: ver docs/FX_TIPO_DE_CAMBIO.md.
begin;

alter table public.smyl_cost_settings add column if not exists fx_updated_at timestamptz;
alter table public.smyl_cost_settings add column if not exists fx_rate_date date;
alter table public.smyl_cost_settings add column if not exists fx_source text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'smyl_cost_settings_fx_source_len' and conrelid = 'public.smyl_cost_settings'::regclass) then
    alter table public.smyl_cost_settings add constraint smyl_cost_settings_fx_source_len check (fx_source is null or char_length(fx_source) <= 40);
  end if;
end $$;
comment on column public.smyl_cost_settings.fx_updated_at is 'Cuándo se actualizó fx_usd_mxn por última vez de forma automática.';
comment on column public.smyl_cost_settings.fx_rate_date is 'Fecha que publica la fuente para fx_usd_mxn (FIX de Banxico).';

create table if not exists public.smyl_fx_history (
  id uuid primary key default gen_random_uuid(),
  rate_date date not null,
  rate numeric(10, 4) not null check (rate > 0),
  source text not null,
  fetched_at timestamptz not null default now(),
  unique (rate_date, source)
);
comment on table public.smyl_fx_history is 'Historial del tipo de cambio USD→MXN (FIX puro, sin margen). Solo lo escribe la función fx-update.';
alter table public.smyl_fx_history enable row level security;
revoke all on public.smyl_fx_history from public, anon, authenticated;
grant select, insert, update on public.smyl_fx_history to service_role;

-- Estado del tipo de cambio para la tarjeta «Consumo de simulaciones» (solo quien administra la clínica; nada de pacientes).
-- NO devuelve el FIX puro ni el margen (fx_buffer_pct es interno de SMYL): solo el dólar usado en el cálculo.
create or replace function public.smyl_fx_status()
returns table (effective_mxn numeric, fx_updated_at timestamptz, fx_rate_date date, fx_source text, age_days integer)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_tenant uuid := public.smyl_current_tenant();
begin
  if v_tenant is null or not public.smyl_has_permission(v_tenant, 'clinic.manage') then
    raise exception using errcode = '42501', message = 'No tienes permiso para ver el tipo de cambio.';
  end if;
  return query
  select case when s.fx_usd_mxn is null then null else round(s.fx_usd_mxn * (1 + s.fx_buffer_pct / 100), 4) end,
         s.fx_updated_at, s.fx_rate_date, s.fx_source,
         case when s.fx_updated_at is null then null else greatest(0, floor(extract(epoch from (now() - s.fx_updated_at)) / 86400))::integer end
  from public.smyl_cost_settings s
  where s.id;
end;
$$;
revoke all on function public.smyl_fx_status() from public, anon;
grant execute on function public.smyl_fx_status() to authenticated;

commit;
