/* SMYL · Mi cuenta como centro personal.
 *
 * La pantalla sólo tenía «Mis datos» y la verificación en dos pasos. Este módulo agrega, SIN reemplazar lo existente
 * (los campos mc-* y guardarPerfil() siguen siendo los de siempre):
 *   - encabezado con quién eres: nombre, rol, especialidad, clínica y sucursales;
 *   - «Qué puedo hacer»: tu rol traducido a áreas y niveles (mismo lenguaje que «Roles y permisos»);
 *   - accesos rápidos a lo que sí puedes abrir (perfil profesional, Muse, plan, almacenamiento, seguridad, COFEPRIS,
 *     Configuración), filtrados por rol;
 *   - sesión: último acceso, cierre por inactividad, enlace para cambiar la contraseña y cerrar sesión;
 *   - tu clínica: nombre, sucursales asignadas y, para el propietario, plan y uso de IA.
 * Sólo lectura con la sesión del usuario (RLS). Nada se guarda en el navegador. Todo texto se pinta con textContent. Si una
 * consulta falla, esa tarjeta lo dice y las demás siguen funcionando.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.SmylMyAccount = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  var root = typeof globalThis !== 'undefined' ? globalThis : this;

  /* ── Lógica pura (probada sin navegador) ────────────────────────────────────────────────────────── */

  // Accesos rápidos candidatos. `ownerOnly`: sólo propietario. `professional`: sólo si eres profesional. `perm`: clave que debes tener.
  var SHORTCUTS = [
    { key: 'directorio', title: 'Mi perfil profesional', desc: 'Perfil público, CV, enlace y QR.', route: 'directorio', professional: true },
    { key: 'muse', title: 'Muse · mi conexión', desc: 'Tu WhatsApp personal, chats asignados y avisos.', route: 'muse', professional: true },
    { key: 'agenda', title: 'Mi agenda', desc: 'Citas, llegadas y solicitudes de hoy.', route: 'agenda', perm: 'schedule.read' },
    { key: 'plan', title: 'Plan y suscripción', desc: 'Tu plan, consumo de IA y pago.', route: 'plan', ownerOnly: true },
    { key: 'almacenamiento', title: 'Almacenamiento', desc: 'Espacio usado por fotos, radiografías y documentos.', route: 'almacenamiento', ownerOnly: true },
    { key: 'seguridad', title: 'Seguridad de la clínica', desc: 'Accesos, señales y revisiones.', route: 'seguridad', ownerOnly: true },
    { key: 'cumplimiento', title: 'Guía COFEPRIS', desc: 'Documentos, vigencias y carpeta de visita.', route: 'cumplimiento', ownerOnly: true },
    { key: 'configuracion', title: 'Configuración', desc: 'Clínica, equipo, canales y cobros.', route: 'configuracion', ownerOnly: true }
  ];

  function visibleShortcuts(ctx) {
    var c = ctx || {}, perms = c.permissions || {}, out = [];
    SHORTCUTS.forEach(function (s) {
      if (s.ownerOnly && !c.owner) return;
      if (s.professional && !(c.professional || c.owner)) return;
      if (s.perm && !(c.owner || perms[s.perm])) return;
      if (c.routes && c.routes.length && c.routes.indexOf(s.route) < 0) return; // la pantalla no existe en esta compilación
      out.push(s);
    });
    return out;
  }

  // De las claves de permiso de tus roles a «Área · Nivel». Propietario: acceso completo. Sin RoleAccess: lista vacía.
  function accessRows(permissionKeys, owner, RoleAccess) {
    if (owner) return { full: true, rows: [], none: [] };
    var RA = RoleAccess || root.SmylRoleAccess;
    if (!RA || !RA.analyze) return { full: false, rows: [], none: [], unavailable: true };
    var analysis = RA.analyze(permissionKeys || []), rows = [], none = [];
    (RA.AREAS || []).forEach(function (area) {
      var id = analysis.levels && analysis.levels[area.key], level = id && area.levels.filter(function (l) { return l.id === id; })[0];
      if (level) rows.push({ key: area.key, area: area.label, level: level.label, hint: area.hint || '' });
      else none.push({ key: area.key, area: area.label });
    });
    return { full: false, rows: rows, none: none };
  }

  function formatLastSignIn(iso, now) {
    var date = new Date(iso || ''); if (!Number.isFinite(date.getTime())) return '';
    var today = new Date(now || Date.now()), sameDay = date.toDateString() === today.toDateString();
    var yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);
    var time = date.toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' });
    if (sameDay) return 'Hoy a las ' + time;
    if (date.toDateString() === yesterday.toDateString()) return 'Ayer a las ' + time;
    return date.toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' }) + ' · ' + time;
  }

  /* ── Pantalla ─────────────────────────────────────────────────────────────────────────────────── */

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function go(route) { if (typeof root.ir === 'function') root.ir(route); }
  var state = { seq: 0, mounted: false };
  function clinicName() { var t = root.tenantData || {}, c = t.config || {}; return c.consultorio || t.nombre || ''; }

  async function loadAccess(sb, tenant, userId) {
    var out = { permissions: {}, keys: [], roles: [], branches: [] };
    var mr = await sb.from('smyl_member_roles').select('role_id').eq('tenant_id', tenant).eq('user_id', userId);
    var ids = ((mr && mr.data) || []).map(function (r) { return r.role_id; }).filter(Boolean);
    if (ids.length) {
      var perms = await sb.from('smyl_role_permissions').select('permission_key').eq('tenant_id', tenant).in('role_id', ids);
      ((perms && perms.data) || []).forEach(function (p) { if (p.permission_key && !out.permissions[p.permission_key]) { out.permissions[p.permission_key] = true; out.keys.push(p.permission_key); } });
      var roles = await sb.from('smyl_roles').select('id,name,code').eq('tenant_id', tenant).in('id', ids);
      out.roles = (roles && roles.data) || [];
    }
    return out;
  }
  async function loadBranches(sb, tenant, userId) {
    var mine = await sb.from('smyl_member_branches').select('branch_id,is_primary').eq('tenant_id', tenant).eq('user_id', userId);
    var rows = (mine && mine.data) || [];
    var all = await sb.from('smyl_branches').select('id,name,city').eq('tenant_id', tenant);
    var byId = {}; ((all && all.data) || []).forEach(function (b) { byId[b.id] = b; });
    return rows.map(function (r) { var b = byId[r.branch_id]; return b ? { name: b.name, city: b.city || '', primary: !!r.is_primary } : null; }).filter(Boolean);
  }

  function card(title, kicker) {
    var c = el('section', 'card mi-cuenta-card'); c.append(el('div', 'card-title', title));
    if (kicker) c.append(el('p', 'mi-cuenta-kicker', kicker));
    return c;
  }
  function note(text) { return el('p', 'mi-cuenta-note', text); }

  function paintHero(host, info, extra) {
    host.replaceChildren();
    var avatar = el('div', 'mi-cuenta-avatar', info.initials);
    var body = el('div', 'mi-cuenta-hero-body');
    body.append(el('h2', '', info.name));
    var chips = el('div', 'mi-cuenta-chips');
    info.roles.forEach(function (r) { chips.append(el('span', 'mi-cuenta-chip mi-cuenta-chip--role', r)); });
    if (!info.roles.length) chips.append(el('span', 'mi-cuenta-chip mi-cuenta-chip--role', info.role));
    if (info.specialty) chips.append(el('span', 'mi-cuenta-chip', info.specialty));
    var tf = info.twoFactor === 'active' ? ['Verificación en 2 pasos activa', 'ok'] : info.twoFactor === 'inactive' ? ['Sin verificación en 2 pasos', 'warn'] : null;
    if (tf) { var s = el('span', 'mi-cuenta-chip mi-cuenta-chip--' + tf[1], tf[0]); chips.append(s); }
    body.append(chips);
    var lines = el('p', 'mi-cuenta-hero-lines');
    [info.clinic, info.email, extra && extra.branchText].filter(Boolean).forEach(function (t, i) { if (i) lines.append(el('span', 'mi-cuenta-dot', '·')); lines.append(el('span', '', t)); });
    body.append(lines);
    host.append(avatar, body);
  }

  function paintAccess(host, data, owner, loadError) {
    host.replaceChildren(el('div', 'card-title', 'Qué puedo hacer'));
    if (owner) { host.append(note('Eres propietario: tienes acceso completo a la clínica, al equipo y a la configuración.')); return; }
    if (loadError) { host.append(note('No pudimos leer tus permisos ahora. Tu acceso real no cambió; vuelve a abrir esta pantalla para reintentar.')); return; }
    var result = accessRows(data.keys, false);
    if (result.unavailable) { host.append(note('No se pudo preparar el resumen de permisos en esta versión.')); return; }
    if (!result.rows.length) { host.append(note('Tu rol todavía no tiene áreas asignadas. Pide a quien administra la clínica que revise tu acceso en Configuración → Roles y permisos.')); return; }
    host.append(note('Lo que tu rol te permite. Lo que no aparece aquí queda fuera de tu acceso.'));
    var list = el('ul', 'mi-cuenta-access');
    result.rows.forEach(function (row) { var li = el('li'); li.append(el('strong', '', row.area), el('span', 'mi-cuenta-level', row.level)); if (row.hint) li.title = row.hint; list.append(li); });
    host.append(list);
    if (result.none.length) {
      var more = el('details', 'mi-cuenta-none'); more.append(el('summary', '', 'Sin acceso (' + result.none.length + ')'));
      more.append(el('p', '', result.none.map(function (n) { return n.area; }).join(' · ')));
      host.append(more);
    }
  }

  function paintShortcuts(host, list) {
    host.replaceChildren(el('div', 'card-title', 'Accesos rápidos'));
    if (!list.length) { host.append(note('Por ahora no hay accesos adicionales para tu rol.')); return; }
    var grid = el('div', 'mi-cuenta-shortcuts');
    list.forEach(function (s) {
      var b = el('button', 'mi-cuenta-shortcut'); b.type = 'button';
      b.append(el('strong', '', s.title), el('span', '', s.desc), el('i', '', '›'));
      b.querySelector('i').setAttribute('aria-hidden', 'true');
      b.addEventListener('click', function () { go(s.route); });
      grid.append(b);
    });
    host.append(grid);
  }

  function paintSession(host, user, sb) {
    host.replaceChildren(el('div', 'card-title', 'Sesión'));
    var rows = el('dl', 'mi-cuenta-facts');
    var add = function (k, v) { rows.append(el('dt', '', k), el('dd', '', v)); };
    var last = formatLastSignIn(user && user.last_sign_in_at);
    add('Último acceso', last || 'No disponible');
    var idle = root.SmylAuthGuard && root.SmylAuthGuard.IDLE_MINUTES;
    if (idle) add('Cierre automático', 'Tras ' + idle + ' min sin actividad');
    host.append(rows);
    var actions = el('div', 'mi-cuenta-actions');
    var pw = el('button', 'btn btn-secondary', 'Cambiar mi contraseña'); pw.type = 'button';
    var status = el('p', 'mi-cuenta-note'); status.setAttribute('role', 'status');
    pw.addEventListener('click', async function () {
      var email = user && user.email; if (!email || !sb) { status.textContent = 'No encontramos tu correo para enviar el enlace.'; return; }
      pw.disabled = true; status.textContent = 'Enviando…';
      try {
        var res = await sb.auth.resetPasswordForEmail(email, { redirectTo: root.location.origin + root.location.pathname + '?recovery=1' });
        if (res && res.error) throw res.error;
        status.textContent = 'Te enviamos un enlace a ' + email + '. Ábrelo para elegir tu nueva contraseña.';
      } catch (e) { status.textContent = 'No se pudo enviar el enlace. Intenta de nuevo en unos minutos.'; pw.disabled = false; }
    });
    var out = el('button', 'btn btn-secondary', 'Cerrar sesión'); out.type = 'button';
    out.addEventListener('click', function () { if (typeof root.cerrarSesion === 'function') root.cerrarSesion(); });
    actions.append(pw, out);
    host.append(actions, status);
  }

  function paintClinic(host, owner, branches, error) {
    host.replaceChildren(el('div', 'card-title', 'Mi clínica'));
    var rows = el('dl', 'mi-cuenta-facts');
    var add = function (k, v) { rows.append(el('dt', '', k), el('dd', '', v)); };
    var t = root.tenantData || {}, cfg = t.config || {};
    add('Clínica', clinicName() || 'Sin nombre');
    if (error) add('Sucursales', 'No se pudieron leer ahora');
    else if (branches.length) add(branches.length === 1 ? 'Sucursal' : 'Sucursales', branches.map(function (b) { return b.name + (b.primary && branches.length > 1 ? ' (principal)' : ''); }).join(', '));
    else add('Sucursales', owner ? 'Acceso a todas' : 'Sin sucursal asignada');
    if (owner && t.plan) { var used = t.diagnosticos_usados || 0, limit = t.limite_diagnosticos || 40; add('Plan', String(t.plan).charAt(0).toUpperCase() + String(t.plan).slice(1) + ' · ' + used + ' de ' + limit + ' análisis con IA'); }
    host.append(rows);
  }

  async function mount() {
    var screen = document.getElementById('p-mi-cuenta'); if (!screen) return;
    var seq = ++state.seq, sb = root.sb, tenant = root.tenantId;
    var hub = screen.querySelector('.mi-cuenta-hub');
    if (!hub) {
      hub = el('div', 'mi-cuenta-hub');
      var hero = el('section', 'mi-cuenta-hero'); hero.setAttribute('aria-label', 'Quién eres en la clínica');
      var side = el('div', 'mi-cuenta-side');
      hub.append(hero);
      screen.prepend(hub);
      // El formulario y la verificación en dos pasos se mudan a una sola columna principal; la lateral es nueva.
      var legacy = screen.querySelector('.cuenta-grid');
      var layout = el('div', 'mi-cuenta-layout'), main = el('div', 'mi-cuenta-main');
      if (legacy) { while (legacy.firstChild) main.append(legacy.firstChild); legacy.remove(); }
      layout.append(main, side); hub.after(layout);
      side.append(el('section', 'card mi-cuenta-card mi-cuenta-access-card'), el('section', 'card mi-cuenta-card mi-cuenta-clinic-card'), el('section', 'card mi-cuenta-card mi-cuenta-shortcuts-card'));
      main.append(el('section', 'card mi-cuenta-card mi-cuenta-session-card'));
    }
    var hero2 = hub.querySelector('.mi-cuenta-hero');
    var access = screen.querySelector('.mi-cuenta-access-card'), shortcuts = screen.querySelector('.mi-cuenta-shortcuts-card');
    var session = screen.querySelector('.mi-cuenta-session-card'), clinic = screen.querySelector('.mi-cuenta-clinic-card');
    var owner = root.miRolEquipo === 'dueño';
    var user = root.miUsuario || null;
    var Identity = root.SmylAccountIdentity;
    // Pintado inmediato con lo que ya hay en memoria; luego se completa con las consultas.
    var base = Identity && Identity.describe ? Identity.describe({ owner: owner, roles: [], fallbackName: root.nombreVisible ? root.nombreVisible() : '', email: user && user.email, clinic: clinicName() }) : { name: 'Mi cuenta', role: owner ? 'Propietario' : 'Integrante', roles: [owner ? 'Propietario' : 'Integrante del equipo'], initials: 'S', email: '', clinic: '', specialty: '', twoFactor: 'unknown' };
    paintHero(hero2, base, null);
    paintSession(session, user, sb);
    paintClinic(clinic, owner, [], false);
    paintAccess(access, { keys: [] }, owner, false);
    var routes = Array.prototype.map.call(document.querySelectorAll('.pantalla[id^="p-"]'), function (n) { return n.id.slice(2); });
    paintShortcuts(shortcuts, visibleShortcuts({ owner: owner, professional: false, permissions: {}, routes: routes }));
    if (!sb || !tenant) return;

    var uid = null;
    try { var auth = await sb.auth.getUser(); user = (auth && auth.data && auth.data.user) || user; uid = user && user.id; } catch (e) { /* se usa lo que ya había */ }
    if (seq !== state.seq || !uid) return;
    var data = { keys: [], permissions: {}, roles: [] }, accessError = false, branches = [], branchError = false, professional = null;
    try { data = await loadAccess(sb, tenant, uid); } catch (e) { accessError = true; }
    try { branches = await loadBranches(sb, tenant, uid); } catch (e) { branchError = true; }
    try { var pr = await sb.from('smyl_professionals').select('id,display_name,specialty').eq('tenant_id', tenant).eq('user_id', uid).eq('active', true).limit(1); professional = (pr && Array.isArray(pr.data) && pr.data[0]) || null; } catch (e) { /* no es profesional */ }
    var twoFactor = 'unknown';
    try { if (root.SmylAuthGuard && root.SmylAuthGuard.secondFactorStatus) twoFactor = await root.SmylAuthGuard.secondFactorStatus(sb); } catch (e) { /* sin dato */ }
    if (seq !== state.seq) return;

    var info = Identity && Identity.describe ? Identity.describe({ owner: owner, roles: data.roles, professional: professional, fallbackName: root.nombreVisible ? root.nombreVisible() : '', email: user && user.email, clinic: clinicName(), twoFactor: twoFactor }) : base;
    var branchText = branches.length ? (branches.length === 1 ? branches[0].name : branches.length + ' sucursales') : '';
    paintHero(hero2, info, { branchText: branchText });
    paintAccess(access, data, owner, accessError);
    paintClinic(clinic, owner, branches, branchError);
    paintSession(session, user, sb);
    paintShortcuts(shortcuts, visibleShortcuts({ owner: owner, professional: !!professional, permissions: data.permissions, routes: routes }));
  }

  function start() {
    if (typeof document === 'undefined') return;
    var screen = document.getElementById('p-mi-cuenta'); if (!screen) return;
    new MutationObserver(function () { if (screen.classList.contains('activa') && !screen.dataset.myAccountMounted) { screen.dataset.myAccountMounted = '1'; mount(); } if (!screen.classList.contains('activa')) delete screen.dataset.myAccountMounted; }).observe(screen, { attributes: true, attributeFilter: ['class'] });
    if (screen.classList.contains('activa')) { screen.dataset.myAccountMounted = '1'; mount(); }
  }
  if (typeof document !== 'undefined') { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start(); }

  return { visibleShortcuts: visibleShortcuts, accessRows: accessRows, formatLastSignIn: formatLastSignIn, SHORTCUTS: SHORTCUTS };
});
