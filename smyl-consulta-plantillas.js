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
    ['limpieza', /limpieza|profilaxis|detartraje|tartrectomia/],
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

  /* ---------- Redacción ---------- */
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
  function hasContent(procId, values, observaciones) {
    return Object.keys(clean(procId, values)).length > 0 || !!block(observaciones, MAX_TEXT);
  }

  /* Piezas y zona en palabras: «pieza 36», «piezas 36 y 37», «boca completa». */
  function siteLabel(procId, o) {
    var p = PROCEDURES[procId], x = o || {}, teeth = (Array.isArray(x.teeth) ? x.teeth : []).map(str).filter(Boolean);
    if (!p || p.site === 'optional') return { site: '', surfaces: '' };
    if (p.site === 'scope') return { site: x.scope === '' ? '' : low(x.scope || SCOPE_DEFAULT), surfaces: '' };
    var s = teeth.length ? (teeth.length === 1 ? 'pieza ' : 'piezas ') + list(teeth) : '';
    var surf = p.site === 'teeth_surfaces' && teeth.length ? SURFACES.filter(function (k) { return (x.surfaces || []).indexOf(k) >= 0; }).join('-') : '';
    return { site: s, surfaces: surf };
  }

  // Frases por procedimiento. Reciben los valores ya limpios; devuelven oraciones sueltas (sin inventar nada).
  function headerOf(procId, v, c) {
    var site = trim(c.site, 80), surf = Array.isArray(c.surfaces) ? c.surfaces.join('-') : trim(c.surfaces, 20);
    if (procId === 'limpieza') return 'Profilaxis' + (site ? ', ' + site : '') + '.';
    if (procId === 'resina') return 'Restauración con resina' + (site ? ', ' + site : '') + (surf ? ', caras ' + surf : '') + '.';
    if (procId === 'extraccion') return 'Extracción' + (v.tipo ? ' ' + low(v.tipo) : '') + (site ? ', ' + site : '') + '.';
    if (procId === 'endodoncia') return 'Endodoncia' + (site ? ', ' + site : '') + '.';
    return '';
  }
  function bodyOf(procId, v) {
    var out = [], a;
    if (procId === 'limpieza') {
      a = [];
      if (v.placa) a.push('placa ' + low(v.placa));
      if (v.sarro) a.push(v.sarro === 'No' ? 'sin sarro' : 'sarro ' + low(v.sarro));
      if (v.sangrado) a.push(v.sangrado === 'No' ? 'sin sangrado al sondeo' : 'sangrado al sondeo ' + low(v.sangrado));
      if (a.length) out.push(cap(a.join(', ')) + '.');
      if (v.encias) out.push('Encías ' + low(v.encias) + '.');
      var did = (v.hizo || []).filter(function (x) { return x !== 'Instrucción de higiene'; });
      if (did.length) out.push('Se realizó ' + list(did.map(low)) + '.');
      if ((v.hizo || []).indexOf('Instrucción de higiene') >= 0) out.push('Se dio instrucción de higiene.');
    } else if (procId === 'resina') {
      if (v.aislamiento) out.push('Aislamiento ' + low(v.aislamiento) + '.');
      a = [];
      if (v.profundidad) a.push('cavidad de profundidad ' + low(v.profundidad));
      if (v.proteccion) a.push(v.proteccion === 'No' ? 'sin protección pulpar' : 'protección pulpar con ' + low(v.proteccion));
      if (a.length) out.push(cap(a.join(', ')) + '.');
      if (v.color) out.push(v.color === 'Otro' ? 'Color de resina: otro.' : 'Resina color ' + v.color + '.');
      if (v.oclusion) out.push('Oclusión ' + low(v.oclusion) + '.');
    } else if (procId === 'extraccion') {
      if (v.hemostasia) out.push('Hemostasia con ' + low(v.hemostasia) + '.');
      if (v.complicaciones) out.push(v.complicaciones === 'Ninguna' ? 'Sin complicaciones.' : 'Se presentó una complicación (ver observaciones).');
      if (v.indicaciones) out.push(v.indicaciones === 'Sí' ? 'Se entregaron indicaciones postoperatorias.' : 'No se entregaron indicaciones postoperatorias.');
    } else if (procId === 'endodoncia') {
      if (v.etapa) out.push('Etapa: ' + low(v.etapa) + '.');
      if (v.conductos) out.push('Conductos: ' + v.conductos + '.');
      if (v.longitudes) out.push('Longitudes de trabajo: ' + stop(v.longitudes));
      if (v.irrigacion) out.push('Irrigación con ' + list(v.irrigacion.map(low)) + '.');
      if (v.medicacion) out.push(v.medicacion === 'No' ? 'Sin medicación intraconducto.' : 'Medicación intraconducto con ' + low(v.medicacion) + '.');
      if (v.provisional) out.push(v.provisional === 'Sí' ? 'Se colocó obturación provisional.' : 'Sin obturación provisional.');
    }
    return out;
  }
  /* Oraciones de la nota (la primera es el encabezado). common = { site, surfaces, anesthesiaText, observaciones }. */
  function noteParts(procId, values, common) {
    var p = PROCEDURES[procId], c = common && typeof common === 'object' ? common : {}, v = clean(procId, values), parts = [], obs = block(c.observaciones, MAX_TEXT);
    if (!p) return parts;
    if (procId === 'otro') {
      if (v.que) parts.push(v.que);
      if (obs) parts.push('Observaciones: ' + stop(obs));
      return parts;
    }
    var h = headerOf(procId, v, c); if (h) parts.push(h);
    var an = trim(c.anesthesiaText, 120);
    if (an) parts.push(/^sin anestesia/i.test(an) ? 'Sin anestesia.' : 'Anestesia: ' + stop(an));
    bodyOf(procId, v).forEach(function (s) { parts.push(s); });
    if (obs) parts.push('Observaciones: ' + stop(obs));
    return parts;
  }
  function noteText(procId, values, common) { return noteParts(procId, values, common).join(' '); }

  /* ---------- Qué falta para guardar (solo aviso) ---------- */
  function missing(procId, state) {
    var p = PROCEDURES[procId], st = state && typeof state === 'object' ? state : {}, out = [];
    if (!p) return out;
    var site = st.site || {}, pr = st.proc || {}, a = st.anesthesia || {}, tooth = trim(site.tooth, 80);
    if (p.site === 'scope') { if (!tooth) out.push('elegir la zona'); else if (!site.confirmed) out.push('confirmar la zona'); }
    else if (p.site === 'teeth' || p.site === 'teeth_surfaces') {
      if (!tooth) out.push('la pieza');
      else if (!site.confirmed) out.push('confirmar la pieza');
      if (p.site === 'teeth_surfaces' && tooth && !(Array.isArray(pr.surfaces) && pr.surfaces.length)) out.push('las caras tratadas');
    } else if (tooth && !site.confirmed) out.push('confirmar la pieza o zona');
    var obs = pr.values && pr.values.observaciones;
    if (!hasContent(procId, pr.values, obs)) out.push(procId === 'otro' ? 'qué se hizo' : 'qué se hizo (al menos un dato o una observación)');
    if (a.carts >= 1 && !a.agent && !a.none) out.push('el anestésico');
    var decided = !!a.none || !!(a.agent && a.carts >= 1);
    if (procId === 'extraccion' && pr.values && pr.values.complicaciones === 'Otra' && !block(obs, MAX_TEXT)) out.push('describir la complicación en observaciones');
    if (p.anesthesia === 'expected' && !decided) out.push('la anestesia (o «Sin anestesia»)');
    else if (p.anesthesia === 'optional' && a.agent && !(a.carts >= 1)) out.push('los cartuchos de anestesia');
    if (!(st.allergies && st.allergies.done)) out.push('revisar las alergias');
    return out;
  }

  return { PROCEDURES: PROCEDURES, ORDER: ORDER, SCOPES: SCOPES, SCOPE_DEFAULT: SCOPE_DEFAULT, SURFACES: SURFACES, MAX_TEXT: MAX_TEXT,
    guessProcedure: guessProcedure, procedureFor: procedureFor, noteText: noteText, noteParts: noteParts, missing: missing, hasContent: hasContent, clean: clean, siteLabel: siteLabel };
});
