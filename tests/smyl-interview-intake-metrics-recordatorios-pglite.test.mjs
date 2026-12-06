// Entrevista inicial: «Resumen» cuenta recordatorios por WhatsApp y «Ya la contactamos» (migración 20270119100000), contra PGlite.
// Solo conteos de los enlaces creados en el periodo y dentro del alcance de sucursal; el resto de las métricas no cambia.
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
  '20270113100000_smyl_interview_intake_voice_profile', '20270114100000_smyl_interview_intake_metrics', '20270115100000_smyl_interview_intake_voice_datos', '20270116100000_smyl_interview_intake_urgent_keep', '20270117100000_smyl_interview_intake_voice_exempt', '20270118110000_smyl_interview_intake_followup_reminded'].map((n) => read(`supabase/migrations/${n}.sql`));
const migration = read('supabase/migrations/20270119100000_smyl_interview_intake_metrics_recordatorios.sql');
const prev = read('supabase/migrations/20270115100000_smyl_interview_intake_voice_datos.sql');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const fnBody = (sql, name) => { const a = sql.indexOf(`create or replace function public.${name}(`); return sql.slice(a, sql.indexOf('$$;', a) + 3); };

test('contrato de código: solo reemplaza las métricas, copia fiel más cuatro conteos', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdrop\b|\btruncate\b|\bdelete\s+from\b|\balter\s+table\b|\binsert\s+into\b|\bupdate\s+public\./i);
  assert.match(code, /^\s*begin;/m); assert.match(code, /commit;\s*$/);
  assert.equal((code.match(/create or replace function/g) || []).length, 1);
  assert.ok(code.includes('revoke all on function public.smyl_interview_intake_metrics(integer) from public, anon, authenticated;'));
  assert.ok(code.includes('grant execute on function public.smyl_interview_intake_metrics(integer) to authenticated;'));
  const quitar = (s) => s.replace(/\n\s*-- smyl:medir-recordatorios[^\n]*\n\s*--[^\n]*/, '')
    .replace(/\n\s*'(reminded|reminded_submitted|contacted|contacted_submitted)'[^\n]*/g, '')
    .replace(/\n\s*\(coalesce\(i\.followup_reminders, 0\) > 0\) as reminded,/, '').replace(/\n\s*\(i\.followup_done_at is not null\) as contacted,/, '');
  assert.equal(quitar(fnBody(migration, 'smyl_interview_intake_metrics')), fnBody(prev, 'smyl_interview_intake_metrics'));
});

test('PostgreSQL: métricas de seguimiento', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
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
  assert.equal((await q(SENTINELAS['20270119100000'].sentinel)).rows[0].ok, false, 'antes de aplicarla el centinela dice que no');

  const T = uuid(), T2 = uuid(), recep = uuid(), recepT2 = uuid(), otra = uuid(), noPerm = uuid();
  const roleRecep = uuid(), roleT2 = uuid(), roleNone = uuid(), b1 = uuid(), b2 = uuid(), bT2 = uuid();
  await q('insert into auth.users(id) values($1),($2),($3),($4),($5),($6)', [T, T2, recep, recepT2, otra, noPerm]);
  await q("insert into camila_tenants(id,nombre) values($1,'Clínica Prueba'),($2,'Otra Clínica')", [T, T2]);
  await q("insert into camila_usuarios(id,tenant_id,rol) values($1,$5,'staff'),($2,$6,'staff'),($3,$5,'staff'),($4,$5,'staff')", [recep, recepT2, otra, noPerm, T, T2]);
  await q("insert into smyl_branches(id,tenant_id,name,is_default) values($1,$4,'Lomas',true),($2,$4,'Segunda sede',false),($3,$5,'Otra sede',true)", [b1, b2, bT2, T, T2]);
  await q("insert into smyl_roles(id,tenant_id,code,name) values($1,$4,'recepcion','Recepción'),($2,$5,'recepcion','Recepción'),($3,$4,'sinpermiso','Sin permiso')", [roleRecep, roleT2, roleNone, T, T2]);
  await q("insert into smyl_role_permissions(tenant_id,role_id,permission_key) values($1,$2,'patients.manage'),($3,$4,'patients.manage'),($1,$5,'clinical.read')", [T, roleRecep, T2, roleT2, roleNone]);
  await q('insert into smyl_member_roles(tenant_id,user_id,role_id) values($1,$2,$3),($4,$5,$6),($1,$7,$3),($1,$8,$9)', [T, recep, roleRecep, T2, recepT2, roleT2, otra, noPerm, roleNone]);
  await q('insert into smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values($1,$2,$3,true),($4,$5,$6,true),($1,$7,$8,true),($1,$9,$3,true)', [T, recep, b1, T2, recepT2, bT2, otra, b2, noPerm]);

  const as = async (user) => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub',$1,false)", [user || '']); await exec('set role authenticated'); };
  const asService = async () => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub','',false)"); await exec('set role service_role'); };
  const asAnon = async () => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub','',false)"); await exec('set role anon'); };
  const admin = async () => { await exec('reset role'); };
  const rpc = async (name, args) => (await q(`select ${name}(${args.map((_, i) => '$' + (i + 1)).join(',')}) as r`, args)).rows[0].r;
  const rejects = (p, re) => assert.rejects(p, (e) => re.test(`${e.code} ${e.message}`));
  const contacto = { nombre: 'Marisol', apellido: 'Quintana Prueba', fecha_nacimiento: '1988-03-09', genero: 'femenino' };
  let n = 0;
  const ready = async ({ contact = true, followup = true } = {}) => {
    n += 1;
    const token = secret(), device = secret();
    await as(recep);
    const made = await rpc('smyl_interview_intake_create', [null, sha(token)]);
    await asService();
    await rpc('smyl_interview_intake_pair', [sha(token), sha(device)]);
    const dh = sha(device);
    await rpc('smyl_interview_intake_consent', [made.id, dh, 'smyl-integral-2026-11-v3', sha('aviso')]);
    if (contact) await rpc('smyl_interview_intake_contact', [made.id, dh, { ...contacto, telefono: `+52 55 ${String(1000 + n).padStart(4, '0')} 5555`, email: `p${n}@ejemplo.mx` }]);
    if (followup) await rpc('smyl_interview_intake_followup', [made.id, dh, true]);
    return { id: made.id, dh };
  };
  const row = async (id) => { await admin(); return (await q('select * from smyl_interview_intakes where id=$1', [id])).rows[0]; };
  const list = async (user = recep) => { await as(user); return rpc('smyl_interview_intake_unfinished_list', []); };
  const remind = async (l, user = recep) => { await as(user); return rpc('smyl_interview_intake_followup_reminded', [l.id]); };
  const audits = async (id) => { await admin(); return (await q("select * from smyl_audit_events where entity_type = 'smyl_interview_intake_followup_reminded' and entity_id = $1 order by created_at", [id])).rows; };

  const metrics = async (user = recep, days = 30) => { await as(user); return rpc('smyl_interview_intake_metrics', [days]); };
  const submit = async (l) => { await admin(); await q("update smyl_interview_intakes set status = 'submitted', submitted_at = now() where id = $1", [l.id]); };
  const done = async (l) => { await as(recep); return rpc('smyl_interview_intake_followup_done', [l.id]); };

  // Datos: a, b recordadas (b terminó); c contactada y terminó; d recordada y contactada; e sin seguimiento. Otra sucursal y otra clínica no las ven.
  const a = await ready(), b = await ready(), c = await ready(), d = await ready(), e = await ready({ followup: false });
  assert.equal((await remind(a)).ok, true); assert.equal((await remind(b)).ok, true); assert.equal((await remind(b)).ok, true);
  assert.equal((await done(c)).ok, true); assert.equal((await remind(d)).ok, true); assert.equal((await done(d)).ok, true);
  await submit(b); await submit(c);
  const antes = await metrics();

  await admin();
  await exec(migration);
  await exec(migration); // idempotente
  assert.equal((await q(SENTINELAS['20270119100000'].sentinel)).rows[0].ok, true);

  await t.test('lo de antes no cambia; los cuatro conteos nuevos son correctos', async () => {
    const m = await metrics();
    const { reminded, reminded_submitted, contacted, contacted_submitted, ...resto } = m;
    assert.deepEqual(resto, antes);
    assert.equal(reminded, 3, 'a, b y d (b dos veces cuenta una)');
    assert.equal(reminded_submitted, 1, 'solo b');
    assert.equal(contacted, 2, 'c y d');
    assert.equal(contacted_submitted, 1, 'solo c');
    assert.ok(e);
  });

  await t.test('alcance: otra sucursal y otra clínica ven cero; sin permiso 42501; anon no', async () => {
    const m = await metrics(otra);
    assert.equal(m.created, 0); assert.equal(m.reminded, 0); assert.equal(m.contacted, 0);
    const m2 = await metrics(recepT2);
    assert.equal(m2.created, 0); assert.equal(m2.reminded, 0); assert.equal(m2.contacted, 0);
    await as(noPerm); await rejects(rpc('smyl_interview_intake_metrics', [30]), /42501/);
    await asAnon(); await rejects(rpc('smyl_interview_intake_metrics', [30]), /permission denied|42501/);
  });

  await t.test('periodo: los enlaces creados antes del periodo no cuentan', async () => {
    await admin(); await q("update smyl_interview_intakes set created_at = now() - interval '20 days' where id = $1", [a.id]);
    const m7 = await metrics(recep, 7), m30 = await metrics(recep, 30);
    assert.equal(m30.reminded, 3); assert.equal(m7.reminded, 2);
  });
});
