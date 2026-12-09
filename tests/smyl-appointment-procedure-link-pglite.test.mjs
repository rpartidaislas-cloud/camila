// Fase 6 (SQL) · cita ligada a un procedimiento aceptado (migración 20270201100000) en Postgres real en memoria (PGlite).
// Requiere @electric-sql/pglite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test tests/smyl-appointment-procedure-link-pglite.test.mjs
// Arranca con TODAS las migraciones (~15 s). Datos sintéticos.
// Mutaciones: SMYL_MUTATE=sin_permiso|sin_paciente|sin_accepted|sin_otra_cita|sin_cita_viva|sin_unlink_estado|unlink_solo_accepted|sin_alcance|sin_quote|sin_unlink_quote|sin_filtro_cargo|sin_for_share|sin_alcance_lista|sin_clinico|sin_rls|sentinel_flojo prueba que la suite cae.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bootFullSchema, pglitePath } from './helpers/full-schema-pglite.mjs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const MUTATE = process.env.SMYL_MUTATE || '';
const MIG = 'supabase/migrations/20270201100000_smyl_appointment_procedure_link.sql';
let sql = read(MIG);
const mutate = (from, to) => { assert.ok(sql.includes(from), 'mutación no aplicable: ' + from); sql = sql.replace(from, to); };
if (MUTATE === 'sin_permiso') mutate("if v_tenant is null or not public.smyl_has_permission(v_tenant, 'schedule.manage') then\n    raise exception using errcode = '42501', message = 'No tienes permiso para ligar", "if v_tenant is null then\n    raise exception using errcode = '42501', message = 'No tienes permiso para ligar");
if (MUTATE === 'sin_paciente') mutate('if v_exec.patient_id is distinct from v_appt.patient_id then', 'if false then');
if (MUTATE === 'sin_accepted') mutate("if v_exec.status <> 'accepted' then", 'if false then');
if (MUTATE === 'sin_otra_cita') mutate('and ap.appointment_id <> p_appointment_id\n         and a.status', 'and false and ap.appointment_id <> p_appointment_id\n         and a.status');
if (MUTATE === 'sin_cita_viva') mutate("         and a.status not in ('cancelled', 'no_show', 'completed')\n    ) then", '\n    ) then');
if (MUTATE === 'sin_unlink_estado') mutate("if v_status is null or v_status not in ('accepted', 'deferred', 'cancelled') then", 'if false then');
if (MUTATE === 'unlink_solo_accepted') mutate("v_status not in ('accepted', 'deferred', 'cancelled')", "v_status is distinct from 'accepted'");
if (MUTATE === 'sin_alcance') mutate("if not public.smyl_can_access_schedule_row(v_tenant, v_appt.branch_id, v_appt.professional_id, v_appt.patient_id)\n     or not public.smyl_can_access_patient(v_tenant, v_appt.patient_id, 'schedule') then", 'if false then');
if (MUTATE === 'sin_quote') mutate('perform public.smyl_link_appointment_quote_item(', 'perform 1; --');
if (MUTATE === 'sin_unlink_quote') mutate("    delete from public.smyl_appointment_quote_links\n     where", "    perform 1; --\n     where");
if (MUTATE === 'sin_filtro_cargo') mutate("and not exists (select 1 from public.smyl_finance_charges c\n                      where c.tenant_id = v_tenant and c.appointment_id = p_appointment_id and c.status <> 'voided')", "and true");
if (MUTATE === 'sin_for_share') mutate("and e.id = v_link.execution_id for share;", "and e.id = v_link.execution_id;");
if (MUTATE === 'sin_alcance_lista') mutate("     and public.smyl_can_access_schedule_row(v_tenant, a.branch_id, a.professional_id, a.patient_id)\n", "");
if (MUTATE === 'sin_clinico') mutate("if v_tenant is null or not public.smyl_has_permission(v_tenant, 'clinical.read') then", 'if v_tenant is null then');
if (MUTATE === 'sin_rls') mutate("(public.smyl_has_permission(tenant_id, 'clinical.read') and public.smyl_can_access_patient(tenant_id, patient_id, 'clinical'))\n    or (public.smyl_has_permission(tenant_id, 'schedule.read') and public.smyl_can_access_patient(tenant_id, patient_id, 'schedule'))", 'true');

const U = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const J = (v) => `'${JSON.stringify(v).replaceAll("'", "''")}'::jsonb`;
const skip = pglitePath ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.';
const block = () => ({ v: 3, type: 'none', site: { tooth: '36', confirmed: true, confirmed_tooth: '36' }, checks: { allergies_reviewed: true, consent_verified: false } });

test('la migración es aditiva, security definer, con search_path, revoke/grant y sin escritura directa', () => {
  const s = read(MIG).replace(/^--.*$/gm, '');
  assert.match(s, /^\s*begin;/m); assert.match(s, /commit;\s*$/);
  assert.match(s, /create table if not exists public\.smyl_appointment_procedures/);
  assert.doesNotMatch(s, /alter table public\.smyl_appointments|alter table public\.smyl_procedure_executions/i);
  assert.equal((s.match(/security definer/g) || []).length, 4);
  assert.equal((s.match(/set search_path = pg_catalog, public/g) || []).length, 5);
  for (const f of ['smyl_link_appointment_procedure(uuid, uuid)', 'smyl_unlink_appointment_procedure(uuid)', 'smyl_appointment_procedure(uuid)', 'smyl_patient_procedure_appointments(uuid)']) {
    assert.ok(s.includes(`revoke all on function public.${f} from public, anon;`), f);
    assert.ok(s.includes(`grant execute on function public.${f} to authenticated;`), f);
  }
  assert.ok(s.includes('revoke all on public.smyl_appointment_procedures from public, anon, authenticated;'));
  assert.ok(s.includes('grant select on public.smyl_appointment_procedures to authenticated;'));
  assert.doesNotMatch(s, /grant (insert|update|delete)/i);
});

test('PostgreSQL: ligar, validaciones, cadena completa, permisos, RLS e idempotencia', { skip }, async (t) => {
  const db = await bootFullSchema();
  t.after(() => db.close());
  await db.exec(sql); // la versión bajo prueba (con mutación si SMYL_MUTATE) reemplaza a la ya cargada
  const adm = async (s, a) => { await db.exec('reset role'); return db.query(s, a); };
  const as = async (u) => { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub',$1,false)", [u || '']); await db.exec('set role ' + (u ? 'authenticated' : 'anon')); };
  const quiet = (fn) => fn().then(() => null, (e) => e);
  const rpc = async (u, q, a) => { await as(u); return (await db.query('select ' + q + ' as r', a)).rows[0].r; };

  const uA = U(1), uB = U(2), SCHED = U(3), NOMAN = U(4), NOSCOPE = U(5);
  await adm(`insert into auth.users(id,email,raw_user_meta_data) values ('${uA}','a@a.test','{"nombre":"Clinica A"}'),('${uB}','b@b.test','{"nombre":"Clinica B"}')`);
  await adm('alter table auth.users disable trigger camila_on_auth_user_created');
  for (const u of [SCHED, NOMAN, NOSCOPE]) await adm(`insert into auth.users(id,email) values ('${u}','${u}@x.test')`);
  await adm('alter table auth.users enable trigger camila_on_auth_user_created');
  for (const u of [SCHED, NOMAN, NOSCOPE]) await adm(`insert into camila_usuarios(id,tenant_id,rol,nombre,email,activo) values ('${u}','${uA}','staff','${u}','${u}@x.test',true)`);
  const b1 = (await adm(`select id from smyl_branches where tenant_id='${uA}' and is_default`)).rows[0].id;
  // roles: SCHED = agenda y clínico de la sucursal 1; NOMAN = solo ver agenda; NOSCOPE = permisos completos pero alcance «propio» sin profesional
  const role = async (code, perms, scope) => {
    const id = (await adm(`insert into smyl_roles(tenant_id,code,name) values ('${uA}','${code}','${code}') returning id`)).rows[0].id;
    for (const p of perms) await adm(`insert into smyl_role_permissions(tenant_id,role_id,permission_key) values ('${uA}','${id}','${p}')`);
    for (const d of ['schedule', 'clinical']) await adm(`insert into smyl_role_scopes(tenant_id,role_id,domain,scope) values ('${uA}','${id}','${d}','${scope}') on conflict (tenant_id,role_id,domain) do update set scope = excluded.scope`);
    return id;
  };
  const rS = await role('agenda_sede', ['schedule.read', 'schedule.manage', 'clinical.read'], 'branches');
  const rN = await role('solo_ver', ['schedule.read', 'clinical.read'], 'branches');
  const rO = await role('sin_alcance', ['schedule.read', 'schedule.manage', 'clinical.read'], 'own');
  await adm(`delete from smyl_member_roles where tenant_id='${uA}' and user_id in ('${SCHED}','${NOMAN}','${NOSCOPE}')`);
  await adm(`insert into smyl_member_roles(tenant_id,user_id,role_id) values ('${uA}','${SCHED}','${rS}'),('${uA}','${NOMAN}','${rN}'),('${uA}','${NOSCOPE}','${rO}')`);
  await adm(`delete from smyl_member_branches where tenant_id='${uA}' and user_id <> '${uA}'`);
  await adm(`insert into smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values ('${uA}','${SCHED}','${b1}',true),('${uA}','${NOMAN}','${b1}',true),('${uA}','${NOSCOPE}','${b1}',true)`);

  // datos clínicos sintéticos (sin disparadores ni llaves foráneas: son el punto de partida)
  await adm('set session_replication_role=replica');
  const patient = async (name) => (await adm(`insert into camila_pacientes(id,tenant_id,nombre,branch_id) values (gen_random_uuid(),'${uA}','${name}','${b1}') returning id`)).rows[0].id;
  const P1 = await patient('Paciente Uno'), P2 = await patient('Paciente Dos');
  const SERVICE = U(60);
  let k = 0;
  const quietly = async (fn) => { await adm('set session_replication_role=replica'); try { return await fn(); } finally { await adm('set session_replication_role=origin'); } };
  const appt = async (patientId, status = 'confirmed') => quietly(async () => (await adm(`insert into smyl_appointments(id,tenant_id,branch_id,patient_id,professional_id,service_id,starts_at,ends_at,status,created_by,updated_by)
    values (gen_random_uuid(),'${uA}','${b1}',${patientId ? `'${patientId}'` : 'null'},gen_random_uuid(),'${SERVICE}', now() + interval '${++k} days', now() + interval '${k} days' + interval '1 hour','${status}','${uA}','${uA}') returning id`)).rows[0].id);
  const exec = async (patientId, item, snapshot, status = 'accepted') => (await adm(`insert into smyl_procedure_executions(id,tenant_id,patient_id,treatment_id,decision_id,proposal_id,proposal_revision,proposal_item_id,plan_revision,accepted_quantity,item_snapshot,status,created_by,updated_by)
    values (gen_random_uuid(),'${uA}','${patientId}',gen_random_uuid(),gen_random_uuid(),'${U(70)}',1,'${item}',1,1,${J(snapshot)},'${status}','${uA}','${uA}') returning id`)).rows[0].id;
  const snap = (extra) => Object.assign({ label: 'Resina en molar', service_id: SERVICE, teeth: ['36', '37'], surfaces: ['O', 'M'] }, extra || {});
  const E1 = await exec(P1, 'item-1', snap()), E2 = await exec(P1, 'item-2', snap({ label: 'Corona', teeth: '11, 12', surfaces: [] }));
  const E3 = await exec(P1, 'item-3', snap()), E4 = await exec(P1, 'item-4', snap(), 'deferred');
  const E5 = await exec(P1, 'item-5', snap(), 'cancelled'), E6 = await exec(P1, 'item-6', snap());
  const EP2 = await exec(P2, 'item-7', snap());
  const EQ = await exec(P1, 'item-8', snap());   // con cargo en la cotización
  await adm('set session_replication_role=origin');
  const status = async (a, s) => { await adm('set session_replication_role=replica'); await adm(`update smyl_appointments set status='${s}' where id='${a}'`); await adm('set session_replication_role=origin'); };
  const links = async () => (await adm('select appointment_id, execution_id from smyl_appointment_procedures order by created_at')).rows;
  const link = (u, a, e) => rpc(u, 'smyl_link_appointment_procedure($1,$2)', [a, e]);

  await t.test('ligar OK, idempotente, y deja auditoría', async () => {
    const a = await appt(P1);
    const r = await link(uA, a, E1);
    assert.deepEqual(r, { ok: true, execution_id: E1, quote_linked: false });
    assert.deepEqual(await link(uA, a, E1), { ok: true, execution_id: E1, quote_linked: false }, 'la misma pareja devuelve OK');
    assert.equal((await links()).filter((x) => x.appointment_id === a).length, 1);
    const au = (await adm(`select count(*)::int n from smyl_audit_events where entity_type='smyl_appointment_procedures' and action='insert'`)).rows[0].n;
    assert.equal(au, 1, 'una sola fila de auditoría');
  });

  await t.test('validaciones: otro paciente, estado de la ejecución, cita cerrada, sin paciente, inexistentes', async () => {
    const a = await appt(P1);
    let e = await quiet(() => link(uA, a, EP2)); assert.equal(e && e.code, '22023'); assert.match(e.message, /no es de este paciente/);
    for (const x of [E4, E5]) { e = await quiet(() => link(uA, a, x)); assert.equal(e && e.code, '22023'); assert.match(e.message, /aceptado y pendiente/); }
    for (const s of ['cancelled', 'no_show', 'completed']) {
      const c = await appt(P1, s);
      e = await quiet(() => link(uA, c, E3)); assert.equal(e && e.code, '22023', s); assert.match(e.message, /cancelada, con inasistencia o completada/);
    }
    e = await quiet(() => link(uA, U(98), E3)); assert.equal(e && e.code, '22023');
    e = await quiet(() => link(uA, a, U(99))); assert.equal(e && e.code, '22023'); assert.match(e.message, /no existe/);
    e = await quiet(() => link(uA, null, E3)); assert.equal(e && e.code, '22023');
    assert.equal((await links()).filter((x) => x.appointment_id === a).length, 0, 'ningún intento fallido dejó fila');
  });

  await t.test('una parte por cita y una cita viva por ejecución; se puede re-ligar si la cita anterior se cancela', async () => {
    const a = await appt(P1), b = await appt(P1);
    await link(uA, a, E2);
    let e = await quiet(() => link(uA, a, E3)); assert.equal(e && e.code, '23505'); assert.match(e.message, /ya está ligada a otro procedimiento/);
    e = await quiet(() => link(uA, b, E2)); assert.equal(e && e.code, '23505'); assert.match(e.message, /ya está ligado a otra cita/);
    await status(a, 'cancelled');
    assert.equal((await link(uA, b, E2)).ok, true, 'la cita anterior se canceló: se libera');
    await status(a, 'no_show');
    await status(b, 'completed');
    const c = await appt(P1);
    assert.equal((await link(uA, c, E2)).ok, true, 'cita anterior completada/inasistencia no bloquea');
  });

  await t.test('permisos: sin schedule.manage 42501; sin acceso al paciente 42501; anónimo no ejecuta', async () => {
    const a = await appt(P1);
    let e = await quiet(() => link(NOMAN, a, E3)); assert.equal(e && e.code, '42501'); assert.match(e.message, /permiso/);
    e = await quiet(() => link(NOSCOPE, a, E3)); assert.equal(e && e.code, '42501'); assert.match(e.message, /acceso/);
    e = await quiet(() => link(uB, a, E3)); assert.ok(e, 'otra clínica: no puede'); assert.ok(['42501', '22023'].includes(e.code));
    e = await quiet(() => link(null, a, E3)); assert.ok(e, 'anónimo');
    assert.equal((await links()).filter((x) => x.appointment_id === a).length, 0);
    // con permiso y alcance de sucursal sí
    assert.equal((await link(SCHED, a, E3)).ok, true);
    await adm(`select 1`); // reset
  });

  await t.test('liga también el renglón de la cotización cuando ya tiene cargo, y no falla cuando no lo tiene', async () => {
    const a = await appt(P1), b = await appt(P1);
    await adm('set session_replication_role=replica');
    await adm(`insert into smyl_finance_charges(id,tenant_id,patient_id,status,idempotency_key,created_by,proposal_id,proposal_revision,proposal_item_id,concept,quantity,unit_price,discount_amount,tax_amount,total_amount)
      values (gen_random_uuid(),'${uA}','${P1}','open',gen_random_uuid(),'${uA}','${U(70)}',1,'item-8','Resina',1,100,0,0,100)`);
    await adm('set session_replication_role=origin');
    const r = await link(uA, a, EQ);
    assert.deepEqual(r, { ok: true, execution_id: EQ, quote_linked: true });
    const ql = (await adm(`select proposal_item_id from smyl_appointment_quote_links where appointment_id='${a}'`)).rows;
    assert.deepEqual(ql.map((x) => x.proposal_item_id), ['item-8'], 'la cita queda ligada al renglón con cargo');
    assert.equal((await link(uA, a, EQ)).quote_linked, true, 'idempotente también en la cotización');
    assert.equal((await adm(`select count(*)::int n from smyl_appointment_quote_links where appointment_id='${a}'`)).rows[0].n, 1);
    const r2 = await link(uA, b, E6); // sin cargo
    assert.deepEqual(r2, { ok: true, execution_id: E6, quote_linked: false });
    assert.equal((await adm(`select count(*)::int n from smyl_appointment_quote_links where appointment_id='${b}'`)).rows[0].n, 0);
  });

  await t.test('smyl_appointment_procedure: pieza, caras, servicio y permisos', async () => {
    const lista = (await adm(`select a.id, ap.execution_id from smyl_appointment_procedures ap join smyl_appointments a on a.id=ap.appointment_id where ap.execution_id='${E2}' order by a.starts_at desc limit 1`)).rows[0];
    const r = await rpc(uA, 'smyl_appointment_procedure($1)', [lista.id]);
    assert.equal(r.execution_id, E2); assert.equal(r.label, 'Corona'); assert.equal(r.status, 'accepted'); assert.equal(r.service_id, SERVICE);
    assert.deepEqual(r.teeth, ['11', '12'], 'texto separado por comas se normaliza a arreglo');
    assert.deepEqual(r.surfaces, []);
    assert.deepEqual(Object.keys(r).sort(), ['execution_id', 'label', 'plan_item_id', 'proposal_id', 'proposal_item_id', 'service_id', 'status', 'surfaces', 'teeth']);
    assert.equal(r.proposal_id, U(70)); assert.equal(r.proposal_item_id, 'item-2');
    const a1 = (await adm(`select appointment_id from smyl_appointment_procedures where execution_id='${E1}'`)).rows[0].appointment_id;
    const r1 = await rpc(uA, 'smyl_appointment_procedure($1)', [a1]);
    assert.deepEqual(r1.teeth, ['36', '37']); assert.deepEqual(r1.surfaces, ['O', 'M']);
    assert.equal(await rpc(uA, 'smyl_appointment_procedure($1)', [await appt(P1)]), null, 'sin parte ligada: null');
    assert.equal(await rpc(uA, 'smyl_appointment_procedure($1)', [U(97)]), null);
    assert.deepEqual((await rpc(SCHED, 'smyl_appointment_procedure($1)', [a1])).teeth, ['36', '37'], 'con clinical.read y alcance');
    let e = await quiet(() => rpc(NOSCOPE, 'smyl_appointment_procedure($1)', [a1])); assert.equal(e && e.code, '42501', 'sin alcance clínico: «Sin acceso», no vacío');
    await adm(`delete from smyl_role_permissions where tenant_id='${uA}' and permission_key='clinical.read' and role_id='${rN}'`);
    e = await quiet(() => rpc(NOMAN, 'smyl_appointment_procedure($1)', [a1])); assert.equal(e && e.code, '42501', 'sin clinical.read');
    await adm(`insert into smyl_role_permissions(tenant_id,role_id,permission_key) values ('${uA}','${rN}','clinical.read')`);
    e = await quiet(() => rpc(null, 'smyl_appointment_procedure($1)', [a1])); assert.ok(e, 'anónimo');
  });

  await t.test('smyl_patient_procedure_appointments: solo citas vivas ligadas, con alcance', async () => {
    const rows = async (u, p) => { await as(u); return (await db.query('select execution_id, appointment_id, starts_at, appointment_status from smyl_patient_procedure_appointments($1)', [p])).rows; };
    const all = await rows(uA, P1);
    const vivas = (await adm(`select ap.execution_id, ap.appointment_id from smyl_appointment_procedures ap join smyl_appointments a on a.id=ap.appointment_id where ap.patient_id='${P1}' and a.status not in ('cancelled','no_show','completed')`)).rows;
    assert.ok(vivas.length >= 3);
    assert.deepEqual(all.map((x) => x.appointment_id).sort(), vivas.map((x) => x.appointment_id).sort());
    assert.ok(all.every((x) => x.starts_at && ['confirmed', 'arrived', 'in_progress'].includes(x.appointment_status)));
    assert.deepEqual(Object.keys(all[0]).sort(), ['appointment_id', 'appointment_status', 'execution_id', 'starts_at']);
    assert.deepEqual(await rows(uA, P2), []);
    assert.equal((await rows(NOMAN, P1)).length, all.length, 'solo ver agenda también lista');
    const e = await quiet(() => rows(NOSCOPE, P1)); assert.equal(e && e.code, '42501');
    const e2 = await quiet(() => rows(null, P1)); assert.ok(e2);
  });

  await t.test('quitar y volver a agendar (cantidad 1): la unidad del renglón se libera y no hay doble cobro', async () => {
    const A = await appt(P1), B = await appt(P1);
    await adm('set session_replication_role=replica');
    const EZ = await exec(P1, 'item-20', snap());
    await adm(`insert into smyl_finance_charges(id,tenant_id,patient_id,status,idempotency_key,created_by,proposal_id,proposal_revision,proposal_item_id,concept,quantity,unit_price,discount_amount,tax_amount,total_amount)
      values (gen_random_uuid(),'${uA}','${P1}','open',gen_random_uuid(),'${uA}','${U(70)}',1,'item-20','Resina',1,100,0,0,100)`);
    await adm('set session_replication_role=origin');
    const nql = async (a) => (await adm(`select count(*)::int n from smyl_appointment_quote_links where appointment_id='${a}'`)).rows[0].n;
    assert.equal((await link(uA, A, EZ)).quote_linked, true);
    assert.equal((await adm(`select quote_link_created from smyl_appointment_procedures where appointment_id='${A}'`)).rows[0].quote_link_created, true);
    assert.deepEqual(await rpc(uA, 'smyl_unlink_appointment_procedure($1)', [A]), { ok: true, removed: true });
    assert.equal(await nql(A), 0, 'A ya no queda cubierta');
    assert.equal((await link(uA, B, EZ)).quote_linked, true, 'B sí queda ligada al renglón');
    assert.equal(await nql(B), 1);
  });

  await t.test('si la cita ya tiene cargo vigente, quitar la parte conserva el enlace de cotización; un enlace previo nunca se borra', async () => {
    const C = await appt(P1), D = await appt(P1);
    await adm('set session_replication_role=replica');
    const E1x = await exec(P1, 'item-21', snap()), E2x = await exec(P1, 'item-22', snap());
    for (const it of ['item-21', 'item-22']) await adm(`insert into smyl_finance_charges(id,tenant_id,patient_id,status,idempotency_key,created_by,proposal_id,proposal_revision,proposal_item_id,concept,quantity,unit_price,discount_amount,tax_amount,total_amount)
      values (gen_random_uuid(),'${uA}','${P1}','open',gen_random_uuid(),'${uA}','${U(70)}',1,'${it}','Resina',1,100,0,0,100)`);
    await adm('set session_replication_role=origin');
    const nql = async (a) => (await adm(`select count(*)::int n from smyl_appointment_quote_links where appointment_id='${a}'`)).rows[0].n;
    await link(uA, C, E1x);
    await adm('set session_replication_role=replica');
    await adm(`insert into smyl_finance_charges(id,tenant_id,patient_id,appointment_id,status,idempotency_key,created_by,concept,quantity,unit_price,discount_amount,tax_amount,total_amount)
      values (gen_random_uuid(),'${uA}','${P1}','${C}','open',gen_random_uuid(),'${uA}','Consulta',1,100,0,0,100)`);
    await adm('set session_replication_role=origin');
    await rpc(uA, 'smyl_unlink_appointment_procedure($1)', [C]);
    assert.equal(await nql(C), 1, 'con cargo de la cita el enlace se conserva');
    // enlace previo (hecho a mano antes de ligar la parte): el vínculo no lo creó, no se borra
    await rpc(uA, 'smyl_link_appointment_quote_item($1,$2,$3)', [D, U(70), 'item-22']);
    await link(uA, D, E2x);
    assert.equal((await adm(`select quote_link_created from smyl_appointment_procedures where appointment_id='${D}'`)).rows[0].quote_link_created, false);
    await rpc(uA, 'smyl_unlink_appointment_procedure($1)', [D]);
    assert.equal(await nql(D), 1, 'el enlace previo se conserva');
  });

  await t.test('la lista de citas ligadas no muestra citas de otra sucursal a quien no tiene alcance', async () => {
    const b2 = (await adm(`insert into smyl_branches(id,tenant_id,name,is_default) values (gen_random_uuid(),'${uA}','Sucursal 2',false) returning id`)).rows[0].id;
    const a = await appt(P1);
    await adm('set session_replication_role=replica');
    await adm(`update smyl_appointments set branch_id='${b2}' where id='${a}'`);
    const EB = await exec(P1, 'item-30', snap());
    await adm(`insert into smyl_appointment_procedures(tenant_id,appointment_id,execution_id,patient_id) values ('${uA}','${a}','${EB}','${P1}')`);
    await adm('set session_replication_role=origin');
    const ids = async (u) => { await as(u); return (await db.query('select appointment_id from smyl_patient_procedure_appointments($1)', [P1])).rows.map((x) => x.appointment_id); };
    assert.ok((await ids(uA)).includes(a), 'dueño: la ve');
    assert.ok(!(await ids(SCHED)).includes(a), 'alcance de otra sucursal: no la ve');
  });

  await t.test('RLS: sin escritura directa y la lectura respeta el alcance', async () => {
    await as(uA);
    let e = await quiet(() => db.query(`insert into smyl_appointment_procedures(tenant_id,appointment_id,execution_id,patient_id) select tenant_id,appointment_id,execution_id,patient_id from smyl_appointment_procedures limit 1`));
    assert.equal(e && e.code, '42501', 'insert directo');
    e = await quiet(() => db.query(`update smyl_appointment_procedures set patient_id = patient_id`)); assert.equal(e && e.code, '42501', 'update directo');
    e = await quiet(() => db.query(`delete from smyl_appointment_procedures`)); assert.equal(e && e.code, '42501', 'delete directo');
    const total = (await adm('select count(*)::int n from smyl_appointment_procedures')).rows[0].n;
    await as(uA); assert.equal((await db.query('select count(*)::int n from smyl_appointment_procedures')).rows[0].n, total);
    await as(SCHED); assert.equal((await db.query('select count(*)::int n from smyl_appointment_procedures')).rows[0].n, total, 'con alcance de la sucursal');
    await as(NOSCOPE); assert.equal((await db.query('select count(*)::int n from smyl_appointment_procedures')).rows[0].n, 0, 'sin alcance no ve nada');
    await as(null); e = await quiet(() => db.query('select 1 from smyl_appointment_procedures')); assert.ok(e, 'anónimo');
  });

  await t.test('unlink: solo mientras la ejecución está «accepted»; retira el enlace de cotización que creó; audita', async () => {
    const a = await appt(P1);
    const dels = async () => (await adm(`select count(*)::int n from smyl_audit_events where entity_type='smyl_appointment_procedures' and action='delete'`)).rows[0].n;
    const dels0 = await dels();
    const E8 = await (async () => { await adm('set session_replication_role=replica'); const x = await exec(P1, 'item-10', snap()); await adm('set session_replication_role=origin'); return x; })();
    await link(uA, a, E8);
    let e = await quiet(() => rpc(NOMAN, 'smyl_unlink_appointment_procedure($1)', [a])); assert.equal(e && e.code, '42501');
    e = await quiet(() => rpc(NOSCOPE, 'smyl_unlink_appointment_procedure($1)', [a])); assert.equal(e && e.code, '42501');
    // (con la ejecución en curso no se desliga: lo cubre la prueba de la cadena completa)
    // la cita de EQ: el enlace de cotización lo creó este vínculo, así que se retira al desligar
    const aq = (await adm(`select appointment_id from smyl_appointment_procedures where execution_id='${EQ}'`)).rows[0].appointment_id;
    assert.deepEqual(await rpc(uA, 'smyl_unlink_appointment_procedure($1)', [aq]), { ok: true, removed: true });
    assert.equal((await adm(`select count(*)::int n from smyl_appointment_quote_links where appointment_id='${aq}'`)).rows[0].n, 0, 'el enlace de cotización que creó este vínculo se retira');
    assert.deepEqual(await rpc(uA, 'smyl_unlink_appointment_procedure($1)', [a]), { ok: true, removed: true });
    assert.deepEqual(await rpc(uA, 'smyl_unlink_appointment_procedure($1)', [a]), { ok: true, removed: false }, 'sin vínculo: nada que quitar');
    assert.equal((await dels()) - dels0, 2);
    assert.equal((await link(uA, a, E8)).ok, true, 'se puede volver a ligar');
  });

  await t.test('la parte se cancela o se difiere estando ligada: la cita se puede liberar y ligar a otra parte', async () => {
    for (const st of ['cancelled', 'deferred']) {
      const a = await appt(P1);
      await adm('set session_replication_role=replica'); const EX = await exec(P1, 'item-lib-' + st, snap()), EY = await exec(P1, 'item-lib2-' + st, snap()); await adm('set session_replication_role=origin');
      await link(uA, a, EX);
      await adm(`update smyl_procedure_executions set status='${st}' where id='${EX}'`);
      const e = await quiet(() => link(uA, a, EY)); assert.equal(e && e.code, '23505', 'sigue ocupada hasta quitarla');
      assert.deepEqual(await rpc(uA, 'smyl_unlink_appointment_procedure($1)', [a]), { ok: true, removed: true }, st);
      assert.equal((await link(uA, a, EY)).ok, true, 'libre: se liga a otra parte');
    }
  });

  await t.test('cadena completa: ligar -> nota del procedimiento con esa cita -> firmar -> ejecución completada y realización', async () => {
    const a = await appt(P1);
    await adm('set session_replication_role=replica'); const EC = await exec(P1, 'item-11', snap({ label: 'Resina cadena' })); await adm('set session_replication_role=origin');
    await link(uA, a, EC);
    const info = await rpc(uA, 'smyl_appointment_procedure($1)', [a]);
    assert.equal(info.execution_id, EC);
    const note = 'abababab-1111-4111-8111-abababababab';
    await as(uA);
    const created = (await db.query(`select smyl_create_procedure_note_v1($1,$2,$3,null,null,${J({ assessment: '', plan: 'Se realizó', procedure: block() })}) r`, [info.execution_id, note, a])).rows[0].r;
    assert.equal(created.execution.status, 'in_progress'); assert.equal(created.execution.appointment_id, a);
    // ya en curso: no se desliga, y ligar la misma pareja sigue siendo OK
    let e = await quiet(() => rpc(uA, 'smyl_unlink_appointment_procedure($1)', [a])); assert.equal(e && e.code, '55000');
    assert.equal((await link(uA, a, EC)).ok, true);
    assert.equal((await rpc(uA, 'smyl_appointment_procedure($1)', [a])).status, 'in_progress');
    await adm(`update smyl_clinical_notes set status='signed', signed_by='${uA}', signed_at=now(), signed_hash='hash-cadena' where id='${note}'`);
    assert.deepEqual((await adm(`select status, completed_at is not null as done from smyl_procedure_executions where id='${EC}'`)).rows[0], { status: 'completed', done: true });
    const perf = (await adm(`select kind, note_id from smyl_procedure_performances where execution_id='${EC}'`)).rows;
    assert.deepEqual(perf, [{ kind: 'performed', note_id: note }]);
    assert.equal((await rpc(uA, 'smyl_appointment_procedure($1)', [a])).status, 'completed');
  });

  await t.test('aplicar la migración dos veces no cambia nada; permisos de las funciones y de la tabla', async () => {
    await adm('reset role');
    const before = (await db.query('select count(*)::int n from smyl_appointment_procedures')).rows[0].n;
    await db.exec(sql); await db.exec(sql);
    assert.equal((await db.query('select count(*)::int n from smyl_appointment_procedures')).rows[0].n, before);
    for (const f of ['smyl_link_appointment_procedure', 'smyl_unlink_appointment_procedure', 'smyl_appointment_procedure', 'smyl_patient_procedure_appointments']) {
      assert.equal((await db.query(`select count(*)::int n from pg_proc where proname='${f}'`)).rows[0].n, 1, f);
      const g = (await db.query(`select has_function_privilege('anon', p.oid, 'execute') a, has_function_privilege('authenticated', p.oid, 'execute') u from pg_proc p where proname='${f}'`)).rows[0];
      assert.deepEqual(g, { a: false, u: true }, f);
    }
    assert.match((await db.query(`select pg_get_functiondef(p.oid) d from pg_proc p where proname='smyl_unlink_appointment_procedure'`)).rows[0].d, /for share/, 'lee la ejecución con for share');
    const tg = (await db.query(`select has_table_privilege('anon','smyl_appointment_procedures','select') s, has_table_privilege('authenticated','smyl_appointment_procedures','insert') i, has_table_privilege('authenticated','smyl_appointment_procedures','select') a`)).rows[0];
    assert.deepEqual(tg, { s: false, i: false, a: true });
    assert.equal((await db.query(`select count(*)::int n from pg_policies where tablename='smyl_appointment_procedures'`)).rows[0].n, 1);
  });

  await t.test('el centinela reconoce la migración y falla sin ella', async () => {
    await adm('reset role');
    const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
    let s = SENTINELAS['20270201100000'] && SENTINELAS['20270201100000'].sentinel;
    assert.ok(s, 'hay centinela');
    if (MUTATE === 'sentinel_flojo') s = 'select true as ok';
    assert.equal((await db.query(s)).rows[0].ok, true);
    await db.exec('drop function public.smyl_patient_procedure_appointments(uuid)');
    assert.equal((await db.query(s)).rows[0].ok, false);
    await db.exec('drop table public.smyl_appointment_procedures cascade');
    assert.equal((await db.query(s)).rows[0].ok, false);
  });
});
