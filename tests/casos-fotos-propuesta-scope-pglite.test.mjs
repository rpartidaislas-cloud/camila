// 5B-2: camila_casos y fotos de propuesta respetan paciente y sucursal (fugas ALTAS de la prueba de fugas).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bootFullSchema, pglitePath } from './helpers/full-schema-pglite.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const migration = read('supabase/migrations/20270202110000_smyl_casos_proposal_photos_scope.sql');

test('la migración agrega políticas restrictivas a camila_casos y reemplaza la lectura del bucket', () => {
  for (const p of ['camila_casos_scope_read', 'camila_casos_scope_update', 'camila_casos_scope_insert']) assert.match(migration, new RegExp(p + ' on public\\.camila_casos as restrictive'));
  assert.match(migration, /smyl_case_visible\(/);
  assert.match(migration, /smyl_actor_case_visible_explicit/);
  assert.match(migration, /smyl_proposal_photo_path_allowed\(name\)/);
  assert.match(migration, /security invoker/, 'la comprobación de la propuesta usa la RLS de quien pregunta');
  assert.match(read('supabase/functions/_shared/migration-sentinels.mjs'), /'20270202110000'/);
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
  const C = Object.fromEntries(['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7'].map((k, i) => [k, `60000000-0000-4000-8000-00000000000${i + 1}`]));
  const ins = (id, n, patient, user, prospect) => adm(`insert into camila_casos(id,tenant_id,paciente_id,user_id,es_prospecto,datos) values ('${id}','${T}',${patient ? `'${patient}'` : 'null'},${user ? `'${user}'` : 'null'},${prospect},'{"n":"${n}"}')`);
  await ins(C.c1, 'c1-p1', P.p1, null, false); await ins(C.c2, 'c2-p2', P.p2, null, false);
  await ins(C.c3, 'c3-viejo-sin-creador', null, null, false); await ins(C.c4, 'c4-de-l1', null, l1, false); await ins(C.c5, 'c5-de-l2', null, l2, false);
  await ins(C.c6, 'c6-lana-de-p2', null, null, true); // caso de Lana de un paciente conocido: el paciente está en su vínculo de chat
  await ins(C.c7, 'c7-prospecto', null, null, true);
  await adm('set session_replication_role=replica');
  await adm(`insert into camila_lana_handoffs(tenant_id,lana_conversation_id,lana_channel,patient_id,case_id,created_by) values ('${T}',gen_random_uuid(),'whatsapp','${P.p2}','${C.c6}','${uA}')`);
  await adm('set session_replication_role=origin');
  const casos = async (u) => { await as(u); return (await db.query(`select datos->>'n' n from camila_casos order by 1`)).rows.map((r) => r.n); };

  await t.test('cada sucursal ve los casos de sus pacientes, los suyos y los viejos sin dueño; el global todo', async () => {
    assert.deepEqual(await casos(l1), ['c1-p1', 'c3-viejo-sin-creador', 'c4-de-l1', 'c7-prospecto']);
    assert.deepEqual(await casos(l2), ['c2-p2', 'c3-viejo-sin-creador', 'c5-de-l2', 'c6-lana-de-p2', 'c7-prospecto']);
    assert.equal((await casos(uA)).length, 7);
  });

  await t.test('el caso de Lana de un paciente de otra sucursal no se ve aunque esté marcado como prospecto', async () => {
    assert.equal((await casos(l1)).includes('c6-lana-de-p2'), false);
  });

  await t.test('el simulador: crear y guardar con upsert sin mandar user_id funciona y el caso queda del creador', async () => {
    await as(l1);
    const id = '60000000-0000-4000-8000-0000000000aa';
    await db.query(`insert into camila_casos(id,tenant_id,datos) values ('${id}','${T}','{"n":"nuevo-l1"}') on conflict (id) do update set datos = excluded.datos`);
    await db.query(`insert into camila_casos(id,tenant_id,datos) values ('${id}','${T}','{"n":"nuevo-l1-v2"}') on conflict (id) do update set datos = excluded.datos`);
    assert.ok((await casos(l1)).includes('nuevo-l1-v2'), 'quien lo creó lo ve');
    assert.equal((await casos(l2)).includes('nuevo-l1-v2'), false, 'otra persona no');
    await adm('select 1');
    assert.equal((await db.query(`select user_id from camila_casos where id = '${id}'`)).rows[0].user_id, l1, 'el disparador llenó el creador');
    await as(l1);
    // un user_id o es_prospecto declarados por el navegador no deciden nada
    await db.query(`insert into camila_casos(id,tenant_id,user_id,es_prospecto,datos) values ('60000000-0000-4000-8000-0000000000ab','${T}','${l2}',true,'{"n":"falso-l2"}')`);
    await adm('select 1');
    const r = (await db.query(`select user_id, es_prospecto from camila_casos where id = '60000000-0000-4000-8000-0000000000ab'`)).rows[0];
    assert.equal(r.user_id, l1); assert.equal(r.es_prospecto, false);
  });

  await t.test('no se puede crear ni modificar un caso de un paciente de otra sucursal, ni sacar uno de su paciente', async () => {
    await as(l1);
    assert.equal((await db.query(`update camila_casos set datos = '{"n":"hack"}' where datos->>'n' = 'c2-p2'`)).affectedRows, 0);
    await assert.rejects(db.query(`insert into camila_casos(id,tenant_id,paciente_id,datos) values (gen_random_uuid(),'${T}','${P.p2}','{}')`), { code: '42501' });
    await assert.rejects(db.query(`update camila_casos set paciente_id = '${P.p2}' where datos->>'n' = 'c1-p1'`), { code: '42501' });
    await assert.rejects(db.query(`update camila_casos set paciente_id = null where datos->>'n' = 'c1-p1'`), { code: '42501' }, 'no se «libera» un caso de su paciente');
    await assert.rejects(db.query(`update camila_casos set es_prospecto = true where datos->>'n' = 'c4-de-l1'`), { code: '42501' });
    await db.query(`update camila_casos set user_id = '${l2}' where datos->>'n' = 'c4-de-l1'`);
    await adm('select 1');
    assert.equal((await db.query(`select user_id from camila_casos where id = '${C.c4}'`)).rows[0].user_id, l1, 'el creador no se cambia');
    assert.equal((await db.query(`select datos->>'n' n from camila_casos where datos->>'n' = 'hack'`)).rows.length, 0);
  });

  await t.test('nadie «toma» un caso sin creador ni pisa el de otra persona con un upsert', async () => {
    await as(l1);
    await db.query(`update camila_casos set user_id = '${l1}' where id in ('${C.c3}','${C.c7}')`);
    await adm('select 1');
    assert.equal((await db.query(`select count(*)::int n from camila_casos where id in ('${C.c3}','${C.c7}') and user_id is null`)).rows[0].n, 2, 'los casos viejos y los prospectos siguen sin creador');
    assert.ok((await casos(l2)).includes('c3-viejo-sin-creador'), 'siguen visibles para el equipo');
    await as(l2);
    await assert.rejects(db.query(`insert into camila_casos(id,tenant_id,datos) values ('${C.c4}','${T}','{"n":"pisado-por-l2"}') on conflict (id) do update set datos = excluded.datos`), { code: '42501' }, 'el upsert sobre el caso de otra persona falla y no lo pisa');
    await db.query(`insert into camila_casos(id,tenant_id,datos) values ('${C.c3}','${T}','{"n":"c3-editado"}') on conflict (id) do update set datos = excluded.datos`);
    await adm('select 1');
    assert.equal((await db.query(`select datos->>'n' n, user_id from camila_casos where id = '${C.c3}'`)).rows[0].user_id, null, 'el upsert sobre un caso viejo funciona y no le pone creador');
    assert.equal((await db.query(`select datos->>'n' n from camila_casos where id = '${C.c4}'`)).rows[0].n, 'c4-de-l1');
  });

  await t.test('la versión para funciones edge aplica la misma regla que la RLS', async () => {
    await adm('select 1');
    const vis = async (actor, caso, pac, user) => (await db.query('select smyl_actor_case_visible_explicit($1,$2,$3,$4,$5) v', [actor, T, caso, pac, user])).rows[0].v;
    assert.equal(await vis(l1, C.c6, null, null), false, 'caso de Lana del paciente de otra sucursal');
    assert.equal(await vis(l2, C.c6, null, null), true);
    assert.equal(await vis(l1, C.c5, null, l2), false, 'caso de otra persona');
    assert.equal(await vis(l2, C.c5, null, l2), true, 'el suyo');
    assert.equal(await vis(l1, C.c3, null, null), true, 'viejo sin creador: como hasta ahora');
    assert.equal(await vis(l1, C.c2, P.p2, null), false, 'paciente de otra sucursal');
    assert.equal(await vis(l1, C.c1, P.p1, null), true);
    assert.equal(await vis(uA, C.c2, P.p2, null), true, 'el perfil global ve todo');
    assert.equal(await vis(null, C.c1, P.p1, null), false, 'sin actor falla cerrado');
  });

  await t.test('smyl_case_visible no responde por otra clínica', async () => {
    await as(l1);
    assert.equal((await db.query(`select smyl_case_visible($1, $2, null, null) v`, [U(98), C.c3])).rows[0].v, false);
  });

  await t.test('una modificación sin filtro solo toca los casos que la persona puede ver', async () => {
    await as(l1);
    await db.query(`update camila_casos set datos = '{"n":"pisado"}'`); // sin filtro y sin leer la fila: solo la política de UPDATE lo frena
    await adm('select 1');
    const ajenos = (await db.query(`select count(*)::int n from camila_casos where id in ('${C.c2}','${C.c5}','${C.c6}') and datos->>'n' = 'pisado'`)).rows[0].n;
    assert.equal(ajenos, 0, 'no alcanzó los casos de otra sucursal');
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

  await t.test('listar el bucket solo devuelve las fotos de propuestas visibles', async () => {
    await adm('grant select on storage.objects to authenticated');
    for (const [prop] of [[PR.b1], [PR.b2]]) {
      const name = `${T}/${prop}/f-before.jpg`;
      await adm(`insert into storage.objects(bucket_id,name) values ('smyl-proposal-photos','${name}')`);
      await adm(`insert into smyl_file_security(bucket_id,object_path,tenant_id,status) values ('smyl-proposal-photos','${name}','${T}','clean') on conflict (bucket_id,object_path) do update set status = 'clean'`); // el disparador de cuarentena la deja «pending» al subir
    }
    await as(l1);
    const mine = (await db.query(`select name from storage.objects where bucket_id = 'smyl-proposal-photos' order by name`)).rows.map((r) => r.name);
    assert.deepEqual(mine, [`${T}/${PR.b1}/f-before.jpg`]);
    await as(l2);
    assert.deepEqual((await db.query(`select name from storage.objects where bucket_id = 'smyl-proposal-photos' order by name`)).rows.map((r) => r.name), [`${T}/${PR.b2}/f-before.jpg`]);
    await as(uA);
    assert.equal((await db.query(`select name from storage.objects where bucket_id = 'smyl-proposal-photos'`)).rows.length, 2);
  });

  await t.test('la política del bucket usa la función de ruta', async () => {
    await adm('select 1');
    const q = (await db.query(`select qual from pg_policies where schemaname='storage' and tablename='objects' and policyname='proposal_photos_permission_read'`)).rows[0].qual;
    assert.match(q, /smyl_proposal_photo_path_allowed/);
    assert.match(q, /proposal\.read/);
  });
});
