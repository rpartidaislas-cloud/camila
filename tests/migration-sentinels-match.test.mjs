// Cada sentinela debe comprobar SU migración. Con la clave equivocada (pasó con 20261206100000, que revisaba las plantillas
// de 20261206100500), el registro del historial marca como aplicada una migración que no lo está.
// La parte de PostgreSQL requiere @electric-sql/pglite (node_modules del repo o SMYL_PGLITE_DIR).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { SENTINELAS } from '../scripts/migration-sentinels.mjs';
import { bootFullSchema, pglitePath } from './helpers/full-schema-pglite.mjs';

const dir = new URL('../supabase/migrations/', import.meta.url);
const archivos = readdirSync(dir).filter((f) => /^\d{14}_.*\.sql$/.test(f));
const fuente = (v) => readFileSync(new URL(archivos.find((f) => f.startsWith(v + '_')), dir), 'utf8');

// Nombres de objetos que menciona una sentinela: funciones, tablas, columnas, triggers, políticas y restricciones.
const NOMBRES = /proname = '(\w+)'|to_regclass\('public\.(\w+)'\)|table_name\s*=\s*'(\w+)'|column_name\s*=\s*'(\w+)'|tgname\s*=\s*'(\w+)'|policyname\s*=\s*'(\w+)'|conname\s*=\s*'(\w+)'/g;
const nombres = (sql) => [...new Set([...sql.matchAll(NOMBRES)].map((m) => m.slice(1).find(Boolean)))];

test('toda clave de SENTINELAS tiene su archivo de migración', () => {
  const versiones = new Set(archivos.map((f) => f.slice(0, 14)));
  assert.deepEqual(Object.keys(SENTINELAS).filter((v) => !versiones.has(v)), []);
});

test('cada sentinela solo nombra objetos que aparecen en su propia migración', () => {
  const ajenas = [];
  for (const [v, regla] of Object.entries(SENTINELAS)) {
    if (!regla.sentinel) continue;
    const src = fuente(v);
    const faltan = nombres(regla.sentinel).filter((n) => !src.includes(n));
    if (faltan.length) ajenas.push(`${v}: ${faltan.join(', ')}`);
  }
  assert.deepEqual(ajenas, []);
});

test('la comprobación de nombres detecta una sentinela con la clave equivocada', () => {
  const plantillas = SENTINELAS['20261206100500'].sentinel;
  assert.ok(nombres(plantillas).some((n) => !fuente('20261206100000').includes(n)));
});

test('las migraciones del 2026-12-06 tienen sentinela', () => {
  for (const v of ['20261206100000', '20261206100500', '20261206110000', '20261206120000']) assert.ok(SENTINELAS[v]?.sentinel, v);
  assert.match(SENTINELAS['20261206100000'].sentinel, /smyl_quote_followup_messages/);
  assert.match(SENTINELAS['20261206100500'].sentinel, /smyl_plan_template_archive/);
});

test('PostgreSQL: con todas las migraciones, las sentinelas del 2026-12-06 dan ok; sin su objeto, no', { skip: pglitePath ? false : 'Instala @electric-sql/pglite o define SMYL_PGLITE_DIR.' }, async () => {
  const db = await bootFullSchema();
  const ok = async (sql) => (await db.query(sql)).rows[0].ok;
  for (const v of ['20261206100000', '20261206100500', '20261206110000', '20261206120000']) {
    const sql = SENTINELAS[v].sentinel;
    assert.equal(await ok(sql), true, `${v} reconoce la migración aplicada`);
    for (const n of nombres(sql)) assert.equal(await ok(sql.replaceAll(`'${n}'`, `'no_existe'`).replaceAll(`public.${n}'`, `public.no_existe'`)), false, `${v} sin ${n}`);
  }
  await db.close();
});

// Posconsulta (Codex, 2026-12-06): faltaban sus sentinelas; sin ellas «Salud» no podía distinguir si estaban aplicadas.
const POSCONSULTA = ['20270123110000', '20270123111000'];

test('las migraciones de posconsulta tienen sentinela que revisa sus tablas y funciones', () => {
  for (const v of POSCONSULTA) assert.ok(SENTINELAS[v]?.sentinel, v);
  for (const n of ['smyl_aftercare_protocols', 'smyl_aftercare_jobs', 'smyl_aftercare_replies', 'smyl_aftercare', 'smyl_aftercare_worker'])
    assert.ok(nombres(SENTINELAS['20270123110000'].sentinel).includes(n), n);
  assert.deepEqual(nombres(SENTINELAS['20270123111000'].sentinel), ['smyl_aftercare_tick']);
});

test('PostgreSQL: las sentinelas de posconsulta dan ok con sus migraciones; sin cada objeto, no', { skip: pglitePath ? false : 'Instala @electric-sql/pglite o define SMYL_PGLITE_DIR.' }, async () => {
  const db = await bootFullSchema();
  const ok = async (sql) => (await db.query(sql)).rows[0].ok;
  for (const v of POSCONSULTA) {
    const sql = SENTINELAS[v].sentinel;
    assert.equal(await ok(sql), true, `${v} reconoce la migración aplicada`);
    for (const n of nombres(sql)) assert.equal(await ok(sql.replaceAll(`'${n}'`, `'no_existe'`).replaceAll(`public.${n}'`, `public.no_existe'`)), false, `${v} sin ${n}`);
  }
  // 20270123111000 sin aplicar: la función de 20270123110000 existe pero no el programador.
  await db.exec('drop function public.smyl_aftercare_tick()');
  assert.equal(await ok(SENTINELAS['20270123111000'].sentinel), false);
  assert.equal(await ok(SENTINELAS['20270123110000'].sentinel), true);
  await db.close();
});
