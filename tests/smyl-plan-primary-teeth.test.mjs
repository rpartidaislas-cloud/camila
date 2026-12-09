// Plan, propuesta y portal con piezas temporales (Fase 3b): contratos del cliente y de la Edge Function.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const read = f => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const req = createRequire(import.meta.url);
const Plan = req('../smyl-treatment-plan-model.js');
const Doc = req('../my-smyl-document.js');

const input = tooth => ({ schema: 1, evidence: [{ id: 'E1', source: 'professional_finding', tooth, text: 'Caries' }].map(e => ({ ...e, source: 'manual_map' })), limitations: [] });

test('modelo del plan con IA: acepta 51-85 temporales y sigue rechazando lo demás', () => {
  for (const ok of ['', '16', '48', '55', '65', '75', '85', '51']) assert.equal(Plan.validateInput(input(ok)), true, ok);
  for (const bad of ['56', '59', '19', '90', '50', '86', '5', '555']) assert.equal(Plan.validateInput(input(bad)), false, bad);
});

test('portal del paciente: la observación de una pieza temporal se proyecta; una pieza inválida se rechaza', () => {
  const raw = tooth => ({ schema: 1, title: 'T', summary: 'S', clinic: { name: 'C', professional: '' }, steps: [{ title: 'a', text: 'b' }], observations: [{ tooth, text: 'x' }] });
  assert.equal(Doc.project(raw('55')).observations[0].tooth, '55');
  assert.equal(Doc.project(raw('16')).observations[0].tooth, '16');
  for (const bad of ['56', '90', '19']) assert.throws(() => Doc.project(raw(bad)), /Invalid tooth/);
});

test('contratos de fuente: filtros de la Fase 3a fuera, validadores ampliados, Edge Function y bundle', () => {
  const NEW = '/^([1-4][1-8]|[5-8][1-5])$/';
  assert.ok(read('smyl-clinic.js').includes(NEW));
  assert.ok(read('smyl-treatment-plan-model.js').includes(NEW));
  assert.ok(read('my-smyl-document.js').includes(NEW));
  for (const f of ['supabase/functions/claude/index.ts', 'docs/bundles/claude.single-file.ts']) {
    const s = read(f);
    assert.ok(s.includes('item.tooth === "" || ' + NEW + '.test(item.tooth)'), f + ': contexto del plan con IA');
    assert.ok(s.includes('pattern: "^[1-4][1-8]$"'), f + ': la IA de fotos sigue solo con permanentes');
  }
  assert.match(read('smyl-treatments.js'), /map\.primaryTeeth/, 'hallazgos del tratamiento incluyen temporales');
  const clinic = read('smyl-clinic.js');
  assert.match(clinic, /dentitionControl/, 'el selector de piezas del plan ofrece la dentición');
  assert.match(clinic, /dentition:mode/);
  assert.match(read('smyl-proposal-print.js'), /dentition:hasPrimary/);
  assert.match(read('smyl-proposals.css'), /\.proposal-dental-map\[data-dentition=mixed\],\.proposal-dental-map\[data-dentition=primary\]\{width:min\(100%,360px\)\}/, 'el mapa mixto/temporal de la propuesta es más ancho');
  const sw = read('sw.js'), app = read('app.html');
  for (const tag of ['smyl-clinic.js?v=41', 'smyl-treatment-plan-model.js?v=2', 'my-smyl-document.js?v=2', 'smyl-proposal-print.js?v=11', 'smyl-proposals.css?v=27', 'smyl-treatments.js?v=9']) {
    assert.ok(app.includes(tag) && sw.includes(tag), tag);
  }
  assert.ok(read('my-smyl-private.html').includes('my-smyl-document.js?v=2'));
  assert.match(sw, /-plan-temporales-v1(-[a-z0-9-]+)?';/);
  for (const f of ['smyl-clinic.js', 'smyl-proposals.css', 'smyl-treatment-plan-model.js', 'my-smyl-document.js', 'smyl-proposal-print.js', 'smyl-treatments.js', 'smyl-dental-record.js', 'smyl-case-workspace.js', 'app.html', 'sw.js', 'my-smyl-private.html']) {
    assert.equal(read('mobile/www/' + f), read(f), `mobile/www/${f} idéntico`);
  }
});
