-- SMYL · Simulador de sonrisa, fase 4: verificador del resultado (INTERNO / registro técnico).
--
-- Qué agrega (aditivo e idempotente; no toca expedientes ni notas clínicas; NO guarda imágenes):
--   1. smyl_simulation_generations.verdict            veredicto del verificador: 'aceptable' | 'requiere_revision' | 'rechazado' | 'no_verificado'.
--   2. smyl_simulation_generations.verification       lo que el verificador revisó (JSON normalizado: señales con confianza + códigos de motivo; nunca texto libre del modelo).
--   3. smyl_simulation_generations.parent_request_id  en la fila de una verificación, el request_id de la generación que se verificó. Solo se llena al insertar.
--   4. smyl_simulation_generations_guard()            mismo nombre; ahora «verdict» y «verification» pueden pasar UNA sola vez de NULL a un valor
--                                                     (el servidor escribe el veredicto en la fila de la generación original). Después no cambian.
--                                                     Todo lo demás sigue protegido igual: columnas, estados, no DELETE.
--   4b. smyl_simulation_generation_feedback(...)       mismo cuerpo y grants; ahora rechaza p_status = 'accepted' si la fila tiene verdict = 'rechazado'.
--   5. Permiso de columna: el rol de servicio (Edge Function) puede actualizar SOLO verdict y verification.
--   6. smyl_simulation_cost_summary(from, to)         ahora también cuenta las verificaciones por tokens (kind = 'verificacion') y cuántos
--                                                     veredictos hubo por tipo. Cambia la lista de columnas (agrega verdict_accepted,
--                                                     verdict_review, verdict_rejected al final): drop + create con los mismos permisos.
--
-- Diseño del conteo de veredictos (mínimo): se cuentan en las filas de VERIFICACIÓN (kind = 'verificacion'), que llevan su propio veredicto desde el insert y existen
-- aunque la fila de la generación original no se haya podido actualizar. En las filas de imagen y de análisis los tres contadores son 0.
-- «No se pudo verificar» no tiene contador propio: son las verificaciones con error (columna errors).
-- Costo de la verificación = input_tokens × precio de entrada + output_tokens × precio de salida del modelo (los mismos precios de claude-opus-5-5
-- que el análisis; las imágenes enviadas ya van contadas en input_tokens). Mismas reglas del análisis: sin precio o sin tipo de cambio el costo queda vacío (null).
--
-- Privacidad (decidido): NO se guarda la imagen del resultado, ni la de un resultado rechazado. Solo el veredicto y los códigos.
-- Se aplica a mano en el SQL Editor de SMYL, ANTES de desplegar la función `claude` de esta fase.

begin;

-- ── 1. Columnas nuevas ──────────────────────────────────────────────────────────────────────────────────────────────────────
alter table public.smyl_simulation_generations
  add column if not exists verdict text check (verdict is null or verdict in ('aceptable', 'requiere_revision', 'rechazado', 'no_verificado'));
alter table public.smyl_simulation_generations
  add column if not exists verification jsonb check (verification is null or jsonb_typeof(verification) = 'object');
alter table public.smyl_simulation_generations
  add column if not exists parent_request_id text check (parent_request_id is null or char_length(parent_request_id) <= 120);

comment on column public.smyl_simulation_generations.verdict is 'Veredicto del verificador del resultado (verify_smile_result_v1). Se escribe una sola vez; gana la primera escritura. LÍMITE: el servidor NO comprueba que las imágenes antes/después enviadas al verificador sean las de esa generación; el veredicto es lo que declaró el cliente autenticado de la misma clínica y persona, no una prueba. Registro técnico; no es dato clínico.';
comment on column public.smyl_simulation_generations.verification is 'Señales normalizadas y códigos de motivo del verificador. Sin texto libre del modelo ni imágenes. Se escribe una sola vez.';
comment on column public.smyl_simulation_generations.parent_request_id is 'En la fila de una verificación: request_id de la generación verificada. Solo se llena al insertar.';

-- ── 2. Guard: verdict y verification, una sola vez ─────────────────────────────────────────────────────────────────────────
-- Misma función que la de 20261216100000 (create or replace) con una sola diferencia: las dos columnas nuevas se abren
-- únicamente mientras valen NULL. Cualquier otro cambio (incluido parent_request_id) sigue bloqueado.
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
  if old.verdict is null then v_open := array_append(v_open, 'verdict'); end if;
  if old.verification is null then v_open := array_append(v_open, 'verification'); end if;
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

-- La Edge Function (rol de servicio) escribe el veredicto en la generación original: solo esas dos columnas.
-- Nota: en Supabase el rol service_role ya puede actualizar toda la tabla (grants por omisión); este grant documenta la intención y la
-- protección real es el guard de arriba (solo verdict/verification, una vez).
grant update (verdict, verification) on public.smyl_simulation_generations to service_role;

-- ── 2b. Aceptar / descartar: una simulación con veredicto «rechazado» no se puede aceptar ──────────────────────────────────
-- Mismo cuerpo, permisos y grants que la vigente (20261216100000) con UNA condición nueva: si la fila tiene verdict = 'rechazado',
-- p_status = 'accepted' se rechaza (55000). Descartar y calificar siguen igual.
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
  if p_status = 'accepted' and v_row.verdict = 'rechazado' then
    raise exception using errcode = '55000', message = 'Esta vista previa no salió bien y no se puede aceptar. Prueba otra versión.';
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

-- ── 3. Costo por mes, tipo y modelo + veredictos ────────────────────────────────────────────────────────────────────────────
-- «kind»: 'imagen' (generaciones), 'analisis' (analyze_smile_case_v1) o 'verificacion' (verify_smile_result_v1).
drop function if exists public.smyl_simulation_cost_summary(date, date);
create function public.smyl_simulation_cost_summary(p_from date, p_to date)
returns table (month date, provider text, model text, generations bigint, successes bigint, errors bigint,
               accepted bigint, discarded bigint, cost_mxn numeric, kind text,
               verdict_accepted bigint, verdict_review bigint, verdict_rejected bigint)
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
         y.kind,
         count(*) filter (where y.kind = 'verificacion' and y.verdict = 'aceptable')::bigint,
         count(*) filter (where y.kind = 'verificacion' and y.verdict = 'requiere_revision')::bigint,
         count(*) filter (where y.kind = 'verificacion' and y.verdict = 'rechazado')::bigint
    from (
      select x.created_at, x.provider, x.model, x.outcome, x.status, x.kind, x.verdict,
             case when x.kind in ('analisis', 'verificacion') then x.has_usage or x.outcome = 'success' else x.outcome = 'success' end as counts,
             case when x.kind in ('analisis', 'verificacion')
                  then case when not x.has_usage or x.p_in is null or x.p_out is null then null
                            else coalesce(x.t_in, 0) * x.p_in + coalesce(x.t_out, 0) * x.p_out end
                  else x.p_img end as cost
        from (
          select g.created_at, g.provider, g.model, g.outcome, g.status, g.verdict,
                 case g.contract_version
                   when 'analyze_smile_case_v1' then 'analisis'
                   when 'verify_smile_result_v1' then 'verificacion'
                   else 'imagen' end as kind,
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

commit;
