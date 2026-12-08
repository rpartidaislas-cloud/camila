-- Consola de la plataforma: el resumen de errores del navegador ahora dice DÓNDE ocurre cada error.
-- Aditiva e idempotente (create or replace con la misma firma y los mismos permisos). Solo service_role.
-- Cada elemento de `top` agrega, además de message y count:
--   route: la ruta (pantalla) más frecuente de ese mensaje en el periodo, solo si es un nombre de pantalla ([a-z0-9_-], ≤40), o null.
--   file : solo el NOMBRE del archivo de `source` más frecuente (sin esquema, dominio, ruta, query ni fragmento), con extensión, máx. 120, o null.
--   line : la línea más frecuente para ese mensaje y archivo, o null si es 0 o no hay.
-- Sigue sin devolver stack, user_id, user_agent, app_version ni el source completo.
-- Los mensajes son texto libre del navegador: se enmascaran (valores entre comillas, correos, UUID y números de 4+ dígitos) y se
-- recortan a 160 caracteres; no se garantiza que queden libres de datos personales.

begin;

create or replace function public.smyl_platform_client_errors_summary(p_days integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
-- smyl:errores-con-contexto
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
  with base as (
    select e.tenant_id,
      left(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
        e.message, '"[^"]*"', '"…"', 'g'), '''[^'']*''', '"…"', 'g'),
        '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '[correo]', 'g'),
        '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}', '[id]', 'g'),
        '[0-9]{4,}', '[n]', 'g'), 160) as message,
      -- route la declara el navegador: solo se devuelve si es un nombre de pantalla (minúsculas, dígitos, «-» o «_»); vacío o texto libre → null
      case when e.route ~ '^[a-z0-9_-]{1,40}$' then e.route end as route,
      -- solo el nombre del archivo: se quitan query/fragmento y todo hasta la última «/»; solo nombres con extensión (descarta blob: con UUID)
      (select case when f ~ '^[A-Za-z0-9_-][A-Za-z0-9._-]{0,110}\.[A-Za-z0-9]{1,8}$' then f end
         from (select substring(regexp_replace(coalesce(e.source, ''), '[?#].*$', '') from '([^/]*)$') as f) x) as file,
      coalesce(e.line, 0) as line
    from public.smyl_client_errors e
    where e.created_at >= v_since and e.tenant_id is not null
  )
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
          select jsonb_agg(jsonb_build_object('message', m.message, 'count', m.n, 'route', rt.route, 'file', fl.file, 'line', nullif(ln.line, 0))
                           order by m.n desc, m.message)
          from (
            select b.message, count(*) n
            from base b
            where b.tenant_id = g.tenant_id
            group by 1 order by count(*) desc, 1 limit 3
          ) m
          left join lateral (
            select b.route from base b
            where b.tenant_id = g.tenant_id and b.message = m.message and b.route is not null
            group by b.route order by count(*) desc, b.route limit 1
          ) rt on true
          left join lateral (
            select b.file from base b
            where b.tenant_id = g.tenant_id and b.message = m.message and b.file is not null
            group by b.file order by count(*) desc, b.file limit 1
          ) fl on true
          left join lateral (
            select b.line from base b
            where b.tenant_id = g.tenant_id and b.message = m.message and b.file is not distinct from fl.file
            group by b.line order by count(*) desc, b.line limit 1
          ) ln on true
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
