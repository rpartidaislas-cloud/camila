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
const sql = read('supabase/migrations/20261214100000_smyl_branch_scope_core.sql');

test('la migración mantiene un solo punto central y no reclasifica datos', () => {
  assert.match(sql, /create or replace function public\.smyl_effective_scope/);
  assert.match(sql, /v_scope = 'clinic' and not public\.smyl_has_permission\(p_tenant, 'branches\.all'\)/);
  assert.doesNotMatch(sql, /update public\.camila_pacientes[\s\S]{0,80}where[\s\S]{0,60}branch_id is null/i, 'no asigna sucursal a pacientes existentes (Fase 5)');
  assert.match(sql, /smyl_member_branches_insert[\s\S]*smyl_branch_access\(tenant_id, branch_id\)/);
});

test('PostgreSQL: cada sucursal ve solo lo suyo; solo el perfil global ve todo', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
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
    create or replace function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'authenticated') $$;
    create function camila_es_miembro(t uuid) returns boolean language sql stable security definer as $$ select exists(select 1 from camila_usuarios u where u.id=auth.uid() and u.tenant_id=t and u.activo) or exists(select 1 from camila_tenants c where c.id=t and c.id=auth.uid()) $$;
  `);
  // El esquema mínimo trae esta función como «true»: se usa la real para probar el alcance por sucursal de la agenda.
  await exec(read('supabase/migrations/20261015040000_smyl_role_data_scopes.sql').match(/create or replace function public\.smyl_can_access_schedule_row[\s\S]*?\n\$\$;/)[0]);
  await exec(read('supabase/migrations/20261106110000_smyl_rls_read_policies_set_based.sql'));
  await exec(read('supabase/migrations/20261118140000_smyl_branch_scope.sql'));
  await exec(`
    alter table smyl_member_branches enable row level security;
    create policy smyl_member_branches_read on smyl_member_branches for select to authenticated using (camila_es_miembro(tenant_id));
    grant select, insert, update, delete on smyl_member_branches to authenticated;
    create policy smyl_member_branches_insert on smyl_member_branches for insert to authenticated with check (smyl_has_permission(tenant_id,'clinic.manage'));
    alter table smyl_appointments enable row level security;
    grant select on smyl_appointments to authenticated;
    grant select, insert, update on camila_pacientes to authenticated;
    create policy pacientes_create on camila_pacientes for insert to authenticated with check (tenant_id = smyl_current_tenant() and smyl_has_permission(tenant_id,'patients.manage'));
    grant select on smyl_branches to authenticated;
    create table smyl_professional_branches(tenant_id uuid not null, professional_id uuid not null, branch_id uuid not null, primary key(tenant_id,professional_id,branch_id));
    alter table smyl_professional_branches enable row level security;
    grant select, insert, delete on smyl_professional_branches to authenticated;
    create policy smyl_professional_branches_read on smyl_professional_branches for select to authenticated using (camila_es_miembro(tenant_id));
    create policy smyl_professional_branches_insert on smyl_professional_branches for insert to authenticated with check (smyl_has_permission(tenant_id,'clinic.manage'));
    create policy smyl_professional_branches_delete on smyl_professional_branches for delete to authenticated using (smyl_has_permission(tenant_id,'clinic.manage'));
  `);
  await exec(sql);
  await exec(sql); // idempotente
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20261214100000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');

  const T = uuid(), recep1 = uuid(), recep2 = uuid(), global = uuid(), multi = uuid(), doctor = uuid(), manager = uuid();
  const b1 = uuid(), b2 = uuid(), b3 = uuid(), roleRecep = uuid(), roleGlobal = uuid(), roleDoc = uuid(), roleMgr = uuid();
  const P = Object.fromEntries(['p1', 'p2', 'p3', 'p4', 'p5'].map((k) => [k, uuid()]));
  await q('insert into auth.users(id) values($1),($2),($3),($4),($5),($6),($7)', [T, recep1, recep2, global, multi, doctor, manager]);
  await q("insert into camila_tenants(id,nombre) values($1,'Clínica')", [T]);
  await q("insert into camila_usuarios(id,tenant_id,rol) values($1,$7,'staff'),($2,$7,'staff'),($3,$7,'staff'),($4,$7,'staff'),($5,$7,'staff'),($6,$7,'staff')", [recep1, recep2, global, multi, doctor, manager, T]);
  await q("insert into smyl_branches(id,tenant_id,name,is_default) values($1,$4,'Lomas',true),($2,$4,'Plaza Sol',false),($3,$4,'Centro',false)", [b1, b2, b3, T]);
  await q("insert into smyl_roles(id,tenant_id,code,name) values($1,$5,'recepcion','Recepción'),($2,$5,'global','Global'),($3,$5,'odontologo','Odontólogo'),($4,$5,'gerente','Gerente')", [roleRecep, roleGlobal, roleDoc, roleMgr, T]);
  for (const role of [roleRecep, roleGlobal, roleMgr]) for (const d of ['patients', 'schedule', 'clinical', 'messages', 'finance']) await q("insert into smyl_role_scopes(tenant_id,role_id,domain,scope) values($1,$2,$3,'clinic')", [T, role, d]);
  for (const d of ['patients', 'schedule', 'clinical']) await q("insert into smyl_role_scopes(tenant_id,role_id,domain,scope) values($1,$2,$3,'own')", [T, roleDoc, d]);
  for (const key of ['patients.read', 'patients.manage', 'schedule.read', 'finance.read']) await q('insert into smyl_role_permissions(tenant_id,role_id,permission_key) values($1,$2,$3),($1,$4,$3),($1,$5,$3)', [T, roleRecep, key, roleGlobal, roleMgr]);
  await q("insert into smyl_role_permissions(tenant_id,role_id,permission_key) values($1,$2,'branches.all'),($1,$2,'clinic.manage'),($1,$3,'clinic.manage'),($1,$4,'patients.read')", [T, roleGlobal, roleMgr, roleDoc]);
  await q('insert into smyl_member_roles(tenant_id,user_id,role_id) values($1,$2,$7),($1,$3,$7),($1,$4,$8),($1,$5,$7),($1,$6,$9),($1,$10,$11)', [T, recep1, recep2, global, multi, doctor, roleRecep, roleGlobal, roleDoc, manager, roleMgr]);
  await q('insert into smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values($1,$2,$5,true),($1,$3,$6,true),($1,$4,$5,true),($1,$4,$6,false),($1,$7,$5,true),($1,$8,$5,true)', [T, recep1, recep2, multi, b1, b2, doctor, manager]);
  const prof = (await q("insert into smyl_professionals(tenant_id,user_id,display_name) values($1,$2,'Dra. Prueba') returning id", [T, doctor])).rows[0].id;
  await q('insert into camila_pacientes(id,tenant_id,nombre,branch_id) values($1,$6,$7,$8),($2,$6,$9,$10),($3,$6,$11,null),($4,$6,$12,$10),($5,$6,$13,$10)', [P.p1, P.p2, P.p3, P.p4, P.p5, T, 'P1 Lomas', b1, 'P2 Plaza', b2, 'P3 sin sucursal', 'P4 Plaza con cita en Lomas', 'P5 Plaza compartido']);
  await q('insert into smyl_appointments(tenant_id,patient_id,branch_id,professional_id) values($1,$2,$3,$4),($1,$5,$6,$4)', [T, P.p4, b1, prof, P.p2, b2]);
  await exec('grant execute on function smyl_is_branch_member(uuid,uuid) to authenticated');

  const as = async (user) => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub',$1,false)", [user || '']); await exec('set role authenticated'); };
  const names = async () => (await q('select nombre from camila_pacientes order by nombre')).rows.map((r) => r.nombre);

  await t.test('«Toda la clínica» ya no cruza sucursales: Recepción de Lomas ve solo lo de Lomas', async () => {
    await as(recep1);
    assert.equal((await q("select smyl_effective_scope($1,'patients') s", [T])).rows[0].s, 'branches', 'clinic se degrada a branches sin branches.all');
    assert.deepEqual(await names(), ['P1 Lomas', 'P4 Plaza con cita en Lomas']);
    await as(recep2);
    assert.deepEqual(await names(), ['P2 Plaza', 'P4 Plaza con cita en Lomas', 'P5 Plaza compartido']);
    assert.equal((await q('select count(*)::int n from smyl_appointments')).rows[0].n, 1, 'cada sucursal ve solo sus citas');
  });

  await t.test('solo el dueño y el perfil global ven todo, incluidos los pacientes sin sucursal', async () => {
    for (const user of [T, global]) {
      await as(user);
      assert.equal((await q("select smyl_effective_scope($1,'patients') s", [T])).rows[0].s, 'clinic');
      assert.equal((await names()).length, 5);
    }
    await as(manager);
    assert.equal((await q("select smyl_effective_scope($1,'finance') s", [T])).rows[0].s, 'branches', 'tener clinic.manage no da vista global');
  });

  await t.test('quien trabaja en dos sucursales ve ambas; el doctor (alcance propio) no cambia', async () => {
    await as(multi);
    assert.deepEqual(await names(), ['P1 Lomas', 'P2 Plaza', 'P4 Plaza con cita en Lomas', 'P5 Plaza compartido']);
    await as(doctor);
    assert.deepEqual(await names(), ['P4 Plaza con cita en Lomas', 'P2 Plaza'].sort(), 'el doctor ve a los pacientes de sus citas, como antes');
  });

  await t.test('compartir: solo la sucursal de registro o el perfil global; el destino empieza a ver al paciente', async () => {
    await as(recep1);
    await assert.rejects(q('select smyl_share_patient_with_branch($1,$2,$3)', [P.p2, b1, 'x']), { code: '42501' });
    await assert.rejects(q('select smyl_share_patient_with_branch($1,$2,$3)', [P.p1, b1, 'x']), /ya pertenece/);
    await q('select smyl_share_patient_with_branch($1,$2,$3)', [P.p1, b2, 'Va a atenderse en Plaza Sol']);
    await as(recep2);
    assert.ok((await names()).includes('P1 Lomas'), 'Plaza Sol ya ve al paciente compartido');
    await assert.rejects(q('select smyl_share_patient_with_branch($1,$2,$3)', [P.p1, b3, 'x']), { code: '42501' });
    assert.equal((await q('select smyl_unshare_patient_branch($1,$2) r', [P.p1, b2])).rows[0].r, true, 'la sucursal receptora también puede soltarlo');
    assert.ok(!(await names()).includes('P1 Lomas'));
    await exec('reset role');
    assert.ok((await q('select count(*)::int n from smyl_audit_events where entity_type=$1', ['smyl_patient_branch_shares'])).rows[0].n >= 2, 'quedó en la bitácora');
  });

  await t.test('trasladar: exige acceso a origen y destino; el perfil global siempre puede', async () => {
    await as(recep1);
    await assert.rejects(q('select smyl_transfer_patient_branch($1,$2,$3)', [P.p1, b2, 'x']), { code: '42501' });
    await as(multi);
    await q('select smyl_transfer_patient_branch($1,$2,$3)', [P.p1, b2, 'Cambió de domicilio']);
    assert.equal((await q('select branch_id from camila_pacientes where id=$1', [P.p1])).rows[0].branch_id, b2);
    await as(recep1);
    assert.ok(!(await names()).includes('P1 Lomas'), 'Lomas ya no ve al paciente trasladado');
    await as(global);
    await q('select smyl_transfer_patient_branch($1,$2,$3)', [P.p1, b3, 'Global']);
    assert.equal((await q('select branch_id from camila_pacientes where id=$1', [P.p1])).rows[0].branch_id, b3);
  });

  await t.test('alta de pacientes: toma la sucursal del actor y no permite registrar en una ajena', async () => {
    await as(recep1);
    const id = uuid();
    await q('insert into camila_pacientes(id,tenant_id,nombre) values($1,$2,$3)', [id, T, 'Nuevo Lomas']);
    assert.equal((await q('select branch_id from camila_pacientes where id=$1', [id])).rows[0].branch_id, b1);
    await assert.rejects(q('insert into camila_pacientes(tenant_id,nombre,branch_id) values($1,$2,$3)', [T, 'Intruso', b2]), { code: '42501' });
    await as(multi);
    const id2 = uuid();
    await q('insert into camila_pacientes(id,tenant_id,nombre) values($1,$2,$3)', [id2, T, 'Nuevo multi']);
    assert.equal((await q('select branch_id from camila_pacientes where id=$1', [id2])).rows[0].branch_id, b1, 'con varias, usa la principal');
    await as(global);
    const id3 = uuid();
    await q('insert into camila_pacientes(id,tenant_id,nombre,branch_id) values($1,$2,$3,$4)', [id3, T, 'Global elige', b3]);
    assert.equal((await q('select branch_id from camila_pacientes where id=$1', [id3])).rows[0].branch_id, b3);
  });

  await t.test('asignar personas a sucursales exige acceso a esa sucursal', async () => {
    await as(manager); // clinic.manage, solo Lomas
    await q('insert into smyl_member_branches(tenant_id,user_id,branch_id) values($1,$2,$3)', [T, doctor, b1]).catch(() => {});
    await assert.rejects(q('insert into smyl_member_branches(tenant_id,user_id,branch_id) values($1,$2,$3)', [T, manager, b2]), /row-level security/, 'no puede autoasignarse a otra sucursal');
    await as(global);
    await q('insert into smyl_member_branches(tenant_id,user_id,branch_id) values($1,$2,$3)', [T, manager, b3]);
    await exec('reset role');
    assert.equal((await q('select count(*)::int n from smyl_member_branches where user_id=$1', [manager])).rows[0].n, 2);
  });
});
