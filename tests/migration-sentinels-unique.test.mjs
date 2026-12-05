// Las claves de migration-sentinels.mjs deben ser únicas: con una clave repetida, JavaScript se queda con la última y la
// primera comprobación desaparece en silencio. Y no debe haber dos archivos de migración con la misma versión.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

test('migration-sentinels.mjs no repite versiones', () => {
  const fuente = readFileSync(new URL('../supabase/functions/_shared/migration-sentinels.mjs', import.meta.url), 'utf8');
  const claves = [...fuente.matchAll(/^\s+'(\d{14})':\s*\{/gm)].map((m) => m[1]);
  assert.ok(claves.length > 20, 'se leyeron las entradas');
  const repetidas = claves.filter((k, i) => claves.indexOf(k) !== i);
  assert.deepEqual([...new Set(repetidas)], []);
});

test('los archivos de migración de las fases del simulador tienen versión única', () => {
  const archivos = readdirSync(new URL('../supabase/migrations/', import.meta.url)).filter((f) => /^\d{14}_/.test(f));
  for (const version of ['20261217101000', '20261217112000', '20261218100000']) {
    assert.equal(archivos.filter((f) => f.startsWith(version + '_')).length, 1, version);
  }
  // Orden: análisis (fase 3) → firma v2 → verificador (fase 4).
  assert.ok('20261217101000' < '20261217112000' && '20261217112000' < '20261218100000');
  for (const viejo of ['20261217100000_smyl_simulation_case_analysis.sql', '20261217110000_smyl_simulation_consent_v2.sql']) assert.ok(!archivos.includes(viejo), viejo);
});
