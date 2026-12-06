// Consulta · cuenta por cobrar lista: smyl_post_consulta_charges (migración 20270118100000) en Postgres real en memoria (PGlite).
// Requiere @electric-sql/pglite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test tests/smyl-consulta-cargos-pglite.test.mjs
// Los datos son sintéticos. PGlite atiende una sola conexión: la prueba "concurrente" lanza dos llamadas a la vez, pero PGlite las
// serializa, así que NO prueba una carrera real entre dos conexiones (eso lo cubre el índice único, probado con mutación).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const read = file => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
async function loadPglite() {
  try { return await import('@electric-sql/pglite'); } catch (e) {}
  const dir = process.env.SMYL_PGLITE_DIR;
  if (!dir) return null;
  try { return await import(pathToFileURL(createRequire(path.join(dir, 'noop.js')).resolve('@electric-sql/pglite')).href); } catch (e) { return null; }
}
const pglite = await loadPglite();
if (!pglite && process.env.SMYL_REQUIRE_PGLITE === '1') throw new Error('SMYL_REQUIRE_PGLITE=1 pero @electric-sql/pglite no está disponible.');
const skip = pglite ? false : 'Instala @electric-sql/pglite o define SMYL_PGLITE_DIR para correr esta suite.';

// Mutaciones: SMYL_MUTATE=quita_indice|quita_lock|quita_permiso|quita_alcance|quita_estado|quita_guard prueba que la suite cae.
const MUTATE = process.env.SMYL_MUTATE || '';
let migrationSql = read('supabase/migrations/20270118100000_smyl_consulta_cargos.sql');
const mutate = (from, to) => { assert.ok(migrationSql.includes(from), 'mutación no aplicable: ' + from); migrationSql = migrationSql.replace(from, to); };
if (MUTATE === 'quita_indice') mutate('create unique index if not exists smyl_finance_charges_consulta_once_idx', 'create index if not exists smyl_finance_charges_consulta_once_idx');
if (MUTATE === 'quita_lock') mutate('perform pg_advisory_xact_lock(', 'perform (');
if (MUTATE === 'quita_permiso') mutate("or not (public.smyl_has_permission(v_tenant, 'clinical.write') or public.smyl_has_permission(v_tenant, 'finance.manage'))", 'or false');
if (MUTATE === 'quita_alcance') mutate("or not public.smyl_can_access_schedule_row(v_tenant, v_appt.branch_id, v_appt.professional_id, v_appt.patient_id)", '');
if (MUTATE === 'quita_estado') mutate("if v_appt.status not in ('arrived', 'in_progress', 'completed') then", 'if false then');
if (MUTATE === 'quita_guard') mutate("if new.origin='consulta' and coalesce(current_setting('smyl.consulta_charge', true),'')='1' then return new; end if;", 'null;');
if (MUTATE === 'quita_setting_guard') mutate("and coalesce(current_setting('smyl.consulta_charge', true),'')='1' then", 'then');
if (MUTATE === 'quita_setting_fn') mutate("perform set_config('smyl.consulta_charge', '1', true);", 'null;');
if (MUTATE === 'no_limpia_setting') mutate("perform set_config('smyl.consulta_charge', '', true);", 'null;');
if (MUTATE === 'quita_ventana') { mutate("< now() - interval '14 days'", "< now() - interval '14000 days'"); mutate("(now() at time zone 'America/Mexico_City')::date then", "(now() at time zone 'America/Mexico_City')::date + 9999 then"); }
if (MUTATE === 'quita_manual_flag') mutate("c.origin is distinct from 'consulta'", 'false');

const U = { A: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', B: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', dentist: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1', dentistFin: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2',
  cashier: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1', branchOnly: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', ownOnly: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2', nobody: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee3' };
const R = n => `f1000000-0000-4000-8000-00000000000${n}`;
const B1 = '60000000-0000-4000-8000-000000000001', B2 = '60000000-0000-4000-8000-000000000002';
const P1 = '11111111-1111-4111-8111-111111111111', PB = '33333333-3333-4333-8333-333333333333';
const S = { rate: '50000000-0000-4000-8000-000000000001', exempt: '50000000-0000-4000-8000-000000000002', pending: '50000000-0000-4000-8000-000000000003', noPrice: '50000000-0000-4000-8000-000000000004',
  inactive: '50000000-0000-4000-8000-000000000005', other: '50000000-0000-4000-8000-000000000006', exempt2: '50000000-0000-4000-8000-000000000007' };
const u = n => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const uk = () => crypto.randomUUID();

let db, exec, as, asServer, seq = 100;
const rows = async q => (await db.query(q)).rows;
const call = (apt, services, key = uk()) => db.query(`select public.smyl_post_consulta_charges('${apt}', array[${services.map(s => `'${s}'::uuid`).join(',')}]::uuid[], '${key}') r`).then(x => x.rows[0].r);
const fails = async (fn, re, code) => assert.rejects(fn, e => (re ? re.test(e.message) : true) && (code ? e.code === code || e.message.includes(code) : true));
async function appt(status = 'arrived', { branch = B1, patient = P1, service = null, professional = null, tenant = U.A, startsAt = 'now()' } = {}) {
  const id = u(++seq);
  await asServer();
  await exec(`insert into public.smyl_appointments(id,tenant_id,patient_id,branch_id,professional_id,status,service_id,starts_at) values ('${id}','${tenant}','${patient}','${branch}',${professional ? `'${professional}'` : 'null'},'${status}',${service ? `'${service}'` : 'null'},${startsAt})`);
  return id;
}

if (!skip) {
  db = new pglite.PGlite();
  exec = q => db.exec(q);
  as = uid => exec(`select set_config('request.jwt.claim.sub','${uid}',false), set_config('request.jwt.claim.role','authenticated',false); set role authenticated;`);
  asServer = () => exec(`reset role; select set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claim.role','service_role',false);`);
  await exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await exec(`create or replace function auth.role() returns text language sql stable as $f$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'authenticated') $f$;`);
  await exec(`
    alter table public.smyl_appointments add column if not exists service_id uuid;
    do $$ begin if not exists (select 1 from pg_constraint where conrelid='public.smyl_appointments'::regclass and contype in ('u','p') and array_length(conkey,1)=2) then alter table public.smyl_appointments add unique (tenant_id,id); end if; end $$;
    create table public.smyl_services (id uuid primary key, tenant_id uuid not null references public.camila_tenants(id), name text not null, patient_name text, category text, specialty text,
      scope_type text not null default 'session', pricing_mode text not null default 'fixed', reference_price numeric(12,2), currency text not null default 'MXN',
      sat_product_service_code text, sat_unit_code text, tax_object_code text, fiscal_status text not null default 'pending', tax_treatment text not null default 'pending', tax_rate numeric(7,6),
      catalog_revision integer not null default 1, active boolean not null default true, unique (tenant_id,id));
    create table public.smyl_service_branch_prices (tenant_id uuid not null, service_id uuid not null, branch_id uuid not null, price numeric(12,2) not null, primary key (tenant_id,service_id,branch_id));
    create table public.smyl_appointment_no_charge (tenant_id uuid not null, appointment_id uuid not null, reason text not null default 'review', primary key (tenant_id,appointment_id));
    create table public.smyl_appointment_quote_links (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, appointment_id uuid not null, patient_id uuid not null, proposal_id uuid not null, proposal_revision integer not null default 1, proposal_item_id text not null, unique (tenant_id,appointment_id,proposal_item_id));
    alter table public.smyl_finance_charges alter column status set default 'open';
    alter table public.smyl_finance_charges add column appointment_id uuid, add column service_id uuid, add column proposal_id uuid, add column proposal_item_id text, add column proposal_revision integer,
      add column idempotency_key uuid not null default gen_random_uuid(), add column concept text, add column quantity numeric(10,3) not null default 1, add column unit_price numeric(12,2) not null default 0,
      add column discount_amount numeric(12,2) not null default 0, add column tax_amount numeric(12,2) not null default 0, add column total_amount numeric(12,2) not null default 0, add column due_on date,
      add column void_reason text not null default '', add column created_by uuid, add column voided_by uuid, add column service_revision integer, add column service_snapshot jsonb;
    alter table public.smyl_finance_charges add unique (tenant_id, idempotency_key);
    create or replace function public.smyl_can_access_schedule_row(p_tenant uuid,p_branch uuid,p_professional uuid,p_patient uuid default null) returns boolean language plpgsql stable security definer set search_path=pg_catalog,public as $f$
    declare v_scope text:=public.smyl_effective_scope(p_tenant,'schedule'); v_own uuid:=public.smyl_current_professional_id(p_tenant);
    begin
      if v_scope='clinic' then return true; end if;
      if v_scope='branches' then return exists(select 1 from public.smyl_member_branches mb where mb.tenant_id=p_tenant and mb.user_id=auth.uid() and mb.branch_id=p_branch); end if;
      if v_scope='care_team' and p_patient is not null and public.smyl_can_access_patient(p_tenant,p_patient,'clinical') then return true; end if;
      return v_own is not null and p_professional=v_own;
    end $f$;
    create or replace function public.smyl_can_access_finance_patient(p_tenant uuid,p_patient uuid,p_branch uuid default null) returns boolean language sql stable security definer set search_path=pg_catalog,public as $f$
      select public.smyl_effective_scope(p_tenant,'finance')='clinic' $f$;
    create or replace function public.smyl_can_access_finance_branch(p_tenant uuid,p_branch uuid) returns boolean language sql stable as $f$ select true $f$;
    create trigger smyl_finance_charges_scope_guard before insert or update on public.smyl_finance_charges for each row execute function public.smyl_guard_finance_scope_write();
  `.replace('create trigger smyl_finance_charges_scope_guard before insert or update on public.smyl_finance_charges for each row execute function public.smyl_guard_finance_scope_write();', ''));
  // Guard original (tal como está desplegado, 20261015050000) y su trigger, antes de la migración nueva.
  const old = read('supabase/migrations/20261015050000_smyl_chat_finance_scopes.sql');
  const g0 = old.indexOf('create or replace function public.smyl_guard_finance_scope_write()');
  await exec(old.slice(g0, old.indexOf('create trigger smyl_finance_charges_scope_guard', g0)));
  await exec('create trigger smyl_finance_charges_scope_guard before insert or update on public.smyl_finance_charges for each row execute function public.smyl_guard_finance_scope_write();');
  await exec(read('supabase/migrations/20261108110000_smyl_charge_fiscal_snapshot.sql')); // smyl_post_charge real
  await exec(migrationSql);
  await exec(migrationSql); // idempotente
  await exec(`
    insert into auth.users(id) values ('${Object.values(U).join("'),('")}');
    insert into public.camila_tenants(id,nombre) values ('${U.A}','Clínica A'),('${U.B}','Clínica B');
    insert into public.camila_usuarios(id,tenant_id,rol,activo) values ${['dentist', 'dentistFin', 'cashier', 'branchOnly', 'ownOnly', 'nobody'].map(k => `('${U[k]}','${U.A}','staff',true)`).join(',')};
    insert into public.smyl_branches(id,tenant_id,name) values ('${B1}','${U.A}','Centro'),('${B2}','${U.A}','Norte');
    insert into public.smyl_roles(id,tenant_id,code,name,active) values ('${R(1)}','${U.A}','dentista','Dentista',true),('${R(2)}','${U.A}','dentista_fin','Dentista con lectura de cobros',true),('${R(3)}','${U.A}','caja','Caja',true),
      ('${R(4)}','${U.A}','sucursal','Sucursal',true),('${R(5)}','${U.A}','propio','Propio',true),('${R(6)}','${U.A}','nada','Nada',true);
    insert into public.smyl_role_permissions(tenant_id,role_id,permission_key) values
      ('${U.A}','${R(1)}','clinical.write'),('${U.A}','${R(1)}','clinical.read'),
      ('${U.A}','${R(2)}','clinical.write'),('${U.A}','${R(2)}','finance.read'),
      ('${U.A}','${R(3)}','finance.manage'),('${U.A}','${R(3)}','finance.read'),
      ('${U.A}','${R(4)}','clinical.write'),('${U.A}','${R(5)}','clinical.write');
    insert into public.smyl_member_roles(tenant_id,user_id,role_id) values ('${U.A}','${U.dentist}','${R(1)}'),('${U.A}','${U.dentistFin}','${R(2)}'),('${U.A}','${U.cashier}','${R(3)}'),
      ('${U.A}','${U.branchOnly}','${R(4)}'),('${U.A}','${U.ownOnly}','${R(5)}'),('${U.A}','${U.nobody}','${R(6)}');
    insert into public.smyl_role_scopes(tenant_id,role_id,domain,scope) values
      ('${U.A}','${R(1)}','clinical','clinic'),('${U.A}','${R(1)}','schedule','clinic'),
      ('${U.A}','${R(2)}','clinical','clinic'),('${U.A}','${R(2)}','schedule','clinic'),('${U.A}','${R(2)}','finance','clinic'),
      ('${U.A}','${R(3)}','clinical','clinic'),('${U.A}','${R(3)}','schedule','clinic'),('${U.A}','${R(3)}','finance','clinic'),
      ('${U.A}','${R(4)}','clinical','branches'),('${U.A}','${R(4)}','schedule','branches'),
      ('${U.A}','${R(5)}','clinical','own'),('${U.A}','${R(5)}','schedule','own');
    insert into public.smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values ('${U.A}','${U.branchOnly}','${B1}',true);
    insert into public.camila_pacientes(id,tenant_id,nombre) values ('${P1}','${U.A}','Paciente Ficticio'),('${PB}','${U.B}','Paciente B');
    insert into public.smyl_services(id,tenant_id,name,reference_price,tax_treatment,tax_rate,active,catalog_revision,sat_product_service_code,fiscal_status) values
      ('${S.rate}','${U.A}','Resina',1000,'rate',0.16,true,3,'85121800','reviewed'),
      ('${S.exempt}','${U.A}','Limpieza',500,'exempt',null,true,1,null,'pending'),
      ('${S.pending}','${U.A}','Revisión',300,'pending',null,true,1,null,'pending'),
      ('${S.noPrice}','${U.A}','Valoración',null,'pending',null,true,1,null,'pending'),
      ('${S.inactive}','${U.A}','Servicio viejo',200,'pending',null,false,1,null,'pending'),
      ('${S.exempt2}','${U.A}','Fluorización',250,'non_object',null,true,1,null,'pending'),
      ('${S.other}','${U.B}','Servicio de B',200,'pending',null,true,1,null,'pending');
    insert into public.smyl_service_branch_prices(tenant_id,service_id,branch_id,price) values ('${U.A}','${S.exempt}','${B1}',800);
    grant select on all tables in schema public to authenticated;
  `);
}
const charges = apt => rows(`select * from public.smyl_finance_charges where appointment_id='${apt}' order by created_at, id`);

test('dentista sin Cobros crea el cargo: precio de sucursal, precio base e IVA por servicio; sin importes en la respuesta', { skip }, async () => {
  const a = await appt('arrived');
  await as(U.dentist);
  const r = await call(a, [S.rate, S.exempt, S.pending]);
  await asServer();
  assert.equal(r.amounts_included, false);
  assert.deepEqual(r.items.map(i => i.status), ['created', 'created', 'created']);
  assert.ok(r.items.every(i => i.charge_id && !('total_amount' in i) && !('unit_price' in i)), 'sin finance.read no hay importes (ni ceros)');
  const c = Object.fromEntries((await charges(a)).map(x => [x.service_id, x]));
  assert.equal(Number(c[S.rate].unit_price), 1000, 'precio base sin fila de sucursal');
  assert.equal(Number(c[S.rate].tax_amount), 160); assert.equal(Number(c[S.rate].total_amount), 1160);
  assert.equal(Number(c[S.exempt].unit_price), 800, 'precio de la sucursal de la cita'); assert.equal(Number(c[S.exempt].tax_amount), 0);
  assert.equal(Number(c[S.pending].total_amount), 300);
  for (const x of Object.values(c)) { assert.equal(x.origin, 'consulta'); assert.equal(x.status, 'open'); assert.equal(Number(x.quantity), 1); assert.equal(Number(x.discount_amount), 0); assert.equal(x.created_by, U.dentist); assert.equal(x.branch_id, B1); assert.equal(x.patient_id, P1); }
  assert.equal((await charges(a)).length, 3, 'un cargo por servicio');
  assert.equal((await rows(`select count(*)::int n from public.smyl_audit_events where entity_type='consulta_charge'`))[0].n >= 3, true);
});

test('el precio de la sucursal de la cita manda: la misma cita en otra sucursal usa el precio base', { skip }, async () => {
  const a = await appt('arrived', { branch: B2 });
  await as(U.dentist); await call(a, [S.exempt]); await asServer();
  assert.equal(Number((await charges(a))[0].unit_price), 500);
});

test('con finance.read (y alcance) la respuesta trae importes', { skip }, async () => {
  const a = await appt('in_progress');
  await as(U.dentistFin);
  const r = await call(a, [S.rate]);
  await asServer();
  assert.equal(r.amounts_included, true);
  assert.deepEqual([r.items[0].unit_price, r.items[0].tax_amount, r.items[0].total_amount].map(Number), [1000, 160, 1160]);
});

test('el cargo equivale al de smyl_post_charge para el mismo servicio (IVA, snapshot, revisión)', { skip }, async () => {
  for (const [svc, price] of [[S.rate, 1000], [S.exempt2, 250], [S.pending, 300]]) {
    const a1 = await appt('arrived'), a2 = await appt('arrived');
    await as(U.dentist); await call(a1, [svc]);
    await as(U.cashier);
    await db.query(`select public.smyl_post_charge($1,$2,$3,$4,$5,$6,null,$7,1,$8,0,0,null)`, [crypto.randomUUID(), uk(), P1, B1, a2, svc, (await rows(`select name from public.smyl_services where id='${svc}'`))[0].name, price]);
    await asServer();
    const [x] = await charges(a1), [y] = await charges(a2);
    for (const col of ['concept', 'quantity', 'unit_price', 'discount_amount', 'tax_amount', 'total_amount', 'service_revision', 'service_snapshot', 'branch_id', 'patient_id', 'service_id', 'status'])
      assert.deepEqual(x[col], y[col], col + ' distinto entre consulta y smyl_post_charge');
    assert.equal(y.origin, null, 'el cargo manual sigue con origin nulo');
  }
});

test('dos llamadas (misma o distinta clave) dejan un solo cargo; también "a la vez"', { skip }, async () => {
  const a = await appt('arrived'), b = await appt('arrived'), key = uk();
  await as(U.dentist);
  const r1 = await call(a, [S.rate], key), r2 = await call(a, [S.rate], key), r3 = await call(a, [S.rate]);
  assert.equal(r1.items[0].status, 'created'); assert.equal(r2.items[0].status, 'exists'); assert.equal(r3.items[0].status, 'exists');
  assert.equal(r2.items[0].charge_id, r1.items[0].charge_id);
  const [x, y] = await Promise.all([call(b, [S.rate, S.exempt]), call(b, [S.rate, S.exempt])]);
  await asServer();
  assert.equal((await charges(a)).length, 1);
  assert.equal((await charges(b)).length, 2, 'dos llamadas simultáneas: sin duplicados');
  assert.equal([...x.items, ...y.items].filter(i => i.status === 'created').length, 2);
});

test('el índice único impide dos cargos de consulta vigentes para la misma cita y servicio; uno anulado no estorba', { skip }, async () => {
  const a = await appt('arrived');
  await as(U.dentist); const r = await call(a, [S.rate]); await asServer();
  const dup = `insert into public.smyl_finance_charges(id,tenant_id,patient_id,branch_id,appointment_id,service_id,concept,unit_price,total_amount,created_by,origin) values (gen_random_uuid(),'${U.A}','${P1}','${B1}','${a}','${S.rate}','Resina',1,1,'${U.dentist}','consulta')`;
  await assert.rejects(() => exec(dup), /duplicate key|único|unique/i);
  await exec(`update public.smyl_finance_charges set status='voided' where id='${r.items[0].charge_id}'`);
  await exec(dup); // ya no hay uno vigente
  await as(U.dentist); const again = await call(a, [S.rate, S.exempt]); await asServer();
  assert.deepEqual(again.items.map(i => i.status), ['exists', 'created']);
});

test('tras anular el cargo, repetir con la MISMA clave crea uno nuevo sin chocar con la clave del anulado', { skip }, async () => {
  const a = await appt('arrived'), key = uk();
  await as(U.dentist); const r = await call(a, [S.pending], key); await asServer();
  await exec(`update public.smyl_finance_charges set status='voided' where id='${r.items[0].charge_id}'`);
  await as(U.dentist); const again = await call(a, [S.pending], key); await asServer();
  assert.equal(again.items[0].status, 'created');
});

test('un cargo manual previo de Cobros (misma cita y servicio) devuelve exists y no crea otro', { skip }, async () => {
  const a = await appt('arrived');
  await as(U.cashier);
  const manual = crypto.randomUUID();
  await db.query(`select public.smyl_post_charge($1,$2,$3,$4,$5,$6,null,'Limpieza',1,450,0,0,null)`, [manual, uk(), P1, B1, a, S.exempt]);
  await as(U.dentist); const r = await call(a, [S.exempt, S.pending]); await asServer();
  assert.deepEqual(r.items.map(i => [i.status, i.charge_id === manual]), [['exists', true], ['created', false]]);
  assert.equal((await charges(a)).length, 2);
});

test('cita ligada a una cotización: cubre el servicio del concepto; los demás sí se crean', { skip }, async () => {
  const a = await appt('arrived', { service: S.rate }), prop = crypto.randomUUID();
  await asServer();
  await exec(`insert into public.smyl_finance_charges(id,tenant_id,patient_id,branch_id,service_id,proposal_id,proposal_item_id,proposal_revision,concept,unit_price,total_amount,created_by,origin)
    values (gen_random_uuid(),'${U.A}','${P1}','${B1}','${S.rate}','${prop}','item-1',1,'Resina cotizada',1000,1000,'${U.cashier}',null)`);
  await exec(`insert into public.smyl_appointment_quote_links(tenant_id,appointment_id,patient_id,proposal_id,proposal_item_id) values ('${U.A}','${a}','${P1}','${prop}','item-1')`);
  await as(U.dentist); const r = await call(a, [S.rate, S.pending]); await asServer();
  assert.deepEqual(r.items.map(i => i.status), ['covered', 'created']);
  assert.deepEqual((await charges(a)).map(c => c.service_id), [S.pending]);
});

test('enlace cuyo servicio no se puede determinar: cubre el servicio de la cita, no los otros', { skip }, async () => {
  const a = await appt('arrived', { service: S.rate }), prop = crypto.randomUUID();
  await asServer();
  await exec(`insert into public.smyl_finance_charges(id,tenant_id,patient_id,branch_id,service_id,proposal_id,proposal_item_id,proposal_revision,concept,unit_price,total_amount,created_by)
    values (gen_random_uuid(),'${U.A}','${P1}','${B1}',null,'${prop}','item-9',1,'Concepto libre',1000,1000,'${U.cashier}')`);
  await exec(`insert into public.smyl_appointment_quote_links(tenant_id,appointment_id,patient_id,proposal_id,proposal_item_id) values ('${U.A}','${a}','${P1}','${prop}','item-9')`);
  await as(U.dentist); const r = await call(a, [S.rate, S.exempt2]); await asServer();
  assert.deepEqual(r.items.map(i => i.status), ['covered', 'created']);
});

test('cita cerrada sin cargo: no crea nada', { skip }, async () => {
  const a = await appt('completed');
  await asServer(); await exec(`insert into public.smyl_appointment_no_charge(tenant_id,appointment_id) values ('${U.A}','${a}')`);
  await as(U.dentist); const r = await call(a, [S.rate, S.exempt]); await asServer();
  assert.deepEqual(r.items.map(i => i.status), ['no_charge', 'no_charge']);
  assert.equal((await charges(a)).length, 0);
});

test('servicio sin precio mayor a cero: no_price y sin cargo', { skip }, async () => {
  const a = await appt('arrived');
  await as(U.dentist); const r = await call(a, [S.noPrice]); await asServer();
  assert.equal(r.items[0].status, 'no_price'); assert.equal(r.items[0].charge_id, null);
  assert.equal((await charges(a)).length, 0);
});

test('estado de la cita: agendada, cancelada o inasistencia se rechazan; llegó, en consulta y terminada se aceptan', { skip }, async () => {
  for (const st of ['scheduled', 'confirmed', 'cancelled', 'no_show']) {
    const a = await appt(st); await as(U.dentist);
    await fails(() => call(a, [S.pending]), /ya llegó|terminó/, '23514');
    await asServer(); assert.equal((await charges(a)).length, 0, st);
  }
  for (const st of ['arrived', 'in_progress', 'completed']) {
    const a = await appt(st); await as(U.dentist);
    assert.equal((await call(a, [S.pending])).items[0].status, 'created', st); await asServer();
  }
});

test('sin permiso, sin acceso clínico, otra sucursal u otra clínica: 42501 y no se crea nada', { skip }, async () => {
  const a = await appt('arrived', { branch: B2 }), same = await appt('arrived', { branch: B1 });
  await as(U.nobody); await fails(() => call(same, [S.pending]), /permiso/, '42501');
  await as(U.ownOnly); await fails(() => call(same, [S.pending]), /acceso/, '42501'); // clinical.write pero alcance «propio» sin equipo ni cita
  await as(U.branchOnly); await fails(() => call(a, [S.pending]), /acceso/, '42501'); // su sucursal es Centro, la cita es de Norte
  await as(U.B); await fails(() => call(same, [S.pending]), /acceso/, '42501'); // dueña de otra clínica
  await asServer();
  assert.equal((await charges(a)).length + (await charges(same)).length, 0);
  await as(U.branchOnly); assert.equal((await call(same, [S.pending])).items[0].status, 'created'); // en su sucursal sí
  await asServer();
});

test('servicios: repetidos, inexistentes, inactivos, de otra clínica, 0 u 11 se rechazan sin crear nada', { skip }, async () => {
  const a = await appt('arrived'); await as(U.dentist);
  await fails(() => call(a, [S.rate, S.rate]), /repetidos/, '22023');
  await fails(() => call(a, [S.rate, S.other]), /no está disponible/, '23503');
  await fails(() => call(a, [S.rate, S.inactive]), /no está disponible/, '23503');
  await fails(() => call(a, [S.rate, '99999999-9999-4999-8999-999999999999']), /no está disponible/, '23503');
  await fails(() => call(a, []), /1 a 10/, '22023');
  await fails(() => call(a, Array.from({ length: 11 }, () => crypto.randomUUID())), /1 a 10/, '22023');
  await asServer(); assert.equal((await charges(a)).length, 0, 'un error en el segundo servicio no deja el primero a medias');
});

test('los cargos de consulta hacen que la cita deje de ser «pendiente de cobro» (misma regla que Cobros)', { skip }, async () => {
  const a = await appt('arrived', { service: S.rate }), b = await appt('arrived', { service: S.rate });
  await as(U.dentist); await call(a, [S.rate]); await asServer();
  const pending = (await rows(`select a.id from public.smyl_appointments a where a.tenant_id='${U.A}' and a.status in ('arrived','in_progress','completed')
    and not exists (select 1 from public.smyl_finance_charges c where c.appointment_id=a.id and c.status<>'voided')
    and not exists (select 1 from public.smyl_appointment_no_charge n where n.appointment_id=a.id)`)).map(r => r.id);
  assert.ok(!pending.includes(a) && pending.includes(b));
});

test('permisos de ejecución: anon y público no, autenticados sí; el guard sigue bloqueando cargos de otro origen', { skip }, async () => {
  const f = (await rows(`select has_function_privilege('anon','public.smyl_post_consulta_charges(uuid,uuid[],uuid)','execute') a, has_function_privilege('public','public.smyl_post_consulta_charges(uuid,uuid[],uuid)','execute') p,
    has_function_privilege('authenticated','public.smyl_post_consulta_charges(uuid,uuid[],uuid)','execute') u`))[0];
  assert.deepEqual([f.a, f.p, f.u], [false, false, true]);
  // Un usuario sin alcance financiero NO puede insertar un cargo normal (origin nulo) aunque llegue a la tabla: el guard sigue vigente.
  await exec('grant insert on public.smyl_finance_charges to authenticated'); // solo para probar el guard; en producción no hay insert directo
  await as(U.dentist);
  await assert.rejects(() => exec(`insert into public.smyl_finance_charges(id,tenant_id,patient_id,branch_id,concept,unit_price,total_amount,created_by) values (gen_random_uuid(),'${U.A}','${P1}','${B1}','Manual',1,1,'${U.dentist}')`), /alcance financiero/i);
  await asServer(); await exec('revoke insert on public.smyl_finance_charges from authenticated');
});

test('ventana de tiempo: más de 14 días atrás o después de hoy se rechazan (23514); ayer y hace 13 días pasan', { skip }, async () => {
  for (const at of ["now() - interval '15 days'", "now() - interval '40 days'", "now() + interval '3 days'"]) {
    const a = await appt('completed', { startsAt: at }); await as(U.dentist);
    await fails(() => call(a, [S.pending]), /14 días/, '23514');
    await asServer(); assert.equal((await charges(a)).length, 0, at);
  }
  for (const at of ["now() - interval '1 day'", "now() - interval '13 days'"]) {
    const a = await appt('completed', { startsAt: at }); await as(U.dentist);
    assert.equal((await call(a, [S.pending])).items[0].status, 'created', at); await asServer();
  }
});

test('manual_charges_present: true solo si la cita ya tiene cargos vigentes que no son de consulta', { skip }, async () => {
  const a = await appt('arrived'), b = await appt('arrived'), c = await appt('arrived');
  await as(U.dentist);
  assert.equal((await call(a, [S.pending])).manual_charges_present, false, 'solo cargos de consulta');
  await as(U.cashier);
  await db.query(`select public.smyl_post_charge($1,$2,$3,$4,$5,null,null,'Concepto libre',1,100,0,0,null)`, [crypto.randomUUID(), uk(), P1, B1, b]); // sin servicio
  await as(U.dentist);
  assert.equal((await call(b, [S.pending])).manual_charges_present, true, 'cargo manual sin servicio');
  assert.equal((await call(b, [S.pending])).manual_charges_present, true);
  await asServer();
  const m = (await charges(b)).find(x => x.origin === null);
  await exec(`update public.smyl_finance_charges set status='voided' where id='${m.id}'`);
  await as(U.dentist);
  assert.equal((await call(b, [S.pending])).manual_charges_present, false, 'el manual anulado no cuenta');
  await asServer();
});

test('guard en profundidad: un INSERT con origin=consulta sin el ajuste de la función sigue bloqueado; la función limpia el ajuste', { skip }, async () => {
  const a = await appt('arrived');
  await exec('grant insert on public.smyl_finance_charges to authenticated');
  await as(U.dentist);
  const ins = `insert into public.smyl_finance_charges(id,tenant_id,patient_id,branch_id,appointment_id,service_id,concept,unit_price,total_amount,created_by,origin) values (gen_random_uuid(),'${U.A}','${P1}','${B1}','${a}','${S.rate}','Resina',1,1,'${U.dentist}','consulta')`;
  await assert.rejects(() => exec(ins), /alcance financiero/i);
  await exec('begin'); // misma transacción: el ajuste es local a ella, así que hay que comprobarlo antes del commit
  await call(a, [S.pending]);
  const cur = (await rows(`select coalesce(current_setting('smyl.consulta_charge', true),'') v`))[0].v;
  assert.equal(cur, '', 'el ajuste no queda fijado tras la función');
  await assert.rejects(() => exec(ins), /alcance financiero/i, 'tras llamar a la función, en la misma transacción, sigue bloqueado');
  await exec('rollback');
  await asServer(); await exec('revoke insert on public.smyl_finance_charges from authenticated');
});
