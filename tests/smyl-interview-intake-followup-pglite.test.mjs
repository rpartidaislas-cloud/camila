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

const migration = read('supabase/migrations/20270110100000_smyl_interview_intake_followup.sql');

test('contrato de código: aditiva, sin borrar datos, security definer con search_path fijo y permisos', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdrop\s+table\b|\btruncate\b|\bdrop\s+column\b|\bdelete\s+from\b|\bdrop\s+function\b/i);
  assert.match(code, /^\s*begin;/m);
  assert.match(code, /commit;\s*$/);
  const fns = (code.match(/create or replace function/g) || []).length;
  assert.equal(fns, 3);
  assert.equal((code.match(/set search_path = pg_catalog, public/g) || []).length, fns, 'todas fijan search_path');
  assert.equal((code.match(/security definer/g) || []).length, 3);
  for (const fn of ['unfinished_list()', 'followup_done(uuid)']) {
    assert.ok(code.includes(`revoke all on function public.smyl_interview_intake_${fn} from public, anon, authenticated;`), fn);
    assert.ok(code.includes(`grant execute on function public.smyl_interview_intake_${fn} to authenticated;`), fn);
  }
  assert.ok(code.includes('grant execute on function public.smyl_interview_intake_followup(uuid, text, boolean) to service_role;'));
  assert.doesNotMatch(code, /grant [^;]*\bto [^;]*\banon\b/i);
  assert.match(code, /smyl_has_permission\(v_tenant, 'patients\.manage'\)/);
  assert.match(code, /smyl_branch_access\(v_tenant, i\.branch_id\)/);
  assert.match(code, /add column if not exists followup_ok_at timestamptz/);
  assert.doesNotMatch(code, /'email'|voice_transcript|voice_alerts|voice_review'|'answers'|\banswers\b/, 'la lista no toca correo ni respuestas');
});

test('PostgreSQL: Sin terminar (seguimiento)', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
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
  assert.equal((await q(SENTINELAS['20270110100000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');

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

  // Segunda persona del personal: misma clínica pero otra sucursal; tercera sin permiso.
  const otherBranchUser = uuid(), noPermUser = uuid(), b2 = uuid(), roleNone = uuid();
  await q('insert into auth.users(id) values($1),($2)', [otherBranchUser, noPermUser]);
  await q("insert into camila_usuarios(id,tenant_id,rol) values($1,$3,'staff'),($2,$3,'staff')", [otherBranchUser, noPermUser, T]);
  await q("insert into smyl_branches(id,tenant_id,name) values($1,$2,'Segunda sede')", [b2, T]);
  await q("insert into smyl_roles(id,tenant_id,code,name) values($1,$2,'sinpermiso','Sin permiso')", [roleNone, T]);
  await q("insert into smyl_role_permissions(tenant_id,role_id,permission_key) values($1,$2,'clinical.read'),($1,$3,'patients.manage')", [T, roleNone, roleRecep]).catch(() => {});
  await q('insert into smyl_member_roles(tenant_id,user_id,role_id) values($1,$2,$3),($1,$4,$5)', [T, noPermUser, roleNone, otherBranchUser, roleRecep]);
  await q('insert into smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values($1,$2,$3,true),($1,$4,$5,true)', [T, noPermUser, b1, otherBranchUser, b2]);
  const urgentList = async (user) => { await as(user); return rpc('smyl_interview_intake_urgent_list', []); };
  const list = async (user) => { await as(user); return rpc('smyl_interview_intake_unfinished_list', []); };
  const follow = async (l, ok, dh) => { await asService(); return rpc('smyl_interview_intake_followup', [l.id, dh || l.dh, ok]); };
  const find = (rows, id) => rows.find((i) => i.id === id);

  await t.test('grants: followup solo service_role; lista y done no para anon ni service_role; sin permiso 42501', async () => {
    const l = await ready();
    await as(recep);
    await rejects(rpc('smyl_interview_intake_followup', [l.id, l.dh, true]), /permission denied|42501/);
    await asAnon();
    await rejects(rpc('smyl_interview_intake_followup', [l.id, l.dh, true]), /permission denied|42501/);
    await rejects(rpc('smyl_interview_intake_unfinished_list', []), /permission denied|42501/);
    await rejects(rpc('smyl_interview_intake_followup_done', [l.id]), /permission denied|42501/);
    await asService();
    await rejects(rpc('smyl_interview_intake_unfinished_list', []), /permission denied|42501/);
    await as(noPermUser);
    await rejects(rpc('smyl_interview_intake_unfinished_list', []), /42501/);
    await rejects(rpc('smyl_interview_intake_followup_done', [l.id]), /42501/);
    await as(recep);
    await rejects(q('select followup_ok_at from smyl_interview_intakes'), /permission denied/);
  });

  await t.test('followup: autoriza solo con true; false lo retira; dispositivo equivocado o enlace inexistente → ok:false', async () => {
    const l = await ready();
    assert.equal((await row(l.id)).followup_ok_at, null, 'por defecto no autoriza');
    assert.deepEqual(await follow(l, true), { ok: true });
    assert.ok((await row(l.id)).followup_ok_at);
    assert.deepEqual(await follow(l, false), { ok: true });
    assert.equal((await row(l.id)).followup_ok_at, null);
    assert.deepEqual(await follow(l, null), { ok: true });
    assert.equal((await row(l.id)).followup_ok_at, null, 'null no autoriza');
    assert.deepEqual(await follow(l, true, sha('otro')), { ok: false });
    assert.equal((await row(l.id)).followup_ok_at, null);
    await asService();
    assert.deepEqual(await rpc('smyl_interview_intake_followup', [uuid(), l.dh, true]), { ok: false });
    assert.deepEqual(await rpc('smyl_interview_intake_followup', [l.id, 'no-es-hash', true]), { ok: false });
  });

  await t.test('paso («step») correcto en cada caso', async () => {
    const aviso = await ready({ privacy: false, contact: false, voiceConsent: false });
    const datos = await ready({ contact: false, voiceConsent: false });
    const preguntas = await ready({ voiceConsent: false });
    const voz = await ready(); await start(voz);
    const cortada = await ready(); await start(cortada); await suspend(cortada);
    const resumen = await ready(); await talked(resumen); await review(resumen);
    assert.ok((await row(resumen.id)).voice_review, 'hay resumen de MILA sin enviar');
    const rows = await list(recep);
    assert.equal(find(rows, aviso.id).step, 'aviso');
    assert.equal(find(rows, datos.id).step, 'datos');
    assert.equal(find(rows, preguntas.id).step, 'preguntas');
    assert.equal(find(rows, voz.id).step, 'voz');
    assert.equal(find(rows, cortada.id).step, 'cortada');
    assert.equal(find(rows, resumen.id).step, 'resumen');
    // abandonada también es «cortada»
    const aband = await ready(); await start(aband);
    await admin(); await q(`update smyl_interview_intakes set voice = voice || '{"abandoned": true}'::jsonb where id = $1`, [aband.id]);
    assert.equal(find(await list(recep), aband.id).step, 'cortada');
  });

  await t.test('nombre y teléfono solo de quien autorizó; nunca correo, respuestas ni alertas', async () => {
    const yes = await ready({ voiceConsent: true }); await start(yes); await turn(yes, 'Paciente', 'Tomo warfarina y soy alérgica a la penicilina'); await alert(yes, 'alergia_grave', 'Penicilina');
    const no = await ready();
    await follow(yes, true);
    const rows = await list(recep);
    const a = find(rows, yes.id), b = find(rows, no.id);
    const KEYS = ['apellido', 'branch_id', 'branch_name', 'created_at', 'expires_at', 'followup_done_at', 'followup_ok', 'id', 'last_at', 'nombre', 'step', 'telefono'];
    assert.deepEqual(Object.keys(a).sort(), KEYS);
    assert.deepEqual(Object.keys(b).sort(), KEYS);
    assert.equal(a.followup_ok, true);
    assert.equal(a.nombre, 'Marisol'); assert.equal(a.apellido, 'Quintana Prueba'); assert.match(a.telefono, /^\+52 55 10\d\d 5555$/);
    assert.equal(a.branch_name, 'Lomas'); assert.equal(a.followup_done_at, null);
    assert.equal(b.followup_ok, false);
    assert.equal(b.nombre, null); assert.equal(b.apellido, null); assert.equal(b.telefono, null);
    const all = JSON.stringify(rows);
    assert.doesNotMatch(all, /@ejemplo\.mx|warfarina|penicilina|Penicilina|1988|femenino/i);
    assert.match(a.last_at, /^\d{4}-\d\d-\d\dT/);
    // retirar la autorización vuelve a ocultar los datos
    await follow(yes, false);
    const c = find(await list(recep), yes.id);
    assert.equal(c.followup_ok, false); assert.equal(c.nombre, null); assert.equal(c.telefono, null);
  });

  await t.test('alcance: otra sucursal, otra clínica y done → P0002', async () => {
    const l = await ready(); await follow(l, true);
    assert.ok(find(await list(recep), l.id));
    assert.ok(!find(await list(otherBranchUser), l.id), 'otra sucursal no la ve');
    assert.ok(!find(await list(recepT2), l.id), 'otra clínica no la ve');
    await as(otherBranchUser); await rejects(rpc('smyl_interview_intake_followup_done', [l.id]), /P0002/);
    await as(recepT2); await rejects(rpc('smyl_interview_intake_followup_done', [l.id]), /P0002/);
    await as(recep); await rejects(rpc('smyl_interview_intake_followup_done', [uuid()]), /P0002/);
    assert.equal((await row(l.id)).followup_done_at, null);
    // una entrevista de la otra clínica tampoco aparece en la lista de la primera
    const m = await ready({ user: recepT2 }); await follow(m, true);
    assert.ok(find(await list(recepT2), m.id));
    assert.ok(!find(await list(recep), m.id));
  });

  await t.test('no aparecen: sin abrir el enlace, vencidas, revocadas, enviadas ni depuradas', async () => {
    await as(recep);
    const made = await rpc('smyl_interview_intake_create', [null, sha(secret())]);
    const venc = await ready(); const rev = await ready(); const env = await ready(); const dep = await ready(); const ok = await ready();
    for (const x of [venc, rev, env, dep, ok]) await follow(x, true);
    let rows = await list(recep);
    for (const x of [venc, rev, env, dep, ok]) assert.ok(find(rows, x.id));
    assert.ok(!find(rows, made.id), 'enlace aún sin abrir');
    await admin(); await q("update smyl_interview_intakes set expires_at = clock_timestamp() - interval '1 minute' where id = $1", [venc.id]);
    await as(recep); await rpc('smyl_interview_intake_revoke', [rev.id]);
    await asService(); assert.equal((await rpc('smyl_interview_intake_submit', [env.id, env.dh, { ...history, source: 'form' }])).ok, true);
    await admin(); await q("update smyl_interview_intakes set expires_at = clock_timestamp() - interval '1 minute' where id = $1", [dep.id]);
    await asService(); await rpc('smyl_purge_expired_interview_intakes', [250]);
    assert.ok((await row(dep.id)).purged_at);
    rows = await list(recep);
    for (const x of [venc, rev, env, dep]) assert.ok(!find(rows, x.id));
    assert.ok(find(rows, ok.id));
    // En enlaces cerrados no se puede autorizar ni marcar «Ya la contactamos».
    for (const x of [venc, rev, env, dep]) {
      assert.deepEqual(await follow(x, true), { ok: false });
      await as(recep); assert.deepEqual(await rpc('smyl_interview_intake_followup_done', [x.id]), { ok: false, reason: 'no_followup' });
    }
  });

  await t.test('done: idempotente, una sola huella sin datos personales; no_followup si no autorizó', async () => {
    const l = await ready(); await follow(l, true);
    await as(recep);
    assert.deepEqual(await rpc('smyl_interview_intake_followup_done', [l.id]), { ok: true });
    const x = await row(l.id);
    assert.equal(x.followup_done_by, recep); assert.ok(x.followup_done_at);
    const when = x.followup_done_at.getTime();
    await as(recep);
    assert.deepEqual(await rpc('smyl_interview_intake_followup_done', [l.id]), { ok: true });
    assert.equal((await row(l.id)).followup_done_at.getTime(), when, 'no cambia al repetir');
    const it = find(await list(recep), l.id);
    assert.ok(it.followup_done_at);
    await admin();
    const ev = (await q("select * from smyl_audit_events where entity_type = 'smyl_interview_intake_followup_done' and entity_id = $1", [l.id])).rows;
    assert.equal(ev.length, 1);
    assert.equal(ev[0].actor_id, recep);
    assert.doesNotMatch(JSON.stringify(ev[0]), /Marisol|Quintana|\+52|@ejemplo/);
    const n2 = await ready();
    await as(recep);
    assert.deepEqual(await rpc('smyl_interview_intake_followup_done', [n2.id]), { ok: false, reason: 'no_followup' });
    assert.equal((await row(n2.id)).followup_done_at, null);
    await admin();
    assert.equal((await q("select count(*)::int c from smyl_audit_events where entity_type = 'smyl_interview_intake_followup_done' and entity_id = $1", [n2.id])).rows[0].c, 0);
    // Retirar y volver a autorizar reabre el seguimiento.
    await follow(l, false); await follow(l, true);
    assert.equal((await row(l.id)).followup_done_at, null, 'una autorización nueva reabre el seguimiento');
    assert.equal((await row(l.id)).followup_done_by, null);
  });

  await t.test('sin aviso aceptado no se muestran datos aunque haya autorización', async () => {
    const l = await ready(); await follow(l, true);
    await admin(); await q('update smyl_interview_intakes set privacy_consent_at = null where id = $1', [l.id]);
    const it = find(await list(recep), l.id);
    assert.equal(it.step, 'aviso'); assert.equal(it.followup_ok, false); assert.equal(it.nombre, null); assert.equal(it.telefono, null);
    await as(recep); assert.deepEqual(await rpc('smyl_interview_intake_followup_done', [l.id]), { ok: false, reason: 'no_followup' });
  });
});
