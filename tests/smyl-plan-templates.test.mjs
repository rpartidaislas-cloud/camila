import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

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
  assert.match(read('app.html'), /smyl-plan-templates\.js\?v=2[\s\S]{0,200}smyl-clinic\.js\?v=36/);
  assert.match(read('sw.js'), /smyl-plan-templates\.js\?v=2/);
});
