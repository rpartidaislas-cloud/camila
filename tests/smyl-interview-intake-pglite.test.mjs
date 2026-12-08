// Entrevista inicial sin paciente (migración 20270102110000) contra Postgres real en memoria (PGlite): tabla cerrada, alcance por
// sucursal, un solo uso, reentrada con dispositivo nuevo, retención/depuración, bitácora sin datos personales e idempotencia.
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
const migration = read('supabase/migrations/20270102110000_smyl_interview_intakes.sql');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const secret = () => randomBytes(32).toString('base64url');

test('contrato de código: aditiva, cerrada y sin permisos de tabla para el navegador', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdrop\s+table\b|\btruncate\b|\bdrop\s+column\b/i);
  assert.doesNotMatch(code, /\bdelete\s+from\b/i, 'la depuración borra PII con update, nunca borra la fila');
  assert.doesNotMatch(code, /grant [^;]*on (table )?public\.smyl_interview_intakes[^;]* to [^;]*\b(anon|authenticated)\b/i);
  assert.match(code, /enable row level security/);
  assert.match(code, /revoke all on table public\.smyl_interview_intakes from public, anon, authenticated/);
  assert.equal((code.match(/security definer\s+set search_path = pg_catalog, public/g) || []).length, (code.match(/language plpgsql\s+(stable\s+)?security definer/g) || []).length, 'toda función security definer fija search_path');
  assert.match(code, /^\s*begin;/m);
  assert.match(code, /commit;\s*$/);
  for (const fn of ['pair(text, text)', 'contact(uuid, text, jsonb)', 'consent(uuid, text, text, text)', 'submit(uuid, text, jsonb)']) {
    assert.ok(code.includes(`grant execute on function public.smyl_interview_intake_${fn} to service_role;`), fn);
  }
});

test('PostgreSQL: enlaces de entrevista inicial', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pglite).href);
  const db = new PGlite();
  t.after(() => db.close());
  const q = (s, a = []) => db.query(s, a), exec = (s) => db.exec(s);
  await exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await exec(`
    alter table smyl_branches add column if not exists active boolean default true, add column if not exists is_default boolean default false;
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
  await exec(migration);
  await exec(migration); // idempotente
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20270102110000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');

  const T = uuid(), T2 = uuid(), recep1 = uuid(), recep2 = uuid(), sinPermiso = uuid(), global = uuid();
  const b1 = uuid(), b2 = uuid(), bT2 = uuid(), roleRecep = uuid(), roleNo = uuid(), roleGlobal = uuid();
  await q('insert into auth.users(id) values($1),($2),($3),($4),($5),($6)', [T, T2, recep1, recep2, sinPermiso, global]);
  await q("insert into camila_tenants(id,nombre) values($1,'Clínica Prueba'),($2,'Otra Clínica')", [T, T2]);
  await q("insert into camila_usuarios(id,tenant_id,rol) values($1,$5,'staff'),($2,$5,'staff'),($3,$5,'staff'),($4,$5,'staff')", [recep1, recep2, sinPermiso, global, T]);
  await q("insert into smyl_branches(id,tenant_id,name,is_default) values($1,$4,'Lomas',true),($2,$4,'Plaza Sol',false),($3,$5,'Otra sede',true)", [b1, b2, bT2, T, T2]);
  await q("insert into smyl_roles(id,tenant_id,code,name) values($1,$4,'recepcion','Recepción'),($2,$4,'lector','Lector'),($3,$4,'global','Global')", [roleRecep, roleNo, roleGlobal, T]);
  await q("insert into smyl_role_permissions(tenant_id,role_id,permission_key) values($1,$2,'patients.manage'),($1,$3,'patients.read'),($1,$4,'patients.manage'),($1,$4,'branches.all')", [T, roleRecep, roleNo, roleGlobal]);
  await q('insert into smyl_member_roles(tenant_id,user_id,role_id) values($1,$2,$6),($1,$3,$6),($1,$4,$7),($1,$5,$8)', [T, recep1, recep2, sinPermiso, global, roleRecep, roleNo, roleGlobal]);
  await q('insert into smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values($1,$2,$5,true),($1,$3,$6,true),($1,$4,$5,true)', [T, recep1, recep2, sinPermiso, b1, b2]);

  const as = async (user) => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub',$1,false)", [user || '']); await exec('set role authenticated'); };
  const asService = async () => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub','',false)"); await exec('set role service_role'); };
  const asAnon = async () => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub','',false)"); await exec('set role anon'); };
  const admin = async () => { await exec('reset role'); };
  const rpc = async (name, args) => (await q(`select ${name}(${args.map((_, i) => '$' + (i + 1)).join(',')}) as r`, args)).rows[0].r;
  const create = async (user, branch = null) => { const token = secret(); await as(user); const r = await rpc('smyl_interview_intake_create', [branch, sha(token)]); return { token, ...r }; };
  const open = async (token) => { const device = secret(); await asService(); const r = await rpc('smyl_interview_intake_pair', [sha(token), sha(device)]); return { device, r }; };
  const contacto = { nombre: 'Persona de Prueba', apellido: 'Ejemplo', telefono: '+52 55 1234 5678', email: 'Prueba@Ejemplo.MX', fecha_nacimiento: '1990-05-17', genero: 'femenino' };
  const history = { document: { alerts: [] }, evidence: [], needs_review: [], follow_ups: [], coverage: { allergies: 'no' }, source: 'form', updated_at: new Date().toISOString() };
  const rejects = (p, re) => assert.rejects(p, (e) => re.test(`${e.code} ${e.message}`));

  await t.test('la tabla está cerrada: ni anon ni authenticated la leen ni escriben; las RPC públicas no son suyas', async () => {
    const { token } = await create(recep1);
    for (const who of [asAnon, () => as(recep1)]) {
      await who();
      await rejects(q('select * from smyl_interview_intakes'), /permission denied|42501/);
      await rejects(q('update smyl_interview_intakes set status = $1', ['accepted']), /permission denied|42501/);
      await rejects(q('delete from smyl_interview_intakes'), /permission denied|42501/);
      await rejects(rpc('smyl_interview_intake_pair', [sha(token), sha(secret())]), /permission denied|42501/);
      await rejects(rpc('smyl_purge_expired_interview_intakes', [10]), /permission denied|42501/);
    }
    await asAnon();
    await rejects(rpc('smyl_interview_intake_list', []), /permission denied|42501/);
    await rejects(rpc('smyl_interview_intake_create', [null, sha(secret())]), /permission denied|42501/);
  });

  await t.test('create: usa la sucursal primaria, valida membresía y permiso en el servidor; solo se guarda el hash', async () => {
    const a = await create(recep1);
    assert.equal(a.branch_id, b1, 'sin sucursal usa la primaria del actor');
    assert.ok(Date.parse(a.expires_at) - Date.now() > 6.9 * 86400000 && Date.parse(a.expires_at) - Date.now() < 7.1 * 86400000, 'vence en 7 días');
    await admin();
    const row = (await q('select * from smyl_interview_intakes where id = $1', [a.id])).rows[0];
    assert.equal(row.token_hash, sha(a.token));
    assert.equal(row.status, 'sent');
    assert.equal(row.created_by, recep1);
    assert.equal(row.linked_patient_id, null, 'fase 1: no hay paciente');
    assert.ok(Date.parse(row.retention_expires_at) - Date.now() > 29.9 * 86400000);
    assert.ok(!JSON.stringify(row).includes(a.token), 'el token en claro no se guarda');
    // otra sucursal a la que no pertenece
    await as(recep1);
    await rejects(rpc('smyl_interview_intake_create', [b2, sha(secret())]), /42501/);
    await rejects(rpc('smyl_interview_intake_create', [bT2, sha(secret())]), /42501/);
    await rejects(rpc('smyl_interview_intake_create', [uuid(), sha(secret())]), /42501/);
    // sin patients.manage
    await as(sinPermiso);
    await rejects(rpc('smyl_interview_intake_create', [null, sha(secret())]), /42501/);
    await as(uuid());
    await rejects(rpc('smyl_interview_intake_create', [null, sha(secret())]), /42501/);
    // hash mal formado
    await as(recep1);
    await rejects(rpc('smyl_interview_intake_create', [null, 'abc']), /22023/);
    // perfil global puede elegir cualquier sucursal de su clínica, pero no la de otra
    await as(global);
    assert.equal((await rpc('smyl_interview_intake_create', [b2, sha(secret())])).branch_id, b2);
    await rejects(rpc('smyl_interview_intake_create', [bT2, sha(secret())]), /42501/);
    // el dueño sin sucursal primaria usa la predeterminada
    await as(T);
    assert.equal((await rpc('smyl_interview_intake_create', [null, sha(secret())])).branch_id, b1);
  });

  await t.test('list/revoke: cada sucursal ve y revoca solo lo suyo; sin respuestas ni contacto antes de enviar', async () => {
    const mine = await create(recep1);
    const theirs = await create(recep2);
    await as(recep1);
    const l1 = await rpc('smyl_interview_intake_list', []);
    assert.ok(l1.some((i) => i.id === mine.id));
    assert.ok(!l1.some((i) => i.id === theirs.id), 'no ve enlaces de otra sucursal');
    assert.ok(l1.every((i) => i.branch_id === b1));
    assert.deepEqual(Object.keys(l1.find((i) => i.id === mine.id)).sort(), ['branch_id', 'branch_name', 'contact_name', 'created_at', 'expires_at', 'id', 'status', 'submitted_at']);
    assert.equal(l1.find((i) => i.id === mine.id).branch_name, 'Lomas');
    assert.equal(l1.find((i) => i.id === mine.id).contact_name, null);
    await rejects(rpc('smyl_interview_intake_revoke', [theirs.id]), /P0002/);
    await as(sinPermiso);
    await rejects(rpc('smyl_interview_intake_list', []), /42501/);
    await rejects(rpc('smyl_interview_intake_revoke', [mine.id]), /42501/);
    await as(global);
    const lg = await rpc('smyl_interview_intake_list', []);
    assert.ok(lg.some((i) => i.id === mine.id) && lg.some((i) => i.id === theirs.id), 'el perfil global ve todas las sucursales');
    await as(recep2);
    await rejects(rpc('smyl_interview_intake_revoke', [mine.id]), /P0002/);
    await as(recep1);
    await rpc('smyl_interview_intake_revoke', [mine.id]);
    await rpc('smyl_interview_intake_revoke', [mine.id]); // idempotente
    assert.equal((await rpc('smyl_interview_intake_list', [])).find((i) => i.id === mine.id).status, 'revoked');
    // un enlace revocado ya no abre, y la respuesta es la genérica
    assert.deepEqual((await open(mine.token)).r, { ok: false });
    // otra clínica no ve nada de esta
    await as(T2);
    assert.deepEqual(await rpc('smyl_interview_intake_list', []), []);
  });

  await t.test('flujo completo: pair → contacto → consentimiento → envío; un solo uso y datos normalizados', async () => {
    const a = await create(recep1);
    const { device, r } = await open(a.token);
    assert.equal(r.ok, true);
    assert.equal(r.id, a.id);
    assert.equal(r.clinic_name, 'Clínica Prueba');
    assert.equal(r.branch_name, 'Lomas');
    assert.equal(r.consent, false);
    assert.equal(r.contact, null);
    assert.equal(r.status, 'in_progress');
    const dh = sha(device);
    await asService();
    await rejects(rpc('smyl_interview_intake_submit', [a.id, dh, history]), /23514/); // sin contacto ni consentimiento
    assert.deepEqual(await rpc('smyl_interview_intake_contact', [a.id, dh, contacto]), { ok: true });
    await rejects(rpc('smyl_interview_intake_submit', [a.id, dh, history]), /23514/); // falta consentimiento
    assert.deepEqual(await rpc('smyl_interview_intake_consent', [a.id, dh, 'smyl-integral-2026-11-v3', sha('texto del aviso')]), { ok: true });
    await rejects(rpc('smyl_interview_intake_submit', [a.id, dh, { ...history, source: 'voice' }]), /22023/);
    await rejects(rpc('smyl_interview_intake_submit', [a.id, dh, { ...history, document: 'x' }]), /22023/);
    await rejects(rpc('smyl_interview_intake_submit', [a.id, dh, { ...history, big: 'x'.repeat(61000) }]), /22023/);
    assert.deepEqual(await rpc('smyl_interview_intake_submit', [a.id, dh, history]), { ok: true });
    await admin();
    const row = (await q('select * from smyl_interview_intakes where id = $1', [a.id])).rows[0];
    assert.equal(row.status, 'submitted');
    assert.equal(row.device_hash, null, 'el enlace queda consumido');
    assert.ok(row.submitted_at && row.privacy_consent_at);
    assert.equal(row.privacy_notice_version, 'smyl-integral-2026-11-v3');
    assert.deepEqual(row.contact, { nombre: 'Persona de Prueba', apellido: 'Ejemplo', telefono: '+52 55 1234 5678', email: 'prueba@ejemplo.mx', fecha_nacimiento: '1990-05-17', genero: 'femenino' });
    assert.equal(row.answers.source, 'form');
    assert.ok(Math.abs(Date.parse(row.retention_expires_at) - Date.parse(row.submitted_at) - 30 * 86400000) < 5000, 'retención de 30 días desde el envío');
    // consumido: ni pair ni acciones con el dispositivo anterior
    assert.deepEqual((await open(a.token)).r, { ok: false });
    await asService();
    for (const [fn, args] of [['smyl_interview_intake_contact', [a.id, dh, contacto]], ['smyl_interview_intake_submit', [a.id, dh, history]], ['smyl_interview_intake_consent', [a.id, dh, 'smyl-integral-2026-11-v3', sha('x')]]]) {
      assert.deepEqual(await rpc(fn, args), { ok: false });
    }
    // la clínica lo ve enviado, con nombre, pero nunca respuestas en la lista; y no puede revocarlo (fase 2 lo revisa)
    await as(recep1);
    const item = (await rpc('smyl_interview_intake_list', [])).find((i) => i.id === a.id);
    assert.equal(item.status, 'submitted');
    assert.equal(item.contact_name, 'Persona de Prueba Ejemplo');
    assert.ok(!JSON.stringify(item).includes('answers') && !JSON.stringify(item).includes('prueba@ejemplo.mx'));
    await rejects(rpc('smyl_interview_intake_revoke', [a.id]), /23514/);
    await as(recep2);
    assert.ok(!(await rpc('smyl_interview_intake_list', [])).some((i) => i.id === a.id));
  });

  await t.test('validación de contacto en la base (defensa en profundidad)', async () => {
    const a = await create(recep1);
    const { device } = await open(a.token);
    const dh = sha(device);
    await asService();
    const mal = [
      {}, { nombre: '   ', email: 'a@b.mx' }, { nombre: 'Ana' }, { nombre: 'N'.repeat(151), email: 'a@b.mx' },
      { nombre: 'Ana', email: 'no-es-correo' }, { nombre: 'Ana', telefono: '123' }, { nombre: 'Ana', telefono: 'abc1234567' },
      { nombre: 'Ana', email: 'a@b.mx', genero: 'x' }, { nombre: 'Ana', email: 'a@b.mx', fecha_nacimiento: '2999-01-01' },
      { nombre: 'Ana', email: 'a@b.mx', fecha_nacimiento: '1800-01-01' }, { nombre: 'Ana', email: 'a@b.mx', fecha_nacimiento: '2020-02-31' },
      { nombre: 'Ana', email: 'a@b.mx', fecha_nacimiento: 'ayer' }, { nombre: 'Ana', email: 'a@b.mx', extra: 'x' }, { nombre: 5, email: 'a@b.mx' },
    ];
    for (const c of mal) await rejects(rpc('smyl_interview_intake_contact', [a.id, dh, c]), /22023/);
    await rejects(rpc('smyl_interview_intake_contact', [a.id, dh, []]), /22023/);
    assert.deepEqual(await rpc('smyl_interview_intake_contact', [a.id, dh, { nombre: 'Luis', telefono: '5512345678' }]), { ok: true });
    await rejects(rpc('smyl_interview_intake_consent', [a.id, dh, 'MAL VERSION', sha('x')]), /22023/);
    await rejects(rpc('smyl_interview_intake_consent', [a.id, dh, 'smyl-integral-2026-11-v3', 'abc']), /22023/);
    await admin();
    assert.deepEqual((await q('select contact from smyl_interview_intakes where id=$1', [a.id])).rows[0].contact, { nombre: 'Luis', telefono: '5512345678' });
  });

  await t.test('reentrada: un dispositivo nuevo invalida al anterior y conserva lo capturado', async () => {
    const a = await create(recep1);
    const first = await open(a.token);
    await asService();
    await rpc('smyl_interview_intake_contact', [a.id, sha(first.device), contacto]);
    await rpc('smyl_interview_intake_consent', [a.id, sha(first.device), 'smyl-integral-2026-11-v3', sha('aviso')]);
    const second = await open(a.token);
    assert.equal(second.r.ok, true);
    assert.equal(second.r.consent, true);
    assert.equal(second.r.contact.nombre, 'Persona de Prueba');
    await asService();
    assert.deepEqual(await rpc('smyl_interview_intake_contact', [a.id, sha(first.device), contacto]), { ok: false }, 'el dispositivo anterior ya no vale');
    assert.deepEqual(await rpc('smyl_interview_intake_submit', [a.id, sha(first.device), history]), { ok: false });
    assert.deepEqual(await rpc('smyl_interview_intake_submit', [a.id, sha(second.device), history]), { ok: true });
  });

  await t.test('token o dispositivo inválido, mal formado o ajeno: respuesta genérica; 10 fallos bloquean 15 min', async () => {
    const a = await create(recep1), b = await create(recep1);
    await asService();
    assert.deepEqual(await rpc('smyl_interview_intake_pair', [sha(secret()), sha(secret())]), { ok: false });
    assert.deepEqual(await rpc('smyl_interview_intake_pair', ['x', sha(secret())]), { ok: false });
    assert.deepEqual(await rpc('smyl_interview_intake_pair', [sha(a.token), 'x']), { ok: false });
    const { device } = await open(a.token);
    await open(b.token);
    await asService();
    // un dispositivo de otra entrevista no sirve en ésta
    assert.deepEqual(await rpc('smyl_interview_intake_contact', [a.id, sha(secret()), contacto]), { ok: false });
    assert.deepEqual(await rpc('smyl_interview_intake_contact', [uuid(), sha(device), contacto]), { ok: false });
    for (let i = 0; i < 9; i++) await rpc('smyl_interview_intake_contact', [a.id, sha(secret()), contacto]);
    await admin();
    const row = (await q('select failed_attempts, locked_until from smyl_interview_intakes where id=$1', [a.id])).rows[0];
    assert.equal(row.failed_attempts, 10);
    assert.ok(row.locked_until, 'bloqueada tras 10 fallos');
    await asService();
    assert.deepEqual(await rpc('smyl_interview_intake_contact', [a.id, sha(device), contacto]), { ok: false }, 'incluso con el dispositivo correcto mientras dura el bloqueo');
    assert.deepEqual(await rpc('smyl_interview_intake_pair', [sha(a.token), sha(secret())]), { ok: false });
    await admin();
    await q("update smyl_interview_intakes set locked_until = clock_timestamp() - interval '1 minute' where id=$1", [a.id]);
    assert.equal((await open(a.token)).r.ok, true, 'al terminar el bloqueo el dueño del enlace vuelve a entrar');
  });

  await t.test('vencido: no abre, queda marcado como vencido', async () => {
    const a = await create(recep1);
    await admin();
    await q("update smyl_interview_intakes set expires_at = clock_timestamp() - interval '1 second' where id=$1", [a.id]);
    assert.deepEqual((await open(a.token)).r, { ok: false });
    await admin();
    assert.equal((await q('select status from smyl_interview_intakes where id=$1', [a.id])).rows[0].status, 'expired');
  });

  await t.test('clínica suspendida: no se abre el enlace', async () => {
    const a = await create(recep1);
    await admin();
    await q('update camila_tenants set activo=false where id=$1', [T]);
    assert.deepEqual((await open(a.token)).r, { ok: false });
    await admin();
    await q('update camila_tenants set activo=true where id=$1', [T]);
    assert.equal((await open(a.token)).r.ok, true);
  });

  await t.test('vencido con contacto guardado: pair lo marca vencido y borra contacto y respuestas', async () => {
    const a = await create(recep1);
    const { device } = await open(a.token);
    await asService();
    await rpc('smyl_interview_intake_contact', [a.id, sha(device), contacto]);
    await admin();
    assert.ok((await q('select contact from smyl_interview_intakes where id=$1', [a.id])).rows[0].contact, 'precondición: hay contacto');
    await q("update smyl_interview_intakes set expires_at = clock_timestamp() - interval '1 second' where id=$1", [a.id]);
    assert.deepEqual((await open(a.token)).r, { ok: false });
    await admin();
    const row = (await q('select status, contact, answers, device_hash, purged_at from smyl_interview_intakes where id=$1', [a.id])).rows[0];
    assert.equal(row.status, 'expired');
    assert.equal(row.contact, null);
    assert.equal(row.answers, null);
    assert.equal(row.device_hash, null);
    assert.ok(row.purged_at);
  });

  await t.test('revocar una entrevista vencida que aún conserva contacto lo borra', async () => {
    const a = await create(recep1);
    await admin();
    await q("update smyl_interview_intakes set status='expired', contact=$2::jsonb, answers=$3::jsonb, device_hash=$4 where id=$1", [a.id, JSON.stringify(contacto), JSON.stringify(history), sha(secret())]);
    await as(recep1);
    assert.deepEqual(await rpc('smyl_interview_intake_revoke', [a.id]), { ok: true });
    await admin();
    const row = (await q('select status, contact, answers, device_hash, purged_at from smyl_interview_intakes where id=$1', [a.id])).rows[0];
    assert.equal(row.contact, null);
    assert.equal(row.answers, null);
    assert.equal(row.device_hash, null);
    assert.ok(row.purged_at);
    assert.equal(row.status, 'expired');
    await as(recep1);
    assert.deepEqual(await rpc('smyl_interview_intake_revoke', [a.id]), { ok: true }, 'idempotente');
  });

  await t.test('clínica suspendida: create, list y revoke de la clínica se niegan', async () => {
    const a = await create(recep1);
    await admin();
    await q('update camila_tenants set activo=false where id=$1', [T]);
    try {
      await as(recep1);
      await rejects(rpc('smyl_interview_intake_create', [null, sha(secret())]), /42501|P0002/);
      await rejects(rpc('smyl_interview_intake_create', [b1, sha(secret())]), /42501|P0002/);
      await rejects(rpc('smyl_interview_intake_revoke', [a.id]), /42501|P0002/);
      assert.deepEqual(await rpc('smyl_interview_intake_list', []), [], 'la lista queda vacía: no muestra nada de una clínica suspendida');
      await as(global);
      await rejects(rpc('smyl_interview_intake_revoke', [a.id]), /42501|P0002/);
    } finally {
      await admin();
      await q('update camila_tenants set activo=true where id=$1', [T]);
    }
    await admin();
    assert.equal((await q('select status from smyl_interview_intakes where id=$1', [a.id])).rows[0].status, 'sent', 'revoke negado no cambió nada');
  });

  await t.test('tope de enlaces activos por clínica', async () => {
    await admin();
    await q("delete from smyl_interview_intakes where tenant_id=$1", [T2]);
    const owner2 = T2;
    await q('insert into smyl_interview_intakes(tenant_id,branch_id,token_hash,status) select $1,$2,md5(g::text)||md5(g::text||\'x\'),\'sent\' from generate_series(1,299) g', [T2, bT2]);
    await as(owner2);
    await rpc('smyl_interview_intake_create', [null, sha(secret())]); // la 300
    await rejects(rpc('smyl_interview_intake_create', [null, sha(secret())]), /54000/);
    // las vencidas y revocadas no cuentan
    await admin();
    await q("update smyl_interview_intakes set status='revoked' where tenant_id=$1 and token_hash in (select token_hash from smyl_interview_intakes where tenant_id=$1 limit 5)", [T2]);
    await as(owner2);
    await rpc('smyl_interview_intake_create', [null, sha(secret())]);
    // el tope de una clínica no afecta a otra
    await as(recep1);
    await rpc('smyl_interview_intake_create', [null, sha(secret())]);
  });

  await t.test('depuración: borra contacto y respuestas vencidos y conserva la fila sin datos personales', async () => {
    const enviada = await create(recep1), abandonada = await create(recep1), reciente = await create(recep1), aceptada = await create(recep1);
    for (const x of [enviada, abandonada, reciente, aceptada]) {
      const { device } = await open(x.token);
      await asService();
      await rpc('smyl_interview_intake_contact', [x.id, sha(device), contacto]);
      if (x === enviada || x === reciente || x === aceptada) {
        await rpc('smyl_interview_intake_consent', [x.id, sha(device), 'smyl-integral-2026-11-v3', sha('aviso')]);
        await rpc('smyl_interview_intake_submit', [x.id, sha(device), history]);
      }
    }
    await admin();
    await q("update smyl_interview_intakes set retention_expires_at = clock_timestamp() - interval '1 day' where id=$1", [enviada.id]);
    await q("update smyl_interview_intakes set expires_at = clock_timestamp() - interval '1 day' where id=$1", [abandonada.id]);
    await q("update smyl_interview_intakes set status='accepted', retention_expires_at = clock_timestamp() - interval '1 day' where id=$1", [aceptada.id]);
    await asService();
    await rejects(rpc('smyl_purge_expired_interview_intakes', [0]), /22023/);
    const out = (await q('select * from smyl_purge_expired_interview_intakes(1000)')).rows[0];
    assert.ok(out.wiped_rows >= 2 && out.expired_links >= 2);
    await admin();
    const rows = Object.fromEntries((await q('select id,status,contact,answers,device_hash,purged_at,privacy_consent_at from smyl_interview_intakes where id = any($1)', [[enviada.id, abandonada.id, reciente.id, aceptada.id]])).rows.map((r) => [r.id, r]));
    for (const x of [enviada, abandonada]) {
      assert.equal(rows[x.id].contact, null); assert.equal(rows[x.id].answers, null); assert.ok(rows[x.id].purged_at);
      assert.equal(rows[x.id].status, 'expired');
    }
    assert.ok(rows[enviada.id].privacy_consent_at, 'se conserva la constancia del consentimiento (sin datos personales)');
    assert.ok(rows[reciente.id].contact && rows[reciente.id].answers, 'lo reciente no se toca');
    assert.ok(rows[aceptada.id].contact && rows[aceptada.id].answers, 'lo aceptado pertenece a la fase 2: no se toca');
    await asService();
    assert.equal((await q('select * from smyl_purge_expired_interview_intakes(1000)')).rows[0].wiped_rows, 0, 'idempotente');
  });

  await t.test('bitácora: registra estados y sucursal, nunca datos personales', async () => {
    await admin();
    const ev = (await q("select before_data, after_data, entity_type from smyl_audit_events where entity_type = 'smyl_interview_intakes'")).rows;
    assert.ok(ev.length > 10);
    const dump = JSON.stringify(ev);
    for (const pii of ['Persona de Prueba', 'prueba@ejemplo.mx', 'ejemplo.mx', '5512345678', '1234 5678', '1990-05-17', 'token_hash', 'device_hash', 'answers', 'allergies']) {
      assert.ok(!dump.includes(pii), `la bitácora no debe incluir ${pii}`);
    }
    assert.ok(ev.some((e) => e.after_data && e.after_data.status === 'submitted' && e.after_data.branch_id));
    const nUpdates = (await q("select count(*)::int n from smyl_audit_events where entity_type='smyl_interview_intakes' and action='update'")).rows[0].n;
    assert.ok(nUpdates > 0);
  });

  await t.test('re-aplicar la migración no pierde datos', async () => {
    await admin();
    const before = (await q('select count(*)::int n from smyl_interview_intakes')).rows[0].n;
    await exec(migration);
    assert.equal((await q('select count(*)::int n from smyl_interview_intakes')).rows[0].n, before);
    assert.equal((await q("select count(*)::int n from pg_trigger where tgrelid='public.smyl_interview_intakes'::regclass and tgname='smyl_interview_intakes_audit'")).rows[0].n, 1);
  });
});
