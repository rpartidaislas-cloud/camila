/* SMYL · Evaluación por visita: qué consulta se está evaluando en el Diagnóstico y a cuál pertenece cada estudio.
 * Lógica pura (sin red) más un renderizador de DOM sin innerHTML. La usa el Diagnóstico (smyl-case-workspace.js) y la integración del
 * Centro de evidencia (smyl-evidence-center-integration.js). El selector solo sirve para CONSULTAR la evidencia de otra consulta:
 * el avance del Diagnóstico sigue midiéndose con la consulta abierta. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SmylVisitScope = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function plural(count, one, many) { return count + ' ' + (count === 1 ? one : many); }

  /* ¿Este estudio pertenece a esa consulta?
   * openId: consulta abierta (o ''); openLinks: Set de claves ligadas a la abierta; history: Map clave → [{encounterId}];
   * keys: claves del estudio (una por fuente). Sin encounterId, todo cuenta. */
  function belongs(input) {
    var id = input.encounterId;
    if (!id) return true;
    var keys = input.keys || [];
    if (input.openId && input.openId === id) return keys.some(function (key) { return input.openLinks && input.openLinks.has(key); });
    if (!input.history || typeof input.history.get !== 'function') return false;
    return keys.some(function (key) { return (input.history.get(key) || []).some(function (entry) { return entry.encounterId === id; }); });
  }

  /* Consultas con evidencia ligada: la abierta primero y luego las anteriores, la más reciente primero.
   * label(openedAt) pone el texto; countOf(encounterId) cuenta sus estudios. */
  function options(input) {
    var byId = new Map();
    if (input.open && input.open.id) byId.set(input.open.id, { id: input.open.id, openedAt: input.open.openedAt || '', open: true });
    if (input.history && typeof input.history.values === 'function') {
      Array.from(input.history.values()).forEach(function (list) {
        (list || []).forEach(function (entry) { if (!byId.has(entry.encounterId)) byId.set(entry.encounterId, { id: entry.encounterId, openedAt: entry.openedAt || '', open: false }); });
      });
    }
    return Array.from(byId.values()).map(function (o) {
      return { id: o.id, open: o.open, openedAt: o.openedAt, label: input.label(o.openedAt), count: input.countOf(o.id) };
    }).sort(function (a, b) { return a.open === b.open ? String(b.openedAt).localeCompare(String(a.openedAt)) : a.open ? -1 : 1; });
  }

  /* Texto del encabezado. scope: {label, linked} de la consulta abierta o null; viewing: opción anterior elegida o null. */
  function describe(scope, viewing) {
    if (viewing) {
      return { mode: 'past', kicker: 'CONSULTA ANTERIOR · SOLO PARA CONSULTAR', title: viewing.label,
        detail: plural(viewing.count, 'estudio ligado', 'estudios ligados') + ' a esa consulta se muestran abajo. El avance del Diagnóstico se sigue midiendo con la consulta de hoy.' };
    }
    if (scope) {
      return { mode: 'today', kicker: 'EVALUACIÓN DE ESTA VISITA', title: scope.label,
        detail: scope.linked ? plural(scope.linked, 'estudio ligado', 'estudios ligados') + ' a esta consulta. El avance del Diagnóstico se mide con ellos.'
          : 'Aún no hay estudios ligados a esta consulta: se considera el archivo del paciente.' };
    }
    return { mode: 'none', kicker: 'EVALUACIÓN DE ESTA VISITA', title: 'Sin consulta abierta',
      detail: 'La evaluación considera todo el archivo del paciente. La consulta se abre sola al registrar una nota, receta o consumo.' };
  }

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  /* Dibuja el encabezado en host. input: {scope, options, view, onView(id), onToday()}. Devuelve la consulta anterior elegida o null. */
  function render(host, input) {
    var opts = input.options || [];
    var viewing = input.view ? opts.filter(function (o) { return o.id === input.view && !o.open; })[0] || null : null;
    var text = describe(input.scope, viewing);
    host.replaceChildren();
    host.dataset.mode = text.mode;
    var copy = el('div', 'cw-visit-scope-copy');
    copy.append(el('span', 'cw-kicker', text.kicker), el('strong', '', text.title), el('p', '', text.detail));
    host.append(copy);
    var actions = el('div', 'cw-visit-scope-actions');
    var past = opts.filter(function (o) { return !o.open; });
    if (past.length) {
      var label = el('label', 'cw-visit-scope-select'), select = document.createElement('select');
      select.setAttribute('aria-label', 'Ver la evidencia de otra consulta');
      select.append(new Option(input.scope ? 'Consulta de hoy' : 'Todo el archivo', ''));
      past.forEach(function (o) { select.append(new Option(o.label + ' · ' + plural(o.count, 'estudio', 'estudios'), o.id)); });
      select.value = viewing ? viewing.id : '';
      select.onchange = function () { if (input.onView) input.onView(select.value); };
      label.append(el('span', '', 'Ver otra consulta'), select);
      actions.append(label);
    }
    if (input.onToday) {
      var button = el('button', 'btn btn-secondary', 'Ir a la consulta de hoy');
      button.type = 'button'; button.onclick = input.onToday; actions.append(button);
    }
    if (actions.childElementCount) host.append(actions);
    return viewing;
  }

  return Object.freeze({ belongs: belongs, options: options, describe: describe, render: render, plural: plural });
});
