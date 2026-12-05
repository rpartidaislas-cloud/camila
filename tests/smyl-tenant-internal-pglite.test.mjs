// Marca «interna / de prueba» de clínicas (migración 20261228100000): el guardián la protege del navegador,
// el relleno solo marca correos .invalid, set_tenant_internal audita y la bitácora sigue siendo de solo agregado.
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
const migration = read('supabase/migrations/20261228100000_smyl_tenant_internal_flag.sql');

test('contrato de código: aditiva, sin borrar datos, solo rol de servicio', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdelete\s+from\b|\btruncate\b|\bdrop\s+table\b|\bdrop\s+column\b/i);
  assert.doesNotMatch(code, /grant [^;]* to [^;]*\b(anon|authenticated)\b/i);
  assert.match(code, /new\.is_internal := old\.is_internal/);
  assert.match(code, /new\.is_internal := false/);
});

test('PostgreSQL: marca interna protegida, relleno acotado, set_internal audita', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pglite).href);
  const db = new PGlite();
  t.after(() => db.close());
  const q = (s, a = []) => db.query(s, a), exec = (s) => db.exec(s);
  await exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await exec(`
    alter table auth.users add column if not exists last_sign_in_at timestamptz;
    alter table camila_tenants add column if not exists plan text default 'profesional', add column if not exists email text, add column if not exists vence_en timestamptz, add column if not exists created_at timestamptz default now();
    alter table smyl_branches add column if not exists active boolean default true;
    alter table camila_tenants add column if not exists limite_diagnosticos integer default 40, add column if not exists diagnosticos_usados integer default 0, add column if not exists stripe_customer_id text, add column if not exists stripe_subscription_id text;
  `);
  await exec(read('supabase/migrations/20261026240000_smyl_security_tenant_quota_guard.sql'));
  await exec(read('supabase/migrations/20261123140000_smyl_openpay_billing.sql'));
  await exec(read('supabase/migrations/20261217110000_smyl_platform_console.sql'));

  // Datos previos a la migración (para el relleno).
  const T = { test1: uuid(), test2: uuid(), upper: uuid(), real: uuid(), blank: uuid(), dr: uuid(), lookalike: uuid() };
  const rows = [
    [T.test1, 'Prueba 1', 'bot1@example.invalid'],
    [T.test2, 'Prueba 2', 'bot2@mail.example.invalid'],
    [T.upper, 'Prueba 3', 'BOT3@EXAMPLE.INVALID'],
    [T.real, 'Clínica Real', 'real@clinica.mx'],
    [T.blank, '', ''],
    [T.dr, 'dr', 'bordaexpressgdl@gmail.com'],
    [T.lookalike, 'Parecida', 'x@invalid.mx'],
  ];
  for (const [id, nombre, email] of rows) {
    await q('insert into auth.users(id) values($1)', [id]);
    await q('insert into camila_tenants(id,nombre,email) values($1,$2,$3)', [id, nombre, email]);
  }
  await q("insert into camila_pacientes(tenant_id,nombre) values($1,'Paciente Secreto')", [T.real]);

  await exec(migration);
  await exec(migration); // idempotente
  await exec('grant all on all tables in schema public, auth to service_role; alter role service_role bypassrls');
  await exec('grant select, insert, update on camila_tenants to authenticated');
  await exec('create policy t_own_upd on camila_tenants for update to authenticated using (id = auth.uid()) with check (id = auth.uid())');
  await exec('create policy t_own_ins on camila_tenants for insert to authenticated with check (id = auth.uid())');
  await exec('create policy t_own_sel on camila_tenants for select to authenticated using (id = auth.uid())');
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20261228100000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');

  const as = async (role) => { await exec('reset role'); await exec('set role ' + role); };
  const one = async (sql, args = []) => Object.values((await q(sql, args)).rows[0] ?? {})[0] ?? null;
  const flag = async (id) => { await exec('reset role'); return (await q('select is_internal, internal_marked_at from camila_tenants where id=$1', [id])).rows[0]; };

  await t.test('relleno: solo correos .invalid; sin nombre y «dr» quedan para el dueño', async () => {
    for (const id of [T.test1, T.test2, T.upper]) { const f = await flag(id); assert.equal(f.is_internal, true); assert.ok(f.internal_marked_at); }
    for (const id of [T.real, T.blank, T.dr, T.lookalike]) { const f = await flag(id); assert.deepEqual({ ...f }, { is_internal: false, internal_marked_at: null }); }
    const stamp = await one('select internal_marked_at::text from camila_tenants where id=$1', [T.test1]);
    await exec(migration);
    assert.equal(await one('select internal_marked_at::text from camila_tenants where id=$1', [T.test1]), stamp, 'reaplicar no mueve la marca');
  });

  await t.test('guardián: el titular no puede cambiar la marca (UPDATE) ni ponerla (INSERT)', async () => {
    await as('authenticated');
    await exec(`set request.jwt.claim.sub = '${T.test1}'`);
    await q("update camila_tenants set is_internal = false, internal_marked_at = null, nombre = 'Renombrada' where id=$1", [T.test1]);
    await exec(`set request.jwt.claim.sub = '${T.real}'`);
    await q("update camila_tenants set is_internal = true, internal_marked_at = now() where id=$1", [T.real]);
    const f1 = await flag(T.test1), f2 = await flag(T.real);
    assert.equal(f1.is_internal, true, 'no pudo quitarse la marca');
    assert.equal(await one('select nombre from camila_tenants where id=$1', [T.test1]), 'Renombrada', 'el resto de campos sí se edita');
    assert.deepEqual({ ...f2 }, { is_internal: false, internal_marked_at: null }, 'no pudo ponérsela');
    await as('authenticated');
    const nuevo = uuid();
    await exec('reset role'); await q('insert into auth.users(id) values($1)', [nuevo]); await as('authenticated');
    await exec(`set request.jwt.claim.sub = '${nuevo}'`);
    await q("insert into camila_tenants(id,nombre,email,is_internal,internal_marked_at) values($1,'Nueva','n@n.mx',true,now())", [nuevo]);
    assert.deepEqual({ ...(await flag(nuevo)) }, { is_internal: false, internal_marked_at: null }, 'el INSERT fuerza false');
    await exec('reset role');
  });

  await t.test('set_tenant_internal: marca, desmarca, no-op sin bitácora, valida', async () => {
    await as('service_role');
    assert.deepEqual(await one("select smyl_platform_set_tenant_internal($1,true,'  Cuenta del dueño ','ricardo@lana')", [T.dr]), { changed: true, internal: true });
    const f = await flag(T.dr); assert.equal(f.is_internal, true); assert.ok(f.internal_marked_at, 'el guardián deja pasar al security definer');
    await as('service_role');
    assert.deepEqual(await one("select smyl_platform_set_tenant_internal($1,true,'otra vez','ricardo@lana')", [T.dr]), { changed: false, internal: true });
    assert.equal(await one('select count(*)::int from smyl_platform_audit where tenant_id=$1', [T.dr]), 1, 'el no-op no audita');
    assert.deepEqual(await one("select smyl_platform_set_tenant_internal($1,false,'Es cliente real','ricardo@lana')", [T.dr]), { changed: true, internal: false });
    assert.deepEqual({ ...(await flag(T.dr)) }, { is_internal: false, internal_marked_at: null });
    await as('service_role');
    const audit = (await q('select action, actor, motivo, before, after from smyl_platform_audit where tenant_id=$1 order by id', [T.dr])).rows;
    assert.deepEqual(audit, [
      { action: 'clinic_mark_internal', actor: 'ricardo@lana', motivo: 'Cuenta del dueño', before: { is_internal: false }, after: { is_internal: true } },
      { action: 'clinic_unmark_internal', actor: 'ricardo@lana', motivo: 'Es cliente real', before: { is_internal: true }, after: { is_internal: false } },
    ]);
    const n = await one('select count(*)::int from smyl_platform_audit');
    await assert.rejects(q("select smyl_platform_set_tenant_internal($1,true,'ab','x')", [T.dr]), { code: '22023' });
    await assert.rejects(q("select smyl_platform_set_tenant_internal($1,true,'motivo','  ')", [T.dr]), { code: '22023' });
    await assert.rejects(q("select smyl_platform_set_tenant_internal($1,null,'motivo','x')", [T.dr]), { code: '22023' });
    await assert.rejects(q("select smyl_platform_set_tenant_internal($1,true,'motivo','x')", [uuid()]), { code: 'P0002' });
    assert.equal(await one('select count(*)::int from smyl_platform_audit'), n, 'los rechazos no dejan bitácora');
    // Las acciones previas siguen permitidas.
    assert.deepEqual(await one("select smyl_platform_set_tenant_active($1,false,'Impago','x')", [T.real]), { changed: true, activo: false });
    await one("select smyl_platform_set_tenant_active($1,true,'Pagó','x')", [T.real]);
  });

  await t.test('bitácora solo agrega; clinics() expone internal sin filtrar datos', async () => {
    await exec('reset role');
    await assert.rejects(q("update smyl_platform_audit set motivo='x'"), { code: '55000' });
    await assert.rejects(q('delete from smyl_platform_audit'), { code: '55000' });
    await assert.rejects(q('truncate smyl_platform_audit'), { code: '55000' });
    await as('service_role');
    const list = await one('select smyl_platform_clinics()');
    const byId = (id) => list.find((c) => c.id === id);
    assert.equal(byId(T.test2).internal, true);
    assert.ok(byId(T.test2).internal_marked_at);
    assert.equal(byId(T.real).internal, false);
    assert.equal(byId(T.real).internal_marked_at, null);
    assert.equal(byId(T.dr).internal, false);
    assert.equal(byId(T.real).patients, 1);
    assert.deepEqual(Object.keys(byId(T.real)).sort(), ['activo', 'billing', 'branches', 'created_at', 'email', 'id', 'internal', 'internal_marked_at', 'lana_connected', 'last_activity', 'nombre', 'patients', 'plan', 'team', 'vence_en']);
    assert.equal(JSON.stringify(list).includes('Paciente Secreto'), false);
  });

  await t.test('anon y authenticated no ejecutan la función nueva', async () => {
    for (const role of ['anon', 'authenticated']) {
      await as(role);
      await assert.rejects(q("select smyl_platform_set_tenant_internal($1,true,'motivo','x')", [T.real]), { code: '42501' });
    }
    await exec('reset role');
    for (const [role, want] of [['anon', false], ['authenticated', false], ['service_role', true]])
      assert.equal((await q(`select has_function_privilege('${role}','public.smyl_platform_set_tenant_internal(uuid,boolean,text,text)','execute') ok`)).rows[0].ok, want, role);
    assert.equal((await flag(T.real)).is_internal, false);
  });
});
