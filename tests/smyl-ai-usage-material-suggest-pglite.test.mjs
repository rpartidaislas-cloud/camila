// Migración 20270129110000: el feature «material_suggest» en smyl_ai_usage_log, en Postgres real en memoria (PGlite).
// SMYL_PGLITE_DIR=/ruta/con/node_modules node --test tests/smyl-ai-usage-material-suggest-pglite.test.mjs  (arranca con TODAS las migraciones, ~15 s)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bootFullSchema, pglitePath } from './helpers/full-schema-pglite.mjs';
import { SENTINELAS } from '../supabase/functions/_shared/migration-sentinels.mjs';

const MIG = readFileSync(new URL('../supabase/migrations/20270129110000_smyl_ai_usage_material_suggest.sql', import.meta.url), 'utf8');
const skip = pglitePath ? false : 'Define SMYL_PGLITE_DIR para ejecutar el contrato.';
const ANTERIORES = ['radiograph_analysis', 'radiograph_toothmap', 'clinical_photo_analysis', 'mila_history_interview', 'mila_exam_dictation', 'cloud_classify', 'fiscal_extract', 'compliance_assistant', 'patient_import', 'mila_tts'];

test('PostgreSQL: acepta material_suggest y todos los valores anteriores, rechaza otros, es idempotente y el sentinel lo detecta', { skip }, async (t) => {
  const db = await bootFullSchema();
  t.after(() => db.close());
  const T = '00000000-0000-4000-8000-000000000001';
  await db.exec(`insert into auth.users(id,email) values ('${T}','a@a.test') on conflict do nothing`);
  await db.exec('set session_replication_role=replica');
  const ins = (f) => db.query(`insert into smyl_ai_usage_log(tenant_id,feature,model,outcome) values ('${T}',$1,'m','ok')`, [f]);
  for (const f of [...ANTERIORES, 'material_suggest']) await ins(f);
  await assert.rejects(() => ins('otro_feature'), /smyl_ai_usage_log_feature_check/);
  // idempotente: aplicarla otra vez no falla ni cambia el resultado
  await db.exec(MIG); await db.exec(MIG);
  await ins('material_suggest');
  await assert.rejects(() => ins('otro_feature'), /smyl_ai_usage_log_feature_check/);
  const def = (await db.query("select pg_get_constraintdef(oid) d from pg_constraint where conname='smyl_ai_usage_log_feature_check'")).rows;
  assert.equal(def.length, 1);
  for (const f of [...ANTERIORES, 'material_suggest']) assert.ok(def[0].d.includes(f), f);
  assert.equal((await db.query(SENTINELAS['20270129110000'].sentinel)).rows[0].ok, true);
  assert.equal((await db.query("select count(*)::int n from smyl_ai_usage_log where feature='material_suggest'")).rows[0].n, 2);
  // el sentinel NO se cumple sin la migración
  await db.exec('alter table smyl_ai_usage_log drop constraint smyl_ai_usage_log_feature_check');
  await db.exec("alter table smyl_ai_usage_log add constraint smyl_ai_usage_log_feature_check check (feature in ('mila_tts'))" + ' not valid');
  assert.equal((await db.query(SENTINELAS['20270129110000'].sentinel)).rows[0].ok, false);
});
