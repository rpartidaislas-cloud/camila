-- SMYL · Abrir caja exige acceso a la sucursal — PEGAR EN EL SQL EDITOR DE SUPABASE (proyecto de SMYL), UNA VEZ.
-- Reemplaza la función con la misma firma; si lo repites no pasa nada. No cambia cajas, pagos ni cortes existentes.

-- SMYL · Caja: abrir una caja exige tener acceso a esa sucursal (validación en el servidor).
-- Hasta hoy solo la pantalla limitaba la sucursal: quien tiene acceso a ciertas sucursales podía abrir una caja en otra llamando directo a
-- smyl_open_cash_session. Ahora la función comprueba que la sucursal exista y esté activa en la clínica y que quien abre tenga alcance
-- financiero sobre ella (smyl_can_access_finance_branch: toda la clínica, sus sucursales asignadas o las de su profesional).
-- Reemplaza la función con la MISMA firma; no cambia cajas, pagos ni cortes existentes. Aditiva e idempotente.

begin;

create or replace function public.smyl_open_cash_session(p_id uuid,p_branch_id uuid,p_opening_cash numeric)
returns public.smyl_cash_sessions language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_tenant uuid:=public.smyl_current_tenant(); v_row public.smyl_cash_sessions;
begin
  if not public.smyl_has_permission(v_tenant,'finance.manage') then raise exception using errcode='42501',message='Sin permiso.'; end if;
  if p_opening_cash<0 then raise exception using errcode='22003',message='Fondo inicial inválido.'; end if;
  if p_branch_id is null or not exists(select 1 from public.smyl_branches b where b.tenant_id=v_tenant and b.id=p_branch_id and b.active) then
    raise exception using errcode='P0002',message='La sucursal no existe o está desactivada.';
  end if;
  if not public.smyl_can_access_finance_branch(v_tenant,p_branch_id) then
    raise exception using errcode='42501',message='No tienes acceso a la sucursal en la que intentas abrir la caja.';
  end if;
  insert into public.smyl_cash_sessions(id,tenant_id,branch_id,opened_by,opening_cash) values(p_id,v_tenant,p_branch_id,auth.uid(),p_opening_cash) returning * into v_row;
  return v_row;
exception when unique_violation then raise exception using errcode='23505',message='Ya tienes una caja abierta en esta sucursal.';
end $$;

revoke all on function public.smyl_open_cash_session(uuid,uuid,numeric) from public, anon;
grant execute on function public.smyl_open_cash_session(uuid,uuid,numeric) to authenticated;

commit;
