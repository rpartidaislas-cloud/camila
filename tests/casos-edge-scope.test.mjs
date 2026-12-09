// 5B-2: las funciones edge que usan la llave de servicio comprueban el alcance del caso (paciente / sucursal) con la sesión.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('el helper actorCanAccessCase delega en la base (misma regla que la RLS) y falla cerrado', () => {
  const src = read('supabase/functions/_shared/patient-scope.ts');
  const body = src.slice(src.indexOf('export interface CaseScopeRow'));
  assert.match(body, /smyl_actor_case_visible_explicit/);
  assert.match(body, /p_case: row\.id/);
  assert.match(body, /return !error && data === true/);
  assert.match(body, /catch \(_e\) \{\s*return false;/);
  assert.match(body, /if \(!tenantId \|\| !actorId \|\| !row \|\| !row\.id\) return false/);
});

test('sign-segmentation-masks y segment-teeth comprueban el alcance del caso con la persona de la sesión', () => {
  const sign = read('supabase/functions/sign-segmentation-masks/index.ts');
  assert.match(sign, /import \{ actorCanAccessCase \}/);
  assert.match(sign, /select\('id,segmentacion,segmentacion_encia,paciente_id,user_id'\)/);
  assert.match(sign, /if\(!await actorCanAccessCase\(admin,auth\.tenantId\|\|'',auth\.user\?\.id\|\|'',found\.data\)\)return reply\(404/);
  const seg = read('supabase/functions/segment-teeth/index.ts');
  assert.match(seg, /import \{ actorCanAccessCase \}/);
  assert.match(seg, /\.select\("id, tenant_id, es_prospecto, paciente_id, user_id"\)/);
  assert.match(seg, /actorCanAccessCase\(createClient\(SB_URL, SB_SERVICE_ROLE_KEY\), tenantId, user\.id, casoExistente\)/);
  assert.match(seg, /if \(ajeno \|\| realParaAnonimo \|\| sinAlcance\)/);
});

test('los bundles de las dos funciones llevan el cambio', () => {
  assert.match(read('docs/bundles/sign-segmentation-masks.single-file.ts'), /actorCanAccessCase/);
  assert.match(read('docs/bundles/segment-teeth.single-file.ts'), /actorCanAccessCase/);
});
