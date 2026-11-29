/* SMYL · Acceso de un rol por áreas y niveles (módulo puro, sin DOM ni red).
 *
 * La pantalla «Editar rol» ya no muestra ~40 funciones sueltas: cada ÁREA (Pacientes, Cobros y caja, Inventario…) se
 * elige con un NIVEL (Sin acceso · Ver · Ver y editar…). Cada nivel se traduce a las mismas claves de permiso que ya
 * guarda la base (smyl_role_permissions); no cambia el esquema ni quita acceso a nadie.
 *
 * Reglas:
 *  - Un nivel lista TODAS sus claves (no es acumulativo en los datos). El nivel elegido al abrir un rol es el más alto
 *    cuyas claves están todas activadas.
 *  - Las claves del área que ese nivel no cubre (p. ej. «Gestionar cobros» sin caja) no se pierden: aparecen como permisos
 *    especiales marcados.
 *  - Las claves que esta pantalla no administra (p. ej. messages.*) se conservan tal cual al guardar (`rest`).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.SmylRoleAccess = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Áreas y niveles, de menor a mayor. `scope` = dominio de alcance de datos (patients, schedule, clinical, finance).
  var AREAS = [
    { key: 'patients', hint: 'Fichas y datos de contacto', group: 'care', label: 'Pacientes', scope: 'patients', levels: [
      { id: 'view', label: 'Ver', perms: ['patients.read'] },
      { id: 'edit', label: 'Ver y editar', perms: ['patients.read', 'patients.manage'] }] },
    { key: 'clinical', hint: 'Historia, evolución y atención', group: 'care', label: 'Expediente clínico', scope: 'clinical', levels: [
      { id: 'view', label: 'Ver', perms: ['clinical.read'] },
      { id: 'write', label: 'Registrar atención', perms: ['clinical.read', 'clinical.write'] }] },
    { key: 'schedule', hint: 'Citas y disponibilidad', group: 'care', label: 'Agenda', scope: 'schedule', levels: [
      { id: 'view', label: 'Ver', perms: ['schedule.read'] },
      { id: 'edit', label: 'Ver y editar', perms: ['schedule.read', 'schedule.manage'] }] },
    { key: 'proposals', hint: 'Presupuestos y planes de tratamiento', group: 'care', label: 'Cotizaciones', scope: null, levels: [
      { id: 'view', label: 'Ver', perms: ['proposal.read'] },
      { id: 'write', label: 'Preparar', perms: ['proposal.read', 'proposal.write'] }] },
    { key: 'finance', hint: 'Cargos, pagos y caja', group: 'care', label: 'Cobros y caja', scope: 'finance', levels: [
      { id: 'view', label: 'Ver', perms: ['finance.read'] },
      { id: 'collect', label: 'Cobrar', perms: ['finance.read', 'finance.manage', 'finance.cash'] },
      { id: 'refund', label: 'Cobrar y reembolsar', perms: ['finance.read', 'finance.manage', 'finance.cash', 'finance.refund'] }] },
    { key: 'inventory', hint: 'Existencias y material', group: 'care', label: 'Inventario', scope: null, levels: [
      { id: 'view', label: 'Ver', perms: ['inventory.read'] },
      { id: 'consume', label: 'Registrar consumo', perms: ['inventory.read', 'inventory.consume'] },
      { id: 'admin', label: 'Administrar', perms: ['inventory.read', 'inventory.manage', 'inventory.adjust', 'inventory.purchase'] }] },
    { key: 'catalog', hint: 'Servicios del consultorio', group: 'admin', label: 'Servicios y precios', scope: null, levels: [
      { id: 'manage', label: 'Gestionar servicios', perms: ['catalog.manage'] },
      { id: 'prices', label: 'Y cambiar precios', perms: ['catalog.manage', 'catalog.prices'] }] },
    { key: 'clinic', hint: 'Datos de la clínica y sedes', group: 'admin', label: 'Clínica', scope: null, levels: [
      { id: 'view', label: 'Ver', perms: ['clinic.read'] },
      { id: 'manage', label: 'Configurar', perms: ['clinic.read', 'clinic.manage'] }] },
    { key: 'team', hint: 'Integrantes y roles', group: 'admin', label: 'Equipo', scope: null, levels: [
      { id: 'view', label: 'Ver', perms: ['team.read'] },
      { id: 'manage', label: 'Gestionar', perms: ['team.read', 'team.manage'] }] },
    { key: 'cloud', hint: 'Archivos de la clínica', group: 'admin', label: 'Nube', scope: null, levels: [
      { id: 'view', label: 'Ver', perms: ['cloud.read'] },
      { id: 'upload', label: 'Subir', perms: ['cloud.read', 'cloud.upload'] },
      { id: 'manage', label: 'Organizar y borrar', perms: ['cloud.read', 'cloud.upload', 'cloud.manage'] }] }
  ];

  var GROUPS = [{ key: 'care', label: 'Atención y operación' }, { key: 'admin', label: 'Administración' }];

  // Permisos especiales: delicados o que no encajan en un nivel. Se muestran plegados.
  var SPECIALS = [
    { key: 'clinical.approve', label: 'Aprobar decisiones clínicas', area: 'clinical' },
    { key: 'proposal.approve', label: 'Aprobar cotizaciones', area: 'proposals' },
    { key: 'proposal.followup', label: 'Dar seguimiento a cotizaciones', area: 'proposals' },
    { key: 'finance.cash.supervise', label: 'Supervisar cajas del equipo', area: 'finance' },
    { key: 'finance.invoice', label: 'Preparar facturas', area: 'finance' },
    { key: 'inventory.costs', label: 'Ver costos', area: 'inventory' },
    { key: 'inventory.request', label: 'Solicitar insumos', area: 'inventory' },
    { key: 'inventory.receive', label: 'Recibir entregas', area: 'inventory' },
    { key: 'inventory.central', label: 'Abastecer desde el centro', area: 'inventory' },
    { key: 'branches.all', label: 'Ver todas las sedes', area: null },
    { key: 'audit.read', label: 'Consultar auditoría', area: null },
    { key: 'settings.manage', label: 'Administrar configuración', area: null },
    { key: 'cloud.share', label: 'Compartir desde la Nube', area: 'cloud' }
  ];

  var SCOPE_LABELS = { own: 'Solo propio', care_team: 'Equipo tratante', branches: 'Sucursales asignadas', clinic: 'Toda la clínica' };
  var SCOPE_ORDER = ['own', 'care_team', 'branches', 'clinic'];

  function areaByKey(key) { for (var i = 0; i < AREAS.length; i += 1) if (AREAS[i].key === key) return AREAS[i]; return null; }
  function setOf(list) { var s = {}; (list || []).forEach(function (k) { s[k] = true; }); return s; }
  function areaPerms(area) { var s = {}; area.levels.forEach(function (l) { l.perms.forEach(function (k) { s[k] = true; }); }); return s; }
  var SPECIAL_KEYS = setOf(SPECIALS.map(function (s) { return s.key; }));
  var MANAGED = (function () { var s = Object.assign({}, SPECIAL_KEYS); AREAS.forEach(function (a) { Object.assign(s, areaPerms(a)); }); return s; })();

  // Nivel más alto de un área cuyas claves están todas activadas ('' = Sin acceso).
  function levelFor(area, enabled) {
    var picked = '';
    area.levels.forEach(function (level) { if (level.perms.every(function (k) { return enabled[k]; })) picked = level.id; });
    return picked;
  }
  function coveredBy(area, levelId) {
    var covered = {};
    for (var i = 0; i < area.levels.length; i += 1) {
      area.levels[i].perms.forEach(function (k) { covered[k] = true; });
      if (area.levels[i].id === levelId) break;
    }
    return levelId ? covered : {};
  }

  // Lee las claves activadas de un rol y devuelve la selección editable.
  function analyze(permissionKeys) {
    var enabled = setOf(permissionKeys), levels = {}, extras = {}, rest = [];
    AREAS.forEach(function (area) {
      var id = levelFor(area, enabled);
      levels[area.key] = id;
      var covered = coveredBy(area, id), mine = areaPerms(area);
      Object.keys(mine).forEach(function (k) { if (enabled[k] && !covered[k]) extras[k] = true; });
    });
    SPECIALS.forEach(function (s) { if (enabled[s.key]) extras[s.key] = true; });
    (permissionKeys || []).forEach(function (k) { if (!MANAGED[k] && rest.indexOf(k) === -1) rest.push(k); });
    return { levels: levels, extras: Object.keys(extras).sort(), rest: rest };
  }

  // Claves a guardar para una selección { levels, extras, rest }.
  function permissionsFor(selection) {
    var out = {};
    AREAS.forEach(function (area) {
      var id = selection.levels && selection.levels[area.key];
      var level = id && area.levels.filter(function (l) { return l.id === id; })[0];
      if (level) level.perms.forEach(function (k) { out[k] = true; });
    });
    (selection.extras || []).forEach(function (k) { if (MANAGED[k]) out[k] = true; });
    (selection.rest || []).forEach(function (k) { out[k] = true; });
    return Object.keys(out).sort();
  }

  function levelLabel(area, id) {
    var found = area.levels.filter(function (l) { return l.id === id; })[0];
    return found ? found.label : 'Sin acceso';
  }

  // Resumen en frases cortas: «Pacientes · Ver y editar», más conteo de permisos especiales.
  function summary(selection) {
    var chips = [];
    AREAS.forEach(function (area) {
      var id = selection.levels && selection.levels[area.key];
      if (id) chips.push({ area: area.label, level: levelLabel(area, id) });
    });
    var specials = (selection.extras || []).filter(function (k) { return SPECIAL_KEYS[k]; }).length;
    return { chips: chips, specials: specials, empty: !chips.length && !specials };
  }

  // Plantillas (paso 2). Un punto de partida editable: nivel por área, permisos especiales y alcance por dominio.
  var TEMPLATES = [
    { key: 'reception', label: 'Recepción', description: 'Agenda, pacientes y cobro en mostrador.',
      levels: { patients: 'edit', schedule: 'edit', proposals: 'view', finance: 'collect', clinic: 'view' }, extras: [],
      scopes: { patients: 'branches', schedule: 'branches', clinical: 'own', finance: 'branches' } },
    { key: 'dentist', label: 'Dentista', description: 'Atiende pacientes y registra su atención.',
      levels: { patients: 'view', clinical: 'write', schedule: 'view', proposals: 'write', inventory: 'consume' }, extras: ['clinical.approve', 'proposal.followup'],
      scopes: { patients: 'care_team', schedule: 'own', clinical: 'care_team', finance: 'own' } },
    { key: 'assistant', label: 'Asistente', description: 'Apoya la atención y registra el material usado.',
      levels: { patients: 'view', clinical: 'view', schedule: 'view', inventory: 'consume' }, extras: [],
      scopes: { patients: 'care_team', schedule: 'branches', clinical: 'care_team', finance: 'own' } },
    { key: 'finance', label: 'Finanzas', description: 'Caja, cobros, facturas y reportes financieros.',
      levels: { patients: 'view', finance: 'refund', inventory: 'view', clinic: 'view' }, extras: ['finance.cash.supervise', 'finance.invoice', 'inventory.costs'],
      scopes: { patients: 'clinic', schedule: 'own', clinical: 'own', finance: 'clinic' } },
    { key: 'inventory', label: 'Inventario', description: 'Existencias, compras y recepción de material.',
      levels: { inventory: 'admin', catalog: 'manage' }, extras: ['inventory.costs', 'inventory.request', 'inventory.receive'],
      scopes: { patients: 'own', schedule: 'own', clinical: 'own', finance: 'own' } },
    { key: 'admin', label: 'Administrador', description: 'Gestiona toda la clínica.',
      levels: { patients: 'edit', clinical: 'write', schedule: 'edit', proposals: 'write', finance: 'refund', inventory: 'admin', catalog: 'prices', clinic: 'manage', team: 'manage', cloud: 'manage' },
      extras: SPECIALS.map(function (s) { return s.key; }),
      scopes: { patients: 'clinic', schedule: 'clinic', clinical: 'clinic', finance: 'clinic' } },
    { key: 'blank', label: 'Vacío', description: 'Empieza sin acceso y elige lo que necesites.', levels: {}, extras: [],
      scopes: { patients: 'own', schedule: 'own', clinical: 'own', finance: 'own' } }
  ];

  function templateByKey(key) { for (var i = 0; i < TEMPLATES.length; i += 1) if (TEMPLATES[i].key === key) return TEMPLATES[i]; return null; }

  // Aplica una plantilla a la selección: no toca las claves ajenas a esta pantalla (`rest`).
  function applyTemplate(template, current) {
    var levels = {};
    AREAS.forEach(function (a) { levels[a.key] = (template.levels && template.levels[a.key]) || ''; });
    return { levels: levels, extras: (template.extras || []).slice(), rest: (current && current.rest) || [], scopes: Object.assign({}, template.scopes) };
  }

  return {
    AREAS: AREAS, GROUPS: GROUPS, SPECIALS: SPECIALS, TEMPLATES: TEMPLATES, SCOPE_LABELS: SCOPE_LABELS, SCOPE_ORDER: SCOPE_ORDER,
    areaByKey: areaByKey, templateByKey: templateByKey, levelFor: levelFor, analyze: analyze, permissionsFor: permissionsFor,
    summary: summary, applyTemplate: applyTemplate, MANAGED: MANAGED
  };
});
