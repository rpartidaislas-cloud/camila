// Entrevista inicial sin paciente: aviso URGENTE inmediato a la clínica (migración 20270107110000) contra Postgres real en memoria (PGlite).
// La primera «urgencia» fija urgent_alert; la lista llega con nombre/teléfono/detalle a patients.manage con alcance, aunque no se haya enviado;
// ack, permisos, borrado al revocar/vencer/depurar (no al enviar) y contrato estático.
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

const migration = read('supabase/migrations/20270107110000_smyl_interview_intake_urgent.sql');

test('contrato de código: aditiva, sin borrar datos, security definer con search_path fijo y permisos', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdrop\s+table\b|\btruncate\b|\bdrop\s+column\b|\bdelete\s+from\b|\bdrop\s+function\b/i);
  assert.match(code, /^\s*begin;/m);
  assert.match(code, /commit;\s*$/);
  const fns = (code.match(/create or replace function/g) || []).length;
  assert.equal((code.match(/set search_path = pg_catalog, public/g) || []).length, fns, 'todas fijan search_path');
  assert.equal((code.match(/security definer/g) || []).length, 3, 'alert, list y ack son security definer');
  for (const fn of ['urgent_list()', 'urgent_ack(uuid)']) {
    assert.ok(code.includes(`revoke all on function public.smyl_interview_intake_${fn} from public, anon, authenticated;`), fn);
    assert.ok(code.includes(`grant execute on function public.smyl_interview_intake_${fn} to authenticated;`), fn);
  }
  assert.ok(code.includes('grant execute on function public.smyl_interview_intake_voice_alert(uuid, text, text, text) to service_role;'));
  assert.doesNotMatch(code, /grant [^;]*\bto [^;]*\banon\b/i);
  assert.match(code, /smyl_has_permission\(v_tenant, 'patients\.manage'\)/);
  assert.match(code, /smyl_branch_access\(v_tenant, i\.branch_id\)/);
  assert.match(code, /add column if not exists urgent_alert jsonb/);
  assert.doesNotMatch(code, /function public\.smyl_interview_intake_voice_(start|suspend|review|confirm|finish|end)\b|function public\.smyl_interview_intake_(guard|purge)|smyl_purge_expired/);
});

test('PostgreSQL: aviso de urgencia inmediato', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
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
  assert.equal((await q(SENTINELAS['20270107110000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');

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

  await t.test('la primera urgencia fija urgent_alert y no se sobrescribe; otras alertas no lo fijan; voice_alerts sigue igual', async () => {
    const l = await ready();
    await start(l);
    assert.equal((await alert(l, 'alergia_grave', 'Penicilina')).count, 1);
    assert.equal((await row(l.id)).urgent_alert, null, 'una alerta que no es urgencia no avisa');
    const r = await alert(l, 'urgencia', '  Dolor   de pecho\n fuerte  ');
    assert.deepEqual({ ok: r.ok, count: r.count }, { ok: true, count: 2 });
    const first = (await row(l.id)).urgent_alert;
    assert.equal(first.detalle, 'Dolor de pecho fuerte');
    assert.match(first.at, /^\d{4}-\d\d-\d\dT/);
    await alert(l, 'urgencia', 'Hinchazón grande de la cara');
    const x = await row(l.id);
    assert.deepEqual(x.urgent_alert, first, 'solo se conserva la primera');
    assert.equal(x.voice_alerts.length, 3, 'las tres alertas siguen en voice_alerts');
    await rejects(alert(l, 'urgencia', 'x'.repeat(241)), /22023/);
  });

  await t.test('la lista llega a quien tiene patients.manage y alcance, con nombre, teléfono y detalle, aunque la entrevista no se haya enviado', async () => {
    const l = await ready();
    await start(l);
    await alert(l, 'urgencia', 'Sangrado que no para');
    assert.equal((await row(l.id)).status, 'in_progress');
    const items = (await urgentList(recep)).filter((i) => i.id === l.id);
    assert.equal(items.length, 1);
    const it = items[0];
    assert.equal(it.status, 'in_progress');
    assert.equal(it.nombre, 'Marisol');
    assert.equal(it.apellido, 'Quintana Prueba');
    assert.match(it.telefono, /^\+52 55 10\d\d 5555$/);
    assert.equal(it.detalle, 'Sangrado que no para');
    assert.equal(it.branch_name, 'Lomas');
    assert.equal(it.branch_id, b1);
    assert.ok(it.at);
    assert.deepEqual(Object.keys(it).sort(), ['apellido', 'at', 'branch_id', 'branch_name', 'detalle', 'id', 'nombre', 'status', 'telefono']);
  });

  await t.test('la lista y el ack rechazan sin permiso, a otra sucursal, otra clínica y anon', async () => {
    const l = await ready();
    await start(l); await alert(l, 'urgencia', 'Dolor de pecho');
    await as(noPermUser);
    await rejects(rpc('smyl_interview_intake_urgent_list', []), /42501/);
    await rejects(rpc('smyl_interview_intake_urgent_ack', [l.id]), /42501/);
    assert.ok(!(await urgentList(otherBranchUser)).some((i) => i.id === l.id), 'otra sucursal no la ve');
    await as(otherBranchUser);
    await rejects(rpc('smyl_interview_intake_urgent_ack', [l.id]), /P0002/);
    assert.ok(!(await urgentList(recepT2)).some((i) => i.id === l.id), 'otra clínica no la ve');
    await as(recepT2);
    await rejects(rpc('smyl_interview_intake_urgent_ack', [l.id]), /P0002/);
    await asAnon();
    await rejects(rpc('smyl_interview_intake_urgent_list', []), /42501|permission denied/);
    await rejects(rpc('smyl_interview_intake_urgent_ack', [l.id]), /42501|permission denied/);
    await asService();
    await rejects(rpc('smyl_interview_intake_urgent_list', []), /42501|permission denied/);
    assert.equal((await row(l.id)).urgent_ack_at, null, 'nada se marcó');
    // el navegador no puede leer ni escribir la columna directamente
    await as(recep);
    await rejects(q('select urgent_alert from smyl_interview_intakes'), /permission denied/);
  });

  await t.test('ack: la quita de la lista, guarda quién y cuándo, es idempotente y no avisa de lo que no es urgente', async () => {
    const l = await ready();
    await start(l); await alert(l, 'urgencia', 'Dolor de pecho');
    await as(recep);
    assert.deepEqual(await rpc('smyl_interview_intake_urgent_ack', [l.id]), { ok: true });
    const x = await row(l.id);
    assert.equal(x.urgent_ack_by, recep);
    assert.ok(x.urgent_ack_at);
    assert.ok(x.urgent_alert, 'el aviso queda como registro hasta que se depure');
    const when = x.urgent_ack_at.getTime();
    assert.ok(!(await urgentList(recep)).some((i) => i.id === l.id));
    await as(recep);
    assert.deepEqual(await rpc('smyl_interview_intake_urgent_ack', [l.id]), { ok: true });
    assert.equal((await row(l.id)).urgent_ack_at.getTime(), when, 'no cambia al repetir');
    // entrevista sin urgencia
    const l2 = await ready();
    await as(recep);
    assert.deepEqual(await rpc('smyl_interview_intake_urgent_ack', [l2.id]), { ok: false });
    await rejects(rpc('smyl_interview_intake_urgent_ack', [uuid()]), /P0002/);
    // el ack deja huella en la bitácora, sin datos personales
    await admin();
    const ev = (await q("select * from smyl_audit_events where entity_type = 'smyl_interview_intake_urgent_ack' and entity_id = $1", [l.id])).rows;
    assert.equal(ev.length, 1, 'una sola huella aunque se repita el ack');
    assert.equal(ev[0].actor_id, recep);
    assert.doesNotMatch(JSON.stringify(ev[0]), /Dolor|pecho/);
  });

  await t.test('una urgencia NUEVA después del ack reabre el aviso; con 20 alertas la urgencia igual avisa', async () => {
    const l = await ready();
    await start(l); await alert(l, 'urgencia', 'Dolor de pecho');
    await as(recep); await rpc('smyl_interview_intake_urgent_ack', [l.id]);
    assert.ok(!(await urgentList(recep)).some((i) => i.id === l.id));
    await alert(l, 'urgencia', 'Ahora me falta el aire');
    const x = await row(l.id);
    assert.equal(x.urgent_alert.detalle, 'Ahora me falta el aire');
    assert.equal(x.urgent_ack_at, null); assert.equal(x.urgent_ack_by, null);
    assert.ok((await urgentList(recep)).some((i) => i.id === l.id && i.detalle === 'Ahora me falta el aire'));
    // lista de alertas llena: la urgencia no se pierde
    const m = await ready();
    await start(m);
    for (let i = 0; i < 20; i++) await alert(m, 'otra', 'Dato ' + i);
    const r = await alert(m, 'urgencia', 'Sangrado que no para');
    assert.equal(r.full, true);
    assert.equal((await row(m.id)).urgent_alert.detalle, 'Sangrado que no para');
    assert.ok((await urgentList(recep)).some((i) => i.id === m.id));
  });

  await t.test('enviar o aceptar NO borra el aviso; revocar, vencer y depurar sí', async () => {
    const l = await ready();
    await start(l); await alert(l, 'urgencia', 'Dolor de pecho');
    await asService();
    const sub = await rpc('smyl_interview_intake_submit', [l.id, l.dh, { ...history, source: 'form' }]);
    assert.equal(sub.ok, true);
    const x = await row(l.id);
    assert.equal(x.status, 'submitted');
    assert.equal(x.voice_alerts, null, 'lo temporal de voz sí se borra');
    assert.ok(x.urgent_alert, 'el aviso sigue hasta que la clínica lo atienda');
    const it = (await urgentList(recep)).find((i) => i.id === l.id);
    assert.ok(it); assert.equal(it.status, 'submitted');
    // revocar
    const l2 = await ready();
    await start(l2); await alert(l2, 'urgencia', 'Dolor de pecho');
    await as(recep); await rpc('smyl_interview_intake_revoke', [l2.id]);
    const y = await row(l2.id);
    assert.equal(y.status, 'revoked'); assert.equal(y.urgent_alert, null); assert.equal(y.urgent_ack_at, null);
    // vencer + depurar
    const l3 = await ready();
    await start(l3); await alert(l3, 'urgencia', 'Dolor de pecho');
    await admin();
    await q("update smyl_interview_intakes set expires_at = clock_timestamp() - interval '1 minute' where id = $1", [l3.id]);
    assert.ok((await urgentList(recep)).some((i) => i.id === l3.id), 'vencido pero sin depurar: la clínica aún la ve');
    await asService();
    await rpc('smyl_purge_expired_interview_intakes', [250]);
    const z = await row(l3.id);
    assert.equal(z.status, 'expired'); assert.ok(z.purged_at); assert.equal(z.urgent_alert, null);
    assert.ok(!(await urgentList(recep)).some((i) => i.id === l3.id));
    // depurar una enviada y atendida
    await admin();
    await q("update smyl_interview_intakes set retention_expires_at = clock_timestamp() - interval '1 minute' where id = $1", [l.id]);
    await asService();
    await rpc('smyl_purge_expired_interview_intakes', [250]);
    const w = await row(l.id);
    assert.ok(w.purged_at); assert.equal(w.urgent_alert, null);
  });

  await t.test('la lista trae como máximo 20, la más reciente primero', async () => {
    await admin();
    await q("update smyl_interview_intakes set urgent_ack_at = now() where urgent_alert is not null and urgent_ack_at is null");
    const ids = [];
    for (let i = 0; i < 22; i++) { const l = await ready(); await start(l); await alert(l, 'urgencia', 'Caso ' + i); ids.push(l.id); }
    const list = await urgentList(recep);
    assert.equal(list.length, 20);
    assert.equal(list[0].detalle, 'Caso 21');
  });
});
