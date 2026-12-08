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
const sql1 = read('supabase/migrations/20261214100000_smyl_branch_scope_core.sql');
const sql = read('supabase/migrations/20261214200000_smyl_branch_locks.sql');
const fixes = read('supabase/migrations/20270127110000_smyl_branch_guard_fixes.sql');

test('la migración 2A declara guardas, políticas restrictivas y envoltorios', () => {
  assert.match(sql, /create or replace function public\.smyl_guard_branch_write/);
  assert.match(sql, /create or replace function public\.smyl_guard_patient_write/);
  assert.match(sql, /rename to %s_unscoped/);
  for (const fn of ['smyl_executive_dashboard', 'smyl_treatment_operations', 'smyl_finance_account_balances', 'smyl_appointment_billing', 'smyl_inventory_lot_stock', 'smyl_inventory_last_movements']) {
    assert.match(sql, new RegExp(`create or replace function public\\.${fn}\\(`), fn);
    assert.match(sql, new RegExp(`${fn}_unscoped`), fn + ' llama a la función original');
  }
  assert.doesNotMatch(sql, /update public\.\w+ set branch_id/i, 'no reclasifica datos existentes');
});

test('PostgreSQL: cada sucursal ve solo lo suyo; solo el perfil global ve todo', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pglite).href);
  const db = new PGlite();
  t.after(() => db.close());
  const q = (s, a = []) => db.query(s, a), exec = (s) => db.exec(s);
  await exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await exec(`
    alter table smyl_branches add column if not exists active boolean default true, add column if not exists is_default boolean default false, add column if not exists created_at timestamptz default now(), add column if not exists created_by uuid;
    alter table smyl_roles add column if not exists system_role boolean default false;
    alter table camila_pacientes add column branch_id uuid, add column updated_at timestamptz default now();
    alter table smyl_appointments add column if not exists starts_at timestamptz default now(), add column if not exists status text default 'confirmed';
    create or replace function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'authenticated') $$;
    create function camila_es_miembro(t uuid) returns boolean language sql stable security definer as $$ select exists(select 1 from camila_usuarios u where u.id=auth.uid() and u.tenant_id=t and u.activo) or exists(select 1 from camila_tenants c where c.id=t and c.id=auth.uid()) $$;
  `);
  // El esquema mínimo trae esta función como «true»: se usa la real para probar el alcance por sucursal de la agenda.
  await exec(read('supabase/migrations/20261015040000_smyl_role_data_scopes.sql').match(/create or replace function public\.smyl_can_access_schedule_row[\s\S]*?\n\$\$;/)[0]);
  await exec(read('supabase/migrations/20261015050000_smyl_chat_finance_scopes.sql').match(/create or replace function public\.smyl_can_access_finance_branch[\s\S]*?end \$\$;/)[0]);
  await exec(read('supabase/migrations/20261106110000_smyl_rls_read_policies_set_based.sql'));
  await exec(read('supabase/migrations/20261118140000_smyl_branch_scope.sql'));
  await exec(`
    alter table smyl_member_branches enable row level security;
    create policy smyl_member_branches_read on smyl_member_branches for select to authenticated using (camila_es_miembro(tenant_id));
    grant select, insert, update, delete on smyl_member_branches to authenticated;
    create policy smyl_member_branches_insert on smyl_member_branches for insert to authenticated with check (smyl_has_permission(tenant_id,'clinic.manage'));
    alter table smyl_appointments enable row level security;
    grant select on smyl_appointments to authenticated;
    grant select, insert, update on camila_pacientes to authenticated;
    create policy pacientes_create on camila_pacientes for insert to authenticated with check (tenant_id = smyl_current_tenant() and smyl_has_permission(tenant_id,'patients.manage'));
    grant select on smyl_branches to authenticated;
    create table smyl_professional_branches(tenant_id uuid not null, professional_id uuid not null, branch_id uuid not null, primary key(tenant_id,professional_id,branch_id));
    alter table smyl_professional_branches enable row level security;
    grant select, insert, delete on smyl_professional_branches to authenticated;
    create policy smyl_professional_branches_read on smyl_professional_branches for select to authenticated using (camila_es_miembro(tenant_id));
    create policy smyl_professional_branches_insert on smyl_professional_branches for insert to authenticated with check (smyl_has_permission(tenant_id,'clinic.manage'));
    create policy smyl_professional_branches_delete on smyl_professional_branches for delete to authenticated using (smyl_has_permission(tenant_id,'clinic.manage'));
  `);
  await exec(sql1);
  // Tablas y funciones mínimas de los módulos que la migración 2A protege.
  await exec(`
    alter table smyl_finance_charges add column if not exists total_amount numeric default 0;
    create table smyl_encounters(id uuid primary key default gen_random_uuid(), tenant_id uuid not null, patient_id uuid, branch_id uuid, note text);
    create table smyl_visits(id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid);
    grant select, insert, update, delete on smyl_encounters, smyl_visits to authenticated;
    create function smyl_visits_touch_waitlist() returns trigger language plpgsql security definer as $$ begin update smyl_waitlist_entries set note = 'booked' where tenant_id = new.tenant_id; return new; end $$;
    create trigger smyl_visits_touch after insert on smyl_visits for each row execute function smyl_visits_touch_waitlist();
    alter table smyl_finance_refunds add column if not exists refund_branch_id uuid;
    grant select, insert, update, delete on smyl_finance_refunds to authenticated;
    create table smyl_waitlist_entries(id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid, note text);
    create table smyl_payment_plans(id uuid primary key default gen_random_uuid(), tenant_id uuid not null, patient_id uuid not null);
    create table smyl_inventory_locations(id uuid primary key default gen_random_uuid(), tenant_id uuid not null, branch_id uuid);
    alter table smyl_finance_charges enable row level security; alter table smyl_waitlist_entries enable row level security;
    alter table smyl_payment_plans enable row level security;
    create policy p_all on smyl_finance_charges for all to authenticated using (true) with check (true);
    create policy p_all on smyl_waitlist_entries for all to authenticated using (true) with check (true);
    create policy p_all on smyl_payment_plans for all to authenticated using (true) with check (true);
    grant select, insert, update, delete on smyl_finance_charges, smyl_waitlist_entries, smyl_payment_plans to authenticated;
    create function smyl_inventory_location_visible(t uuid, loc uuid) returns boolean language sql stable security definer as $$
      select exists(select 1 from smyl_inventory_locations l where l.tenant_id=t and l.id=loc and smyl_branch_access(t,l.branch_id)) $$;
    create function smyl_executive_dashboard(p_from date, p_to date, p_branch_id uuid default null) returns jsonb language sql stable security definer as $$ select jsonb_build_object('branch', p_branch_id) $$;
    create function smyl_treatment_operations(p_from date, p_to date) returns jsonb language sql stable security definer as $$ select jsonb_build_object('ok', true) $$;
    create function smyl_finance_account_balances(p_patient_id uuid default null, p_today date default current_date)
      returns table(patient_id uuid,total_amount numeric,paid_amount numeric,due_amount numeric,overdue_amount numeric,open_total_amount numeric,credit_amount numeric,open_charges integer,overdue_since date,next_due_on date,last_paid_at timestamptz)
      language sql stable security definer as $$ select p.id, 10::numeric, 0::numeric, 10::numeric, 0::numeric, 10::numeric, 0::numeric, 1, null::date, null::date, null::timestamptz from camila_pacientes p where p.tenant_id = smyl_current_tenant() $$;
    create function smyl_appointment_billing(p_appointment_ids uuid[]) returns table (appointment_id uuid, billing_state text, charged_amount numeric, due_amount numeric)
      language sql stable security definer as $$ select unnest(p_appointment_ids), 'pending'::text, 1::numeric, 1::numeric $$;
    create function smyl_inventory_lot_stock(p_location_id uuid default null) returns table(location_id uuid,item_id uuid,lot_id uuid,lot_code text,serial_number text,expires_on date,on_hand numeric)
      language sql stable security definer as $$ select l.id, gen_random_uuid(), gen_random_uuid(), 'L'::text, null::text, null::date, 1::numeric from smyl_inventory_locations l where l.tenant_id = smyl_current_tenant() $$;
    create function smyl_inventory_last_movements(p_location_id uuid default null) returns table(location_id uuid, item_id uuid, last_moved_at timestamptz)
      language sql stable security definer as $$ select l.id, gen_random_uuid(), now() from smyl_inventory_locations l where l.tenant_id = smyl_current_tenant() $$;
  `);
  await exec(sql);
  await exec(sql); // idempotente: la segunda vez no vuelve a renombrar
  await exec(fixes);
  await exec(fixes); // idempotente

  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await q(SENTINELAS['20261214100000'].sentinel)).rows[0].ok, true, 'el centinela de la Fase 1 sigue vigente');
  assert.equal((await q(SENTINELAS['20261214200000'].sentinel)).rows[0].ok, true, 'el centinela de la Fase 2A reconoce la migración aplicada');

  const T = uuid(), recep1 = uuid(), recep2 = uuid(), global = uuid(), multi = uuid(), doctor = uuid(), manager = uuid();
  const b1 = uuid(), b2 = uuid(), b3 = uuid(), roleRecep = uuid(), roleGlobal = uuid(), roleDoc = uuid(), roleMgr = uuid();
  const P = Object.fromEntries(['p1', 'p2', 'p3', 'p4', 'p5'].map((k) => [k, uuid()]));
  await q('insert into auth.users(id) values($1),($2),($3),($4),($5),($6),($7)', [T, recep1, recep2, global, multi, doctor, manager]);
  await q("insert into camila_tenants(id,nombre) values($1,'Clínica')", [T]);
  await q("insert into camila_usuarios(id,tenant_id,rol) values($1,$7,'staff'),($2,$7,'staff'),($3,$7,'staff'),($4,$7,'staff'),($5,$7,'staff'),($6,$7,'staff')", [recep1, recep2, global, multi, doctor, manager, T]);
  await q("insert into smyl_branches(id,tenant_id,name,is_default) values($1,$4,'Lomas',true),($2,$4,'Plaza Sol',false),($3,$4,'Centro',false)", [b1, b2, b3, T]);
  await q("insert into smyl_roles(id,tenant_id,code,name) values($1,$5,'recepcion','Recepción'),($2,$5,'global','Global'),($3,$5,'odontologo','Odontólogo'),($4,$5,'gerente','Gerente')", [roleRecep, roleGlobal, roleDoc, roleMgr, T]);
  for (const role of [roleRecep, roleGlobal, roleMgr]) for (const d of ['patients', 'schedule', 'clinical', 'messages', 'finance']) await q("insert into smyl_role_scopes(tenant_id,role_id,domain,scope) values($1,$2,$3,'clinic')", [T, role, d]);
  for (const d of ['patients', 'schedule', 'clinical']) await q("insert into smyl_role_scopes(tenant_id,role_id,domain,scope) values($1,$2,$3,'own')", [T, roleDoc, d]);
  for (const key of ['patients.read', 'patients.manage', 'schedule.read', 'finance.read']) await q('insert into smyl_role_permissions(tenant_id,role_id,permission_key) values($1,$2,$3),($1,$4,$3),($1,$5,$3)', [T, roleRecep, key, roleGlobal, roleMgr]);
  await q("insert into smyl_role_permissions(tenant_id,role_id,permission_key) values($1,$2,'branches.all'),($1,$2,'clinic.manage'),($1,$3,'clinic.manage'),($1,$4,'patients.read')", [T, roleGlobal, roleMgr, roleDoc]);
  await q('insert into smyl_member_roles(tenant_id,user_id,role_id) values($1,$2,$7),($1,$3,$7),($1,$4,$8),($1,$5,$7),($1,$6,$9),($1,$10,$11)', [T, recep1, recep2, global, multi, doctor, roleRecep, roleGlobal, roleDoc, manager, roleMgr]);
  await q('insert into smyl_member_branches(tenant_id,user_id,branch_id,is_primary) values($1,$2,$5,true),($1,$3,$6,true),($1,$4,$5,true),($1,$4,$6,false),($1,$7,$5,true),($1,$8,$5,true)', [T, recep1, recep2, multi, b1, b2, doctor, manager]);
  const prof = (await q("insert into smyl_professionals(tenant_id,user_id,display_name) values($1,$2,'Dra. Prueba') returning id", [T, doctor])).rows[0].id;
  await q('insert into camila_pacientes(id,tenant_id,nombre,branch_id) values($1,$6,$7,$8),($2,$6,$9,$10),($3,$6,$11,null),($4,$6,$12,$10),($5,$6,$13,$10)', [P.p1, P.p2, P.p3, P.p4, P.p5, T, 'P1 Lomas', b1, 'P2 Plaza', b2, 'P3 sin sucursal', 'P4 Plaza con cita en Lomas', 'P5 Plaza compartido']);
  await q('insert into smyl_appointments(tenant_id,patient_id,branch_id,professional_id) values($1,$2,$3,$4),($1,$5,$6,$4)', [T, P.p4, b1, prof, P.p2, b2]);
  await exec('grant execute on function smyl_is_branch_member(uuid,uuid) to authenticated');

  await q('insert into smyl_inventory_locations(tenant_id,branch_id) values($1,$2),($1,$3)', [T, b1, b2]);
  const locs = (await q('select id, branch_id from smyl_inventory_locations')).rows;
  await q('insert into smyl_finance_charges(tenant_id,branch_id,patient_id) values($1,$2,$3),($1,$4,$5)', [T, b1, P.p1, b2, P.p2]);
  await q("insert into smyl_waitlist_entries(tenant_id,branch_id,note) values($1,$2,'lomas'),($1,$3,'plaza'),($1,null,'cualquiera')", [T, b1, b2]);
  await exec('grant execute on function smyl_is_branch_member(uuid,uuid) to authenticated');
  const as = async (user) => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub',$1,false)", [user || '']); await exec('set role authenticated'); };
  const sees = async (table, col) => (await q(`select ${col} v from ${table} order by 1`)).rows.map((r) => r.v);

  await t.test('un trigger revisa la sucursal anterior y la nueva de cada fila, también en escritura directa', async () => {
    await as(recep1);
    await q('insert into smyl_finance_charges(tenant_id,branch_id,patient_id) values($1,$2,$3)', [T, b1, P.p1]);
    await assert.rejects(q('insert into smyl_finance_charges(tenant_id,branch_id,patient_id) values($1,$2,$3)', [T, b2, P.p2]), { code: '42501' }, 'no registra cobros de otra sucursal');
    await assert.rejects(q('update smyl_finance_charges set total_amount = 99 where branch_id = $1', [b2]), { code: '42501' }, 'no modifica cobros de otra sucursal');
    await assert.rejects(q('update smyl_finance_charges set branch_id = $1 where branch_id = $2', [b1, b2]), { code: '42501' }, 'no «rescata» un cobro ajeno cambiándolo a su sucursal');
    await assert.rejects(q('delete from smyl_finance_charges where branch_id = $1', [b2]), { code: '42501' }, 'no borra cobros de otra sucursal');
    await q('update smyl_finance_charges set total_amount = 5 where branch_id = $1', [b1]);
    await as(multi);
    await q('insert into smyl_finance_charges(tenant_id,branch_id,patient_id) values($1,$2,$3)', [T, b2, P.p2]);
  });

  await t.test('el perfil global y el dueño escriben en cualquier sucursal; sin usuario (edge/cron) no se bloquea', async () => {
    for (const user of [T, global]) { await as(user); await q('update smyl_finance_charges set total_amount = 7 where branch_id = $1', [b2]); }
    await exec('reset role'); await q("select set_config('request.jwt.claim.sub','',false)");
    await q('update smyl_finance_charges set total_amount = 8 where branch_id = $1', [b2]);
  });

  await t.test('reembolsos: el trigger recibe el nombre de la columna de sucursal (refund_branch_id)', async () => {
    await as(recep1);
    await q('insert into smyl_finance_refunds(tenant_id,refund_branch_id) values($1,$2)', [T, b1]);
    await assert.rejects(q('insert into smyl_finance_refunds(tenant_id,refund_branch_id) values($1,$2)', [T, b2]), { code: '42501' });
    await as(global);
    await q('insert into smyl_finance_refunds(tenant_id,refund_branch_id) values($1,$2)', [T, b2]);
  });

  await t.test('lista de espera: cada sucursal ve la suya y las de «Cualquiera»; el global ve todas', async () => {
    await as(recep1);
    assert.deepEqual(await sees('smyl_waitlist_entries', 'note'), ['cualquiera', 'lomas']);
    await assert.rejects(q("insert into smyl_waitlist_entries(tenant_id,branch_id,note) values($1,$2,'x')", [T, b2]), { code: '42501' });
    await as(global);
    assert.deepEqual(await sees('smyl_waitlist_entries', 'note'), ['cualquiera', 'lomas', 'plaza']);
  });

  await t.test('tablas financieras del paciente: solo pacientes de tus sucursales', async () => {
    await as(recep1);
    await q('insert into smyl_payment_plans(tenant_id,patient_id) values($1,$2)', [T, P.p1]);
    await assert.rejects(q('insert into smyl_payment_plans(tenant_id,patient_id) values($1,$2)', [T, P.p2]), { code: '42501' });
    await as(global);
    await q('insert into smyl_payment_plans(tenant_id,patient_id) values($1,$2)', [T, P.p2]);
    assert.equal((await q('select count(*)::int n from smyl_payment_plans')).rows[0].n, 2);
    await as(recep1);
    assert.equal((await q('select count(*)::int n from smyl_payment_plans')).rows[0].n, 1, 'la política restrictiva oculta el plan del paciente de otra sucursal');
  });

  await t.test('tablero ejecutivo: una sola sucursal se asigna sola; no se puede pedir otra; varias exigen elegir; el global ve todo', async () => {
    await as(recep1);
    assert.equal((await q('select smyl_executive_dashboard(current_date,current_date,null) r')).rows[0].r.branch, b1);
    await assert.rejects(q('select smyl_executive_dashboard(current_date,current_date,$1)', [b2]), { code: '42501' });
    await as(multi);
    await assert.rejects(q('select smyl_executive_dashboard(current_date,current_date,null)'), { code: '22023' });
    assert.equal((await q('select smyl_executive_dashboard(current_date,current_date,$1) r', [b2])).rows[0].r.branch, b2);
    await as(global);
    assert.equal((await q('select smyl_executive_dashboard(current_date,current_date,null) r')).rows[0].r.branch, null);
    await as(T);
    assert.equal((await q('select smyl_executive_dashboard(current_date,current_date,null) r')).rows[0].r.branch, null);
  });

  await t.test('recorrido de tratamientos (toda la clínica): solo el perfil global', async () => {
    await as(recep1);
    await assert.rejects(q('select smyl_treatment_operations(current_date,current_date)'), { code: '42501' });
    await as(global);
    assert.equal((await q('select smyl_treatment_operations(current_date,current_date) r')).rows[0].r.ok, true);
  });

  await t.test('saldos y cobranza por cita muestran solo pacientes y citas de tus sucursales', async () => {
    await as(recep1);
    assert.equal((await q('select count(*)::int n from smyl_finance_account_balances()')).rows[0].n, 2, 'P1 y P4 (con cita en Lomas), no P2/P3/P5');
    await as(global);
    assert.equal((await q('select count(*)::int n from smyl_finance_account_balances()')).rows[0].n, 5);
    await exec('reset role');
    const appts = (await q('select id, branch_id from smyl_appointments')).rows;
    const mine = appts.find((a) => a.branch_id === b1).id, other = appts.find((a) => a.branch_id === b2).id;
    await as(recep1);
    assert.deepEqual((await q('select appointment_id from smyl_appointment_billing($1::uuid[])', [[mine, other]])).rows.map((r) => r.appointment_id), [mine]);
    await as(global);
    assert.equal((await q('select count(*)::int n from smyl_appointment_billing($1::uuid[])', [[mine, other]])).rows[0].n, 2);
  });

  await t.test('existencias por lote y últimos movimientos: solo ubicaciones de tus sucursales', async () => {
    await as(recep1);
    assert.deepEqual((await q('select location_id from smyl_inventory_lot_stock()')).rows.map((r) => r.location_id), [locs.find((l) => l.branch_id === b1).id]);
    assert.equal((await q('select count(*)::int n from smyl_inventory_last_movements()')).rows[0].n, 1);
    await as(global);
    assert.equal((await q('select count(*)::int n from smyl_inventory_lot_stock()')).rows[0].n, 2);
  });

  await t.test('las funciones originales quedan sin acceso para usuarios: no hay forma de saltarse el envoltorio', async () => {
    await as(recep1);
    for (const call of ['smyl_executive_dashboard_unscoped(current_date,current_date,null)', 'smyl_treatment_operations_unscoped(current_date,current_date)', 'smyl_finance_account_balances_unscoped()', 'smyl_inventory_lot_stock_unscoped()']) {
      await assert.rejects(q('select * from ' + call), { code: '42501' }, call);
    }
  });

  await t.test('correcciones: un efecto secundario de otro trigger no se bloquea (cita → lista de espera de otra sucursal)', async () => {
    await as(recep1);
    await q('insert into smyl_visits(tenant_id,branch_id) values($1,$2)', [T, b1]);
    await as(global);
    assert.ok((await sees('smyl_waitlist_entries', 'note')).includes('booked'), 'el trigger marcó también las entradas de otras sucursales');
    await as(recep1);
    await assert.rejects(q("insert into smyl_waitlist_entries(tenant_id,branch_id,note) values($1,$2,'directo')", [T, b2]), { code: '42501' }, 'la escritura directa sigue bloqueada');
  });

  await t.test('correcciones: tablas clínicas aceptan el acceso clínico al paciente aunque la sucursal sea otra', async () => {
    await as(recep1);
    await q('insert into smyl_encounters(tenant_id,patient_id,branch_id) values($1,$2,$3)', [T, P.p1, b2]);
    await assert.rejects(q('insert into smyl_encounters(tenant_id,patient_id,branch_id) values($1,$2,$3)', [T, P.p2, b2]), { code: '42501' }, 'sin sucursal ni acceso al paciente no entra');
    await as(global);
    await q('insert into smyl_encounters(tenant_id,patient_id,branch_id) values($1,$2,$3)', [T, P.p2, b2]);
  });

  await t.test('correcciones: en tablas clínicas el acceso al paciente permite modificar, pero no borrar ni mover la fila de otra sucursal', async () => {
    await as(recep1);
    await q("update smyl_encounters set note = 'corregida' where patient_id = $1 and branch_id = $2", [P.p1, b2]);
    await assert.rejects(q('update smyl_encounters set branch_id = $1 where patient_id = $2 and branch_id = $3', [b1, P.p1, b2]), { code: '42501' }, 'no se «rescata» cambiándola de sucursal');
    await assert.rejects(q('delete from smyl_encounters where patient_id = $1 and branch_id = $2', [P.p1, b2]), { code: '42501' }, 'no se borra');
  });

  await t.test('correcciones: el guard de pacientes deja pasar al perfil global', async () => {
    await as(global);
    await q('insert into smyl_payment_plans(tenant_id,patient_id) values($1,$2)', [T, P.p3]);
  });

  await t.test('correcciones: una clínica con una sola sucursal no bloquea el recorrido de tratamientos; con varias (aunque estén inactivas) sí', async () => {
    await exec('reset role');
    const T2 = uuid(), solo = uuid();
    await q('insert into auth.users(id) values($1),($2)', [T2, solo]);
    await q("insert into camila_tenants(id,nombre) values($1,'Clínica chica')", [T2]);
    await q("insert into camila_usuarios(id,tenant_id,rol) values($1,$2,'staff')", [solo, T2]);
    await q("insert into smyl_branches(tenant_id,name,is_default) values($1,'Única',true)", [T2]);
    await as(solo);
    assert.equal((await q('select smyl_treatment_operations(current_date,current_date) r')).rows[0].r.ok, true, 'una sola sucursal: sin bloqueo');
    await exec('reset role');
    await q('update smyl_branches set active = false where tenant_id = $1 and id <> $2', [T, b1]);
    await as(recep1);
    await assert.rejects(q('select smyl_treatment_operations(current_date,current_date)'), { code: '42501' }, 'con sucursales inactivas con historial sigue siendo del perfil global');
    await exec('reset role');
    await q('update smyl_branches set active = true where tenant_id = $1', [T]);
  });
});
