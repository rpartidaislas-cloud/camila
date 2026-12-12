/* SMYL · Plantillas de «Consulta por procedimiento».
 * Lógica pura (sin DOM, se prueba en Node): qué se pregunta en cada procedimiento, cómo se redacta la nota clínica con lo que el
 * dentista tocó y qué falta para guardar. La lista de la consulta (smyl-protocol-checklist.js) solo la dibuja.
 *
 * IMPORTANTE: estas plantillas son una PROPUESTA de diseño. Los campos, las opciones y las frases NO están validados por el
 * responsable clínico (queda pendiente la matriz docs/MATRIZ_CLINICA_PROCEDIMIENTOS.html). No afirman cumplimiento de ninguna NOM.
 * La redacción solo repite lo que el dentista marcó: lo que no se llenó se omite, nunca se inventa. Las reglas duras de seguridad
 * (alergias, sitio confirmado, consentimiento y presión en cirugía) siguen en SmylProcedureSafety y las valida el servidor;
 * `missing` es solo un aviso para el doctor. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SmylConsultaPlantillas = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MAX_TEXT = 1000, MAX_FIELD = 300;
  // Zonas para «Por cuadrante» (las mismas de SmylProcedureSafety.AREAS, sin «Boca completa»).
  var SCOPE_DEFAULT = 'Boca completa';
  var SCOPES = ['Cuadrante superior derecho', 'Cuadrante superior izquierdo', 'Cuadrante inferior derecho', 'Cuadrante inferior izquierdo', 'Arcada superior', 'Arcada inferior'];
  var SURFACES = ['M', 'O', 'D', 'V', 'L/P'];
  var ORDER = ['limpieza', 'resina', 'extraccion', 'endodoncia', 'otro'];

  function one(key, label, options) { return { key: key, label: label, type: 'one', options: options }; }
  function many(key, label, options) { return { key: key, label: label, type: 'many', options: options }; }
  function text(key, label) { return { key: key, label: label, type: 'text', options: [] }; }

  var PROCEDURES = {
    limpieza: { id: 'limpieza', label: 'Limpieza', site: 'scope', anesthesia: 'optional', fields: [
      one('placa', 'Placa', ['Escasa', 'Moderada', 'Abundante']),
      one('sarro', 'Sarro', ['No', 'Supragingival', 'Subgingival']),
      one('sangrado', 'Sangrado al sondeo', ['No', 'Localizado', 'Generalizado']),
      one('encias', 'Encías', ['Sanas', 'Inflamadas', 'Retracción']),
      many('hizo', 'Qué se hizo', ['Ultrasonido', 'Pulido', 'Flúor', 'Selladores', 'Instrucción de higiene'])
    ] },
    resina: { id: 'resina', label: 'Resina', site: 'teeth_surfaces', anesthesia: 'expected', fields: [
      one('aislamiento', 'Aislamiento', ['Absoluto', 'Relativo']),
      one('profundidad', 'Profundidad', ['Superficial', 'Media', 'Profunda']),
      one('proteccion', 'Protección pulpar', ['No', 'Ionómero', 'Hidróxido de calcio']),
      one('color', 'Color', ['A1', 'A2', 'A3', 'A3.5', 'Otro']),
      one('oclusion', 'Oclusión', ['Ajustada y pulida', 'Pendiente'])
    ] },
    extraccion: { id: 'extraccion', label: 'Extracción', site: 'teeth', anesthesia: 'expected', fields: [
      one('tipo', 'Tipo', ['Simple', 'Quirúrgica']),
      one('hemostasia', 'Hemostasia', ['Gasa y presión', 'Sutura', 'Hemostático local']),
      one('complicaciones', 'Complicaciones', ['Ninguna', 'Otra']),
      one('indicaciones', 'Indicaciones postoperatorias entregadas', ['Sí', 'No'])
    ] },
    endodoncia: { id: 'endodoncia', label: 'Endodoncia', site: 'teeth', anesthesia: 'expected', fields: [
      one('etapa', 'Etapa', ['Acceso y conductometría', 'Instrumentación', 'Obturación', 'Completa en una cita']),
      one('conductos', 'Conductos', ['1', '2', '3', '4']),
      text('longitudes', 'Longitudes de trabajo'),
      many('irrigacion', 'Irrigación', ['Hipoclorito', 'Clorhexidina', 'EDTA']),
      one('medicacion', 'Medicación intraconducto', ['No', 'Hidróxido de calcio']),
      one('provisional', 'Obturación provisional', ['Sí', 'No'])
    ] },
    otro: { id: 'otro', label: 'Otro', site: 'optional', anesthesia: 'expected', fields: [text('que', 'Qué se hizo')] }
  };
  ORDER.forEach(function (id) { PROCEDURES[id].fields.forEach(function (f) { f.max = f.type === 'text' ? (f.key === 'que' ? MAX_TEXT : 120) : 0; }); });

  function str(v) { return String(v == null ? '' : v); }
  function plain(t) { return str(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
  // Texto largo (qué se hizo, observaciones): se conservan los saltos de línea que escribió el doctor.
  function block(v, max) { return str(v).trim().slice(0, max || MAX_TEXT); }
  function trim(v, max) { return str(v).replace(/\s+/g, ' ').trim().slice(0, max || MAX_FIELD); }

  /* ---------- Qué procedimiento es ---------- */
  // El orden importa: «limpieza de conductos» es endodoncia.
  var KEYWORDS = [
    ['endodoncia', /endodoncia|conducto/],
    ['extraccion', /extraccion|exodoncia/],
    ['limpieza', /limpieza|profilaxis|detartraje|tartrectomia|fluor|barniz|sellador/],
    ['resina', /resina|restauracion/]
  ];
  function guessProcedure(serviceName) {
    var n = plain(serviceName);
    for (var i = 0; i < KEYWORDS.length; i++) if (KEYWORDS[i][1].test(n)) return KEYWORDS[i][0];
    return 'otro';
  }
  // Plantilla de un servicio del catálogo: la que el servicio declara (consulta_tipo) y, si no declara ninguna
  // («Automático»), la que sale del nombre. Un valor desconocido se ignora.
  function procedureFor(service) {
    var s = service || {}, t = str(s.consulta_tipo);
    if (t && Object.prototype.hasOwnProperty.call(PROCEDURES, t)) return t;
    return guessProcedure(s.name);
  }

  /* ---------- Redacción: la nota es una oración con espacios ---------- */
  // Minúscula inicial, salvo siglas (EDTA) y códigos (A2).
  function low(s) { s = str(s); return /^[A-ZÁÉÍÓÚÑ]{2,}|^[A-Z]\d/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1); }
  function cap(s) { s = str(s); return s.charAt(0).toUpperCase() + s.slice(1); }
  function list(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' y ' + a[a.length - 1]; }
  function stop(s) { s = str(s).trim(); return /[.!?]$/.test(s) ? s : s + '.'; }
  function optionOf(f, v) { v = str(v); return f.options.indexOf(v) >= 0 ? v : ''; }
  // Valores tal como se guardan: «one» = una opción de la lista, «many» = arreglo de opciones, «text» = texto corto. Lo demás se ignora.
  function clean(procId, values) {
    var p = PROCEDURES[procId], v = values && typeof values === 'object' ? values : {}, out = {};
    if (!p) return out;
    p.fields.forEach(function (f) {
      if (f.type === 'one') { var o = optionOf(f, v[f.key]); if (o) out[f.key] = o; }
      else if (f.type === 'many') { var arr = Array.isArray(v[f.key]) ? v[f.key] : []; var ks = f.options.filter(function (o) { return arr.indexOf(o) >= 0; }); if (ks.length) out[f.key] = ks; }
      else { var t = f.key === 'que' ? block(v[f.key], MAX_TEXT) : trim(v[f.key], f.max); if (t) out[f.key] = t; }
    });
    return out;
  }
  // «Lo de siempre» de anestesia por servicio: clave reservada `_anestesia` dentro de consulta_defaults. NO es un campo de plantilla:
  // `clean` la descarta, así que nunca se mezcla con los valores de la nota. `ps` = SmylProcedureSafety (anestésicos y tope de cartuchos).
  // Devuelve {none:true} | {agent, carts, technique} | null (clave ausente o inválida: se ignora, nunca se corrige a la fuerza).
  var ANES_KEY = '_anestesia';
  function cleanAnesthesia(raw, ps) {
    var x = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw[ANES_KEY] : null;
    if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
    if (x.none === true) return { none: true };
    var list = ps && ps.ANESTHETICS ? ps.ANESTHETICS : [], max = ps && ps.MAX_CARTRIDGES ? ps.MAX_CARTRIDGES : 12;
    if (typeof x.agent !== 'string' || !list.some(function (a) { return a.id === x.agent; })) return null;
    var n = x.carts; if (typeof n !== 'number' || n % 1 !== 0 || n < 1 || n > max) return null;
    var t = typeof x.technique === 'string' && TECHNIQUES.indexOf(x.technique) >= 0 ? x.technique : '';
    return { agent: x.agent, carts: n, technique: t };
  }
  function hasContent(procId, values, observaciones) {
    return Object.keys(clean(procId, values)).length > 0 || !!block(observaciones, MAX_TEXT);
  }

  /* La oración de cada plantilla. Un espacio en blanco es un campo de FIELDS (`{ field: clave }`) o uno especial (`{ special: nombre }`);
     `{ word: 'pieza' }` concuerda en número con lo elegido. Una oración se compone de «cláusulas» (`pre` = cómo se une a la anterior).
     Al guardar, una cláusula cuyos espacios (todos) quedaron vacíos se OMITE: nunca se inventa ni se deja un hueco. */
  function fld(key) { return { field: key }; }
  function sp(name) { return { special: name }; }
  function wd(name) { return { word: name }; }
  function cl(pre) { return { pre: pre, parts: Array.prototype.slice.call(arguments, 1) }; }
  function sent(end) { return { end: end, clauses: Array.prototype.slice.call(arguments, 1) }; }
  function para(heading) { return { heading: heading, sentences: Array.prototype.slice.call(arguments, 1) }; }
  var ANES = { anesthesia: true };
  var instr = sent('.', cl('', 'Se dio instrucción de higiene')); instr.when = 'instruccion';
  PROCEDURES.limpieza.sentence = [
    para(true, sent('.', cl('', 'Profilaxis · ', sp('scope')))),
    para(false, sent('.', cl('', 'Placa ', fld('placa')), cl(', ', 'sarro ', fld('sarro')), cl(', ', 'sangrado al sondeo ', fld('sangrado'))), sent('.', cl('', 'Encías ', fld('encias')))),
    para(false, sent('.', cl('', 'Se realizó ', fld('hizo'))), instr),
    ANES
  ];
  PROCEDURES.resina.sentence = [
    para(true, sent('.', cl('', 'Restauración con resina'), cl(' · ', wd('pieza'), ' ', sp('teeth')), cl(' ', 'caras ', sp('surfaces')))),
    ANES,
    para(false, sent('.', cl('', 'Aislamiento ', fld('aislamiento'))), sent('.', cl('', 'Profundidad ', fld('profundidad')), cl(', ', 'protección pulpar ', fld('proteccion'))), sent('.', cl('', 'Color ', fld('color'))), sent('.', cl('', 'Oclusión ', fld('oclusion'))))
  ];
  PROCEDURES.extraccion.sentence = [
    para(true, sent('.', cl('', 'Extracción ', fld('tipo')), cl(' · ', wd('pieza'), ' ', sp('teeth')))),
    ANES,
    para(false, sent('.', cl('', 'Hemostasia ', fld('hemostasia'))), sent('.', cl('', 'Complicaciones ', fld('complicaciones'))), sent('.', cl('', 'Indicaciones postoperatorias ', fld('indicaciones'))))
  ];
  PROCEDURES.endodoncia.sentence = [
    para(true, sent('.', cl('', 'Endodoncia'), cl(' · ', wd('pieza'), ' ', sp('teeth')))),
    ANES,
    para(false, sent('.', cl('', 'Etapa ', fld('etapa'))), sent('.', cl('', 'Conductos ', fld('conductos'))), sent('.', cl('', 'Longitudes de trabajo ', fld('longitudes')))),
    para(false, sent('.', cl('', 'Irrigación con ', fld('irrigacion'))), sent('.', cl('', 'Medicación intraconducto ', fld('medicacion'))), sent('.', cl('', 'Obturación provisional ', fld('provisional'))))
  ];
  PROCEDURES.otro.sentence = [
    para(false, sent('.', cl('', fld('que')))),
    para(false, sent('.', cl('', 'Pieza o zona: ', sp('site')))),
    ANES
  ];
  // Cómo se lee cada opción dentro de la oración (lo que no está aquí se lee en minúscula tal cual).
  var SHOW = {
    sarro: { No: 'ausente' }, sangrado: { No: 'ausente' }, encias: { 'Retracción': 'con retracción' }, proteccion: { No: 'ninguna' },
    complicaciones: { Otra: 'otra (ver comentario)' }, indicaciones: { 'Sí': 'entregadas', No: 'no entregadas' }, medicacion: { No: 'ninguna' }, provisional: { 'Sí': 'colocada', No: 'no colocada' }
  };
  var TECHNIQUES = ['Infiltrativa', 'Troncular', 'Intraligamentaria'];
  // Qué espacios son obligatorios para firmar (el resto, vacío, solo se omite de la nota).
  PROCEDURES.extraccion.fields[0].required = true; PROCEDURES.otro.fields[0].required = true;

  function fieldOf(procId, key) { return PROCEDURES[procId].fields.filter(function (f) { return f.key === key; })[0] || null; }
  function isSite(p) { return p.site === 'teeth' || p.site === 'teeth_surfaces'; }
  /* model: { values, teeth: ['36'], area: 'Boca completa' | zona de «Otro», surfaces: ['O','D'], comment: texto,
              anesthesia: { agent: id|'', label: 'Articaína 4%', none, carts, technique }, anesShown, commentShown }.
     Devuelve los párrafos con sus espacios: { heading, sentences: [{ end, when?, clauses: [{ pre, parts: [texto | espacio] }] }] }. Un espacio:
     { type:'blank', id, kind, label, text (cómo se lee), filled, required, options?, field? }. */
  function blankOf(procId, part, m, v) {
    var p = PROCEDURES[procId], b, f, a = m.anesthesia || {}, teeth = Array.isArray(m.teeth) ? m.teeth : [], area = trim(m.area, 80);
    if (part.field) {
      f = fieldOf(procId, part.field); var val = v[f.key], text = '';
      if (f.type === 'one') text = val ? (SHOW[f.key] && SHOW[f.key][val]) || low(val) : '';
      else if (f.type === 'many') text = val ? list(val.filter(function (x) { return !(f.key === 'hizo' && x === 'Instrucción de higiene'); }).map(low)) : '';
      else text = val || '';
      return { type: 'blank', id: f.key, kind: f.type, label: f.label, text: text, filled: !!text, required: !!f.required, field: f.key };
    }
    switch (part.special) {
      case 'scope': return { type: 'blank', id: 'scope', kind: 'scope', label: 'Zona', text: low(area || SCOPE_DEFAULT), filled: true, required: false };
      case 'teeth': return { type: 'blank', id: 'teeth', kind: 'teeth', label: 'Pieza', text: list(teeth), filled: teeth.length > 0, required: isSite(p) };
      case 'surfaces': { var sf = SURFACES.filter(function (k) { return (m.surfaces || []).indexOf(k) >= 0; }); return { type: 'blank', id: 'surfaces', kind: 'surfaces', label: 'Caras tratadas', text: sf.join('-'), filled: !!sf.length, required: true }; }
      case 'site': { var st = teeth.length ? list(teeth) : area ? low(area) : ''; return { type: 'blank', id: 'site', kind: 'site', label: 'Pieza o zona', text: st, filled: !!st, required: false }; }
      case 'agent': return { type: 'blank', id: 'agent', kind: 'agent', label: 'Anestesia', text: a.none ? 'Sin anestesia' : a.agent ? low(a.label || a.agent) : '', filled: !!(a.none || a.agent), required: p.anesthesia === 'expected' };
      case 'carts': return { type: 'blank', id: 'carts', kind: 'carts', label: 'Cartuchos', text: a.carts >= 1 ? String(a.carts) : '', filled: a.carts >= 1, required: true };
      case 'technique': return { type: 'blank', id: 'technique', kind: 'technique', label: 'Técnica de anestesia', text: a.technique ? low(a.technique) : '', filled: !!a.technique, required: false, options: TECHNIQUES };
      case 'comment': { var c = block(m.comment, MAX_TEXT); return { type: 'blank', id: 'comment', kind: 'comment', label: 'Comentario', text: c ? stop(c) : '', filled: !!c, required: false }; }
    }
    return null;
  }
  function anesParagraph(procId, m) {
    var a = m.anesthesia || {}, mk = function (name) { return blankOf(procId, sp(name), m, {}); };
    var sentenceObj;
    if (a.none) sentenceObj = { end: '.', clauses: [{ pre: '', parts: [mk('agent')] }] };
    else {
      var cs = [{ pre: '', parts: ['Anestesia ', mk('agent')] }];
      if (a.agent) { cs.push({ pre: ' × ', parts: [mk('carts'), ' ', a.carts === 1 ? 'cartucho' : 'cartuchos'] }); cs.push({ pre: ', ', parts: ['técnica ', mk('technique')] }); }
      sentenceObj = { end: '.', clauses: cs };
    }
    sentenceObj.tail = viewEnd(sentenceObj);
    return { heading: false, anesthesia: true, sentences: [sentenceObj] };
  }
  function sentenceParts(procId, model) {
    var p = PROCEDURES[procId], m = model && typeof model === 'object' ? model : {}; if (!p) return [];
    var v = clean(procId, m.values), out = [], teeth = Array.isArray(m.teeth) ? m.teeth : [];
    function resolve(part) {
      if (typeof part === 'string') return part;
      if (part.word === 'pieza') return teeth.length > 1 ? 'piezas' : 'pieza';
      return blankOf(procId, part, m, v);
    }
    p.sentence.forEach(function (pg) {
      if (pg === ANES) { if (m.anesShown !== false && (p.anesthesia === 'expected' || m.anesShown)) out.push(anesParagraph(procId, m)); return; }
      var sentences = [];
      pg.sentences.forEach(function (s) {
        if (s.when === 'instruccion' && (v.hizo || []).indexOf('Instrucción de higiene') < 0) return;
        var made = { end: s.end, clauses: s.clauses.map(function (c) { return { pre: c.pre, parts: c.parts.map(resolve) }; }) };
        made.tail = viewEnd(made); sentences.push(made);
      });
      if (sentences.length) out.push({ heading: !!pg.heading, sentences: sentences });
    });
    if (m.commentShown && procId !== 'otro') out.push({ heading: false, comment: true, sentences: [{ end: '', clauses: [{ pre: '', parts: ['Observaciones: ', blankOf(procId, sp('comment'), m, v)] }] }] });
    return out;
  }
  function clauseBlanks(c) { return c.parts.filter(function (x) { return typeof x === 'object'; }); }
  function clauseKept(c) { var bs = clauseBlanks(c); return !bs.length || bs.some(function (b) { return b.filled; }); }
  function clauseText(c) { return c.parts.map(function (x) { return typeof x === 'string' ? x : x.text; }).join(''); }
  function sentenceString(s) {
    var kept = s.clauses.filter(clauseKept); if (!kept.length) return '';
    var t = kept.map(function (c, i) { return (i ? c.pre : '') + clauseText(c); }).join('');
    return cap(t) + endOf(t, s.end);
  }
  // El punto final solo si el texto no termina ya en puntuación (lo que escribe el doctor puede traer su propio punto).
  function endOf(t, end) { return /[.!?]$/.test(str(t).trim()) ? '' : end; }
  // Lo que se lee de una oración completa en pantalla (todas las cláusulas, con sus espacios vacíos): para el punto final.
  function viewEnd(s) { return endOf(s.clauses.map(function (c, i) { return (i ? c.pre : '') + clauseText(c); }).join(''), s.end); }
  /* El texto de la nota que se guarda: el mismo que se lee en pantalla, sin los espacios opcionales que quedaron vacíos. A la nota guardada la tarjeta le agrega las líneas «Servicios», «Materiales» e «Indicaciones» que se ven en «Cierre». */
  function sentenceText(procId, model) {
    var out = [];
    sentenceParts(procId, model).forEach(function (pg) { pg.sentences.forEach(function (s) { var t = sentenceString(s); if (t) out.push(t); }); });
    return out.join(' ');
  }
  /* Qué falta para firmar (solo los espacios obligatorios y el mínimo de contenido). Las confirmaciones de paciente, sitio y alergias se piden al firmar. */
  function blanksMissing(procId, model) {
    var p = PROCEDURES[procId], m = model && typeof model === 'object' ? model : {}, out = []; if (!p) return out;
    var v = clean(procId, m.values), a = m.anesthesia || {}, teeth = Array.isArray(m.teeth) ? m.teeth : [], obs = block(m.comment, MAX_TEXT);
    if (isSite(p)) { if (!teeth.length) out.push('la pieza'); if (p.site === 'teeth_surfaces' && teeth.length && !(m.surfaces || []).length) out.push('las caras tratadas'); }
    if (procId === 'otro' && !v.que) out.push('qué se hizo');
    if (procId === 'extraccion' && !v.tipo) out.push('el tipo de extracción');
    if (a.carts >= 1 && !a.agent && !a.none) out.push('el anestésico');
    var decided = !!a.none || !!(a.agent && a.carts >= 1);
    if (p.anesthesia === 'expected' && !decided) out.push('la anestesia (o «Sin anestesia»)');
    else if (a.agent && !(a.carts >= 1)) out.push('los cartuchos de anestesia');
    if (procId !== 'otro' && !hasContent(procId, v, obs)) out.push('algún dato de la nota (o un comentario)');
    if (procId === 'extraccion' && v.complicaciones === 'Otra' && !obs) out.push('describir la complicación en el comentario');
    return out;
  }

  return { PROCEDURES: PROCEDURES, ORDER: ORDER, SCOPES: SCOPES, SCOPE_DEFAULT: SCOPE_DEFAULT, SURFACES: SURFACES, TECHNIQUES: TECHNIQUES, MAX_TEXT: MAX_TEXT,
    guessProcedure: guessProcedure, procedureFor: procedureFor, sentenceParts: sentenceParts, sentenceText: sentenceText, blanksMissing: blanksMissing, hasContent: hasContent, clean: clean, ANES_KEY: ANES_KEY, cleanAnesthesia: cleanAnesthesia };
});
