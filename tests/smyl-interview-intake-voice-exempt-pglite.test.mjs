// Entrevista inicial: cuentas de prueba sin límites de voz (migración 20270117100000) contra Postgres real en memoria (PGlite).
// smyl_interview_intake_voice_exempt dice true solo si el enlace (id + dispositivo) lo creó una cuenta cuyo correo está en la lista; no devuelve datos.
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
  '20270113100000_smyl_interview_intake_voice_profile', '20270114100000_smyl_interview_intake_metrics', '20270115100000_smyl_interview_intake_voice_datos', '20270116100000_smyl_interview_intake_urgent_keep'].map((n) => read(`supabase/migrations/${n}.sql`));
const migration = read('supabase/migrations/20270117100000_smyl_interview_intake_voice_exempt.sql');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const secret = () => randomBytes(32).toString('base64url');

test('contrato de código: aditiva, una función nueva, solo service_role, search_path fijo', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdrop\b|\btruncate\b|\bdelete\s+from\b|\balter\s+table\b|\binsert\s+into\b|\bupdate\s+public\./i);
  assert.match(code, /^\s*begin;/m); assert.match(code, /commit;\s*$/);
  assert.equal((code.match(/create or replace function/g) || []).length, 1);
  assert.match(code, /security definer\s+set search_path = pg_catalog, public/);
  assert.ok(code.includes('revoke all on function public.smyl_interview_intake_voice_exempt(uuid, text, text[]) from public, anon, authenticated;'));
  assert.ok(code.includes('grant execute on function public.smyl_interview_intake_voice_exempt(uuid, text, text[]) to service_role;'));
  assert.doesNotMatch(code, /grant [^;]*\bto [^;]*\b(anon|authenticated)\b/i);
  assert.doesNotMatch(code, /@[a-z0-9-]+\./i, 'ningún correo en la migración');
});

test('PostgreSQL: cuentas de prueba', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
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
  await exec('alter table auth.users add column if not exists email text');
  for (const m of MIGS) await exec(m);
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20270117100000'].sentinel)).rows[0].ok, false, 'antes de aplicarla el centinela dice que no');

  const T = uuid(), recep = uuid(), roleRecep = uuid(), b1 = uuid(), noPerm = uuid(), roleNone = uuid();
  await q('insert into auth.users(id) values($1),($2),($3)', [T, recep, noPerm]);
  await q("insert into camila_tenants(id,nombre) values($1,'Clínica Prueba')", [T]);
  await q("insert into camila_usuarios(id,tenant_id,rol) values($1,$3,'staff'),($2,$3,'staff')", [recep, noPerm, T]);
  await q("insert into smyl_branches(id,tenant_id,name,is_default) values($1,$2,'Lomas',true)", [b1, T]);
  await q("insert into smyl_roles(id,tenant_id,code,name) values($1,$3,'recepcion','Recepción'),($2,$3,'sinpermiso','Sin permiso')", [roleRecep, roleNone, T]);
  await q("insert into smyl_role_permissions(tenant_id,role_id,permission_key) values($1,$2,'patients.manage'),($1,$3,'clinical.read')", [T, roleRecep, roleNone]);
  await q('insert into smyl_member_roles(tenant_id,user_id,role_id) values($1,$2,$3),($1,$4,$5)', [T, recep, roleRecep, noPerm, roleNone]);
  await q('insert into smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values($1,$2,$3,true),($1,$4,$3,true)', [T, recep, b1, noPerm]);

  const as = async (user) => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub',$1,false)", [user || '']); await exec('set role authenticated'); };
  const asService = async () => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub','',false)"); await exec('set role service_role'); };
  const asAnon = async () => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub','',false)"); await exec('set role anon'); };
  const admin = async () => { await exec('reset role'); };
  const rpc = async (name, args) => (await q(`select ${name}(${args.map((_, i) => '$' + (i + 1)).join(',')}) as r`, args)).rows[0].r;
  const rejects = (p, re) => assert.rejects(p, (e) => re.test(`${e.code} ${e.message}`));
  let n = 0;
  const ready = async ({ privacy = true, voiceConsent = true } = {}) => {
    n += 1;
    const token = secret(), device = secret();
    await as(recep);
    const made = await rpc('smyl_interview_intake_create', [null, sha(token)]);
    await asService();
    await rpc('smyl_interview_intake_pair', [sha(token), sha(device)]);
    const dh = sha(device);
    if (privacy) await rpc('smyl_interview_intake_consent', [made.id, dh, 'smyl-integral-2026-11-v3', sha('aviso')]);
    if (voiceConsent) await rpc('smyl_interview_intake_voice_consent', [made.id, dh, 'smyl-intake-voz-2026-12-v3']);
    return { id: made.id, dh };
  };

  await admin();
  await exec(migration);
  await exec(migration); // idempotente
  assert.equal((await q(SENTINELAS['20270117100000'].sentinel)).rows[0].ok, true);
  await q("update auth.users set email = 'Prueba.Cuenta@Ejemplo.MX' where id = $1", [recep]);
  const exempt = async (l, emails) => { await asService(); return rpc('smyl_interview_intake_voice_exempt', [l.id, l.dh, emails]); };

  await t.test('true solo si quien creó el enlace está en la lista (sin importar mayúsculas ni espacios)', async () => {
    const l = await ready();
    assert.equal(await exempt(l, [' prueba.cuenta@ejemplo.mx ']), true);
    assert.equal(await exempt(l, ['otra@ejemplo.mx', 'PRUEBA.CUENTA@EJEMPLO.MX']), true);
    assert.equal(await exempt(l, ['otra@ejemplo.mx']), false);
    assert.equal(await exempt(l, []), false);
    assert.equal(await exempt(l, null), false);
    assert.equal(await exempt(l, Array.from({ length: 21 }, () => 'prueba.cuenta@ejemplo.mx')), false, 'más de 20 correos: no');
  });

  await t.test('la guardia manda: otro dispositivo, enlace sin creador o creador sin correo dicen false', async () => {
    const l = await ready();
    assert.equal(await exempt({ id: l.id, dh: sha('otro') }, ['prueba.cuenta@ejemplo.mx']), false);
    await admin(); await q('update smyl_interview_intakes set created_by = null where id = $1', [l.id]);
    assert.equal(await exempt(l, ['prueba.cuenta@ejemplo.mx']), false);
    const m = await ready();
    await admin(); await q('update auth.users set email = null where id = $1', [recep]);
    assert.equal(await exempt(m, ['prueba.cuenta@ejemplo.mx']), false);
    await admin(); await q("update auth.users set email = 'Prueba.Cuenta@Ejemplo.MX' where id = $1", [recep]);
  });

  await t.test('permisos: solo service_role', async () => {
    const l = await ready();
    for (const who of [asAnon, () => as(recep)]) { await who(); await rejects(rpc('smyl_interview_intake_voice_exempt', [l.id, l.dh, ['prueba.cuenta@ejemplo.mx']]), /permission denied|42501/); }
  });
});
