// Exploración bucal · registros complementarios (índice de placa, oclusión y ATM) en Postgres real en memoria (PGlite).
// Requiere @electric-sql/pglite: SMYL_PGLITE_DIR=/ruta/con/node_modules node --test <este archivo>
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const migration = read('supabase/migrations/20261221100000_smyl_oral_exam_records.sql');
const require = createRequire(import.meta.url);
let pgliteEntry;
try { pgliteEntry = require.resolve('@electric-sql/pglite', { paths: [...(process.env.SMYL_PGLITE_DIR ? [resolve(process.env.SMYL_PGLITE_DIR)] : []), resolve('.')] }); }
catch (error) { if (error.code !== 'MODULE_NOT_FOUND' || process.env.SMYL_REQUIRE_PGLITE === '1') throw error; }
const skip = pgliteEntry ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato en PostgreSQL.';

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_TENANT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const WRITER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'; // clinical.read + clinical.write, alcance clínica
const READER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'; // solo clinical.read
const NOSCOPE = 'ffffffff-ffff-4fff-8fff-ffffffffffff'; // clinical.write pero alcance «own» sin equipo ni citas
const FOREIGN = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'; // dueño de otra clínica
const PATIENT = '11111111-1111-4111-8111-111111111111';
const PATIENT2 = '22222222-2222-4222-8222-222222222222';
const FOREIGN_PATIENT = '33333333-3333-4333-8333-333333333333';
const J = (value) => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;

async function setup(PGlite) {
  const db = new PGlite();
  await db.exec(read('tests/fixtures/radiograph-contracts/pglite-base.sql'));
  const role = (n, code, perms, scope) => `insert into public.smyl_roles(id, tenant_id, code, name, active) values ('f1000000-0000-4000-8000-0000000000a${n}', '${OWNER}', '${code}', '${code}', true);
    ${perms.map((p) => `insert into public.smyl_role_permissions(tenant_id, role_id, permission_key) values ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a${n}', '${p}');`).join('\n')}
    insert into public.smyl_role_scopes(tenant_id, role_id, domain, scope) values ('${OWNER}', 'f1000000-0000-4000-8000-0000000000a${n}', 'clinical', '${scope}');`;
  await db.exec(`
    insert into auth.users(id) values ('${OWNER}'), ('${OTHER_TENANT}'), ('${WRITER}'), ('${READER}'), ('${NOSCOPE}'), ('${FOREIGN}');
    insert into public.camila_tenants(id, nombre) values ('${OWNER}', 'Clínica A'), ('${OTHER_TENANT}', 'Clínica B');
    insert into public.camila_usuarios(id, tenant_id, rol, nombre, activo) values
      ('${WRITER}', '${OWNER}', 'staff', 'Escribe', true), ('${READER}', '${OWNER}', 'staff', 'Lee', true), ('${NOSCOPE}', '${OWNER}', 'staff', 'Sin alcance', true),
      ('${FOREIGN}', '${OTHER_TENANT}', 'dueño', 'Otra clínica', true);
    insert into public.camila_pacientes(id, tenant_id, nombre) values ('${PATIENT}', '${OWNER}', 'Paciente Uno'), ('${PATIENT2}', '${OWNER}', 'Paciente Dos'), ('${FOREIGN_PATIENT}', '${OTHER_TENANT}', 'Ajeno');
    ${role(1, 'escribe_t', ['clinical.read', 'clinical.write'], 'clinic')}
    ${role(2, 'lee_t', ['clinical.read'], 'clinic')}
    ${role(3, 'sinalcance_t', ['clinical.read', 'clinical.write'], 'own')}
    insert into public.smyl_member_roles(tenant_id, user_id, role_id) values ('${OWNER}', '${WRITER}', 'f1000000-0000-4000-8000-0000000000a1'), ('${OWNER}', '${READER}', 'f1000000-0000-4000-8000-0000000000a2'), ('${OWNER}', '${NOSCOPE}', 'f1000000-0000-4000-8000-0000000000a3');
    insert into public.camila_usuarios(id, tenant_id, rol, nombre, activo) values ('${OWNER}', '${OWNER}', 'dueño', 'Dueño', true) on conflict do nothing;`);
  await db.exec(migration);
  await db.exec(`grant select on public.camila_pacientes to authenticated;`);
  return db;
}
const as = (db, uid) => db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid}', false); set role authenticated;`);
const fails = (db, sql, re) => assert.rejects(() => db.exec(sql), re);
const add = (db, { patient = PATIENT, kind = 'plaque', date = '2026-12-01', data, notes = '', supersedes = null, reason = null }) =>
  db.query(`select public.smyl_add_oral_exam_record('${patient}', '${kind}', '${date}', ${J(data)}, '${notes}', ${supersedes ? `'${supersedes}'` : 'null'}, ${reason ? `'${reason}'` : 'null'}) as id`).then((r) => r.rows[0].id);
const rows = async (db, where = 'true') => (await db.query(`select * from public.smyl_oral_exam_records where ${where} order by created_at, id`)).rows;
const FDI = (...q) => q.flatMap((c) => [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `${c}${n}`));

test('placa: guarda, normaliza y calcula el porcentaje en el servidor (no el que mande el navegador)', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await as(db, WRITER);
  // 28 dientes examinados, 13 caras con placa → 13 / 112 = 11.61 %
  const examined = [...FDI(1, 2, 3, 4)].filter((x) => !['18', '28', '38', '48'].includes(x));
  const plaque = { 16: ['V', 'M'], 11: ['V', 'L', 'D', 'M'], 36: ['L'], 46: ['V', 'M'], 26: ['D'], 31: ['V'], 21: ['M', 'D'] };
  const id = await add(db, { data: { examined: [...examined].reverse(), plaque, score: 99, otra: 'x' }, notes: '  Control  ' });
  const [r] = await rows(db, `id = '${id}'`);
  assert.equal(r.kind, 'plaque'); assert.equal(Number(r.score), 11.61);
  assert.deepEqual(Object.keys(r.data).sort(), ['examined', 'plaque'], 'solo claves conocidas');
  assert.equal(r.data.examined.length, 28); assert.equal(r.data.examined[0], '11', 'examinados ordenados');
  assert.deepEqual(r.data.plaque['16'], ['M', 'V'], 'caras en orden canónico'); assert.deepEqual(r.data.plaque['11'], ['M', 'D', 'V', 'L']);
  assert.equal(r.notes, 'Control'); assert.equal(r.recorded_by, WRITER); assert.equal(r.supersedes, null); assert.equal(r.correction_reason, '');
  // Menos dientes examinados cambia el denominador: 3 examinados y 1 cara → 8.33
  const id2 = await add(db, { data: { examined: ['11', '12', '13'], plaque: { 11: ['M'] } } });
  assert.equal(Number((await rows(db, `id = '${id2}'`))[0].score), 8.33);
  const id3 = await add(db, { data: { examined: ['11'], plaque: {} } });
  assert.equal(Number((await rows(db, `id = '${id3}'`))[0].score), 0, 'sin placa es 0 % (examinado), no vacío');
  const id4 = await add(db, { data: { examined: ['11'], plaque: { 11: ['M', 'D', 'V', 'L'] } } });
  assert.equal(Number((await rows(db, `id = '${id4}'`))[0].score), 100);
});

test('placa: rechaza dientes temporales, caras inválidas, placa en diente no examinado y listas mal formadas', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await as(db, WRITER);
  const bad = (data, re) => assert.rejects(() => add(db, { data }), re);
  await bad({ examined: ['55'], plaque: {} }, /dientes permanentes/);
  await bad({ examined: ['19'], plaque: {} }, /dientes permanentes/);
  await bad({ examined: ['11', 11], plaque: {} }, /dientes permanentes/);
  await bad({ examined: ['11', '11'], plaque: {} }, /repetidos/);
  await bad({ examined: [], plaque: {} }, /al menos un diente/i);
  await bad({ examined: FDI(1, 2, 3, 4).concat(['11']).slice(0, 33), plaque: {} }, /repetidos|máximo 32/);
  await bad({ plaque: {} }, /dientes examinados/);
  await bad({ examined: ['11'], plaque: { 11: ['X'] } }, /M, D, V y L/);
  await bad({ examined: ['11'], plaque: { 11: ['M', 'M'] } }, /repetidas/);
  await bad({ examined: ['11'], plaque: { 11: 'M' } }, /caras con placa/);
  await bad({ examined: ['11'], plaque: { 12: ['M'] } }, /no está examinado/);
  await bad({ examined: ['11'], plaque: { 55: ['M'] } }, /no está examinado/);
  await bad({ examined: ['11'], plaque: [] }, /no es válido/);
  assert.equal((await rows(db)).length, 0, 'ningún intento dejó filas');
});

test('fecha, tipo y notas inválidos se rechazan; la fecha de mañana se acepta', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await as(db, WRITER);
  const data = { examined: ['11'], plaque: {} };
  await assert.rejects(() => add(db, { data, date: '1899-12-31' }), /fecha del examen/);
  await assert.rejects(() => add(db, { data, date: '2999-01-01' }), /fecha del examen/);
  await assert.rejects(() => db.query(`select public.smyl_add_oral_exam_record('${PATIENT}', 'plaque', null, ${J(data)}, '')`), /fecha del examen/);
  await assert.rejects(() => add(db, { data, kind: 'otro' }), /Tipo de registro/);
  await assert.rejects(() => add(db, { data, notes: 'x'.repeat(501) }), /500 caracteres/);
  await assert.rejects(() => db.query(`select public.smyl_add_oral_exam_record('${PATIENT}', 'plaque', '2026-12-01', '[]'::jsonb, '')`), /Datos del registro/);
  await db.exec(`select public.smyl_add_oral_exam_record('${PATIENT}', 'plaque', current_date + 1, ${J(data)}, '')`);
  await assert.rejects(() => db.exec(`select public.smyl_add_oral_exam_record('${PATIENT}', 'plaque', current_date + 2, ${J(data)}, '')`), /fecha del examen/);
});

test('oclusión y ATM: normaliza, redondea y descarta claves desconocidas', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await as(db, WRITER);
  const id = await add(db, {
    kind: 'occlusion_tmj',
    data: { molar_right: 'I', molar_left: 'II', canine_right: null, canine_left: 'no_evaluable', overbite_mm: 2.46, overjet_mm: -1, midline: 'desviada_derecha', midline_mm: 2,
      crossbite: ['posterior_izquierda', 'anterior', 'anterior'], open_bite: false, tmj_sounds_right: 'chasquido', tmj_sounds_left: null, tmj_pain_right: true, tmj_pain_left: false,
      max_opening_mm: 44, opening_deviation: 'ninguna', diagnostico: 'inventado', score: 50, examined: ['11'] },
    notes: 'Chasquido recíproco',
  });
  const [r] = await rows(db, `id = '${id}'`);
  assert.equal(r.score, null, 'la oclusión no lleva puntaje');
  assert.deepEqual(r.data, { molar_right: 'I', molar_left: 'II', canine_left: 'no_evaluable', overbite_mm: 2.5, overjet_mm: -1, midline: 'desviada_derecha', midline_mm: 2,
    crossbite: ['anterior', 'posterior_izquierda'], open_bite: false, tmj_sounds_right: 'chasquido', tmj_pain_right: true, tmj_pain_left: false, max_opening_mm: 44, opening_deviation: 'ninguna' });
  const bad = (data, re) => assert.rejects(() => add(db, { kind: 'occlusion_tmj', data }), re);
  await bad({}, /al menos un dato/);
  await bad({ otra: 'x', crossbite: [], open_bite: null }, /al menos un dato/);
  await bad({ molar_right: 'IV' }, /molar_right/);
  await bad({ molar_right: 1 }, /molar_right/);
  await bad({ overbite_mm: 16 }, /overbite_mm/);
  await bad({ overjet_mm: -10.5 }, /overjet_mm/);
  await bad({ overjet_mm: '2' }, /overjet_mm/);
  await bad({ max_opening_mm: 81 }, /max_opening_mm/);
  await bad({ midline: 'desviada_derecha', midline_mm: 11 }, /midline_mm/);
  await bad({ midline: 'centrada', midline_mm: 2 }, /línea media está desviada/);
  await bad({ midline_mm: 2 }, /línea media está desviada/);
  await bad({ crossbite: ['otra'] }, /mordida cruzada/);
  await bad({ crossbite: 'anterior' }, /mordida cruzada/);
  await bad({ open_bite: 'si' }, /open_bite/);
  await bad({ tmj_sounds_left: 'clic' }, /tmj_sounds_left/);
  await bad({ opening_deviation: 'arriba' }, /opening_deviation/);
  assert.equal((await rows(db)).length, 1);
});

test('permisos: sin clinical.write, sin alcance o paciente de otra clínica → 42501; nadie escribe directo', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  const data = { examined: ['11'], plaque: { 11: ['M'] } };
  const code = async (fn) => { try { await fn(); return null; } catch (e) { return e.code; } };
  await as(db, READER);
  assert.equal(await code(() => add(db, { data })), '42501', 'solo lectura');
  await as(db, NOSCOPE);
  assert.equal(await code(() => add(db, { data })), '42501', 'alcance propio sin relación con el paciente');
  await as(db, WRITER);
  assert.equal(await code(() => add(db, { data, patient: FOREIGN_PATIENT })), '42501', 'paciente de otra clínica');
  assert.equal(await code(() => add(db, { data, patient: '99999999-9999-4999-8999-999999999999' })), '42501', 'paciente inexistente');
  await as(db, FOREIGN);
  assert.equal(await code(() => add(db, { data })), '42501', 'usuario de otra clínica sobre paciente ajeno');
  await db.exec(`reset role; set role anon;`);
  assert.equal(await code(() => add(db, { data })), '42501', 'anon no ejecuta la función');
  await as(db, WRITER);
  assert.equal(await code(() => db.exec(`insert into public.smyl_oral_exam_records(tenant_id, patient_id, kind, exam_date, data, score) values ('${OWNER}', '${PATIENT}', 'plaque', '2026-12-01', '{}', 10)`)), '42501', 'sin insert directo');
  await db.exec(`reset role`);
  assert.equal((await rows(db)).length, 0);
});

test('lectura con RLS: solo con clinical.read y alcance; otra clínica no ve nada', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await as(db, WRITER);
  await add(db, { data: { examined: ['11'], plaque: { 11: ['M'] } } });
  await add(db, { patient: PATIENT2, kind: 'occlusion_tmj', data: { molar_right: 'I' } });
  const count = async () => Number((await db.query(`select count(*) c from public.smyl_oral_exam_records`)).rows[0].c);
  assert.equal(await count(), 2);
  await as(db, READER); assert.equal(await count(), 2);
  await as(db, NOSCOPE); assert.equal(await count(), 0, 'alcance propio: no ve pacientes ajenos');
  await as(db, FOREIGN); assert.equal(await count(), 0, 'otra clínica: no lee');
  // un rol sin clinical.read no ve nada aunque tenga alcance
  await db.exec(`reset role; delete from public.smyl_role_permissions where permission_key = 'clinical.read' and role_id = 'f1000000-0000-4000-8000-0000000000a2'`);
  await as(db, READER); assert.equal(await count(), 0, 'sin clinical.read no se lee');
});

test('inmutable: update y delete directos se rechazan (también con el dueño) y la corrección es un registro nuevo', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await as(db, WRITER);
  const id = await add(db, { data: { examined: ['11'], plaque: { 11: ['M'] } } });
  await fails(db, `update public.smyl_oral_exam_records set notes = 'x' where id = '${id}'`, /permission denied|no se modifican/i); // sin grant
  await fails(db, `delete from public.smyl_oral_exam_records where id = '${id}'`, /permission denied|no se modifican/i);
  // incluso con privilegios de tabla, el disparador lo impide
  await db.exec(`reset role`);
  await fails(db, `update public.smyl_oral_exam_records set notes = 'x' where id = '${id}'`, /no se modifican/);
  await fails(db, `delete from public.smyl_oral_exam_records where id = '${id}'`, /no se modifican/);
  await db.exec(`select set_config('smyl.retention_purge', 'nom004-5y', false); delete from public.smyl_oral_exam_records where id = '${id}'; select set_config('smyl.retention_purge', '', false);`);
  assert.equal((await rows(db)).length, 0, 'solo la depuración por retención puede borrar');
});

test('corrección: exige motivo, mismo paciente y tipo, y no admite doble corrección', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await as(db, WRITER);
  const first = await add(db, { data: { examined: ['11', '12'], plaque: { 11: ['M'] } } });
  const occ = await add(db, { kind: 'occlusion_tmj', data: { molar_right: 'I' } });
  const other = await add(db, { patient: PATIENT2, data: { examined: ['11'], plaque: {} } });
  const nd = { examined: ['11', '12'], plaque: { 11: ['M', 'D'] } };
  await assert.rejects(() => add(db, { data: nd, supersedes: first }), /motivo de la corrección/);
  await assert.rejects(() => add(db, { data: nd, supersedes: first, reason: 'ab' }), /motivo de la corrección/);
  await assert.rejects(() => add(db, { data: nd, supersedes: first, reason: 'x'.repeat(301) }), /motivo de la corrección/);
  await assert.rejects(() => add(db, { data: nd, supersedes: occ, reason: 'Error de captura' }), /no existe para este paciente y tipo/, 'otro tipo');
  await assert.rejects(() => add(db, { data: nd, supersedes: other, reason: 'Error de captura' }), /no existe para este paciente y tipo/, 'otro paciente');
  await assert.rejects(() => add(db, { data: nd, supersedes: '99999999-9999-4999-8999-999999999999', reason: 'Error de captura' }), /no existe/);
  const fixed = await add(db, { data: nd, supersedes: first, reason: '  Error de captura  ', notes: 'Corregido' });
  const [r] = await rows(db, `id = '${fixed}'`);
  assert.equal(r.supersedes, first); assert.equal(r.correction_reason, 'Error de captura'); assert.equal(Number(r.score), 25);
  assert.equal((await rows(db, `id = '${first}'`))[0].notes, '', 'el original no cambia');
  await assert.rejects(() => add(db, { data: nd, supersedes: first, reason: 'Otra vez' }), /ya fue corregido/);
  const again = await add(db, { data: { examined: ['11'], plaque: {} }, supersedes: fixed, reason: 'Segunda corrección' });
  assert.equal((await rows(db, `id = '${again}'`))[0].supersedes, fixed, 'se puede corregir la corrección');
  // No se puede corregir un registro de otra clínica.
  await as(db, FOREIGN);
  await assert.rejects(() => add(db, { patient: FOREIGN_PATIENT, data: nd, supersedes: first, reason: 'Intento ajeno' }), /No tienes permiso/);
  // El motivo no se admite sin corrección: se ignora y queda vacío.
  await as(db, WRITER);
  const plain = await add(db, { data: { examined: ['11'], plaque: {} }, reason: 'no debe guardarse' });
  assert.equal((await rows(db, `id = '${plain}'`))[0].correction_reason, '');
  // Las restricciones de tabla sostienen la regla aunque alguien con privilegios inserte directo.
  await db.exec(`reset role`);
  await fails(db, `insert into public.smyl_oral_exam_records(tenant_id, patient_id, kind, exam_date, data, score, supersedes, correction_reason) values ('${OWNER}', '${PATIENT}', 'plaque', '2026-12-01', '{}', 1, '${first}', 'otra')`, /unique|duplicate/i);
  await fails(db, `insert into public.smyl_oral_exam_records(tenant_id, patient_id, kind, exam_date, data, score, supersedes, correction_reason) values ('${OWNER}', '${PATIENT}', 'plaque', '2026-12-01', '{}', 1, '${other}', 'motivo ok')`, /foreign key|violates/i);
  await fails(db, `insert into public.smyl_oral_exam_records(tenant_id, patient_id, kind, exam_date, data, score) values ('${OWNER}', '${PATIENT}', 'occlusion_tmj', '2026-12-01', '{}', 5)`, /check/i);
});

test('la migración es idempotente: aplicarla dos veces más no falla ni duplica nada', { skip }, async (t) => {
  const { PGlite } = await import(pathToFileURL(pgliteEntry).href);
  const db = await setup(PGlite); t.after(() => db.close());
  await as(db, WRITER);
  const id = await add(db, { data: { examined: ['11'], plaque: { 11: ['M'] } } });
  await db.exec(`reset role`);
  await db.exec(migration); await db.exec(migration);
  assert.equal((await rows(db)).length, 1, 'los datos siguen intactos');
  const n = async (q) => Number((await db.query(q)).rows[0].c);
  assert.equal(await n(`select count(*) c from pg_policies where tablename = 'smyl_oral_exam_records'`), 1);
  assert.equal(await n(`select count(*) c from pg_trigger where tgrelid = 'public.smyl_oral_exam_records'::regclass and not tgisinternal`), 1);
  assert.equal(await n(`select count(*) c from pg_proc where proname = 'smyl_add_oral_exam_record'`), 1);
  await as(db, WRITER);
  assert.ok(await add(db, { data: { examined: ['11'], plaque: {} }, supersedes: id, reason: 'Sigue funcionando' }));
});

test('sentinel registrado y la migración no toca el documento dental ni los antecedentes', () => {
  const s = read('supabase/functions/_shared/migration-sentinels.mjs');
  assert.match(s, /'20261221100000': \{ sentinel: .*smyl_oral_exam_records.*smyl_add_oral_exam_record/);
  assert.match(migration, /^begin;/m); assert.match(migration, /^commit;/m);
  assert.doesNotMatch(migration.replace(/--.*$/gm, ''), /smyl_save_dental_record|smyl_save_clinical_background|smyl_dental_records|clinical_background/);
  assert.match(migration, /set search_path = pg_catalog, public/);
});
