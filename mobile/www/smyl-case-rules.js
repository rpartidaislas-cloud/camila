/* Simulador · reglas FIJAS para decidir qué hacer con lo que el análisis previo vio en la foto («decidir»).
   Módulo puro: sin DOM, sin red, sin guardar nada. Recibe el análisis (analyze_smile_case_v1, ya validado por el servidor) y el objetivo
   ('veneers' | 'alignment' | 'combined' | 'whitening' | 'color') y devuelve qué bloquear, qué avisar, qué preguntar y qué frases FIJAS agregar al prompt.
   Los mensajes son prudentes: no diagnostican ni prometen resultado. Las frases del prompt están escritas aquí, en inglés;
   NUNCA se copia texto del análisis ni del modelo al prompt. */
(function (root, factory) {
  const model = factory();
  if (typeof module === 'object' && module.exports) module.exports = model; else root.SmylCaseRules = model;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  // Confianza mínima para bloquear la foto o avisar que se ven pocos dientes.
  const CONFIDENCE_BLOCK = 0.6;
  // Un elemento «detected» con confianza menor que esto se trata como «uncertain» (no se afirma lo que ni el modelo sostiene).
  const CONFIDENCE_DETECTED = 0.5;
  const OBJECTIVES = ['veneers', 'alignment', 'combined', 'whitening', 'color'];
  // Objetivos que solo cambian el color: la opción «sin brackets» se muestra pero viene desactivada.
  const COLOR_ONLY = ['color', 'whitening'];

  const BLOCK_MESSAGES = {
    no_teeth_visible: 'No se ven bien los dientes. Toma otra foto con una sonrisa amplia.',
    lips_cover_teeth: 'No se ven bien los dientes. Toma otra foto con una sonrisa amplia.',
    blurry: 'La foto salió movida. Tómala de nuevo con el teléfono quieto.',
    too_dark: 'Falta luz. Toma la foto frente a una ventana o con más luz.',
    too_far: 'Acércate un poco: la sonrisa debe verse grande.',
    profile_view: 'Toma la foto de frente.',
    not_dental: 'Esta foto no muestra una sonrisa.',
    other: 'Esta foto no se puede usar para la simulación. Toma otra foto de tu sonrisa.',
    none: 'Esta foto no se puede usar para la simulación. Toma otra foto de tu sonrisa.'
  };
  const MESSAGES = {
    photoUncertain: 'No estamos seguros de que la foto sirva; puedes intentarlo o tomar otra.',
    fewTeeth: 'Se ven pocos dientes de arriba. Con una sonrisa más amplia la simulación se ve mejor.',
    space: 'Vimos un espacio entre los dientes. La simulación lo conserva; tu dentista te dirá las opciones.',
    darkTooth: 'Un diente se ve más oscuro. Tu dentista revisará la causa.',
    restorations: 'Puede haber coronas o arreglos: el color final puede variar.',
    gums: 'Tu dentista revisará tus encías.',
    alignToo: '¿Quieres verlos también alineados?',
    adultNeeded: 'Confirma la edad del paciente para simular esta foto',
    adultCheck: 'El paciente es mayor de edad, o firma su madre, padre o tutor.',
    applianceQuestion: '¿Tiene brackets o aparato?',
    applianceToggle: 'Mostrar la sonrisa sin brackets',
    useAnyway: 'Usar la foto de todos modos',
    retakePhoto: 'Tomar otra foto',
    blockTitle: 'Revisa esta foto',
    applianceNote: 'Vista previa ilustrativa; no predice el resultado de tu tratamiento.'
  };

  // Frases del prompt (inglés, fijas). Prioridad explícita sobre las reglas generales de conservación del prompt base.
  const APPLIANCE_NOUN = { brackets_metal: 'brackets', brackets_ceramic: 'brackets', aligners: 'aligners', retainer: 'retainer', lingual: 'lingual appliance', unknown: 'appliance' };
  const APPLIANCE_PARTS = {
    brackets: '(brackets, archwire, ligatures, elastics)', aligners: '(the clear aligner and any attachments on it)', retainer: '(the retainer wire and its bonding)',
    'lingual appliance': '(the appliance and its bonding)', appliance: '(the appliance and everything attached to it)'
  };
  const FACT_KEEP_APPLIANCE = 'An orthodontic appliance is present; keep it exactly as photographed.';
  const FACT_KEEP_SPACE = 'A visible gap between teeth, or a possibly missing tooth, is present. Keep that gap exactly as photographed and never create a tooth to fill it. This overrides any instruction to close contacts or spaces for that gap.';
  const FACT_KEEP_GUMS = 'Keep the gums exactly as photographed: color, contour, margins, papillae and volume. Do not improve or change their appearance.';
  function removeApplianceFact(noun) {
    const verb = noun === 'brackets' || noun === 'aligners' ? 'are' : 'is';
    return 'REMOVE ORTHODONTIC APPLIANCE: the ' + noun + ' visible on the teeth ' + verb + ' not patient anatomy. Remove only that appliance ' +
      (APPLIANCE_PARTS[noun] || APPLIANCE_PARTS.appliance) + ' completely and reconstruct the natural facial enamel underneath before applying the requested change. ' +
      'This overrides any instruction to preserve unclear detail. Do not alter lips, face, gums or teeth count.';
  }

  // Frases de la pantalla de resultado («Lo que tomamos en cuenta»). Se buscan por CÓDIGO; nunca se muestra texto del modelo.
  const RESULT_NOTES = {
    space: 'Pedimos conservar el espacio entre tus dientes.',
    dark_tooth: 'Un diente se ve más oscuro. Tu dentista revisará la causa.',
    restorations: 'Puede haber coronas o arreglos: el color final puede variar.',
    gums: 'Pedimos no cambiar tus encías. Tu dentista las revisará.',
    few_teeth: 'Se ven pocos dientes de arriba: con una sonrisa más amplia se ve mejor.',
    appliance_removed_brackets: 'Pedimos quitar los brackets en la imagen.',
    appliance_removed_aligners: 'Pedimos quitar los alineadores en la imagen.',
    appliance_removed_retainer: 'Pedimos quitar el retenedor en la imagen.',
    appliance_removed_other: 'Pedimos quitar el aparato de tus dientes en la imagen.',
    appliance_kept: 'Pedimos dejar tu aparato como se ve en la foto.'
  };
  function resultNote(code) { return Object.prototype.hasOwnProperty.call(RESULT_NOTES, code) ? RESULT_NOTES[code] : null; }
  // Código de la nota según el aparato detectado y si se quitó en la imagen.
  function applianceNoteCode(type, removed) {
    if (!removed) return 'appliance_kept';
    return type === 'brackets_metal' || type === 'brackets_ceramic' ? 'appliance_removed_brackets' : type === 'aligners' ? 'appliance_removed_aligners' : type === 'retainer' ? 'appliance_removed_retainer' : 'appliance_removed_other';
  }

  const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
  const confidenceOf = element => (isObject(element) && typeof element.confidence === 'number' && isFinite(element.confidence)) ? element.confidence : 0;
  // Estado efectivo: «detected» sin confianza suficiente se trata como «uncertain»; cualquier valor raro, como «uncertain».
  function stateOf(element) {
    const state = isObject(element) ? element.state : null;
    if (state === 'not_observed') return 'not_observed';
    if (state === 'detected') return confidenceOf(element) >= CONFIDENCE_DETECTED ? 'detected' : 'uncertain';
    return 'uncertain';
  }
  const objectiveOf = value => OBJECTIVES.indexOf(value) >= 0 ? value : 'veneers';

  // Decide qué hacer. `answers` (todo opcional) trae lo que la persona ya respondió:
  //   hasAppliance: true|false   → respuesta a «¿Tiene brackets o aparato?» cuando el análisis no estaba seguro
  //   removeAppliance: true|false → estado del interruptor «Mostrar la sonrisa sin brackets» (si falta, el valor por defecto de la regla)
  //   adultConfirmed: true        → confirmó mayoría de edad / firma de madre, padre o tutor
  //   overrideBlock: true         → eligió «Usar la foto de todos modos» tras un bloqueo
  function decide(analysis, objective, answers) {
    const goal = objectiveOf(objective);
    const given = isObject(answers) ? answers : {};
    const result = { block: null, notices: [], askAdult: false, askAppliance: false, applianceOption: null, suggestions: [], promptFacts: [] };
    if (!isObject(analysis)) return result; // sin análisis no se decide nada: la simulación sigue como antes

    const photo = isObject(analysis.photo) ? analysis.photo : {};
    const blocked = photo.usable === 'no' && confidenceOf(photo) >= CONFIDENCE_BLOCK;
    // «Usar la foto de todos modos»: la persona decide seguir pese al bloqueo; los demás avisos y frases fijas siguen aplicando.
    const override = blocked && given.overrideBlock === true;
    if (blocked && !override) {
      const problem = Object.prototype.hasOwnProperty.call(BLOCK_MESSAGES, photo.problem) ? photo.problem : 'other';
      result.block = { code: 'photo_' + problem, message: BLOCK_MESSAGES[problem] };
      return result;
    }
    const notice = (code, message) => { if (!result.notices.some(n => n.code === code)) result.notices.push({ code: code, message: message }); };
    if (!override && (photo.usable === 'no' || photo.usable === 'uncertain')) notice('photo_uncertain', MESSAGES.photoUncertain);

    const teeth = isObject(analysis.upper_front_teeth_visible) ? analysis.upper_front_teeth_visible : null;
    if (teeth && typeof teeth.count === 'number' && teeth.count < 4 && confidenceOf(teeth) >= CONFIDENCE_BLOCK) notice('few_teeth', MESSAGES.fewTeeth);

    // Aparatología
    const appliance = isObject(analysis.orthodontic_appliance) ? analysis.orthodontic_appliance : {};
    let applianceState = stateOf(appliance);
    if (applianceState === 'uncertain') {
      if (given.hasAppliance === true) applianceState = 'detected';
      else if (given.hasAppliance === false) applianceState = 'not_observed';
      else result.askAppliance = true;
    }
    if (applianceState === 'detected') {
      const type = Object.prototype.hasOwnProperty.call(APPLIANCE_NOUN, appliance.type) ? appliance.type : 'unknown';
      const defaultOn = COLOR_ONLY.indexOf(goal) < 0;
      result.applianceOption = { type: type, defaultOn: defaultOn };
      const remove = typeof given.removeAppliance === 'boolean' ? given.removeAppliance : defaultOn;
      result.promptFacts.push(remove ? removeApplianceFact(APPLIANCE_NOUN[type]) : FACT_KEEP_APPLIANCE);
    }

    // Posible dentición infantil: nunca se decide solo por la foto; se pide confirmar.
    const child = stateOf(analysis.possible_child_dentition);
    if ((child === 'detected' || child === 'uncertain') && given.adultConfirmed !== true) result.askAdult = true;

    if (stateOf(analysis.spaces_or_possible_missing) === 'detected') { notice('space', MESSAGES.space); result.promptFacts.push(FACT_KEEP_SPACE); }
    if (stateOf(analysis.single_dark_tooth) === 'detected') notice('dark_tooth', MESSAGES.darkTooth);
    if (stateOf(analysis.possible_restorations) === 'detected') notice('restorations', MESSAGES.restorations);
    if (stateOf(analysis.gum_appearance_concern) === 'detected') { notice('gums', MESSAGES.gums); result.promptFacts.push(FACT_KEEP_GUMS); }

    const crowding = isObject(analysis.crowding) ? analysis.crowding : {};
    if (goal === 'veneers' && crowding.level === 'marked' && stateOf(crowding) !== 'not_observed' && confidenceOf(crowding) >= CONFIDENCE_DETECTED) {
      result.suggestions.push({ code: 'also_align', message: MESSAGES.alignToo, objective: 'combined' });
    }
    return result;
  }

  // ¿Hay algo que mostrar en el diálogo «Lo que vimos en la foto»?
  function needsDialog(decision) {
    return !!decision && !decision.block && (decision.notices.length > 0 || decision.askAdult || decision.askAppliance || !!decision.applianceOption || decision.suggestions.length > 0);
  }

  return { decide: decide, needsDialog: needsDialog, resultNote: resultNote, applianceNoteCode: applianceNoteCode, RESULT_NOTES: RESULT_NOTES, MESSAGES: MESSAGES, BLOCK_MESSAGES: BLOCK_MESSAGES, CONFIDENCE_BLOCK: CONFIDENCE_BLOCK, CONFIDENCE_DETECTED: CONFIDENCE_DETECTED, OBJECTIVES: OBJECTIVES };
});
