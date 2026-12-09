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
const phase4 = read('supabase/migrations/20270128120000_smyl_doctor_branch_scope.sql');

const phase5 = read('supabase/migrations/20270129120000_smyl_patient_branch_backfill.sql');

const phase6 = read('supabase/migrations/20270130100000_smyl_set_patient_branch.sql');

test('PostgreSQL: asignar o trasladar la sucursal de un paciente desde su ficha o su chat (Fase 5A-bis)', { skip: pglite ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.' }, async (t) => {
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
  await exec(`
    create table if not exists smyl_services_stub_phase4(id int);
    alter table smyl_appointments add column if not exists ends_at timestamptz default now() + interval '30 minutes';
    create function smyl_validate_service_appointment_slot(p uuid) returns void language sql as $$ select 1 $$;
  `);
  await exec(phase4);
  await exec(phase5);
  await exec(phase5); // idempotente
  await exec(phase6);
  await exec(phase6); // idempotente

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
  const admin = async () => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub','',false)"); await q("select set_config('request.jwt.claim.role','',false)"); };
  const as = async (user) => { await exec('reset role'); await q("select set_config('request.jwt.claim.sub',$1,false)", [user || '']); await exec('set role authenticated'); };

  const { SENTINELAS: SENT } = await import('../scripts/migration-sentinels.mjs');
  assert.equal((await q(SENT['20270130100000'].sentinel)).rows[0].ok, true, 'el centinela reconoce la migración aplicada');
  await exec('grant execute on function smyl_is_branch_member(uuid,uuid) to authenticated');
  await admin();
  // Pacientes sin sucursal: n1 visible para recepción de Lomas (tiene una cita ahí); n2 sin ninguna relación.
  const N1 = uuid(), N2 = uuid(), N3 = uuid(), N4 = uuid(), OTHER = uuid(), TX = uuid();
  await q("insert into auth.users(id) values($1)", [TX]);
  await q("insert into camila_tenants(id,nombre) values($1,'Otra clínica')", [TX]);
  await q("insert into camila_pacientes(id,tenant_id,nombre,branch_id) values($1,$2,'Ajeno',null)", [OTHER, TX]);
  // Política de edición directa como en producción (20261015040000): patients.manage y acceso al paciente.
  await exec("create policy pacientes_edit on camila_pacientes for update to authenticated using (tenant_id = smyl_current_tenant() and smyl_has_permission(tenant_id,'patients.manage') and smyl_can_access_patient(tenant_id,id,'patients')) with check (tenant_id = smyl_current_tenant() and smyl_has_permission(tenant_id,'patients.manage'))");
  await q("update camila_pacientes set branch_id = $2 where tenant_id = $1", [T, b1]);
  await q("update smyl_branches set active = true where tenant_id = $1", [T]);
  await q("insert into camila_pacientes(id,tenant_id,nombre,branch_id) values($1,$5,'N1 con cita en Lomas',null),($2,$5,'N2 sin relación',null),($3,$5,'N3 otra sucursal',null),($4,$5,'N4 citas en varias',null)", [N1, N2, N3, N4, T]);
  await q("delete from smyl_appointments where tenant_id = $1", [T]);
  await q("insert into smyl_appointments(tenant_id,patient_id,branch_id,professional_id,status,starts_at) values($1,$2,$3,$4,'completed',now()-interval '3 days'),($1,$5,$3,$4,'completed',now()-interval '4 days'),($1,$5,$6,$4,'completed',now()-interval '2 days')", [T, N1, b1, prof, N4, b2]);
  const home = async (id) => (await q('select branch_id from camila_pacientes where id = $1', [id])).rows[0].branch_id;
  const setBranch = async (user, patient, branch, reason = '') => { await as(user); return (await q('select smyl_set_patient_branch($1,$2,$3) v', [patient, branch, reason])).rows[0].v; };

  await t.test('sin patients.manage no se puede', async () => {
    await as(doctor);
    await assert.rejects(q('select smyl_set_patient_branch($1,$2,$3)', [N1, b1, '']), { code: '42501' });
  });

  await t.test('paciente sin sucursal: un miembro que ya lo ve la asigna solo a una sucursal suya', async () => {
    await as(recep1);
    await assert.rejects(q('select smyl_set_patient_branch($1,$2,$3)', [N1, b2, '']), { code: '42501' }); // Plaza Sol no es suya
    const r = await setBranch(recep1, N1, b1);
    assert.equal(r.ok, true); assert.equal(r.from, null); assert.equal(r.to, b1);
    await admin();
    assert.equal(await home(N1), b1);
    assert.equal((await q("select count(*)::int n from smyl_patient_branch_backfill_log where patient_id = $1 and basis = 'manual' and assigned_home = $2", [N1, b1])).rows[0].n, 1);
  });

  await t.test('un miembro NO puede asignar un paciente que no ve (sin relación) ni uno de otra clínica', async () => {
    await as(recep1);
    await assert.rejects(q('select smyl_set_patient_branch($1,$2,$3)', [N2, b1, '']), { code: '42501' });
    await admin();
    assert.equal(await home(N2), null);
    await as(recep1);
    await assert.rejects(q('select smyl_set_patient_branch($1,$2,$3)', [uuid(), b1, '']), { code: '42501', message: /No tienes acceso/ }, 'no distingue «no existe» de «no lo veo»');
    await assert.rejects(q('select smyl_set_patient_branch($1,$2,$3)', [OTHER, b1, '']), { code: '42501' }, 'un paciente de otra clínica tampoco');
  });

  await t.test('el perfil global asigna a cualquier sucursal activa; una inactiva no', async () => {
    const r = await setBranch(global, N3, b2);
    assert.equal(r.to, b2);
    await admin();
    assert.equal(await home(N3), b2);
    await q('update smyl_branches set active = false where id = $1', [b3]);
    await q("update camila_pacientes set branch_id = null where id = $1", [N3]);
    await as(global);
    await assert.rejects(q('select smyl_set_patient_branch($1,$2,$3)', [N3, b3, '']), { code: 'P0002' });
    await admin(); await q('update smyl_branches set active = true where id = $1', [b3]);
  });

  await t.test('paciente con sucursal: es un traslado con la regla de siempre', async () => {
    await as(recep1);
    await assert.rejects(q('select smyl_set_patient_branch($1,$2,$3)', [N1, b2, 'prueba']), { code: '42501' }); // solo miembro de Lomas
    const r = await setBranch(global, N1, b2, 'se mudó');
    assert.equal(r.to, b2); assert.equal(r.from, b1);
    await admin();
    assert.equal(await home(N1), b2);
  });

  await t.test('un paciente que ya tiene sucursal se trata como traslado, no como asignación', async () => {
    await admin();
    await q("update camila_pacientes set branch_id = $2 where id = $1", [N2, b1]);
    const r = await setBranch(global, N2, b2);
    assert.equal(r.from, b1, 'se trata como traslado, no como asignación');
  });
  await t.test('una edición directa NO asigna sucursal en silencio (solo la función lo hace)', async () => {
    await admin();
    await q("update camila_pacientes set branch_id = null where id = $1", [N1]);
    await as(recep1);
    await assert.rejects(q('update camila_pacientes set branch_id = $2, telefono = $3 where id = $1', [N1, b1, '5555']), { code: '42501' });
    await q("update camila_pacientes set telefono = $2 where id = $1", [N1, '5555']);
    await admin();
    assert.equal((await q('select telefono from camila_pacientes where id = $1', [N1])).rows[0].telefono, '5555', 'la edición sí se guardó');
    assert.equal(await home(N1), null, 'corregir el teléfono no reclama al paciente');
  });

  await t.test('quien no es global no asigna a un paciente con citas en varias sucursales ni en otra distinta; el global sí', async () => {
    await as(recep1);
    await assert.rejects(q('select smyl_set_patient_branch($1,$2,$3)', [N4, b1, '']), { code: '42501', message: /citas en otra sucursal/ });
    await admin();
    assert.equal(await home(N4), null);
    await setBranch(global, N4, b2);
    await admin();
    assert.equal(await home(N4), b2);
  });

  await t.test('un traslado no escribe en el registro de asignaciones', async () => {
    await admin();
    const before = (await q("select count(*)::int n from smyl_patient_branch_backfill_log")).rows[0].n;
    await q("update camila_pacientes set branch_id = $2 where id = $1", [N2, b1]);
    await setBranch(global, N2, b2, 'traslado');
    await admin();
    assert.equal((await q("select count(*)::int n from smyl_patient_branch_backfill_log")).rows[0].n, before, 'el traslado no es una asignación');
    assert.equal(await home(N2), b2);
  });
  await t.test('un no global no asigna a una sucursal distinta de la única donde se atendió el paciente', async () => {
    const N5 = uuid();
    await admin();
    await q("insert into camila_pacientes(id,tenant_id,nombre,branch_id) values($1,$2,'N5 atendido en Plaza',null)", [N5, T]);
    await q("insert into smyl_appointments(tenant_id,patient_id,branch_id,professional_id,status,starts_at) values($1,$2,$3,$5,'completed',now()-interval '5 days'),($1,$2,$4,$5,'confirmed',now()+interval '5 days')", [T, N5, b2, b1, prof]);
    await as(recep1);
    await assert.rejects(q('select smyl_set_patient_branch($1,$2,$3)', [N5, b1, '']), { code: '42501', message: /citas en otra sucursal/ });
    await admin();
    assert.equal(await home(N5), null);
  });
});
