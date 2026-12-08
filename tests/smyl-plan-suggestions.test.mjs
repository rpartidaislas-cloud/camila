import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';

const S = createRequire(import.meta.url)('../smyl-plan-suggestions.js');
const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const services = [
  { id: 'resina', name: 'Resina de múltiples superficies', patient_name: 'Resina', template_key: 'restorative-resin-multi', active: true, pricing_mode: 'per_tooth', reference_price: 900 },
  { id: 'implante', name: 'Colocación de implante', template_key: 'implant-placement', active: true, pricing_mode: 'per_tooth', reference_price: 15000 },
  { id: 'inactivo', name: 'Corona dental', template_key: 'prostho-crown', active: false, pricing_mode: 'per_tooth', reference_price: 5000 }
];
const finding = (tooth, conditionCode, surface = 'O') => ({ id: tooth + conditionCode, tooth, surface, conditionCode });

test('solo se sugiere lo que el profesional marcó como necesidad; lo ya hecho no genera nada', () => {
  const out = S.suggest([finding('16', 'caries'), finding('15', 'caries'), finding('36', 'missing'),
    finding('21', 'restoration'), finding('22', 'crown'), finding('23', 'endodontics'), finding('24', 'implant'), finding('25', 'sealant'), finding('26', 'other')], services, []);
  assert.deepEqual(out.items.map((i) => [i.code, i.serviceId, i.teeth]), [['caries', 'resina', ['15', '16']], ['missing', 'implante', ['36']]]);
  assert.equal(out.items[0].qty, 2);
  assert.equal(out.items[0].total, 1800);
  assert.equal(out.items[0].reason, 'Caries · piezas 15, 16');
});

test('lo que el plan ya cubre con ese servicio no se vuelve a sugerir, y las piezas nuevas sí', () => {
  const f = [finding('16', 'caries'), finding('15', 'caries'), finding('14', 'caries')];
  const out = S.suggest(f, services, [{ serviceId: 'resina', teeth: ['16'] }]);
  assert.deepEqual(out.items[0].teeth, ['14', '15']);
  assert.equal(S.suggest(f, services, [{ serviceId: 'resina', teeth: ['14', '15', '16'] }]).items.length, 0);
});

test('descartar recuerda pieza y hallazgo; un servicio inactivo o inexistente se avisa sin sugerir', () => {
  const f = [finding('16', 'caries'), finding('17', 'caries')];
  const out = S.suggest(f, services, [], { dismissed: new Set(['caries:16']) });
  assert.deepEqual(out.items[0].teeth, ['17']);
  const none = S.suggest([finding('11', 'fracture'), finding('12', 'missing')], [], []);
  assert.equal(none.items.length, 0);
  assert.deepEqual(none.uncovered.map((g) => [g.code, g.teeth]), [['fracture', ['11']], ['missing', ['12']]]);
  assert.equal(S.serviceFor('fracture', [services[2]]), null, 'un servicio inactivo nunca se sugiere');
});

test('si la clínica creó su propio servicio, se encuentra por nombre y usa el precio de sucursal', () => {
  const own = [{ id: 'mia', name: 'Resina compuesta', active: true, pricing_mode: 'per_tooth', reference_price: 100 }];
  const out = S.suggest([finding('16', 'caries')], own, [], { priceOf: () => 750 });
  assert.equal(out.items[0].serviceId, 'mia');
  assert.equal(out.items[0].unit, 750);
});

test('el plan ofrece las sugerencias con un toque y el odontograma expone sus hallazgos de solo lectura', () => {
  const clinic = read('smyl-clinic.js');
  assert.match(clinic, /function renderSuggestions\(\)/);
  assert.match(clinic, /SmylDentalProgress\.findings\(current\.tenant, current\.patient\)/);
  assert.match(clinic, /Agregar todo \(/);
  assert.match(clinic, /renderSuggestions\(\);\n    status\(\);/, 'se actualiza con cada cambio del plan');
  assert.match(clinic, /name==='smyl:dental-context-updated'\)renderSuggestions\(\)/);
  const dental = read('smyl-dental-record.js');
  assert.match(dental, /findings\(tenant,patient\)\{[\s\S]{0,400}!ctx\.canRead[\s\S]{0,200}M\.activeFindings/);
  for (const f of ['smyl-plan-suggestions.js', 'smyl-clinic.js', 'smyl-clinic.css', 'smyl-dental-record.js', 'app.html', 'sw.js']) {
    assert.equal(read('mobile/www/' + f), read(f), f + ' sincronizado');
  }
  assert.match(read('app.html'), /smyl-plan-suggestions\.js\?v=1[\s\S]{0,300}smyl-clinic\.js\?v=\d+/, 'el módulo carga antes que el plan');
  assertAssetVersionAtLeast(read('app.html'), 'smyl-clinic.js', 39);
  assert.match(read('sw.js'), /smyl-plan-suggestions\.js\?v=1/);
});
