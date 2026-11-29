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
    { id: 'interview', label: 'Entrevista de historia clínica', needsPatient: true, words: ['entrevista', 'entrevistar', 'entrevista de historia', 'historia con mila', 'interrogatorio'] },
    { id: 'periodontal', label: 'Periodontograma', needsPatient: true, words: ['periodontograma', 'periodontal', 'sondaje', 'sondeo periodontal'] },
    { id: 'guided_photos', label: 'Fotos guiadas', needsPatient: true, words: ['fotos guiadas', 'serie fotografica', 'serie intraoral', 'fotografias guiadas', 'tomar fotos'] },
    { id: 'radiograph', label: 'Subir radiografía', needsPatient: true, words: ['subir radiografia', 'cargar radiografia', 'nueva radiografia', 'radiografia nueva', 'agregar radiografia'] },
    { id: 'impression', label: 'Conclusión clínica', needsPatient: true, words: ['dictar conclusion', 'dictar impresion', 'conclusion clinica', 'impresion diagnostica', 'conclusion', 'impresion'] },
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
  var NEXT = { diagnosis: ['plan', 'radiograph', 'periodontal', 'note'], impression: ['plan', 'note'], plan: ['quote', 'diagnosis'], quote: ['billing', 'plan'], billing: ['quote', 'patient'], files: ['diagnosis'], history: ['diagnosis'], note: ['billing'], patient: ['diagnosis', 'plan', 'quote', 'billing'] };
  function nextFor(id) { return (NEXT[id] || []).map(actionById).filter(Boolean); }

  // Cita por voz: con las opciones reales de la clínica decide qué falta preguntar. Nunca inventa: si hay duda, devuelve opciones.
  function pickAppointment(options, draft) {
    var o = options || {}, d = draft || {};
    var services = o.services || [], branches = o.branches || [], pros = o.professionals || [], links = o.professional_branches || [];
    function name(s) { return s.patient_name || s.name; }
    var service = null;
    if (d.serviceId) service = services.filter(function (s) { return s.id === d.serviceId; })[0] || null;
    else if (norm(d.service_query)) {
      var q = norm(d.service_query).split(' ');
      var hits = services.filter(function (s) { var n = norm(name(s) + ' ' + s.name); return q.every(function (w) { return n.indexOf(w) !== -1; }); });
      if (hits.length === 1) service = hits[0]; else if (hits.length > 1) return { missing: 'service', choices: hits.slice(0, 6).map(function (s) { return { id: s.id, label: name(s) }; }) };
    }
    if (!service) return { missing: 'service', choices: services.slice(0, 6).map(function (s) { return { id: s.id, label: name(s) }; }) };
    var branch = null;
    if (d.branchId) branch = branches.filter(function (b) { return b.id === d.branchId; })[0] || null;
    else if (branches.length === 1) branch = branches[0];
    else { var def = branches.filter(function (b) { return b.is_default; }); if (def.length === 1) branch = def[0]; }
    if (!branch) return { missing: 'branch', service: service, choices: branches.slice(0, 6).map(function (b) { return { id: b.id, label: b.name }; }) };
    var here = pros.filter(function (p) { return links.some(function (l) { return l.professional_id === p.id && l.branch_id === branch.id; }); });
    var pro = null;
    if (d.professionalId) pro = here.filter(function (p) { return p.id === d.professionalId; })[0] || null;
    else if (here.length === 1) pro = here[0];
    if (!pro) return { missing: here.length ? 'professional' : 'none_available', service: service, branch: branch, choices: here.slice(0, 6).map(function (p) { return { id: p.id, label: p.display_name }; }) };
    return { missing: null, service: service, branch: branch, professional: pro };
  }

  // Palabra de activación: «Mila, abre diagnóstico» → {woke:true, rest:'abre diagnóstico'}; «Mila» sola → rest vacío.
  function stripWake(text) {
    var m = /^\s*(?:oye\s+|hey\s+|ok\s+)?mila\b[\s,.:;¡!¿?-]*/i.exec(String(text || ''));
    return m ? { woke: true, rest: String(text).slice(m[0].length).trim() } : { woke: false, rest: String(text || '').trim() };
  }

  function actionById(id) { return ACTIONS.filter(function (a) { return a.id === id; })[0] || null; }

  return { ACTIONS: ACTIONS, norm: norm, parse: parse, detect: detect, matchPatients: matchPatients, fullName: fullName, actionById: actionById, nextFor: nextFor, pickAppointment: pickAppointment, stripWake: stripWake };
});
