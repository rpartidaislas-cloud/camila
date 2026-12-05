-- Consola de la plataforma, fase 2 (solo lectura): salud de migraciones y resumen de errores del navegador.
-- Aditiva e idempotente (create or replace). Solo service_role; las llama la Edge Function smyl-platform.
--
-- smyl_platform_check_sentinels: ejecuta consultas de comprobación («sentinelas») y dice si cada migración ya está aplicada.
-- Protecciones (todas juntas; ninguna basta sola):
--   1. Solo service_role puede llamarla (revoke a public/anon/authenticated); la Edge Function exige el secreto de la consola.
--   2. El SQL no lo escribe la petición: la función desplegada lo toma de supabase/functions/_shared/migration-sentinels.mjs
--      (código del repositorio). La petición del cliente de la consola no trae SQL.
--   3. SECURITY INVOKER: corre con los permisos de quien llama (service_role), así que no puede hacer nada que service_role no
--      pudiera hacer ya; no hay escalada a otro rol.
--   4. Transacción de solo lectura (transaction_read_only = on): un SELECT que llame a una función que escribe falla (25006).
--   5. Lista de rechazo: no se ejecuta (resultado «invalid») texto que no empiece por SELECT, que contenga «;», comentarios
--      (-- o /*), set_config/current_setting, funciones de espera, bloqueo, notificación o lectura de archivos, dblink, lo_ (al inicio de palabra; así no choca con columnas como ciclo_vida),
--      net., http, vault, auth., txid, copy, pg_reload o pg_rotate; identificadores entre comillas o U&"…", funciones que
--      ejecutan SQL recibido como texto (*xml*, ts_stat, ts_rewrite, crosstab, connectby), $$, || ni chr(; ni de más de 4000
--      caracteres. Es una lista por texto: reduce el riesgo, no lo elimina; por eso además solo service_role y solo SQL del repo.
--   6. Nunca se devuelve el mensaje de error de la base, solo el SQLSTATE.
-- Límites conocidos: NO impide leer datos (un SELECT puede leer tablas; por eso solo service_role y solo SQL del repositorio) y
-- NO hay tiempo máximo por comprobación: depende del tiempo máximo del rol y de PostgREST.

begin;

create or replace function public.smyl_platform_check_sentinels(p_checks jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_item jsonb;
  v_version text;
  v_sql text;
  v_ok boolean;
  v_out jsonb := '[]'::jsonb;
begin
  if p_checks is null or jsonb_typeof(p_checks) <> 'array' or jsonb_array_length(p_checks) > 300 then
    raise exception 'invalid_checks' using errcode = '22023';
  end if;
  perform set_config('transaction_read_only', 'on', true);
  for v_item in select value from jsonb_array_elements(p_checks) loop
    v_version := case when jsonb_typeof(v_item) = 'object' and jsonb_typeof(v_item -> 'version') = 'string' then v_item ->> 'version' else null end;
    v_sql := case when jsonb_typeof(v_item) = 'object' and jsonb_typeof(v_item -> 'sql') = 'string' then v_item ->> 'sql' else null end;
    if v_version is null or v_version !~ '^[0-9]{14}$' then
      raise exception 'invalid_checks' using errcode = '22023';
    end if;
    if v_sql is null or char_length(v_sql) > 4000 or v_sql !~* '^\s*select' or position(';' in v_sql) > 0
       or v_sql ~* '(--|/\*|set_config|current_setting|pg_sleep|pg_advisory|pg_try_advisory|pg_terminate|pg_cancel|pg_notify|pg_read|pg_ls|pg_stat_file|dblink|\mlo_|net\.|http|vault|auth\.|txid|copy|pg_reload|pg_rotate|u&|"|xml|ts_stat|ts_rewrite|crosstab|connectby|\$\$|\|\||chr\()' then
      v_out := v_out || jsonb_build_array(jsonb_build_object('version', v_version, 'status', 'invalid'));
      continue;
    end if;
    begin
      execute 'select (q.ok)::boolean from (' || v_sql || ') q limit 1' into v_ok;
      v_out := v_out || jsonb_build_array(jsonb_build_object('version', v_version, 'status', case when coalesce(v_ok, false) then 'applied' else 'pending' end));
    exception when others then
      v_out := v_out || jsonb_build_array(jsonb_build_object('version', v_version, 'status', 'error', 'sqlstate', sqlstate));
    end;
  end loop;
  return v_out;
end;
$$;

revoke all on function public.smyl_platform_check_sentinels(jsonb) from public, anon, authenticated;
grant execute on function public.smyl_platform_check_sentinels(jsonb) to service_role;

-- Resumen de errores del navegador por clínica. Nunca devuelve stack, user_id, user_agent ni source.
-- Los mensajes son texto libre del navegador: se enmascaran (valores entre comillas, correos, UUID y números de 4+ dígitos) y se
-- recortan a 160 caracteres; no se garantiza que queden libres de datos personales.
create or replace function public.smyl_platform_client_errors_summary(p_days integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_since timestamptz;
  v_total bigint;
  v_unknown bigint;
  v_clinics jsonb;
begin
  if p_days is null or p_days < 1 or p_days > 30 then
    raise exception 'invalid_days' using errcode = '22023';
  end if;
  v_since := now() - make_interval(days => p_days);
  select count(*) into v_total from public.smyl_client_errors e where e.created_at >= v_since;
  select count(*) into v_unknown from public.smyl_client_errors e where e.created_at >= v_since and e.tenant_id is null;
  select coalesce(jsonb_agg(c.row order by c.total desc, c.tenant_id), '[]'::jsonb) into v_clinics
  from (
    select g.tenant_id, g.total,
      jsonb_build_object(
        'tenant_id', g.tenant_id,
        'nombre', t.nombre,
        'total', g.total,
        'users', g.users,
        'last_at', g.last_at,
        'top', coalesce((
          select jsonb_agg(jsonb_build_object('message', m.message, 'count', m.n) order by m.n desc, m.message)
          from (
            select left(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
                e2.message, '"[^"]*"', '"…"', 'g'), '''[^'']*''', '"…"', 'g'),
                '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[correo]', 'g'),
                '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}', '[id]', 'g'),
                '[0-9]{4,}', '[n]', 'g'), 160) as message, count(*) n
            from public.smyl_client_errors e2
            where e2.tenant_id = g.tenant_id and e2.created_at >= v_since
            group by 1 order by count(*) desc, 1 limit 3
          ) m
        ), '[]'::jsonb)
      ) as row
    from (
      select e.tenant_id, count(*) total, count(distinct e.user_id) users, max(e.created_at) last_at
      from public.smyl_client_errors e
      where e.created_at >= v_since and e.tenant_id is not null
      group by e.tenant_id
      order by count(*) desc, e.tenant_id
      limit 100
    ) g
    left join public.camila_tenants t on t.id = g.tenant_id
  ) c;
  return jsonb_build_object('since', v_since, 'total', v_total, 'clinics', v_clinics, 'unknown_tenant', v_unknown);
end;
$$;

revoke all on function public.smyl_platform_client_errors_summary(integer) from public, anon, authenticated;
grant execute on function public.smyl_platform_client_errors_summary(integer) to service_role;

commit;
