/* SMYL · Sugerencias para el plan de tratamiento a partir de los hallazgos confirmados del odontograma.
 * Módulo puro: no lee la red ni el DOM. El dentista decide siempre; esto solo prepara «Agregar» con un toque.
 * Solo sugiere lo que EL profesional marcó como necesidad (caries, fractura, pieza ausente); lo que ya está hecho
 * (restauración, corona, endodoncia, implante, sellador) no genera sugerencias. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SmylPlanSuggestions = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Qué servicio del catálogo atiende cada hallazgo: primero por plantilla (template_key) y, si la clínica creó el suyo,
  // por nombre. Las listas van en orden de preferencia.
  var RULES = {
    caries: { label: 'Caries', templates: ['restorative-resin-multi', 'restorative-ionomer'], name: /resina|obturaci|restauraci/i },
    fracture: { label: 'Fractura', templates: ['restorative-resin-multi', 'prostho-crown'], name: /resina|corona/i },
    missing: { label: 'Pieza ausente', templates: ['implant-placement', 'prostho-bridge'], name: /implante|puente/i }
  };

  function price(service, priceOf) {
    var p = typeof priceOf === 'function' ? priceOf(service.id) : service.reference_price;
    return p == null ? null : Number(p);
  }
  function serviceFor(code, services, priceOf) {
    var rule = RULES[code]; if (!rule) return null;
    var active = (services || []).filter(function (s) { return s && s.active && s.name; });
    for (var i = 0; i < rule.templates.length; i++) {
      var hit = active.filter(function (s) { return s.template_key === rule.templates[i]; })[0];
      if (hit) return hit;
    }
    var byName = active.filter(function (s) { return rule.name.test((s.patient_name || '') + ' ' + s.name); });
    return byName.filter(function (s) { return price(s, priceOf) > 0; })[0] || byName[0] || null;
  }
  function usesSurfaces(service) { return !!service && service.pricing_mode === 'per_surface'; }
  function sortTeeth(list) { return list.slice().sort(function (a, b) { return Number(a) - Number(b); }); }
  function uniq(list) { return list.filter(function (v, i, a) { return a.indexOf(v) === i; }); }

  /* findings: [{id,tooth,surface,conditionCode}] · services: catálogo de la clínica · rows: filas del plan [{serviceId,teeth[]}]
     options: { priceOf(serviceId), dismissed:Set<string> } → { items:[...], uncovered:[{code,label,teeth}] } */
  function suggest(findings, services, rows, options) {
    var opts = options || {}, dismissed = opts.dismissed || new Set(), groups = {}, uncovered = {};
    (findings || []).forEach(function (f) {
      if (!f || !f.tooth || !RULES[f.conditionCode]) return;
      var service = serviceFor(f.conditionCode, services, opts.priceOf);
      if (!service) { (uncovered[f.conditionCode] = uncovered[f.conditionCode] || []).push(String(f.tooth)); return; }
      var key = f.conditionCode + ':' + service.id;
      var g = groups[key] = groups[key] || { code: f.conditionCode, service: service, teeth: [], surfaces: [] };
      g.teeth.push(String(f.tooth));
      if (f.surface && f.surface !== 'whole') g.surfaces.push(String(f.surface));
    });
    var items = [];
    Object.keys(groups).forEach(function (key) {
      var g = groups[key];
      // Lo que el plan ya cubre con ese mismo servicio no se vuelve a sugerir.
      var covered = new Set();
      (rows || []).forEach(function (r) { if (r.serviceId === g.service.id) (r.teeth || []).forEach(function (t) { covered.add(String(t)); }); });
      var teeth = sortTeeth(uniq(g.teeth)).filter(function (t) { return !covered.has(t) && !dismissed.has(g.code + ':' + t); });
      if (!teeth.length) return;
      var surfaces = usesSurfaces(g.service) ? uniq(g.surfaces) : [];
      var unit = price(g.service, opts.priceOf);
      var qty = g.service.pricing_mode === 'per_tooth' ? teeth.length : g.service.pricing_mode === 'per_surface' ? teeth.length * Math.max(1, surfaces.length) : 1;
      items.push({
        key: key, code: g.code, reason: RULES[g.code].label + ' · ' + (teeth.length === 1 ? 'pieza ' : 'piezas ') + teeth.join(', '),
        service: g.service, serviceId: g.service.id, teeth: teeth, surfaces: surfaces,
        unit: unit, qty: qty, total: unit == null ? null : unit * qty
      });
    });
    items.sort(function (a, b) { return Object.keys(RULES).indexOf(a.code) - Object.keys(RULES).indexOf(b.code); });
    var gaps = Object.keys(uncovered).map(function (code) { return { code: code, label: RULES[code].label, teeth: sortTeeth(uniq(uncovered[code])) }; });
    return { items: items, uncovered: gaps };
  }

  return Object.freeze({ RULES: RULES, serviceFor: serviceFor, suggest: suggest });
});
