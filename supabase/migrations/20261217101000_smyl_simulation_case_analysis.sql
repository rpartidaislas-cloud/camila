-- SMYL · Simulador de sonrisa, fase 3: análisis previo de la foto (INTERNO / registro técnico).
--
-- Qué agrega (aditivo e idempotente; no toca expedientes ni notas clínicas):
--   1. smyl_simulation_generations.analysis             lo que el análisis previo vio en la foto (JSON del contrato analyze_smile_case_v1).
--                                                       Es registro técnico de la generación, NO dato clínico del expediente. Se llena solo al insertar:
--                                                       el trigger smyl_simulation_generations_guard (fase 2) compara toda la fila salvo estado y
--                                                       calificación, así que después NO se puede editar.
--   2. smyl_simulation_generations.analysis_request_id  en la fila de una generación, el request_id del análisis previo que el cliente declaró (existe en la misma clínica).
--   3. smyl_simulation_cost_summary(from, to)           ahora también cuenta los análisis, por tokens (ver abajo). Cambia la lista de columnas
--                                                       de salida (agrega «kind» al final), por eso se hace drop + create con los mismos permisos.
--   4. Precios de claude-opus-5-5 (entrada y salida, por token) en smyl_provider_prices, EN BLANCO (price NULL = pendiente).
--
-- Costo del análisis = input_tokens × precio de entrada + output_tokens × precio de salida (smyl_price_per_unit_mxn, vigente ese día).
-- Si falta algún precio (o el tipo de cambio), el costo de ese grupo queda vacío (null): no se inventa. Una fila de análisis con error y sin
-- uso medido (p. ej. tiempo agotado) no cuenta costo; una con éxito y sin uso medido deja el costo vacío. Los tokens de caché no se cuentan (no se usa caché).
-- Las filas de imagen siguen igual: éxitos × precio por imagen (métrica «image»).
-- Se aplica a mano en el SQL Editor de SMYL, ANTES de desplegar la función `claude` de esta fase.

begin;

-- ── 1. Columnas nuevas ──────────────────────────────────────────────────────────────────────────────────────────────────────
alter table public.smyl_simulation_generations
  add column if not exists analysis jsonb check (analysis is null or jsonb_typeof(analysis) = 'object');
alter table public.smyl_simulation_generations
  add column if not exists analysis_request_id text check (analysis_request_id is null or char_length(analysis_request_id) <= 120);

comment on column public.smyl_simulation_generations.analysis is 'Análisis previo de la foto (analyze_smile_case_v1): elementos visibles con incertidumbre. Registro técnico, no dato clínico; no se edita.';
comment on column public.smyl_simulation_generations.analysis_request_id is 'request_id del análisis previo que el cliente declaró al generar esta imagen (el servidor comprueba que exista en la misma clínica; no comprueba que sea de esta misma foto).';

-- ── 2. Costo por mes, tipo y modelo ─────────────────────────────────────────────────────────────────────────────────────────
-- «kind»: 'imagen' (generaciones) o 'analisis' (análisis previo de la foto, contract_version = analyze_smile_case_v1).
drop function if exists public.smyl_simulation_cost_summary(date, date);
create function public.smyl_simulation_cost_summary(p_from date, p_to date)
returns table (month date, provider text, model text, generations bigint, successes bigint, errors bigint,
               accepted bigint, discarded bigint, cost_mxn numeric, kind text)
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
  select date_trunc('month', y.created_at at time zone 'UTC')::date,
         y.provider, y.model,
         count(*)::bigint,
         count(*) filter (where y.outcome = 'success')::bigint,
         count(*) filter (where y.outcome = 'error')::bigint,
         count(*) filter (where y.status = 'accepted')::bigint,
         count(*) filter (where y.status = 'discarded')::bigint,
         case
           when count(*) filter (where y.counts) = 0 then 0::numeric
           when bool_or(y.counts and y.cost is null) then null::numeric
           else sum(y.cost) filter (where y.counts)
         end,
         y.kind
    from (
      select x.created_at, x.provider, x.model, x.outcome, x.status, x.kind,
             case when x.kind = 'analisis' then x.has_usage or x.outcome = 'success' else x.outcome = 'success' end as counts,
             case when x.kind = 'analisis'
                  then case when not x.has_usage or x.p_in is null or x.p_out is null then null
                            else coalesce(x.t_in, 0) * x.p_in + coalesce(x.t_out, 0) * x.p_out end
                  else x.p_img end as cost
        from (
          select g.created_at, g.provider, g.model, g.outcome, g.status,
                 case when g.contract_version is not distinct from 'analyze_smile_case_v1' then 'analisis' else 'imagen' end as kind,
                 case when jsonb_typeof(g.usage -> 'input_tokens') = 'number' then (g.usage ->> 'input_tokens')::numeric end as t_in,
                 case when jsonb_typeof(g.usage -> 'output_tokens') = 'number' then (g.usage ->> 'output_tokens')::numeric end as t_out,
                 (jsonb_typeof(g.usage -> 'input_tokens') = 'number' or jsonb_typeof(g.usage -> 'output_tokens') = 'number') as has_usage,
                 public.smyl_price_per_unit_mxn(g.provider, g.model, 'input_tokens', (g.created_at at time zone 'UTC')::date) as p_in,
                 public.smyl_price_per_unit_mxn(g.provider, g.model, 'output_tokens', (g.created_at at time zone 'UTC')::date) as p_out,
                 public.smyl_price_per_unit_mxn(g.provider, g.model, 'image', (g.created_at at time zone 'UTC')::date) as p_img
            from public.smyl_simulation_generations g
           where g.tenant_id = v_tenant
             and g.created_at >= p_from::timestamptz
             and g.created_at < (p_to + 1)::timestamptz
        ) x
    ) y
   group by 1, y.kind, y.provider, y.model
   order by 1 desc, y.kind, y.provider, y.model;
end;
$$;
revoke all on function public.smyl_simulation_cost_summary(date, date) from public, anon;
grant execute on function public.smyl_simulation_cost_summary(date, date) to authenticated;

-- ── 3. Precios del modelo del análisis (en blanco hasta capturarlos desde el panel del proveedor) ──────────────────────────────
-- Solo si el modelo/métrica aún no tiene ninguna fila: volver a aplicar la migración otro día no debe poner un precio en blanco más reciente
-- por encima de uno ya capturado (el precio vigente es el de effective_from más reciente).
insert into public.smyl_provider_prices(provider, model, metric, per_units, currency, note)
select v.provider, v.model, v.metric, 1000000, 'USD', v.note
  from (values
    ('anthropic', 'claude-opus-5-5', 'input_tokens', 'Análisis previo de la foto del simulador (analyze_smile_case_v1). Pendiente de capturar.'),
    ('anthropic', 'claude-opus-5-5', 'output_tokens', null)
  ) as v(provider, model, metric, note)
 where not exists (select 1 from public.smyl_provider_prices p where p.provider = v.provider and p.model = v.model and p.metric = v.metric)
on conflict (provider, model, metric, effective_from) do nothing;

commit;
