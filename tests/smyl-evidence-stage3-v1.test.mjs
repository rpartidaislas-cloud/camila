import test from 'node:test';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const center = read('smyl-evidence-center.js');
const integration = read('smyl-evidence-center-integration.js');
const files360 = read('smyl-patient-360.js');
const workspace = read('smyl-case-workspace.js');

test('las miniaturas usan una URL firmada de corta vida, con caché, solo para imágenes del expediente', () => {
  assert.match(files360, /thumbnail:function\(tenant,patient,id\)/);
  assert.match(files360, /THUMB_TYPES=\{'image\/jpeg':1,'image\/png':1,'image\/webp':1\}/);
  assert.match(files360, /createSignedUrl\(f\.storage_path,300\)/);
  assert.match(files360, /s\.tenant!==tenant\|\|s\.patient!==patient\)return Promise\.resolve\(null\)/);
  assert.match(integration, /thumbnail\(tenantValue, patientValue, key\)/);
  assert.match(integration, /getThumbnail:/);
  assert.match(workspace, /SmylEvidenceCenterIntegration\?\.thumbnail\?\./);
});

test('las imágenes de miniatura no usan carga diferida (los paneles ocultos nunca las cargarían)', () => {
  assert.doesNotMatch(center, /image\.loading = 'lazy'/);
  assert.doesNotMatch(workspace, /img\.loading='lazy'/);
});

test('comparar fotos: elegir dos, Antes/Después por fecha, sin guardar nada', () => {
  assert.match(center, /openCompare\(\)/);
  assert.match(center, /chosen\.sort\(\(a, b\) => \(Date\.parse\(a\.date\) \|\| 0\) - \(Date\.parse\(b\.date\) \|\| 0\)\)/);
  assert.match(center, /index === 0 \? 'ANTES' : 'DESPUÉS'/);
  assert.match(center, /\.slice\(-2\)/);
  const fn = center.slice(center.indexOf('openCompare()'), center.indexOf('renderFacets() {'));
  assert.doesNotMatch(fn, /onCreate|\.rpc\(|\.from\(|fetch\(/);
});

test('la cita relacionada se guarda en archivos y fotos, no en radiografías, y el servidor la valida', () => {
  assert.match(files360, /p_appointment_id:details\.appointmentId\|\|null/);
  assert.match(files360, /appointmentOptions:function/);
  assert.match(files360, /s\.appointments\.some\(function\(a\)\{return a\.id===details\.appointmentId;\}\)/);
  assert.match(integration, /appointmentId: payload\.appointmentId \|\| null/);
  assert.match(center, /appointmentId: isRadiograph \? '' :/);
  assert.match(center, /Cita relacionada/);
  const migration = read('supabase/migrations/20261012280000_smyl_patient_360_actions.sql');
  assert.match(migration, /patient_id=p_patient_id\) then raise exception/);
});

test('web y móvil publican los mismos archivos con versiones nuevas', () => {
  for (const f of ['smyl-evidence-center.js', 'smyl-evidence-center.css', 'smyl-evidence-center-integration.js', 'smyl-case-workspace.js', 'smyl-case-workspace.css', 'smyl-patient-360.js', 'app.html', 'sw.js']) {
    assert.equal(read(f), read(`mobile/www/${f}`), `${f} debe ser idéntico en mobile/www`);
  }
  assertAssetVersionAtLeast(read('app.html'), 'smyl-patient-360.js', 66);
  assert.match(read('sw.js'), /evidencia-miniaturas-comparar-cita-v1/);
});
