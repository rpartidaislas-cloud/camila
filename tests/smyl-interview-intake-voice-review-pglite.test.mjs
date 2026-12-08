// Entrevista inicial sin paciente: la voz NO envía sola; guarda un borrador para revisar (migración 20270106100000) contra Postgres real en memoria (PGlite).
// review guarda el borrador y borra transcripción/alertas; confirm envía con o sin nota; borrador borrado al salir de sent/in_progress, al vencer y al purgar;
// permisos solo service_role, falla de interpretación como voice_finish y contrato estático.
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
const migration = read('supabase/migrations/20270106100000_smyl_interview_intake_voice_review.sql');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const LINK = 900, DAILY = 86400; // tope diario muy alto, salvo en la prueba del tope diario

test('contrato de código: aditiva, sin borrar datos, search_path fijo y sólo service_role', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdrop\s+table\b|\btruncate\b|\bdrop\s+column\b|\bdelete\s+from\b|\bdrop\s+function\b/i);
  assert.match(code, /^\s*begin;/m);
  assert.match(code, /commit;\s*$/);
  const fns = (code.match(/create or replace function/g) || []).length;
  assert.equal((code.match(/set search_path = pg_catalog, public/g) || []).length, fns, 'todas fijan search_path');
  for (const fn of ['voice_review(uuid, text, jsonb)', 'voice_review_get(uuid, text)', 'voice_confirm(uuid, text, text)']) {
    assert.ok(code.includes(`grant execute on function public.smyl_interview_intake_${fn} to service_role;`), fn);
    assert.ok(code.includes(`revoke all on function public.smyl_interview_intake_${fn} from public, anon, authenticated;`), fn);
  }
  assert.doesNotMatch(code, /grant [^;]*\bto [^;]*\b(anon|authenticated)\b/i);
  assert.match(code, /guard\(p_id, p_device_hash\)/);
  assert.match(code, /add column if not exists voice_review jsonb/);
  assert.match(code, /new\.voice_review := null/);
  // no toca voice_start ni voice_finish
  assert.doesNotMatch(code, /function public\.smyl_interview_intake_voice_(start|finish|end)\b/);
});

test('PostgreSQL: la voz guarda un borrador para revisar y solo se envía al confirmar', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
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
  await exec(migration);
  await exec(migration); // idempotente
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20270106100000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');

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
  const ready = async ({ user = recep, contact = true, privacy = true, voiceConsent = true } = {}) => {
    n += 1;
    const token = secret(), device = secret();
    await as(user);
    const made = await rpc('smyl_interview_intake_create', [null, sha(token)]);
    await asService();
    await rpc('smyl_interview_intake_pair', [sha(token), sha(device)]);
    const dh = sha(device);
    if (contact) await rpc('smyl_interview_intake_contact', [made.id, dh, { ...contacto, telefono: `+52 55 ${String(1000 + n).padStart(4, '0')} 5555`, email: `p${n}@ejemplo.mx` }]);
    if (privacy) await rpc('smyl_interview_intake_consent', [made.id, dh, 'smyl-integral-2026-11-v3', sha('aviso')]);
    if (voiceConsent) await rpc('smyl_interview_intake_voice_consent', [made.id, dh, 'smyl-intake-voz-2026-12-borrador']);
    return { id: made.id, token, device, dh };
  };
  const row = async (id) => { await admin(); return (await q('select * from smyl_interview_intakes where id=$1', [id])).rows[0]; };
  const start = async (l, link = LINK, daily = DAILY) => { await asService(); return rpc('smyl_interview_intake_voice_start', [l.id, l.dh, link, daily]); };
  const start5 = async (l, resume, link = LINK, daily = DAILY) => { await asService(); return rpc('smyl_interview_intake_voice_start', [l.id, l.dh, link, daily, resume]); };
  const suspend = async (l, startedAt = null, link = LINK) => { await asService(); return rpc('smyl_interview_intake_voice_suspend', [l.id, l.dh, link, startedAt]); };
  const end = async (l, link = LINK) => { await asService(); return rpc('smyl_interview_intake_voice_end', [l.id, l.dh, link]); };
  const finish = async (l, h) => { await asService(); return rpc('smyl_interview_intake_voice_finish', [l.id, l.dh, h === undefined ? history : h]); };
  const turn = async (l, role, text) => { await asService(); return rpc('smyl_interview_intake_voice_turn', [l.id, l.dh, role, text]); };
  const alert = async (l, tipo, det) => { await asService(); return rpc('smyl_interview_intake_voice_alert', [l.id, l.dh, tipo, det]); };
  // Retrocede el inicio de la conversación abierta (simula que pasó el tiempo) y, si se pide, la sesión ya cerrada.
  const backdate = async (id, seconds) => { await admin(); await q(`update smyl_interview_intakes set voice = jsonb_set(voice, '{started_at}', to_jsonb(to_char((clock_timestamp() - make_interval(secs => $2)) at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) where id = $1`, [id, seconds]); };
  // Registra una conversación ya cerrada de `sec` segundos en el día indicado (días atrás).
  const closedSession = async (id, sec, daysAgo = 0) => {
    await admin();
    await q(`update smyl_interview_intakes set voice = coalesce(voice,'{}'::jsonb) || jsonb_build_object('total_seconds', $2::int, 'sessions', jsonb_build_array(jsonb_build_object('started_at', to_char((clock_timestamp() - make_interval(days => $3)) at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'sec', $2::int))) where id = $1`, [id, sec, daysAgo]);
  };


  const VIEJA_TXT = 'Tengo alergia a la penicilina desde niña';

  const review = async (l, h) => { await asService(); return rpc('smyl_interview_intake_voice_review', [l.id, l.dh, h === undefined ? history : h]); };
  const confirm = async (l, c) => { await asService(); return rpc('smyl_interview_intake_voice_confirm', [l.id, l.dh, c === undefined ? null : c]); };
  const getReview = async (l) => { await asService(); return rpc('smyl_interview_intake_voice_review_get', [l.id, l.dh]); };
  // Conversación terminada y lista para interpretar (con suficiente habla de la persona).
  const talked = async (l) => { await start(l); await turn(l, 'Paciente', VIEJA_TXT + ' y tomo warfarina todos los días'); await alert(l, 'alergia_grave', 'Penicilina'); const e = await end(l); assert.equal(e.ok, true); return e; };

  await t.test('permisos: sólo service_role (anon y clínica rechazados) y nadie lee voice_review', async () => {
    const l = await ready();
    const calls = [
      ['smyl_interview_intake_voice_review', [l.id, l.dh, history]],
      ['smyl_interview_intake_voice_review_get', [l.id, l.dh]],
      ['smyl_interview_intake_voice_confirm', [l.id, l.dh, 'x']],
    ];
    for (const who of [asAnon, () => as(recep)]) {
      for (const [fn, args] of calls) { await who(); await rejects(rpc(fn, args), /permission denied|42501/); }
      await who(); await rejects(q('select voice_review from smyl_interview_intakes'), /permission denied|42501/);
      await who(); await rejects(q('select * from smyl_interview_intakes'), /permission denied|42501/);
    }
  });

  await t.test('review guarda el borrador, borra transcripción y alertas y NO envía', async () => {
    const l = await ready();
    await talked(l);
    const r = await review(l);
    assert.deepEqual(r, { ok: true, reviewing: true });
    const x = await row(l.id);
    assert.equal(x.status, 'in_progress');
    assert.equal(x.answers, null);
    assert.equal(x.voice_transcript, null);
    assert.equal(x.voice_alerts, null);
    assert.equal(x.voice.interpreting_at, undefined);
    assert.ok(x.voice.review_at);
    assert.equal(x.voice_review.source, 'voice');
    assert.deepEqual(x.voice_review.document.alerts, ['Toma anticoagulante']);
    assert.equal(x.voice_review.alerts.length, 1);
    assert.ok(x.device_hash, 'el enlace sigue vigente');
    const g = await getReview(l);
    assert.equal(g.ok, true);
    assert.equal(g.review.source, 'voice');
  });

  await t.test('review_get sin borrador devuelve review nulo; con dispositivo equivocado, rechazo', async () => {
    const l = await ready();
    const g = await getReview(l);
    assert.deepEqual(g, { ok: true, review: null });
    await asService();
    assert.equal((await rpc('smyl_interview_intake_voice_review_get', [l.id, sha('otro')])).ok, false);
  });

  await t.test('confirm sin nota envía el borrador como voice_finish y limpia todo', async () => {
    const l = await ready();
    await talked(l);
    await review(l);
    const c = await confirm(l);
    assert.deepEqual(c, { ok: true, submitted: true });
    const x = await row(l.id);
    assert.equal(x.status, 'submitted');
    assert.ok(x.submitted_at);
    assert.equal(x.device_hash, null);
    assert.equal(x.voice_review, null);
    assert.equal(x.voice_transcript, null);
    assert.equal(x.answers.source, 'voice');
    assert.equal(x.answers.patient_correction, undefined);
    assert.ok(x.voice.submitted_at);
    assert.equal(x.failed_attempts, 0);
    const days = (new Date(x.retention_expires_at) - Date.now()) / 86400000;
    assert.ok(days > 29 && days < 31, 'retención 30 días: ' + days);
    // ya enviado: el enlace no vale
    await asService();
    assert.equal((await rpc('smyl_interview_intake_voice_confirm', [l.id, l.dh, null])).ok, false);
  });

  await t.test('confirm con nota: se limpia (espacios y caracteres de control) y queda en answers.patient_correction', async () => {
    const l = await ready();
    await talked(l);
    await review(l);
    const c = await confirm(l, '  También soy alérgica al látex.\u0007\n  Gracias  ');
    assert.equal(c.submitted, true);
    const x = await row(l.id);
    assert.equal(x.answers.patient_correction, 'También soy alérgica al látex.    Gracias');
    assert.equal(x.answers.source, 'voice');
    // nota vacía o solo espacios: no agrega la clave
    const l2 = await ready();
    await talked(l2);
    await review(l2);
    await confirm(l2, '   \n ');
    assert.equal((await row(l2.id)).answers.patient_correction, undefined);
  });

  await t.test('confirm: nota de más de 1000 caracteres se rechaza y el borrador sigue; 1000 exactos pasan', async () => {
    const l = await ready();
    await talked(l);
    await review(l);
    await asService();
    await rejects(rpc('smyl_interview_intake_voice_confirm', [l.id, l.dh, 'a'.repeat(1001)]), /22023|demasiado larga/);
    const x = await row(l.id);
    assert.equal(x.status, 'in_progress');
    assert.ok(x.voice_review);
    const c = await confirm(l, 'b'.repeat(1000));
    assert.equal(c.submitted, true);
    assert.equal((await row(l.id)).answers.patient_correction.length, 1000);
  });

  await t.test('confirm sin borrador: no_review y no cambia nada', async () => {
    const l = await ready();
    await talked(l);
    const c = await confirm(l, 'hola');
    assert.deepEqual([c.ok, c.reason], [false, 'no_review']);
    const x = await row(l.id);
    assert.equal(x.status, 'in_progress');
    assert.equal(x.answers, null);
  });

  await t.test('confirm: dispositivo equivocado rechaza sin enviar', async () => {
    const l = await ready();
    await talked(l);
    await review(l);
    await asService();
    assert.equal((await rpc('smyl_interview_intake_voice_confirm', [l.id, sha('otro'), null])).ok, false);
    assert.equal((await row(l.id)).status, 'in_progress');
  });

  await t.test('review: falla de interpretación (nula) se comporta como voice_finish: submitted false, borra texto, enlace vigente', async () => {
    const l = await ready();
    await talked(l);
    const r = await review(l, null);
    assert.deepEqual(r, { ok: true, submitted: false });
    const x = await row(l.id);
    assert.equal(x.status, 'in_progress');
    assert.equal(x.voice_transcript, null);
    assert.equal(x.voice_alerts, null);
    assert.equal(x.voice_review, null);
    assert.ok(x.voice.failed_at);
    assert.equal(x.voice.interpreting_at, undefined);
  });

  await t.test('review: muy poca habla de la persona o sin cobertura útil = falla (como voice_finish)', async () => {
    const l = await ready();
    await start(l);
    await turn(l, 'Paciente', 'Sí');
    await end(l);
    assert.deepEqual(await review(l), { ok: true, submitted: false });
    const l2 = await ready();
    await talked(l2);
    const vacia = { ...history, coverage: { alerts: 'not_asked' } };
    assert.deepEqual(await review(l2, vacia), { ok: true, submitted: false });
    assert.equal((await row(l2.id)).voice_review, null);
  });

  await t.test('review: sin conversación terminada = no_voice; forma inválida y tamaño se rechazan', async () => {
    const l = await ready();
    assert.equal((await review(l)).reason, 'no_voice');
    await start(l);
    assert.equal((await review(l)).reason, 'no_voice', 'abierta, aún sin terminar');
    await turn(l, 'Paciente', VIEJA_TXT + ' y tomo warfarina todos los días');
    await end(l);
    await asService();
    await rejects(rpc('smyl_interview_intake_voice_review', [l.id, l.dh, { document: [], coverage: {} }]), /22023|no son válidas/);
    await rejects(rpc('smyl_interview_intake_voice_review', [l.id, l.dh, { ...history, source: 'form' }]), /22023|no son válidas/);
    await rejects(rpc('smyl_interview_intake_voice_review', [l.id, l.dh, { ...history, big: 'x'.repeat(60001) }]), /22023|23514|no son válidas|check/i);
  });

  await t.test('review: sin contacto o sin aviso de privacidad se rechaza (23514)', async () => {
    const l = await ready();
    await talked(l);
    await admin();
    await q('update smyl_interview_intakes set privacy_consent_at = null where id = $1', [l.id]);
    await asService();
    await rejects(rpc('smyl_interview_intake_voice_review', [l.id, l.dh, history]), /23514|aviso de privacidad/);
  });

  await t.test('un envío escrito mientras hay borrador lo borra (el disparador); también al revocar', async () => {
    const l = await ready();
    await talked(l);
    await review(l);
    assert.ok((await row(l.id)).voice_review);
    await asService();
    const form = await rpc('smyl_interview_intake_submit', [l.id, l.dh, { ...history, source: 'form' }]);
    assert.equal(form.ok, true);
    const x = await row(l.id);
    assert.equal(x.status, 'submitted');
    assert.equal(x.voice_review, null);
    // revocar con borrador
    const l2 = await ready();
    await talked(l2);
    await review(l2);
    await as(recep);
    await rpc('smyl_interview_intake_revoke', [l2.id]);
    const y = await row(l2.id);
    assert.equal(y.status, 'revoked');
    assert.equal(y.voice_review, null);
  });

  await t.test('un nuevo review sobrescribe el borrador anterior; voice_start no lo toca', async () => {
    const l = await ready();
    await talked(l);
    await review(l);
    await start5(l, false); // nueva conversación: el borrador vigente queda hasta su próximo review
    assert.ok((await row(l.id)).voice_review, 'voice_start no lo toca');
    // con esa conversación abierta no se puede enviar el resumen anterior
    assert.deepEqual(await confirm(l, 'x'), { ok: false, reason: 'voice_open' });
    assert.equal((await row(l.id)).status, 'in_progress');
    await turn(l, 'Paciente', 'Ahora que lo pienso, también tomo ibuprofeno cada semana por dolor');
    await end(l);
    const h2 = { ...history, document: { alerts: ['Toma ibuprofeno'] } };
    assert.equal((await review(l, h2)).reviewing, true);
    assert.deepEqual((await row(l.id)).voice_review.document.alerts, ['Toma ibuprofeno']);
  });

  await t.test('expiración: la guardia borra el borrador de un enlace vencido y la purga también', async () => {
    const l = await ready();
    await talked(l);
    await review(l);
    await admin();
    await q("update smyl_interview_intakes set expires_at = clock_timestamp() - interval '1 minute' where id = $1", [l.id]);
    await asService();
    assert.equal((await rpc('smyl_interview_intake_voice_review_get', [l.id, l.dh])).ok, false, 'vencido: sin acceso');
    assert.equal((await row(l.id)).voice_review, null, 'la guardia lo borró');
    const l2 = await ready();
    await talked(l2);
    await review(l2);
    await admin();
    await q("update smyl_interview_intakes set expires_at = clock_timestamp() - interval '1 minute' where id = $1", [l2.id]);
    await asService();
    await rpc('smyl_purge_expired_interview_intakes', [250]);
    const y = await row(l2.id);
    assert.equal(y.voice_review, null);
    assert.equal(y.answers, null);
    assert.equal(y.status, 'expired');
  });
});
