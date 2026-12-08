import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';

const T = createRequire(import.meta.url)('../smyl-plan-templates.js');
const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const svc = (key, name = key) => ({ id: 'id-' + key, name, template_key: key, active: true });

test('los planes tipo mantienen su secuencia y apuntan a plantillas reales del catálogo', () => {
  assert.deepEqual(T.TEMPLATES.map((t) => t.id), ['ortho-gum-veneers', 'veneers-smile', 'first-visit', 'implant', 'endo-crown', 'perio']);
  const catalog = read('smyl-service-catalog-model.js');
  for (const tpl of T.TEMPLATES) {
    assert.ok(tpl.steps.length >= 2, tpl.id);
    for (const step of tpl.steps) for (const key of step.keys) assert.match(catalog, new RegExp(`p\\('${key}'`), `${key} existe en el catálogo base`);
  }
  assert.deepEqual(T.TEMPLATES[0].steps.map((s) => s.label), ['Estudio de ortodoncia', 'Brackets', 'Gingivoplastia', 'Carillas']);
});

test('resolve respeta el orden, avisa lo que falta y nunca usa un servicio inactivo', () => {
  const services = [svc('ortho-study'), svc('ortho-brackets'), svc('aesthetic-ceramic-veneer'), { ...svc('periodontic-gingivoplasty'), active: false }];
  const out = T.resolve(T.TEMPLATES[0], services);
  assert.deepEqual(out.items.map((i) => i.label), ['Estudio de ortodoncia', 'Brackets', 'Carillas']);
  assert.deepEqual(out.missing, ['Gingivoplastia']);
  // si la clínica creó su propio servicio, se encuentra por nombre
  const own = T.resolve(T.TEMPLATES[2], [{ id: 'x', name: 'Limpieza dental', active: true }]);
  assert.deepEqual(own.items.map((i) => i.service.id), ['x']);
});

test('las carillas anteriores traen sus 6 piezas ya marcadas y el resto va sin piezas', () => {
  const out = T.resolve(T.TEMPLATES[1], [svc('aesthetic-mockup'), svc('aesthetic-ceramic-veneer')]);
  assert.deepEqual(out.items.map((i) => i.teeth), [[], ['13', '12', '11', '21', '22', '23']]);
});

test('el plan ofrece planes tipo, orden y etapas con subtotal sin tocar el documento guardado', () => {
  const clinic = read('smyl-clinic.js');
  assert.match(clinic, /function openPlanTemplates\(\)/);
  assert.match(clinic, /function moveTreatment\(row, dir\)/);
  assert.match(clinic, /function paintStages\(\)/);
  assert.match(clinic, /box\.hidden = !rows\.length;\n    paintStages\(\);/, 'las etapas se repintan con cada cambio');
  assert.match(clinic, /if \(stages\.length < 2\) return;/, 'una sola etapa no se rotula');
  // El documento no cambia: el orden de las filas ES el orden guardado.
  assert.match(clinic, /treatments: Array\.from\(document\.querySelectorAll\('\.clinic-treatment'\)\)\.map/);
  assert.doesNotMatch(clinic, /\bstage_id\b|\bstage:\s*row/, 'no se agrega ningún campo nuevo al documento');
  for (const f of ['smyl-plan-templates.js', 'smyl-clinic.js', 'smyl-clinic.css', 'app.html', 'sw.js']) {
    assert.equal(read('mobile/www/' + f), read(f), f + ' sincronizado');
  }
  assertAssetVersionAtLeast(read('app.html'), 'smyl-plan-templates.js', 3); assert.match(read('app.html'), /smyl-plan-templates\.js\?v=\d+[\s\S]{0,200}smyl-clinic\.js\?v=\d+/); assertAssetVersionAtLeast(read('app.html'), 'smyl-clinic.js', 39);
  assertAssetVersionAtLeast(read('sw.js'), 'smyl-plan-templates.js', 3);
});

test('summarize da el total con el precio vigente, avisa lo que falta y lo que depende de las piezas', () => {
  const priced = (key, price, extra = {}) => ({ ...svc(key), reference_price: price, pricing_mode: 'fixed', ...extra });
  const services = [priced('diagnostic-initial', 600), priced('preventive-prophylaxis', 900)];
  const full = T.summarize(T.TEMPLATES[2], services);
  assert.equal(full.total, 1500); assert.equal(full.complete, true); assert.equal(full.ready, 2); assert.equal(full.unpriced, 0); assert.equal(full.perPiece, false);
  // el precio vigente (p. ej. el de la sucursal) manda sobre el de referencia
  assert.equal(T.summarize(T.TEMPLATES[2], services, (s) => (s.template_key === 'preventive-prophylaxis' ? 1000 : s.reference_price)).total, 1600);
  // faltantes: no suman y el plan queda incompleto
  const partial = T.summarize(T.TEMPLATES[0], [priced('aesthetic-ceramic-veneer', 7500, { pricing_mode: 'per_tooth' })]);
  assert.equal(partial.complete, false); assert.equal(partial.ready, 1); assert.equal(partial.count, 4);
  assert.deepEqual(partial.steps.map((s) => s.found), [false, false, false, true]);
  assert.equal(partial.total, 7500); assert.equal(partial.perPiece, true, 'por pieza sin piezas: se calcula con 1');
  // con las piezas ya marcadas (6 carillas anteriores) el total las usa y no es «por pieza»
  const six = T.summarize(T.TEMPLATES[1], [priced('aesthetic-mockup', 2500), priced('aesthetic-ceramic-veneer', 7500, { pricing_mode: 'per_tooth' })]);
  assert.equal(six.total, 2500 + 7500 * 6); assert.equal(six.perPiece, false);
  // sin precio: no se inventa un cero
  const free = T.summarize(T.TEMPLATES[2], [{ ...svc('diagnostic-initial'), pricing_mode: 'fixed' }, priced('preventive-prophylaxis', 900)]);
  assert.equal(free.unpriced, 1); assert.equal(free.total, 900);
});

test('rank pone primero los planes completos, luego los más completos y conserva el orden original', () => {
  const priced = (key) => ({ ...svc(key), reference_price: 100, pricing_mode: 'fixed' });
  const services = [priced('diagnostic-initial'), priced('preventive-prophylaxis'), priced('ortho-study'), priced('ortho-brackets')];
  const order = T.rank(T.TEMPLATES.map((t) => T.summarize(t, services, null))).map((s) => s.template.id);
  assert.equal(order[0], 'first-visit', 'el único completo va primero');
  assert.equal(order[1], 'ortho-gum-veneers', 'luego el más completo (2 de 4)');
  assert.deepEqual(order.slice(2), ['veneers-smile', 'implant', 'endo-crown', 'perio'].filter((id) => order.includes(id)).sort((a, b) => order.indexOf(a) - order.indexOf(b)));
  assert.equal(order.length, T.TEMPLATES.length);
});

test('el panel Plan tipo muestra estado y total, se centra y no depende de un salto a otra pantalla', () => {
  const clinic = read('smyl-clinic.js'), css = read('smyl-clinic.css'), proposals = read('smyl-proposals.css');
  assert.match(clinic, /SmylPlanTemplates\.rank\(templates\.map/);
  assert.match(clinic, /'Total aprox\. '/);
  assert.match(clinic, /'Agregar ' \+ sum\.ready \+ ' de ' \+ sum\.count/, 'el botón dice cuántos servicios agrega');
  assert.match(clinic, /firstAdd\.autofocus = true/);
  assert.match(css, /\.clinic-template-badge\[data-state=partial\]/);
  assert.match(css, /\.proposal-service-dialog\.clinic-template-dialog form\{grid-template-rows:auto minmax\(0,1fr\) auto\}/, 'encabezado y pie fijos; la lista se desplaza');
  assert.match(proposals, /\.proposal-service-dialog\{margin:auto;/, 'sin margin:auto la regla global *{margin:0} deja el diálogo en la esquina');
  for (const f of ['smyl-clinic.js', 'smyl-clinic.css', 'smyl-proposals.css', 'smyl-plan-templates.js', 'app.html', 'sw.js']) assert.equal(read('mobile/www/' + f), read(f), f + ' móvil igual');
  assertAssetVersionAtLeast(read('app.html'), 'smyl-plan-templates.js', 3);
});
