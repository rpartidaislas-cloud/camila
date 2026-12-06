// Entrevista inicial: con MILA los datos de contacto se piden POR VOZ (migración 20270115100000) contra Postgres real en memoria (PGlite).
// voice_start y tts_check ya no exigen contacto (sí aviso de privacidad y consentimiento de voz); cierre, revisión, envío y submit SIGUEN exigiéndolo;
// «Sin terminar» y métricas tienen el paso nuevo «datos_voz»; una urgencia sin datos se guarda y se lista sin nombre ni teléfono; permisos intactos.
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
  '20270113100000_smyl_interview_intake_voice_profile', '20270114100000_smyl_interview_intake_metrics'].map((n) => read(`supabase/migrations/${n}.sql`));
const migration = read('supabase/migrations/20270115100000_smyl_interview_intake_voice_datos.sql');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const LINK = 900, DAILY = 86400;

test('contrato de código: aditiva, sin borrar datos, search_path fijo, grants iguales a los originales', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdrop\s+table\b|\btruncate\b|\bdrop\s+column\b|\bdelete\s+from\b|\bdrop\s+function\b|\balter\s+table\b|\binsert\s+into\b/i);
  assert.match(code, /^\s*begin;/m);
  assert.match(code, /commit;\s*$/);
  assert.equal((code.match(/create or replace function/g) || []).length, 5);
  assert.equal((code.match(/set search_path = pg_catalog, public/g) || []).length, 5, 'todas fijan search_path');
  assert.equal((code.match(/security definer/g) || []).length, 5);
  for (const g of ['voice_start(uuid, text, integer, integer, boolean)', 'voice_tts_check(uuid, text, integer)', 'voice_profile(uuid, text)']) {
    assert.ok(code.includes(`revoke all on function public.smyl_interview_intake_${g} from public, anon, authenticated;`), g);
    assert.ok(code.includes(`grant execute on function public.smyl_interview_intake_${g} to service_role;`), g);
  }
  for (const g of ['unfinished_list()', 'metrics(integer)']) {
    assert.ok(code.includes(`revoke all on function public.smyl_interview_intake_${g} from public, anon, authenticated;`), g);
    assert.ok(code.includes(`grant execute on function public.smyl_interview_intake_${g} to authenticated;`), g);
  }
  assert.doesNotMatch(code, /grant [^;]*\bto [^;]*\banon\b/i);
  // lo que NO cambia: el cierre/revisión/envío siguen exigiendo contacto (están en otras migraciones y esta no las reemplaza)
  assert.doesNotMatch(code, /create or replace function public\.smyl_interview_intake_(voice_finish|voice_review|voice_confirm|submit)\b/);
  // voice_start ya no pide contacto, pero sí aviso y consentimiento de voz
  const start = code.slice(code.indexOf('smyl_interview_intake_voice_start('), code.indexOf('smyl_interview_intake_voice_tts_check('));
  assert.doesNotMatch(start, /v\.contact is null/);
  assert.match(start, /if v\.privacy_consent_at is null or coalesce\(v\.voice->>'consent_at', ''\) = '' then/);
});

test('PostgreSQL: datos de contacto por voz', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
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
  assert.equal((await q(SENTINELAS['20270115100000'].sentinel)).rows[0].ok, false, 'antes de aplicarla el centinela dice que no');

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

  // ANTES de aplicar: sin contacto la conversación no abre (comportamiento anterior)
  const antes = await ready();
  assert.equal((await start(antes)).reason, 'consent_required', 'antes de la migración exige contacto');

  await admin();
  await exec(migration);
  await exec(migration); // idempotente
  assert.equal((await q(SENTINELAS['20270115100000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');

  await t.test('voice_start: sin contacto abre si hay aviso y consentimiento de voz; first_name es null', async () => {
    const l = antes; // el mismo enlace de antes
    const s = await start(l);
    assert.equal(s.ok, true);
    assert.equal(s.first_name, null);
    assert.equal(s.tenant_id, T);
    assert.ok(s.started_at && s.remaining_seconds > 0);
    assert.equal((await row(l.id)).contact, null, 'abrir la conversación no inventa contacto');
  });

  await t.test('voice_start: sin aviso de privacidad o sin consentimiento de voz sigue rechazando', async () => {
    const sinAviso = await ready({ privacy: false });
    assert.equal((await start(sinAviso)).reason, 'consent_required');
    const sinVoz = await ready({ voiceConsent: false });
    assert.equal((await start(sinVoz)).reason, 'consent_required');
    const ninguno = await ready({ privacy: false, voiceConsent: false });
    assert.equal((await start(ninguno)).reason, 'consent_required');
    assert.equal((await row(sinVoz.id)).voice?.started_at, undefined, 'no se abrió nada');
  });

  await t.test('voice_start con contacto: igual que antes (first_name, retomar con texto y alertas)', async () => {
    const l = await ready({ contact: true });
    const s = await start(l);
    assert.equal(s.ok, true); assert.equal(s.first_name, 'Marisol');
    await asService();
    await rpc('smyl_interview_intake_voice_turn', [l.id, l.dh, 'Paciente', 'Me duele una muela']);
    const again = await start(l); // otra conversación abierta: no se abre una segunda
    assert.equal(again.reason, 'voice_open');
    const r = await start(l, true);
    assert.equal(r.ok, true); assert.match(r.resume_transcript, /Me duele una muela/);
    assert.equal(r.suspended.tenant_id, T);
  });

  await t.test('retomar sin contacto: conserva lo dicho (incluidos los datos dictados) y sigue sin contacto', async () => {
    const l = await ready();
    await start(l);
    await asService();
    await rpc('smyl_interview_intake_voice_turn', [l.id, l.dh, 'Paciente', 'Me llamo Ana López']);
    const r = await start(l, true);
    assert.equal(r.ok, true); assert.equal(r.first_name, null); assert.match(r.resume_transcript, /Ana López/);
  });

  await t.test('tts_check: sin contacto responde ok con conversación abierta, voz y proveedor elevenlabs; sin aviso, no', async () => {
    const l = await ready();
    await start(l);
    await asService();
    await rpc('smyl_interview_intake_voice_provider', [l.id, l.dh, 'elevenlabs']);
    const c = await rpc('smyl_interview_intake_voice_tts_check', [l.id, l.dh, LINK]);
    assert.deepEqual([c.ok, c.tenant_id], [true, T]);
    await admin(); await q('update smyl_interview_intakes set privacy_consent_at = null where id = $1', [l.id]); await asService();
    assert.equal((await rpc('smyl_interview_intake_voice_tts_check', [l.id, l.dh, LINK])).reason, 'tts_not_active', 'sin aviso de privacidad no hay voz');
    const sinVoz = await ready();
    await asService();
    assert.equal((await rpc('smyl_interview_intake_voice_tts_check', [sinVoz.id, sinVoz.dh, LINK])).reason, 'tts_not_active', 'sin conversación abierta no hay voz');
  });

  await t.test('turnos y alertas sin contacto se guardan igual', async () => {
    const l = await ready();
    await start(l);
    await asService();
    assert.equal((await rpc('smyl_interview_intake_voice_turn', [l.id, l.dh, 'MILA', '¿Cómo se llama?'])).ok, true);
    assert.equal((await rpc('smyl_interview_intake_voice_alert', [l.id, l.dh, 'alergia_grave', 'Penicilina'])).ok, true);
    const r = await row(l.id);
    assert.match(r.voice_transcript, /¿Cómo se llama\?/); assert.equal(r.voice_alerts.length, 1);
  });

  await t.test('sin contacto NO se puede cerrar con respuestas, revisar, confirmar ni enviar el formulario; con contacto sí', async () => {
    const l = await ready();
    await start(l);
    await asService();
    await rpc('smyl_interview_intake_voice_turn', [l.id, l.dh, 'Paciente', 'Soy alérgica a la penicilina desde hace muchos años, también tomo warfarina']);
    const e = await end(l);
    assert.equal(e.ok, true);
    await asService();
    await rejects(rpc('smyl_interview_intake_voice_finish', [l.id, l.dh, history]), /23514|Faltan tus datos/);
    await rejects(rpc('smyl_interview_intake_voice_review', [l.id, l.dh, history]), /23514|Faltan tus datos/);
    let r = await row(l.id);
    assert.equal(r.status, 'in_progress'); assert.equal(r.answers, null); assert.equal(r.voice_review, null, 'nada llegó a la clínica');
    // confirmar un borrador sin contacto (preparado a mano) también se rechaza
    await admin(); await q("update smyl_interview_intakes set voice_review = $2::jsonb where id = $1", [l.id, JSON.stringify(history)]); await asService();
    await rejects(rpc('smyl_interview_intake_voice_confirm', [l.id, l.dh, '']), /23514|Faltan tus datos/);
    await rejects(rpc('smyl_interview_intake_submit', [l.id, l.dh, history]), /23514|Faltan tus datos/);
    r = await row(l.id); assert.equal(r.status, 'in_progress');
    // con el contacto confirmado, el mismo enlace puede enviar
    await rpc('smyl_interview_intake_contact', [l.id, l.dh, contacto]);
    assert.equal((await rpc('smyl_interview_intake_voice_confirm', [l.id, l.dh, 'ok'])).submitted, true);
    assert.equal((await row(l.id)).status, 'submitted');
  });

  await t.test('voice_profile: has_contact false sin contacto y true con contacto; mismo sexo y edad que antes', async () => {
    const l = await ready();
    await asService();
    let p = await rpc('smyl_interview_intake_voice_profile', [l.id, l.dh]);
    assert.deepEqual([p.ok, p.has_contact, p.sexo, p.edad], [true, false, null, null]);
    await rpc('smyl_interview_intake_contact', [l.id, l.dh, contacto]);
    p = await rpc('smyl_interview_intake_voice_profile', [l.id, l.dh]);
    assert.deepEqual([p.ok, p.has_contact, p.sexo], [true, true, 'femenino']);
    assert.ok(Number.isInteger(p.edad) && p.edad >= 37);
    assert.deepEqual(Object.keys(p).sort(), ['edad', 'has_contact', 'ok', 'sexo'], 'no devuelve la fecha ni otros datos');
    assert.equal((await rpc('smyl_interview_intake_voice_profile', [l.id, sha('otro')])).ok, false);
    for (const who of [asAnon, () => as(recep)]) { await who(); await rejects(rpc('smyl_interview_intake_voice_profile', [l.id, l.dh]), /permission denied|42501/); }
  });

  await t.test('un cierre sin interpretación (history nulo) sin contacto no envía nada y deja el enlace abierto', async () => {
    const l = await ready();
    await start(l);
    await end(l);
    await asService();
    const f = await rpc('smyl_interview_intake_voice_finish', [l.id, l.dh, null]);
    assert.deepEqual([f.ok, f.submitted], [true, false]);
    assert.equal((await row(l.id)).status, 'in_progress');
  });

  await t.test('urgencia sin datos: se guarda y la lista de urgencias la muestra sin nombre ni teléfono', async () => {
    const l = await ready();
    await start(l);
    await asService();
    assert.equal((await rpc('smyl_interview_intake_voice_alert', [l.id, l.dh, 'urgencia', 'Dolor en el pecho'])).ok, true);
    await as(recep);
    const lista = await rpc('smyl_interview_intake_urgent_list', []);
    const it = lista.find((x) => x.id === l.id);
    assert.ok(it, 'la urgencia aparece');
    assert.equal(it.nombre, null); assert.equal(it.apellido, null); assert.equal(it.telefono, null);
    assert.equal(it.detalle, 'Dolor en el pecho'); assert.equal(it.branch_name, 'Lomas');
  });

  const unf = async (user) => { await as(user); return rpc('smyl_interview_intake_unfinished_list', []); };
  const metrics = async (user, d = 30) => { await as(user); return rpc('smyl_interview_intake_metrics', [d]); };

  await t.test('«Sin terminar»: datos_voz = conversación empezada sin contacto; datos = sin contacto ni conversación; voz = con contacto', async () => {
    const aviso = await ready({ privacy: false, voiceConsent: false });
    const datos = await ready({ voiceConsent: false });                 // aviso dado, sin contacto, sin voz empezada
    const choseVoice = await ready();                                    // consentió voz pero aún no empezó
    const conv = await ready(); await start(conv);                       // conversación empezada, sin contacto
    const corta = await ready(); await start(corta); await asService(); await rpc('smyl_interview_intake_voice_suspend', [corta.id, corta.dh, LINK, null]); // cortada, sin contacto
    const conContacto = await ready({ contact: true }); await start(conContacto);
    const step = (list, l) => list.find((x) => x.id === l.id)?.step;
    const list = await unf(recep);
    assert.equal(step(list, aviso), 'aviso');
    assert.equal(step(list, datos), 'datos');
    assert.equal(step(list, choseVoice), 'datos');
    assert.equal(step(list, conv), 'datos_voz');
    assert.equal(step(list, corta), 'datos_voz', 'una conversación cortada sin datos sigue pendiente de datos');
    assert.equal(step(list, conContacto), 'voz');
    const it = list.find((x) => x.id === conv.id);
    assert.equal(it.followup_ok, false); assert.equal(it.nombre, null); assert.equal(it.telefono, null, 'sin datos personales');
    // al confirmar los datos pasa al paso de siempre
    await asService(); await rpc('smyl_interview_intake_contact', [conv.id, conv.dh, contacto]);
    assert.equal(step(await unf(recep), conv), 'voz');
  });

  await t.test('métricas: «stopped» trae datos_voz y los demás pasos como siempre', async () => {
    const m = await metrics(recep);
    assert.deepEqual(Object.keys(m.stopped).sort(), ['aviso', 'cortada', 'datos', 'datos_voz', 'preguntas', 'resumen', 'voz']);
    assert.ok(m.stopped.datos_voz >= 1); assert.ok(m.stopped.datos >= 1); assert.ok(m.stopped.voz >= 1);
    const lista = await unf(recep);
    for (const k of ['aviso', 'datos', 'datos_voz', 'voz', 'cortada', 'resumen', 'preguntas']) assert.equal(m.stopped[k], lista.filter((x) => x.step === k).length, k);
    assert.doesNotMatch(JSON.stringify(m), /Marisol|ejemplo\.mx|8765/, 'solo conteos');
  });

  await t.test('permisos: voice_start y tts_check solo service_role; «Sin terminar» y métricas exigen sesión y permiso', async () => {
    const l = await ready();
    for (const who of [asAnon, () => as(recep)]) {
      await who(); await rejects(rpc('smyl_interview_intake_voice_start', [l.id, l.dh, LINK, DAILY, false]), /permission denied|42501/);
      await who(); await rejects(rpc('smyl_interview_intake_voice_tts_check', [l.id, l.dh, LINK]), /permission denied|42501/);
    }
    await asAnon(); await rejects(q('select smyl_interview_intake_unfinished_list()'), /permission denied|42501/);
    await asAnon(); await rejects(q('select smyl_interview_intake_metrics(30)'), /permission denied|42501/);
    await asService(); await rejects(q('select smyl_interview_intake_unfinished_list()'), /permission denied|42501/);
    await asService(); await rejects(q('select smyl_interview_intake_metrics(30)'), /permission denied|42501/);
    await as(noPerm); await rejects(q('select smyl_interview_intake_unfinished_list()'), /42501/);
    await as(noPerm); await rejects(q('select smyl_interview_intake_metrics(30)'), /42501/);
    // la guardia sigue siendo id + dispositivo: otro dispositivo no abre la conversación
    await asService();
    assert.notEqual((await rpc('smyl_interview_intake_voice_start', [l.id, sha('otro'), LINK, DAILY, false])).ok, true);
  });
});
