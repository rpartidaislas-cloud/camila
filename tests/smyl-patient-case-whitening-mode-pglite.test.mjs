import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { randomUUID as uuid } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
let pglite;
try { pglite = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [path.resolve(process.env.SMYL_PGLITE_DIR)] : []), path.resolve('.')] }); }
catch (e) { if (e.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw e; }
const OLD = 'supabase/migrations/20261122120000_smyl_patient_case_shade_guide.sql';
const NEW = 'supabase/migrations/20261219100000_smyl_patient_case_whitening_mode.sql';

test('la migración solo cambia la lista de modos: mismo cuerpo, firma y permisos', () => {
  const body = (s) => s.slice(s.indexOf('create or replace function'));
  const old = body(read(OLD)), nuevo = body(read(NEW)).replace(/\n\ncommit;\n$/, '\n');
  assert.equal(nuevo.replace("'combined','whitening')", "'combined')"), old);
  const sql = read(NEW);
  assert.match(sql, /^[\s\S]*\nbegin;[\s\S]*commit;\s*$/);
  assert.match(sql, /revoke all on function public\.smyl_save_patient_case\(uuid,uuid,jsonb,jsonb\) from public,anon;/);
  assert.match(sql, /grant execute on function public\.smyl_save_patient_case\(uuid,uuid,jsonb,jsonb\) to authenticated;/);
  const sentinels = read('supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((sentinels.match(/'20261219100000'/g) || []).length, 1);
  assert.match(sentinels, /'20261219100000': \{ sentinel: `select exists\(.*smyl_save_patient_case.*prosrc like '%whitening%'/);
});

test('PostgreSQL: acepta whitening, rechaza modos inválidos, es idempotente y conserva permisos', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pglite).href);
  const db = new PGlite();
  t.after(() => db.close());
  const q = (s, a = []) => db.query(s, a), exec = (s) => db.exec(s);
  await exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await exec(`
    create table public.smyl_case_activation (tenant_id uuid primary key references public.camila_tenants(id), enabled boolean not null default false);
    create table public.smyl_patient_case_archive (id uuid primary key, tenant_id uuid not null, patient_id uuid not null, document jsonb not null,
      new_patient_request jsonb, created_at timestamptz not null default now(), created_by uuid not null references auth.users(id));
    create function public.smyl_case_owner() returns boolean language sql stable security definer set search_path='' as $$
      select auth.uid() is not null and exists (select 1 from auth.users u where u.id=auth.uid() and u.is_anonymous=false)
        and exists (select 1 from public.smyl_case_activation a where a.tenant_id=auth.uid() and a.enabled) $$;
    create schema if not exists storage;
    create table storage.objects (bucket_id text, name text, metadata jsonb);
  `);
  await exec(read(OLD));
  const owner = uuid(), other = uuid(), patient = uuid();
  await q('insert into auth.users(id) values ($1),($2)', [owner, other]);
  await q('insert into public.camila_tenants(id,nombre) values ($1,$3),($2,$4)', [owner, other, 'A', 'B']);
  await q('insert into public.camila_pacientes(id,tenant_id,nombre) values ($1,$2,$3)', [patient, owner, 'Sintético']);
  await q('insert into public.smyl_case_activation values ($1,true),($2,true)', [owner, other]);
  const as = async (user) => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub',$1,false)", [user || '']); await exec('set role authenticated'); };

  const sha = 'a'.repeat(64);
  async function documento(caso, settings) {
    const rel = (rol) => `${owner}/${caso}/frontal/${rol}-${sha}.jpeg`;
    for (const rol of ['original', 'result']) {
      await exec('reset role');
      await q('insert into storage.objects values ($1,$2,$3) on conflict do nothing', ['smyl-case-photos', rel(rol), JSON.stringify({ mimetype: 'image/jpeg', size: 1000 })]);
    }
    const asset = (rol) => ({ path: rel(rol), sha256: sha, bytes: 1000, mime: 'image/jpeg' });
    return { schema: 1, settings, views: [{ view: 'frontal', original: asset('original'), result: asset('result') }] };
  }
  const base = { arch: 'upper', shadeGuide: 'classical', tone: 'A1', alignmentStyle: 'faithful', finish: 'natural', construction: 'layered', intensity: 'balanced', instructions: '' };
  const guardar = async (user, caso, settings) => {
    const doc = await documento(caso, { mode: 'veneers', ...base, ...settings });
    await as(user);
    return q('select * from public.smyl_save_patient_case($1,$2,null,$3)', [caso, patient, JSON.stringify(doc)]);
  };

  // Antes de la migración: whitening se rechaza (es el motivo del reintento del cliente).
  await assert.rejects(guardar(owner, uuid(), { mode: 'whitening' }), /Invalid case settings/);
  // El mapeo antiguo sí pasa.
  assert.equal((await guardar(owner, uuid(), { mode: 'veneers', alignmentStyle: 'whitening' })).rows.length, 1);

  await exec('reset role');
  await exec(read(NEW));
  await exec(read(NEW)); // idempotente
  await exec('reset role');
  const src = (await q("select prosrc from pg_proc where proname='smyl_save_patient_case'")).rows;
  assert.equal(src.length, 1, 'una sola función');
  assert.match(src[0].prosrc, /whitening/);

  const caso = uuid();
  const ok = await guardar(owner, caso, { mode: 'whitening', alignmentStyle: 'whitening' });
  assert.equal(ok.rows[0].document.settings.mode, 'whitening');
  // Reintento del mismo caso: devuelve el mismo registro sin duplicar.
  assert.equal((await guardar(owner, caso, { mode: 'whitening', alignmentStyle: 'whitening' })).rows[0].id, caso);
  for (const mode of ['alignment', 'veneers', 'combined']) assert.equal((await guardar(owner, uuid(), { mode })).rows.length, 1, mode);
  for (const mode of ['bleaching', 'WHITENING', '', 'whitening ']) await assert.rejects(guardar(owner, uuid(), { mode }), /Invalid case settings/, `«${mode}»`);

  // Permisos intactos: otra clínica no toca al paciente; anónimo/sin sesión no ejecuta.
  await assert.rejects(guardar(other, uuid(), { mode: 'whitening' }), /Foreign asset path|Patient unavailable|Asset unavailable/);
  await exec('reset role'); await exec('set role anon');
  await assert.rejects(q('select * from public.smyl_save_patient_case($1,$2,null,$3)', [uuid(), patient, '{}']), /permission denied/);
  await exec('reset role');
  const acl = (await q("select has_function_privilege('authenticated','public.smyl_save_patient_case(uuid,uuid,jsonb,jsonb)','execute') a, has_function_privilege('anon','public.smyl_save_patient_case(uuid,uuid,jsonb,jsonb)','execute') n")).rows[0];
  assert.deepEqual(acl, { a: true, n: false });
});
