/* Simulador · reglas FIJAS para mostrar el veredicto del verificador del resultado («verificar», fase 4).
   Módulo puro: sin DOM, sin red, sin guardar nada. Recibe el veredicto y los códigos de motivo que ya decidió el servidor
   (verify_smile_result_v1) y devuelve las frases en español sencillo y cómo se muestra la revisión.
   Los motivos son códigos de una lista cerrada: NUNCA se muestra texto que venga del modelo. Un código desconocido se ignora. */
(function (root, factory) {
  const model = factory();
  if (typeof module === 'object' && module.exports) module.exports = model; else root.SmylResultRules = model;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const VERDICTS = ['aceptable', 'requiere_revision', 'rechazado', 'no_verificado'];

  const MESSAGES = {
    appliance_remaining: 'Todavía se ven partes de los brackets.',
    face_or_lips_changed: 'La imagen cambió la cara o los labios.',
    tooth_count_changed: 'Cambió el número o la forma de los dientes.',
    teeth_fused_or_extra: 'Cambió el número o la forma de los dientes.',
    gum_changed: 'Cambió la encía.',
    image_artifacts: 'Aparecieron marcas o deformaciones.',
    identity_changed: 'La persona de la imagen ya no se parece a la de la foto.',
    no_visible_change: 'Casi no se nota el cambio.',
    positions_moved_on_veneers: 'Se movieron dientes que no debían moverse.',
    positions_not_moved_on_alignment: 'Los dientes casi no se movieron.',
    possible_face_or_lips_changed: 'Puede que la imagen haya cambiado la cara o los labios.',
    possible_tooth_count_changed: 'Puede que haya cambiado el número o la forma de los dientes.',
    possible_teeth_fused_or_extra: 'Puede que haya cambiado el número o la forma de los dientes.',
    possible_gum_changed: 'Puede que haya cambiado la encía.',
    possible_image_artifacts: 'Puede que hayan aparecido marcas o deformaciones.',
    possible_identity_changed: 'Puede que la persona de la imagen ya no se parezca a la de la foto.',
    uncertain_critical: 'No se pudieron confirmar algunos detalles.',
  };
  // Si el servidor rechaza sin un motivo que conozcamos, no se deja la pantalla sin explicación.
  const FALLBACK = 'La imagen no se parece lo suficiente a la foto original.';
  const UNVERIFIED_NOTE = 'No pudimos revisar el resultado automáticamente. Compáralo con cuidado.';
  const CHECKING = 'Revisando que el resultado salió bien…';
  const REJECTED_TITLE = 'Esta vista previa no salió bien';
  const WARN_TITLE = 'Revisa esto antes de usarla';
  const REJECTED_MARK = 'No usar con el paciente';

  function normalizeVerdict(verdict) {
    return VERDICTS.indexOf(verdict) >= 0 ? verdict : 'no_verificado';
  }

  // Frases sin repetir (dos códigos pueden decir lo mismo), en el orden recibido, máximo `max`.
  function messages(reasons, max) {
    const out = [];
    const list = Array.isArray(reasons) ? reasons : [];
    for (let i = 0; i < list.length; i++) {
      const code = list[i];
      if (typeof code !== 'string' || !Object.prototype.hasOwnProperty.call(MESSAGES, code)) continue;
      const text = MESSAGES[code];
      if (out.indexOf(text) < 0) out.push(text);
    }
    return out.slice(0, typeof max === 'number' && max > 0 ? max : 4);
  }

  // Cómo se muestra el resultado según el veredicto. `role`: 'team' (profesional o equipo de la clínica, por omisión) u otro (p. ej. 'patient').
  //  kind        'normal' | 'warn' | 'rejected' | 'unverified'
  //  canAccept   se puede usar («Usar esta aproximación»); false = no se acepta, no se guarda y no se comparte
  //  canShare    puede compartirse una vez aceptada
  //  viewAnyway  se ofrece «Ver de todos modos (solo el equipo)»; solo el equipo y solo si fue rechazado
  //  primary     acción principal del diálogo: 'accept' | 'retry'
  function decideReview(verdict, role) {
    const v = normalizeVerdict(verdict);
    // Hoy no existe una restricción de rol real para ver la imagen: el parámetro se conserva para cuando exista, pero no promete nada.
    void role;
    if (v === 'rechazado') {
      return { kind: 'rejected', verdict: v, title: REJECTED_TITLE, canAccept: false, canShare: false, showReasons: true, viewAnyway: true, viewAnywayLabel: 'Ver de todos modos (para el equipo)', mark: REJECTED_MARK, primary: 'retry', retryLabel: 'Probar otra versión', acceptLabel: null, note: null };
    }
    if (v === 'requiere_revision') {
      return { kind: 'warn', verdict: v, title: WARN_TITLE, canAccept: true, canShare: true, showReasons: true, viewAnyway: false, viewAnywayLabel: null, mark: null, primary: 'retry', retryLabel: 'Probar otra versión', acceptLabel: 'Usar esta aproximación', note: null };
    }
    if (v === 'no_verificado') {
      return { kind: 'unverified', verdict: v, title: null, canAccept: true, canShare: true, showReasons: false, viewAnyway: false, viewAnywayLabel: null, mark: null, primary: 'accept', retryLabel: null, acceptLabel: 'Usar esta aproximación', note: UNVERIFIED_NOTE };
    }
    return { kind: 'normal', verdict: v, title: null, canAccept: true, canShare: true, showReasons: false, viewAnyway: false, viewAnywayLabel: null, mark: null, primary: 'accept', retryLabel: null, acceptLabel: 'Usar esta aproximación', note: null };
  }

  // Objetivo que se le declara al verificador: alinear mueve dientes; carillas y aclarar no (aclarar además no cambia la forma). Las etapas que parten de una imagen ya aprobada
  // (solo tono, corrección local, carillas sobre la alineación aceptada) no deben mover dientes, así que se verifican como «carillas».
  function objectiveFor(options) {
    const o = options || {};
    // «Aclarar» se verifica siempre como whitening, aunque llegue materialOnly o una etapa posterior.
    if (o.mode === 'whitening') return 'whitening';
    if (o.materialOnly || o.stage === 'finishing' || (Array.isArray(o.refineTargets) && o.refineTargets.length)) return 'veneers';
    return o.mode === 'alignment' || o.mode === 'combined' || o.mode === 'whitening' ? o.mode : 'veneers';
  }

  // Las frases dicen lo que se PIDIÓ, no que se logró: la imagen la hizo un modelo y solo el verificador (y el dentista) comprueban el resultado.
  // «Lo que tomamos en cuenta» (paso 3). Solo frases fijas: lo que aplicó el flujo, los avisos de la foto (ya traducidos a frases por quien llama,
  // a partir de CÓDIGOS) y los motivos cerrados del verificador. Nunca texto libre del modelo.
  //   ctx = { mode, toneLabel, arch, notes:[frases fijas], verdict, reasons:[códigos] }
  const WHAT_WAS_DONE = {
    whitening: 'Pedimos cambiar solo el color de tus dientes y conservar su forma y su posición.',
    alignment: 'Pedimos mostrar tus dientes alineados y conservar tu color.',
    veneers: 'Pedimos otra forma y otro color, sin mover tus dientes de lugar.',
    combined: 'Pedimos mostrar tus dientes alineados, con otra forma y otro color.'
  };
  const ARCH_TEXT = { upper: 'Pedimos trabajar los dientes de arriba.', lower: 'Pedimos trabajar los dientes de abajo.', both: 'Pedimos trabajar los dientes de arriba y de abajo.' };
  const LEGAL_UNDER_IMAGE = 'Ilustración. No es diagnóstico ni promesa de resultado.';
  const LEGAL_CLOSING = 'Es una ilustración: el resultado real depende de tu valoración, tus dientes y el tratamiento.';
  const REVIEW_INTRO = 'Revisa esto antes de usarla:';
  function considerations(ctx) {
    const c = ctx || {};
    const items = [];
    const mode = Object.prototype.hasOwnProperty.call(WHAT_WAS_DONE, c.mode) ? c.mode : 'veneers';
    items.push({ kind: 'info', text: WHAT_WAS_DONE[mode] });
    if (mode !== 'alignment' && typeof c.toneLabel === 'string' && c.toneLabel.trim()) items.push({ kind: 'info', text: 'Color elegido: ' + c.toneLabel.trim() + '.' });
    if (Object.prototype.hasOwnProperty.call(ARCH_TEXT, c.arch)) items.push({ kind: 'info', text: ARCH_TEXT[c.arch] });
    (Array.isArray(c.notes) ? c.notes : []).forEach(function (text) { if (typeof text === 'string' && text && !items.some(function (i) { return i.text === text; })) items.push({ kind: 'info', text: text }); });
    const verdict = normalizeVerdict(c.verdict);
    const reasons = verdict === 'requiere_revision' ? messages(c.reasons, 4) : [];
    if (verdict === 'requiere_revision') {
      items.push({ kind: 'warn', text: REVIEW_INTRO });
      reasons.forEach(function (text) { items.push({ kind: 'warn', text: text }); });
    }
    return { items: items, legal: LEGAL_CLOSING, underImage: LEGAL_UNDER_IMAGE };
  }

  return { considerations: considerations, LEGAL_UNDER_IMAGE: LEGAL_UNDER_IMAGE, LEGAL_CLOSING: LEGAL_CLOSING, VERDICTS: VERDICTS, MESSAGES: MESSAGES, FALLBACK: FALLBACK, UNVERIFIED_NOTE: UNVERIFIED_NOTE, CHECKING: CHECKING, REJECTED_TITLE: REJECTED_TITLE, WARN_TITLE: WARN_TITLE, REJECTED_MARK: REJECTED_MARK, normalizeVerdict: normalizeVerdict, messages: messages, decideReview: decideReview, objectiveFor: objectiveFor };
});
