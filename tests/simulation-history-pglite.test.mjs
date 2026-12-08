// Simulador · fase 2 — historial de generaciones y consentimiento firmado, en un Postgres real en memoria (PGlite).
// Requiere @electric-sql/pglite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test <este archivo>
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const pricing = read('supabase/migrations/20261124120000_smyl_provider_pricing.sql');
const migration = read('supabase/migrations/20261216100000_smyl_simulation_history.sql');
const require = createRequire(import.meta.url);
let pgliteEntry;
try { pgliteEntry = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [resolve(process.env.SMYL_PGLITE_DIR)] : []), resolve('.')] }); }
catch (error) { if (error.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw error; }
const skip = pgliteEntry ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato en PostgreSQL.';

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_OWNER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const WRITER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'; // clinical.read + clinical.write
const RECEPTION = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'; // solo patients.read, sin clinical.read
const MANAGER = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'; // clinic.manage
const NOSCOPE = 'ffffffff-ffff-4fff-8fff-ffffffffffff'; // clinical.read + clinical.write, alcance «own» sin equipo
const PATIENT = '11111111-1111-4111-8111-111111111111';
const ROLE = (n) => `f1000000-0000-4000-8000-0000000000a${n}`;

// PNG de 1x1 válido (cabecera real) repetido en un comentario para pasar el mínimo de longitud.
const png = (extra = '') => {
  const bytes = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000001e221bc330000000049454e44ae426082', 'hex'), Buffer.from(extra.padEnd(260, 'x'))]);
  return { url: 'data:image/png;base64,' + bytes.toString('base64'), sha: createHash('sha256').update(bytes).digest('hex') };
};
// Huella del texto sim-consent-v1 exactamente como la calcula el cliente (UTF-8 de la constante de smyl-sim-consent.js).
const consentText = read('smyl-sim-consent.js').match(/const LEGACY_TEXT = '([^']*)';/)[1];
const HASH = createHash('sha256').update(consentText, 'utf8').digest('hex');

async function setup(PGlite) {
  const db = new PGlite();
  await db.exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  await db.exec(`
    create or replace function public.camila_es_miembro(p_tenant_id uuid) returns boolean language sql security definer stable set search_path = public as $$
      select p_tenant_id = auth.uid() or exists (select 1 from public.camila_usuarios where tenant_id = p_tenant_id and id = auth.uid() and activo) $$;
    insert into auth.users(id) values ('${OWNER}'), ('${OTHER_OWNER}'), ('${WRITER}'), ('${RECEPTION}'), ('${MANAGER}'), ('${NOSCOPE}');
    insert into public.camila_tenants(id, nombre) values ('${OWNER}', 'SMYL A'), ('${OTHER_OWNER}', 'SMYL B');
    insert into public.camila_usuarios(id, tenant_id, rol, nombre, activo) values
      ('${WRITER}', '${OWNER}', 'staff', 'Escribe', true), ('${RECEPTION}', '${OWNER}', 'staff', 'Recepción', true),
      ('${MANAGER}', '${OWNER}', 'staff', 'Administra', true), ('${NOSCOPE}', '${OWNER}', 'staff', 'Sin alcance', true);
    insert into public.camila_pacientes(id, tenant_id, nombre) values ('${PATIENT}', '${OWNER}', 'Paciente de prueba');
    insert into public.smyl_roles(id, tenant_id, code, name) values
      ('${ROLE(1)}', '${OWNER}', 'escribe_t', 'Escribe'), ('${ROLE(2)}', '${OWNER}', 'recep_t', 'Recepción'), ('${ROLE(3)}', '${OWNER}', 'admin_t', 'Administra'), ('${ROLE(4)}', '${OWNER}', 'sinalcance_t', 'Sin alcance');
    insert into public.smyl_role_permissions(tenant_id, role_id, permission_key) values
      ('${OWNER}', '${ROLE(1)}', 'clinical.read'), ('${OWNER}', '${ROLE(1)}', 'clinical.write'),
      ('${OWNER}', '${ROLE(2)}', 'patients.read'),
      ('${OWNER}', '${ROLE(3)}', 'clinic.manage'),
      ('${OWNER}', '${ROLE(4)}', 'clinical.read'), ('${OWNER}', '${ROLE(4)}', 'clinical.write');
    insert into public.smyl_member_roles(tenant_id, user_id, role_id) values
      ('${OWNER}', '${WRITER}', '${ROLE(1)}'), ('${OWNER}', '${RECEPTION}', '${ROLE(2)}'), ('${OWNER}', '${MANAGER}', '${ROLE(3)}'), ('${OWNER}', '${NOSCOPE}', '${ROLE(4)}');
    insert into public.smyl_role_scopes(tenant_id, role_id, domain, scope) values
      ('${OWNER}', '${ROLE(1)}', 'clinical', 'clinic'), ('${OWNER}', '${ROLE(1)}', 'patients', 'clinic'),
      ('${OWNER}', '${ROLE(2)}', 'patients', 'clinic'),
      ('${OWNER}', '${ROLE(4)}', 'clinical', 'own'), ('${OWNER}', '${ROLE(4)}', 'patients', 'own');`);
  await db.exec(pricing);
  await db.exec(migration);
  await db.exec(migration); // idempotente
  // En Supabase el rol de servicio salta RLS. Grants reales: los helpers de las políticas ya los concede pglite-base.sql (réplica de
  // sus migraciones), camila_es_miembro según camila_team.sql y las funciones nuevas según la propia migración.
  await db.exec(`alter role service_role bypassrls; revoke execute on function public.camila_es_miembro(uuid) from public; grant execute on function public.camila_es_miembro(uuid) to authenticated;`);
  return db;
}
const as = (db, uid) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
const admin = (db) => db.exec(`reset role; set role service_role;`);
const superuser = (db) => db.exec(`reset role;`);
const q = (db, sql) => db.query(sql).then((r) => r.rows);
const fails = (db, sql, re) => assert.rejects(() => db.exec(sql), re);
const sign = async (db, uid, { name = 'Ana Pérez', role = 'paciente', version = 'sim-consent-v1', doc = HASH, patient = null, signature = png() } = {}) => {
  await as(db, uid);
  return (await q(db, `select public.smyl_record_simulation_consent('${name}', '${role}', '${version}', '${doc}', '${signature.url}', '${signature.sha}', ${patient ? `'${patient}'` : 'null'}) as id`))[0].id;
};
// Inserta una fila como lo hace la Edge Function (rol de servicio).
const insertGeneration = async (db, { tenant = OWNER, requestId, outcome = 'success', patient = null, actor = WRITER, consent = null, provider = 'openai', model = 'gpt-image-2-2026-04-21' } = {}) => {
  await admin(db);
  await db.exec(`insert into public.smyl_simulation_generations (tenant_id, actor_id, patient_id, consent_id, request_id, params, prompt, provider, model, outcome, status, error_code)
    values ('${tenant}', '${actor}', ${patient ? `'${patient}'` : 'null'}, ${consent ? `'${consent}'` : 'null'}, '${requestId}', '{"mode":"veneers"}', 'prompt de prueba', '${provider}', '${model}', '${outcome}',
    '${outcome === 'success' ? 'generated' : 'failed'}', ${outcome === 'success' ? 'null' : "'provider_error'"})`);
};

async function withDb(fn) {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite);
  try { await fn(db); } finally { await db.close(); }
}

test('firma válida se guarda y la huella coincide con los bytes del PNG', { skip }, () => withDb(async (db) => {
  const id = await sign(db, RECEPTION); // cualquier integrante activo puede registrar la firma
  await superuser(db);
  const [row] = await q(db, `select * from public.smyl_simulation_consents where id = '${id}'`);
  assert.equal(row.signer_name, 'Ana Pérez');
  assert.equal(row.method, 'firma_en_pantalla');
  assert.equal(row.created_by, RECEPTION);
  assert.equal(row.tenant_id, OWNER);
  assert.equal(row.patient_id, null);
  // Con paciente del mismo tenant y alcance también se guarda.
  const linked = await sign(db, WRITER, { patient: PATIENT, role: 'tutor' });
  assert.ok(linked);
}));

test('formatos inválidos se rechazan con 22023 y nadie de otra clínica ni sin sesión firma', { skip }, () => withDb(async (db) => {
  const ok = png();
  const call = (over) => {
    const a = { name: 'Ana Pérez', role: 'paciente', version: 'sim-consent-v1', doc: HASH, url: ok.url, sha: ok.sha, ...over };
    return `select public.smyl_record_simulation_consent('${a.name}', '${a.role}', '${a.version}', '${a.doc}', '${a.url}', '${a.sha}')`;
  };
  await as(db, WRITER);
  await fails(db, call({ name: 'A' }), /Faltan datos/);
  await fails(db, call({ role: 'doctor' }), /Faltan datos/);
  await fails(db, call({ version: 'v 1!' }), /Faltan datos/);
  await fails(db, call({ doc: 'abc' }), /Faltan datos/);
  await fails(db, call({ doc: '0'.repeat(64) }), /no corresponde a una versión válida/); // huella que no es la del texto
  await fails(db, call({ version: 'sim-consent-v9' }), /no corresponde a una versión válida/); // versión inexistente
  await fails(db, call({ url: 'data:image/jpeg;base64,AAAA' }), /firma no es válida/);
  await fails(db, call({ url: 'data:image/png;base64,iVBORw0KGgoAAAA' }), /firma no es válida/); // demasiado corta
  await fails(db, call({ sha: '0'.repeat(64) }), /no coincide/);
  await fails(db, call({ url: ok.url + '!' }), /firma no es válida/);
  await as(db, '99999999-9999-4999-8999-999999999999');
  await fails(db, call({}), /No tienes permiso/);
  await as(db, WRITER);
  // Un paciente de otra clínica o inexistente no se acepta.
  await fails(db, `select public.smyl_record_simulation_consent('Ana Pérez', 'paciente', 'sim-consent-v1', '${HASH}', '${ok.url}', '${ok.sha}', '22222222-2222-4222-8222-222222222222')`, /No tienes acceso/);
  // Alcance «own» sin equipo ni citas: no puede ligar la firma al paciente.
  await as(db, NOSCOPE);
  await fails(db, `select public.smyl_record_simulation_consent('Ana Pérez', 'paciente', 'sim-consent-v1', '${HASH}', '${ok.url}', '${ok.sha}', '${PATIENT}')`, /No tienes acceso/);
  await superuser(db);
  assert.equal((await q(db, 'select count(*)::int n from public.smyl_simulation_consents'))[0].n, 0);
}));

test('el consentimiento es inmutable y no se inserta directo desde la sesión', { skip }, () => withDb(async (db) => {
  const id = await sign(db, WRITER);
  const s = png('otra');
  await superuser(db);
  await fails(db, `update public.smyl_simulation_consents set signer_name = 'Otra Persona' where id = '${id}'`, /no se modifica/);
  await fails(db, `delete from public.smyl_simulation_consents where id = '${id}'`, /no se modifica ni se elimina/);
  await as(db, WRITER);
  await fails(db, `insert into public.smyl_simulation_consents (tenant_id, signer_name, signer_role, text_version, document_sha256, signature_png, signature_sha256, created_by)
    values ('${OWNER}', 'Ana', 'paciente', 'sim-consent-v1', '${HASH}', '${s.url}', '${s.sha}', '${WRITER}')`, /permission denied/);
  await fails(db, `update public.smyl_simulation_consents set signer_name = 'X' where id = '${id}'`, /permission denied/);
}));

test('el historial: solo servicio inserta; solo estado y calificación cambian; no se borra; request_id no se duplica', { skip }, () => withDb(async (db) => {
  await insertGeneration(db, { requestId: 'r-1' });
  await fails(db, `insert into public.smyl_simulation_generations (tenant_id, request_id, outcome) values ('${OWNER}', 'r-1', 'success')`, /duplicate key|unique/);
  await as(db, WRITER);
  await fails(db, `insert into public.smyl_simulation_generations (tenant_id, request_id, outcome) values ('${OWNER}', 'r-x', 'success')`, /permission denied/);
  await superuser(db);
  await fails(db, `update public.smyl_simulation_generations set prompt = 'cambiado' where request_id = 'r-1'`, /solo admite cambiar/);
  await fails(db, `update public.smyl_simulation_generations set outcome = 'error' where request_id = 'r-1'`, /solo admite cambiar/);
  await fails(db, `delete from public.smyl_simulation_generations where request_id = 'r-1'`, /no se elimina/);
  // Restricciones de la tabla.
  await admin(db);
  await fails(db, `insert into public.smyl_simulation_generations (tenant_id, request_id, outcome, params) values ('${OWNER}', 'r-2', 'success', '[]')`, /check/);
  await fails(db, `insert into public.smyl_simulation_generations (tenant_id, request_id, outcome, status) values ('${OWNER}', 'r-3', 'success', 'otro')`, /check/);
  await fails(db, `insert into public.smyl_simulation_generations (tenant_id, request_id, outcome, consent_id) values ('${OWNER}', 'r-4', 'success', '33333333-3333-4333-8333-333333333333')`, /foreign key/);
}));

test('transiciones de estado: generated → accepted | discarded; el estado final no cambia; failed no cambia', { skip }, () => withDb(async (db) => {
  await insertGeneration(db, { requestId: 'a' });
  await insertGeneration(db, { requestId: 'b' });
  await insertGeneration(db, { requestId: 'c', outcome: 'error' });
  await as(db, WRITER);
  await db.exec(`select public.smyl_simulation_generation_feedback('a', 'accepted')`);
  await db.exec(`select public.smyl_simulation_generation_feedback('a', 'accepted')`); // repetir es inofensivo
  await fails(db, `select public.smyl_simulation_generation_feedback('a', 'discarded')`, /estado final/);
  await db.exec(`select public.smyl_simulation_generation_feedback('b', 'discarded')`);
  await fails(db, `select public.smyl_simulation_generation_feedback('c', 'accepted')`, /estado final/);
  await fails(db, `select public.smyl_simulation_generation_feedback('a', 'borrada')`, /Estado no válido/);
  await fails(db, `select public.smyl_simulation_generation_feedback('nada', 'accepted')`, /No se encontró/);
  await fails(db, `select public.smyl_simulation_generation_feedback('a')`, /nada que registrar/);
  const rows = await q(db, `select request_id, status, status_at is not null as has_at from public.smyl_simulation_generations order by request_id`);
  assert.deepEqual(rows.map((r) => [r.request_id, r.status, r.has_at]), [['a', 'accepted', true], ['b', 'discarded', true], ['c', 'failed', false]]);
  // El guardián también frena el cambio directo con privilegios altos.
  await superuser(db);
  await fails(db, `update public.smyl_simulation_generations set status = 'generated' where request_id = 'a'`, /estado final/);
  await fails(db, `update public.smyl_simulation_generations set status = 'accepted' where request_id = 'c'`, /estado final/);
}));

test('quien generó puede aceptar sin clinical.write, pero no calificar; calificar exige clinical.write', { skip }, () => withDb(async (db) => {
  await insertGeneration(db, { requestId: 'r1', actor: RECEPTION });
  await insertGeneration(db, { requestId: 'r2', actor: RECEPTION });
  await as(db, RECEPTION);
  await db.exec(`select public.smyl_simulation_generation_feedback('r1', 'accepted')`);
  await fails(db, `select public.smyl_simulation_generation_feedback('r2', null, 'up')`, /No tienes permiso para calificar/);
  // Un integrante sin clinical.write que no generó la imagen tampoco cambia su estado.
  await as(db, MANAGER);
  await fails(db, `select public.smyl_simulation_generation_feedback('r2', 'discarded')`, /No tienes permiso para cambiar/);
  // clinical.write califica; el motivo solo va con «down»; la nota máx. 300.
  await as(db, WRITER);
  await fails(db, `select public.smyl_simulation_generation_feedback('r2', null, 'up', 'otro')`, /Motivo no válido/);
  await fails(db, `select public.smyl_simulation_generation_feedback('r2', null, 'down', 'inventado')`, /Motivo no válido/);
  await fails(db, `select public.smyl_simulation_generation_feedback('r2', null, 'down', 'otro', '${'x'.repeat(301)}')`, /nota no es válida/);
  await db.exec(`select public.smyl_simulation_generation_feedback('r2', null, 'down', 'cambio_encia', 'Se movió la encía')`);
  const [row] = await q(db, `select rating, rating_reason, rating_note, rated_by, rated_at is not null as at from public.smyl_simulation_generations where request_id = 'r2'`);
  assert.deepEqual([row.rating, row.rating_reason, row.rating_note, row.rated_by, row.at], ['down', 'cambio_encia', 'Se movió la encía', WRITER, true]);
  // Cambiar de opinión a 👍 limpia el motivo.
  await db.exec(`select public.smyl_simulation_generation_feedback('r2', null, 'up')`);
  const [again] = await q(db, `select rating, rating_reason, rating_note from public.smyl_simulation_generations where request_id = 'r2'`);
  assert.deepEqual([again.rating, again.rating_reason, again.rating_note], ['up', null, null]);
}));

test('una generación con error no se califica', { skip }, () => withDb(async (db) => {
  await insertGeneration(db, { requestId: 'e1', outcome: 'error' });
  await as(db, WRITER);
  await fails(db, `select public.smyl_simulation_generation_feedback('e1', null, 'down', 'otro')`, /sí se generó/);
  await superuser(db);
  await fails(db, `update public.smyl_simulation_generations set rating = 'up' where request_id = 'e1'`, /sí se generó/);
}));

test('otra clínica no ve ni califica; recepción sin clinical.read no lee; alcance del paciente se respeta', { skip }, () => withDb(async (db) => {
  const consent = await sign(db, WRITER);
  await insertGeneration(db, { requestId: 'mine', consent });
  await insertGeneration(db, { requestId: 'patient-row', patient: PATIENT });
  await insertGeneration(db, { tenant: OTHER_OWNER, requestId: 'theirs', actor: OTHER_OWNER });
  const count = async (uid) => { await as(db, uid); return (await q(db, 'select count(*)::int n from public.smyl_simulation_generations'))[0].n; };
  assert.equal(await count(WRITER), 2); // las dos de su clínica, ninguna ajena
  assert.equal(await count(OTHER_OWNER), 1);
  assert.equal(await count(RECEPTION), 0); // sin clinical.read
  assert.equal(await count(NOSCOPE), 1); // clinical.read pero alcance «own»: sin la fila de ese paciente
  await as(db, WRITER);
  assert.equal((await q(db, 'select count(*)::int n from public.smyl_simulation_consents'))[0].n, 1);
  await as(db, RECEPTION);
  assert.equal((await q(db, 'select count(*)::int n from public.smyl_simulation_consents'))[0].n, 0);
  // Otra clínica: no existe para ella.
  await as(db, OTHER_OWNER);
  await fails(db, `select public.smyl_simulation_generation_feedback('mine', 'accepted')`, /No se encontró/);
  await fails(db, `select public.smyl_simulation_generation_feedback('mine', null, 'up')`, /No se encontró/);
  assert.equal((await q(db, 'select count(*)::int n from public.smyl_simulation_consents'))[0].n, 0);
  // Alcance de paciente: quien tiene clinical.write pero no alcance sobre el paciente no cambia ni califica.
  await as(db, NOSCOPE);
  await fails(db, `select public.smyl_simulation_generation_feedback('patient-row', 'accepted')`, /No tienes acceso a este paciente/);
  await fails(db, `select public.smyl_simulation_generation_feedback('patient-row', null, 'up')`, /No tienes acceso a este paciente/);
  await as(db, WRITER);
  await db.exec(`select public.smyl_simulation_generation_feedback('patient-row', null, 'up')`);
}));

test('lectura de firmas: solo quien la creó o quien tiene clinic.manage (con alcance del paciente)', { skip }, () => withDb(async (db) => {
  await sign(db, RECEPTION); // sin paciente
  await sign(db, WRITER, { patient: PATIENT }); // ligada a un paciente
  const count = async (uid) => { await as(db, uid); return (await q(db, 'select count(*)::int n from public.smyl_simulation_consents'))[0].n; };
  assert.equal(await count(RECEPTION), 1); // solo la suya
  assert.equal(await count(WRITER), 1); // la suya (tiene alcance sobre el paciente); clinical.read no basta para ver la ajena
  assert.equal(await count(MANAGER), 1); // clinic.manage ve la ajena sin paciente, pero no la del paciente sin alcance clínico sobre él
  assert.equal(await count(OWNER), 1); // en este esquema mínimo el titular no tiene fila de «dueño» en camila_usuarios: sin alcance de paciente
  assert.equal(await count(OTHER_OWNER), 0);
  // Una baja (usuario inactivo cuya cuenta aún inicia sesión) deja de ver las firmas que capturó.
  await superuser(db);
  await db.exec(`update public.camila_usuarios set activo = false where id = '${RECEPTION}'`);
  assert.equal(await count(RECEPTION), 0);
}));

test('resumen de costo: exige clinic.manage; cuenta éxitos, errores y estados; costo = éxitos × precio por imagen o vacío', { skip }, () => withDb(async (db) => {
  await insertGeneration(db, { requestId: 's1' });
  await insertGeneration(db, { requestId: 's2' });
  await insertGeneration(db, { requestId: 's3', outcome: 'error' });
  await insertGeneration(db, { requestId: 'g1', provider: 'google', model: 'gemini-x' });
  await insertGeneration(db, { tenant: OTHER_OWNER, requestId: 'ajena', actor: OTHER_OWNER });
  await as(db, WRITER);
  await db.exec(`select public.smyl_simulation_generation_feedback('s1', 'accepted')`);
  await db.exec(`select public.smyl_simulation_generation_feedback('s2', 'discarded')`);
  await fails(db, `select * from public.smyl_simulation_cost_summary(current_date - 30, current_date)`, /No tienes permiso/);
  await as(db, RECEPTION);
  await fails(db, `select * from public.smyl_simulation_cost_summary(current_date - 30, current_date)`, /No tienes permiso/);

  await as(db, MANAGER);
  await fails(db, `select * from public.smyl_simulation_cost_summary(current_date, current_date - 1)`, /rango de fechas/);
  // Sin precio cargado: conteos correctos y costo vacío (no se inventa).
  let rows = await q(db, `select * from public.smyl_simulation_cost_summary(current_date - 30, current_date + 1)`);
  const openai = rows.find((r) => r.provider === 'openai');
  assert.deepEqual([Number(openai.generations), Number(openai.successes), Number(openai.errors), Number(openai.accepted), Number(openai.discarded)], [3, 2, 1, 1, 1]);
  assert.equal(openai.cost_mxn, null);
  assert.equal(rows.length, 2); // openai y google; la clínica ajena no aparece
  // Con precio en MXN por imagen: 2 éxitos × 1.50.
  await superuser(db);
  await db.exec(`update public.smyl_provider_prices set price = 1.50, currency = 'MXN', effective_from = date '2020-01-01' where provider = 'openai' and model = 'gpt-image-2-2026-04-21' and metric = 'image'`);
  await as(db, MANAGER);
  rows = await q(db, `select * from public.smyl_simulation_cost_summary(current_date - 30, current_date + 1)`);
  assert.equal(Number(rows.find((r) => r.provider === 'openai').cost_mxn), 3);
  assert.equal(rows.find((r) => r.provider === 'google').cost_mxn, null); // sin precio de ese modelo
  // El dueño de la cuenta ve todo.
  await as(db, OWNER);
  assert.equal((await q(db, `select * from public.smyl_simulation_cost_summary(current_date - 30, current_date + 1)`)).length, 2);
}));
