// La consulta de scripts/sql-migraciones-pendientes.mjs (se pega en el SQL Editor de SMYL) debe correr en PostgreSQL real
// y distinguir lo aplicado de lo que falta. Requiere @electric-sql/pglite para la parte de base.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bootFullSchema, pglitePath } from './helpers/full-schema-pglite.mjs';

const script = fileURLToPath(new URL('../scripts/sql-migraciones-pendientes.mjs', import.meta.url));
const sql = execFileSync(process.execPath, [script], { encoding: 'utf8' });

test('la consulta incluye cada archivo de migración y es solo ASCII (se copia bien desde PowerShell 5.1)', () => {
  const archivos = readdirSync(new URL('../supabase/migrations/', import.meta.url)).filter((f) => /^\d{14}_.*\.sql$/.test(f));
  for (const f of archivos) assert.ok(sql.includes(`('${f.slice(0, 14)}', `), f);
  assert.doesNotMatch(sql, /[^\x00-\x7F]/);
  assert.doesNotMatch(sql, /\b(insert|update|delete|drop|alter|truncate)\b[^\n]*\b(table|from|into)\b/i, 'solo lee');
});

test('PostgreSQL: con todas las migraciones no falta ninguna; sin un objeto, marca su migración', { skip: pglitePath ? false : 'Instala @electric-sql/pglite o define SMYL_PGLITE_DIR.' }, async () => {
  const db = await bootFullSchema();
  await db.exec('create schema if not exists supabase_migrations; create table if not exists supabase_migrations.schema_migrations(version text primary key);');
  const estados = async () => { const r = await db.exec(sql); return r[r.length - 1].rows; };
  const antes = await estados();
  assert.deepEqual(antes.filter((x) => x.estado === 'falta' || x.estado.startsWith('error')), []);
  await db.exec('drop function public.smyl_encounter_evidence_summary(uuid)');
  const despues = await estados();
  assert.deepEqual(despues.filter((x) => x.estado === 'falta').map((x) => x.version), ['20261206120000']);
  assert.equal(despues[0].estado, 'falta', 'lo que falta sale primero');
  await db.exec("insert into supabase_migrations.schema_migrations values ('20261206120000')");
  assert.ok(!(await estados()).some((x) => x.version === '20261206120000'), 'lo registrado en el historial cuenta como aplicado');
  await db.close();
});
