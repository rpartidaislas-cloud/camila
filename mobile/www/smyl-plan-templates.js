/* SMYL · Planes tipo: secuencias de servicios que el dentista agrega al plan con un toque.
 * Módulo puro (sin red ni DOM). Cada paso apunta a un servicio del catálogo por plantilla (template_key) o, si la
 * clínica creó el suyo, por nombre; lo que falte se avisa y no se inventa. El orden de los pasos es el orden del plan. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SmylPlanTemplates = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function step(label, keys, name, teeth) { return { label: label, keys: keys, name: name, teeth: teeth || [] }; }
  var TEMPLATES = [
    { id: 'ortho-gum-veneers', title: 'Ortodoncia → encía → carillas', blurb: 'Alinear, perfilar la encía y terminar con carillas. Las carillas se deciden al presentar la propuesta.',
      steps: [step('Estudio de ortodoncia', ['ortho-study'], /estudio.*ortodoncia/i), step('Brackets', ['ortho-brackets'], /bracket/i),
        step('Gingivoplastia', ['periodontic-gingivoplasty'], /gingivoplast|contorneado gingival/i), step('Carillas', ['aesthetic-ceramic-veneer', 'aesthetic-resin-veneer'], /carilla/i)] },
    { id: 'veneers-smile', title: 'Diseño de sonrisa con carillas', blurb: 'Mock-up y carillas en los 6 dientes anteriores superiores; ajusta las piezas a tu paciente.',
      steps: [step('Mock-up diagnóstico', ['aesthetic-mockup'], /mock-?up|encerado/i), step('Carillas anteriores', ['aesthetic-ceramic-veneer', 'aesthetic-resin-veneer'], /carilla/i, ['13', '12', '11', '21', '22', '23'])] },
    { id: 'first-visit', title: 'Valoración y limpieza', blurb: 'Primera consulta con revisión y profilaxis.',
      steps: [step('Consulta inicial', ['diagnostic-initial'], /valoraci[oó]n inicial|consulta inicial/i), step('Limpieza', ['preventive-prophylaxis'], /limpieza|profilaxis/i)] },
    { id: 'implant', title: 'Implante con corona', blurb: 'Planeación, colocación del implante y corona sobre implante.',
      steps: [step('Planeación', ['implant-planning'], /planeaci[oó]n.*implante/i), step('Implante', ['implant-placement'], /colocaci[oó]n.*implante/i), step('Corona sobre implante', ['implant-crown'], /corona.*implante/i)] },
    { id: 'endo-crown', title: 'Endodoncia con muñón y corona', blurb: 'Conductos, reconstrucción del muñón y corona.',
      steps: [step('Conductos', ['endodontic-root-canal'], /conducto|endodoncia/i), step('Muñón', ['restorative-core'], /mu[ñn][oó]n/i), step('Corona', ['prostho-crown'], /corona dental|^corona$/i)] },
    { id: 'perio', title: 'Periodoncia y mantenimiento', blurb: 'Periodontograma, raspado y mantenimiento periodontal.',
      steps: [step('Periodontograma', ['periodontic-chart'], /periodontograma/i), step('Raspado y alisado', ['periodontic-scaling'], /raspado|alisado/i), step('Mantenimiento', ['preventive-perio-maintenance'], /mantenimiento periodontal/i)] }
  ];

  function find(services, st) {
    var active = (services || []).filter(function (s) { return s && s.active && s.name; });
    // Los planes de la clínica apuntan a un servicio concreto de su catálogo.
    if (st.serviceId) return active.filter(function (s) { return s.id === st.serviceId; })[0] || null;
    for (var i = 0; i < st.keys.length; i++) {
      var hit = active.filter(function (s) { return s.template_key === st.keys[i]; })[0];
      if (hit) return hit;
    }
    return active.filter(function (s) { return st.name.test((s.patient_name || '') + ' ' + s.name); })[0] || null;
  }

  function stepLabel(st, service) { return st.label || (service && (service.patient_name || service.name)) || 'Servicio que ya no está activo'; }

  /* → { steps:[{label,service|null,teeth}], items:[{label,service,teeth}], missing:[label] } en el orden del plan tipo */
  function resolve(template, services) {
    var steps = [], items = [], missing = [];
    template.steps.forEach(function (st) {
      var service = find(services, st), label = stepLabel(st, service), teeth = (st.teeth || []).slice();
      steps.push({ label: label, service: service, teeth: teeth });
      if (service) items.push({ label: label, service: service, teeth: teeth }); else missing.push(label);
    });
    return { steps: steps, items: items, missing: missing };
  }

  /* Resumen de un plan tipo para elegirlo: qué tan completo está en el catálogo de la clínica y cuánto costaría.
   * `priceOf(service)` da el precio vigente (p. ej. el de la sucursal activa); sin él se usa reference_price.
   * Los servicios por pieza se calculan con las piezas que el plan ya trae, o con 1 pieza (`perPiece`: el precio final depende de las piezas). */
  function summarize(template, services, priceOf) {
    var res = resolve(template, services), total = 0, unpriced = 0, perPiece = false;
    var steps = res.steps.map(function (rs) {
      var item = rs.service ? rs : null;
      if (!item) return { label: rs.label, found: false };
      var mode = item.service.pricing_mode, byUnit = mode === 'per_tooth' || mode === 'per_surface';
      var qty = byUnit ? Math.max(1, item.teeth.length) : 1;
      var raw = priceOf ? priceOf(item.service) : item.service.reference_price, price = raw == null || raw === '' ? null : Number(raw);
      if (price == null || !isFinite(price)) { unpriced++; return { label: rs.label, found: true, price: null, qty: qty }; }
      if (byUnit && !item.teeth.length) perPiece = true;
      total += price * qty;
      return { label: rs.label, found: true, price: price, qty: qty, line: price * qty };
    });
    return { template: template, resolution: res, steps: steps, total: total, ready: res.items.length, count: template.steps.length,
      unpriced: unpriced, perPiece: perPiece, complete: res.items.length === template.steps.length };
  }

  /* Completos primero; luego los más completos; a igualdad, el orden original. */
  function rank(summaries) {
    return summaries.map(function (s, i) { return { s: s, i: i }; }).sort(function (a, b) {
      if (a.s.complete !== b.s.complete) return a.s.complete ? -1 : 1;
      var ra = a.s.ready / a.s.count, rb = b.s.ready / b.s.count;
      return ra !== rb ? rb - ra : a.i - b.i;
    }).map(function (x) { return x.s; });
  }

  // Un plan guardado por la clínica (fila de smyl_plan_template_*) con la misma forma que los del sistema.
  function fromRow(row) {
    return { id: 'c:' + row.id, custom: true, rowId: row.id, title: row.name, blurb: row.description || '', canEdit: !!row.can_edit, mine: !!row.mine,
      revision: Number(row.revision || 1), archived: !!row.archived_at, updatedAt: row.updated_at || '',
      steps: (row.steps || []).map(function (st) { return { label: '', keys: [], name: null, serviceId: st.service_id, teeth: (st.teeth || []).slice() }; }) };
  }
  // Pasos a guardar a partir de filas de un plan (solo las que tienen servicio del catálogo), en su orden.
  function stepsFromRows(rows) {
    return (rows || []).filter(function (r) { return r && r.serviceId; }).map(function (r) { return { service_id: r.serviceId, teeth: (r.teeth || []).map(String) }; });
  }
  // Total estimado con el precio vigente del catálogo (no se guarda en el plan).
  function totalOf(steps, services, priceOf) {
    var total = 0, priced = true;
    (steps || []).forEach(function (st) {
      var service = (services || []).filter(function (x) { return x.id === st.service_id; })[0];
      if (!service) return;
      var unit = typeof priceOf === 'function' ? priceOf(service.id) : service.reference_price;
      if (unit == null) { priced = false; return; }
      var n = (st.teeth || []).length, qty = service.pricing_mode === 'per_tooth' ? Math.max(1, n) : 1;
      total += Number(unit) * qty;
    });
    return { total: total, complete: priced };
  }

  return Object.freeze({ TEMPLATES: TEMPLATES, resolve: resolve, summarize: summarize, rank: rank, fromRow: fromRow, stepsFromRows: stepsFromRows, totalOf: totalOf });
});
