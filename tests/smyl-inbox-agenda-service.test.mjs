import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const js = read('smyl-inbox.js');
const css = read('smyl-inbox.css');

test('al abrir «Agendar cita» se exige una decisión de recepción', () => {
  assert.match(js, /services\.value = ''/);
  assert.doesNotMatch(js, /services\.value = (?:orderedServices|catalog\.services)\[0\]/);
  assert.match(js, /session\.hint = window\.SmylScheduleSuggest\?\.patientHint/);
  assert.match(js, /'Usar este servicio'/);
  assert.match(js, /!params\.serviceId \? 'no_service'/);
});

test('el chat cruza profesional, turno y servicio y permite conservar el servicio al cambiar de sede', () => {
  assert.match(read('smyl-schedule.js'), /from\('smyl_professional_hours'\).*eq\('active', true\)/);
  assert.match(js, /await window\.SmylSchedule\.chatProfessionalHours\(\)/);
  assert.match(js, /catalog\.shifts\.get\(slot\.professional_id\)\?\.has\(slot\.branch_id\)/);
  assert.match(js, /'Ver otras sucursales'/);
  assert.doesNotMatch(js, /'Ver horarios de ' \+ alternativeService\.name/);
  assert.match(js, /'no_professionals'/);
  assert.match(js, /no tiene profesionales asignados/);
});

test('el aviso de configuración no ocupa un diálogo de pantalla completa y se publica en web y móvil', () => {
  assert.match(css, /\.smyl-inbox-availability-dialog\.has-config-issue\{height:auto;min-height:0/);
  for (const file of ['app.html', 'sw.js']) {
    assertAssetVersionAtLeast(read(file), 'smyl-inbox.js', 104);
    assertAssetVersionAtLeast(read(file), 'smyl-inbox.css', 86);
  }
  for (const file of ['smyl-inbox.js', 'smyl-inbox.css', 'app.html', 'sw.js']) {
    assert.equal(read(`mobile/www/${file}`), read(file), `mobile/www/${file} difiere`);
  }
});
