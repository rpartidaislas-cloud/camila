import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

const I = createRequire(import.meta.url)('../smyl-diagnosis-impression.js');

test('sin hallazgos confirmados no hay borrador (no se inventa nada)', () => {
  assert.equal(I.draft(null), '');
  assert.equal(I.draft({ teeth: { 16: { findings: 0, findingLabels: [], radiograph: 0, photo: 0, periodontalSites: 0 } } }), '');
});

test('el borrador ordena por pieza lo que el profesional confirmó y separa radiografías, fotos y periodoncia', () => {
  const text = I.draft({ teeth: {
    26: { findingLabels: ['Caries oclusal'], radiograph: 0, photo: 0, periodontalSites: 0 },
    16: { findingLabels: ['Restauración desadaptada', 'Caries distal'], radiograph: 1, photo: 0, periodontalSites: 6 },
    36: { findingLabels: [], radiograph: 2, photo: 1, periodontalSites: 0 },
    11: { findingLabels: [], radiograph: 0, photo: 0, periodontalSites: 0 }
  } });
  assert.equal(text, [
    'Hallazgos confirmados:',
    '• Pieza 16: Restauración desadaptada; Caries distal.',
    '• Pieza 26: Caries oclusal.',
    'Radiografías: hallazgos confirmados en las piezas 16, 36.',
    'Fotografías: hallazgos confirmados en la pieza 36.',
    'Periodoncia: mediciones registradas en la pieza 16.'
  ].join('\n'));
});

test('merge nunca reemplaza lo escrito: lo agrega una sola vez y respeta el tope', () => {
  const drafted = 'Hallazgos confirmados:\n• Pieza 16: Caries.';
  assert.equal(I.merge('', drafted), drafted);
  assert.equal(I.merge('Paciente con dolor al frío.', drafted), 'Paciente con dolor al frío.\n\n' + drafted);
  const once = I.merge('Paciente con dolor al frío.', drafted);
  assert.equal(I.merge(once, drafted), once, 'no se duplica');
  assert.equal(I.merge('texto', ''), 'texto');
  assert.ok(I.merge('x'.repeat(7990), drafted).length <= I.MAX);
});

test('isWritten ignora espacios', () => {
  assert.equal(I.isWritten('  \n '), false);
  assert.equal(I.isWritten(' Caries en 16 '), true);
});

// ── El botón de abajo sigue lo que falta (ya no hay paso «Conclusión» ni círculo entre pasos) ──────────────────────────────
import { readFileSync } from 'node:fs';
const workspace = readFileSync(new URL('../smyl-case-workspace.js', import.meta.url), 'utf8');
const source = workspace.slice(workspace.indexOf('function updateEvaluationAction(ctx){'), workspace.indexOf(' // Ruta del tratamiento'));

function footer(flow, context = {}) {
  const log = [];
  const ctx = { evaluationTask: 'findings', evaluationFlowState: flow, contextState: context, evaluationCta: { hidden: false }, reviewPart: { badge: { textContent: '' } } };
  const api = { showEvaluationTask: (c, id) => log.push('task:' + id), focusImpression: () => log.push('impresion'), saveImpression: () => log.push('guardar'), open: (id) => log.push('open:' + id), acknowledgeContext: () => true, syncDock: () => {}, copy: (el, text) => { if (el === ctx.evaluationCta) ctx.label = text; if (el === ctx.evaluationFooterStatus) ctx.status = text; } };
  ctx.evaluationFooterStatus = {};
  new Function('ctx', ...Object.keys(api), source + '; updateEvaluationAction(ctx);')(ctx, ...Object.values(api));
  ctx.evaluationAction();
  return { label: ctx.label, status: ctx.status, hidden: ctx.evaluationCta.hidden, disabled: ctx.evaluationCta.disabled, log };
}
const done = { findingsComplete: true, contextReviewed: true, impressionDone: true, impressionDirty: false };

test('con la revisión terminada el botón va a lo que falta: contexto, impresión, guardado y por último el plan', () => {
  let r = footer({ ...done, contextReviewed: false });
  assert.deepEqual([r.label, r.log], ['Confirmar contexto', ['task:context']]);
  assert.match(r.status, /Falta confirmar el contexto/);
  r = footer({ ...done, contextReviewed: false }, { stale: true });
  assert.equal(r.label, 'Revisar contexto actualizado');
  r = footer({ ...done, impressionDone: false });
  assert.deepEqual([r.label, r.log], ['Escribir impresión diagnóstica', ['impresion']]);
  r = footer({ ...done, impressionDirty: true });
  assert.deepEqual([r.label, r.log], ['Guardar impresión', ['guardar']]);
  r = footer({ ...done, impressionDirty: true, impressionSaving: true });
  assert.deepEqual([r.label, r.disabled], ['Guardando…', true]);
  r = footer(done);
  assert.deepEqual([r.label, r.log], ['Continuar al plan', ['open:plan']]);
  assert.match(r.status, /Diagnóstico listo/);
});

test('mientras la revisión no termina el botón sigue siendo la acción de revisión (y no te manda a otro paso)', () => {
  const r = footer({ findingsComplete: false, contextReviewed: false, reviewLabel: 'Revisar 2 sugerencias', reviewSource: 'photo', reviewStatus: '2 por revisar' });
  assert.equal(r.label, 'Revisar 2 sugerencias');
  assert.equal(footer({ findingsComplete: false, reviewSource: 'radiograph' }).hidden, true, 'la cola de radiografías ya tiene su acción');
});

test('ya no queda ningún camino al paso «closure» ni texto de «Continuar a conclusión»', () => {
  assert.doesNotMatch(workspace, /Continuar a conclusión|showEvaluationTask\(ctx,'closure'\)|ctx\.closePart/);
  assert.match(workspace, /saved\.task==='evidence'\|\|saved\.task==='closure'\?'findings'/, 'una vista guardada en «closure» cae en la revisión');
});
