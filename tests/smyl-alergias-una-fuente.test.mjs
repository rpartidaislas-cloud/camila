// Alergias: una sola lectura (SmylHistoryModel.safetyBand) para la franja, el Resumen, los conteos y el contexto clínico.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const H = require('../smyl-history-model.js');
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('las dos listas se unen: un nombre que solo está en la lista corta no se esconde', () => {
  const d = { allergies: ['Penicilina', 'látex'], allergy_records: [{ substance: 'Látex', reaction: 'Ronchas', severity: 'high' }] };
  const rows = H.recordsOf(d, 'allergy');
  assert.deepEqual(rows.map((r) => r.substance), ['Látex', 'Penicilina']);
  assert.equal(rows[0].severity, 'high', 'el registro con detalle gana sobre el nombre suelto');
  assert.deepEqual(H.recordsOf({ medications: ['Metformina'], medication_records: [{ name: 'Losartán' }] }, 'medication').map((r) => r.name), ['Losartán', 'Metformina']);
  assert.deepEqual(H.recordsOf({ allergies: ['Penicilina'] }, 'allergy').map((r) => r.substance), ['Penicilina'], 'documento viejo sigue igual');
});

test('franja: alergias en rojo con «(grave)», sin alergias en verde, sin confirmar en amarillo', () => {
  const known = H.safetyBand({ allergy_records: [{ substance: 'Látex', severity: 'high' }], allergies: ['Penicilina'], alerts: ['Anticoagulantes'] });
  assert.equal(known.tone, 'alert');
  assert.equal(known.allergyText, 'Alergias: Látex (grave), Penicilina');
  assert.deepEqual(known.alerts, ['Anticoagulantes']);
  assert.equal(known.count, 3);
  assert.equal(known.confirmed, true);
  const none = H.safetyBand({ allergies_status: 'no' });
  assert.equal(none.tone, 'clear'); assert.equal(none.allergyText, 'Sin alergias referidas');
  const unknown = H.safetyBand({});
  assert.equal(unknown.tone, 'unknown'); assert.equal(unknown.confirmed, false);
  assert.match(unknown.allergyText, /sin confirmar/);
  const onlyAlert = H.safetyBand({ alerts: ['Marcapasos'] });
  assert.equal(onlyAlert.tone, 'alert', 'una alerta médica también pinta la franja en rojo');
  assert.equal(onlyAlert.confirmed, false, 'pero las alergias siguen sin confirmar');
});

test('la ficha usa esa lectura en todos lados y escribe con textContent', () => {
  const js = read('smyl-patient-360.js');
  assert.match(js, /<div class="p360-safety" data-p360-safety role="note"/);
  assert.match(js, /function renderOverview\(s\)\{renderSafety\(s\);/);
  assert.match(js, /alerts:H\.safetyBand\(/);
  assert.doesNotMatch(js, /arr\(d\.allergies\)/, 'nadie lee la lista corta directamente');
  const fn = /function renderSafety\(s\)\{.*\}\n/.exec(js)[0];
  assert.doesNotMatch(fn, /innerHTML/);
  assert.match(fn, /if\(!s\.canRead\)\{host\.hidden=true/);
  for (const f of ['smyl-patient-360.js', 'smyl-patient-360.css', 'smyl-history-model.js']) assert.equal(read(f), read('mobile/www/' + f), f);
});

test('MILA: una sugerencia con detalle completa la alergia que solo tenía el nombre, sin duplicarla', () => {
  const r = H.mergeSuggestion({ allergy_records: [{ substance: 'Látex', reaction: 'Ronchas', severity: 'moderate' }], allergies: ['Látex', 'penicilina'] },
    { allergy_records: [{ substance: 'Penicilina', reaction: 'Anafilaxia', severity: 'high' }, { substance: 'látex', reaction: 'Otra', severity: 'low' }] });
  assert.deepEqual(r.document.allergy_records, [{ substance: 'Látex', reaction: 'Ronchas', severity: 'moderate' }, { substance: 'penicilina', reaction: 'Anafilaxia', severity: 'high' }]);
  assert.deepEqual(r.document.allergies, ['Látex', 'penicilina']);
});
