// Entrevista inicial: «Sin terminar» anota cuándo se abrió el recordatorio por WhatsApp (migración 20270118100000), contra PGlite.
// La clínica (patients.manage + alcance de sucursal) anota fecha, quién y cuántas veces; la lista lo devuelve solo de quien autorizó el seguimiento.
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
  '20270113100000_smyl_interview_intake_voice_profile', '20270114100000_smyl_interview_intake_metrics', '20270115100000_smyl_interview_intake_voice_datos', '20270116100000_smyl_interview_intake_urgent_keep', '20270117100000_smyl_interview_intake_voice_exempt'].map((n) => read(`supabase/migrations/${n}.sql`));
const migration = read('supabase/migrations/20270118100000_smyl_interview_intake_followup_reminded.sql');
const prev = read('supabase/migrations/20270115100000_smyl_interview_intake_voice_datos.sql');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const fnBody = (sql, name) => { const a = sql.indexOf(`create or replace function public.${name}(`); return sql.slice(a, sql.indexOf('$$;', a) + 3); };

test('contrato de código: aditiva, sin borrar datos, permisos de clínica y copia fiel de la lista', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdrop\b|\btruncate\b|\bdelete\s+from\b/i);
  assert.match(code, /^\s*begin;/m); assert.match(code, /commit;\s*$/);
  assert.equal((code.match(/create or replace function/g) || []).length, 2);
  assert.equal((code.match(/set search_path = pg_catalog, public/g) || []).length, 2);
  for (const fn of ['followup_reminded(uuid)', 'unfinished_list()']) {
    assert.ok(code.includes(`revoke all on function public.smyl_interview_intake_${fn} from public, anon, authenticated;`), fn);
    assert.ok(code.includes(`grant execute on function public.smyl_interview_intake_${fn} to authenticated;`), fn);
  }
  assert.doesNotMatch(code, /grant [^;]*\bto [^;]*\b(anon|service_role)\b/i);
  assert.match(code, /smyl_has_permission\(v_tenant, 'patients\.manage'\)/);
  assert.match(code, /smyl_branch_access\(v_tenant, v\.branch_id\)/);
  // La lista es la de 20270115100000 más las dos claves nuevas (y la columna que las alimenta); nada más cambia.
  const quitar = (s) => s.replace(/\n\s*-- smyl:recordatorio-whatsapp[^\n]*/, '')
    .replace(/\n\s*'followup_reminded_at'[^\n]*/, '').replace(/\n\s*'followup_reminders'[^\n]*/, '')
    .replace(/\n\s*i\.followup_reminded_at, coalesce\(i\.followup_reminders, 0\) as followup_reminders,/, '');
  assert.equal(quitar(fnBody(migration, 'smyl_interview_intake_unfinished_list')), fnBody(prev, 'smyl_interview_intake_unfinished_list'));
  assert.doesNotMatch(fnBody(migration, 'smyl_interview_intake_followup_reminded'), /telefono|nombre|'email'|answers|voice_transcript/, 'la huella no guarda datos personales');
});

test('PostgreSQL: recordatorio anotado', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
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
  assert.equal((await q(SENTINELAS['20270118100000'].sentinel)).rows[0].ok, false, 'antes de aplicarla el centinela dice que no');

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

  // Lista antes de la migración, para comparar que la copia no cambia nada más.
  const antes = await ready(), sinPermiso = await ready({ followup: false });
  const listaAntes = await list();

  await admin();
  await exec(migration);
  await exec(migration); // idempotente
  assert.equal((await q(SENTINELAS['20270118100000'].sentinel)).rows[0].ok, true);

  await t.test('la lista es la misma de antes más followup_reminded_at y followup_reminders', async () => {
    const despues = await list();
    assert.equal(despues.length, listaAntes.length);
    for (const it of despues) {
      const { followup_reminded_at, followup_reminders, ...resto } = it;
      assert.deepEqual(resto, listaAntes.find((x) => x.id === it.id));
      assert.equal(followup_reminded_at, null); assert.equal(followup_reminders, 0);
    }
  });

  await t.test('anota fecha, quién y contador; deja huella sin datos personales; la lista lo muestra', async () => {
    const upd = (await row(antes.id)).updated_at.getTime();
    const r1 = await remind(antes);
    assert.equal(r1.ok, true); assert.equal(r1.reminders, 1); assert.ok(r1.reminded_at);
    const x = await row(antes.id);
    assert.equal(x.followup_reminded_by, recep); assert.equal(x.followup_reminders, 1); assert.ok(x.followup_reminded_at);
    assert.equal(x.followup_done_at, null, 'recordar no es «Ya la contactamos»');
    assert.equal(x.updated_at.getTime(), upd, 'no cambia «Última actividad»');
    const it = (await list()).find((i) => i.id === antes.id);
    assert.ok(it.followup_reminded_at); assert.equal(it.followup_reminders, 1);
    const r2 = await remind(antes);
    assert.equal(r2.reminders, 2);
    const ev = await audits(antes.id);
    assert.equal(ev.length, 2); assert.equal(ev[0].actor_id, recep);
    assert.doesNotMatch(JSON.stringify(ev), /Marisol|5555|ejemplo\.mx/);
  });

  await t.test('sin seguimiento autorizado, sin datos, vencida o revocada: no_followup y nada cambia', async () => {
    assert.deepEqual(await remind(sinPermiso), { ok: false, reason: 'no_followup' });
    const sinDatos = await ready({ contact: false });
    assert.deepEqual(await remind(sinDatos), { ok: false, reason: 'no_followup' });
    const vencida = await ready();
    await admin(); await q("update smyl_interview_intakes set expires_at = now() - interval '1 minute' where id = $1", [vencida.id]);
    assert.deepEqual(await remind(vencida), { ok: false, reason: 'no_followup' });
    const revocada = await ready();
    await admin(); await q("update smyl_interview_intakes set status = 'revoked' where id = $1", [revocada.id]);
    assert.deepEqual(await remind(revocada), { ok: false, reason: 'no_followup' });
    for (const l of [sinPermiso, sinDatos, vencida, revocada]) {
      const x = await row(l.id); assert.equal(x.followup_reminded_at, null); assert.equal(x.followup_reminders, 0);
      assert.equal((await audits(l.id)).length, 0);
    }
    // En la lista, quien no autorizó no muestra fecha ni contador aunque se forzara en la base.
    await admin(); await q('update smyl_interview_intakes set followup_reminded_at = now(), followup_reminders = 3 where id = $1', [sinPermiso.id]);
    const it = (await list()).find((i) => i.id === sinPermiso.id);
    assert.equal(it.followup_ok, false); assert.equal(it.followup_reminded_at, null); assert.equal(it.followup_reminders, 0);
  });

  await t.test('permisos y alcance: sin permiso 42501; otra sucursal, otra clínica o id falso P0002; anon y service_role no', async () => {
    const l = await ready();
    await as(noPerm); await rejects(rpc('smyl_interview_intake_followup_reminded', [l.id]), /42501/);
    await as(otra); await rejects(rpc('smyl_interview_intake_followup_reminded', [l.id]), /P0002/);
    await as(recepT2); await rejects(rpc('smyl_interview_intake_followup_reminded', [l.id]), /P0002/);
    await as(recep); await rejects(rpc('smyl_interview_intake_followup_reminded', [uuid()]), /P0002/);
    await asAnon(); await rejects(rpc('smyl_interview_intake_followup_reminded', [l.id]), /permission denied|42501/);
    await asService(); await rejects(rpc('smyl_interview_intake_followup_reminded', [l.id]), /permission denied|42501/);
    const x = await row(l.id); assert.equal(x.followup_reminders, 0); assert.equal((await audits(l.id)).length, 0);
  });
});
