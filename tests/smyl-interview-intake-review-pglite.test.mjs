// Entrevista inicial sin paciente, fase 2 (migración 20270103100000) contra Postgres real en memoria (PGlite): ver, aceptar
// (crear paciente / vincular), descartar y cerrar; permiso + alcance de sucursal en el servidor, idempotencia, duplicados,
// atomicidad, borrado de datos al descartar y bitácora sin datos personales.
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
const phase1 = read('supabase/migrations/20270102110000_smyl_interview_intakes.sql');
const migration = read('supabase/migrations/20270103100000_smyl_interview_intake_review.sql');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const secret = () => randomBytes(32).toString('base64url');

test('contrato de código: aditiva, sin borrar datos clínicos, funciones fijan search_path y no se abren a anon', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdrop\s+table\b|\btruncate\b|\bdrop\s+column\b|\bdelete\s+from\b/i);
  assert.doesNotMatch(code, /camila_(historia|clinical)|smyl_(medical|clinical|dental|history)_/i, 'no toca tablas clínicas');
  assert.match(code, /^\s*begin;/m);
  assert.match(code, /commit;\s*$/);
  assert.equal((code.match(/security definer\s+set search_path = pg_catalog, public/g) || []).length, (code.match(/language plpgsql\s+(stable\s+)?security definer/g) || []).length);
  for (const fn of ['get(uuid)', 'accept(uuid, boolean, uuid)', 'reject(uuid)', 'release(uuid)', 'list()']) {
    assert.ok(code.includes(`grant execute on function public.smyl_interview_intake_${fn} to authenticated;`), fn);
    assert.ok(code.includes(`revoke all on function public.smyl_interview_intake_${fn} from public, anon;`), fn);
  }
  assert.ok(code.includes('revoke all on function public.smyl_interview_intake_matches(uuid, jsonb) from public, anon, authenticated;'));
  assert.doesNotMatch(code, /grant [^;]*\bto [^;]*\banon\b/i);
  assert.match(code, /for update;/, 'la fila se bloquea para que aceptar sea atómico');
});

test('PostgreSQL: bandeja por revisar y crear paciente', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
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
    -- Simula un fallo del alta (cuota, restricción…) para probar que aceptar es atómico.
    create or replace function public.test_patient_fail() returns trigger language plpgsql as $$
    begin if new.nombre = 'FALLA' then raise exception 'alta rechazada'; end if; return new; end $$;
    create trigger test_patient_fail before insert on camila_pacientes for each row execute function public.test_patient_fail();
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
  await exec(phase1);
  await exec(migration);
  await exec(migration); // idempotente
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20270103100000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');

  const T = uuid(), T2 = uuid(), recep1 = uuid(), recep2 = uuid(), sinPermiso = uuid(), global = uuid(), soloContacto = uuid();
  const b1 = uuid(), b2 = uuid(), bT2 = uuid(), roleRecep = uuid(), roleNo = uuid(), roleGlobal = uuid(), roleContacto = uuid();
  await q('insert into auth.users(id) values($1),($2),($3),($4),($5),($6),($7)', [T, T2, recep1, recep2, sinPermiso, global, soloContacto]);
  await q("insert into camila_tenants(id,nombre) values($1,'Clínica Prueba'),($2,'Otra Clínica')", [T, T2]);
  await q("insert into camila_usuarios(id,tenant_id,rol) values($1,$5,'staff'),($2,$5,'staff'),($3,$5,'staff'),($4,$5,'staff'),($6,$5,'staff')", [recep1, recep2, sinPermiso, global, T, soloContacto]);
  await q("insert into smyl_branches(id,tenant_id,name,is_default) values($1,$4,'Lomas',true),($2,$4,'Plaza Sol',false),($3,$5,'Otra sede',true)", [b1, b2, bT2, T, T2]);
  await q("insert into smyl_roles(id,tenant_id,code,name) values($1,$4,'recepcion','Recepción'),($2,$4,'lector','Lector'),($3,$4,'global','Global')", [roleRecep, roleNo, roleGlobal, T]);
  await q("insert into smyl_role_permissions(tenant_id,role_id,permission_key) values($1,$2,'patients.manage'),($1,$3,'patients.read'),($1,$4,'patients.manage'),($1,$4,'branches.all')", [T, roleRecep, roleNo, roleGlobal]);
  await q("insert into smyl_role_scopes(tenant_id,role_id,domain,scope) values($1,$2,'patients','clinic')", [T, roleGlobal]);
  await q('insert into smyl_member_roles(tenant_id,user_id,role_id) values($1,$2,$6),($1,$3,$6),($1,$4,$7),($1,$5,$8)', [T, recep1, recep2, sinPermiso, global, roleRecep, roleNo, roleGlobal]);
  await q('insert into smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values($1,$2,$5,true),($1,$3,$6,true),($1,$4,$5,true)', [T, recep1, recep2, sinPermiso, b1, b2]);
  await q("insert into smyl_roles(id,tenant_id,code,name) values($1,$2,'contacto','Solo contacto')", [roleContacto, T]);
  await q("insert into smyl_role_permissions(tenant_id,role_id,permission_key) values($1,$2,'patients.manage'),($1,$3,'clinical.read'),($1,$4,'clinical.write')", [T, roleContacto, roleRecep, roleGlobal]);
  await q('insert into smyl_member_roles(tenant_id,user_id,role_id) values($1,$2,$3)', [T, soloContacto, roleContacto]);
  await q('insert into smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values($1,$2,$3,true)', [T, soloContacto, b1]);

  const as = async (user) => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub',$1,false)", [user || '']); await exec('set role authenticated'); };
  const asService = async () => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub','',false)"); await exec('set role service_role'); };
  const asAnon = async () => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub','',false)"); await exec('set role anon'); };
  const admin = async () => { await exec('reset role'); };
  const rpc = async (name, args) => (await q(`select ${name}(${args.map((_, i) => '$' + (i + 1)).join(',')}) as r`, args)).rows[0].r;
  const rejects = (p, re) => assert.rejects(p, (e) => re.test(`${e.code} ${e.message}`));
  const history = { document: { alerts: ['Diabetes'], allergy_records: [{ substance: 'Penicilina', reaction: 'Ronchas', severity: 'high' }] }, evidence: [], needs_review: [], follow_ups: [], coverage: { allergies: 'yes' }, source: 'form', updated_at: new Date().toISOString() };
  const contacto = { nombre: 'Marisol', apellido: 'Quintana Prueba', telefono: '+52 55 8765 4321', email: 'Marisol.Q@Ejemplo.MX', fecha_nacimiento: '1988-03-09', genero: 'femenino' };
  let n = 0;
  // Crea (con la sesión indicada), abre, captura y envía una entrevista. Cada una trae un teléfono/correo propio salvo que se indique.
  const submitted = async (user, over = {}, { send = true } = {}) => {
    n += 1;
    const c = { ...contacto, telefono: `+52 55 ${String(1000 + n).padStart(4, '0')} ${String(2000 + n).padStart(4, '0')}`, email: `persona${n}@ejemplo.mx`, ...over };
    for (const k of Object.keys(c)) if (c[k] === null) delete c[k];
    const token = secret(), device = secret();
    await as(user);
    const made = await rpc('smyl_interview_intake_create', [null, sha(token)]);
    await asService();
    await rpc('smyl_interview_intake_pair', [sha(token), sha(device)]);
    await rpc('smyl_interview_intake_contact', [made.id, sha(device), c]);
    await rpc('smyl_interview_intake_consent', [made.id, sha(device), 'smyl-integral-2026-11-v3', sha('aviso')]);
    if (send) await rpc('smyl_interview_intake_submit', [made.id, sha(device), history]);
    return { id: made.id, contact: c };
  };
  const row = async (id) => { await admin(); return (await q('select * from smyl_interview_intakes where id=$1', [id])).rows[0]; };
  const patientsCount = async () => { await admin(); return (await q('select count(*)::int n from camila_pacientes')).rows[0].n; };

  await t.test('las funciones nuevas no se abren a anon ni a la tabla; la auxiliar no es llamable por la clínica', async () => {
    const a = await submitted(recep1);
    for (const fn of ['smyl_interview_intake_get', 'smyl_interview_intake_reject', 'smyl_interview_intake_release', 'smyl_interview_intake_accept']) {
      await asAnon();
      await rejects(rpc(fn, [a.id]), /permission denied|42501/);
      await asService();
      await rejects(rpc(fn, [a.id]), /permission denied|42501/);
    }
    await as(recep1);
    await rejects(q('select * from smyl_interview_intake_matches($1, $2::jsonb)', [T, '{}']), /permission denied|42501/);
    await rejects(q('select * from smyl_interview_intakes'), /permission denied|42501/);
  });

  await t.test('get: ve contacto y respuestas solo con patients.manage y alcance de la sucursal; todo lo demás es genérico', async () => {
    const a = await submitted(recep1);
    await as(recep1);
    const g = await rpc('smyl_interview_intake_get', [a.id]);
    assert.equal(g.ok, true);
    assert.equal(g.status, 'submitted');
    assert.equal(g.branch_name, 'Lomas');
    assert.equal(g.contact.nombre, 'Marisol');
    assert.equal(g.contact.email, a.contact.email);
    assert.equal(g.answers.document.allergy_records[0].substance, 'Penicilina');
    assert.equal(g.privacy_notice_version, 'smyl-integral-2026-11-v3');
    assert.equal(g.linked_patient_id, null);
    await as(global);
    assert.equal((await rpc('smyl_interview_intake_get', [a.id])).ok, true, 'el perfil global ve todas las sucursales');
    await as(T);
    assert.equal((await rpc('smyl_interview_intake_get', [a.id])).ok, true, 'el dueño');
    await as(recep2);
    await rejects(rpc('smyl_interview_intake_get', [a.id]), /P0002/); // otra sucursal
    await as(sinPermiso);
    await rejects(rpc('smyl_interview_intake_get', [a.id]), /42501/); // sin patients.manage
    await as(uuid());
    await rejects(rpc('smyl_interview_intake_get', [a.id]), /42501/);
    await as(T2);
    await rejects(rpc('smyl_interview_intake_get', [a.id]), /P0002/); // otra clínica
    await as(recep1);
    await rejects(rpc('smyl_interview_intake_get', [uuid()]), /P0002/);
    // aún no enviada: no hay nada que mostrar
    const sent = await submitted(recep1, {}, { send: false });
    await as(recep1);
    assert.deepEqual(await rpc('smyl_interview_intake_get', [sent.id]), { ok: false });
    // clínica suspendida: nada
    await admin(); await q('update camila_tenants set activo=false where id=$1', [T]);
    try { await as(recep1); await rejects(rpc('smyl_interview_intake_get', [a.id]), /42501|P0002/); }
    finally { await admin(); await q('update camila_tenants set activo=true where id=$1', [T]); }
  });

  await t.test('accept: crea el paciente como prospecto «por verificar» en la sucursal de la entrevista, sin historia clínica, y es idempotente', async () => {
    const a = await submitted(recep1);
    await admin();
    const clinicalBefore = (await q('select count(*)::int n from smyl_dental_records')).rows[0].n;
    const before = await patientsCount();
    await as(recep1);
    const r = await rpc('smyl_interview_intake_accept', [a.id]);
    assert.equal(r.ok, true); assert.equal(r.created, true); assert.equal(r.already, false); assert.equal(r.has_answers, true);
    const p = (await (async () => { await admin(); return q('select * from camila_pacientes where id=$1', [r.patient_id]); })()).rows[0];
    assert.equal(p.tenant_id, T);
    assert.equal(p.nombre, 'Marisol'); assert.equal(p.apellido, 'Quintana Prueba');
    assert.equal(p.email, a.contact.email); assert.equal(p.telefono, a.contact.telefono);
    assert.equal(new Date(p.fecha_nacimiento).toISOString().slice(0, 10), '1988-03-09');
    assert.equal(p.genero, 'femenino');
    assert.equal(p.branch_id, b1);
    assert.equal(p.ciclo_vida, 'prospecto');
    assert.equal(p.registro_estado, 'por_verificar');
    const i = await row(a.id);
    assert.equal(i.status, 'accepted'); assert.equal(i.linked_patient_id, r.patient_id);
    assert.equal(i.reviewed_by, recep1); assert.ok(i.reviewed_at);
    assert.ok(i.answers && i.contact, 'las respuestas siguen disponibles para el editor de historia');
    assert.equal(await patientsCount(), before + 1);
    // doble llamada: el mismo paciente, nunca otro
    await as(recep1);
    const again = await rpc('smyl_interview_intake_accept', [a.id]);
    assert.deepEqual({ ...again }, { ok: true, patient_id: r.patient_id, already: true, created: false, has_answers: true });
    await as(global);
    assert.equal((await rpc('smyl_interview_intake_accept', [a.id, true])).patient_id, r.patient_id, 'ni siquiera con force_new');
    assert.equal(await patientsCount(), before + 1, 'un solo paciente');
    await admin();
    assert.equal((await q('select count(*)::int n from smyl_dental_records')).rows[0].n, clinicalBefore, 'no escribe historia clínica');
    // get sobre aceptada: respuestas disponibles y paciente vinculado
    await as(recep1);
    const g = await rpc('smyl_interview_intake_get', [a.id]);
    assert.equal(g.status, 'accepted'); assert.equal(g.linked_patient_id, r.patient_id); assert.ok(g.answers.document);
  });

  await t.test('accept: permiso, sucursal fuera de alcance, otra clínica y clínica suspendida', async () => {
    const a = await submitted(recep1);
    const before = await patientsCount();
    await as(recep2); await rejects(rpc('smyl_interview_intake_accept', [a.id]), /P0002/);
    await as(sinPermiso); await rejects(rpc('smyl_interview_intake_accept', [a.id]), /42501/);
    await as(uuid()); await rejects(rpc('smyl_interview_intake_accept', [a.id]), /42501/);
    await as(T2); await rejects(rpc('smyl_interview_intake_accept', [a.id]), /P0002/);
    await as(recep1); await rejects(rpc('smyl_interview_intake_accept', [uuid()]), /P0002/);
    await admin(); await q('update camila_tenants set activo=false where id=$1', [T]);
    try { await as(recep1); await rejects(rpc('smyl_interview_intake_accept', [a.id]), /42501|P0002/); await as(global); await rejects(rpc('smyl_interview_intake_accept', [a.id]), /42501|P0002/); }
    finally { await admin(); await q('update camila_tenants set activo=true where id=$1', [T]); }
    assert.equal((await row(a.id)).status, 'submitted', 'nada cambió');
    assert.equal(await patientsCount(), before);
    // perfil global puede aceptar la entrevista de cualquier sucursal; el paciente queda en la sucursal de la entrevista
    const b = await submitted(recep2);
    await as(global);
    const r = await rpc('smyl_interview_intake_accept', [b.id]);
    await admin();
    assert.equal((await q('select branch_id from camila_pacientes where id=$1', [r.patient_id])).rows[0].branch_id, b2);
  });

  await t.test('accept: estados inválidos (no enviada, rechazada, vencida) no crean nada', async () => {
    const before = await patientsCount();
    const sent = await submitted(recep1, {}, { send: false });
    await as(recep1); await rejects(rpc('smyl_interview_intake_accept', [sent.id]), /23514/);
    const rej = await submitted(recep1);
    await as(recep1); await rpc('smyl_interview_intake_reject', [rej.id]);
    await rejects(rpc('smyl_interview_intake_accept', [rej.id]), /23514/);
    const exp = await submitted(recep1);
    await admin(); await q("update smyl_interview_intakes set status='expired', contact=null, answers=null where id=$1", [exp.id]);
    await as(recep1); await rejects(rpc('smyl_interview_intake_accept', [exp.id]), /23514/);
    assert.equal(await patientsCount(), before);
  });

  await t.test('duplicados por teléfono o correo normalizado: no crea ni fusiona; permite vincular sin sobrescribir o crear de todos modos', async () => {
    await admin();
    const existing = (await q(`insert into camila_pacientes(tenant_id,nombre,apellido,email,telefono,branch_id,notas) values($1,'Marisol','Existente','MARISOL.DUP@ejemplo.mx','(55) 4444-5555',$2,'nota original') returning id`, [T, b2])).rows[0].id;
    const snapshot = JSON.stringify((await q('select * from camila_pacientes where id=$1', [existing])).rows[0]);
    const porTel = await submitted(recep1, { telefono: '+52 55 4444 5555', email: 'otro1@ejemplo.mx' });
    const porMail = await submitted(recep1, { telefono: '+52 55 7000 0001', email: 'marisol.dup@EJEMPLO.mx' });
    const limpia = await submitted(recep1, { telefono: '+52 55 7000 0002', email: 'limpia@ejemplo.mx' });
    const before = await patientsCount();
    // la lista marca el posible duplicado sin mostrar a quién
    await as(recep1);
    const list = await rpc('smyl_interview_intake_list', []);
    assert.equal(list.find((x) => x.id === porTel.id).possible_duplicate, true);
    assert.equal(list.find((x) => x.id === porMail.id).possible_duplicate, true);
    assert.equal(list.find((x) => x.id === limpia.id).possible_duplicate, false);
    // quien no puede abrir esa ficha (alcance «propios») no recibe nombre, solo que existe otra coincidencia
    const hidden = await rpc('smyl_interview_intake_accept', [porTel.id]);
    assert.deepEqual({ ...hidden }, { ok: false, reason: 'duplicates', matches: [], hidden_matches: 1 });
    await rejects(rpc('smyl_interview_intake_accept', [porTel.id, false, existing]), /P0002/); // ni vincular a lo que no puede abrir
    // quien sí puede abrirla recibe la coincidencia mínima (id y nombre)
    await as(global);
    const d1 = await rpc('smyl_interview_intake_accept', [porTel.id]);
    assert.equal(d1.ok, false); assert.equal(d1.reason, 'duplicates'); assert.equal(d1.hidden_matches, 0);
    assert.deepEqual(d1.matches, [{ id: existing, nombre: 'Marisol Existente' }]);
    const d2 = await rpc('smyl_interview_intake_accept', [porMail.id]);
    assert.equal(d2.matches[0].id, existing, 'el correo se compara sin importar mayúsculas');
    assert.equal(await patientsCount(), before, 'nada se creó');
    assert.equal((await row(porTel.id)).status, 'submitted');
    // sin coincidencia se crea normalmente
    assert.equal((await (async () => { await as(global); return rpc('smyl_interview_intake_accept', [limpia.id]); })()).created, true);
    // vincular: no modifica al paciente existente
    await as(global);
    const l = await rpc('smyl_interview_intake_accept', [porTel.id, false, existing]);
    assert.deepEqual({ ...l }, { ok: true, patient_id: existing, already: false, created: false, has_answers: true });
    await admin();
    assert.equal(JSON.stringify((await q('select * from camila_pacientes where id=$1', [existing])).rows[0]), snapshot, 'el paciente existente quedó intacto');
    assert.equal((await row(porTel.id)).linked_patient_id, existing);
    // vincular a un paciente de otra clínica o inexistente: rechazado
    const ajeno = (await q(`insert into camila_pacientes(tenant_id,nombre) values($1,'Ajeno') returning id`, [T2])).rows[0].id;
    await as(global);
    await rejects(rpc('smyl_interview_intake_accept', [porMail.id, false, ajeno]), /P0002/);
    await rejects(rpc('smyl_interview_intake_accept', [porMail.id, false, uuid()]), /P0002/);
    // crear de todos modos
    const forced = await rpc('smyl_interview_intake_accept', [porMail.id, true]);
    assert.equal(forced.created, true); assert.notEqual(forced.patient_id, existing);
  });

  await t.test('atomicidad: si el alta falla, la entrevista no queda aceptada', async () => {
    const a = await submitted(recep1, { nombre: 'FALLA' });
    const before = await patientsCount();
    await as(recep1);
    await rejects(rpc('smyl_interview_intake_accept', [a.id]), /alta rechazada/);
    const i = await row(a.id);
    assert.equal(i.status, 'submitted'); assert.equal(i.linked_patient_id, null); assert.equal(i.reviewed_at, null);
    assert.ok(i.contact && i.answers, 'tampoco se perdió nada');
    assert.equal(await patientsCount(), before);
  });

  await t.test('reject: solo desde «enviada»; borra contacto, respuestas y dispositivo; idempotente; con permiso y alcance', async () => {
    const a = await submitted(recep1);
    await as(recep2); await rejects(rpc('smyl_interview_intake_reject', [a.id]), /P0002/);
    await as(sinPermiso); await rejects(rpc('smyl_interview_intake_reject', [a.id]), /42501/);
    await as(T2); await rejects(rpc('smyl_interview_intake_reject', [a.id]), /P0002/);
    assert.equal((await row(a.id)).status, 'submitted');
    await as(recep1);
    assert.deepEqual(await rpc('smyl_interview_intake_reject', [a.id]), { ok: true });
    const i = await row(a.id);
    assert.equal(i.status, 'rejected'); assert.equal(i.contact, null); assert.equal(i.answers, null); assert.equal(i.device_hash, null);
    assert.ok(i.purged_at); assert.equal(i.reviewed_by, recep1); assert.ok(i.reviewed_at);
    assert.ok(i.privacy_consent_at, 'se conserva la constancia del consentimiento (sin datos personales)');
    await as(recep1);
    assert.deepEqual(await rpc('smyl_interview_intake_reject', [a.id]), { ok: true }, 'idempotente');
    assert.deepEqual(await rpc('smyl_interview_intake_get', [a.id]), { ok: false });
    // ni enviadas a medias, ni aceptadas se pueden descartar con esta función
    const sent = await submitted(recep1, {}, { send: false });
    await as(recep1); await rejects(rpc('smyl_interview_intake_reject', [sent.id]), /23514/);
    const acc = await submitted(recep1);
    await as(recep1); await rpc('smyl_interview_intake_accept', [acc.id]);
    await rejects(rpc('smyl_interview_intake_reject', [acc.id]), /23514/);
    // clínica suspendida
    const b = await submitted(recep1);
    await admin(); await q('update camila_tenants set activo=false where id=$1', [T]);
    try { await as(recep1); await rejects(rpc('smyl_interview_intake_reject', [b.id]), /42501|P0002/); }
    finally { await admin(); await q('update camila_tenants set activo=true where id=$1', [T]); }
    assert.equal((await row(b.id)).status, 'submitted');
  });

  await t.test('release: tras aplicar la historia se borra la copia temporal de una entrevista aceptada', async () => {
    const a = await submitted(recep1);
    await as(recep1); await rejects(rpc('smyl_interview_intake_release', [a.id]), /23514/); // aún no aceptada
    const acc = await rpc('smyl_interview_intake_accept', [a.id]);
    await as(recep2); await rejects(rpc('smyl_interview_intake_release', [a.id]), /P0002/);
    await as(sinPermiso); await rejects(rpc('smyl_interview_intake_release', [a.id]), /42501/);
    await as(recep1);
    assert.deepEqual(await rpc('smyl_interview_intake_release', [a.id]), { ok: true });
    assert.deepEqual(await rpc('smyl_interview_intake_release', [a.id]), { ok: true }, 'idempotente');
    const i = await row(a.id);
    assert.equal(i.status, 'accepted'); assert.equal(i.contact, null); assert.equal(i.answers, null); assert.ok(i.purged_at);
    assert.equal(i.linked_patient_id, acc.patient_id, 'el vínculo con el paciente se conserva');
    await admin();
    assert.equal((await q('select nombre from camila_pacientes where id=$1', [acc.patient_id])).rows[0].nombre, 'Marisol', 'el paciente no se toca');
    await as(recep1);
    assert.deepEqual(await rpc('smyl_interview_intake_get', [a.id]), { ok: false });
  });

  await t.test('list: campos mínimos para la bandeja, sin respuestas ni datos clínicos; cada sucursal ve lo suyo', async () => {
    const a = await submitted(recep1, { telefono: '+52 55 7100 0001', email: 'lista1@ejemplo.mx' });
    const other = await submitted(recep2, { telefono: '+52 55 7100 0002', email: 'lista2@ejemplo.mx' });
    await as(recep1);
    const l = await rpc('smyl_interview_intake_list', []);
    const item = l.find((x) => x.id === a.id);
    assert.deepEqual(Object.keys(item).sort(), ['branch_id', 'branch_name', 'contact_name', 'created_at', 'expires_at', 'has_answers', 'id', 'linked_patient_id', 'possible_duplicate', 'status', 'submitted_at']);
    assert.equal(item.status, 'submitted'); assert.equal(item.has_answers, true); assert.equal(item.contact_name, 'Marisol Quintana Prueba');
    const dump = JSON.stringify(l);
    for (const pii of ['lista1@ejemplo.mx', '7100 0001', 'Penicilina', 'Diabetes', '"answers"', '1988-03-09']) assert.ok(!dump.includes(pii), `la lista no debe traer ${pii}`);
    assert.ok(!l.some((x) => x.id === other.id), 'otra sucursal no se ve');
    await as(sinPermiso); await rejects(rpc('smyl_interview_intake_list', []), /42501/);
    await as(T2); assert.deepEqual(await rpc('smyl_interview_intake_list', []), []);
  });

  await t.test('get: las respuestas de salud solo se devuelven con clinical.read o clinical.write; el contacto, con patients.manage', async () => {
    const a = await submitted(recep1);
    await as(soloContacto);
    const g = await rpc('smyl_interview_intake_get', [a.id]);
    assert.equal(g.ok, true); assert.equal(g.contact.nombre, 'Marisol');
    assert.equal(g.answers, null); assert.equal(g.answers_hidden, true);
    assert.ok(!JSON.stringify(g).includes('Penicilina'));
    await as(recep1); // clinical.read
    const g1 = await rpc('smyl_interview_intake_get', [a.id]);
    assert.equal(g1.answers_hidden, false); assert.equal(g1.answers.document.allergy_records[0].substance, 'Penicilina');
    await as(global); // clinical.write
    assert.equal((await rpc('smyl_interview_intake_get', [a.id])).answers_hidden, false);
    // quien no ve salud tampoco la ve tras aceptar
    await as(soloContacto);
    const acc = await rpc('smyl_interview_intake_accept', [a.id]);
    assert.equal(acc.ok, true);
    const g2 = await rpc('smyl_interview_intake_get', [a.id]);
    assert.equal(g2.answers, null); assert.equal(g2.answers_hidden, true);
  });

  await t.test('retención: aceptar (crear o vincular) fija 30 días; la depuración vacía una aceptada vencida y conserva el vínculo', async () => {
    const x = await submitted(recep1), y = await submitted(recep1), z = await submitted(recep1);
    await admin(); await q("update smyl_interview_intakes set retention_expires_at = clock_timestamp() + interval '1 day' where id = any($1)", [[x.id, y.id, z.id]]);
    await as(recep1);
    const rx = await rpc('smyl_interview_intake_accept', [x.id]);
    const existing = (await (async () => { await admin(); return q(`insert into camila_pacientes(tenant_id,nombre,branch_id) values($1,'Vinculable',$2) returning id`, [T, b1]); })()).rows[0].id;
    await as(global);
    await rpc('smyl_interview_intake_accept', [y.id, false, existing]);
    for (const id of [x.id, y.id]) {
      const r = await row(id);
      assert.ok(Math.abs(Date.parse(r.retention_expires_at) - Date.now() - 30 * 86400000) < 60000, 'retención de 30 días desde aceptar');
    }
    // vencen x (aceptada) y z (enviada); y (aceptada) sigue vigente
    await admin();
    await q("update smyl_interview_intakes set retention_expires_at = clock_timestamp() - interval '1 day' where id = any($1)", [[x.id, z.id]]);
    await asService();
    const out = (await q('select * from smyl_purge_expired_interview_intakes(1000)')).rows[0];
    assert.ok(out.wiped_rows >= 2);
    const rx2 = await row(x.id), ry = await row(y.id), rz = await row(z.id);
    assert.equal(rx2.status, 'accepted'); assert.equal(rx2.linked_patient_id, rx.patient_id);
    assert.equal(rx2.contact, null); assert.equal(rx2.answers, null); assert.equal(rx2.device_hash, null); assert.ok(rx2.purged_at);
    assert.equal(rz.status, 'expired'); assert.equal(rz.answers, null);
    assert.ok(ry.contact && ry.answers && !ry.purged_at && ry.status === 'accepted', 'la aceptada vigente no se toca');
    await asService();
    assert.equal((await q('select * from smyl_purge_expired_interview_intakes(1000)')).rows[0].wiped_rows, 0, 'idempotente');
    await admin();
    assert.equal((await q('select count(*)::int n from camila_pacientes where id=$1', [rx.patient_id])).rows[0].n, 1, 'el paciente no se toca');
    await as(recep1);
    await rejects(rpc('smyl_purge_expired_interview_intakes', [10]), /permission denied|42501/);
  });

  await t.test('bitácora: registra revisión y vínculo, nunca datos personales', async () => {
    await admin();
    const ev = (await q("select action, before_data, after_data from smyl_audit_events where entity_type = 'smyl_interview_intakes'")).rows;
    const dump = JSON.stringify(ev);
    for (const pii of ['Marisol', 'Quintana', 'ejemplo.mx', '8765 4321', '1988-03-09', 'Penicilina', 'Diabetes', 'token_hash', 'device_hash', 'answers', 'FALLA']) {
      assert.ok(!dump.includes(pii), `la bitácora no debe incluir ${pii}`);
    }
    assert.ok(ev.some((e) => e.after_data && e.after_data.status === 'accepted' && e.after_data.linked_patient_id));
    assert.ok(ev.some((e) => e.after_data && e.after_data.status === 'rejected' && e.after_data.reviewed_at));
    assert.ok(ev.some((e) => e.after_data && e.after_data.status === 'accepted' && e.after_data.purged_at), 'cierre de una aceptada');
    assert.ok((await q("select count(*)::int n from smyl_audit_events where entity_type = 'smyl_interview_intakes' and actor_id = $1 and (after_data->>'status') = 'accepted'", [recep1])).rows[0].n > 0, 'queda quién lo aceptó');
  });

  await t.test('re-aplicar la migración no pierde datos', async () => {
    await admin();
    const a = (await q('select count(*)::int n from smyl_interview_intakes')).rows[0].n, b = await patientsCount();
    await exec(migration);
    assert.equal((await q('select count(*)::int n from smyl_interview_intakes')).rows[0].n, a);
    assert.equal(await patientsCount(), b);
  });
});
