-- Seguridad: la señal «varios entornos de acceso» avisa desde 6 entornos distintos en 24 h (antes 4)
-- y sube a severidad alta desde 10 (antes 8). Solo reemplaza la función; no toca datos ni permisos.
begin;

create or replace function public.smyl_observe_security_session(p_tenant uuid,p_actor uuid,p_fingerprint text)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_count integer; v_bucket text;
begin
  if not public.smyl_actor_has_permission_explicit(p_actor,p_tenant,'clinic.read') or p_fingerprint !~ '^[0-9a-f]{64}$'
  then raise exception 'Security access denied' using errcode='42501'; end if;
  insert into public.smyl_security_access_fingerprints(tenant_id,actor_id,fingerprint_sha256)
  values(p_tenant,p_actor,p_fingerprint)
  on conflict(tenant_id,actor_id,fingerprint_sha256) do update set last_seen_at=now(),seen_count=public.smyl_security_access_fingerprints.seen_count+1;
  select count(*) into v_count from public.smyl_security_access_fingerprints
   where tenant_id=p_tenant and actor_id=p_actor and last_seen_at>=now()-interval '24 hours';
  if v_count>=6 then
    v_bucket:=to_char(now() at time zone 'UTC','YYYYMMDD');
    perform public.smyl_upsert_security_event(p_tenant,'access_fingerprint_velocity',case when v_count>=10 then 'high' else 'warning' end,'access',
      'access:'||p_actor::text||':'||v_bucket,'Varios entornos de acceso en 24 horas',
      'Un miembro usó más entornos de acceso de lo habitual. Es una señal para verificar, no una confirmación de intrusión.',
      jsonb_build_object('fingerprints_24h',v_count));
  end if;
  return jsonb_build_object('ok',true,'fingerprints_24h',v_count);
end;
$$;
revoke all on function public.smyl_observe_security_session(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.smyl_observe_security_session(uuid,uuid,text) to service_role;

commit;
