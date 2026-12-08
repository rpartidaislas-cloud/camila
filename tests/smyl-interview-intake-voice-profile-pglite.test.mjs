// Entrevista inicial sin paciente: perfil de voz para no preguntar lo que no aplica (migración 20270113100000) contra Postgres real en memoria (PGlite).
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
const phase2 = read('supabase/migrations/20270103100000_smyl_interview_intake_review.sql');
const voiceMig = read('supabase/migrations/20270104100000_smyl_interview_intake_voice.sql');
const resumeMig = read('supabase/migrations/20270105100000_smyl_interview_intake_voice_resume.sql');
const reviewMig0 = read('supabase/migrations/20270106100000_smyl_interview_intake_voice_review.sql');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const LINK = 900, DAILY = 86400; // tope diario muy alto, salvo en la prueba del tope diario

const migration = read('supabase/migrations/20270113100000_smyl_interview_intake_voice_profile.sql');

test('contrato de código: aditiva, solo lectura, security definer con search_path fijo y solo service_role', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdrop\s+table\b|\btruncate\b|\bdrop\s+column\b|\bdelete\s+from\b|\bdrop\s+function\b|\bupdate\s+public\.|\binsert\s+into\b/i);
  assert.match(code, /^\s*begin;/m);
  assert.match(code, /commit;\s*$/);
  assert.equal((code.match(/create or replace function/g) || []).length, 1);
  assert.match(code, /security definer\s+set search_path = pg_catalog, public/);
  assert.match(code, /smyl_interview_intake_guard\(p_id, p_device_hash\)/);
  assert.ok(code.includes('revoke all on function public.smyl_interview_intake_voice_profile(uuid, text) from public, anon, authenticated;'));
  assert.ok(code.includes('grant execute on function public.smyl_interview_intake_voice_profile(uuid, text) to service_role;'));
  assert.doesNotMatch(code, /grant [^;]*\bto [^;]*\b(anon|authenticated)\b/i);
});

test('PostgreSQL: voice_profile', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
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
  await exec(phase1);
  await exec(phase2);
  await exec(voiceMig);
  await exec(resumeMig);
  await exec(reviewMig0);
  await exec(migration);
  await exec(migration); // idempotente
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20270113100000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');

  const T = uuid(), T2 = uuid(), recep = uuid(), recepT2 = uuid(), roleRecep = uuid(), roleT2 = uuid(), b1 = uuid(), bT2 = uuid();
  await q('insert into auth.users(id) values($1),($2),($3),($4)', [T, T2, recep, recepT2]);
  await q("insert into camila_tenants(id,nombre) values($1,'Clínica Prueba'),($2,'Otra Clínica')", [T, T2]);
  await q("insert into camila_usuarios(id,tenant_id,rol) values($1,$3,'staff'),($2,$4,'staff')", [recep, recepT2, T, T2]);
  await q("insert into smyl_branches(id,tenant_id,name,is_default) values($1,$3,'Lomas',true),($2,$4,'Otra sede',true)", [b1, bT2, T, T2]);
  await q("insert into smyl_roles(id,tenant_id,code,name) values($1,$3,'recepcion','Recepción'),($2,$4,'recepcion','Recepción')", [roleRecep, roleT2, T, T2]);
  await q("insert into smyl_role_permissions(tenant_id,role_id,permission_key) values($1,$2,'patients.manage'),($1,$2,'clinical.read'),($3,$4,'patients.manage')", [T, roleRecep, T2, roleT2]);
  await q('insert into smyl_member_roles(tenant_id,user_id,role_id) values($1,$2,$3),($4,$5,$6)', [T, recep, roleRecep, T2, recepT2, roleT2]);
  await q('insert into smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values($1,$2,$3,true),($4,$5,$6,true)', [T, recep, b1, T2, recepT2, bT2]);

  const as = async (user) => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub',$1,false)", [user || '']); await exec('set role authenticated'); };
  const asService = async () => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub','',false)"); await exec('set role service_role'); };
  const asAnon = async () => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub','',false)"); await exec('set role anon'); };
  const admin = async () => { await exec('reset role'); };
  const rpc = async (name, args) => (await q(`select ${name}(${args.map((_, i) => '$' + (i + 1)).join(',')}) as r`, args)).rows[0].r;
  const rejects = (p, re) => assert.rejects(p, (e) => re.test(`${e.code} ${e.message}`));
  const contacto = { nombre: 'Marisol', apellido: 'Quintana Prueba', telefono: '+52 55 8765 4321', email: 'marisol.q@ejemplo.mx', fecha_nacimiento: '1988-03-09', genero: 'femenino' };
  const history = { document: { alerts: ['Toma anticoagulante'] }, evidence: [{ section: 'alerts', quote: 'warfarina', verified: true }], needs_review: [], follow_ups: [], coverage: { alerts: 'yes' }, updated_at: new Date().toISOString() };
  let n = 0;
  // Enlace listo: creado, abierto, con contacto y aviso de privacidad (y, según se pida, consentimiento de voz).
  const ready = async ({ user = recep, contactData = contacto, contact = true, privacy = true, voiceConsent = true } = {}) => {
    n += 1;
    const token = secret(), device = secret();
    await as(user);
    const made = await rpc('smyl_interview_intake_create', [null, sha(token)]);
    await asService();
    await rpc('smyl_interview_intake_pair', [sha(token), sha(device)]);
    const dh = sha(device);
    if (contact) await rpc('smyl_interview_intake_contact', [made.id, dh, { ...contactData, telefono: `+52 55 ${String(1000 + n).padStart(4, '0')} 5555`, email: `p${n}@ejemplo.mx` }]);
    if (privacy) await rpc('smyl_interview_intake_consent', [made.id, dh, 'smyl-integral-2026-11-v3', sha('aviso')]);
    if (voiceConsent) await rpc('smyl_interview_intake_voice_consent', [made.id, dh, 'smyl-intake-voz-2026-12-borrador']);
    return { id: made.id, token, device, dh };
  };
  const row = async (id) => { await admin(); return (await q('select * from smyl_interview_intakes where id=$1', [id])).rows[0]; };
  const profile = async (id, dh) => { await asService(); return rpc('smyl_interview_intake_voice_profile', [id, dh]); };
  const mx = async () => (await q("select (now() at time zone 'America/Mexico_City')::date::text as d")).rows[0].d;
  const shift = async (years, days = 0) => (await q("select ((now() at time zone 'America/Mexico_City')::date - make_interval(years => $1, days => $2))::date::text as d", [years, days])).rows[0].d;

  // sexo y edad calculada; no devuelve la fecha ni otros datos
  const a = await ready({ contactData: { ...contacto, genero: 'femenino', fecha_nacimiento: await shift(30, 40) } });
  const r = await profile(a.id, a.dh);
  assert.deepEqual(r, { ok: true, sexo: 'femenino', edad: 30 });
  assert.deepEqual(Object.keys(r).sort(), ['edad', 'ok', 'sexo']);
  assert.doesNotMatch(JSON.stringify(r), /1988|Marisol|Quintana|@|\+52/);
  // cumpleaños hoy: ya cumplió; cumple mañana: todavía no
  const hoy = await ready({ contactData: { ...contacto, genero: 'masculino', fecha_nacimiento: await shift(25) } });
  assert.deepEqual(await profile(hoy.id, hoy.dh), { ok: true, sexo: 'masculino', edad: 25 });
  const manana = await ready({ contactData: { ...contacto, genero: 'masculino', fecha_nacimiento: await shift(25, -1) } });
  assert.equal((await profile(manana.id, manana.dh)).edad, 24);
  // sin fecha, sin sexo
  const sinFecha = await ready({ contactData: { nombre: 'Marisol', genero: 'otro' } });
  assert.deepEqual(await profile(sinFecha.id, sinFecha.dh), { ok: true, sexo: 'otro', edad: null });
  const sinSexo = await ready({ contactData: { nombre: 'Marisol', fecha_nacimiento: await shift(12) } });
  assert.deepEqual(await profile(sinSexo.id, sinSexo.dh), { ok: true, sexo: null, edad: 12 });
  const nada = await ready({ contactData: { nombre: 'Marisol' } });
  assert.deepEqual(await profile(nada.id, nada.dh), { ok: true, sexo: null, edad: null });
  // sin contacto todavía
  const sinContacto = await ready({ contact: false, privacy: false, voiceConsent: false });
  assert.deepEqual(await profile(sinContacto.id, sinContacto.dh), { ok: true, sexo: null, edad: null });
  assert.ok(await mx());
  // solo lectura
  const antes = await row(a.id);
  await profile(a.id, a.dh);
  const despues = await row(a.id);
  assert.equal(despues.updated_at.toISOString(), antes.updated_at.toISOString());
  assert.deepEqual(despues.contact, antes.contact);
  assert.equal(despues.failed_attempts, 0);
  // guardia: dispositivo incorrecto, id inexistente, hash mal formado, vencido, revocado
  assert.deepEqual(await profile(a.id, sha('otro')), { ok: false });
  assert.equal((await row(a.id)).failed_attempts, 1, 'la guardia cuenta el intento fallido');
  assert.deepEqual(await profile(uuid(), a.dh), { ok: false });
  assert.deepEqual(await profile(a.id, 'abc'), { ok: false });
  const venc = await ready();
  await admin();
  await q("update smyl_interview_intakes set expires_at = now() - interval '1 minute' where id = $1", [venc.id]);
  assert.deepEqual(await profile(venc.id, venc.dh), { ok: false });
  const rev = await ready();
  await admin();
  await q("update smyl_interview_intakes set status = 'revoked' where id = $1", [rev.id]);
  assert.deepEqual(await profile(rev.id, rev.dh), { ok: false });
  // permisos: solo service_role
  for (const who of [asAnon, async () => as(recep)]) {
    await who();
    await rejects(rpc('smyl_interview_intake_voice_profile', [a.id, a.dh]), /42501|permission denied/i);
  }
  await asService();
  assert.equal((await rpc('smyl_interview_intake_voice_profile', [a.id, a.dh])).ok, true);
});
