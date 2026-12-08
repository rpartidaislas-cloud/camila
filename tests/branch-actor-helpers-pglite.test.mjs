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
const helpers = read('supabase/migrations/20270127100000_smyl_branch_actor_helpers.sql');

test('PostgreSQL: las ayudas con actor explícito respetan la sucursal (migración de la Fase 2B)', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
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
  // Piezas que en producción ya existen (suspensión de clínica, permisos con actor explícito) y que el esquema mínimo no trae.
  await exec(`
    create function smyl_tenant_active(t uuid) returns boolean language sql stable as $$ select coalesce((select activo from camila_tenants where id = t), false) $$;
    create function smyl_actor_has_permission_explicit(p_actor uuid, p_tenant uuid, p_permission text) returns boolean language sql stable as $$
      select p_actor = p_tenant or exists(select 1 from smyl_member_roles mr join smyl_role_permissions rp on rp.tenant_id = mr.tenant_id and rp.role_id = mr.role_id
                    where mr.tenant_id = p_tenant and mr.user_id = p_actor and rp.permission_key = p_permission) $$;
    create function smyl_normalize_contact_phone(t text) returns text language sql immutable as $$ select regexp_replace(coalesce(t, ''), '[^0-9]', '', 'g') $$;
    alter table camila_pacientes add column if not exists apellido text default '', add column if not exists email text, add column if not exists telefono text, add column if not exists notas text;
    create table smyl_conversation_branches(tenant_id uuid not null, conversation_id uuid not null, branch_id uuid not null, primary key (tenant_id, conversation_id));
    create table if not exists camila_casos(id uuid primary key default gen_random_uuid(), tenant_id text, nombre_paciente text, telefono text, email text, notas_doctor text, es_prospecto boolean);
    alter table camila_lana_handoffs add column if not exists lana_conversation_id uuid, add column if not exists case_id uuid, add column if not exists created_by uuid, add column if not exists link_kind text, add column if not exists lana_channel text;
  `);
  await exec(helpers);
  await exec(helpers); // idempotente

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

  const { SENTINELAS: SENT } = await import('../scripts/migration-sentinels.mjs');
  assert.equal((await q(SENT['20270127100000'].sentinel)).rows[0].ok, true, 'el centinela de las ayudas reconoce la versión corregida');
  const asService = async () => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub','',false)"); };
  const row = async (sqlText, args = []) => (await q(sqlText, args)).rows[0];

  await t.test('es_global y pertenencia a sucursal con actor explícito (sin sesión: como la llave de servicio)', async () => {
    await asService();
    assert.equal((await row('select smyl_actor_is_global_explicit($1,$2) v', [T, T])).v, true, 'el titular');
    assert.equal((await row('select smyl_actor_is_global_explicit($1,$2) v', [global, T])).v, true, 'branches.all');
    assert.equal((await row('select smyl_actor_is_global_explicit($1,$2) v', [recep1, T])).v, false);
    assert.equal((await row('select smyl_actor_in_branch_explicit($1,$2,$3) v', [recep1, T, b1])).v, true);
    assert.equal((await row('select smyl_actor_in_branch_explicit($1,$2,$3) v', [recep1, T, b2])).v, false, 'otra sucursal');
    assert.equal((await row('select smyl_actor_in_branch_explicit($1,$2,$3) v', [multi, T, b2])).v, true, 'quien tiene dos sucursales');
    assert.equal((await row('select smyl_actor_in_branch_explicit($1,$2,$3) v', [global, T, b3])).v, true);
    assert.equal((await row('select smyl_actor_in_branch_explicit($1,$2,$3) v', [recep1, T, null])).v, false, 'sin sucursal no hay pertenencia');
    await q('update camila_tenants set activo = false where id = $1', [T]);
    assert.equal((await row('select smyl_actor_is_global_explicit($1,$2) v', [T, T])).v, false, 'clínica suspendida: ni el titular');
    assert.equal((await row('select smyl_actor_in_branch_explicit($1,$2,$3) v', [recep1, T, b1])).v, false);
    await q('update camila_tenants set activo = true where id = $1', [T]);
  });

  await t.test('paciente visible: registrado, compartido o con cita en las sucursales ASIGNADAS (igual que la RLS)', async () => {
    await asService();
    const vis = async (user, patient) => (await row('select smyl_actor_patient_in_branches_explicit($1,$2,$3) v', [user, T, patient])).v;
    assert.equal(await vis(recep1, P.p1), true, 'registrado en Lomas');
    assert.equal(await vis(recep1, P.p2), false, 'solo Plaza Sol');
    assert.equal(await vis(recep1, P.p4), true, 'con cita en Lomas');
    assert.equal(await vis(recep2, P.p5), true, 'compartido con Plaza Sol');
    // Un paciente registrado en Centro (b3): el doctor solo tiene Centro como sucursal del PROFESIONAL (no asignada); la RLS no se la cuenta.
    const pCentro = uuid();
    await q("insert into camila_pacientes(id,tenant_id,nombre,branch_id) values($1,$2,'P6 Centro',$3)", [pCentro, T, b3]);
    await q('insert into smyl_professional_branches(tenant_id,professional_id,branch_id) values($1,$2,$3) on conflict do nothing', [T, prof, b3]);
    assert.equal(await vis(doctor, pCentro), false, 'las sucursales del profesional no abren pacientes por sucursal');
    assert.equal((await row('select smyl_actor_in_branch_explicit($1,$2,$3) v', [doctor, T, b3])).v, true, 'pero sí cuentan como pertenencia para agendar');
    // Persona desactivada y clínica suspendida: sin acceso.
    await q('update camila_usuarios set activo = false where id = $1', [recep1]);
    assert.equal(await vis(recep1, P.p1), false, 'persona desactivada');
    await q('update camila_usuarios set activo = true where id = $1', [recep1]);
    await q('update camila_tenants set activo = false where id = $1', [T]);
    assert.equal(await vis(recep1, P.p1), false, 'clínica suspendida');
    await q('update camila_tenants set activo = true where id = $1', [T]);
  });

  await t.test('smyl_actor_can_access_patient_explicit degrada «Toda la clínica» sin branches.all (misma regla que la RLS)', async () => {
    await asService();
    const can = async (user, patient) => (await row("select smyl_actor_can_access_patient_explicit($1,$2,$3,'patients') v", [user, T, patient])).v;
    assert.equal(await can(recep1, P.p1), true);
    assert.equal(await can(recep1, P.p2), false, 'antes de 2B esta ruta lo dejaba pasar por tener alcance clinic');
    assert.equal(await can(global, P.p2), true, 'el perfil global ve todo');
    assert.equal(await can(T, P.p2), true, 'el titular');
  });

  await t.test('candidatos para vincular un chat: con actor solo pacientes de su alcance; sin actor (sistema) como antes', async () => {
    await asService();
    await q("update camila_pacientes set telefono = '33 1111 2222' where id = any($1)", [[P.p1, P.p2]]);
    const names = async (actor) => (await q('select name from smyl_lana_patient_candidates($1,$2,$3,$4) order by name', [T, '', '3311112222', actor])).rows.map((r) => r.name);
    assert.deepEqual(await names(null), ['P1 Lomas', 'P2 Plaza']);
    assert.deepEqual(await names(recep1), ['P1 Lomas'], 'el paciente de Plaza Sol no se ofrece a Lomas');
    assert.deepEqual(await names(global), ['P1 Lomas', 'P2 Plaza']);
  });

  await t.test('el paciente creado desde un chat nace con sucursal: la del chat, la principal del actor o la predeterminada', async () => {
    await asService();
    const create = async (actor, conversation, name) => (await row("select patient_id from camila_confirmar_lana_handoff($1,$2,$3,'whatsapp',$4,'','')", [T, actor, conversation, name])).patient_id;
    const branchOf = async (id) => (await row('select branch_id from camila_pacientes where id = $1', [id])).branch_id;
    const c1 = uuid(), c2 = uuid(), c3 = uuid();
    assert.equal(await branchOf(await create(recep1, c1, 'Chat A')), b1, 'sin sucursal en el chat: la principal de quien lo confirma');
    await q('insert into smyl_conversation_branches(tenant_id,conversation_id,branch_id) values($1,$2,$3)', [T, c2, b2]);
    assert.equal(await branchOf(await create(recep1, c2, 'Chat B')), b2, 'la sucursal del chat manda');
    assert.equal(await branchOf(await create(T, c3, 'Chat C')), b1, 'sin sucursales asignadas: la predeterminada de la clínica');
  });

  await t.test('las ayudas con actor explícito no las puede ejecutar un usuario', async () => {
    await as(recep1);
    for (const call of ['smyl_actor_is_global_explicit($1,$2)', 'smyl_actor_branch_ids_explicit($1,$2)']) {
      await assert.rejects(q('select * from ' + call, [recep1, T]), { code: '42501' }, call);
    }
    await assert.rejects(q('select smyl_actor_in_branch_explicit($1,$2,$3)', [recep1, T, b1]), { code: '42501' });
    await assert.rejects(q("select smyl_lana_patient_candidates($1,'','3311112222',$2)", [T, recep1]), { code: '42501' });
  });
});
