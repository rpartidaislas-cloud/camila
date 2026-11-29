/* SMYL · Impresión diagnóstica: borrador a partir de los hallazgos confirmados del odontograma.
 * Módulo puro (sin DOM ni red). No inventa nada: solo ordena lo que el profesional ya confirmó pieza por pieza;
 * el texto es un punto de partida que él edita. Se guarda como «Valoración del profesional» del plan (un solo dato). */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SmylDiagnosisImpression = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var MAX = 8000;

  function toothOrder(a, b) { return Number(a) - Number(b); }
  function teethWith(snapshot, test) {
    return Object.keys((snapshot && snapshot.teeth) || {}).filter(function (t) { return test(snapshot.teeth[t] || {}); }).sort(toothOrder);
  }
  function list(items) { return items.join(', '); }
  function plural(n, one, many) { return n === 1 ? one : many; }

  /* → texto del borrador, o '' si todavía no hay nada confirmado. */
  function draft(snapshot) {
    var lines = [];
    var manual = teethWith(snapshot, function (t) { return Array.isArray(t.findingLabels) && t.findingLabels.some(Boolean); });
    manual.forEach(function (tooth) {
      var labels = snapshot.teeth[tooth].findingLabels.filter(Boolean);
      lines.push('• Pieza ' + tooth + ': ' + labels.join('; ') + '.');
    });
    var rx = teethWith(snapshot, function (t) { return Number(t.radiograph) > 0; });
    if (rx.length) lines.push('Radiografías: hallazgos confirmados en ' + plural(rx.length, 'la pieza ', 'las piezas ') + list(rx) + '.');
    var photo = teethWith(snapshot, function (t) { return Number(t.photo) > 0; });
    if (photo.length) lines.push('Fotografías: hallazgos confirmados en ' + plural(photo.length, 'la pieza ', 'las piezas ') + list(photo) + '.');
    var perio = teethWith(snapshot, function (t) { return Number(t.periodontalSites) > 0; });
    if (perio.length) lines.push('Periodoncia: mediciones registradas en ' + plural(perio.length, 'la pieza ', 'las piezas ') + list(perio) + '.');
    if (!lines.length) return '';
    return ('Hallazgos confirmados:\n' + lines.join('\n')).slice(0, MAX);
  }

  /* Borrador con lo registrado desde que se abrió la consulta. events: los de smyl_dental_findings_between; opts.label(event) da el texto de
   * pieza/superficie/condición (el modelo dental); opts.since es la fecha de apertura ya escrita («29 nov»). Solo ordena lo que el profesional ya
   * registró: lo nuevo, lo que pasó a seguimiento o se resolvió y lo que corrigió algo anterior. → '' si no hay nada. */
  function draftVisit(events, opts) {
    var list = (Array.isArray(events) ? events : []).filter(function (e) { return e && e.tooth; });
    if (!list.length) return '';
    var label = (opts && opts.label) || function (e) { return 'Pieza ' + e.tooth + ' · ' + (e.condition || ''); };
    var sorted = list.slice().sort(function (a, b) { return toothOrder(a.tooth, b.tooth); });
    var lines = sorted.map(function (e) {
      var notes = [];
      if (e.state === 'resolved') notes.push('resuelto');
      else if (e.state === 'following') notes.push('en seguimiento');
      if (e.replaces && e.replaces.condition) notes.push('corrige: ' + e.replaces.condition + (e.replaces.state === 'resolved' ? ' (resuelto)' : ''));
      return '• ' + label(e) + (notes.length ? ' (' + notes.join('; ') + ')' : '') + '.';
    });
    var since = opts && opts.since ? ' desde el ' + opts.since + ' (día en que se abrió esta consulta)' : ' en esta consulta';
    return ('Hallazgos registrados' + since + ':\n' + lines.join('\n')).slice(0, MAX);
  }

  /* Si ya hay texto, el borrador se agrega al final (una sola vez); nunca reemplaza lo escrito. */
  function merge(current, drafted) {
    var text = String(current || '').trim(), add = String(drafted || '').trim();
    if (!add) return String(current || '');
    if (!text) return add.slice(0, MAX);
    if (text.indexOf(add) !== -1) return String(current);
    return (text + '\n\n' + add).slice(0, MAX);
  }

  function isWritten(text) { return String(text || '').trim().length > 0; }

  return Object.freeze({ MAX: MAX, draft: draft, draftVisit: draftVisit, merge: merge, isWritten: isWritten });
});
