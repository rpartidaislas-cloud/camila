-- Programa solamente trabajos autorizados. El secreto existente nunca se guarda en cron.job.
begin;
set local lock_timeout='4s';
create or replace function public.smyl_aftercare_tick() returns bigint language plpgsql
security definer set search_path=pg_catalog,public as $$
declare secret text; request_id bigint;
begin
  if not exists(select 1 from public.smyl_aftercare_jobs where
      (status='queued' and scheduled_for<=now()) or (status='processing' and claimed_at<now()-interval '5 minutes')) then return null; end if;
  select decrypted_secret into secret from vault.decrypted_secrets where name='smyl_reminders_cron_secret';
  if coalesce(length(secret),0)<32 then raise exception 'Falta configurar el trabajador de posconsulta.'; end if;
  select net.http_post(url:='https://rpxshsiwoxdbuevjjpfw.supabase.co/functions/v1/lana-aftercare',
    headers:=jsonb_build_object('Content-Type','application/json','X-SMYL-Cron-Secret',secret),
    body:='{}'::jsonb,timeout_milliseconds:=75000) into request_id;
  return request_id;
end;
$$;
revoke all on function public.smyl_aftercare_tick() from public,anon,authenticated,service_role;
do $schedule$
begin
  if not exists(select 1 from vault.decrypted_secrets where name='smyl_reminders_cron_secret' and length(decrypted_secret)>=32) then
    raise exception 'El programador de recordatorios no está disponible.'; end if;
  perform cron.schedule('smyl-posconsulta-1min','* * * * *','select public.smyl_aftercare_tick()');
end;
$schedule$;
commit;
