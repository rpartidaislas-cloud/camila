import test from 'node:test';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const P = require('../smyl-encounter-panel.js');
const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

test('un bloque sin acceso dice «Sin acceso», nunca cero ni vacío', () => {
  const b = P.blocks({ clinical: { restricted: false, notes: [], performances: [] }, evidence: { restricted: false, links: [] }, prescriptions: { restricted: false, linked_by: 'appointment', items: [] },
    inventory: { restricted: true }, finance: { restricted: true } });
  const by = Object.fromEntries(b.map((x) => [x.key, x]));
  assert.equal(by.finance.restricted, true); assert.deepEqual(by.finance.lines, ['Sin acceso a este bloque']);
  assert.equal(by.inventory.restricted, true);
  assert.equal(by.clinical.restricted, false); assert.deepEqual(by.clinical.lines, ['Sin notas en esta atención']);
  assert.equal(JSON.stringify(b).includes('$0'), false);
});

test('el resumen cuenta notas firmadas, realizaciones, folios y cargos', () => {
  const b = P.blocks({
    clinical: { restricted: false, notes: [{ note_type: 'procedure', status: 'signed', history_revision: 6, background_revision: 3 }, { note_type: 'progress', status: 'draft' }], performances: [{ kind: 'performed', sites: ['11', '12'] }, { kind: 'legacy_execution', sites: [] }] },
    evidence: { restricted: false, links: [{ name: 'Radiografía 36', context_type: 'procedure_execution' }, { name: 'Foto', context_type: 'clinical_note' }] }, prescriptions: { restricted: false, linked_by: 'appointment', items: [{ folio: 7, status: 'issued' }, { folio: 8, status: 'voided' }] },
    inventory: { restricted: false, linked_by: 'appointment', items: [{ movement_type: 'consumption' }] }, finance: { restricted: false, linked_by: 'appointment', charges: 2, total: 1200 } });
  const by = Object.fromEntries(b.map((x) => [x.key, x.lines.join(' | ')]));
  assert.match(by.clinical, /2 notas \(1 firmada\)/); assert.match(by.clinical, /con historia v6 y antecedentes v3/); assert.match(by.clinical, /Realizado: 11, 12/); assert.match(by.clinical, /procedimiento \(histórico\)/);
  assert.match(by.evidence, /Radiografía 36 · del procedimiento \| Foto · de la nota/);
  assert.match(by.prescriptions, /Folio 7 \| Folio 8 \(anulada\)/);
  assert.match(by.inventory, /1 movimiento: Consumo/);
  assert.match(by.finance, /2 cargos/); assert.match(by.finance, /1,?200/);
});

test('sin cita no se inventan recetas, consumos ni cargos', () => {
  const none = { restricted: false, linked_by: 'none', items: [], charges: 0, total: 0 };
  const b = P.blocks({ clinical: { restricted: false, notes: [] }, evidence: { restricted: false, links: [] }, prescriptions: none, inventory: none, finance: none });
  for (const key of ['prescriptions', 'inventory', 'finance']) assert.match(b.find((x) => x.key === key).lines[0], /Sin cita/);
});

test('el panel pinta con textContent, no con HTML, y se publica en web, móvil y PWA', () => {
  const js = read('smyl-encounter-panel.js');
  assert.doesNotMatch(js, /innerHTML/);
  const p360 = read('smyl-patient-360.js');
  assert.match(p360, /window\.SmylEncounterPanel\.mount\(th,Object\.assign\(\{mode:'today'/);
  assert.match(p360, /window\.SmylEncounterPanel\.mount\(hh,Object\.assign\(\{mode:'history'\},base\)\)/);
  assert.match(p360, /window\.SmylEncounterPanel\.mount\(band,\{mode:'proposals'/, 'las propuestas viven en Historia clínica, como sección «Por confirmar»');
  assert.match(read('smyl-patient-360.js'), /encounterId:window\.SmylEncounterPanel&&window\.SmylEncounterPanel\.openEncounterId\(s\.tenant,s\.patient\)\|\|null/);
  for (const file of ['app.html', 'sw.js']) {
    assert.match(read(file), /smyl-encounter-panel\.js\?v=10/); assert.match(read(file), /smyl-encounter-panel\.css\?v=6/); assertAssetVersionAtLeast(read(file), 'smyl-patient-360.js', 66);
  }
  assert.ok(read('app.html').indexOf('smyl-encounter-panel.js') < read('app.html').indexOf('smyl-patient-360.js'));
  assert.match(read('sw.js'), /-atenciones-panel-v1(?:-|')/);
  assert.match(js, /smyl_link_procedure_evidence_v1/);
  assert.match(js, /smyl_decide_history_proposal/); assert.match(js, /smyl_appointment_clinical_overview/); assert.match(js, /smyl_consulta_migration_report/); assert.match(js, /smyl_propose_history_change/);
  for (const file of ['smyl-encounter-panel.js', 'smyl-encounter-panel.css', 'smyl-patient-360.js', 'app.html', 'sw.js']) assert.equal(read(`mobile/www/${file}`), read(file), `mobile/www/${file} difiere`);
});

test('las propuestas de antecedentes se leen en una línea y distinguen su origen', () => {
  assert.equal(P.proposalText({ field: 'allergy_records', op: 'add_record', payload: { substance: 'Penicilina', reaction: 'Urticaria' } }), 'Alergia: Penicilina (Urticaria)');
  assert.equal(P.proposalText({ field: 'medication_records', op: 'add_record', payload: { name: 'Losartán', dose: '50 mg', frequency: 'cada 24 h' } }), 'Medicamento: Losartán (50 mg · cada 24 h)');
  assert.equal(P.proposalText({ field: 'other', op: 'append_text', payload: { text: 'Bruxismo' } }), 'Otros: Bruxismo');
  assert.match(P.ORIGIN.ai, /IA/); assert.match(P.ORIGIN.dictation, /dictado/);
});

test('la regla de confirmación sale de la política de la clínica y la confirmación de lo propio es explícita', () => {
  const js = read('smyl-encounter-panel.js');
  assert.match(js, /smyl_get_clinical_policy/); assert.match(js, /smyl_set_clinical_policy/);
  assert.match(js, /p_acknowledge_self = true/);
  assert.match(js, /Necesita a otra persona/);
  assert.match(js, /origen declarado/);
  // Sin política (migración sin aplicar) no se manda el parámetro nuevo: la función anterior no lo conoce
  assert.match(js, /if \(mine && policy\)/);
  assert.equal(read('mobile/www/smyl-encounter-panel.js'), js);
});
