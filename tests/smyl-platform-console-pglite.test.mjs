// Consola de la plataforma (migración 20261217110000): solo el rol de servicio; sin datos clínicos ni configuración; bitácora de solo agregado.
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
const migration = read('supabase/migrations/20261217110000_smyl_platform_console.sql');

test('contrato de código: la migración no toca datos clínicos ni devuelve configuración', () => {
  const code = migration.replace(/--.*$/gm, '');
  assert.doesNotMatch(code, /\bdelete\s+from\b|\btruncate\s+table\b|\bdrop\s+table\b/i);
  assert.doesNotMatch(code, /'config'\s*,|\bt\.config\s*[,)]\s*$/m, 'config no se devuelve');
  assert.doesNotMatch(code, /to_jsonb\(t\)|row_to_json\(t\)/i, 'la fila de la clínica no se serializa completa');
  assert.doesNotMatch(code, /create policy/i, 'sin políticas: nadie del navegador');
  assert.doesNotMatch(code, /grant [^;]* to [^;]*\b(anon|authenticated)\b/i);
  assert.equal((code.match(/security definer set search_path = pg_catalog, public/g) || []).length >= 4, true);
});

test('PostgreSQL: consola de plataforma solo con rol de servicio, conteos sin config, bitácora inmutable', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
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
  await exec(read('supabase/migrations/20261026240000_smyl_security_tenant_quota_guard.sql')); // el guardián real: la función debe poder cambiar activo pese a él
  await exec(read('supabase/migrations/20261123140000_smyl_openpay_billing.sql'));
  await exec(migration);
  await exec(migration); // idempotente
  // Supabase concede todo a service_role por privilegios por defecto; así la inmutabilidad la prueba el trigger y no la falta de permiso.
  await exec('grant all on all tables in schema public, auth to service_role; alter role service_role bypassrls');
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20261217110000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');

  const A = uuid(), B = uuid(), staffA = uuid(), staffB = uuid();
  await q('insert into auth.users(id,last_sign_in_at) values($1,$5),($2,$6),($3,$7),($4,null)', [A, B, staffA, staffB, '2026-12-01T10:00:00Z', '2026-11-01T10:00:00Z', '2026-12-05T10:00:00Z']);
  const SECRET_KEY = 'CIPHERTEXT-SUPER-SECRETO-123';
  await q(`insert into camila_tenants(id,nombre,email,plan,vence_en,created_at,config) values
    ($1,'Clínica A','a@a.mx','premium','2027-01-01T00:00:00Z','2026-10-01T00:00:00Z',$3::jsonb),
    ($2,'Clínica B','b@b.mx','esencial','2026-11-30T00:00:00Z','2026-11-01T00:00:00Z','{"integraciones":{"lana":{"estado":"x"}},"otro":"valor-privado"}'::jsonb)`,
  [A, B, JSON.stringify({ integraciones: { lana: { api_key_ciphertext: SECRET_KEY, api_key_iv: 'iv', fingerprint: 'fp', lana_tenant_id: 'L1' } }, rfc: 'XAXX010101000' })]);
  await q("insert into camila_usuarios(id,tenant_id,rol,activo) values($1,$1,'dueño',true),($2,$1,'staff',true),($3,$4,'dueño',true),($5,$4,'staff',false)", [A, staffA, B, B, staffB]);
  await q('update camila_usuarios set id=id where false');
  await q("insert into smyl_branches(tenant_id,name,active) values($1,'Matriz',true),($1,'Norte',true),($1,'Cerrada',false),($2,'Única',true)", [A, B]);
  await q("insert into camila_pacientes(tenant_id,nombre) values($1,'Paciente Uno'),($1,'Paciente Dos'),($1,'Paciente Tres')", [A]);
  await q(`insert into smyl_billing_subscriptions(tenant_id,environment,openpay_subscription_id,plan_key,periodo,status,cancel_at_period_end,next_charge_date,period_end_date) values
    ($1,'sandbox','sub_sbx_1','esencial','mensual','active',false,'2026-12-20','2027-01-20'),
    ($1,'production','sub_prod_1','premium','anual','past_due',true,'2026-12-15','2027-12-15')`, [A]);

  const as = async (role) => { await exec('reset role'); await exec('set role ' + role); };
  const one = async (sql, args = []) => Object.values((await q(sql, args)).rows[0] ?? {})[0] ?? null;
  const denied = (p) => assert.rejects(p, { code: '42501' });
  const FNS = ['smyl_platform_clinics()', 'smyl_platform_leads_list()', "smyl_platform_set_tenant_active('" + A + "',false,'motivo','x')", "smyl_platform_lead_save('{}'::jsonb,'x')"];

  await t.test('anon y authenticated: ni tablas ni funciones', async () => {
    for (const role of ['authenticated', 'anon']) {
      await as(role);
      await denied(q('select * from smyl_platform_leads'));
      await denied(q('select * from smyl_platform_audit'));
      await denied(q("insert into smyl_platform_leads(nombre,email) values('x','x@x.mx')"));
      for (const f of FNS) await denied(q('select ' + f));
    }
    await exec('reset role');
    for (const f of ['smyl_platform_clinics()', 'smyl_platform_leads_list()', 'smyl_platform_set_tenant_active(uuid,boolean,text,text)', 'smyl_platform_lead_save(jsonb,text)'])
      for (const [role, want] of [['anon', false], ['authenticated', false], ['service_role', true]])
        assert.equal((await q(`select has_function_privilege('${role}','public.${f}','execute') ok`)).rows[0].ok, want, `${f} ${role}`);
    for (const tbl of ['smyl_platform_leads', 'smyl_platform_audit'])
      assert.equal((await q('select relrowsecurity r from pg_class where oid = $1::regclass', ['public.' + tbl])).rows[0].r, true, tbl + ' con RLS');
    assert.equal((await q("select count(*)::int n from pg_policies where tablename in ('smyl_platform_leads','smyl_platform_audit')")).rows[0].n, 0, 'sin políticas');
  });

  await t.test('clinics(): una entrada por clínica con conteos, última actividad y facturación; nunca config', async () => {
    await as('service_role');
    const list = await one('select smyl_platform_clinics()');
    assert.equal(list.length, 2);
    const a = list.find((c) => c.id === A), b = list.find((c) => c.id === B);
    assert.deepEqual(list.map((c) => c.id), [B, A], 'más reciente primero');
    assert.deepEqual({ nombre: a.nombre, email: a.email, plan: a.plan, activo: a.activo, branches: a.branches, team: a.team, patients: a.patients, lana: a.lana_connected }, { nombre: 'Clínica A', email: 'a@a.mx', plan: 'premium', activo: true, branches: 2, team: 2, patients: 3, lana: true });
    assert.equal(new Date(a.last_activity).toISOString(), '2026-12-05T10:00:00.000Z', 'el máximo entre titular y personal');
    assert.deepEqual(a.billing, { environment: 'production', status: 'past_due', plan_key: 'premium', periodo: 'anual', next_charge_date: '2026-12-15', period_end_date: '2027-12-15', cancel_at_period_end: true }, 'prefiere producción');
    assert.deepEqual({ branches: b.branches, team: b.team, patients: b.patients, lana: b.lana_connected, billing: b.billing }, { branches: 1, team: 1, patients: 0, lana: false, billing: null }, 'link incompleto de LANA = no conectada; sin facturación = null');
    assert.equal(new Date(b.last_activity).toISOString(), '2026-11-01T10:00:00.000Z');
    const text = JSON.stringify(list);
    for (const leak of [SECRET_KEY, 'XAXX010101000', 'valor-privado', 'Paciente', 'fingerprint', 'config']) assert.equal(text.includes(leak), false, 'no filtra ' + leak);
    assert.deepEqual(Object.keys(a).sort(), ['activo', 'billing', 'branches', 'created_at', 'email', 'id', 'lana_connected', 'last_activity', 'nombre', 'patients', 'plan', 'team', 'vence_en']);
    await exec('reset role');
    await q('update camila_usuarios set activo=false where id=$1', [staffA]);
    await as('service_role');
    assert.equal(new Date((await one('select smyl_platform_clinics()')).find((c) => c.id === A).last_activity).toISOString(), '2026-12-01T10:00:00.000Z', 'el personal inactivo no cuenta');
    await exec('reset role');
    await q('update camila_usuarios set activo=true where id=$1', [staffA]);
    await q('delete from smyl_billing_subscriptions where environment=$1', ['production']);
    await as('service_role');
    assert.equal((await one('select smyl_platform_clinics()')).find((c) => c.id === A).billing.environment, 'sandbox', 'sin producción usa sandbox');
  });

  await t.test('set_tenant_active: suspende, reactiva, audita; mismo estado no hace nada; valida', async () => {
    await as('service_role');
    assert.deepEqual(await one("select smyl_platform_set_tenant_active($1,false,'  Impago 90 días ','ricardo@lana')", [A]), { changed: true, activo: false });
    assert.equal(await one('select activo from camila_tenants where id=$1', [A]), false);
    assert.deepEqual(await one("select smyl_platform_set_tenant_active($1,false,'otra vez','ricardo@lana')", [A]), { changed: false, activo: false });
    assert.equal(await one('select count(*)::int from smyl_platform_audit where tenant_id=$1', [A]), 1, 'el no-op no audita');
    assert.deepEqual(await one("select smyl_platform_set_tenant_active($1,true,'Pagó','ricardo@lana')", [A]), { changed: true, activo: true });
    const rows = (await q('select action, actor, motivo, before, after from smyl_platform_audit where tenant_id=$1 order by id', [A])).rows;
    assert.deepEqual(rows, [
      { action: 'clinic_suspend', actor: 'ricardo@lana', motivo: 'Impago 90 días', before: { activo: true }, after: { activo: false } },
      { action: 'clinic_reactivate', actor: 'ricardo@lana', motivo: 'Pagó', before: { activo: false }, after: { activo: true } },
    ]);
    await assert.rejects(q("select smyl_platform_set_tenant_active($1,false,'ab','x')", [A]), { code: '22023' });
    await assert.rejects(q("select smyl_platform_set_tenant_active($1,false,'   ','x')", [A]), { code: '22023' });
    await assert.rejects(q("select smyl_platform_set_tenant_active($1,false,'motivo','  ')", [A]), { code: '22023' });
    await assert.rejects(q("select smyl_platform_set_tenant_active($1,null,'motivo','x')", [A]), { code: '22023' });
    await assert.rejects(q("select smyl_platform_set_tenant_active($1,false,'motivo','x')", [uuid()]), { code: 'P0002' });
    assert.equal(await one('select activo from camila_tenants where id=$1', [A]), true, 'los rechazos no cambian nada');
  });

  await t.test('la bitácora solo se agrega: UPDATE, DELETE y TRUNCATE fallan', async () => {
    await exec('reset role');
    await assert.rejects(q("update smyl_platform_audit set motivo='x'"), { code: '55000' });
    await assert.rejects(q('delete from smyl_platform_audit'), { code: '55000' });
    await assert.rejects(q('truncate smyl_platform_audit'), { code: '55000' });
    await as('service_role');
    await assert.rejects(q("update smyl_platform_audit set actor='otro'"), { code: '55000' });
    await assert.rejects(q('delete from smyl_platform_audit'), { code: '55000' });
  });

  await t.test('lead_save: alta, edición con lista blanca y bitácora; valida etapa, tenant y contacto', async () => {
    await as('service_role');
    const lead = await one(`select smyl_platform_lead_save($1::jsonb,'ricardo@lana')`, [JSON.stringify({ nombre: '  Dra. Ana ', clinica: 'Sonrisas', email: 'ANA@Sonrisas.mx', origen: 'whatsapp', id: null, created_at: '2000-01-01', hack: 'x' })]);
    assert.deepEqual({ nombre: lead.nombre, clinica: lead.clinica, email: lead.email, origen: lead.origen, etapa: lead.etapa, tenant_id: lead.tenant_id, telefono: lead.telefono }, { nombre: 'Dra. Ana', clinica: 'Sonrisas', email: 'ana@sonrisas.mx', origen: 'whatsapp', etapa: 'nuevo', tenant_id: null, telefono: '' });
    assert.notEqual(lead.created_at.slice(0, 4), '2000', 'created_at no se acepta del exterior');
    assert.equal('hack' in lead, false);
    const upd = await one(`select smyl_platform_lead_save($1::jsonb,'ricardo@lana')`, [JSON.stringify({ id: lead.id, etapa: 'demo', demo_at: '2026-12-20T16:00:00Z', tenant_id: B, siguiente_accion: 'Llamar el lunes', id2: 1, created_at: '1999-01-01' })]);
    assert.deepEqual({ etapa: upd.etapa, tenant_id: upd.tenant_id, nombre: upd.nombre, email: upd.email, sig: upd.siguiente_accion, created: upd.created_at }, { etapa: 'demo', tenant_id: B, nombre: 'Dra. Ana', email: 'ana@sonrisas.mx', sig: 'Llamar el lunes', created: lead.created_at }, 'solo cambia lo enviado');
    assert.equal(new Date(upd.demo_at).toISOString(), '2026-12-20T16:00:00.000Z');
    const audit = (await q("select action, lead_id, before, after from smyl_platform_audit where lead_id=$1 order by id", [lead.id])).rows;
    assert.deepEqual(audit.map((r) => r.action), ['lead_create', 'lead_update']);
    assert.equal(audit[0].before, null);
    assert.equal(audit[1].before.etapa, 'nuevo'); assert.equal(audit[1].after.etapa, 'demo');
    assert.deepEqual(Object.keys(audit[1].after).sort(), ['ciudad', 'clinica', 'demo_at', 'email', 'etapa', 'nombre', 'notas', 'origen', 'siguiente_accion', 'telefono', 'tenant_id']);
    const listed = await one('select smyl_platform_leads_list()');
    assert.equal(listed.length, 1); assert.equal(listed[0].id, lead.id);

    // Edición sin cambios: ni updated_at ni bitácora
    const auditN = await one('select count(*)::int from smyl_platform_audit');
    const stamp = await one('select updated_at::text from smyl_platform_leads where id=$1', [lead.id]);
    for (const same of [{ id: lead.id }, { id: lead.id, nombre: 'Dra. Ana', etapa: 'demo', email: 'ANA@sonrisas.mx', tenant_id: B, demo_at: '2026-12-20T16:00:00Z', hack: 1 }]) {
      const r = await one(`select smyl_platform_lead_save($1::jsonb,'ricardo@lana')`, [JSON.stringify(same)]);
      assert.equal(r.id, lead.id); assert.equal(r.etapa, 'demo'); assert.equal(r.updated_at, upd.updated_at);
    }
    assert.equal(await one('select count(*)::int from smyl_platform_audit'), auditN, 'sin cambios no hay bitácora');
    assert.equal(await one('select updated_at::text from smyl_platform_leads where id=$1', [lead.id]), stamp, 'updated_at no se mueve');

    const before = await one('select count(*)::int from smyl_platform_audit');
    const bad = (p, code) => assert.rejects(p, { code });
    await bad(q(`select smyl_platform_lead_save($1::jsonb,'x')`, [JSON.stringify({ id: lead.id, etapa: 'ganado' })]), '23514');
    await bad(q(`select smyl_platform_lead_save($1::jsonb,'x')`, [JSON.stringify({ nombre: 'X', email: 'x@x.mx', origen: 'tv' })]), '23514');
    await bad(q(`select smyl_platform_lead_save($1::jsonb,'x')`, [JSON.stringify({ nombre: 'X' })]), '23514');
    await bad(q(`select smyl_platform_lead_save($1::jsonb,'x')`, [JSON.stringify({ nombre: ' ', email: 'x@x.mx' })]), '23514');
    await bad(q(`select smyl_platform_lead_save($1::jsonb,'x')`, [JSON.stringify({ nombre: 'X', email: 'x@x.mx', notas: 'n'.repeat(2001) })]), '23514');
    await bad(q(`select smyl_platform_lead_save($1::jsonb,'x')`, [JSON.stringify({ nombre: 'X', email: 'x@x.mx', tenant_id: uuid() })]), 'P0002');
    await bad(q(`select smyl_platform_lead_save($1::jsonb,'x')`, [JSON.stringify({ id: uuid(), nombre: 'X' })]), 'P0002');
    await bad(q(`select smyl_platform_lead_save($1::jsonb,'x')`, [JSON.stringify({ nombre: 'Otra', email: 'ANA@sonrisas.mx' })]), '23505');
    await bad(q(`select smyl_platform_lead_save($1::jsonb,'  ')`, [JSON.stringify({ nombre: 'X', email: 'x@x.mx' })]), '22023');
    await bad(q(`select smyl_platform_lead_save('[]'::jsonb,'x')`), '22023');
    assert.equal(await one('select count(*)::int from smyl_platform_audit'), before, 'los rechazos no dejan bitácora ni filas');
    // descartar libera el correo
    await q(`select smyl_platform_lead_save($1::jsonb,'x')`, [JSON.stringify({ id: lead.id, etapa: 'descartado' })]);
    assert.equal((await one(`select smyl_platform_lead_save($1::jsonb,'x')`, [JSON.stringify({ nombre: 'Nueva', email: 'ana@sonrisas.mx' })])).etapa, 'nuevo');
  });

  await t.test('al borrarse la clínica, el prospecto se conserva sin vínculo y la bitácora permanece', async () => {
    await exec('reset role');
    const auditBefore = await one('select count(*)::int from smyl_platform_audit');
    await q('delete from camila_tenants where id=$1', [B]);
    assert.equal(await one('select count(*)::int from smyl_platform_leads where tenant_id is not null'), 0);
    assert.equal(await one('select count(*)::int from smyl_platform_leads'), 2);
    assert.equal(await one('select count(*)::int from smyl_platform_audit'), auditBefore);
  });
});
