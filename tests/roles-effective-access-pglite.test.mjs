import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { randomUUID as uuid } from 'node:crypto';

const require = createRequire(path.resolve(process.env.SMYL_PGLITE_DIR || (existsSync('node_modules/@electric-sql/pglite') ? '.' : '../.tmp/inventory-tools'), 'loader.cjs'));
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); } catch (e) { if (process.env.SMYL_REQUIRE_PGLITE === '1') throw e; }
const read = (f) => readFile(new URL('../' + f, import.meta.url), 'utf8');

test('un rol asignado a un profesional se aplica en el servidor y quitarle una función surte efecto al instante', { skip: !PGlite }, async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const q = (sql, args = []) => db.query(sql, args), exec = (sql) => db.exec(sql);
  await exec(await read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  // La definición vigente (producción) de smyl_has_permission; el chat se simula sin modo.
  const migration = await read('supabase/migrations/20261118150000_smyl_chat_access_and_private_handoff.sql');
  const start = migration.indexOf('create or replace function public.smyl_has_permission(p_tenant_id uuid,p_permission text)');
  const end = migration.indexOf('$$;', start) + 3;
  assert.ok(start > -1 && end > start, 'definición vigente encontrada');
  await exec('create or replace function public.smyl_chat_mode(t uuid,u uuid) returns text language sql stable as $$ select null::text $$;');
  await exec(migration.slice(start, end));

  const owner = uuid(), doc = uuid(), nobody = uuid(), roleFin = uuid(), roleOff = uuid();
  await q('insert into auth.users(id) values($1),($2),($3)', [owner, doc, nobody]);
  await q("insert into camila_tenants(id,nombre) values($1,'Clínica')", [owner]);
  await q("insert into camila_usuarios(id,tenant_id,rol) values($1,$2,'staff'),($3,$2,'staff')", [doc, owner, nobody]);
  await q("insert into smyl_roles(id,tenant_id,code,name,active) values($1,$3,'fin','Finanzas',true),($2,$3,'off','Inactivo',false)", [roleFin, roleOff, owner]);
  await q("insert into smyl_member_roles(tenant_id,user_id,role_id) values($1,$2,$3)", [owner, doc, roleFin]);
  await q("insert into smyl_role_permissions(tenant_id,role_id,permission_key) values($1,$2,'finance.read'),($1,$2,'finance.manage'),($1,$2,'finance.refund')", [owner, roleFin]);
  const as = async (user) => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub',$1,false)", [user]); await exec('set role authenticated'); };
  const has = async (user, key) => { await as(user); return (await q('select public.smyl_has_permission($1,$2) ok', [owner, key])).rows[0].ok; };
  const admin = async (sql, args = []) => { await exec('reset role'); try { return await q(sql, args); } finally { await exec('set role authenticated'); } };

  await t.test('el profesional tiene solo las funciones de su rol', async () => {
    assert.equal(await has(doc, 'finance.read'), true);
    assert.equal(await has(doc, 'finance.refund'), true);
    assert.equal(await has(doc, 'patients.manage'), false);
    assert.equal(await has(doc, 'inventory.costs'), false);
  });
  await t.test('quitarle una función al rol se la quita al profesional en la siguiente consulta', async () => {
    await admin("delete from smyl_role_permissions where role_id=$1 and permission_key='finance.refund'", [roleFin]);
    assert.equal(await has(doc, 'finance.refund'), false);
    assert.equal(await has(doc, 'finance.manage'), true);
  });
  await t.test('un rol desactivado o sin rol no concede nada', async () => {
    await admin('update smyl_roles set active=false where id=$1', [roleFin]);
    assert.equal(await has(doc, 'finance.read'), false);
    assert.equal(await has(nobody, 'finance.read'), false);
    await admin('update smyl_roles set active=true where id=$1', [roleFin]);
  });
  await t.test('la cuenta titular conserva todo y no depende de ningún rol', async () => {
    assert.equal(await has(owner, 'finance.refund'), true);
    assert.equal(await has(owner, 'patients.manage'), true);
  });
  await t.test('un integrante inactivo pierde todo aunque conserve su rol', async () => {
    await admin('update camila_usuarios set activo=false where id=$1', [doc]);
    assert.equal(await has(doc, 'finance.read'), false);
  });
});
