// Simulador · fase 4 — smyl-result-rules.js (módulo puro): frases en español sencillo, mapeo de códigos y cómo se muestra cada veredicto.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { VERIFIER_REASON_CODES as REASON_CODES } from '../supabase/functions/_shared/result-verifier.mjs';

const R = createRequire(import.meta.url)('../smyl-result-rules.js');

test('mensajes acordados para los códigos principales', () => {
  assert.equal(R.MESSAGES.appliance_remaining, 'Todavía se ven partes de los brackets.');
  assert.equal(R.MESSAGES.face_or_lips_changed, 'La imagen cambió la cara o los labios.');
  assert.equal(R.MESSAGES.tooth_count_changed, 'Cambió el número o la forma de los dientes.');
  assert.equal(R.MESSAGES.teeth_fused_or_extra, 'Cambió el número o la forma de los dientes.');
  assert.equal(R.MESSAGES.gum_changed, 'Cambió la encía.');
  assert.equal(R.MESSAGES.image_artifacts, 'Aparecieron marcas o deformaciones.');
  assert.equal(R.MESSAGES.no_visible_change, 'Casi no se nota el cambio.');
  assert.equal(R.MESSAGES.positions_moved_on_veneers, 'Se movieron dientes que no debían moverse.');
  assert.equal(R.MESSAGES.positions_not_moved_on_alignment, 'Los dientes casi no se movieron.');
  assert.equal(R.UNVERIFIED_NOTE, 'No pudimos revisar el resultado automáticamente. Compáralo con cuidado.');
  assert.equal(R.CHECKING, 'Revisando que el resultado salió bien…');
  assert.equal(R.REJECTED_TITLE, 'Esta vista previa no salió bien');
  assert.equal(R.REJECTED_MARK, 'No usar con el paciente');
});

test('el tono no se dirige al paciente en segunda persona', () => {
  for (const text of [...Object.values(R.MESSAGES), R.FALLBACK]) assert.ok(!/\b(tu|tus|tuyo|tuya|te)\b/i.test(text), text);
  assert.equal(R.MESSAGES.identity_changed, 'La persona de la imagen ya no se parece a la de la foto.');
});

test('cada código del servidor tiene frase; ninguna usa jerga técnica', () => {
  for (const code of REASON_CODES) assert.ok(typeof R.MESSAGES[code] === 'string' && R.MESSAGES[code].length > 10, code);
  assert.deepEqual(Object.keys(R.MESSAGES).sort(), [...REASON_CODES].sort(), 'el cliente y el servidor hablan de la misma lista cerrada');
  const jerga = /\b(IA|modelo|confianza|umbral|JSON|API|token|bracket\w*s? detect|artefacto|verificador|servidor|null|undefined|score)\b/i;
  for (const text of [...Object.values(R.MESSAGES), R.FALLBACK, R.UNVERIFIED_NOTE, R.CHECKING]) {
    assert.ok(!jerga.test(text), text);
    assert.ok(/[.…]$/.test(text), text);
  }
});

test('messages(): sin repetir frases, en orden, con tope y sin códigos desconocidos ni texto ajeno', () => {
  assert.deepEqual(R.messages(['tooth_count_changed', 'teeth_fused_or_extra', 'gum_changed']), ['Cambió el número o la forma de los dientes.', 'Cambió la encía.']);
  assert.deepEqual(R.messages(['gum_changed', 'inventado', 'Texto libre del modelo', 42, null]), ['Cambió la encía.']);
  assert.deepEqual(R.messages(['constructor', '__proto__', 'toString']), []);
  assert.deepEqual(R.messages(null), []);
  assert.deepEqual(R.messages('gum_changed'), []);
  assert.equal(R.messages(REASON_CODES, 3).length, 3);
});

test('decideReview: aceptable = flujo normal, se puede usar y compartir', () => {
  const d = R.decideReview('aceptable');
  assert.deepEqual([d.kind, d.canAccept, d.canShare, d.showReasons, d.viewAnyway, d.note], ['normal', true, true, false, false, null]);
});

test('decideReview: requiere revisión = aviso con motivos, «Probar otra versión» principal y «Usar esta aproximación» secundario', () => {
  const d = R.decideReview('requiere_revision');
  assert.deepEqual([d.kind, d.canAccept, d.showReasons, d.primary, d.retryLabel, d.acceptLabel], ['warn', true, true, 'retry', 'Probar otra versión', 'Usar esta aproximación']);
});

test('decideReview: rechazado = no se acepta ni se comparte; se puede ver de todos modos sin prometer una restricción de rol', () => {
  for (const role of [undefined, 'team']) {
    const d = R.decideReview('rechazado', role);
    assert.deepEqual([d.kind, d.canAccept, d.canShare, d.title, d.retryLabel, d.acceptLabel, d.viewAnyway, d.viewAnywayLabel, d.mark], ['rejected', false, false, 'Esta vista previa no salió bien', 'Probar otra versión', null, true, 'Ver de todos modos (para el equipo)', 'No usar con el paciente']);
  }
  // El rol no cambia nada (no existe una restricción real): nunca se acepta ni se comparte.
  const otro = R.decideReview('rechazado', 'patient');
  assert.deepEqual([otro.canAccept, otro.canShare, otro.viewAnyway], [false, false, true]);
  assert.ok(!/solo/i.test(otro.viewAnywayLabel));
});

test('decideReview: no verificado, vacío o desconocido continúa con la línea pequeña; nunca bloquea', () => {
  for (const v of ['no_verificado', undefined, null, '', 'raro', 42]) {
    const d = R.decideReview(v);
    assert.deepEqual([d.kind, d.canAccept, d.canShare, d.note], ['unverified', true, true, R.UNVERIFIED_NOTE], String(v));
  }
});

test('objectiveFor: alinear y combinado mueven dientes; carillas, solo tono, corrección local y segunda etapa no', () => {
  assert.equal(R.objectiveFor({ mode: 'alignment' }), 'alignment');
  assert.equal(R.objectiveFor({ mode: 'combined' }), 'combined');
  assert.equal(R.objectiveFor({ mode: 'veneers' }), 'veneers');
  assert.equal(R.objectiveFor({}), 'veneers');
  assert.equal(R.objectiveFor(null), 'veneers');
  assert.equal(R.objectiveFor({ mode: 'alignment', materialOnly: true }), 'veneers');
  assert.equal(R.objectiveFor({ mode: 'combined', stage: 'finishing' }), 'veneers');
  assert.equal(R.objectiveFor({ mode: 'alignment', refineTargets: ['12'] }), 'veneers');
  assert.equal(R.objectiveFor({ mode: 'raro' }), 'veneers');
});
