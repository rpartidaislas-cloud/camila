/* SMYL · El menú respeta el rol.
 *
 * Hasta ahora el menú lateral mostraba todos los módulos a todos; sólo el servidor negaba los datos (pantallas vacías o con
 * error). Este módulo oculta, para quien NO es propietario, lo que su rol no puede abrir: menú lateral, panel móvil, buscador
 * de comandos y la entrada directa por `ir(ruta)`. Es una capa de comodidad: la seguridad real sigue en el servidor (RLS y
 * `smyl_has_permission`), que aquí se refleja, no se reemplaza.
 *
 * Reglas:
 *  - El propietario (titular de la cuenta) conserva todo el acceso aunque tenga un rol asignado: el servidor lo trata así.
 *  - Sólo cuentan los roles ACTIVOS de la persona (igual que el servidor).
 *  - Si no se pueden leer los permisos, no se oculta nada (falla abierto: el servidor sigue negando datos).
 *  - Inicio y Mi cuenta siempre están disponibles.
 *  - Sólo lectura, sin almacenamiento local. Los textos se pintan con textContent.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api; else root.SmylAccessNav = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  // Módulo → permisos de los que basta tener UNO. Lo que no aparece aquí no se filtra.
  var RULES = {
    agenda: ['schedule.read'],
    pacientes: ['patients.read'],
    propuestas: ['proposal.read'],
    caja: ['finance.read'],
    inventario: ['inventory.read'],
    precios: ['catalog.manage', 'catalog.prices'],
    reportes: ['finance.read', 'schedule.read', 'inventory.read', 'audit.read'],
    nube: ['cloud.read'],
    clinica: ['clinic.read', 'clinic.manage', 'team.read', 'team.manage'],
    configuracion: ['clinic.read', 'clinic.manage', 'team.read', 'team.manage', 'settings.manage', 'catalog.manage', 'audit.read']
  };
  var LABELS = { agenda: 'Agenda', pacientes: 'Pacientes', propuestas: 'Cotizaciones', caja: 'Cobros y caja', inventario: 'Inventario', precios: 'Servicios y plantillas', reportes: 'Reportes', nube: 'Nube', clinica: 'Clínica', configuracion: 'Configuración' };

  /* ── Lógica pura ── */
  function allowed(route, ctx) {
    if (!ctx || ctx.owner || ctx.unknown) return true;
    var need = RULES[route]; if (!need) return true;
    var perms = ctx.perms || {};
    return need.some(function (key) { return !!perms[key]; });
  }
  // Quién ve qué: para la vista previa del editor de roles. `keys`: permisos del rol (lista).
  function preview(keys) {
    var perms = {}; (keys || []).forEach(function (k) { perms[k] = true; });
    var ctx = { owner: false, perms: perms }, shown = [], hidden = [];
    Object.keys(RULES).forEach(function (route) { (allowed(route, ctx) ? shown : hidden).push({ route: route, label: LABELS[route] || route }); });
    return { shown: shown, hidden: hidden };
  }

  /* ── Pantalla ── */
  var ctx = null, applying = false, queued = false, lastLoad = 0, loading = false;

  async function load() {
    var sb = root.sb, tenant = root.tenantId;
    if (!sb || !tenant || loading) return false;
    if (root.miRolEquipo === 'dueño') { ctx = { owner: true }; return true; }
    loading = true;
    try {
      var auth = await sb.auth.getUser(), uid = auth && auth.data && auth.data.user && auth.data.user.id;
      if (!uid) throw new Error('sin sesión');
      var mr = await sb.from('smyl_member_roles').select('role_id').eq('tenant_id', tenant).eq('user_id', uid);
      if (mr && mr.error) throw mr.error;
      var ids = ((mr && mr.data) || []).map(function (r) { return r.role_id; }).filter(Boolean), perms = {};
      if (ids.length) {
        var roles = await sb.from('smyl_roles').select('id,active').eq('tenant_id', tenant).in('id', ids);
        if (roles && roles.error) throw roles.error;
        var active = ((roles && roles.data) || []).filter(function (r) { return r.active !== false; }).map(function (r) { return r.id; });
        if (active.length) {
          var rp = await sb.from('smyl_role_permissions').select('permission_key').eq('tenant_id', tenant).in('role_id', active);
          if (rp && rp.error) throw rp.error;
          ((rp && rp.data) || []).forEach(function (p) { if (p.permission_key) perms[p.permission_key] = true; });
        }
      }
      ctx = { owner: false, perms: perms };
      return true;
    } catch (e) {
      ctx = { owner: false, unknown: true, perms: {} }; // falla abierto
      return false;
    } finally { loading = false; lastLoad = Date.now(); }
  }

  function toggle(node, hide) {
    if (hide) { if (!node.hasAttribute('data-access-hidden')) node.setAttribute('data-access-hidden', 'true'); }
    else if (node.hasAttribute('data-access-hidden')) node.removeAttribute('data-access-hidden');
  }
  function visibleItem(node) { return !node.hasAttribute('data-access-hidden') && !node.hidden; }

  function apply() {
    if (typeof document === 'undefined') return;
    if (applying) { queued = true; return; }
    applying = true;
    try {
      var c = ctx;
      document.querySelectorAll('.sidebar [data-route], #pam-sheet [data-route], [data-command-route]').forEach(function (node) {
        var route = node.dataset.route || node.dataset.commandRoute;
        toggle(node, !allowed(route, c));
      });
      // «Nueva cita» (atajo lateral) pide poder editar la agenda.
      document.querySelectorAll('.smyl-sidebar-quick').forEach(function (node) {
        toggle(node, !!c && !c.owner && !c.unknown && !(c.perms && c.perms['schedule.manage']));
      });
      // Grupos y etiquetas que se quedan sin nada.
      document.querySelectorAll('.sidebar details.pro-nav-group, #pam-sheet details').forEach(function (group) {
        var items = group.querySelectorAll('[data-route]');
        toggle(group, !!items.length && Array.prototype.every.call(items, function (n) { return !visibleItem(n); }));
      });
      document.querySelectorAll('.sidebar .pro-nav-section').forEach(function (label) {
        var any = false, next = label.nextElementSibling;
        while (next && !next.classList.contains('pro-nav-section') && !next.classList.contains('pro-nav-registry')) { if (visibleItem(next)) { any = true; break; } next = next.nextElementSibling; }
        toggle(label, !any);
      });
      guardCurrent();
    } finally { applying = false; if (queued) { queued = false; schedule(); } }
  }
  function schedule() { if (typeof requestAnimationFrame === 'function') requestAnimationFrame(apply); else setTimeout(apply, 0); }

  // Si la pantalla abierta dejó de estar permitida (cambió el rol), regresa a Inicio.
  function guardCurrent() {
    var active = document.querySelector('.pantalla.activa'); if (!active || !ctx || ctx.owner || ctx.unknown) return;
    var route = active.id.replace(/^p-/, '');
    if (route === 'paciente-detalle') route = 'pacientes';
    if (!allowed(route, ctx) && typeof root.ir === 'function') { notify('Tu rol ya no incluye ' + (LABELS[route] || 'este módulo') + '.'); original.call(root, 'dashboard'); }
  }

  var toastTimer = null;
  function notify(text) {
    var box = document.getElementById('smyl-access-toast');
    if (!box) { box = document.createElement('div'); box.id = 'smyl-access-toast'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); document.body.append(box); }
    box.textContent = text; box.setAttribute('data-visible', 'true');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { box.removeAttribute('data-visible'); }, 4500);
  }

  var original = null;
  function wrapIr() {
    if (original || typeof root.ir !== 'function') return;
    original = root.ir;
    root.ir = function (route) {
      if (ctx && !allowed(route, ctx)) { notify('Tu rol no incluye ' + (LABELS[route] || 'este módulo') + '. Si lo necesitas, pídelo a quien administra la clínica.'); return original.call(this, 'dashboard'); }
      return original.apply(this, arguments);
    };
  }

  async function refresh(force) {
    if (!force && Date.now() - lastLoad < 20000) return;
    await load(); apply();
  }

  function start() {
    if (typeof document === 'undefined') return;
    var tries = 0, timer = setInterval(function () {
      wrapIr();
      if (root.sb && root.tenantId && typeof root.miRolEquipo === 'string') { clearInterval(timer); refresh(true); }
      else if (++tries > 120) clearInterval(timer);
    }, 500);
    var observe = function () {
      var targets = [document.querySelector('.sidebar'), document.getElementById('pam-sheet'), document.body].filter(Boolean);
      var mo = new MutationObserver(function () { if (ctx) schedule(); });
      targets.forEach(function (t) { mo.observe(t, { childList: true, subtree: t !== document.body }); });
    };
    observe();
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') refresh(false); });
    root.addEventListener('smyl:roles-changed', function () { refresh(true); });
    setInterval(function () { if (document.visibilityState === 'visible') refresh(false); }, 120000);
  }
  if (typeof document !== 'undefined') { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start(); }

  return { allowed: allowed, preview: preview, RULES: RULES, LABELS: LABELS, refresh: refresh, context: function () { return ctx; } };
});
