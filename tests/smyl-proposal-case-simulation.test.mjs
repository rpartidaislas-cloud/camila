import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const js = readFileSync(new URL('../smyl-proposals.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../smyl-proposals.css', import.meta.url), 'utf8');

test('la cotización ofrece las simulaciones del paciente sin subir archivos', () => {
  assert.match(js, /from\('camila_casos'\)\.select\('id,created_at,simulacion_url'\)/);
  assert.match(js, /\.eq\('paciente_id',current\.row\.patient_id\)/);
  assert.match(js, /Usar en la cotización/);
  assert.match(js, /select\('id,foto_frontal,simulacion_url'\)\.eq\('id',entry\.id\)\.eq\('tenant_id',current\.tenant\)/);
  assert.match(js, /await selectPhoto\('before',before\);await selectPhoto\('simulation',simulation\)/);
  assert.match(js, /if\(access\.write&&!historical\)loadCaseOptions\(\)/);
  assert.match(css, /\.proposal-case-pick\[hidden\]\{display:none\}/);
});

test('las imágenes del caso solo se aceptan por https o data URL de imagen', () => {
  assert.match(js, /u\.protocol==='https:'/);
  assert.match(js, /data:image\\\/\(\?:png\|jpeg\|webp\);base64/);
});
