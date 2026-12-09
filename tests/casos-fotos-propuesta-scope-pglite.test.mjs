// 5B-2: camila_casos y fotos de propuesta respetan paciente y sucursal (fugas ALTAS de la prueba de fugas).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bootFullSchema, pglitePath } from './helpers/full-schema-pglite.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const migration = read('supabase/migrations/20270201100000_smyl_casos_proposal_photos_scope.sql');

test('la migración agrega políticas restrictivas a camila_casos y reemplaza la lectura del bucket', () => {
  for (const p of ['camila_casos_scope_read', 'camila_casos_scope_update', 'camila_casos_scope_insert']) assert.match(migration, new RegExp(p + ' on public\\.camila_casos as restrictive'));
  assert.match(migration, /smyl_proposal_photo_path_allowed\(name\)/);
  assert.match(migration, /security invoker/, 'la comprobación de la propuesta usa la RLS de quien pregunta');
  assert.match(read('supabase/functions/_shared/migration-sentinels.mjs'), /'20270201100000'/);
});

const U = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const ids = { uA: U(1), l1: U(21), l2: U(22) };
const P = { p1: '10000000-0000-4000-8000-000000000001', p2: '10000000-0000-4000-8000-000000000002' };
const PR = { b1: '50000000-0000-4000-8000-000000000001', b2: '50000000-0000-4000-8000-000000000002', none: '50000000-0000-4000-8000-0000000000ff' };

test('PostgreSQL: casos y fotos de propuesta solo de las sucursales de cada quien', { skip: pglitePath ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
  const db = await bootFullSchema();
  t.after(() => db.close());
  const adm = async (s, a) => { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub','',false)"); return db.query(s, a); };
  const as = async (u) => { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [u || '']); await db.exec('set role ' + (u ? 'authenticated' : 'anon')); };
  const { uA, l1, l2 } = ids;

  await adm(`insert into auth.users(id,email,raw_user_meta_data) values ('${uA}','a@a.test','{"nombre":"Clinica A"}')`);
  await adm('alter table auth.users disable trigger camila_on_auth_user_created');
  for (const u of [l1, l2]) await adm(`insert into auth.users(id,email) values ('${u}','${u}@x.test')`);
  await adm('alter table auth.users enable trigger camila_on_auth_user_created');
  for (const u of [l1, l2]) await adm(`insert into camila_usuarios(id,tenant_id,rol,nombre,email,activo) values ('${u}','${uA}','staff','${u}','${u}@x.test',true)`);
  const b1 = (await adm(`select id from smyl_branches where tenant_id='${uA}' and is_default`)).rows[0].id;
  const b2 = (await adm(`insert into smyl_branches(tenant_id,name,active) values ('${uA}','Norte',true) returning id`)).rows[0].id;
  // Rol «lector»: lee y escribe clínico y lee propuestas, con alcance por sucursales; sin «Todas las sucursales».
  const role = (await adm(`insert into smyl_roles(tenant_id,code,name) values ('${uA}','lector','Lector') returning id`)).rows[0].id;
  for (const k of ['clinical.read', 'clinical.write', 'patients.read', 'proposal.read']) await adm(`insert into smyl_role_permissions(tenant_id,role_id,permission_key) values ('${uA}','${role}','${k}')`);
  for (const d of ['patients', 'clinical', 'schedule']) await adm(`insert into smyl_role_scopes(tenant_id,role_id,domain,scope) values ('${uA}','${role}','${d}','branches') on conflict do nothing`);
  for (const u of [l1, l2]) await adm(`insert into smyl_member_roles(tenant_id,user_id,role_id) values ('${uA}','${u}','${role}')`);
  await adm(`delete from smyl_member_branches where tenant_id='${uA}' and user_id <> '${uA}'`);
  await adm(`insert into smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values ('${uA}','${l1}','${b1}',true),('${uA}','${l2}','${b2}',true)`);
  await adm(`insert into camila_pacientes(id,tenant_id,nombre,branch_id) values ('${P.p1}','${uA}','Paciente 1','${b1}'),('${P.p2}','${uA}','Paciente 2 Norte','${b2}')`);

  // ── camila_casos ──
  await adm('grant select, insert, update on camila_casos to authenticated'); // en producción ya tiene el permiso de tabla
  const T = uA;
  const ins = (n, patient, user, prospect) => adm(`insert into camila_casos(tenant_id,paciente_id,user_id,es_prospecto,datos) values ('${T}',${patient ? `'${patient}'` : 'null'},${user ? `'${user}'` : 'null'},${prospect},'{"n":"${n}"}')`);
  await ins('c1-p1', P.p1, null, false); await ins('c2-p2', P.p2, null, false);
  await ins('c3-prospecto', null, null, true); await ins('c4-de-l1', null, l1, false); await ins('c5-de-l2', null, l2, false);
  const casos = async (u) => { await as(u); return (await db.query(`select datos->>'n' n from camila_casos order by 1`)).rows.map((r) => r.n); };

  await t.test('cada sucursal ve los casos de sus pacientes, los prospectos y los suyos; el global todo', async () => {
    assert.deepEqual(await casos(l1), ['c1-p1', 'c3-prospecto', 'c4-de-l1']);
    assert.deepEqual(await casos(l2), ['c2-p2', 'c3-prospecto', 'c5-de-l2']);
    assert.equal((await casos(uA)).length, 5);
  });

  await t.test('no se puede modificar ni crear un caso de un paciente de otra sucursal', async () => {
    await as(l1);
    const r = await db.query(`update camila_casos set datos = '{"n":"hack"}' where datos->>'n' = 'c2-p2'`);
    assert.equal(r.affectedRows, 0, 'el caso del paciente de otra sucursal no se modifica');
    await assert.rejects(db.query(`insert into camila_casos(tenant_id,paciente_id,user_id,datos) values ('${T}','${P.p2}','${l1}','{}')`), { code: '42501' });
    const ok = await db.query(`update camila_casos set datos = '{"n":"c1-p1"}' where datos->>'n' = 'c1-p1'`);
    assert.equal(ok.affectedRows, 1, 'el suyo sí');
    await assert.rejects(db.query(`update camila_casos set paciente_id = '${P.p2}' where datos->>'n' = 'c1-p1'`), { code: '42501' }); // no se puede «regalar» su caso a un paciente de otra sucursal
    await adm(`select 1`);
    assert.equal((await db.query(`select datos->>'n' n from camila_casos where datos->>'n' = 'hack'`)).rows.length, 0);
  });

  await t.test('un caso sin paciente de otra persona no se lee ni se modifica', async () => {
    await as(l1);
    assert.equal((await db.query(`update camila_casos set datos = '{"n":"x"}' where datos->>'n' = 'c5-de-l2'`)).affectedRows, 0);
  });

  // ── fotos de propuesta ──
  await adm('set session_replication_role=replica');
  for (const [id, pat, br] of [[PR.b1, P.p1, b1], [PR.b2, P.p2, b2]]) {
    await adm(`insert into smyl_proposals(id,tenant_id,patient_id,plan_revision,revision,status,document,total_cents,patient_name,clinic_name,professional_name,updated_by,updated_at,branch_id) values ('${id}','${T}','${pat}',1,1,'draft','{}',0,'P','C','Dr','${uA}',now(),'${br}')`);
  }
  await adm('set session_replication_role=origin');
  const allowed = async (u, name) => { await as(u); return (await db.query('select smyl_proposal_photo_path_allowed($1) v', [name])).rows[0].v; };
  const path = (p, f = 'a-before.jpg') => `${T}/${p}/${f}`;

  await t.test('la foto de una propuesta de otra sucursal no se puede leer', async () => {
    assert.equal(await allowed(l1, path(PR.b1)), true, 'su propia sucursal');
    assert.equal(await allowed(l1, path(PR.b2)), false, 'otra sucursal');
    assert.equal(await allowed(l2, path(PR.b2)), true);
    assert.equal(await allowed(uA, path(PR.b2)), true, 'el global ve todo');
    assert.equal(await allowed(l1, `${uA}x/${PR.b1}/a.jpg`), false, 'ruta mal formada');
    assert.equal(await allowed(l1, `${U(99)}/${PR.b1}/a.jpg`), false, 'otra clínica');
  });

  await t.test('al crear una propuesta el autor lee lo que subió aunque la fila aún no exista; otros no', async () => {
    const name = path(PR.none, 'nuevo-before.jpg');
    assert.equal(await allowed(l1, name), false, 'sin propuesta y sin registro de subida');
    await adm(`insert into smyl_file_security(bucket_id,object_path,tenant_id,status,uploaded_by) values ('smyl-proposal-photos','${name}','${T}','clean','${l1}')`);
    assert.equal(await allowed(l1, name), true, 'lo subió él');
    assert.equal(await allowed(l2, name), false, 'otra persona no');
  });

  await t.test('la política del bucket usa la función de ruta', async () => {
    await adm('select 1');
    const q = (await db.query(`select qual from pg_policies where schemaname='storage' and tablename='objects' and policyname='proposal_photos_permission_read'`)).rows[0].qual;
    assert.match(q, /smyl_proposal_photo_path_allowed/);
    assert.match(q, /proposal\.read/);
  });
});
