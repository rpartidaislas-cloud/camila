// Entrevista inicial: una URGENCIA sin atender ya no se pierde (migración 20270116100000) contra Postgres real en memoria (PGlite).
// Revocar, descartar y borrar la copia temporal se rechazan (55000) hasta «Ya la contactamos»; abrir un enlace vencido y la depuración
// conservan el aviso y el contacto; tras atenderla todo se limpia como antes. Sin urgencia, nada cambia.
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
  '20270113100000_smyl_interview_intake_voice_profile', '20270114100000_smyl_interview_intake_metrics', '20270115100000_smyl_interview_intake_voice_datos'].map((n) => read(`supabase/migrations/${n}.sql`));
const migration = read('supabase/migrations/20270116100000_smyl_interview_intake_urgent_keep.sql');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const LINK = 900, DAILY = 86400;
const FNS = ['smyl_interview_intake_voice_wipe', 'smyl_interview_intake_revoke', 'smyl_interview_intake_reject', 'smyl_interview_intake_release', 'smyl_interview_intake_pair', 'smyl_purge_expired_interview_intakes'];
const ORIG = {
  smyl_interview_intake_voice_wipe: '20270107110000_smyl_interview_intake_urgent', smyl_interview_intake_revoke: '20270102110000_smyl_interview_intakes',
  smyl_interview_intake_reject: '20270103100000_smyl_interview_intake_review', smyl_interview_intake_release: '20270103100000_smyl_interview_intake_review',
  smyl_interview_intake_pair: '20270104100000_smyl_interview_intake_voice', smyl_purge_expired_interview_intakes: '20270106100000_smyl_interview_intake_voice_review',
};
const body = (sql, name) => { const i = sql.indexOf(`create or replace function public.${name}(`); return sql.slice(i, sql.indexOf('$$;', sql.indexOf('as $$', i)) + 3); };

test('contrato de código: aditiva, 6 copias fieles (solo cambia lo marcado), grants iguales a los originales', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdrop\s+table\b|\btruncate\b|\bdrop\s+column\b|\bdelete\s+from\b|\bdrop\s+function\b|\balter\s+table\b|\binsert\s+into\b|\bdrop\s+trigger\b/i);
  assert.match(code, /^\s*begin;/m);
  assert.match(code, /commit;\s*$/);
  assert.equal((code.match(/create or replace function/g) || []).length, 6);
  assert.equal((code.match(/set search_path = pg_catalog, public/g) || []).length, 6);
  for (const name of FNS) {
    const orig = body(read(`supabase/migrations/${ORIG[name]}.sql`), name).split('\n');
    const now = body(migration, name).split('\n');
    const removed = orig.filter((l) => !now.includes(l));
    // Solo se reemplaza la condición del disparador; todo lo demás de la definición original sigue igual.
    if (name === 'smyl_interview_intake_voice_wipe') assert.deepEqual(removed, ["  if new.purged_at is not null or new.status in ('rejected','revoked','expired') then"]);
    else assert.deepEqual(removed, [], name + ': no quita líneas de la definición original');
    assert.match(body(migration, name), /smyl:urgencia-se-conserva/, name);
  }
  for (const g of ['revoke(uuid)', 'reject(uuid)', 'release(uuid)']) {
    assert.ok(code.includes(`revoke all on function public.smyl_interview_intake_${g} from public, anon;`), g);
    assert.ok(code.includes(`grant execute on function public.smyl_interview_intake_${g} to authenticated;`), g);
  }
  assert.ok(code.includes('revoke all on function public.smyl_interview_intake_pair(text, text) from public, anon, authenticated;'));
  assert.ok(code.includes('grant execute on function public.smyl_interview_intake_pair(text, text) to service_role;'));
  assert.ok(code.includes('revoke all on function public.smyl_purge_expired_interview_intakes(integer) from public, anon, authenticated;'));
  assert.ok(code.includes('grant execute on function public.smyl_purge_expired_interview_intakes(integer) to service_role;'));
  assert.ok(code.includes('revoke all on function public.smyl_interview_intake_voice_wipe() from public, anon, authenticated;'));
  assert.doesNotMatch(code, /grant [^;]*\bto [^;]*\banon\b/i);
});

test('PostgreSQL: una urgencia sin atender se conserva', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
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
  assert.equal((await q(SENTINELAS['20270116100000'].sentinel)).rows[0].ok, false, 'antes de aplicarla el centinela dice que no');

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
  const contacto = { nombre: 'Marisol', apellido: 'Quintana Prueba', telefono: '+52 55 8765 4321', email: 'marisol.q@ejemplo.mx', fecha_nacimiento: '1988-03-09', genero: 'femenino' };
  const history = { document: { alerts: ['Toma anticoagulante'] }, evidence: [], needs_review: [], follow_ups: [], coverage: { alerts: 'yes' }, updated_at: new Date().toISOString() };
  let n = 0;
  const ready = async ({ contact = false, privacy = true, voiceConsent = true } = {}) => {
    n += 1;
    const token = secret(), device = secret();
    await as(recep);
    const made = await rpc('smyl_interview_intake_create', [null, sha(token)]);
    await asService();
    await rpc('smyl_interview_intake_pair', [sha(token), sha(device)]);
    const dh = sha(device);
    if (contact) await rpc('smyl_interview_intake_contact', [made.id, dh, { ...contacto, telefono: `+52 55 ${String(1000 + n).padStart(4, '0')} 5555`, email: `p${n}@ejemplo.mx` }]);
    if (privacy) await rpc('smyl_interview_intake_consent', [made.id, dh, 'smyl-integral-2026-11-v3', sha('aviso')]);
    if (voiceConsent) await rpc('smyl_interview_intake_voice_consent', [made.id, dh, 'smyl-intake-voz-2026-12-v3']);
    return { id: made.id, dh };
  };
  const row = async (id) => { await admin(); return (await q('select * from smyl_interview_intakes where id=$1', [id])).rows[0]; };
  const start = async (l, resume = false) => { await asService(); return rpc('smyl_interview_intake_voice_start', [l.id, l.dh, LINK, DAILY, resume]); };
  const end = async (l) => { await asService(); return rpc('smyl_interview_intake_voice_end', [l.id, l.dh, LINK]); };

  const alert = async (l, tipo, det) => { await asService(); return rpc('smyl_interview_intake_voice_alert', [l.id, l.dh, tipo, det]); };
  const urgentList = async (user) => { await as(user); return rpc('smyl_interview_intake_urgent_list', []); };
  const ack = async (l) => { await as(recep); return rpc('smyl_interview_intake_urgent_ack', [l.id]); };
  const purge = async () => { await asService(); return (await q('select * from smyl_purge_expired_interview_intakes(250)')).rows[0]; };
  const vencer = async (l) => { await admin(); await q("update smyl_interview_intakes set expires_at = now() - interval '1 minute' where id = $1", [l.id]); };
  const conUrgencia = async (opts) => { const l = await ready({ contact: true, ...opts }); await start(l); await alert(l, 'urgencia', 'Dolor fuerte en el pecho'); return l; };
  const URG = /55000|urgencia sin atender/;

  // ANTES de aplicar: revocar borra el aviso sin avisar (el problema que se corrige)
  const antes = await conUrgencia();
  await as(recep); await rpc('smyl_interview_intake_revoke', [antes.id]);
  assert.equal((await row(antes.id)).urgent_alert, null, 'antes de la migración revocar borraba la urgencia');

  await admin();
  await exec(migration);
  await exec(migration); // idempotente
  assert.equal((await q(SENTINELAS['20270116100000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');

  await t.test('revocar con urgencia sin atender se rechaza y no borra nada; tras «Ya la contactamos» se revoca como siempre', async () => {
    const l = await conUrgencia();
    await as(recep); await rejects(rpc('smyl_interview_intake_revoke', [l.id]), URG);
    let r = await row(l.id);
    assert.equal(r.status, 'in_progress'); assert.ok(r.contact); assert.ok(r.urgent_alert); assert.equal(r.purged_at, null);
    assert.ok((await urgentList(recep)).some((i) => i.id === l.id && i.telefono));
    assert.equal((await ack(l)).ok, true);
    await as(recep); assert.equal((await rpc('smyl_interview_intake_revoke', [l.id])).ok, true);
    r = await row(l.id);
    assert.equal(r.status, 'revoked'); assert.equal(r.contact, null); assert.equal(r.urgent_alert, null); assert.ok(r.purged_at);
  });

  await t.test('revocar un enlace vencido con urgencia sin atender también se rechaza', async () => {
    const l = await conUrgencia();
    await vencer(l); await admin(); await q("update smyl_interview_intakes set status = 'expired' where id = $1", [l.id]);
    assert.ok((await row(l.id)).urgent_alert, 'vencer no borra un aviso sin atender');
    await as(recep); await rejects(rpc('smyl_interview_intake_revoke', [l.id]), URG);
    assert.ok((await row(l.id)).contact);
  });

  await t.test('descartar una entrevista enviada con urgencia sin atender se rechaza; tras atenderla se descarta', async () => {
    const l = await conUrgencia();
    await asService(); assert.equal((await rpc('smyl_interview_intake_submit', [l.id, l.dh, { ...history, source: 'form' }])).ok, true);
    await as(recep); await rejects(rpc('smyl_interview_intake_reject', [l.id]), URG);
    let r = await row(l.id); assert.equal(r.status, 'submitted'); assert.ok(r.contact); assert.ok(r.urgent_alert);
    await ack(l);
    await as(recep); assert.equal((await rpc('smyl_interview_intake_reject', [l.id])).ok, true);
    r = await row(l.id); assert.equal(r.status, 'rejected'); assert.equal(r.contact, null); assert.equal(r.urgent_alert, null);
  });

  await t.test('borrar la copia temporal (release) de una aceptada con urgencia sin atender se rechaza; tras atenderla se borra', async () => {
    const l = await conUrgencia();
    await asService(); await rpc('smyl_interview_intake_submit', [l.id, l.dh, { ...history, source: 'form' }]);
    await admin(); await q("update smyl_interview_intakes set status = 'accepted' where id = $1", [l.id]);
    await as(recep); await rejects(rpc('smyl_interview_intake_release', [l.id]), URG);
    assert.equal((await row(l.id)).purged_at, null);
    await ack(l);
    await as(recep); assert.equal((await rpc('smyl_interview_intake_release', [l.id])).ok, true);
    const r = await row(l.id); assert.ok(r.purged_at); assert.equal(r.contact, null);
  });

  await t.test('abrir un enlace vencido con urgencia sin atender: queda vencido y sin dispositivo, pero conserva contacto y aviso', async () => {
    const token = secret(), device = secret();
    await as(recep); const made = await rpc('smyl_interview_intake_create', [null, sha(token)]);
    await asService(); await rpc('smyl_interview_intake_pair', [sha(token), sha(device)]);
    const l = { id: made.id, dh: sha(device) };
    await rpc('smyl_interview_intake_contact', [l.id, l.dh, { ...contacto, telefono: '+52 55 4444 3333', email: 'venc@ejemplo.mx' }]);
    await rpc('smyl_interview_intake_consent', [l.id, l.dh, 'smyl-integral-2026-11-v3', sha('aviso')]);
    await rpc('smyl_interview_intake_voice_consent', [l.id, l.dh, 'smyl-intake-voz-2026-12-v3']);
    await start(l); await alert(l, 'urgencia', 'Hinchazón grande de la cara');
    await vencer(l);
    await asService(); assert.equal((await rpc('smyl_interview_intake_pair', [sha(token), sha(secret())])).ok, false, 'el enlace vencido no abre');
    let r = await row(l.id);
    assert.equal(r.status, 'expired'); assert.equal(r.device_hash, null); assert.equal(r.purged_at, null);
    assert.equal(r.contact.telefono, '+52 55 4444 3333'); assert.ok(r.urgent_alert);
    const it = (await urgentList(recep)).find((i) => i.id === l.id);
    assert.ok(it); assert.equal(it.status, 'expired'); assert.equal(it.telefono, '+52 55 4444 3333');
    // abrirlo otra vez no cambia nada
    await asService(); assert.equal((await rpc('smyl_interview_intake_pair', [sha(token), sha(secret())])).ok, false);
    assert.ok((await row(l.id)).contact);
    // la depuración la respeta mientras no se atienda; después de «Ya la contactamos» la borra
    await purge();
    assert.ok((await row(l.id)).contact, 'la depuración no borra una urgencia sin atender');
    await ack(l);
    r = await row(l.id); assert.equal(r.urgent_alert, null, 'al atenderla en un enlace vencido se limpia el aviso');
    await purge();
    r = await row(l.id); assert.ok(r.purged_at); assert.equal(r.contact, null);
  });

  await t.test('la depuración no toca un enlace vencido sin abrir con urgencia sin atender; sí a los demás', async () => {
    const u = await conUrgencia(); const s = await ready({ contact: true });
    await vencer(u); await vencer(s);
    await purge();
    const ru = await row(u.id), rs = await row(s.id);
    assert.equal(ru.purged_at, null); assert.ok(ru.contact); assert.ok(ru.urgent_alert); assert.equal(ru.voice_transcript, null, 'lo temporal de voz sí se borra');
    assert.ok(rs.purged_at); assert.equal(rs.contact, null); assert.equal(rs.status, 'expired');
    assert.ok((await urgentList(recep)).some((i) => i.id === u.id && i.status === 'expired'));
  });

  await t.test('sin urgencia (o con otras alertas) nada cambia: revocar, descartar y vencer borran como antes', async () => {
    const a = await ready({ contact: true }); await start(a); await alert(a, 'alergia_grave', 'Penicilina');
    await as(recep); assert.equal((await rpc('smyl_interview_intake_revoke', [a.id])).ok, true);
    assert.equal((await row(a.id)).contact, null);
    const b = await ready({ contact: true });
    await asService(); await rpc('smyl_interview_intake_submit', [b.id, b.dh, { ...history, source: 'form' }]);
    await as(recep); assert.equal((await rpc('smyl_interview_intake_reject', [b.id])).ok, true);
    const token = secret(), device = secret();
    await as(recep); const made = await rpc('smyl_interview_intake_create', [null, sha(token)]);
    await asService(); await rpc('smyl_interview_intake_pair', [sha(token), sha(device)]);
    await rpc('smyl_interview_intake_contact', [made.id, sha(device), { ...contacto, telefono: '+52 55 2222 1111', email: 'sin@ejemplo.mx' }]);
    await vencer({ id: made.id });
    await asService(); await rpc('smyl_interview_intake_pair', [sha(token), sha(secret())]);
    const r = await row(made.id); assert.equal(r.status, 'expired'); assert.equal(r.contact, null); assert.ok(r.purged_at);
  });

  await t.test('una urgencia ya atendida no bloquea; una nueva después del aviso vuelve a bloquear', async () => {
    const l = await conUrgencia();
    await ack(l);
    await alert(l, 'urgencia', 'Sangrado que no para');
    await as(recep); await rejects(rpc('smyl_interview_intake_revoke', [l.id]), URG);
  });

  await t.test('permisos y alcance sin cambios', async () => {
    const l = await conUrgencia();
    for (const name of ['smyl_interview_intake_revoke', 'smyl_interview_intake_reject', 'smyl_interview_intake_release']) {
      await asAnon(); await rejects(rpc(name, [l.id]), /permission denied|42501/);
      await as(noPerm); await rejects(rpc(name, [l.id]), /42501/);
    }
    await as(recep); await rejects(q('select * from smyl_purge_expired_interview_intakes(10)'), /permission denied|42501/);
    await as(recep); await rejects(rpc('smyl_interview_intake_pair', [sha('x'), sha('y')]), /permission denied|42501/);
  });
});
