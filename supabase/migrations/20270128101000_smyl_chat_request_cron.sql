-- Usar la misma credencial privada del programador de avisos de la clínica.
begin;
set local lock_timeout='4s';
create or replace function public.smyl_chat_notices_tick() returns bigint language plpgsql
security definer set search_path=pg_catalog,public as $$
declare secret text; call_id bigint;
begin
  if not exists(select 1 from public.smyl_chat_request_notices where status in ('pending','processing')
    and available_at<=now()) then return null; end if;
  select decrypted_secret into secret from vault.decrypted_secrets where name='smyl_reminders_cron_secret';
  if coalesce(length(secret),0)<32 then raise exception 'Falta la clave del programador de agenda.'; end if;
  select net.http_post(url:='https://rpxshsiwoxdbuevjjpfw.supabase.co/functions/v1/chat-appointment-notices',
    headers:=jsonb_build_object('Content-Type','application/json','X-SMYL-Cron-Secret',secret),
    body:='{}'::jsonb,timeout_milliseconds:=75000) into call_id;
  return call_id;
end $$;
revoke all on function public.smyl_chat_notices_tick() from public,anon,authenticated,service_role;
do $schedule$
begin
  if not exists(select 1 from vault.decrypted_secrets where name='smyl_reminders_cron_secret' and length(decrypted_secret)>=32)
    then raise exception 'Falta configurar el programador de avisos.'; end if;
  perform cron.schedule('smyl-chat-appointment-1min','* * * * *','select public.smyl_chat_notices_tick()');
end $schedule$;
commit;
