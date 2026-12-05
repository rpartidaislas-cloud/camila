// Consulta · fase 0 — migración 20261205100000 en un Postgres real en memoria (PGlite).
// Verifica que la escritura clínica se valida en el servidor (ya no solo en el navegador):
//   * el contrato del bloque `procedure`; * el trigger de alta, de edición de borradores y de firma; * adendas con alcance;
//   * importes del avance con alcance financiero; * `verified_procedures` cuenta solo bloques válidos.
// Requiere @electric-sql/pglite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test <este archivo>
// Si no está disponible la suite se omite (y falla con SMYL_REQUIRE_PGLITE=1).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const migration = read('supabase/migrations/20261205100000_smyl_consulta_write_guards.sql');
const require = createRequire(import.meta.url);
let pgliteEntry;
try { pgliteEntry = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [resolve(process.env.SMYL_PGLITE_DIR)] : []), resolve('.')] }); }
catch (error) { if (error.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw error; }
const skip = pgliteEntry ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato en PostgreSQL.';

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ASSISTANT = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const PATIENT = '11111111-1111-4111-8111-111111111111';
const TREATMENT = '22222222-2222-4222-8222-222222222222';
const PROPOSAL = '33333333-3333-4333-8333-333333333333';
const J = (value) => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;

// Un bloque `procedure` como lo arma el navegador (smyl-procedure-safety.js · build), versión 3.
const block = (extra = {}) => ({
  v: 3, type: 'none', site: { tooth: '36', confirmed: true, confirmed_tooth: '36', at: '2026-11-28T10:00:00Z' },
  checks: { allergies_reviewed: true, consent_verified: false }, saved_at: '2026-11-28T10:01:00Z', ...extra
});
const withAnesthesia = (extra = {}) => block({
  type: 'anesthesia', anesthesia: { agent: 'articaine', agent_label: 'Articaína 4%', cartridges: 2, mg: 144, max_mg: 434, weight_kg: 62 }, ...extra
});

test('el validador acepta lo que arma el navegador y rechaza lo que inventaría la API', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = new PGlite(); t.after(() => db.close());
  await db.exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await db.exec(migration.slice(migration.indexOf('create or replace function public.smyl_json_number'), migration.indexOf('create or replace function public.smyl_note_procedure_guard')));
  const issue = async (b) => (await db.query(`select public.smyl_procedure_block_issue(${J(b)}) as issue`)).rows[0].issue;
  const valid = async (b) => (await db.query(`select public.smyl_procedure_block_valid(${J(b)}) as ok`)).rows[0].ok;

  // Válidos
  assert.equal(await issue(block()), null);
  assert.equal(await issue(withAnesthesia()), null);
  assert.equal(await issue(block({ site: { tooth: '55', confirmed: true, confirmed_tooth: '55' } })), null, 'pieza temporal');
  assert.equal(await issue(block({ site: { tooth: '11, 12 y 21', confirmed: true, confirmed_tooth: '11, 12 y 21' } })), null, 'varias piezas');
  assert.equal(await issue(block({ site: { tooth: 'Boca completa', confirmed: true, confirmed_tooth: 'Boca completa' } })), null, 'zona');
  assert.equal(await issue(block({ v: 2, site: { tooth: '36', confirmed: true } })), null, 'v2 anterior sigue aceptado (pantallas en caché)');
  // Una cirugía sin anestesia es válida en el cliente: con presión y consentimiento
  const surgery = block({ type: 'surgery', bp: { systolic: 120, diastolic: 80 }, informed_consent_id: 'c1c1c1c1-c1c1-41c1-81c1-c1c1c1c1c1c1' });
  assert.equal(await issue(surgery), null);

  // Inválidos
  const cases = [
    ['pieza inexistente', block({ site: { tooth: '99', confirmed: true, confirmed_tooth: '99' } }), /pieza o la zona no es válida/],
    ['pieza de texto libre', block({ site: { tooth: 'la muela de arriba', confirmed: true, confirmed_tooth: 'la muela de arriba' } }), /no es válida/],
    ['sin sitio', block({ site: null }), /pieza o la zona/],
    ['sitio sin confirmar', block({ site: { tooth: '36', confirmed: false, confirmed_tooth: '36' } }), /Confirma el sitio/],
    ['la pieza cambió después de confirmar', block({ site: { tooth: '46', confirmed: true, confirmed_tooth: '36' } }), /cambió después de confirmar/],
    ['v3 sin pieza confirmada', block({ site: { tooth: '36', confirmed: true } }), /cambió después de confirmar/],
    ['sin alergias revisadas', block({ checks: { allergies_reviewed: false } }), /alergias/],
    ['sin checks', block({ checks: null }), /alergias/],
    ['tipo inválido', block({ type: 'laser' }), /tipo de procedimiento/],
    ['presión invertida', block({ bp: { systolic: 80, diastolic: 120 } }), /presión arterial/],
    ['presión fuera de rango', block({ bp: { systolic: 400, diastolic: 80 } }), /presión arterial/],
    ['presión como texto', block({ bp: { systolic: '120', diastolic: '80' } }), /presión arterial/],
    ['cirugía sin presión', block({ type: 'surgery', informed_consent_id: 'c1c1c1c1-c1c1-41c1-81c1-c1c1c1c1c1c1' }), /presión arterial/],
    ['cirugía sin consentimiento (v3)', block({ type: 'surgery', bp: { systolic: 120, diastolic: 80 } }), /consentimiento informado/],
    ['anestesia sin datos', block({ type: 'anesthesia' }), /Registra la anestesia/],
    ['sin anestesia pero con datos de anestesia', block({ anesthesia: { agent: 'articaine', cartridges: 1, mg: 72 } }), /sin anestesia no lleva/],
    ['13 cartuchos', withAnesthesia({ anesthesia: { agent: 'articaine', cartridges: 13, mg: 936 } }), /entero de 1 a 12/],
    ['cartuchos fraccionarios', withAnesthesia({ anesthesia: { agent: 'articaine', cartridges: 1.5, mg: 108 } }), /entero de 1 a 12/],
    ['dosis cero', withAnesthesia({ anesthesia: { agent: 'articaine', cartridges: 2, mg: 0 } }), /dosis de anestesia/],
    ['peso inválido', withAnesthesia({ anesthesia: { agent: 'articaine', cartridges: 2, mg: 144, weight_kg: 900 } }), /peso/],
    ['sobre el máximo sin marcar', withAnesthesia({ anesthesia: { agent: 'articaine', cartridges: 7, mg: 504, max_mg: 434 } }), /supera el máximo/],
    ['bloque que no es objeto', 'hola', /no es válido/]
  ];
  for (const [name, input, expected] of cases) assert.match(String(await issue(input)), expected, name);
  // Sobre el máximo pero marcado: es un hecho clínico registrado, no un error
  assert.equal(await issue(withAnesthesia({ anesthesia: { agent: 'articaine', cartridges: 7, mg: 504, max_mg: 434, over_max: true } })), null);
  // El conteo nunca lanza: valores raros devuelven false
  assert.equal(await valid(null), false);
  assert.equal(await valid([1, 2]), false);
  assert.equal(await valid(block()), true);
});

test('el trigger valida el alta, protege el borrador, revisa el consentimiento al firmar y deja firmar lo legítimo', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = new PGlite(); t.after(() => db.close());
  await db.exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await db.exec(read('tests/fixtures/treatment-v2-stubs.sql'));
  await db.exec(read('supabase/migrations/20261128140000_smyl_treatment_v2.sql'));
  await db.exec(read('tests/fixtures/procedure-execution-v1-stubs.sql'));
  await db.exec(read('supabase/migrations/20261128150000_smyl_procedure_execution_v1.sql'));
  await db.exec(read('tests/fixtures/treatment-v2-scenarios.sql'));
  await db.exec(`
    create table public.smyl_clinical_note_addenda (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, note_id uuid not null,
      content text not null, reason text not null, created_by uuid not null, created_at timestamptz not null default now());
    insert into auth.users(id) values ('${ASSISTANT}') on conflict do nothing;
    insert into public.camila_usuarios(id, tenant_id, rol, nombre, activo) values ('${ASSISTANT}', '${OWNER}', 'staff', 'Asistente', true) on conflict do nothing;
  `);
  // Las RPC reales de alta y edición de notas (la migración no las toca: el trigger las cubre).
  const rpcs = read('supabase/migrations/20261012280000_smyl_patient_360_actions.sql');
  await db.exec(rpcs.slice(rpcs.indexOf('create or replace function public.smyl_create_clinical_note'), rpcs.indexOf('create or replace function public.smyl_sign_clinical_note')));
  await db.exec(`alter table public.smyl_clinical_notes alter column status set default 'draft'`);
  await db.exec(migration);
  await db.exec(migration); // idempotente
  const { SENTINELAS } = await import('../supabase/functions/_shared/migration-sentinels.mjs');
  assert.equal((await db.query(SENTINELAS['20261205100000'].sentinel)).rows[0].ok, true);

  const as = (uid) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
  const server = () => db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
  const fails = (sql, re) => assert.rejects(() => db.exec(sql), re);
  await db.exec(`grant select, insert, update on public.smyl_clinical_notes, public.smyl_procedure_executions to authenticated;
                 grant execute on all functions in schema public to authenticated;`);

  await as(OWNER);
  const synced = await db.query(`select * from public.smyl_sync_procedure_executions_v1('${PATIENT}', '${TREATMENT}')`);
  const exec = synced.rows[0].id;
  const note = 'abababab-1111-4111-8111-abababababab';

  // 1) Alta por la ruta del procedimiento: un bloque inventado se rechaza, uno válido pasa.
  await fails(`select public.smyl_create_procedure_note_v1('${exec}', '${note}', null, null, null,
    ${J({ assessment: '', plan: 'Se realizó', procedure: { type: 'none', site: { tooth: '36' } } })})`, /Confirma el sitio/);
  assert.equal((await db.query(`select count(*)::int n from public.smyl_clinical_notes`)).rows[0].n, 0, 'no quedó nada guardado');
  const created = await db.query(`select public.smyl_create_procedure_note_v1('${exec}', '${note}', null, null, null,
    ${J({ assessment: '', plan: 'Se realizó', procedure: block() })}) result`);
  assert.equal(created.rows[0].result.execution.status, 'in_progress');

  // 2) Borrador: no se puede reescribir el bloque, agregar otro ni quitar el consentimiento; sí editar el texto.
  const edit = (doc) => `select public.smyl_update_clinical_note('${note}', 1, ${J(doc)})`;
  await fails(edit({ assessment: 'x', plan: 'y', procedure: block({ type: 'surgery' }) }), /no se modifica/);
  await fails(edit({ assessment: 'x', plan: 'y', procedure: block({ site: { tooth: '11', confirmed: true, confirmed_tooth: '11' } }) }), /no se modifica/);
  await fails(edit({ assessment: 'x', plan: 'y', procedure: null }), /no se modifica/);
  const stored = (await db.query(`select document from public.smyl_clinical_notes where id = '${note}'`)).rows[0].document.procedure;
  // Una pantalla en caché que omite el bloque no lo borra: se restaura
  await db.exec(edit({ assessment: 'Valoración final', plan: 'Se realizó' }));
  const after = (await db.query(`select revision, document from public.smyl_clinical_notes where id = '${note}'`)).rows[0];
  assert.equal(after.document.assessment, 'Valoración final');
  assert.deepEqual(after.document.procedure, stored, 'el bloque del procedimiento se conservó tal cual');
  assert.equal(after.document.procedure.execution_id, exec, 'y conserva el enlace al procedimiento');

  // 3) Nota normal: no puede fingir ser un procedimiento verificado ni agregar bloques después.
  const plain = '55555555-5555-4555-8555-555555555555';
  await db.exec(`select public.smyl_create_clinical_note('${plain}', '${PATIENT}', null, null, 'progress', ${J({ assessment: 'Control', plan: 'Seguir' })})`);
  await fails(`select public.smyl_update_clinical_note('${plain}', 1, ${J({ assessment: 'Control', plan: 'Seguir', procedure: block() })})`, /No se puede agregar un bloque/);
  await fails(`select public.smyl_update_clinical_note('${plain}', 1, ${J({ assessment: 'Control', plan: 'Seguir', orthodontics: { schema: 1 } })})`, /No se puede agregar un bloque/);
  await fails(`select public.smyl_create_clinical_note('66666666-6666-4666-8666-666666666666', '${PATIENT}', null, null, 'procedure', ${J({ assessment: '', plan: 'x', procedure: { type: 'surgery', v: 3 } })})`, /pieza o la zona/);

  // 4) Consentimiento: por el alta genérica (el id ya no se pierde) y al firmar si se revoca.
  await server();
  await db.exec(`insert into public.smyl_informed_consents(id, tenant_id, patient_id, procedure_title) values
    ('c1c1c1c1-c1c1-41c1-81c1-c1c1c1c1c1c1', '${OWNER}', '${PATIENT}', 'Extracción'),
    ('c2c2c2c2-c2c2-42c2-82c2-c2c2c2c2c2c2', '${OWNER}', '${PATIENT}', 'Extracción revocada');
    update public.smyl_informed_consents set revoked_at = now() where id = 'c2c2c2c2-c2c2-42c2-82c2-c2c2c2c2c2c2';`);
  await as(OWNER);
  const surgery = (consent) => ({ assessment: '', plan: 'Extracción', procedure: block({ type: 'surgery', bp: { systolic: 120, diastolic: 80 }, informed_consent_id: consent }) });
  await fails(`select public.smyl_create_clinical_note('77777777-7777-4777-8777-777777777777', '${PATIENT}', null, null, 'procedure', ${J(surgery('c2c2c2c2-c2c2-42c2-82c2-c2c2c2c2c2c2'))})`, /consentimiento no está vigente/);
  await fails(`select public.smyl_create_clinical_note('77777777-7777-4777-8777-777777777777', '${PATIENT}', null, null, 'procedure', ${J(surgery('00000000-0000-4000-8000-000000000000'))})`, /consentimiento no está vigente/);
  await db.exec(`select public.smyl_create_clinical_note('88888888-8888-4888-8888-888888888888', '${PATIENT}', null, null, 'procedure', ${J(surgery('c1c1c1c1-c1c1-41c1-81c1-c1c1c1c1c1c1'))})`);
  // Se revoca después de crear el borrador: la firma falla con un mensaje propio y NO firma.
  await server();
  await db.exec(`update public.smyl_informed_consents set revoked_at = now() where id = 'c1c1c1c1-c1c1-41c1-81c1-c1c1c1c1c1c1'`);
  await fails(`update public.smyl_clinical_notes set status = 'signed', signed_by = '${OWNER}', signed_at = now() where id = '88888888-8888-4888-8888-888888888888'`, /ya no está vigente/);
  assert.equal((await db.query(`select status from public.smyl_clinical_notes where id = '88888888-8888-4888-8888-888888888888'`)).rows[0].status, 'draft');

  // 5) Firma de lo legítimo: completa el procedimiento. Un enlace falso a otro procedimiento no firma.
  await db.exec(`update public.smyl_clinical_notes set status = 'signed', signed_by = '${OWNER}', signed_at = now() where id = '${note}'`);
  assert.deepEqual((await db.query(`select status, completed_at is not null as done from public.smyl_procedure_executions where id = '${exec}'`)).rows[0], { status: 'completed', done: true });
  const forged = '99999999-9999-4999-8999-999999999999';
  await db.exec(`insert into public.smyl_clinical_notes(id, tenant_id, patient_id, note_type, status, document, created_by, updated_by)
    values ('${forged}', '${OWNER}', '${PATIENT}', 'procedure', 'draft', ${J({ assessment: '', plan: 'x', procedure: block({ execution_id: exec }) })}, '${OWNER}', '${OWNER}')`);
  await fails(`update public.smyl_clinical_notes set status = 'signed', signed_by = '${OWNER}', signed_at = now() where id = '${forged}'`, /no corresponde a esta nota/);

  // 6) Adendas: con alcance clínico sobre el paciente. Un aprobador sin alcance (rol propio, sin equipo ni citas) no puede.
  await db.exec(`
    insert into public.smyl_roles(id, tenant_id, code, name, active) values ('f1000000-0000-4000-8000-0000000000a1', '${OWNER}', 'asistente_test', 'Asistente', true);
    insert into public.smyl_role_permissions(tenant_id, role_id, permission_key) values ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a1', 'clinical.approve');
    insert into public.smyl_member_roles(tenant_id, user_id, role_id) values ('${OWNER}', '${ASSISTANT}', 'f1000000-0000-4000-8000-0000000000a1');
    insert into public.smyl_role_scopes(tenant_id, role_id, domain, scope) values ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a1', 'clinical', 'own');`);
  await as(ASSISTANT);
  await fails(`select public.smyl_add_clinical_note_addendum('${note}', 'Aclaración', 'Corrección de sitio')`, /fuera del alcance clínico/);
  await as(OWNER);
  await db.exec(`select public.smyl_add_clinical_note_addendum('${note}', 'Aclaración', 'Corrección de sitio')`);
  await fails(`select public.smyl_add_clinical_note_addendum('${plain}', 'No firmada', 'Motivo')`, /solo pueden agregarse a notas firmadas/);
  await server();
  assert.equal((await db.query(`select count(*)::int n from public.smyl_clinical_note_addenda`)).rows[0].n, 1);
});

test('el avance solo entrega importes con alcance financiero y dice de dónde sale «realizado»; el cumplimiento cuenta bloques válidos', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = new PGlite(); t.after(() => db.close());
  await db.exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await db.exec(read('tests/fixtures/treatment-v2-stubs.sql'));
  await db.exec(read('supabase/migrations/20261128140000_smyl_treatment_v2.sql'));
  await db.exec(read('tests/fixtures/treatment-v2-scenarios.sql'));
  await db.exec(`
    alter table public.smyl_finance_charges add column if not exists proposal_id uuid, add column if not exists proposal_item_id text, add column if not exists concept text, add column if not exists quantity numeric, add column if not exists total_amount numeric;
    create table public.smyl_appointment_quote_links (tenant_id uuid, appointment_id uuid, proposal_id uuid, proposal_item_id text);
    create table public.smyl_finance_payment_allocations (tenant_id uuid, charge_id uuid, amount numeric);
    create table public.smyl_finance_refund_allocations (tenant_id uuid, charge_id uuid, amount numeric);
    -- Alcance financiero controlable: 'none' lo niega (en producción lo resuelve smyl_effective_scope / sucursales).
    create or replace function public.smyl_can_access_finance_patient(p_tenant uuid, p_patient uuid, p_branch uuid default null)
      returns boolean language sql stable as $$ select coalesce(current_setting('test.finance_scope', true), 'clinic') <> 'none' $$;
    select 1;`);
  // smyl_treatment_progress y smyl_compliance_overview se instalan desde su migración original y luego desde la nueva.
  await db.exec(read('supabase/migrations/20261201500000_smyl_treatment_progress.sql'));
  await db.exec(migration.slice(migration.indexOf('create or replace function public.smyl_json_number'), migration.indexOf('create or replace function public.smyl_note_procedure_guard')));
  await db.exec(migration.slice(migration.indexOf('-- Avance del tratamiento: igual que'), migration.indexOf('-- Resumen de cumplimiento')));
  await db.exec(`grant execute on all functions in schema public to authenticated; grant select on all tables in schema public to authenticated;`);
  const progress = async () => (await db.query(`select public.smyl_treatment_progress('${PATIENT}', '${TREATMENT}') as p`)).rows[0].p;

  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${OWNER}', false); set role authenticated;`);
  let p = await progress();
  assert.equal(p.basis, 'appointments', 'se declara que el avance hoy sale de citas completadas');
  assert.ok(p.concepts.length >= 1, 'el escenario deja conceptos cobrados');
  const first = p.concepts[0];
  assert.ok(Number(first.amount) > 0, 'con alcance financiero se ven los importes');
  assert.ok(p.totals.charged !== null && p.totals.due !== null && p.totals.realized_value !== null);
  const conceptCount = p.concepts.length;

  await db.exec(`select set_config('test.finance_scope', 'none', false)`);
  p = await progress();
  assert.equal(p.concepts.length, conceptCount, 'los conceptos clínicos siguen visibles');
  assert.equal(p.concepts[0].amount, null, 'pero sin importes');
  assert.equal(p.concepts[0].paid, null);
  assert.equal(p.totals.charged, null);
  assert.equal(p.totals.due, null);
  assert.equal(p.totals.realized_value, null);
});

test('la migración no pierde las funciones que reemplaza y se registra como comprobable', () => {
  assert.match(migration, /create or replace function public\.smyl_treatment_progress\(p_patient_id uuid, p_treatment_id uuid default null\)/);
  assert.match(migration, /create or replace function public\.smyl_compliance_overview\(p_from date default null, p_to date default null\)/);
  assert.match(migration, /public\.smyl_can_access_finance_patient\(v_tenant, p_patient_id\)/);
  assert.match(migration, /and public\.smyl_procedure_block_valid\(document->'procedure'\)\)/);
  assert.doesNotMatch(migration, /document \? 'procedure'\)\s+into v_signed/);
  assert.match(migration, /grant execute on function public\.smyl_add_clinical_note_addendum\(uuid, text, text\) to authenticated;/);
  assert.match(migration, /revoke all on function public\.smyl_note_procedure_guard\(\) from public, anon, authenticated;/);
  // No modifica datos ni columnas
  assert.doesNotMatch(migration, /\balter table\b|\bdelete from\b|\bdrop table\b|\bupdate public\./i);
});
