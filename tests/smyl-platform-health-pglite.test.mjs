// Consola de la plataforma, fase 2 (migración 20270109100000): comprobación de sentinelas y resumen de errores. PostgreSQL real en memoria.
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
const migrationBase = read('supabase/migrations/20270109100000_smyl_platform_health.sql');
const migration = read('supabase/migrations/20270119100000_smyl_platform_errors_context.sql');

test('contrato de código de 20270119100000: sin escrituras, sin anon/authenticated, sin campos sensibles', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdelete\s+from\b|\btruncate\s+table\b|\bdrop\s+table\b|\bupdate\s+public\.|\binsert\s+into\b/i);
  assert.doesNotMatch(code, /grant [^;]* to [^;]*\b(anon|authenticated)\b/i);
  assert.doesNotMatch(code, /'stack'|'user_agent'|'user_id'|'source'|'app_version'/);
  assert.match(code, /revoke all on function public\.smyl_platform_client_errors_summary\(integer\) from public, anon, authenticated;/);
  assert.match(code, /^begin;$/m);
  assert.match(code, /^commit;$/m);
});

test('contrato de código: aditiva, solo lectura de datos, solo rol de servicio', () => {
  const code = migrationBase.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdelete\s+from\b|\btruncate\s+table\b|\bdrop\s+table\b|\bupdate\s+public\.|\binsert\s+into\b/i);
  assert.doesNotMatch(code, /grant [^;]* to [^;]*\b(anon|authenticated)\b/i);
  assert.doesNotMatch(code, /\bstack\b\s*,|\buser_agent\b\s*,|'user_id'|'source'/);
  assert.equal((code.match(/security definer\s+set search_path = pg_catalog, public/g) || []).length, 1);
  assert.match(code, /set_config\('transaction_read_only', 'on', true\)/);
  assert.doesNotMatch(code, /statement_timeout/);
  assert.match(code, /security invoker/);
  assert.match(migration.trim(), /^[\s\S]*\nbegin;[\s\S]*commit;$/);
});

test('PostgreSQL: sentinelas y resumen de errores', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pglite).href);
  const db = new PGlite();
  t.after(() => db.close());
  const q = (s, a = []) => db.query(s, a), exec = (s) => db.exec(s);
  await exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await exec(`
    create table public.smyl_client_errors (id bigint generated always as identity primary key, tenant_id uuid references public.camila_tenants(id) on delete cascade,
      user_id uuid references auth.users(id) on delete set null, kind text not null, message text not null, source text, line integer, stack text, route text, app_version text, user_agent text,
      created_at timestamptz not null default now());
    create table public.t_escritura (n integer);
    create function public.f_escribe() returns boolean language sql volatile as 'insert into public.t_escritura values (1) returning true';
  `);
  await exec(migrationBase);
  await exec(migration);
  await exec(migration); // idempotente
  await exec('grant all on all tables in schema public, auth to service_role; alter role service_role bypassrls; grant all on all tables in schema public to authenticated, anon');
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20270109100000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');
  assert.equal((await q(SENTINELAS['20270119100000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la definición con contexto');

  const check = async (checks) => (await q('select public.smyl_platform_check_sentinels($1::jsonb) r', [JSON.stringify(checks)])).rows[0].r;

  await t.test('aplicada, pendiente, error (sin mensaje), sentinel TRUE y orden', async () => {
    const r = await check([
      { version: '20270101000001', sql: 'select true as ok' },
      { version: '20270101000002', sql: "select to_regclass('public.no_existe') is not null as ok" },
      { version: '20270101000003', sql: 'select 1/0 as ok' },
      { version: '20270101000004', sql: '  SELECT null::boolean as ok' },
      { version: '20270101000005', sql: 'select 1 as ok where false' },
      { version: '20270101000006', sql: "select * from tabla_inexistente_x" },
    ]);
    assert.deepEqual(r.map((x) => x.version), ['20270101000001', '20270101000002', '20270101000003', '20270101000004', '20270101000005', '20270101000006']);
    assert.deepEqual(r.map((x) => x.status), ['applied', 'pending', 'error', 'pending', 'pending', 'error']);
    assert.equal(r[2].sqlstate, '22012');
    assert.equal(r[5].sqlstate, '42P01');
    assert.deepEqual(Object.keys(r[2]).sort(), ['sqlstate', 'status', 'version']);
    assert.equal(r[0].sqlstate, undefined);
  });

  await t.test('invalid: no empieza por select o contiene ; y no se ejecuta', async () => {
    const r = await check([
      { version: '20270101000011', sql: "insert into public.t_escritura values (7)" },
      { version: '20270101000012', sql: 'select true as ok; insert into public.t_escritura values (8)' },
      { version: '20270101000013', sql: 'with x as (insert into public.t_escritura values (9) returning 1) select true as ok' },
      { version: '20270101000014', sql: 'select true as ok;' },
      { version: '20270101000015', sql: null },
      { version: '20270101000016', sql: 'select ' + 'x'.repeat(4001) },
      { version: '20270101000017', sql: '' },
    ]);
    assert.deepEqual(r.map((x) => x.status), Array(7).fill('invalid'));
    assert.equal(Number((await q('select count(*) c from public.t_escritura')).rows[0].c), 0);
  });

  await t.test('invalid: comentarios, set_config de sesión, esperas, bloqueos y notificaciones, sin ejecutar', async () => {
    const antes = (await q('show work_mem')).rows[0].work_mem;
    const casos = [
      'select true as ok) q --', 'select true as ok /* x */', "select set_config('work_mem','77kB',false) is not null as ok", "select current_setting('work_mem') is not null as ok",
      'select pg_advisory_lock(1) is not null as ok', 'select pg_try_advisory_lock(1) as ok', 'select pg_sleep(0) is not null as ok', "select pg_notify('x','y') is not null as ok",
      'select pg_read_file(1) as ok', 'select pg_terminate_backend(1) as ok', "select 1 as ok from http_get('x')", 'select 1 as ok from auth.users', 'select txid_current() > 0 as ok',
      `select U&"set\\005Fconfig"('work_mem','66kB',false) is not null as ok`, 'select U&"pg\\005Fadvisory\\005Flock"(7) is not null as ok',
      "select query_to_xml('select pg_adv'||'isory_lock(9)', true, false, '') is not null as ok", "select ts_stat('select 1') is not null as ok",
      'select "pg_sleep"(0) is not null as ok', "select $$x$$ is not null as ok", "select chr(65) is not null as ok",
    ];
    const r = await check(casos.map((sql, i) => ({ version: '202701010001' + String(i).padStart(2, '0'), sql })));
    assert.deepEqual(r.map((x) => x.status), casos.map(() => 'invalid'));
    assert.equal((await q('show work_mem')).rows[0].work_mem, antes);
    assert.equal(Number((await q("select count(*) c from pg_locks where locktype = 'advisory'")).rows[0].c), 0);
  });

  await t.test('un select que llama a una función que escribe termina en error y no deja fila', async () => {
    const r = await check([{ version: '20270101000021', sql: 'select public.f_escribe() as ok' }, { version: '20270101000022', sql: 'select true as ok' }]);
    assert.equal(r[0].status, 'error');
    assert.equal(r[0].sqlstate, '25006');
    assert.equal(r[1].status, 'applied');
    assert.equal(Number((await q('select count(*) c from public.t_escritura')).rows[0].c), 0);
  });

  await t.test('entradas mal formadas: 22023', async () => {
    for (const bad of [null, {}, 'x', [{ version: '123', sql: 'select true as ok' }], [{ sql: 'select true as ok' }], ['x'], Array.from({ length: 301 }, () => ({ version: '20270101000001', sql: 'select true as ok' }))])
      await assert.rejects(() => check(bad), (e) => e.code === '22023');
    assert.deepEqual(await check([]), []);
    assert.equal((await check(Array.from({ length: 300 }, () => ({ version: '20270101000001', sql: 'select true as ok' })))).length, 300);
  });

  await t.test('todas las SENTINELAS reales: ninguna es invalid y no escriben', async () => {
    const checks = Object.keys(SENTINELAS).filter((v) => SENTINELAS[v].sentinel).sort().map((v) => ({ version: v, sql: SENTINELAS[v].sentinel }));
    assert.ok(checks.length > 50 && checks.length <= 300);
    const r = await check(checks);
    assert.equal(r.length, checks.length);
    assert.deepEqual(r.filter((x) => x.status === 'invalid'), []);
    assert.ok(r.every((x) => ['applied', 'pending', 'error'].includes(x.status)));
    assert.equal(r.find((x) => x.version === '20270109100000').status, 'applied');
    assert.equal(r.find((x) => x.version === '20270119100000').status, 'applied');
  });

  await t.test('la función es security invoker y service_role obtiene los mismos estados que el superusuario en todas las SENTINELAS', async () => {
    assert.equal((await q("select prosecdef from pg_proc where proname = 'smyl_platform_check_sentinels'")).rows[0].prosecdef, false);
    const checks = Object.keys(SENTINELAS).filter((v) => SENTINELAS[v].sentinel).sort().map((v) => ({ version: v, sql: SENTINELAS[v].sentinel }));
    const comoSuper = await check(checks);
    await exec('set role service_role');
    const comoRol = await check(checks);
    await exec('reset role');
    assert.deepEqual(comoRol, comoSuper);
    assert.equal(comoRol.filter((x) => x.status === 'invalid').length, 0);
  });

  await t.test('anon y authenticated no pueden llamarlas; service_role sí', async () => {
    for (const role of ['anon', 'authenticated']) {
      await exec(`set role ${role}`);
      await assert.rejects(() => q("select public.smyl_platform_check_sentinels('[]'::jsonb)"), (e) => e.code === '42501');
      await assert.rejects(() => q('select public.smyl_platform_client_errors_summary(7)'), (e) => e.code === '42501');
      await exec('reset role');
    }
    await exec('set role service_role');
    assert.deepEqual((await q("select public.smyl_platform_check_sentinels('[]'::jsonb) r")).rows[0].r, []);
    await exec('reset role');
  });

  await t.test('resumen de errores: sin campos sensibles, tope de 3 mensajes, filtro por días y sin tenant', async () => {
    const A = uuid(), B = uuid(), U1 = uuid(), U2 = uuid(), U3 = uuid();
    await q('insert into auth.users(id) values ($1),($2),($3),($4),($5)', [A, B, U1, U2, U3]);
    await q("insert into camila_tenants(id,nombre) values ($1,'Clínica Demo A'),($2,'Clínica Demo B')", [A, B]);
    const ins = (tenant, user, msg, n, ago = '1 hour') => q(
      `insert into smyl_client_errors(tenant_id,user_id,kind,message,source,line,stack,user_agent,route,created_at)
       select $1,$2,'error',$3,'https://secreto.example.test/app.js',12,'STACK-SECRETO','UA-SECRETO','agenda', now() - $5::interval from generate_series(1,$4)`, [tenant, user, msg, n, ago]);
    await ins(A, U1, 'Error uno', 5); await ins(A, U2, 'Error dos', 3); await ins(A, U2, 'Error tres', 2); await ins(A, U3, 'Error cuatro', 1);
    await ins(A, U1, 'Error viejo', 4, '20 days');
    await ins(B, U1, 'Solo B', 1);
    await ins(null, null, 'Sin clínica', 2);
    const get = async (d) => (await q('select public.smyl_platform_client_errors_summary($1) r', [d])).rows[0].r;
    const r7 = await get(7);
    assert.equal(r7.total, 14);
    assert.equal(r7.unknown_tenant, 2);
    assert.deepEqual(r7.clinics.map((c) => [c.nombre, c.total, c.users]), [['Clínica Demo A', 11, 3], ['Clínica Demo B', 1, 1]]);
    assert.deepEqual(r7.clinics[0].top, [
      { message: 'Error uno', count: 5, route: 'agenda', file: 'app.js', line: 12 },
      { message: 'Error dos', count: 3, route: 'agenda', file: 'app.js', line: 12 },
      { message: 'Error tres', count: 2, route: 'agenda', file: 'app.js', line: 12 }]);
    assert.ok(r7.clinics[0].last_at && r7.since);
    const texto = JSON.stringify(r7);
    for (const prohibido of ['STACK-SECRETO', 'UA-SECRETO', 'secreto.example', 'https://', U1, U2, 'stack', 'user_agent', 'user_id', 'source', 'app_version']) assert.ok(!texto.includes(prohibido), prohibido);
    assert.deepEqual(Object.keys(r7.clinics[0]).sort(), ['last_at', 'nombre', 'tenant_id', 'top', 'total', 'users']);
    assert.deepEqual(Object.keys(r7.clinics[0].top[0]).sort(), ['count', 'file', 'line', 'message', 'route']);
    await q("insert into smyl_client_errors(tenant_id,user_id,kind,message) values ($1,$2,'error',$3)", [B, U1, `Fallo para ana.perez@demo.example.test tel 5512345678 valor "secreto uno" y 'otro' id ${uuid()}`]);
    const rb = (await get(7)).clinics.find((c) => c.nombre === 'Clínica Demo B');
    assert.ok(rb.top.some((x) => x.message === 'Fallo para [correo] tel [n] valor "…" y "…" id [id]'), JSON.stringify(rb.top));
    assert.ok(!JSON.stringify(rb).match(/ana\.perez|5512345678|secreto uno/));
    await q('delete from smyl_client_errors where message like $1', ['Fallo para%']);
    {
      const C = uuid();
      await q('insert into auth.users(id) values ($1)', [C]);
      await q("insert into camila_tenants(id,nombre) values ($1,'Clínica Demo C')", [C]);
      const add = (msg, n, source, line, route) => q(
        `insert into smyl_client_errors(tenant_id,kind,message,source,line,route,stack,user_agent,app_version)
         select $1,'error',$2,$3,$4,$5,'STACK-X','UA-X','v-secreta' from generate_series(1,$6)`, [C, msg, source, line, route, n]);
      await add('Con query', 2, 'https://app.smyldesign.ai/camila/smyl-connections.js?v=35&media=1#frag', 77, 'conexiones');
      await add('Sin source', 2, null, 5, null);
      await add('Linea cero', 2, 'https://x.test/a/b/c.js', 0, 'agenda');
      await add('Moda', 3, 'https://x.test/m.js', 9, 'r1');
      await add('Moda', 2, 'https://x.test/m.js', 3, 'r2');
      await add('Moda', 1, 'https://x.test/otro.js', 4, 'r2');
      await add('Vacio', 1, '', 8, '');
      const top = (await get(7)).clinics.find((c) => c.tenant_id === C).top;
      assert.equal(top.length, 3);
      const por = Object.fromEntries(top.map((x) => [x.message, x]));
      assert.deepEqual(por['Moda'], { message: 'Moda', count: 6, route: 'r1', file: 'm.js', line: 9 });
      const todos = (await q("select public.smyl_platform_client_errors_summary(7) r")).rows[0].r;
      assert.ok(!JSON.stringify(todos).match(/STACK-X|UA-X|v-secreta|smyldesign|https:|\?v=35|#frag/));
      await q('delete from smyl_client_errors where tenant_id = $1', [C]);
      await add('Con query', 2, 'https://app.smyldesign.ai/camila/smyl-connections.js?v=35&media=1#frag', 77, 'conexiones');
      await add('Sin source', 1, null, 5, null);
      await add('Linea cero', 1, 'https://x.test/a/b/c.js', 0, 'agenda');
      const t2 = Object.fromEntries((await get(7)).clinics.find((c) => c.tenant_id === C).top.map((x) => [x.message, x]));
      assert.deepEqual(t2['Con query'], { message: 'Con query', count: 2, route: 'conexiones', file: 'smyl-connections.js', line: 77 });
      assert.deepEqual(t2['Sin source'], { message: 'Sin source', count: 1, route: null, file: null, line: 5 });
      assert.deepEqual(t2['Linea cero'], { message: 'Linea cero', count: 1, route: 'agenda', file: 'c.js', line: null });
      await q('delete from smyl_client_errors where tenant_id = $1', [C]);
      // route la declara el navegador: vacía o texto libre → null; file sin extensión (blob: con UUID) → null.
      await add('Vacio', 1, '', 8, '');
      await add('Ruta libre', 1, 'blob:https://app.smyldesign.ai/0a1b2c3d-1111-4222-8333-444455556666', 2, '/paciente/Ana Pérez');
      const t3 = Object.fromEntries((await get(7)).clinics.find((c) => c.tenant_id === C).top.map((x) => [x.message, x]));
      assert.deepEqual(t3['Vacio'], { message: 'Vacio', count: 1, route: null, file: null, line: 8 });
      assert.deepEqual(t3['Ruta libre'], { message: 'Ruta libre', count: 1, route: null, file: null, line: 2 });
      assert.ok(!JSON.stringify(t3).match(/Ana P|0a1b2c3d/));
      await q('delete from smyl_client_errors where tenant_id = $1', [C]);
      await q('delete from camila_tenants where id = $1', [C]);
    }
    const r30 = await get(30);
    assert.equal(r30.total, 18);
    assert.equal(r30.clinics[0].total, 15);
    assert.equal((await get(1)).total, 14);
    for (const bad of [0, 31, -5, null]) await assert.rejects(() => get(bad), (e) => e.code === '22023');
  });
});
