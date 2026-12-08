// Arranca PGlite con TODAS las migraciones (≈15 s) para pruebas de RLS/RPC con el esquema real.
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../../', import.meta.url);
const read = (f) => readFileSync(new URL(f, root), 'utf8');
const require = createRequire(import.meta.url);
export let pglitePath;
try { pglitePath = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [path.resolve(process.env.SMYL_PGLITE_DIR)] : []), path.resolve('.')] }); }
catch (e) { if (e.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw e; }

export async function bootFullSchema() {
  const { PGlite } = await import(pathToFileURL(pglitePath).href);
  const dir = path.dirname(pglitePath);
  const { btree_gist } = await import(pathToFileURL(path.join(dir, 'contrib/btree_gist.js')).href);
  const { pgcrypto } = await import(pathToFileURL(path.join(dir, 'contrib/pgcrypto.js')).href);
  const db = new PGlite({ extensions: { pgcrypto, btree_gist } });
  await db.exec(`
create schema if not exists auth; create schema if not exists storage; create schema if not exists extensions; create schema if not exists cron; create schema if not exists net;
create table auth.users(id uuid primary key default gen_random_uuid(), email text, phone text, raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}', is_anonymous boolean not null default false, email_confirmed_at timestamptz, last_sign_in_at timestamptz, created_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true),''),'anon') $$;
create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
create table storage.buckets(id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb, created_at timestamptz default now());
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name,'/') $$;
create function storage.filename(name text) returns text language sql immutable as $$ select (string_to_array(name,'/'))[array_length(string_to_array(name,'/'),1)] $$;
create function storage.extension(name text) returns text language sql immutable as $$ select '' $$;
create function cron.schedule(a text,b text,c text) returns bigint language sql as $$ select 1::bigint $$;
create function cron.schedule(a text,b text) returns bigint language sql as $$ select 1::bigint $$;
create function cron.unschedule(a text) returns boolean language sql as $$ select true $$;
create function cron.unschedule(a bigint) returns boolean language sql as $$ select true $$;
create schema if not exists vault; create table vault.decrypted_secrets(name text primary key, decrypted_secret text);
insert into vault.decrypted_secrets values ('smyl_reminders_cron_secret', repeat('x', 40)); -- secreto ficticio: 20270123111000 exige Vault
create function net.http_post(url text, headers jsonb default '{}', body jsonb default '{}', timeout_milliseconds integer default 5000) returns bigint language sql as $$ select 1::bigint $$;
create extension if not exists pgcrypto schema extensions;
create extension if not exists btree_gist schema extensions;
create table public.camila_casos(id uuid primary key default gen_random_uuid(), tenant_id text, user_id uuid, datos jsonb, created_at timestamptz default now());
do $$ begin create role authenticated nologin; create role anon nologin; create role service_role nologin; create role authenticator nologin; create role supabase_auth_admin nologin; end $$;
grant usage on schema public,auth,storage,extensions to authenticated,anon,service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;`);
  const first = ['camila_tenants.sql', 'camila_team.sql', 'camila_limits.sql', 'camila_prospecto.sql', 'camila_chat.sql', 'camila_tenant_provisioning.sql', 'stripe_billing.sql'];
  const rest = readdirSync(new URL('supabase/migrations/', root)).filter((f) => /^\d/.test(f)).sort();
  for (const f of [...first, ...rest]) await db.exec(read('supabase/migrations/' + f));

  return db;
}
