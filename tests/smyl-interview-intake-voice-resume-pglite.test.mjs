// Entrevista inicial sin paciente: RETOMAR una conversación de voz cortada (migración 20270105100000) contra Postgres real en memoria (PGlite).
// Guardia id+dispositivo, consentimientos previos, una sola conversación, topes por enlace y por clínica (día UTC),
// segundos calculados por la base, límites de líneas/alertas, cierre que guarda source 'voice' y BORRA la transcripción,
// falla de interpretación, enlaces vencidos/revocados, fases 2 (get/accept) con source 'voice', bitácora sin datos personales.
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
const migration = read('supabase/migrations/20270105100000_smyl_interview_intake_voice_resume.sql');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const LINK = 900, DAILY = 86400; // tope diario muy alto, salvo en la prueba del tope diario

test('contrato de código: aditiva, sin borrar datos, search_path fijo y sólo service_role', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdrop\s+table\b|\btruncate\b|\bdrop\s+column\b|\bdelete\s+from\b/i);
  assert.match(code, /^\s*begin;/m);
  assert.match(code, /commit;\s*$/);
  const fns = (code.match(/create or replace function/g) || []).length;
  assert.equal((code.match(/set search_path = pg_catalog, public/g) || []).length, fns, 'todas fijan search_path');
  assert.equal((code.match(/security definer/g) || []).length, fns);
  for (const fn of ['voice_suspend(uuid, text, integer, text)', 'voice_start(uuid, text, integer, integer, boolean)', 'voice_start(uuid, text, integer, integer)']) {
    assert.ok(code.includes(`grant execute on function public.smyl_interview_intake_${fn} to service_role;`), fn);
    assert.ok(code.includes(`revoke all on function public.smyl_interview_intake_${fn} from public, anon, authenticated;`), fn);
  }
  assert.doesNotMatch(code, /grant [^;]*\bto [^;]*\b(anon|authenticated)\b/i);
  assert.match(code, /guard\(p_id, p_device_hash\)/);
});

test('PostgreSQL: retomar una conversación de voz cortada', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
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
  await exec(migration);
  await exec(migration); // idempotente
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20270105100000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');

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
  const VIEJA = 'Paciente: ' + VIEJA_TXT; // la base guarda cada línea con su rol

  await t.test('permisos: sólo service_role (anon y clínica rechazados)', async () => {
    const l = await ready();
    const calls = [
      ['smyl_interview_intake_voice_suspend', [l.id, l.dh, LINK, null]],
      ['smyl_interview_intake_voice_start', [l.id, l.dh, LINK, DAILY, true]],
      ['smyl_interview_intake_voice_start', [l.id, l.dh, LINK, DAILY]],
    ];
    for (const who of [asAnon, () => as(recep)]) for (const [fn, args] of calls) { await who(); await rejects(rpc(fn, args), /permission denied|42501/); }
    await asService();
    assert.equal((await rpc('smyl_interview_intake_voice_suspend', [l.id, l.dh, LINK, null])).reason, 'no_voice');
  });

  await t.test('suspend: conserva transcripción y alertas, cuenta segundos y no marca «interpretando»', async () => {
    const l = await ready();
    const s = await start(l);
    await turn(l, 'Paciente', VIEJA_TXT);
    await alert(l, 'alergia_grave', 'Penicilina');
    await backdate(l.id, 30);
    const sp = await suspend(l); // (backdate cambió el inicio: no se pasa started_at)
    assert.equal(sp.ok, true);
    assert.equal(sp.tenant_id, T);
    assert.ok(sp.started_ms < s.started_ms);
    assert.ok(sp.seconds >= 30 && sp.seconds <= 40, 'segundos de la base: ' + sp.seconds);
    const r = await row(l.id);
    assert.equal(r.voice.suspended, true);
    assert.ok(r.voice.finished_at);
    assert.equal(r.voice.interpreting_at, undefined);
    assert.equal(r.voice.total_seconds, sp.seconds);
    assert.equal(r.voice.sessions.length, 1);
    assert.equal(r.voice_transcript, VIEJA);
    assert.equal(r.voice_alerts.length, 1);
    assert.equal(r.status, 'in_progress', 'no envía nada');
    assert.equal((await suspend(l)).reason, 'no_voice', 'ya no hay conversación abierta');
    assert.equal((await turn(l, 'Paciente', 'x')).reason, 'no_voice');
  });

  await t.test('suspend: una petición tardía de una sesión anterior no cierra la sesión nueva', async () => {
    const l = await ready();
    const s1 = await start(l);
    await turn(l, 'Paciente', VIEJA_TXT);
    await suspend(l, s1.started_at);
    await new Promise((r) => setTimeout(r, 5));
    const s2 = await start5(l, true);
    assert.equal(s2.ok, true);
    assert.notEqual(s2.started_at, s1.started_at);
    const tarde = await suspend(l, s1.started_at);
    assert.deepEqual([tarde.ok, tarde.reason], [false, 'no_voice']);
    const r = await row(l.id);
    assert.equal(r.voice.finished_at, undefined, 'la sesión nueva sigue abierta');
    assert.equal(r.voice.sessions.length, 1);
    assert.equal((await suspend(l, s2.started_at)).ok, true);
  });

  await t.test('suspend: límite inválido falla y guardia (dispositivo equivocado) rechaza sin cambiar nada', async () => {
    const l = await ready();
    await start(l);
    await asService();
    await rejects(rpc('smyl_interview_intake_voice_suspend', [l.id, l.dh, 10, null]), /22023|límites/);
    const mala = await rpc('smyl_interview_intake_voice_suspend', [l.id, sha('otro'), LINK, null]);
    assert.equal(mala.ok, false);
    assert.equal((await row(l.id)).voice.finished_at, undefined);
  });

  await t.test('start con p_resume cierra la abierta como suspendida, devuelve su cobro y la transcripción', async () => {
    const l = await ready();
    const s1 = await start(l);
    await turn(l, 'Paciente', VIEJA_TXT);
    await alert(l, 'alergia_grave', 'Penicilina');
    await backdate(l.id, 20);
    const s2 = await start5(l, true);
    assert.equal(s2.ok, true);
    assert.ok(s2.suspended.started_ms < s1.started_ms, 'clave de la sesión suspendida (inicio retrocedido)');
    assert.equal(s2.suspended.tenant_id, T);
    assert.ok(s2.suspended.seconds >= 20);
    assert.equal(s2.abandoned, null);
    assert.equal(s2.resume_transcript, VIEJA);
    assert.equal(s2.remaining_seconds, LINK - s2.suspended.seconds);
    const r = await row(l.id);
    assert.equal(r.voice.suspended, undefined, 'la marca se quita al arrancar');
    assert.equal(r.voice.finished_at, undefined);
    assert.equal(r.voice.sessions.length, 1);
    assert.equal(r.voice_transcript, VIEJA);
    assert.equal(r.voice_alerts.length, 1);
    // La conversación nueva sigue acumulando sobre lo anterior.
    await turn(l, 'MILA', 'Continuemos');
    assert.match((await row(l.id)).voice_transcript, /Continuemos$/);
  });

  await t.test('start tras una suspensión normal (sin conversación abierta) también retoma', async () => {
    const l = await ready();
    await start(l);
    await turn(l, 'Paciente', VIEJA_TXT);
    await suspend(l);
    const s = await start5(l, false);
    assert.equal(s.ok, true);
    assert.equal(s.resume_transcript, VIEJA);
    assert.equal(s.suspended, null);
  });

  await t.test('la firma de 4 argumentos sigue igual: voice_open con la conversación abierta y borra lo no suspendido', async () => {
    const l = await ready();
    await start(l);
    await turn(l, 'Paciente', VIEJA_TXT);
    assert.deepEqual(await start(l), { ok: false, reason: 'voice_open' });
    assert.equal((await start5(l, false)).reason, 'voice_open');
    assert.equal((await row(l.id)).voice_transcript, VIEJA);
  });

  await t.test('tras un cierre normal (voice_end + falla) o un envío fallido, un inicio nuevo BORRA como antes', async () => {
    const l = await ready();
    await start(l);
    await turn(l, 'Paciente', VIEJA_TXT);
    await end(l);
    await finish(l, null); // la interpretación falló: borra el texto y marca failed_at
    const s = await start5(l, true);
    assert.equal(s.ok, true);
    assert.equal(s.resume_transcript, null);
    assert.equal((await row(l.id)).voice_transcript, null);
    assert.deepEqual((await row(l.id)).voice_alerts, []);
    // Cierre normal con voice_end (sin suspender) y nuevo inicio: también empieza limpio.
    const m = await ready();
    await start(m);
    await turn(m, 'Paciente', VIEJA_TXT);
    await end(m);
    // voice_end deja «en interpretación»; pasados 120 s sin respuesta ya se puede iniciar
    await admin();
    await q(`update smyl_interview_intakes set voice = voice - 'interpreting_at' where id = $1`, [m.id]);
    const s2 = await start(m);
    assert.equal(s2.ok, true);
    assert.equal(s2.resume_transcript, null);
    assert.equal((await row(m.id)).voice_transcript, null);
  });

  await t.test('mientras un envío se interpreta (<120 s) no se abre otra conversación ni se borra lo dicho (voice_busy)', async () => {
    const l = await ready();
    await start(l);
    await turn(l, 'Paciente', VIEJA_TXT);
    const e = await end(l); // voice_end marca interpreting_at; la respuesta se «pierde» y la persona toca Continuar
    assert.equal(e.ok, true);
    const s = await start5(l, true);
    assert.deepEqual([s.ok, s.reason], [false, 'voice_busy']);
    assert.equal((await row(l.id)).voice_transcript.includes(VIEJA_TXT), true);
    // pasados 120 s (la interpretación murió) sí se puede iniciar otra vez
    await admin();
    await q(`update smyl_interview_intakes set voice = jsonb_set(voice, '{interpreting_at}', to_jsonb(to_char((clock_timestamp() - interval '121 seconds') at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) where id = $1`, [l.id]);
    assert.equal((await start5(l, true)).ok, true);
  });

  await t.test('suspendida y luego falla la interpretación (failed_at): no se retoma', async () => {
    const l = await ready();
    await start(l);
    await turn(l, 'Paciente', VIEJA_TXT);
    await suspend(l);
    await end(l);
    await finish(l, null);
    const s = await start5(l, true);
    assert.equal(s.resume_transcript, null);
    assert.equal((await row(l.id)).voice_transcript, null);
  });

  // Coloca inicio y última línea de la sesión abierta a `startAgo` y `lastAgo` segundos atrás (reloj adelantado).
  const setClock = async (id, startAgo, lastAgo) => {
    await admin();
    const f = (x) => `to_jsonb(to_char((clock_timestamp() - make_interval(secs => ${x})) at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))`;
    await q(`update smyl_interview_intakes set voice = jsonb_set(voice, '{started_at}', ${f(startAgo)})${lastAgo === null ? " - 'last_at'" : `|| jsonb_build_object('last_at', ${f(lastAgo)})`} where id = $1`, [id]);
  };

  await t.test('turn anota last_at y start lo limpia al empezar una sesión nueva', async () => {
    const l = await ready();
    await start(l);
    assert.equal((await row(l.id)).voice.last_at, undefined);
    await turn(l, 'Paciente', VIEJA_TXT);
    const at = (await row(l.id)).voice.last_at;
    assert.match(at, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
    assert.equal((await turn(l, 'Paciente', '   ')).ok, true);
    assert.equal((await row(l.id)).voice.last_at, at, 'una línea vacía no cuenta');
    await suspend(l);
    assert.equal((await turn(l, 'Paciente', 'x')).reason, 'no_voice');
    assert.equal((await row(l.id)).voice.last_at, at, 'sin sesión abierta no cambia');
    await start5(l, true);
    assert.equal((await row(l.id)).voice.last_at, undefined);
  });

  await t.test('retomar con la sesión abierta cuenta hasta la última línea + 30 s, no el tiempo muerto', async () => {
    const l = await ready();
    await start(l);
    await turn(l, 'Paciente', VIEJA_TXT);
    await setClock(l.id, 700, 520); // habló 180 s, se cortó y volvió 520 s después de la última línea
    const s = await start5(l, true);
    assert.equal(s.ok, true);
    assert.ok(s.suspended.seconds >= 209 && s.suspended.seconds <= 212, 'segundos: ' + s.suspended.seconds);
    assert.equal(s.remaining_seconds, LINK - s.suspended.seconds);
    assert.equal(s.resume_transcript, VIEJA);
    // Sin ninguna línea: 30 s.
    const m = await ready();
    await start(m);
    await setClock(m.id, 700, null);
    const x = await start5(m, true);
    assert.equal(x.suspended.seconds, 30);
    // Un last_at de una sesión anterior (previo al inicio) se ignora.
    const n2 = await ready();
    await start(n2);
    await setClock(n2.id, 400, 800);
    assert.equal((await start5(n2, true)).suspended.seconds, 30);
    // Nunca más que el tiempo transcurrido.
    const o = await ready();
    await start(o);
    await turn(o, 'Paciente', VIEJA_TXT);
    const y = await start5(o, true);
    assert.ok(y.suspended.seconds <= 3, 'sólo transcurrió un instante: ' + y.suspended.seconds);
  });

  await t.test('suspend explícito (celular en línea) sigue usando lo transcurrido', async () => {
    const l = await ready();
    await start(l);
    await turn(l, 'Paciente', VIEJA_TXT);
    await setClock(l.id, 300, 290);
    const sp = await suspend(l);
    assert.ok(sp.seconds >= 300 && sp.seconds <= 302, 'segundos: ' + sp.seconds);
    const m = await ready();
    await start(m);
    await setClock(m.id, 200, null);
    const e = await end(m);
    assert.ok(e.seconds >= 200 && e.seconds <= 202);
  });

  await t.test('abandonada: cuenta hasta la última línea + 30 s, ya no agota el enlace, conserva el texto y se puede retomar', async () => {
    const l = await ready();
    await start(l);
    await turn(l, 'Paciente', VIEJA_TXT);
    await setClock(l.id, LINK + 500, LINK + 320); // 180 s de conversación y luego silencio
    const s = await start(l); // 4 argumentos, como la función ya desplegada
    assert.equal(s.ok, true, 'no hay link_limit');
    assert.ok(s.abandoned.seconds >= 209 && s.abandoned.seconds <= 212, 'segundos: ' + s.abandoned.seconds);
    assert.equal(s.resume_transcript, VIEJA);
    assert.equal(s.remaining_seconds, LINK - s.abandoned.seconds);
    const r = await row(l.id);
    assert.equal(r.voice.abandoned, undefined, 'la marca se limpia al arrancar');
    assert.equal(r.voice.sessions.length, 1);
    assert.equal(r.voice.total_seconds, s.abandoned.seconds);
    assert.equal(r.voice_transcript, VIEJA);
    // Abandonada sin ninguna línea: 30 s.
    const m = await ready();
    await start(m);
    await setClock(m.id, LINK + 500, null);
    const x = await start(m);
    assert.equal(x.ok, true);
    assert.equal(x.abandoned.seconds, 30);
  });

  await t.test('voice_end tras una suspensión: entrega la transcripción con already=true y no agrega otra sesión', async () => {
    const l = await ready();
    await start(l);
    await turn(l, 'Paciente', VIEJA_TXT);
    const sp = await suspend(l);
    const e = await end(l);
    assert.equal(e.ok, true);
    assert.equal(e.already, true);
    assert.equal(e.busy, false);
    assert.equal(e.transcript, VIEJA);
    assert.equal(e.seconds, sp.seconds);
    assert.equal(e.started_ms, sp.started_ms);
    const r = await row(l.id);
    assert.equal(r.voice.sessions.length, 1);
    assert.equal(r.voice.total_seconds, sp.seconds);
    const f = await finish(l);
    assert.equal(f.submitted, true);
    assert.equal((await row(l.id)).voice_transcript, null, 'al enviar se borra el texto');
  });

  await t.test('tope por enlace entre sesiones: lo suspendido cuenta; al agotarse, link_limit', async () => {
    const l = await ready();
    await start(l, 120);
    await backdate(l.id, 100);
    const sp = await suspend(l, null, 120);
    assert.ok(sp.seconds >= 100 && sp.seconds <= 102);
    const s = await start5(l, true, 120);
    assert.equal(s.ok, false);
    assert.equal(s.reason, 'link_limit', 'quedan menos de 60 s');
    assert.equal((await row(l.id)).voice.total_seconds, sp.seconds);
    const m = await ready();
    await start(m);
    await backdate(m.id, 2000);
    const e = await suspend(m);
    assert.equal(e.seconds, LINK, 'con el celular en línea se cuenta lo transcurrido, con el tope del enlace');
    assert.equal((await start5(m, true)).reason, 'link_limit');
  });

  await t.test('tope diario: la reserva y lo suspendido cuentan igual', async () => {
    const a = await ready();
    await start(a, LINK, 200);
    await backdate(a.id, 100);
    const sp = await suspend(a);
    assert.equal(sp.ok, true);
    const b = await ready();
    const s = await start(b, LINK, 120);
    assert.equal(s.reason, 'daily_limit');
  });

  await t.test('enlace vencido: se borra el texto aunque estuviera suspendido', async () => {
    const l = await ready();
    await start(l);
    await turn(l, 'Paciente', VIEJA_TXT);
    await suspend(l);
    await admin();
    await q("update smyl_interview_intakes set expires_at = clock_timestamp() - interval '1 minute' where id = $1", [l.id]);
    await asService();
    assert.equal((await rpc('smyl_interview_intake_voice_start', [l.id, l.dh, LINK, DAILY, true])).ok, false);
    assert.equal((await row(l.id)).voice_transcript, null);
  });
});
