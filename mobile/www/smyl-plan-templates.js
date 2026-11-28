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
    for (var i = 0; i < st.keys.length; i++) {
      var hit = active.filter(function (s) { return s.template_key === st.keys[i]; })[0];
      if (hit) return hit;
    }
    return active.filter(function (s) { return st.name.test((s.patient_name || '') + ' ' + s.name); })[0] || null;
  }

  /* → { items:[{label,service,teeth}], missing:[label] } en el orden del plan tipo */
  function resolve(template, services) {
    var items = [], missing = [];
    template.steps.forEach(function (st) {
      var service = find(services, st);
      if (service) items.push({ label: st.label, service: service, teeth: st.teeth.slice() }); else missing.push(st.label);
    });
    return { items: items, missing: missing };
  }

  return Object.freeze({ TEMPLATES: TEMPLATES, resolve: resolve });
});
