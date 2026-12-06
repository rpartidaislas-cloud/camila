// El empaquetador anota con `: any` los parámetros de las funciones de los .mjs. Antes también tomaba como función
// cualquier nombre que contuviera «function» seguido de «(», y convertía `pg_get_functiondef(` en `pg_get_function def(`
// dentro del SQL de los sentinels: «Salud» marcaba esas migraciones con error al desplegar desde el bundle.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { SENTINELAS } from '../supabase/functions/_shared/migration-sentinels.mjs';

const dir = new URL('../docs/bundles/', import.meta.url);
const bundles = readdirSync(dir).filter((f) => f.endsWith('.single-file.ts'));

test('ningún bundle parte pg_get_functiondef ni otro nombre que contiene «function»', () => {
  for (const f of bundles) {
    const texto = readFileSync(new URL(f, dir), 'utf8');
    assert.doesNotMatch(texto, /pg_get_function def\(/, f);
    assert.doesNotMatch(texto, /\w+function \w+\(/, f);
  }
});

test('los bundles que llevan los sentinels los copian igual que el original', () => {
  const fuente = readFileSync(new URL('../supabase/functions/_shared/migration-sentinels.mjs', import.meta.url), 'utf8');
  const lineas = fuente.split('\n').filter((l) => /^\s*'\d{14}': \{ sentinel:/.test(l));
  assert.ok(lineas.length > 10);
  assert.ok(Object.keys(SENTINELAS).length >= lineas.length);
  const conSentinelas = bundles.filter((f) => readFileSync(new URL(f, dir), 'utf8').includes("'20270111100000': { sentinel:"));
  assert.ok(conSentinelas.includes('smyl-platform.single-file.ts'));
  for (const f of conSentinelas) {
    const texto = readFileSync(new URL(f, dir), 'utf8');
    for (const l of lineas) assert.ok(texto.includes(l), f + ': ' + l.trim().slice(0, 40));
  }
});
