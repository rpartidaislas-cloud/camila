// Entrevista inicial sin paciente: «Sin terminar» (migración 20270110100000) contra Postgres real en memoria (PGlite).
// La persona autoriza (opcional) que la clínica la llame; la lista muestra nombre y teléfono SOLO de quien autorizó, el paso donde se quedó,
// permisos, alcance de sucursal/clínica, exclusiones (vencidas, revocadas, enviadas, depuradas) y «Ya la contactamos» idempotente con una huella.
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

const urgentMig = read('supabase/migrations/20270107110000_smyl_interview_intake_urgent.sql');
const followupMig = read('supabase/migrations/20270110100000_smyl_interview_intake_followup.sql');
const migration = read('supabase/migrations/20270114100000_smyl_interview_intake_metrics.sql');

test('contrato de código: aditiva, solo lectura, security definer con search_path fijo y permisos', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdrop\s+table\b|\btruncate\b|\bdrop\s+column\b|\bdelete\s+from\b|\bdrop\s+function\b|\bupdate\s+public\.|\binsert\s+into\b|\balter\s+table\b/i);
  assert.match(code, /^\s*begin;/m);
  assert.match(code, /commit;\s*$/);
  assert.equal((code.match(/create or replace function/g) || []).length, 1);
  assert.match(code, /language plpgsql\s+stable\s+security definer\s+set search_path = pg_catalog, public/);
  assert.ok(code.includes('revoke all on function public.smyl_interview_intake_metrics(integer) from public, anon, authenticated;'));
  assert.ok(code.includes('grant execute on function public.smyl_interview_intake_metrics(integer) to authenticated;'));
  assert.doesNotMatch(code, /grant [^;]*\bto [^;]*\banon\b/i);
  assert.match(code, /smyl_has_permission\(v_tenant, 'patients\.manage'\)/);
  assert.match(code, /smyl_branch_access\(v_tenant, i\.branch_id\)/);
  assert.doesNotMatch(code, /i\.contact->|i\.answers->'|voice_transcript|voice_alerts|'email'|'nombre'|'telefono'/, 'solo conteos: no lee nombre, teléfono, correo ni transcripción');
});

test('PostgreSQL: métricas de abandono', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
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
  await exec(urgentMig);
  await exec(followupMig);
  await exec(migration);
  await exec(migration); // idempotente
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20270114100000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');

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
  const asAnon = async () => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub','',false)"); await exec('set role anon'); };
  const asService = async () => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub','',false)"); await exec('set role service_role'); };
  const admin = async () => { await exec('reset role'); };
  const rejects = (p, re) => assert.rejects(p, (e) => re.test(`${e.code} ${e.message}`));
  const metrics = async (user, days) => { await as(user); return (await q('select smyl_interview_intake_metrics($1) as r', [days])).rows[0].r; };

  const noPermUser = uuid(), otherBranchUser = uuid(), b2 = uuid(), roleNone = uuid();
  await q('insert into auth.users(id) values($1),($2)', [otherBranchUser, noPermUser]);
  await q("insert into camila_usuarios(id,tenant_id,rol) values($1,$3,'staff'),($2,$3,'staff')", [otherBranchUser, noPermUser, T]);
  await q("insert into smyl_branches(id,tenant_id,name) values($1,$2,'Segunda sede')", [b2, T]);
  await q("insert into smyl_roles(id,tenant_id,code,name) values($1,$2,'sinpermiso','Sin permiso')", [roleNone, T]);
  await q('insert into smyl_member_roles(tenant_id,user_id,role_id) values($1,$2,$3),($1,$4,$5)', [T, noPermUser, roleNone, otherBranchUser, roleRecep]);
  await q("insert into smyl_role_permissions(tenant_id,role_id,permission_key) values($1,$2,'clinical.read')", [T, roleNone]);
  await q('insert into smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values($1,$2,$3,true),($1,$4,$5,true)', [T, noPermUser, b1, otherBranchUser, b2]);

  // Inserta una entrevista con el estado pedido (directo en la tabla, como superusuario; las columnas de las entrevistas son sintéticas).
  const FUT = "clock_timestamp() + interval '3 days'", PAST = "clock_timestamp() - interval '1 day'";
  let k = 0;
  const mk = async (o = {}) => {
    k += 1;
    const tenant = o.tenant || T, branch = o.branch || (tenant === T ? b1 : bT2);
    const cols = { tenant_id: tenant, branch_id: branch, token_hash: sha('tok' + k + uuid()), status: o.status || 'in_progress' };
    const raw = { created_at: o.created || 'clock_timestamp()', expires_at: o.expires || FUT };
    if (o.device !== false && (o.device === true || (o.status || 'in_progress') === 'in_progress')) cols.device_hash = sha('dev' + k);
    if (o.privacy) { cols.privacy_consent_at = new Date().toISOString(); }
    if (o.contact) cols.contact = JSON.stringify({ nombre: 'Persona Sintética', telefono: '5500000000' });
    if (o.voice) cols.voice = JSON.stringify(o.voice);
    if (o.review) cols.voice_review = JSON.stringify({ document: {} });
    if (o.answers) cols.answers = JSON.stringify(o.answers);
    if (o.submitted) cols.submitted_at = new Date().toISOString();
    if (o.urgent) cols.urgent_alert = JSON.stringify({ tipo: 'dolor', at: new Date().toISOString() });
    if (o.purged) cols.purged_at = new Date().toISOString();
    const names = [...Object.keys(cols), ...Object.keys(raw)];
    const vals = Object.values(cols);
    const ph = Object.keys(cols).map((_, i) => '$' + (i + 1)).concat(Object.values(raw));
    await admin();
    await q(`insert into smyl_interview_intakes(${names.join(',')}) values(${ph.join(',')})`, vals);
  };
  const VOZ = { consent_at: '2026-12-01T10:00:00.000Z' };

  await t.test('permisos: sin sesión, sin permiso y anon/service_role no pueden; p_days inválido → 22023', async () => {
    await asAnon();
    await rejects(q('select smyl_interview_intake_metrics(30)'), /permission denied|42501/);
    await asService();
    await rejects(q('select smyl_interview_intake_metrics(30)'), /permission denied|42501/);
    await as(noPermUser);
    await rejects(q('select smyl_interview_intake_metrics(30)'), /42501/);
    await as(null);
    await rejects(q('select smyl_interview_intake_metrics(30)'), /42501/);
    await as(recep);
    for (const bad of [0, 1, 14, 31, 365, -7, null]) await rejects(q('select smyl_interview_intake_metrics($1)', [bad]), /22023/);
  });

  await t.test('sin entrevistas: todo en cero (el panel dice «Todavía no hay…» con created = 0)', async () => {
    const m = await metrics(recep, 30);
    assert.equal(m.days, 30); assert.equal(m.created, 0);
    assert.deepEqual(m.stopped, { aviso: 0, datos: 0, preguntas: 0, voz: 0, cortada: 0, resumen: 0 });
  });

  await t.test('conteos por paso, estado y periodo', async () => {
    // Vigentes abiertas: una por paso.
    await mk({ status: 'in_progress' });                                                     // aviso
    await mk({ status: 'in_progress', privacy: true });                                      // datos
    await mk({ status: 'in_progress', privacy: true, contact: true });                       // preguntas
    await mk({ status: 'in_progress', privacy: true, contact: true, voice: { ...VOZ, started_at: '2026-12-01T10:05:00.000Z' } });          // voz
    await mk({ status: 'in_progress', privacy: true, contact: true, voice: { ...VOZ, started_at: '2026-12-01T10:05:00.000Z', suspended: 'true' } }); // cortada
    await mk({ status: 'in_progress', privacy: true, contact: true, voice: VOZ, review: true }); // resumen
    // Sin abrir (enlace nuevo) y revocado sin abrir.
    await mk({ status: 'sent' });
    await mk({ status: 'revoked', purged: true });
    // Vencidas sin enviar: estado vencido (depurada, con aviso aceptado) y 'sent' con fecha pasada sin depurar.
    await mk({ status: 'expired', purged: true, privacy: true });
    await mk({ status: 'sent', expires: PAST });
    await mk({ status: 'in_progress', expires: PAST, privacy: true, contact: true });
    // Enviadas, revisadas, segunda parte omitida y urgencia.
    await mk({ status: 'submitted', privacy: true, contact: true, voice: VOZ, submitted: true, answers: { stage2: 'skipped' }, urgent: true });
    await mk({ status: 'accepted', privacy: true, contact: true, submitted: true, answers: { stage2: 'otro' } });
    await mk({ status: 'rejected', privacy: true, submitted: true, purged: true });
    // Enviada que la depuración marcó «expired» (conserva submitted_at): cuenta como enviada, NO como vencida sin enviar.
    await mk({ status: 'expired', privacy: true, submitted: true, purged: true });
    // Fuera de periodo, otro tenant y otra sucursal sin acceso.
    await mk({ status: 'in_progress', created: "clock_timestamp() - interval '40 days'" });
    await mk({ status: 'in_progress', created: "clock_timestamp() - interval '100 days'", privacy: true });
    await mk({ status: 'in_progress', tenant: T2, privacy: true, contact: true, submitted: true });
    await mk({ status: 'in_progress', branch: b2, privacy: true });

    const m = await metrics(recep, 30);
    assert.equal(m.days, 30);
    assert.equal(m.created, 15, 'creadas en 30 días de este tenant y sucursal');
    // abiertas: 6 vigentes + vencida in_progress (device) + expirada con aviso aceptado + 4 enviadas = 12; no cuentan: enlace nuevo, revocada y «sent» vencido sin marcas
    assert.equal(m.opened, 12);
    assert.equal(m.privacy, 11);  // 5 vigentes (datos..resumen) + vencida in_progress + expirada con aviso + 4 enviadas
    assert.equal(m.contact, 9);   // preguntas, voz, cortada, resumen, vencida in_progress y las 4 enviadas (aunque estén depuradas); «datos» y «aviso» no
    assert.equal(m.voice, 4);
    assert.equal(m.submitted, 4);
    assert.equal(m.reviewed, 2);
    assert.equal(m.stage2_skipped, 1);
    assert.equal(m.urgent, 1);
    assert.equal(m.revoked, 1);
    assert.equal(m.expired_unsent, 3);
    assert.deepEqual(m.stopped, { aviso: 1, datos: 1, preguntas: 1, voz: 1, cortada: 1, resumen: 1 });
    const sinPersonales = JSON.stringify(m);
    assert.doesNotMatch(sinPersonales, /Sintética|5500000000|nombre|telefono/);
    // El periodo de 90 días incluye la de 40 días; la de 100 no.
    const m90 = await metrics(recep, 90); assert.equal(m90.created, 16);
    const m7 = await metrics(recep, 7); assert.equal(m7.created, 15);
    // Solo se ve la sucursal con acceso; otra persona ve la suya.
    const mb2 = await metrics(otherBranchUser, 30); assert.equal(mb2.created, 1); assert.equal(mb2.stopped.datos, 1);
    // Otro tenant solo ve lo suyo.
    const mt2 = await metrics(recepT2, 30); assert.equal(mt2.created, 1); assert.equal(mt2.submitted, 1);
  });
});
