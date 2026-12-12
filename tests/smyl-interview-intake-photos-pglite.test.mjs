// Medicamentos etapa 2b: foto de la caja o la receta en la entrevista inicial pública (migración 20270205100000) contra Postgres real en memoria (PGlite).
// Reserva con consentimiento y topes 4/12, dispositivo equivocado, subida/quitar/listar, lectura de la clínica (permiso, sucursal, «Sin acceso»),
// política de lectura de storage.objects, candidatos de limpieza y permisos (anon/authenticated no ejecutan lo público).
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
const migrations = ['20270102110000_smyl_interview_intakes', '20270103100000_smyl_interview_intake_review', '20270104100000_smyl_interview_intake_voice', '20270105100000_smyl_interview_intake_voice_resume', '20270106100000_smyl_interview_intake_voice_review']
  .map((n) => read(`supabase/migrations/${n}.sql`));
const migration = read('supabase/migrations/20270205100000_smyl_interview_intake_photos.sql');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const secret = () => randomBytes(32).toString('base64url');

test('contrato de código: aditiva, sin reemplazar funciones existentes, search_path fijo y permisos cerrados', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdrop\s+table\b|\btruncate\b|\bdrop\s+column\b|\bdelete\s+from\b|\bdrop\s+function\b|\balter\s+table\s+public\.smyl_interview_intakes\b/i);
  assert.match(code, /^\s*begin;/m);
  assert.match(code, /commit;\s*$/);
  const names = [...code.matchAll(/create or replace function public\.(\w+)/g)].map((m) => m[1]);
  assert.deepEqual(names.sort(), ['smyl_interview_intake_photo_cleanup_candidates', 'smyl_interview_intake_photo_list_public', 'smyl_interview_intake_photo_mark_deleted', 'smyl_interview_intake_photo_readable', 'smyl_interview_intake_photo_remove', 'smyl_interview_intake_photo_reserve', 'smyl_interview_intake_photo_uploaded', 'smyl_interview_intake_photos']);
  assert.equal((code.match(/set search_path = pg_catalog, public/g) || []).length, names.length, 'todas fijan search_path');
  assert.match(code, /enable row level security/);
  assert.doesNotMatch(code, /create policy [^;]*on public\./i);
  assert.match(code, /values \('smyl-intake-photos', 'smyl-intake-photos', false, 2097152, array\['image\/jpeg'\]\)/);
  assert.doesNotMatch(code, /for (insert|update|delete)\b/i, 'solo service_role sube y borra');
  assert.doesNotMatch(code, /grant [^;]*\bto [^;]*\banon\b/i);
  assert.match(code, /guard\(p_id, p_device_hash\)/);
});

test('PostgreSQL: fotos de la entrevista inicial', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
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
    -- Esquema mínimo de Storage, solo para probar la política de lectura.
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated, service_role;
    grant select on storage.objects to authenticated;
  `);
  for (const m of migrations) await exec(m);
  await exec(migration);
  await exec(migration); // idempotente
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20270205100000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');
  const bucket = (await q("select public, file_size_limit::int as lim, allowed_mime_types from storage.buckets where id = 'smyl-intake-photos'")).rows[0];
  assert.deepEqual(bucket, { public: false, lim: 2097152, allowed_mime_types: ['image/jpeg'] });

  const T = uuid(), T2 = uuid(), b1 = uuid(), b2 = uuid(), bT2 = uuid();
  const users = { recep: uuid(), noclin: uuid(), nopm: uuid(), writer: uuid(), recepB2: uuid(), recepT2: uuid() };
  await q('insert into auth.users(id) values ' + [T, T2, ...Object.values(users)].map((_, i) => `($${i + 1})`).join(','), [T, T2, ...Object.values(users)]);
  await q("insert into camila_tenants(id,nombre) values($1,'Clínica Prueba'),($2,'Otra Clínica')", [T, T2]);
  for (const [k, id] of Object.entries(users)) await q("insert into camila_usuarios(id,tenant_id,rol) values($1,$2,'staff')", [id, k === 'recepT2' ? T2 : T]);
  await q("insert into smyl_branches(id,tenant_id,name,is_default) values($1,$3,'Lomas',true),($2,$4,'Otra sede',true),($5,$3,'Norte',false)", [b1, bT2, T, T2, b2]);
  const perms = { recep: ['patients.manage', 'clinical.read'], noclin: ['patients.manage'], nopm: ['clinical.read'], writer: ['patients.manage', 'clinical.write'], recepB2: ['patients.manage', 'clinical.read'], recepT2: ['patients.manage', 'clinical.read'] };
  for (const [k, id] of Object.entries(users)) {
    const role = uuid(), tenant = k === 'recepT2' ? T2 : T;
    await q("insert into smyl_roles(id,tenant_id,code,name) values($1,$2,$3,$3)", [role, tenant, 'rol-' + k]);
    for (const p of perms[k]) await q('insert into smyl_role_permissions(tenant_id,role_id,permission_key) values($1,$2,$3)', [tenant, role, p]);
    await q('insert into smyl_member_roles(tenant_id,user_id,role_id) values($1,$2,$3)', [tenant, id, role]);
    await q('insert into smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values($1,$2,$3,true)', [tenant, id, k === 'recepT2' ? bT2 : k === 'recepB2' ? b2 : b1]);
  }

  const as = async (user) => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub',$1,false)", [user || '']); await exec('set role authenticated'); };
  const asService = async () => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub','',false)"); await exec('set role service_role'); };
  const asAnon = async () => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub','',false)"); await exec('set role anon'); };
  const admin = async () => { await exec('reset role'); };
  const rpc = async (name, args) => (await q(`select ${name}(${args.map((_, i) => '$' + (i + 1)).join(',')}) as r`, args)).rows[0].r;
  const rejects = (p, re) => assert.rejects(p, (e) => re.test(`${e.code} ${e.message}`));
  const contacto = { nombre: 'Marisol', apellido: 'Quintana Prueba', telefono: '+52 55 8765 4321', email: 'marisol.q@ejemplo.mx', fecha_nacimiento: '1988-03-09', genero: 'femenino' };
  let n = 0;
  const ready = async ({ contact = true, privacy = true } = {}) => {
    n += 1;
    const token = secret(), device = secret();
    await as(users.recep);
    const made = await rpc('smyl_interview_intake_create', [null, sha(token)]);
    await asService();
    await rpc('smyl_interview_intake_pair', [sha(token), sha(device)]);
    const dh = sha(device);
    if (contact) await rpc('smyl_interview_intake_contact', [made.id, dh, { ...contacto, telefono: `+52 55 ${String(2000 + n).padStart(4, '0')} 5555`, email: `p${n}@ejemplo.mx` }]);
    if (privacy) await rpc('smyl_interview_intake_consent', [made.id, dh, 'smyl-integral-2026-11-v3', sha('aviso')]);
    return { id: made.id, dh };
  };
  const reserve = async (l) => { await asService(); return rpc('smyl_interview_intake_photo_reserve', [l.id, l.dh]); };
  const uploaded = async (l, photo, bytes = 1500) => { await asService(); return rpc('smyl_interview_intake_photo_uploaded', [l.id, l.dh, photo, bytes]); };
  const remove = async (l, photo) => { await asService(); return rpc('smyl_interview_intake_photo_remove', [l.id, l.dh, photo]); };
  const listPublic = async (l) => { await asService(); return rpc('smyl_interview_intake_photo_list_public', [l.id, l.dh]); };
  const submit = async (l) => { await asService(); const r = await rpc('smyl_interview_intake_submit', [l.id, l.dh, { document: {}, coverage: {}, source: 'form' }]); assert.equal(r.ok, true); };
  const staffPhotos = async (user, id) => { await as(user); return rpc('smyl_interview_intake_photos', [id]); };
  const row = async (sql, a) => { await admin(); return (await q(sql, a)).rows; };
  // Foto ya subida (reserva + subida) y su objeto en Storage simulado.
  const photo = async (l, { object = true } = {}) => {
    const r = await reserve(l); assert.equal(r.ok, true);
    assert.equal((await uploaded(l, r.photo_id)).ok, true);
    if (object) { await admin(); await q("insert into storage.objects(bucket_id,name) values('smyl-intake-photos',$1)", [r.path]); }
    return r;
  };

  await t.test('permisos: anon y clínica no ejecutan lo público ni leen la tabla; solo service_role', async () => {
    const l = await ready();
    const calls = [
      ['smyl_interview_intake_photo_reserve', [l.id, l.dh]],
      ['smyl_interview_intake_photo_uploaded', [l.id, l.dh, uuid(), 10]],
      ['smyl_interview_intake_photo_remove', [l.id, l.dh, uuid()]],
      ['smyl_interview_intake_photo_list_public', [l.id, l.dh]],
      ['smyl_interview_intake_photo_cleanup_candidates', [T, 10]],
      ['smyl_interview_intake_photo_mark_deleted', [uuid()]],
    ];
    for (const who of [asAnon, () => as(users.recep)]) {
      for (const [fn, args] of calls) { await who(); await rejects(rpc(fn, args), /permission denied|42501/); }
      await who(); await rejects(q('select * from smyl_interview_intake_photos'), /permission denied|42501/);
    }
    await asAnon(); await rejects(rpc('smyl_interview_intake_photos', [l.id]), /permission denied|42501/);
    await asAnon(); await rejects(rpc('smyl_interview_intake_photo_readable', ['x']), /permission denied|42501/);
  });

  await t.test('reserve exige consentimiento y datos; devuelve la ruta tenant/entrevista/foto.jpg', async () => {
    const sinAviso = await ready({ privacy: false });
    await asService(); await rejects(rpc('smyl_interview_intake_photo_reserve', [sinAviso.id, sinAviso.dh]), /23514/);
    const sinDatos = await ready({ contact: false });
    await asService(); await rejects(rpc('smyl_interview_intake_photo_reserve', [sinDatos.id, sinDatos.dh]), /23514/);
    const l = await ready();
    const r = await reserve(l);
    assert.equal(r.ok, true);
    assert.equal(r.path, `${T}/${l.id}/${r.photo_id}.jpg`);
    const x = (await row('select * from smyl_interview_intake_photos where id = $1', [r.photo_id]))[0];
    assert.equal(x.tenant_id, T); assert.equal(x.uploaded_at, null); assert.equal(x.removed_at, null);
  });

  await t.test('dispositivo equivocado o entrevista desconocida: ok false (y cuenta el intento)', async () => {
    const l = await ready();
    await asService();
    assert.deepEqual(await rpc('smyl_interview_intake_photo_reserve', [l.id, sha('otro')]), { ok: false });
    assert.deepEqual(await rpc('smyl_interview_intake_photo_list_public', [l.id, sha('otro')]), { ok: false });
    assert.deepEqual(await rpc('smyl_interview_intake_photo_remove', [l.id, sha('otro'), uuid()]), { ok: false });
    assert.deepEqual(await rpc('smyl_interview_intake_photo_uploaded', [l.id, sha('otro'), uuid(), 10]), { ok: false });
    assert.deepEqual(await rpc('smyl_interview_intake_photo_reserve', [uuid(), l.dh]), { ok: false });
    assert.equal((await row('select failed_attempts from smyl_interview_intakes where id = $1', [l.id]))[0].failed_attempts, 4);
  });

  await t.test('topes: 4 activas y 12 filas por entrevista', async () => {
    const l = await ready();
    const made = [];
    for (let i = 0; i < 4; i++) made.push((await reserve(l)).photo_id);
    await asService(); await rejects(rpc('smyl_interview_intake_photo_reserve', [l.id, l.dh]), /54000.*máximo de fotos/);
    assert.equal((await remove(l, made[0])).ok, true);
    assert.equal((await remove(l, made[0])).ok, true, 'idempotente');
    const fifth = await reserve(l); assert.equal(fifth.ok, true); // 5 filas, 4 activas
    for (const id of [...made.slice(1), fifth.photo_id]) await remove(l, id); // 0 activas
    for (let i = 0; i < 7; i++) { const r = await reserve(l); assert.equal(r.ok, true); await remove(l, r.photo_id); } // hasta 12 filas
    const total = (await row('select count(*)::int as c from smyl_interview_intake_photos where intake_id = $1', [l.id]))[0].c;
    assert.equal(total, 12);
    await asService(); await rejects(rpc('smyl_interview_intake_photo_reserve', [l.id, l.dh]), /54000/); // 0 activas, pero 12 filas
  });

  await t.test('uploaded / remove / list_public: solo la foto de ESA entrevista; las quitadas no cuentan', async () => {
    const a = await ready(), b = await ready();
    const pa = await reserve(a);
    assert.deepEqual(await listPublic(a), { ok: true, photos: [] }, 'sin subir no aparece');
    assert.deepEqual(await uploaded(b, pa.photo_id), { ok: false }, 'foto de otra entrevista');
    assert.deepEqual(await remove(b, pa.photo_id), { ok: false });
    await asService(); await rejects(rpc('smyl_interview_intake_photo_uploaded', [a.id, a.dh, pa.photo_id, 0]), /22023/);
    await asService(); await rejects(rpc('smyl_interview_intake_photo_uploaded', [a.id, a.dh, pa.photo_id, 2097153]), /22023/);
    assert.deepEqual(await uploaded(a, pa.photo_id, 1800), { ok: true });
    assert.equal((await row('select bytes from smyl_interview_intake_photos where id = $1', [pa.photo_id]))[0].bytes, 1800);
    const l1 = await listPublic(a);
    assert.equal(l1.ok, true); assert.deepEqual(l1.photos.map((p) => p.id), [pa.photo_id]); assert.ok(l1.photos[0].created_at);
    assert.deepEqual(Object.keys(l1.photos[0]).sort(), ['created_at', 'id'], 'nunca la ruta');
    assert.deepEqual(await listPublic(b), { ok: true, photos: [] });
    assert.deepEqual(await remove(a, pa.photo_id), { ok: true });
    assert.deepEqual(await listPublic(a), { ok: true, photos: [] });
    assert.deepEqual(await uploaded(a, pa.photo_id), { ok: false }, 'ya quitada');
    // tras enviar la entrevista, el dispositivo ya no vale
    await submit(a);
    assert.deepEqual(await listPublic(a), { ok: false });
  });

  await t.test('clínica: permiso, sucursal, estado, «Sin acceso» y depuración', async () => {
    const l = await ready();
    const p1 = await photo(l), p2 = await photo(l);
    await reserve(l); // reserva sin subir: no se lista
    await admin(); assert.deepEqual(await staffPhotos(users.recep, l.id), { ok: true, photos: [] }, 'entrevista aún abierta: nada');
    await submit(l);
    const ok = await staffPhotos(users.recep, l.id);
    assert.equal(ok.ok, true); assert.equal(ok.photos_hidden, false);
    assert.deepEqual(ok.photos.map((p) => p.id).sort(), [p1.photo_id, p2.photo_id].sort());
    assert.ok(ok.photos.every((p) => p.path.startsWith(`${T}/${l.id}/`) && p.path.endsWith('.jpg') && p.created_at));
    const w = await staffPhotos(users.writer, l.id);
    assert.equal(w.photos.length, 2, 'clinical.write también ve');
    await rejects(staffPhotos(users.nopm, l.id), /42501/);
    await rejects(staffPhotos(users.recepB2, l.id), /P0002/);
    await rejects(staffPhotos(users.recepT2, l.id), /P0002/);
    await rejects(staffPhotos(users.recep, uuid()), /P0002/);
    await as(null); await rejects(rpc('smyl_interview_intake_photos', [l.id]), /42501/);
    const hidden = await staffPhotos(users.noclin, l.id);
    assert.deepEqual(hidden, { ok: true, photos: null, photos_hidden: true });
    await remove(l, p1.photo_id).catch(() => {}); // ya enviada: el dispositivo no vale; se quita desde la base
    await admin(); await q('update smyl_interview_intake_photos set removed_at = now() where id = $1', [p1.photo_id]);
    assert.deepEqual((await staffPhotos(users.recep, l.id)).photos.map((p) => p.id), [p2.photo_id], 'las quitadas no se listan');
    await admin(); await q("update smyl_interview_intakes set purged_at = now(), status = 'expired' where id = $1", [l.id]);
    assert.deepEqual(await staffPhotos(users.recep, l.id), { ok: true, photos: [] });
  });

  await t.test('política de lectura de storage.objects: solo quien puede ver la foto', async () => {
    const l = await ready();
    const p = await photo(l);
    await submit(l);
    const names = async (user) => { await as(user); return (await q("select name from storage.objects where bucket_id = 'smyl-intake-photos'")).rows.map((r) => r.name); };
    await admin(); await q("insert into storage.objects(bucket_id,name) values('otro-bucket',$1)", [p.path]);
    assert.ok((await names(users.recep)).includes(p.path));
    assert.ok((await names(users.writer)).includes(p.path));
    for (const u of ['noclin', 'nopm', 'recepB2', 'recepT2']) assert.ok(!(await names(users[u])).includes(p.path), u);
    await asAnon(); await rejects(q('select name from storage.objects'), /permission denied|42501/);
    // sin sesión
    await as(null); assert.deepEqual(await names(null), []);
    // no se puede subir ni borrar desde el navegador
    await as(users.recep); await rejects(q("insert into storage.objects(bucket_id,name) values('smyl-intake-photos','x')"), /permission denied|row-level|42501/);
    // la función de lectura, directa
    await as(users.recep);
    assert.equal(await rpc('smyl_interview_intake_photo_readable', [p.path]), true);
    assert.equal(await rpc('smyl_interview_intake_photo_readable', [`${T}/${l.id}/${uuid()}.jpg`]), false);
    assert.equal(await rpc('smyl_interview_intake_photo_readable', [null]), false);
    // quitada o con el archivo ya borrado: deja de leerse
    await admin(); await q('update smyl_interview_intake_photos set removed_at = now() where id = $1', [p.photo_id]);
    assert.ok(!(await names(users.recep)).includes(p.path));
    await admin(); await q('update smyl_interview_intake_photos set removed_at = null, storage_deleted_at = now() where id = $1', [p.photo_id]);
    assert.ok(!(await names(users.recep)).includes(p.path));
    await admin(); await q('update smyl_interview_intake_photos set storage_deleted_at = null where id = $1', [p.photo_id]);
    assert.ok((await names(users.recep)).includes(p.path));
    await admin(); await q("update smyl_interview_intakes set retention_expires_at = now() - interval '1 minute' where id = $1", [l.id]);
    assert.ok(!(await names(users.recep)).includes(p.path), 'pasó retention_expires_at');
    assert.deepEqual(await staffPhotos(users.recep, l.id), { ok: true, photos: [] }, 'la bandeja tampoco la lista');
    await admin(); await q("update smyl_interview_intakes set retention_expires_at = now() + interval '1 day' where id = $1", [l.id]);
    assert.ok((await names(users.recep)).includes(p.path));
    await admin(); await q("update smyl_interview_intakes set purged_at = now() where id = $1", [l.id]);
    assert.ok(!(await names(users.recep)).includes(p.path), 'entrevista depurada');
  });

  await t.test('limpieza: quitadas, depuradas, revisadas/vencidas y reservas viejas; mark_deleted', async () => {
    const open = await ready(), done = await ready(), gone = await ready(), seen = await ready(), acc = await ready();
    const keep = await photo(open);                       // abierta y subida: se conserva
    const removed = await photo(open); await remove(open, removed.photo_id);
    const fresh = await reserve(open); void fresh;        // reserva reciente sin subir: se conserva (la subida puede estar en curso)
    const old = await reserve(open);
    await admin(); await q("update smyl_interview_intake_photos set created_at = clock_timestamp() - interval '2 hours' where id = $1", [old.photo_id]);
    const purged = await photo(done); await submit(done);
    await admin(); await q("update smyl_interview_intakes set purged_at = now(), status = 'expired' where id = $1", [done.id]);
    const revoked = await photo(gone);
    await admin(); await q("update smyl_interview_intakes set status = 'revoked' where id = $1", [gone.id]);
    const rejected = await photo(seen); await submit(seen);
    await admin(); await q("update smyl_interview_intakes set status = 'rejected' where id = $1", [seen.id]);
    const abandoned = await ready(), aged = await ready();
    const lost = await photo(abandoned);                   // enlace abierto que venció sin enviar: nadie lo marca «expired»
    await admin(); await q("update smyl_interview_intakes set expires_at = now() - interval '1 minute' where id = $1", [abandoned.id]);
    const old30 = await photo(aged); await submit(aged);  // enviada y nunca revisada: tope propio de 30 días (la depuración no está programada)
    await admin(); await q("update smyl_interview_intakes set retention_expires_at = now() - interval '1 minute' where id = $1", [aged.id]);
    const accepted = await photo(acc); await submit(acc);
    await admin(); await q("update smyl_interview_intakes set status = 'accepted' where id = $1", [acc.id]);
    await asService();
    const cands = (await q('select * from smyl_interview_intake_photo_cleanup_candidates($1, 50)', [T])).rows;
    assert.ok(!cands.some((c) => c.id === accepted.photo_id), 'aceptada sin depurar: la clínica aún revisa la historia');
    assert.ok(cands.some((c) => c.id === lost.photo_id), 'enlace abierto vencido');
    assert.ok(cands.some((c) => c.id === old30.photo_id), 'pasó retention_expires_at');
    const mine = new Set([keep, removed, fresh, old, purged, revoked, rejected].map((x) => x.photo_id));
    assert.deepEqual(cands.filter((c) => mine.has(c.id)).map((c) => c.id).sort(), [removed.photo_id, old.photo_id, purged.photo_id, revoked.photo_id, rejected.photo_id].sort());
    assert.ok(!cands.some((c) => c.id === fresh.photo_id));
    assert.ok(!cands.some((c) => c.id === keep.photo_id));
    await admin(); await q("update smyl_interview_intakes set purged_at = now() where id = $1", [acc.id]);
    await asService();
    assert.ok((await q('select * from smyl_interview_intake_photo_cleanup_candidates($1, 50)', [T])).rows.some((c) => c.id === accepted.photo_id), 'aceptada y depurada: se borra');
    assert.deepEqual(Object.keys(cands[0]).sort(), ['id', 'object_path']);
    assert.equal((await q('select * from smyl_interview_intake_photo_cleanup_candidates($1, 2)', [T])).rows.length, 2, 'respeta el límite');
    assert.equal((await q('select * from smyl_interview_intake_photo_cleanup_candidates($1, 50)', [T2])).rows.length, 0, 'solo de esa clínica');
    assert.equal(await rpc('smyl_interview_intake_photo_mark_deleted', [old.photo_id]), true);
    assert.equal(await rpc('smyl_interview_intake_photo_mark_deleted', [old.photo_id]), false, 'ya marcada');
    const m = (await row('select removed_at, storage_deleted_at from smyl_interview_intake_photos where id = $1', [old.photo_id]))[0];
    assert.ok(m.removed_at && m.storage_deleted_at);
    await asService();
    assert.ok(!(await q('select * from smyl_interview_intake_photo_cleanup_candidates($1, 200)', [T])).rows.some((c) => c.id === old.photo_id));
  });
});
