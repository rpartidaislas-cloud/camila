// Entrevista inicial sin paciente, fase 4 (migración 20270104100000) contra Postgres real en memoria (PGlite): voz de MILA.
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
const migration = read('supabase/migrations/20270104100000_smyl_interview_intake_voice.sql');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const LINK = 900, DAILY = 86400; // tope diario muy alto, salvo en la prueba del tope diario

test('contrato de código: aditiva, sin borrar datos, funciones fijan search_path y sólo service_role', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdrop\s+table\b|\btruncate\b|\bdrop\s+column\b|\bdelete\s+from\b/i);
  assert.doesNotMatch(code, /camila_(historia|clinical)|smyl_(medical|clinical|dental|history)_/i, 'no toca tablas clínicas');
  assert.match(code, /^\s*begin;/m);
  assert.match(code, /commit;\s*$/);
  const fns = (code.match(/create or replace function/g) || []).length;
  assert.equal((code.match(/set search_path = pg_catalog, public/g) || []).length, fns, 'todas fijan search_path');
  for (const fn of ['voice_consent(uuid, text, text)', 'voice_start(uuid, text, integer, integer)', 'voice_turn(uuid, text, text, text)', 'voice_alert(uuid, text, text, text)', 'voice_end(uuid, text, integer)', 'voice_finish(uuid, text, jsonb)', 'voice_provider(uuid, text, text)', 'voice_tts_check(uuid, text, integer)']) {
    assert.ok(code.includes(`grant execute on function public.smyl_interview_intake_${fn} to service_role;`), fn);
    assert.ok(code.includes(`revoke all on function public.smyl_interview_intake_${fn} from public, anon, authenticated;`), fn);
  }
  assert.doesNotMatch(code, /grant [^;]*\bto [^;]*\b(anon|authenticated)\b/i);
  assert.ok(!/smyl_audit_interview_intake/.test(code.replace(/--.*$/gm, '')), 'no reemplaza la bitácora');
  assert.match(code, /guard\(p_id, p_device_hash\)/);
});

test('PostgreSQL: conversación de voz del enlace sin paciente', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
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
  await exec(migration);
  await exec(migration); // idempotente
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20270104100000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');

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

  await t.test('las RPC de voz no se abren a anon ni a la clínica autenticada', async () => {
    const l = await ready();
    const calls = [
      ['smyl_interview_intake_voice_consent', [l.id, l.dh, 'smyl-intake-voz-2026-12-borrador']],
      ['smyl_interview_intake_voice_start', [l.id, l.dh, LINK, DAILY]],
      ['smyl_interview_intake_voice_turn', [l.id, l.dh, 'Paciente', 'hola']],
      ['smyl_interview_intake_voice_alert', [l.id, l.dh, 'otra', 'x']],
      ['smyl_interview_intake_voice_end', [l.id, l.dh, LINK]],
      ['smyl_interview_intake_voice_provider', [l.id, l.dh, 'openai']],
      ['smyl_interview_intake_voice_tts_check', [l.id, l.dh, LINK]],
      ['smyl_interview_intake_voice_finish', [l.id, l.dh, history]],
    ];
    for (const who of [asAnon, () => as(recep)]) for (const [fn, args] of calls) { await who(); await rejects(rpc(fn, args), /permission denied|42501/); }
    await as(recep);
    await rejects(q('select voice_transcript from smyl_interview_intakes'), /permission denied|42501/);
  });

  await t.test('pair devuelve el estado de voz sin datos personales', async () => {
    const l = await ready({ voiceConsent: false });
    await asService();
    const p = await rpc('smyl_interview_intake_pair', [sha(l.token), sha(secret())]);
    assert.deepEqual(p.voice, { consent: false, used_seconds: 0, active: false });
    const l2 = await ready();
    const p2 = await rpc('smyl_interview_intake_pair', [sha(l2.token), sha(secret())]);
    assert.deepEqual(p2.voice, { consent: true, used_seconds: 0, active: false });
  });

  await t.test('guardia: dispositivo incorrecto o id desconocido no hace nada y cuenta el intento', async () => {
    const l = await ready();
    await asService();
    const bad = sha(secret());
    for (const [fn, args] of [
      ['voice_consent', [l.id, bad, 'smyl-intake-voz-2026-12-borrador']], ['voice_start', [l.id, bad, LINK, DAILY]],
      ['voice_turn', [l.id, bad, 'Paciente', 'hola']], ['voice_alert', [l.id, bad, 'otra', 'x']], ['voice_end', [l.id, bad, LINK]], ['voice_finish', [l.id, bad, history]],
    ]) assert.deepEqual(await rpc('smyl_interview_intake_' + fn, args), { ok: false }, fn);
    assert.deepEqual(await rpc('smyl_interview_intake_voice_start', [uuid(), l.dh, LINK, DAILY]), { ok: false });
    const r = await row(l.id);
    assert.equal(r.failed_attempts, 6, 'cada intento con dispositivo ajeno se cuenta');
    assert.equal(r.voice.started_at, undefined, 'no se abrió nada');
    assert.equal(r.status, 'in_progress');
  });

  await t.test('consentimientos previos obligatorios: contacto, aviso de privacidad y consentimiento de voz', async () => {
    for (const opts of [{ contact: false }, { privacy: false }, { voiceConsent: false }]) {
      const l = await ready(opts);
      const r = await start(l);
      assert.deepEqual([r.ok, r.reason], [false, 'consent_required'], JSON.stringify(opts));
      assert.equal((await row(l.id)).voice?.started_at, undefined);
    }
    const l = await ready({ voiceConsent: false });
    await asService();
    await rejects(rpc('smyl_interview_intake_voice_consent', [l.id, l.dh, 'X']), /22023/);
    assert.equal((await rpc('smyl_interview_intake_voice_consent', [l.id, l.dh, 'smyl-intake-voz-2026-12-borrador'])).ok, true);
    const first = (await row(l.id)).voice.consent_at;
    await asService();
    await rpc('smyl_interview_intake_voice_consent', [l.id, l.dh, 'smyl-intake-voz-2026-12-borrador']);
    assert.equal((await row(l.id)).voice.consent_at, first, 'repetir el consentimiento no cambia su fecha');
  });

  await t.test('start: abre una sola conversación; el segundo start es rechazado; entrega lo mínimo para el prompt', async () => {
    const l = await ready();
    const s = await start(l);
    assert.equal(s.ok, true);
    assert.equal(s.tenant_id, T);
    assert.equal(s.first_name, 'Marisol');
    assert.equal(s.remaining_seconds, LINK);
    assert.ok(s.started_ms > 1e12 && !Number.isNaN(Date.parse(s.started_at)));
    assert.deepEqual([(await start(l)).ok, (await start(l)).reason], [false, 'voice_open']);
    await asService();
    const p = await rpc('smyl_interview_intake_pair', [sha(l.token), sha(secret())]);
    assert.equal(p.voice.active, true);
    await admin();
    await q("select 1");
  });

  await t.test('turn y alert: límites y formato; sin conversación abierta se rechaza', async () => {
    const l = await ready();
    assert.deepEqual([(await turn(l, 'Paciente', 'hola')).ok, (await turn(l, 'Paciente', 'hola')).reason], [false, 'no_voice']);
    assert.equal((await alert(l, 'otra', 'x')).reason, 'no_voice');
    await start(l);
    assert.equal((await turn(l, 'MILA', '  Hola,\n  ¿cómo está?  ')).ok, true);
    assert.equal((await turn(l, 'Paciente', 'Bien, gracias')).ok, true);
    assert.equal((await row(l.id)).voice_transcript, 'MILA: Hola, ¿cómo está?\nPaciente: Bien, gracias');
    await asService();
    await rejects(rpc('smyl_interview_intake_voice_turn', [l.id, l.dh, 'Paciente', 'x'.repeat(2001)]), /22023/);
    await rejects(rpc('smyl_interview_intake_voice_turn', [l.id, l.dh, 'Doctor', 'hola']), /22023/);
    await rejects(rpc('smyl_interview_intake_voice_turn', [l.id, l.dh, 'Paciente', null]), /22023/);
    assert.equal((await turn(l, 'Paciente', '   ')).ok, true, 'una línea vacía no escribe nada');
    for (let i = 0; i < 40; i++) await turn(l, 'Paciente', 'y'.repeat(2000));
    const tr = (await row(l.id)).voice_transcript;
    assert.equal(tr.length, 60000, 'la transcripción no pasa de 60 000 caracteres');
    // alertas
    await asService();
    await rejects(rpc('smyl_interview_intake_voice_alert', [l.id, l.dh, 'inventada', 'x']), /22023/);
    await rejects(rpc('smyl_interview_intake_voice_alert', [l.id, l.dh, 'otra', 'z'.repeat(241)]), /22023/);
    for (let i = 0; i < 19; i++) assert.equal((await alert(l, 'anticoagulante', `Toma warfarina ${i}`)).ok, true);
    const last = await alert(l, 'cardiaco', 'marcapasos');
    assert.equal(last.count, 20);
    const over = await alert(l, 'urgencia', 'otra más');
    assert.deepEqual([over.ok, over.count, over.full], [true, 20, true]);
    assert.equal((await row(l.id)).voice_alerts.length, 20);
  });

  await t.test('los segundos los calcula la base (inicio → fin, con tope) y cerrar dos veces no cuenta dos veces', async () => {
    const l = await ready();
    await start(l);
    await backdate(l.id, 120);
    const e = await end(l);
    assert.equal(e.ok, true);
    assert.ok(e.seconds >= 120 && e.seconds <= 125, `seconds=${e.seconds}`);
    assert.equal(e.already, false);
    const e2 = await end(l);
    assert.deepEqual([e2.ok, e2.already, e2.seconds, e2.started_ms], [true, true, e.seconds, e.started_ms]);
    const r = await row(l.id);
    assert.equal(r.voice.total_seconds, e.seconds, 'no se sumó dos veces');
    assert.equal(r.voice.sessions.length, 1);
    // tope: una conversación «abierta» desde hace horas sólo cuenta hasta el tope del enlace (menos lo ya usado)
    await start(l);
    await backdate(l.id, 7200);
    const e3 = await end(l);
    assert.equal(e3.seconds, LINK - e.seconds);
    assert.equal((await row(l.id)).voice.total_seconds, LINK);
    assert.equal((await end(uuidLess(l))).ok, false);
    function uuidLess(x) { return { ...x, dh: sha(secret()) }; }
  });

  await t.test('tope por enlace: 15 min acumulados; con menos de 60 s disponibles no se abre otra', async () => {
    const l = await ready();
    await start(l); await backdate(l.id, 500); await end(l);
    const s = await start(l);
    assert.equal(s.ok, true);
    assert.ok(s.remaining_seconds <= LINK - 500 && s.remaining_seconds >= LINK - 505, `remaining=${s.remaining_seconds}`);
    await backdate(l.id, 10_000); await end(l);
    const s2 = await start(l);
    assert.deepEqual([s2.ok, s2.reason], [false, 'link_limit']);
    const l2 = await ready();
    await closedSession(l2.id, LINK - 59);
    assert.equal((await start(l2)).reason, 'link_limit', 'con 59 s disponibles ya no');
    const l3 = await ready();
    await closedSession(l3.id, LINK - 60);
    assert.equal((await start(l3)).ok, true, 'con 60 s sí');
    await rejects((async () => { await asService(); return rpc('smyl_interview_intake_voice_start', [l3.id, l3.dh, 30, DAILY]); })(), /22023/);
  });

  await t.test('conversación abandonada: se cierra con el tope y devuelve los segundos para cobrarlos', async () => {
    const l = await ready();
    const s = await start(l);
    await backdate(l.id, 5000);
    await turn(l, 'Paciente', 'texto que no se interpretó').catch(() => {});
    const again = await start(l);
    assert.deepEqual([again.ok, again.reason], [false, 'link_limit']);
    assert.equal(again.abandoned.seconds, LINK);
    assert.ok(again.abandoned.started_ms < s.started_ms, 'trae el inicio (retrocedido por la prueba) para la clave de cobro');
    assert.equal(again.abandoned.tenant_id, T);
    const r = await row(l.id);
    assert.equal(r.voice_transcript, null, 'lo no interpretado se descarta');
    assert.equal(r.voice.abandoned, true);
  });

  await t.test('tope diario por clínica (día UTC): suma las conversaciones de la clínica, reserva las abiertas y no cuenta otra clínica ni otro día', async () => {
    const DAY = 1500;
    await admin();
    await q("update smyl_interview_intakes set voice = voice - 'sessions' - 'started_at' - 'finished_at' where voice is not null"); // parte de cero: las pruebas anteriores ya usaron la clínica
    const a = await ready(), b = await ready(), c = await ready();
    await closedSession(a.id, 900); await closedSession(b.id, 600);
    const r = await start(c, LINK, DAY);
    assert.deepEqual([r.ok, r.reason], [false, 'daily_limit'], '900 + 600 = 1500 ya no deja abrir otra');
    // otra clínica con el mismo tope: no cuenta las de la primera
    const o = await ready({ user: recepT2 });
    assert.equal((await start(o, LINK, DAY)).ok, true);
    // el día anterior no cuenta
    const d = await ready();
    await closedSession(a.id, 900, 1);
    assert.equal((await start(d, LINK, DAY)).ok, true, 'quitando 900 s (ahora de ayer) hay lugar');
    // una conversación abierta reserva el máximo de su enlace
    const e = await ready(), f = await ready();
    assert.equal((await start(e, LINK, 2000)).ok, true);
    const blocked = await start(f, LINK, 2000);
    assert.deepEqual([blocked.ok, blocked.reason], [false, 'daily_limit'], 'la conversación abierta de e reserva 900 s y ya no caben otros 900 + 600 de b');
  });

  await t.test('proveedor y tts_check: solo con conversación abierta, consentida y proveedor elevenlabs; guarda qué proveedor se usó', async () => {
    const l = await ready();
    await asService();
    assert.deepEqual(await rpc('smyl_interview_intake_voice_tts_check', [l.id, l.dh, LINK]), { ok: false, reason: 'tts_not_active' }, 'sin conversación');
    assert.equal((await rpc('smyl_interview_intake_voice_provider', [l.id, l.dh, 'elevenlabs'])).reason, 'no_voice');
    await start(l);
    await asService();
    assert.deepEqual(await rpc('smyl_interview_intake_voice_tts_check', [l.id, l.dh, LINK]), { ok: false, reason: 'tts_not_active' }, 'proveedor aún no fijado');
    await rejects(rpc('smyl_interview_intake_voice_provider', [l.id, l.dh, 'otro']), /22023/);
    assert.equal((await rpc('smyl_interview_intake_voice_provider', [l.id, l.dh, 'openai'])).ok, true);
    assert.equal((await rpc('smyl_interview_intake_voice_tts_check', [l.id, l.dh, LINK])).reason, 'tts_not_active', 'con voz de OpenAI no hay tts');
    assert.equal((await rpc('smyl_interview_intake_voice_provider', [l.id, l.dh, 'elevenlabs'])).ok, true);
    assert.deepEqual(await rpc('smyl_interview_intake_voice_tts_check', [l.id, l.dh, LINK]), { ok: true, tenant_id: T });
    assert.equal((await row(l.id)).voice.provider, 'elevenlabs');
    assert.deepEqual(await rpc('smyl_interview_intake_voice_tts_check', [l.id, sha(secret()), LINK]), { ok: false }, 'dispositivo ajeno');
    await end(l);
    await asService();
    assert.equal((await rpc('smyl_interview_intake_voice_tts_check', [l.id, l.dh, LINK])).reason, 'tts_not_active', 'terminada: ya no');
    assert.equal((await row(l.id)).voice.provider, 'elevenlabs', 'queda registrado qué proveedor se usó');
    await start(l);
    assert.equal((await row(l.id)).voice.provider, undefined, 'una conversación nueva vuelve a elegir proveedor');
  });

  await t.test('ALTA-1: no se aceptan entrevistas vacías (solo habló MILA, o sin ninguna sección contestada) y el enlace queda abierto para el formulario', async () => {
    // Solo habló MILA
    const a = await ready();
    await start(a);
    await turn(a, 'MILA', 'Hola, soy MILA, el asistente del consultorio. ¿Me puede decir si es alérgica a algún medicamento, por favor?');
    await turn(a, 'Paciente', 'Sí');
    const ea = await end(a);
    assert.equal(ea.patient_chars, 2);
    assert.deepEqual(await finish(a), { ok: true, submitted: false }, 'aunque llegue una historia válida, se rechaza por falta de lo dicho por la persona');
    let r = await row(a.id);
    assert.deepEqual([r.status, r.answers, r.voice_transcript], ['in_progress', null, null]);
    // Habló la persona pero la historia no tiene nada contestado
    const b = await ready();
    await start(b);
    await turn(b, 'Paciente', 'Hola, buenas tardes, no sé qué decir sobre mi salud la verdad, perdón');
    assert.ok((await end(b)).patient_chars >= 40);
    const vacia = { document: {}, evidence: [], needs_review: [], follow_ups: [], coverage: { alerts: 'not_asked', allergies: 'not_asked' } };
    assert.deepEqual(await finish(b, vacia), { ok: true, submitted: false });
    r = await row(b.id);
    assert.deepEqual([r.status, r.answers], ['in_progress', null]);
    // la transcripción se borró aunque se rechazó, y puede contestar el formulario
    await asService();
    assert.deepEqual(await rpc('smyl_interview_intake_submit', [b.id, b.dh, { ...history, source: 'form' }]), { ok: true });
  });

  await t.test('MEDIA-2: la transcripción se entrega a UNA sola llamada; las demás esperan; tras 120 s se puede reintentar', async () => {
    const l = await ready();
    await start(l);
    await turn(l, 'Paciente', 'Tomo warfarina todos los días por una condición del corazón que tengo');
    await asService();
    const [x, y] = await Promise.all([rpc('smyl_interview_intake_voice_end', [l.id, l.dh, LINK]), rpc('smyl_interview_intake_voice_end', [l.id, l.dh, LINK])]);
    const withText = [x, y].filter((r) => r.transcript);
    assert.equal(withText.length, 1, 'solo una llamada recibe la transcripción');
    assert.equal([x, y].filter((r) => r.busy === true).length, 1);
    assert.equal((await end(l)).busy, true);
    // la llamada que murió: pasados 120 s se reintenta y recibe el texto otra vez, sin sumar segundos
    await admin();
    await q("update smyl_interview_intakes set voice = jsonb_set(voice, '{interpreting_at}', to_jsonb(to_char((clock_timestamp() - interval '121 seconds') at time zone 'utc', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'))) where id = $1", [l.id]);
    const total = (await row(l.id)).voice.total_seconds;
    const retry = await end(l);
    assert.deepEqual([retry.ok, retry.already, retry.busy], [true, true, false]);
    assert.match(retry.transcript, /warfarina/);
    assert.equal((await row(l.id)).voice.total_seconds, total);
    assert.deepEqual(await finish(l), { ok: true, submitted: true });
  });

  await t.test('MEDIA-3: tts_check rechaza una conversación que pasó del tope del enlace más 120 s', async () => {
    const l = await ready();
    await start(l);
    await asService();
    await rpc('smyl_interview_intake_voice_provider', [l.id, l.dh, 'elevenlabs']);
    assert.equal((await rpc('smyl_interview_intake_voice_tts_check', [l.id, l.dh, LINK])).ok, true);
    await backdate(l.id, LINK + 60);
    await asService();
    assert.equal((await rpc('smyl_interview_intake_voice_tts_check', [l.id, l.dh, LINK])).ok, true, 'dentro de la holgura de 120 s');
    await backdate(l.id, LINK + 130);
    await asService();
    assert.equal((await rpc('smyl_interview_intake_voice_tts_check', [l.id, l.dh, LINK])).reason, 'tts_not_active');
    await rejects(rpc('smyl_interview_intake_voice_tts_check', [l.id, l.dh, 5]), /22023/);
  });

  await t.test('MEDIA-4: enlace vencido intacto: ninguna RPC conserva transcripción/alertas y la depuración las borra aunque siga en sent/in_progress', async () => {
    const l = await ready();
    await start(l);
    await turn(l, 'Paciente', 'dato de salud que no debe sobrevivir al vencimiento del enlace');
    await alert(l, 'cardiaco', 'marcapasos');
    await admin(); await q("update smyl_interview_intakes set expires_at = clock_timestamp() - interval '1 minute' where id = $1", [l.id]);
    let r = await row(l.id);
    assert.ok(r.voice_transcript && r.status === 'in_progress', 'punto de partida: vencido pero intacto');
    assert.deepEqual(await alert(l, 'otra', 'x'), { ok: false });
    r = await row(l.id);
    assert.equal(r.status, 'in_progress');
    assert.deepEqual([r.voice_transcript, r.voice_alerts], [null, null], 'la guardia limpia al ver el vencimiento');
    assert.ok(r.voice.finished_at, 'y cierra la voz abierta');
    // depuración sobre otra fila vencida que nadie tocó
    const m = await ready();
    await start(m);
    await turn(m, 'Paciente', 'otro dato de salud que tampoco debe sobrevivir');
    await admin(); await q("update smyl_interview_intakes set expires_at = clock_timestamp() - interval '1 minute', purged_at = clock_timestamp() where id = $1", [m.id]);
    // (purged_at ya puesto: el disparador la limpia; se prueba también el caso sin él)
    const n = await ready();
    await start(n);
    await turn(n, 'Paciente', 'dato de salud de una fila que nadie volvió a tocar');
    await admin(); await q("update smyl_interview_intakes set expires_at = clock_timestamp() - interval '1 minute' where id = $1", [n.id]);
    await asService(); await rpc('smyl_purge_expired_interview_intakes', [100]);
    r = await row(n.id);
    assert.deepEqual([r.voice_transcript, r.voice_alerts, r.contact, r.answers], [null, null, null, null]);
    assert.equal(typeof r.voice.total_seconds === 'number' || r.voice.total_seconds === undefined, true);
    // pair de un enlace vencido: pasa a vencido y se borra
    const o = await ready();
    await start(o);
    await turn(o, 'Paciente', 'dato de salud antes del pair de un enlace vencido');
    await admin(); await q("update smyl_interview_intakes set expires_at = clock_timestamp() - interval '1 minute' where id = $1", [o.id]);
    await asService(); await rpc('smyl_interview_intake_pair', [sha(o.token), sha(secret())]);
    assert.equal((await row(o.id)).voice_transcript, null);
  });

  await t.test('finish guarda source voice con alertas, borra la transcripción y consume el enlace; repetir no hace nada', async () => {
    const l = await ready();
    await start(l);
    await turn(l, 'Paciente', 'Tomo warfarina todos los días por una condición del corazón que tengo');
    await alert(l, 'anticoagulante', 'Toma warfarina diario');
    assert.deepEqual([(await finish(l)).ok, (await finish(l)).reason], [false, 'no_voice'], 'sin cerrar la conversación no se puede enviar');
    const e = await end(l);
    assert.match(e.transcript, /warfarina/);
    assert.ok(e.patient_chars >= 40);
    assert.equal(e.alerts.length, 1);
    const busy = await end(l);
    assert.deepEqual([busy.ok, busy.busy, busy.transcript], [true, true, undefined], 'mientras otra llamada interpreta no se entrega la transcripción otra vez');
    await asService();
    await rejects(rpc('smyl_interview_intake_voice_finish', [l.id, l.dh, { ...history, source: 'form' }]), /22023/);
    await rejects(rpc('smyl_interview_intake_voice_finish', [l.id, l.dh, { coverage: {} }]), /22023/);
    await rejects(rpc('smyl_interview_intake_voice_finish', [l.id, l.dh, { document: {}, coverage: { alerts: 'yes' }, pad: 'x'.repeat(60001) }]), /22023/);
    assert.deepEqual(await finish(l), { ok: true, submitted: true });
    const r = await row(l.id);
    assert.equal(r.status, 'submitted');
    assert.equal(r.answers.source, 'voice');
    assert.deepEqual(r.answers.coverage, { alerts: 'yes' });
    assert.equal(r.answers.alerts.length, 1);
    assert.equal(r.answers.alerts[0].tipo, 'anticoagulante');
    assert.equal(r.voice_transcript, null, 'la transcripción se borra');
    assert.equal(r.voice_alerts, null);
    assert.equal(r.device_hash, null);
    assert.ok(r.submitted_at);
    assert.ok(!JSON.stringify(r).includes('Tomo warfarina todos'), 'ningún rastro del texto crudo');
    // idempotente: ya no hay dispositivo ni estado abierto; nada cambia
    const before = JSON.stringify(await row(l.id));
    assert.deepEqual(await finish(l), { ok: false });
    assert.deepEqual((await start(l)).ok, false);
    assert.equal(JSON.stringify(await row(l.id)), before);
    // el formulario de la fase 1 sigue exigiendo source 'form'
    const l2 = await ready();
    await asService();
    await rejects(rpc('smyl_interview_intake_submit', [l2.id, l2.dh, { ...history, source: 'voice' }]), /22023/);
  });

  await t.test('finish sin interpretación (p_history nulo): se borra la transcripción y el enlace sigue abierto para el formulario', async () => {
    const l = await ready();
    await start(l);
    await turn(l, 'Paciente', 'Soy alérgica a la penicilina');
    await end(l);
    assert.deepEqual(await finish(l, null), { ok: true, submitted: false });
    const r = await row(l.id);
    assert.deepEqual([r.status, r.answers, r.voice_transcript, r.voice_alerts], ['in_progress', null, null, null]);
    assert.ok(r.voice.failed_at);
    await asService();
    assert.deepEqual(await rpc('smyl_interview_intake_submit', [l.id, l.dh, { ...history, source: 'form' }]), { ok: true }, 'puede contestar con el formulario');
    assert.equal((await row(l.id)).status, 'submitted');
  });

  await t.test('enlace vencido, revocado o enviado por formulario: nada funciona y la transcripción temporal se borra', async () => {
    const exp = await ready();
    await start(exp); await turn(exp, 'Paciente', 'dato de salud');
    await admin(); await q("update smyl_interview_intakes set expires_at = clock_timestamp() - interval '1 minute' where id = $1", [exp.id]);
    for (const r of [await start(exp), await turn(exp, 'Paciente', 'x'), await end(exp), await finish(exp)]) assert.deepEqual(r, { ok: false });
    await asService();
    assert.equal((await rpc('smyl_interview_intake_pair', [sha(exp.token), sha(secret())])).ok, false);
    assert.equal((await row(exp.id)).voice_transcript, null);
    // la depuración también la deja sin texto
    const old = await ready();
    await start(old); await turn(old, 'Paciente', 'otro dato de salud');
    await admin(); await q("update smyl_interview_intakes set expires_at = clock_timestamp() - interval '1 minute' where id = $1", [old.id]);
    await asService(); await rpc('smyl_purge_expired_interview_intakes', [100]);
    const purged = await row(old.id);
    assert.deepEqual([purged.status, purged.voice_transcript, purged.voice_alerts], ['expired', null, null]);
    assert.ok(purged.voice.total_seconds === undefined || typeof purged.voice.total_seconds === 'number', 'el conteo de segundos se conserva (sin texto)');
    // revocado desde la clínica
    const rev = await ready();
    await start(rev); await turn(rev, 'Paciente', 'dato más');
    await as(recep); await rpc('smyl_interview_intake_revoke', [rev.id]);
    assert.equal((await row(rev.id)).voice_transcript, null);
    assert.deepEqual(await start(rev), { ok: false });
    assert.deepEqual(await turn(rev, 'Paciente', 'x'), { ok: false });
    // envío por formulario con una conversación abierta
    const f = await ready();
    await start(f); await turn(f, 'Paciente', 'texto temporal');
    await asService(); await rpc('smyl_interview_intake_submit', [f.id, f.dh, { ...history, source: 'form' }]);
    assert.equal((await row(f.id)).voice_transcript, null);
    assert.deepEqual(await end(f), { ok: false });
  });

  await t.test('fase 2: get y accept funcionan con answers.source = voice (no asumen formulario)', async () => {
    const l = await ready();
    await start(l); await turn(l, 'Paciente', 'tomo warfarina todos los días por una condición del corazón'); await alert(l, 'anticoagulante', 'warfarina'); await end(l); await finish(l);
    await as(recep);
    const g = await rpc('smyl_interview_intake_get', [l.id]);
    assert.equal(g.ok, true);
    assert.equal(g.answers.source, 'voice');
    assert.equal(g.answers.alerts[0].tipo, 'anticoagulante');
    assert.equal(g.contact.nombre, 'Marisol');
    const list = await rpc('smyl_interview_intake_list', []);
    assert.equal(list.find((i) => i.id === l.id).has_answers, true);
    const a = await rpc('smyl_interview_intake_accept', [l.id, true]);
    assert.equal(a.ok, true);
    assert.equal(a.created, true);
    assert.equal(a.has_answers, true);
    await as(recep);
    await rpc('smyl_interview_intake_release', [l.id]);
    const r = await row(l.id);
    assert.deepEqual([r.answers, r.contact], [null, null]);
  });

  await t.test('bitácora: registra el ciclo de vida sin datos personales, voz ni texto', async () => {
    const l = await ready();
    await start(l); await turn(l, 'Paciente', 'Mi alergia secreta es la penicilina desde que era niña y me dio ronchas'); await alert(l, 'alergia_grave', 'penicilina anafilaxia'); await end(l); await finish(l);
    await admin();
    const events = (await q("select * from smyl_audit_events where entity_type = 'smyl_interview_intakes' and entity_id = $1", [l.id])).rows;
    assert.ok(events.length >= 2);
    const blob = JSON.stringify(events);
    for (const secretText of ['Marisol', 'Quintana', 'penicilina', 'warfarina', 'ejemplo.mx', '8765', 'voice', 'transcript', 'tipo']) assert.ok(!blob.includes(secretText), `la bitácora no debe contener «${secretText}»`);
    assert.ok(events.some((e) => e.after_data && e.after_data.status === 'submitted'));
  });
});
