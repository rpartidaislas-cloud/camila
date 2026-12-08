// Captura automática de prospectos (migración 20261231200000): un alta en camila_tenants crea o enlaza un prospecto
// y, pase lo que pase, nunca impide que la clínica se registre.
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
const migration = read('supabase/migrations/20261231200000_smyl_leads_captura_automatica.sql');

test('contrato de código: aditiva, sin borrar, a prueba de fallos, sin permisos para el navegador', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdelete\s+from\b|\btruncate\b|\bdrop\s+table\b|\bdrop\s+column\b/i);
  assert.doesNotMatch(code, /grant [^;]* to [^;]*\b(anon|authenticated)\b/i);
  assert.match(code, /exception when others then/);
  assert.match(code, /security definer set search_path = pg_catalog, public/);
  assert.match(code, /revoke all on function public\.smyl_platform_lead_from_tenant\(\) from public, anon, authenticated/);
  assert.match(code, /^\s*begin;/m);
  assert.match(code, /commit;\s*$/);
});

test('PostgreSQL: registro → prospecto', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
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
  await exec(read('supabase/migrations/20261228100000_smyl_tenant_internal_flag.sql'));
  await exec(migration);
  await exec(migration); // idempotente
  await exec('grant all on all tables in schema public, auth to service_role; alter role service_role bypassrls');
  await exec('grant select, insert, update on camila_tenants to authenticated');
  await exec('create policy t_own_ins on camila_tenants for insert to authenticated with check (id = auth.uid())');
  await exec('create policy t_own_sel on camila_tenants for select to authenticated using (id = auth.uid())');
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20261231200000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');

  const tenant = async (nombre, email, extra = '') => {
    const id = uuid();
    await exec('reset role');
    await q('insert into auth.users(id) values($1)', [id]);
    await q(`insert into camila_tenants(id,nombre,email${extra ? ',' + extra.split('=')[0] : ''}) values($1,$2,$3${extra ? ',' + extra.split('=')[1] : ''})`, [id, nombre, email]);
    return id;
  };
  const leads = async (email) => (await q('select * from smyl_platform_leads where lower(email)=$1 order by created_at', [email.toLowerCase()])).rows;
  const audits = async (leadId) => (await q('select action, actor, before, after from smyl_platform_audit where lead_id=$1 order by id', [leadId])).rows;

  await t.test('crea un prospecto desde el registro y lo audita', async () => {
    const id = await tenant('  Clínica Sonrisa  ', ' Dra.Nueva@Clinica.MX ');
    const [l, ...resto] = await leads('dra.nueva@clinica.mx');
    assert.equal(resto.length, 0);
    assert.deepEqual({ nombre: l.nombre, clinica: l.clinica, email: l.email, origen: l.origen, etapa: l.etapa, tenant_id: l.tenant_id, notas: l.notas },
      { nombre: 'Clínica Sonrisa', clinica: 'Clínica Sonrisa', email: 'dra.nueva@clinica.mx', origen: 'registro', etapa: 'prueba', tenant_id: id, notas: 'Alta automática por registro.' });
    const a = await audits(l.id);
    assert.equal(a.length, 1);
    assert.equal(a[0].action, 'lead_create'); assert.equal(a[0].actor, 'sistema: registro'); assert.equal(a[0].before, null);
  });

  await t.test('sin nombre usa el correo como nombre', async () => {
    await tenant('', 'sinnombre@clinica.mx');
    const [l] = await leads('sinnombre@clinica.mx');
    assert.equal(l.nombre, 'sinnombre@clinica.mx'); assert.equal(l.clinica, '');
  });

  await t.test('enlaza un prospecto existente por correo (otras mayúsculas) y lo pasa a prueba sin tocar el resto', async () => {
    await exec('reset role');
    const { rows: [ex] } = await q("insert into smyl_platform_leads(nombre,clinica,email,telefono,origen,etapa,notas) values('Dr. Pérez','Dental Pérez','Perez@Dental.MX','5551234567','sitio','demo','Quiere demo') returning *");
    const id = await tenant('Dental Pérez SA', 'PEREZ@dental.mx');
    const ls = await leads('perez@dental.mx');
    assert.equal(ls.length, 1, 'no duplica');
    assert.equal(ls[0].id, ex.id);
    assert.deepEqual({ e: ls[0].etapa, t: ls[0].tenant_id, o: ls[0].origen, n: ls[0].nombre, c: ls[0].clinica, no: ls[0].notas, tel: ls[0].telefono },
      { e: 'prueba', t: id, o: 'sitio', n: 'Dr. Pérez', c: 'Dental Pérez', no: 'Quiere demo', tel: '5551234567' });
    assert.ok(new Date(ls[0].updated_at) >= new Date(ex.updated_at));
    const a = await audits(ex.id);
    assert.equal(a.length, 1); assert.equal(a[0].action, 'lead_update'); assert.equal(a[0].actor, 'sistema: registro');
  });

  await t.test('no regresa etapas avanzadas ni pisa una clínica ya enlazada', async () => {
    await exec('reset role');
    const previo = await tenant('Previa', 'previa@x.mx');
    for (const etapa of ['convertido', 'prueba']) {
      const email = `${etapa}@avanzado.mx`;
      await q("insert into smyl_platform_leads(nombre,email,origen,etapa,tenant_id) values('Contacto',$1,'otro',$2,$3)", [email, etapa, previo]);
      const id = await tenant('Otra', email.toUpperCase());
      const [l] = await leads(email);
      assert.equal(l.etapa, etapa); assert.equal(l.tenant_id, previo, 'conserva la clínica ya enlazada');
      assert.notEqual(l.tenant_id, id);
    }
    await q("insert into smyl_platform_leads(nombre,email,origen,etapa) values('Cerrado','cerrado@x.mx','otro','convertido')");
    const id = await tenant('Cerrada', 'cerrado@x.mx');
    const [c] = await leads('cerrado@x.mx');
    assert.equal(c.etapa, 'convertido'); assert.equal(c.tenant_id, id, 'enlaza si estaba nulo, sin cambiar la etapa');
  });

  await t.test('un prospecto descartado no se reutiliza: se crea uno nuevo', async () => {
    await exec('reset role');
    await q("insert into smyl_platform_leads(nombre,email,origen,etapa) values('Viejo','volvio@x.mx','otro','descartado')");
    await tenant('Volvió', 'volvio@x.mx');
    const ls = await leads('volvio@x.mx');
    assert.deepEqual(ls.map((l) => l.etapa).sort(), ['descartado', 'prueba']);
    assert.equal(ls.find((l) => l.etapa === 'descartado').tenant_id, null);
  });

  await t.test('ignora correos vacíos, .invalid e internas', async () => {
    const antes = (await q('select count(*)::int n from smyl_platform_leads')).rows[0].n;
    await tenant('Vacía', '');
    await tenant('Bot', 'bot@example.invalid');
    await tenant('Bot2', 'BOT@MAIL.EXAMPLE.INVALID');
    await tenant('Interna', 'interna@smyl.mx', 'is_internal=true');
    assert.equal((await q('select count(*)::int n from smyl_platform_leads')).rows[0].n, antes);
    assert.equal((await q("select count(*)::int n from camila_tenants where email in ('interna@smyl.mx')")).rows[0].n, 1, 'las clínicas sí se crearon');
  });

  await t.test('un nombre de 300 caracteres no rompe el alta y se recorta', async () => {
    const id = await tenant('N'.repeat(300), 'largo@x.mx');
    assert.equal((await q('select count(*)::int n from camila_tenants where id=$1', [id])).rows[0].n, 1);
    const [l] = await leads('largo@x.mx');
    assert.equal(l.nombre.length, 120); assert.equal(l.clinica.length, 160);
  });

  await t.test('un correo larguísimo (el prospecto no cabe) no rompe el alta de la clínica', async () => {
    const id = await tenant('Correo largo', 'a'.repeat(210) + '@x.mx');
    assert.equal((await q('select count(*)::int n from camila_tenants where id=$1', [id])).rows[0].n, 1);
    assert.equal((await leads('a'.repeat(210) + '@x.mx')).length, 0);
  });

  await t.test('carrera / fallo de la bitácora o de la tabla no impiden el registro', async () => {
    await exec('reset role');
    // Sin bitácora el insert del prospecto falla: la clínica debe crearse igual.
    await exec('alter table smyl_platform_audit rename to smyl_platform_audit_x');
    const id = await tenant('Sin bitácora', 'sinbitacora@x.mx');
    await exec('alter table smyl_platform_audit_x rename to smyl_platform_audit');
    assert.equal((await q('select count(*)::int n from camila_tenants where id=$1', [id])).rows[0].n, 1, 'la clínica se creó');
    assert.equal((await leads('sinbitacora@x.mx')).length, 0, 'el prospecto se revirtió junto con el fallo');
    // Carrera: el índice único salta (23505) al insertar; se simula con un índice único temporal sobre el nombre.
    await exec("create unique index tmp_carrera_uidx on smyl_platform_leads (nombre) where nombre = 'Dup'");
    await q("insert into smyl_platform_leads(nombre,email,origen,etapa) values('Dup','otro-dup@x.mx','otro','nuevo')");
    const id2 = await tenant('Dup', 'dup@x.mx');
    await exec('drop index tmp_carrera_uidx');
    assert.equal((await q('select count(*)::int n from camila_tenants where id=$1', [id2])).rows[0].n, 1);
    assert.equal((await leads('dup@x.mx')).length, 0);
  });

  await t.test('un titular (authenticated) que se registra dispara el prospecto aunque no tenga permisos sobre la tabla', async () => {
    await exec('reset role');
    const id = uuid();
    await q('insert into auth.users(id) values($1)', [id]);
    await exec('set role authenticated');
    await exec(`set request.jwt.claim.sub = '${id}'`);
    await q("insert into camila_tenants(id,nombre,email) values($1,'Clínica Web','web@clinica.mx')", [id]);
    await exec('reset role');
    const [l] = await leads('web@clinica.mx');
    assert.equal(l.tenant_id, id); assert.equal(l.etapa, 'prueba');
    await exec('set role authenticated');
    await assert.rejects(q('select * from smyl_platform_leads'), /permission denied/);
    await assert.rejects(q('select smyl_platform_lead_from_tenant()'), /permission denied|trigger/);
    await exec('reset role');
  });
});
