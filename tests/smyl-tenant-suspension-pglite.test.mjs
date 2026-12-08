// Suspensión administrativa (camila_tenants.activo = false) = bloqueo total en el SERVIDOR para titular y personal;
// falta de pago = vence_en (el cobro ya no escribe activo). Migración 20261217100000.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { randomUUID as uuid } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
let pglite;
try { pglite = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [path.resolve(process.env.SMYL_PGLITE_DIR)] : []), path.resolve('.')] }); }
catch (e) { if (e.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw e; }
const migration = read('supabase/migrations/20261217100000_smyl_tenant_suspension_block.sql');

test('contrato de código: el cobro no escribe activo y las Edge Functions rechazan la clínica suspendida', () => {
  const core = read('supabase/functions/_shared/openpay-billing-core.mjs');
  const escribeActivo = /\bactivo\s*[:=](?!=)|\.activo\s*=(?!=)|\[['"]activo['"]\]/;
  assert.doesNotMatch(core.replace(/\/\/.*$/gm, ''), escribeActivo, 'applyAccess no toca activo');
  const stripe = read('supabase/functions/stripe-webhook/index.ts');
  assert.doesNotMatch(stripe.replace(/\/\/.*$/gm, ''), escribeActivo, 'stripe-webhook (heredado) no toca activo');
  assert.match(stripe, /customer\.subscription\.deleted[\s\S]{0,400}vence_en: new Date\(\)\.toISOString\(\)/, 'sin suscripción = vencida, no suspendida');
  const auth = read('supabase/functions/_shared/auth.ts');
  assert.match(auth, /from\('camila_tenants'\)[\s\S]{0,120}select\('activo'\)/);
  assert.match(auth, /clinica\.activo === false[\s\S]{0,400}tenant_suspended[\s\S]{0,200}status: 403/);
  assert.match(auth, /Esta clínica está suspendida\. Escribe a soporte de SMYL\./);
  assert.match(auth, /if \(errorClinica\) throw errorClinica;/, 'si la consulta falla se niega (catch → 503)');
  for (const f of ['openpay-billing', 'openpay-billing-webhook', 'stripe-webhook'])
    assert.doesNotMatch(read(`docs/bundles/${f}.single-file.ts`).replace(/\/\/.*$/gm, ''), escribeActivo, f + ': bundle regenerado sin escribir activo');
  assert.match(read('docs/bundles/claude.single-file.ts'), /tenant_suspended/, 'el bundle de claude trae el bloqueo');
  assert.match(migration, /drop policy if exists camila_tenants_select_miembros/);
  assert.doesNotMatch(migration, /update public\.camila_usuarios|delete from|update public\.camila_tenants/i, 'no reescribe ni borra datos');
});

test('PostgreSQL: clínica suspendida = sin acceso para titular y personal; la clínica vecina no cambia; reactivar restaura', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pglite).href);
  const db = new PGlite();
  t.after(() => db.close());
  const q = (s, a = []) => db.query(s, a), exec = (s) => db.exec(s);
  await exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await exec(`
    alter table smyl_branches add column if not exists active boolean default true, add column if not exists is_default boolean default false, add column if not exists created_at timestamptz default now(), add column if not exists created_by uuid;
    alter table smyl_roles add column if not exists system_role boolean default false;
    alter table camila_pacientes add column branch_id uuid, add column updated_at timestamptz default now();
    alter table smyl_appointments add column if not exists starts_at timestamptz default now(), add column if not exists status text default 'confirmed';
    -- Estado previo a la migración (camila_team.sql) y piezas externas que la migración nueva sólo llama.
    create function camila_es_miembro(p_tenant_id uuid) returns boolean language sql stable security definer as $$ select exists(select 1 from camila_usuarios u where u.id=auth.uid() and u.tenant_id=p_tenant_id and u.activo) or exists(select 1 from camila_tenants c where c.id=p_tenant_id and c.id=auth.uid()) $$;
    create function camila_es_dueno(p_tenant_id uuid) returns boolean language sql stable security definer as $$ select p_tenant_id = auth.uid() $$;
    create function smyl_chat_mode(t uuid, u uuid) returns text language sql stable as $$ select 'none' $$;
    create table smyl_appointment_requests(id uuid primary key);
    create table smyl_professional_branches(tenant_id uuid not null, professional_id uuid not null, branch_id uuid not null, primary key(tenant_id,professional_id,branch_id));
    create policy camila_tenants_select_miembros on camila_tenants for select to authenticated using (camila_es_miembro(id));
    create policy camila_usuarios_select_miembros on camila_usuarios for select to authenticated using (camila_es_miembro(tenant_id));
    grant select on camila_tenants, camila_usuarios to authenticated;
    grant insert, update on camila_tenants to authenticated;
    create policy camila_tenants_insert_own on camila_tenants for insert to authenticated with check (id = (select auth.uid()));
    create policy camila_tenants_update_own on camila_tenants for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
    create table smyl_case_activation(tenant_id uuid primary key, enabled boolean not null default false);
    create function smyl_save_proposal(uuid,uuid,uuid,integer,integer,jsonb,boolean) returns void language sql as 'select';
    create function smyl_save_clinical_plan(uuid,uuid,integer,jsonb,boolean) returns void language sql as 'select';
    grant execute on function smyl_save_proposal(uuid,uuid,uuid,integer,integer,jsonb,boolean), smyl_save_clinical_plan(uuid,uuid,integer,jsonb,boolean) to authenticated;
  `);
  await exec(read('supabase/migrations/20261106110000_smyl_rls_read_policies_set_based.sql'));
  await exec(read('supabase/migrations/20261118140000_smyl_branch_scope.sql'));
  await exec(read('supabase/migrations/20261214100000_smyl_branch_scope_core.sql'));
  await exec(migration);
  await exec(migration); // idempotente
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20261217100000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');
  assert.equal((await q("select count(*)::int n from pg_policies where tablename='camila_tenants' and cmd='SELECT'")).rows[0].n, 1, 'una sola política de lectura en camila_tenants');
  for (const fn of ['smyl_save_proposal(uuid,uuid,uuid,integer,integer,jsonb,boolean)', 'smyl_save_clinical_plan(uuid,uuid,integer,jsonb,boolean)'])
    assert.equal((await q(`select has_function_privilege('authenticated','public.${fn}','execute') ok`)).rows[0].ok, false, 'v1 heredada sin ejecución para el navegador');

  const A = uuid(), B = uuid(), staffA = uuid(), staffB = uuid(), roleA = uuid(), roleB = uuid();
  await q('insert into auth.users(id) values($1),($2),($3),($4)', [A, B, staffA, staffB]);
  await q("insert into camila_tenants(id,nombre) values($1,'Clínica A'),($2,'Clínica B')", [A, B]);
  await q("insert into camila_usuarios(id,tenant_id,rol) values($1,$1,'dueño'),($2,$2,'dueño'),($3,$1,'staff'),($4,$2,'staff')", [A, B, staffA, staffB]);
  await q("insert into smyl_roles(id,tenant_id,code,name) values($1,$3,'recepcion','Recepción'),($2,$4,'recepcion','Recepción')", [roleA, roleB, A, B]);
  await q("insert into smyl_role_permissions(tenant_id,role_id,permission_key) values($1,$2,'patients.read'),($3,$4,'patients.read')", [A, roleA, B, roleB]);
  await q("insert into smyl_role_scopes(tenant_id,role_id,domain,scope) values($1,$2,'patients','care_team'),($3,$4,'patients','care_team')", [A, roleA, B, roleB]);
  await q('insert into smyl_member_roles(tenant_id,user_id,role_id) values($1,$2,$3),($4,$5,$6)', [A, staffA, roleA, B, staffB, roleB]);
  await q('insert into smyl_case_activation values($1,true),($2,true)', [A, B]);
  const profA = (await q("insert into smyl_professionals(tenant_id,user_id,display_name) values($1,$2,'Dra. A') returning id", [A, staffA])).rows[0].id;

  const as = async (user, role = 'authenticated') => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub',$1,false)", [user || '']); await exec('set role ' + role); };
  const one = async (sql, args = []) => Object.values((await q(sql, args)).rows[0] ?? {})[0] ?? null;
  const col = async (sql, args = []) => (await q(sql, args)).rows.map((r) => Object.values(r)[0]);
  const tenantRows = async () => (await q('select id, activo from camila_tenants order by nombre')).rows;

  const sees = async (user, tenant, { active }) => {
    await as(user);
    const who = user === A || user === B ? 'titular' : 'personal';
    if (active) {
      assert.equal(await one('select smyl_current_tenant()'), tenant, who + ': resuelve su clínica');
      assert.equal(await one("select smyl_has_permission($1,'patients.read')", [tenant]), true, who + ': permiso');
      assert.equal(await one('select camila_es_miembro($1)', [tenant]), true);
      assert.equal(await one('select smyl_tenant_active($1)', [tenant]), true);
      assert.deepEqual(await col("select * from smyl_tenants_with_permission('patients.read')"), [tenant]);
      assert.deepEqual(await col("select * from smyl_tenants_with_scope('patients', array['clinic','care_team','own'])"), [tenant]);
    } else {
      assert.equal(await one('select smyl_current_tenant()'), null, who + ': ya no resuelve clínica');
      assert.equal(await one("select smyl_has_permission($1,'patients.read')", [tenant]), false, who + ': sin permisos');
      assert.equal(await one('select camila_es_miembro($1)', [tenant]), false);
      assert.equal(await one('select camila_es_dueno($1)', [tenant]), false);
      assert.deepEqual(await col("select * from smyl_tenants_with_permission('patients.read')"), []);
      assert.deepEqual(await col("select * from smyl_tenants_with_scope('patients', array['clinic','branches','care_team','own'])"), []);
      assert.equal(await one("select smyl_effective_scope($1,'patients')", [tenant]), 'own', who + ': alcance mínimo existente');
      assert.equal(await one('select smyl_is_global_actor($1)', [tenant]), false);
      assert.equal(await one('select smyl_current_professional_id($1)', [tenant]), null);
      assert.equal(await one('select smyl_can_access_schedule_row($1,null,null,null)', [tenant]), false);
      assert.deepEqual(await col('select tenant_id from smyl_my_professional_ids()'), []);
      assert.deepEqual(await col("select tenant_id from smyl_patient_ids_in_scope('patients')"), []);
    }
  };

  await t.test('clínica A activa: titular y personal operan; ven su fila de camila_tenants', async () => {
    await sees(A, A, { active: true });
    assert.deepEqual((await tenantRows()).map((r) => r.id), [A], 'el titular ve solo su clínica');
    assert.equal(await one('select camila_es_dueno($1)', [A]), true);
    assert.equal(await one("select smyl_effective_scope($1,'patients')", [A]), 'clinic');
    await sees(staffA, A, { active: true });
    assert.equal(await one("select smyl_effective_scope($1,'patients')", [A]), 'care_team');
    assert.equal(await one('select smyl_current_professional_id($1)', [A]), profA);
    assert.deepEqual((await tenantRows()).map((r) => r.id), [A], 'el personal ve solo su clínica');
    await as(A, 'service_role');
    assert.equal(await one("select smyl_actor_has_permission_explicit($1,$2,'patients.read')", [staffA, A]), true);
    assert.equal(await one("select mila_actor_has_permission($1,$2,'patients.read')", [A, A]), true);
    await sees(B, B, { active: true });
    await sees(staffB, B, { active: true });
  });

  await t.test('clínica A suspendida: bloqueo total en el servidor, pero su propia fila sigue legible (activo=false)', async () => {
    await exec('reset role');
    await q('update camila_tenants set activo=false where id=$1', [A]);
    await sees(A, A, { active: false });
    assert.deepEqual(await tenantRows(), [{ id: A, activo: false }], 'el titular lee su fila y ve activo=false');
    await sees(staffA, A, { active: false });
    assert.deepEqual(await tenantRows(), [{ id: A, activo: false }], 'el personal también, y no ve la de B');
    assert.deepEqual(await col('select id from camila_usuarios'), [staffA], 'el personal suspendido lee exactamente su propia fila de membresía, y la de nadie más');
    assert.equal(await one('select smyl_case_owner()'), false);
    await as(A);
    assert.equal(await one('select smyl_case_owner()'), false, 'casos: clínica suspendida');
    await assert.rejects(q("update camila_tenants set nombre='x' where id=$1 returning id", [A]).then((r) => { if (!r.rows.length) throw Object.assign(new Error('0 filas'), { code: 'NOROWS' }); }), { code: 'NOROWS' });
    await assert.rejects(q("insert into camila_tenants(id,nombre) values($1,'Clon')", [staffA]), { code: '42501' });
    await as(staffA);
    await assert.rejects(q("insert into camila_tenants(id,nombre) values($1,'Clínica nueva falsa')", [staffA]), { code: '42501' });
    await as(staffA);
    // Edge Functions con rol de servicio
    await as(null, 'service_role');
    for (const actor of [A, staffA]) {
      assert.equal(await one("select smyl_actor_has_permission_explicit($1,$2,'patients.read')", [actor, A]), false);
      assert.equal(await one("select mila_actor_has_permission($1,$2,'patients.read')", [A, actor]), false);
      assert.equal(await one('select smyl_actor_can_access_patient_explicit($1,$2,$3)', [actor, A, uuid()]), false);
    }
    const denied = (p) => assert.rejects(p, { code: '42501' });
    await denied(q('select * from smyl_inbox_available_slots_v2($1,$2,$3,now(),now()+interval \'1 day\')', [A, A, uuid()]));
    await denied(q('select smyl_inbox_create_appointment_request($1,$2,$3,$4,$5,$6,now(),$7)', [A, A, uuid(), uuid(), uuid(), uuid(), uuid()]));
    await denied(q('select smyl_inbox_confirm_appointment_request($1,$2,$3,$4)', [A, A, uuid(), uuid()]));
    // control: con la clínica activa la compuerta pasa (falla después por tablas que este esquema mínimo no trae)
    await assert.rejects(q('select * from smyl_inbox_available_slots_v2($1,$2,$3,now(),now()+interval \'1 day\')', [B, B, uuid()]), (e) => e.code !== '42501');
    // La clínica B no cambia
    await sees(B, B, { active: true });
    assert.deepEqual((await tenantRows()).map((r) => r.id), [B]);
    await sees(staffB, B, { active: true });
    assert.deepEqual((await tenantRows()).map((r) => r.id), [B]);
    await as(B, 'service_role');
    assert.equal(await one("select smyl_actor_has_permission_explicit($1,$2,'patients.read')", [staffB, B]), true);
  });

  await t.test('personal desactivado y altas: lee su fila pero no la clínica; no crea clínicas ajenas; un titular nuevo sí', async () => {
    await exec('reset role');
    await q('update camila_usuarios set activo=false where id=$1', [staffB]);
    await as(staffB);
    assert.deepEqual(await col('select id from camila_usuarios'), [staffB], 've solo su propia fila (inactiva)');
    assert.deepEqual(await tenantRows(), [], 'desactivado: no lee camila_tenants');
    await assert.rejects(q("insert into camila_tenants(id,nombre) values($1,'Otra')", [staffB]), { code: '42501' });
    await as(B);
    assert.equal(await one('select smyl_member_of_other_tenant()'), false, 'el titular (fila propia tenant_id=id) no cuenta como miembro ajeno');
    const N = uuid();
    await exec('reset role');
    await q('insert into auth.users(id) values($1)', [N]);
    await as(N);
    await q("insert into camila_tenants(id,nombre) values($1,'Nueva')", [N]);
    assert.equal(await one('select smyl_case_owner()'), false, 'sin activación de casos');
    await exec('reset role');
    await q('update camila_usuarios set activo=true where id=$1', [staffB]);
  });

  await t.test('reactivar la clínica A restaura el acceso sin tocar a las personas', async () => {
    await exec('reset role');
    await q('update camila_tenants set activo=true where id=$1', [A]);
    assert.equal(await one('select count(*)::int from camila_usuarios where activo and tenant_id=$1', [A]), 2, 'camila_usuarios.activo no se tocó');
    await sees(A, A, { active: true });
    await sees(staffA, A, { active: true });
    await as(A);
    assert.equal(await one('select smyl_case_owner()'), true, 'casos: clínica activa');
    await as(A, 'service_role');
    assert.equal(await one("select smyl_actor_has_permission_explicit($1,$2,'patients.read')", [staffA, A]), true);
  });
});
