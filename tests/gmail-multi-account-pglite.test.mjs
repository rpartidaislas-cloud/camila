import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { randomUUID as uuid } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
let pglite;
// PGlite se busca en el proyecto o en SMYL_PGLITE_DIR (se omite si no está; falla con SMYL_REQUIRE_PGLITE=1).
for (const resolver of [require, ...(process.env.SMYL_PGLITE_DIR ? [createRequire(process.env.SMYL_PGLITE_DIR.replace(/\/?$/, '/') + 'noop.js')] : [])]) {
  try { pglite = resolver.resolve('@electric-sql/pglite'); break; } catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
}
if (!pglite && process.env.SMYL_REQUIRE_PGLITE === '1') throw new Error('SMYL_REQUIRE_PGLITE=1 pero @electric-sql/pglite no está disponible.');
const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('PostgreSQL: varias cuentas conservan una predeterminada y se asignan por sucursal', { skip: !pglite && 'sin PGlite' }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pglite).href);
  const db = new PGlite();
  t.after(() => db.close());
  const exec = (sql) => db.exec(sql);
  const q = (sql, args = []) => db.query(sql, args);

  await exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users(id uuid primary key);
    create table public.camila_tenants(id uuid primary key, nombre text, activo boolean default true);
    create table public.camila_pacientes(id uuid primary key, tenant_id uuid not null references camila_tenants(id), nombre text, apellido text, email text, branch_id uuid, unique(tenant_id,id));
    create table public.smyl_branches(id uuid primary key, tenant_id uuid not null references camila_tenants(id), name text, active boolean default true, is_default boolean default false, unique(tenant_id,id));
    create table public.smyl_patient_case_archive(id uuid primary key);
    create table public.smyl_portal_shares(id uuid primary key, tenant_id uuid, patient_id uuid, case_id uuid, version integer, selection jsonb, document jsonb, token_hash text, approved_by uuid, revoked_at timestamptz, expires_at timestamptz);
    create table public.smyl_proposals(id uuid primary key, tenant_id uuid, patient_id uuid, branch_id uuid, status text, revision integer, plan_revision integer, document jsonb);
    create table public.smyl_portal_activation(tenant_id uuid, enabled boolean);
    create table public.smyl_case_activation(tenant_id uuid, enabled boolean);
    create table public.smyl_clinical_plans(patient_id uuid, tenant_id uuid, status text, revision integer);
    create table public.smyl_photo_reviews(case_id uuid, revision integer);
    create table public.smyl_dental_records(patient_id uuid, revision integer);
    create table public.smyl_member_branches(tenant_id uuid, user_id uuid, branch_id uuid);
    create table public.smyl_audit_events(tenant_id uuid, actor_id uuid, action text, entity_type text, entity_id text, after_data jsonb);
    create function public.smyl_actor_has_permission_explicit(p_actor uuid,p_tenant uuid,p_permission text) returns boolean language sql stable as $$ select p_actor=p_tenant $$;
  `);
  await exec(read('supabase/migrations/20261012370000_smyl_gmail_delivery.sql'));

  const tenant = uuid(), branchA = uuid(), branchB = uuid();
  await q('insert into auth.users(id) values($1)', [tenant]);
  await q("insert into camila_tenants(id,nombre) values($1,'Clínica')", [tenant]);
  await q("insert into smyl_branches(id,tenant_id,name,is_default) values($1,$3,'Centro',true),($2,$3,'Norte',false)", [branchA, branchB, tenant]);
  await q(`insert into smyl_gmail_connections(tenant_id,sender_email,scope,status,identity_status,refresh_token_ciphertext,connected_by,connected_at)
    values($1,'apps@smyldesign.ai','https://www.googleapis.com/auth/gmail.send','active','verified_by_send',$2,$1,now())`, [tenant, 'x'.repeat(48)]);

  await exec(read('supabase/migrations/20270126110000_smyl_gmail_multi_account.sql'));
  const legacy = (await q('select id,is_tenant_default from smyl_gmail_connections where tenant_id=$1', [tenant])).rows[0];
  assert.ok(legacy.id);
  assert.equal(legacy.is_tenant_default, true);

  await assert.rejects(
    q('select smyl_gmail_save_connection_settings($1,$1,$2,\'General\',true,false,$3::uuid[],$4::uuid[])', [tenant, legacy.id, [branchA, branchB], []]),
    /Keep one tenant default Gmail account/,
  );

  const second = uuid();
  await q(`insert into smyl_gmail_connections(id,tenant_id,sender_email,google_subject,display_name,scope,status,identity_status,refresh_token_ciphertext,connected_by,connected_at,is_tenant_default,all_branches)
    values($1,$2,'norte@clinica.mx','google-norte','Clínica Norte','openid email https://www.googleapis.com/auth/gmail.send','active','verified_by_send',$3,$2,now(),false,false)`, [second, tenant, 'y'.repeat(48)]);
  await q('select smyl_gmail_save_connection_settings($1,$1,$2,\'Clínica Norte\',false,true,$3::uuid[],$4::uuid[])', [tenant, second, [branchB], [branchB]]);

  const defaults = (await q('select id from smyl_gmail_connections where tenant_id=$1 and is_tenant_default', [tenant])).rows;
  assert.deepEqual(defaults.map((row) => row.id), [second]);
  const assignment = (await q('select connection_id,branch_id,is_default from smyl_gmail_connection_branches where tenant_id=$1', [tenant])).rows;
  assert.deepEqual(assignment, [{ connection_id: second, branch_id: branchB, is_default: true }]);
  assert.equal((await q("select has_table_privilege('authenticated','public.smyl_gmail_connection_branches','select') allowed")).rows[0].allowed, false);
  await assert.rejects(
    q(`insert into smyl_gmail_connections(id,tenant_id,sender_email,google_subject,display_name,scope,status,identity_status,refresh_token_ciphertext,connected_by,connected_at)
      values($1,$2,'norte@clinica.mx','otro-google','Duplicada','https://www.googleapis.com/auth/gmail.send','active','verified_by_send',$3,$2,now())`, [uuid(), tenant, 'z'.repeat(48)]),
    /duplicate key|unique constraint/i,
  );
});
