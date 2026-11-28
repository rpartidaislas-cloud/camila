/* MILA como capa global (fase 1): entiende una orden corta y decide qué abrir.
 * Lógica pura y sin red: lo que MILA puede hacer queda en ACTIONS, y cada acción declara si necesita paciente.
 * Aquí solo se NAVEGA; lo clínico o el dinero siguen pasando por sus pantallas con su revisión humana y sus permisos. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SmylMilaCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var ACTIONS = [
    { id: 'diagnosis', label: 'Diagnóstico', needsPatient: true, words: ['diagnostico', 'diagnosticar', 'exploracion', 'odontograma', 'revision clinica'] },
    { id: 'plan', label: 'Plan de tratamiento', needsPatient: true, words: ['plan de tratamiento', 'plan'] },
    { id: 'quote', label: 'Cotización', needsPatient: true, words: ['cotizacion', 'cotizar', 'presupuesto'] },
    { id: 'billing', label: 'Cobros y saldo', needsPatient: true, words: ['cobro', 'cobros', 'cobrar', 'saldo', 'pagos', 'finanzas', 'anticipo'] },
    { id: 'files', label: 'Archivos y radiografías', needsPatient: true, words: ['radiografia', 'radiografias', 'archivos', 'fotos', 'estudios'] },
    { id: 'history', label: 'Historia clínica', needsPatient: true, words: ['historia clinica', 'historial clinico', 'antecedentes'] },
    { id: 'note', label: 'Nota de evolución', needsPatient: true, words: ['nota de evolucion', 'nota clinica', 'evolucion', 'dictar', 'dictado', 'dictame', 'nota'] },
    { id: 'patient', label: 'Expediente', needsPatient: true, words: ['expediente', 'ficha', 'paciente'] },
    { id: 'appointment', label: 'Nueva cita', needsPatient: false, words: ['nueva cita', 'agendar', 'agenda una cita', 'programar cita', 'crear cita'] },
    { id: 'agenda', label: 'Agenda', needsPatient: false, words: ['agenda', 'citas de hoy', 'mis citas', 'calendario'] },
    { id: 'simulation', label: 'Nueva simulación', needsPatient: false, words: ['simulacion', 'diseno de sonrisa', 'nueva simulacion'] },
    { id: 'patients', label: 'Lista de pacientes', needsPatient: false, words: ['lista de pacientes', 'pacientes'] },
    { id: 'home', label: 'Inicio', needsPatient: false, words: ['inicio', 'pantalla principal', 'home'] },
  ];

  var FILLER = ['mila', 'por favor', 'porfa', 'abreme', 'abre', 'abrir', 'muestrame', 'muestra', 'ensename', 'ensenar', 'quiero', 'necesito', 'puedes', 'podrias', 'hacer', 'hazme', 'haz', 'ver', 'ir', 've', 'llevame', 'lleva', 'a', 'un', 'una', 'el', 'la', 'los', 'las', 'de', 'del', 'para', 'con', 'al', 'paciente', 'pacientes', 'que', 'me', 'mi', 'su', 'y', 'en', 'se', 'llama', 'se', 'llamada', 'llamado', 'sra', 'sr', 'senora', 'senor'];

  function norm(s) {
    return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9ñ\s]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function has(text, word) { return (' ' + text + ' ').indexOf(' ' + word + ' ') !== -1; }

  // Devuelve la acción mejor identificada (la palabra más larga gana: «nueva cita» antes que «cita»).
  function detect(text) {
    var t = norm(text), best = null, bestLen = 0;
    ACTIONS.forEach(function (a) {
      a.words.forEach(function (w) {
        if (has(t, w) && w.length > bestLen) { best = a; bestLen = w.length; }
      });
    });
    return best;
  }

  // Lo que queda de la frase sin verbos ni palabras de la acción es el nombre del paciente.
  function patientQuery(text, action) {
    var t = ' ' + norm(text) + ' ';
    var drop = ACTIONS.reduce(function (all, a) { return all.concat(a.words); }, []).sort(function (a, b) { return b.length - a.length; });
    drop.forEach(function (w) { t = t.split(' ' + w + ' ').join('  '); });
    var out = t.split(' ').filter(function (w) { return w && FILLER.indexOf(w) === -1; });
    return out.join(' ');
  }

  function parse(text) {
    var action = detect(text);
    return { action: action ? action.id : null, query: patientQuery(text, action) };
  }

  function fullName(p) { return ((p.nombre || '') + ' ' + (p.apellido || '')).trim(); }

  // Todas las palabras dichas deben estar en el nombre (en cualquier orden). Primero coincidencias exactas del nombre completo.
  function matchPatients(list, query) {
    var q = norm(query).split(' ').filter(Boolean);
    if (!q.length) return [];
    var rows = (list || []).map(function (p) { return { p: p, n: norm(fullName(p)) }; }).filter(function (r) {
      var words = r.n.split(' ');
      return q.every(function (w) { return words.some(function (x) { return x.indexOf(w) === 0; }); });
    });
    var exact = rows.filter(function (r) { return r.n === q.join(' '); });
    return (exact.length ? exact : rows).map(function (r) { return r.p; });
  }

  // Qué suele seguir después de abrir cada pantalla: MILA lo ofrece como botones, nunca lo hace sola.
  var NEXT = { diagnosis: ['plan', 'files', 'note'], plan: ['quote', 'diagnosis'], quote: ['billing', 'plan'], billing: ['quote', 'patient'], files: ['diagnosis'], history: ['diagnosis'], note: ['billing'], patient: ['diagnosis', 'plan', 'quote', 'billing'] };
  function nextFor(id) { return (NEXT[id] || []).map(actionById).filter(Boolean); }

  function actionById(id) { return ACTIONS.filter(function (a) { return a.id === id; })[0] || null; }

  return { ACTIONS: ACTIONS, norm: norm, parse: parse, detect: detect, matchPatients: matchPatients, fullName: fullName, actionById: actionById, nextFor: nextFor };
});
