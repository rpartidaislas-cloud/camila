// Entrevista inicial: la ficha avisa de las respuestas de MILA sin pasar al expediente (migración 20270204100000) contra Postgres real
// en memoria (PGlite). pending: con/sin permiso clínico, otro paciente/otra clínica/fuera de alcance → nada; done: patients.manage o
// clinical.write con alcance, 42501 sin permiso, P0002 si la entrevista es de otro paciente, 55000 con urgencia sin atender, idempotente.
// SMYL_MUTATE=pending_sin_alcance | done_sin_alcance debe tumbar la prueba.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createHash, randomBytes, randomUUID as uuid } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
let pglite;
try { pglite = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [path.resolve(process.env.SMYL_PGLITE_DIR)] : []), path.resolve('.')] }); }
catch (e) { if (e.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw e; }
const MIGS = ['20270102110000_smyl_interview_intakes', '20270103100000_smyl_interview_intake_review', '20270104100000_smyl_interview_intake_voice', '20270105100000_smyl_interview_intake_voice_resume',
  '20270106100000_smyl_interview_intake_voice_review', '20270107110000_smyl_interview_intake_urgent', '20270110100000_smyl_interview_intake_followup', '20270112100000_smyl_interview_intake_screen_tts',
  '20270113100000_smyl_interview_intake_voice_profile', '20270114100000_smyl_interview_intake_metrics', '20270115100000_smyl_interview_intake_voice_datos',
  '20270116100000_smyl_interview_intake_urgent_keep'].map((n) => read(`supabase/migrations/${n}.sql`));
let migration = read('supabase/migrations/20270204100000_smyl_interview_intake_patient_pending.sql');
const MUTATE = process.env.SMYL_MUTATE || '';
const mutate = (from, to) => { assert.ok(migration.includes(from), 'mutación no aplicable: ' + from); migration = migration.split(from).join(to); };
if (MUTATE === 'pending_sin_alcance') mutate("if p_patient is null or not public.smyl_can_access_patient(v_tenant, p_patient, 'clinical') then", 'if p_patient is null then');
else if (MUTATE === 'done_sin_alcance') mutate("or (public.smyl_has_permission(v_tenant, 'clinical.write') and public.smyl_can_access_patient(v_tenant, p_patient, 'clinical'))) then", "or public.smyl_has_permission(v_tenant, 'clinical.write')) then");
else if (MUTATE) assert.fail('mutación desconocida: ' + MUTATE);
const sha = (s) => createHash('sha256').update(s).digest('hex');
const secret = () => randomBytes(32).toString('base64url');

test('contrato de código: aditiva, sin tocar datos clínicos ni funciones existentes, fija search_path, sin anon', () => {
  const orig = read('supabase/migrations/20270204100000_smyl_interview_intake_patient_pending.sql');
  const code = orig.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdrop\s+(table|column|function|trigger)\b|\btruncate\b|\bdelete\s+from\b|\balter\s+table\b|\binsert\s+into\b/i);
  assert.match(code, /^\s*begin;/m);
  assert.match(code, /commit;\s*$/);
  assert.equal((code.match(/create or replace function/g) || []).length, 2);
  assert.equal((code.match(/security definer\s+set search_path = pg_catalog, public/g) || []).length, 2);
  assert.ok(code.includes('revoke all on function public.smyl_interview_intake_patient_pending(uuid) from public, anon;'));
  assert.ok(code.includes('revoke all on function public.smyl_interview_intake_patient_done(uuid, uuid) from public, anon;'));
  assert.ok(code.includes('grant execute on function public.smyl_interview_intake_patient_pending(uuid) to authenticated;'));
  assert.ok(code.includes('grant execute on function public.smyl_interview_intake_patient_done(uuid, uuid) to authenticated;'));
  assert.doesNotMatch(code, /grant [^;]*\bto [^;]*\banon\b/i);
  assert.match(orig, /20270103100000/); assert.match(orig, /20270116100000/);
});

test('PostgreSQL: respuestas de MILA pendientes en la ficha', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pglite).href);
  const db = new PGlite();
  t.after(() => db.close());
  const q = (s, a = []) => db.query(s, a), exec = (s) => db.exec(s);
  await exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await exec(`
    alter table smyl_branches add column if not exists active boolean default true, add column if not exists is_default boolean default false;
    alter table camila_pacientes
      add column apellido text not null default '', add column email text not null default '', add column telefono text not null default '',
      add column fecha_nacimiento date, add column genero text, add column notas text not null default '', add column branch_id uuid,
      add column ciclo_vida text not null default 'paciente' check (ciclo_vida in ('prospecto','paciente')),
      add column registro_estado text not null default 'completo' check (registro_estado in ('completo','pendiente','por_verificar')),
      add column created_at timestamptz not null default now();
    create or replace function public.smyl_tenant_active(p_tenant uuid) returns boolean language sql stable security definer set search_path = pg_catalog, public as $$
      select exists (select 1 from public.camila_tenants t where t.id = p_tenant and t.activo) $$;
    create or replace function public.smyl_branch_access(p_tenant_id uuid, p_branch_id uuid) returns boolean language sql stable security definer set search_path = pg_catalog, public as $$
      select public.smyl_tenant_active(p_tenant_id)
         and exists (select 1 from public.smyl_branches b where b.tenant_id = p_tenant_id and b.id = p_branch_id and b.active)
         and (public.smyl_has_permission(p_tenant_id, 'branches.all')
              or exists (select 1 from public.smyl_member_branches mb join public.camila_usuarios cu on cu.tenant_id = mb.tenant_id and cu.id = mb.user_id
                         where mb.tenant_id = p_tenant_id and mb.branch_id = p_branch_id and mb.user_id = auth.uid() and cu.activo)) $$;
    grant execute on function public.smyl_tenant_active(uuid) to authenticated, service_role;
    grant execute on function public.smyl_branch_access(uuid, uuid) to authenticated;
  `);
  for (const m of MIGS) await exec(m);
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20270204100000'].sentinel)).rows[0].ok, false, 'antes de aplicarla el centinela dice que no');
  await exec(migration);
  await exec(migration); // idempotente
  assert.equal((await q(SENTINELAS['20270204100000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');

  const T = uuid(), T2 = uuid(), b1 = uuid();
  const U = { sinSuc: uuid(), recep: uuid(), dr: uuid(), lector: uuid(), sinsalud: uuid(), drOwn: uuid(), gestor: uuid(), otro: uuid() };
  await q('insert into auth.users(id) values($1),($2),($3),($4),($5),($6),($7),($8),($9),($10)', [T, T2, ...Object.values(U)]);
  await q("insert into camila_tenants(id,nombre) values($1,'Clínica Prueba'),($2,'Otra clínica')", [T, T2]);
  await q("insert into camila_usuarios(id,tenant_id,rol) values($1,$3,'staff'),($2,$3,'staff'),($4,$3,'staff'),($5,$3,'staff'),($6,$3,'staff'),($7,$3,'staff')",
    [U.recep, U.dr, T, U.lector, U.sinsalud, U.drOwn, U.gestor]);
  await q("insert into camila_usuarios(id,tenant_id,rol) values($1,$2,'dueño')", [U.otro, T2]);
  await q("insert into smyl_branches(id,tenant_id,name,is_default) values($1,$2,'Lomas',true)", [b1, T]);
  // Roles: recepción (solo gestionar pacientes), doctora (escribe y lee), lector (solo lee), sin salud (ni lee ni escribe lo clínico),
  // doctora con alcance «solo sus pacientes», gestor con alcance clínico amplio pero sin permisos clínicos.
  const roles = { recep: uuid(), dr: uuid(), lector: uuid(), sinsalud: uuid(), drOwn: uuid(), gestor: uuid() };
  const perms = { recep: ['patients.manage'], dr: ['clinical.read', 'clinical.write'], lector: ['clinical.read'], sinsalud: ['agenda.view'], drOwn: ['clinical.read', 'clinical.write'], gestor: ['patients.manage'] };
  const scope = { dr: 'clinic', lector: 'clinic', sinsalud: 'clinic', drOwn: 'care_team', gestor: 'clinic' };
  for (const k of Object.keys(roles)) {
    await q('insert into smyl_roles(id,tenant_id,code,name) values($1,$2,$3,$3)', [roles[k], T, k]);
    for (const p of perms[k]) await q('insert into smyl_role_permissions(tenant_id,role_id,permission_key) values($1,$2,$3)', [T, roles[k], p]);
    await q('insert into smyl_member_roles(tenant_id,user_id,role_id) values($1,$2,$3)', [T, U[k], roles[k]]);
    await q('insert into smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values($1,$2,$3,true)', [T, U[k], b1]);
    if (scope[k]) await q("insert into smyl_role_scopes(tenant_id,role_id,domain,scope) values($1,$2,'clinical',$3)", [T, roles[k], scope[k]]);
  }
  await q("insert into smyl_role_scopes(tenant_id,role_id,domain,scope) values($1,$2,'patients','clinic')", [T, roles.recep]);
  // patients.manage pero SIN sucursal asignada: no alcanza la sucursal de la entrevista
  await q("insert into camila_usuarios(id,tenant_id,rol) values($1,$2,'staff')", [U.sinSuc, T]);
  await q('insert into smyl_member_roles(tenant_id,user_id,role_id) values($1,$2,$3)', [T, U.sinSuc, roles.recep]);
  await q("insert into smyl_professionals(tenant_id,user_id,display_name) values($1,$2,'Dra. Prueba')", [T, U.drOwn]);

  const as = async (user) => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub',$1,false)", [user || '']); await exec('set role authenticated'); };
  const asService = async () => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub','',false)"); await exec('set role service_role'); };
  const asAnon = async () => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub','',false)"); await exec('set role anon'); };
  const admin = async () => { await exec('reset role'); };
  const rpc = async (name, args) => (await q(`select ${name}(${args.map((_, i) => '$' + (i + 1)).join(',')}) as r`, args)).rows[0].r;
  const rejects = (p, re) => assert.rejects(p, (e) => re.test(`${e.code} ${e.message}`));
  const contacto = { nombre: 'Marisol', apellido: 'Quintana Prueba', fecha_nacimiento: '1988-03-09', genero: 'femenino' };
  const answers = (alerta) => ({ document: { alerts: [alerta], alerts_status: 'yes', allergy_records: [], allergies_status: 'no' }, evidence: [], needs_review: [], follow_ups: [], coverage: { alerts: 'yes', allergies: 'no' }, source: 'form', updated_at: new Date().toISOString() });
  let n = 0;
  // Una entrevista enviada y ACEPTADA (crea un paciente nuevo); devuelve { id, patient }.
  const aceptada = async (alerta = 'Toma anticoagulante de prueba') => {
    n += 1;
    const token = secret(), device = secret();
    await as(U.recep);
    const made = await rpc('smyl_interview_intake_create', [null, sha(token)]);
    await asService();
    await rpc('smyl_interview_intake_pair', [sha(token), sha(device)]);
    const dh = sha(device);
    await rpc('smyl_interview_intake_contact', [made.id, dh, { ...contacto, telefono: `+52 55 ${String(2000 + n).padStart(4, '0')} 5555`, email: `p${n}@ejemplo.mx` }]);
    await rpc('smyl_interview_intake_consent', [made.id, dh, 'smyl-integral-2026-11-v3', sha('aviso')]);
    await rpc('smyl_interview_intake_submit', [made.id, dh, answers(alerta)]);
    await as(U.recep);
    const acc = await rpc('smyl_interview_intake_accept', [made.id, true, null]);
    assert.equal(acc.ok, true);
    return { id: made.id, patient: acc.patient_id };
  };
  const row = async (id) => { await admin(); return (await q('select * from smyl_interview_intakes where id=$1', [id])).rows[0]; };
  const pending = async (user, patient) => { await as(user); return rpc('smyl_interview_intake_patient_pending', [patient]); };
  const done = async (user, id, patient) => { await as(user); return rpc('smyl_interview_intake_patient_done', [id, patient]); };
  const NO = /42501/, P2 = /P0002|no existe o no tienes acceso/, URG = /55000|urgencia sin atender/;

  await t.test('pending: la doctora (clinical.write + alcance) ve las respuestas y puede descartarlas', async () => {
    const i = await aceptada();
    const r = await pending(U.dr, i.patient);
    assert.equal(r.ok, true); assert.equal(r.pending, true); assert.equal(r.id, i.id);
    assert.equal(r.answers_hidden, false); assert.equal(r.can_discard, true);
    assert.deepEqual(r.answers.document.alerts, ['Toma anticoagulante de prueba']);
    assert.ok(r.submitted_at && r.retention_expires_at && r.privacy_consent_at);
    assert.equal((await pending(U.lector, i.patient)).answers_hidden, false, 'clinical.read también las ve');
    assert.equal((await pending(U.lector, i.patient)).can_discard, false, 'solo leer no permite descartar');
    // Es de solo lectura: nada cambia
    const r2 = await row(i.id); assert.equal(r2.status, 'accepted'); assert.ok(r2.answers); assert.equal(r2.purged_at, null);
  });

  await t.test('pending: con alcance pero sin permiso clínico → «oculto» (Sin acceso), sin respuestas', async () => {
    const i = await aceptada();
    for (const u of [U.sinsalud, U.gestor]) {
      const r = await pending(u, i.patient);
      assert.equal(r.pending, true); assert.equal(r.answers_hidden, true); assert.equal(r.answers, null); assert.equal(r.id, i.id);
      assert.equal('can_discard' in r, false);
      assert.ok(!JSON.stringify(r).includes('anticoagulante'), 'no se filtra ningún dato');
    }
  });

  await t.test('pending: sin alcance clínico sobre el paciente responde igual que «no hay» (sin error)', async () => {
    const i = await aceptada();
    for (const u of [U.recep, U.drOwn]) assert.deepEqual(await pending(u, i.patient), { ok: true, pending: false }, 'usuario sin alcance clínico');
    assert.deepEqual(await pending(U.dr, uuid()), { ok: true, pending: false }, 'paciente inexistente');
    assert.deepEqual(await pending(U.dr, null), { ok: true, pending: false });
  });

  await t.test('pending: otro paciente sin entrevista, otra clínica, anon y sin sesión no ven nada', async () => {
    const i = await aceptada();
    const otro = await aceptada('Otra alerta de prueba');
    // la entrevista de «otro» no se ve al preguntar por el paciente de «i» (ni al revés)
    assert.equal((await pending(U.dr, i.patient)).id, i.id);
    assert.equal((await pending(U.dr, otro.patient)).id, otro.id);
    await admin();
    const sinEntrevista = (await q("insert into camila_pacientes(tenant_id,nombre) values($1,'Sin entrevista') returning id", [T])).rows[0].id;
    assert.deepEqual(await pending(U.dr, sinEntrevista), { ok: true, pending: false });
    assert.deepEqual(await pending(U.otro, i.patient), { ok: true, pending: false }, 'otra clínica');
    await asAnon(); await rejects(rpc('smyl_interview_intake_patient_pending', [i.patient]), /permission denied|42501/);
    await as(null); await rejects(rpc('smyl_interview_intake_patient_pending', [i.patient]), NO);
  });

  await t.test('pending: una entrevista ya depurada, rechazada o sin respuestas no aparece', async () => {
    const i = await aceptada();
    await admin(); await q("update smyl_interview_intakes set status = 'rejected' where id = $1", [i.id]);
    assert.equal((await pending(U.dr, i.patient)).pending, false, 'rechazada');
    await admin(); await q("update smyl_interview_intakes set status = 'accepted', answers = null where id = $1", [i.id]);
    assert.equal((await pending(U.dr, i.patient)).pending, false, 'sin respuestas');
  });

  await t.test('done con patients.manage: borra contacto y respuestas, es idempotente y después pending:false', async () => {
    const i = await aceptada();
    assert.equal((await done(U.recep, i.id, i.patient)).ok, true);
    const r = await row(i.id);
    assert.ok(r.purged_at); assert.equal(r.answers, null); assert.equal(r.contact, null); assert.equal(r.device_hash, null); assert.equal(r.status, 'accepted'); assert.equal(r.linked_patient_id, i.patient);
    const at = r.purged_at;
    assert.equal((await done(U.recep, i.id, i.patient)).ok, true, 'segunda vez: ok');
    assert.equal((await row(i.id)).purged_at.getTime(), at.getTime(), 'no vuelve a cambiar la fecha');
    assert.deepEqual(await pending(U.dr, i.patient), { ok: true, pending: false });
    // el paciente sigue ahí: solo se borró la copia temporal
    await admin(); assert.equal((await q('select count(*)::int c from camila_pacientes where id=$1', [i.patient])).rows[0].c, 1);
  });

  await t.test('done con clinical.write + alcance clínico (sin patients.manage)', async () => {
    const i = await aceptada();
    assert.equal((await done(U.dr, i.id, i.patient)).ok, true);
    assert.ok((await row(i.id)).purged_at);
    assert.equal((await pending(U.dr, i.patient)).pending, false);
  });

  await t.test('done: sin permiso → 42501; clinical.write sin alcance sobre el paciente → 42501; no borra nada', async () => {
    const i = await aceptada();
    for (const u of [U.lector, U.sinsalud, U.drOwn]) { await as(u); await rejects(rpc('smyl_interview_intake_patient_done', [i.id, i.patient]), NO); }
    await as(null); await rejects(rpc('smyl_interview_intake_patient_done', [i.id, i.patient]), NO);
    await asAnon(); await rejects(rpc('smyl_interview_intake_patient_done', [i.id, i.patient]), /permission denied|42501/);
    const r = await row(i.id); assert.equal(r.purged_at, null); assert.ok(r.answers); assert.ok(r.contact);
  });

  await t.test('done: entrevista de otro paciente, otra clínica, inexistente o no aceptada → P0002 y no borra', async () => {
    const a = await aceptada(), b = await aceptada('Alerta de b');
    await as(U.dr); await rejects(rpc('smyl_interview_intake_patient_done', [a.id, b.patient]), P2);
    await as(U.recep); await rejects(rpc('smyl_interview_intake_patient_done', [a.id, b.patient]), P2);
    await as(U.recep); await rejects(rpc('smyl_interview_intake_patient_done', [uuid(), a.patient]), P2);
    await as(U.otro); await rejects(rpc('smyl_interview_intake_patient_done', [a.id, a.patient]), NO);
    await admin(); await q("update smyl_interview_intakes set status = 'rejected' where id = $1", [b.id]);
    await as(U.recep); await rejects(rpc('smyl_interview_intake_patient_done', [b.id, b.patient]), P2);
    assert.equal((await row(a.id)).purged_at, null); assert.ok((await row(a.id)).answers);
  });

  await t.test('done con una urgencia sin atender → 55000 y no borra; tras «Ya la contactamos» sí', async () => {
    const i = await aceptada();
    await admin(); await q(`update smyl_interview_intakes set urgent_alert = '{"detalle":"Dolor fuerte de prueba"}'::jsonb where id = $1`, [i.id]);
    await as(U.recep); await rejects(rpc('smyl_interview_intake_patient_done', [i.id, i.patient]), URG);
    await as(U.dr); await rejects(rpc('smyl_interview_intake_patient_done', [i.id, i.patient]), URG);
    let r = await row(i.id); assert.equal(r.purged_at, null); assert.ok(r.contact); assert.ok(r.answers);
    await as(U.recep); assert.equal((await rpc('smyl_interview_intake_urgent_ack', [i.id])).ok, true);
    assert.equal((await done(U.recep, i.id, i.patient)).ok, true);
    r = await row(i.id); assert.ok(r.purged_at); assert.equal(r.answers, null);
  });

  await t.test('done con solo patients.manage y sin acceso a la sucursal de la entrevista → P0002 y no borra', async () => {
    const i = await aceptada();
    await as(U.sinSuc); await rejects(rpc('smyl_interview_intake_patient_done', [i.id, i.patient]), P2);
    const r = await row(i.id); assert.equal(r.purged_at, null); assert.ok(r.answers);
  });

  await t.test('release de siempre sigue funcionando después de done (idempotente entre ambos)', async () => {
    const i = await aceptada();
    await done(U.dr, i.id, i.patient);
    await as(U.recep); assert.equal((await rpc('smyl_interview_intake_release', [i.id])).ok, true);
  });
});
