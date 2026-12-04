-- SMYL · Captura automática de prospectos al registrarse una clínica.
--
-- Cada alta en public.camila_tenants crea (o enlaza) un prospecto en smyl_platform_leads con origen 'registro':
--   * Se omiten correos vacíos, correos que terminan en .invalid (cuentas de pruebas automáticas) y clínicas internas.
--   * Si ya existe un prospecto vivo (no descartado) con ese correo, solo se le enlaza la clínica (si no tenía) y, si estaba en
--     nuevo / contactado / demo, pasa a 'prueba'. No se cambian origen ni otros campos.
--   * Si no existe, se crea con origen 'registro' y etapa 'prueba'.
--   * Todo queda en smyl_platform_audit (actor «sistema: registro»).
--
-- CRÍTICO: este disparador NUNCA debe impedir que una clínica se registre. Todo el cuerpo va dentro de un bloque con
-- «exception when others»: ante cualquier error (correo duplicado por carrera, dato fuera de rango…) solo emite un aviso y
-- deja pasar el alta.
--
-- No hace relleno de clínicas existentes. Aditiva e idempotente. Requiere 20261217110000 y 20261228100000.
-- Aplicar a mano en Supabase → SQL Editor.

begin;

create or replace function public.smyl_platform_lead_from_tenant()
returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_email text := lower(btrim(coalesce(new.email, '')));
  v_nombre text := btrim(coalesce(new.nombre, ''));
  v_old public.smyl_platform_leads;
  v_new public.smyl_platform_leads;
begin
  begin
    if v_email = '' or v_email like '%.invalid' or coalesce(new.is_internal, false) then
      return new;
    end if;

    select * into v_old from public.smyl_platform_leads
    where lower(email) = v_email and etapa <> 'descartado'
    order by created_at limit 1 for update;

    if found then
      update public.smyl_platform_leads l set
        tenant_id = coalesce(l.tenant_id, new.id),
        etapa = case when l.etapa in ('nuevo', 'contactado', 'demo') then 'prueba' else l.etapa end,
        updated_at = now()
      where l.id = v_old.id
      returning * into v_new;
      insert into public.smyl_platform_audit (actor, action, lead_id, tenant_id, before, after)
      values ('sistema: registro', 'lead_update', v_new.id, new.id,
              public.smyl_platform_lead_snapshot(v_old), public.smyl_platform_lead_snapshot(v_new));
    else
      insert into public.smyl_platform_leads (nombre, clinica, email, origen, etapa, tenant_id, notas)
      values (left(coalesce(nullif(v_nombre, ''), v_email), 120), left(v_nombre, 160), v_email, 'registro', 'prueba', new.id,
              'Alta automática por registro.')
      returning * into v_new;
      insert into public.smyl_platform_audit (actor, action, lead_id, tenant_id, before, after)
      values ('sistema: registro', 'lead_create', v_new.id, new.id, null, public.smyl_platform_lead_snapshot(v_new));
    end if;
  exception when others then
    raise warning 'smyl_platform_lead_from_tenant: no se pudo registrar el prospecto (%)', sqlstate;
  end;
  return new;
end;
$$;
revoke all on function public.smyl_platform_lead_from_tenant() from public, anon, authenticated;

drop trigger if exists smyl_platform_lead_from_tenant on public.camila_tenants;
create trigger smyl_platform_lead_from_tenant after insert on public.camila_tenants
  for each row execute function public.smyl_platform_lead_from_tenant();

commit;
