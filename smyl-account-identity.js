/* SMYL · Identidad de la cuenta en el menú lateral.
 *
 * La tarjeta de abajo decía «Mi cuenta» para todos. Ahora dice quién está dentro:
 *   - nombre: el registrado como integrante del equipo (smyl_professionals.display_name) o, si no es profesional,
 *     el de su perfil personal;
 *   - rol: «Propietario» o los roles que la clínica le asignó (smyl_roles.name), p. ej. «Dentista · Recepción».
 * El menú ⋯ suma una ficha con nombre, rol, correo y clínica, el estado de la verificación en dos pasos y, si es
 * profesional, el acceso a su perfil profesional.
 * Sólo lectura con la sesión del usuario (RLS). Nada se guarda en el navegador. Si una consulta falla, la tarjeta
 * se queda como estaba. Todo texto se pinta con textContent.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.SmylAccountIdentity = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  var root = typeof globalThis !== 'undefined' ? globalThis : this;

  var ROLE_FALLBACK = { owner: 'Propietario', admin: 'Administración', administrator: 'Administración', dentist: 'Dentista', doctor: 'Dentista', specialist: 'Especialista', assistant: 'Asistente', receptionist: 'Recepción', reception: 'Recepción', cashier: 'Caja', finance: 'Finanzas' };

  /* Función pura: de los datos crudos a lo que se pinta. */
  function describe(data) {
    var d = data || {}, roles = [];
    if (d.owner) roles.push('Propietario');
    (d.roles || []).forEach(function (r) {
      var label = String((r && (r.name || ROLE_FALLBACK[r.code] || r.code)) || '').trim();
      if (label && roles.indexOf(label) < 0 && !(d.owner && /^(propietari|dueñ|owner)/i.test(label))) roles.push(label);
    });
    var professional = d.professional && String(d.professional.display_name || '').trim();
    var name = professional || String(d.fallbackName || '').trim() || 'Mi cuenta';
    var role = roles.length ? roles.slice(0, 2).join(' · ') + (roles.length > 2 ? ' +' + (roles.length - 2) : '') : (d.owner === false ? 'Integrante del equipo' : 'Mi cuenta');
    var specialty = d.professional && String(d.professional.specialty || '').trim();
    var initials = name.replace(/^(dra?\.?|dr\.?)\s+/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map(function (w) { return w.charAt(0); }).join('').toUpperCase() || 'S';
    return { name: name, role: role, roles: roles, specialty: specialty || '', email: String(d.email || ''), clinic: String(d.clinic || ''), initials: initials, isProfessional: !!professional, twoFactor: d.twoFactor || 'unknown' };
  }

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }

  var state = { key: '', data: null, info: null, loading: false };

  async function load(sb, tenant) {
    var auth = await sb.auth.getUser(), user = auth && auth.data && auth.data.user;
    if (!user || !tenant) return null;
    var owner = root.miRolEquipo === 'dueño';
    var data = { owner: owner, email: user.email || '', roles: [], professional: null };
    try {
      var mr = await sb.from('smyl_member_roles').select('role_id').eq('tenant_id', tenant).eq('user_id', user.id);
      var ids = ((mr && mr.data) || []).map(function (r) { return r.role_id; }).filter(Boolean);
      if (ids.length) {
        var rr = await sb.from('smyl_roles').select('id,name,code').eq('tenant_id', tenant).in('id', ids);
        data.roles = (rr && rr.data) || [];
      }
    } catch (e) { /* sin roles: se muestra lo demás */ }
    try {
      var pr = await sb.from('smyl_professionals').select('id,display_name,specialty').eq('tenant_id', tenant).eq('user_id', user.id).eq('active', true).limit(1);
      data.professional = (pr && Array.isArray(pr.data) && pr.data[0]) || null;
    } catch (e) { /* no es profesional o no se pudo leer */ }
    try { if (root.SmylAuthGuard && root.SmylAuthGuard.secondFactorStatus) data.twoFactor = await root.SmylAuthGuard.secondFactorStatus(sb); } catch (e) { data.twoFactor = 'unknown'; }
    return data;
  }

  function fallbackName() {
    try { if (typeof root.nombreVisible === 'function') return root.nombreVisible(); } catch (e) {}
    var n = document.getElementById('sb-nombre');
    return n ? n.textContent : '';
  }
  function clinicName() {
    var t = root.tenantData || {}, c = t.config || {};
    return c.consultorio || t.nombre || '';
  }

  function paint() {
    if (!state.data) return;
    // El nombre personal puede cambiar en Mi cuenta: se recalcula en cada pintura (sin otra consulta).
    var info = state.info = describe(Object.assign({}, state.data, { fallbackName: fallbackName(), clinic: clinicName() }));
    var name = document.getElementById('sb-nombre');
    if (name && name.textContent !== info.name) name.textContent = info.name;
    var avatar = document.getElementById('sb-avatar');
    if (avatar && avatar.textContent !== info.initials) avatar.textContent = info.initials;
    document.querySelectorAll('.sb-user').forEach(function (card) {
      var role = card.querySelector('.sb-user-role');
      if (role && role.textContent !== info.role) role.textContent = info.role;
      var label = info.name + ' · ' + info.role + (info.email ? ' · ' + info.email : '');
      if (card.getAttribute('title') !== label) card.setAttribute('title', label);
      card.setAttribute('aria-label', 'Mi cuenta: ' + label);
    });
    var menu = document.querySelector('.sb-user-menu');
    if (menu) paintMenu(menu, info);
    paintMobile(info);
  }

  var ICONS = {
    shield: '<path d="M12 3 5 6v5c0 4.4 3 8.3 7 9.5 4-1.2 7-5.1 7-9.5V6l-7-3Z"/><path d="m9 12 2 2 4-4"/>',
    badge: '<rect x="4" y="3" width="16" height="18" rx="2"/><circle cx="12" cy="10" r="3"/><path d="M8 17c.8-1.6 2.3-2.5 4-2.5s3.2.9 4 2.5"/>'
  };
  function menuItem(cls, icon, label, route, menu) {
    var item = el('button', 'sb-user-menu-item ' + cls);
    item.type = 'button'; item.setAttribute('role', 'menuitem');
    item.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[icon] + '</svg>';
    item.append(el('span', '', label));
    item.addEventListener('click', function () { menu.hidden = true; if (typeof root.ir === 'function') root.ir(route); });
    return item;
  }

  function paintMenu(menu, info) {
    var head = menu.querySelector('.sb-identity');
    if (!head) { head = el('div', 'sb-identity'); head.setAttribute('role', 'presentation'); menu.prepend(head); }
    var fingerprint = JSON.stringify(info);
    if (head.dataset.fingerprint === fingerprint) return;
    head.dataset.fingerprint = fingerprint;
    head.replaceChildren();
    head.append(el('strong', 'sb-identity-name', info.name), el('span', 'sb-identity-role', info.role + (info.specialty ? ' · ' + info.specialty : '')));
    if (info.email) head.append(el('span', 'sb-identity-line', info.email));
    if (info.clinic) head.append(el('span', 'sb-identity-line', info.clinic));
    menu.querySelectorAll('.sb-identity-item').forEach(function (n) { n.remove(); });
    var items = [];
    var security = menuItem('sb-identity-item sb-identity-security', 'shield', info.twoFactor === 'active' ? 'Verificación en 2 pasos activa' : info.twoFactor === 'inactive' ? 'Activar verificación en 2 pasos' : 'Seguridad de la cuenta', 'mi-cuenta', menu);
    security.dataset.state = info.twoFactor;
    items.push(security);
    if (info.isProfessional) items.push(menuItem('sb-identity-item', 'badge', 'Mi perfil profesional', 'directorio', menu));
    head.after.apply(head, items);
  }

  function paintMobile(info) {
    var name = document.getElementById('pam-nombre');
    if (!name) return;
    var role = document.getElementById('pam-role');
    if (!role) { role = el('div', 'pam-user-role'); role.id = 'pam-role'; name.after(role); }
    if (role.textContent !== info.role) role.textContent = info.role;
  }

  async function refresh(force) {
    var sb = root.sb, tenant = root.tenantId;
    if (!sb || !sb.auth || !tenant || !document.querySelector('.sb-user') || state.loading) return;
    var key = String(tenant) + ':' + String(root.miRolEquipo || '');
    if (!force && state.key === key && state.info) { paint(); return; }
    state.loading = true;
    try {
      var data = await load(sb, tenant);
      if (data && String(root.tenantId) === String(tenant)) {
        state.key = key; state.data = data; paint();
      }
    } catch (e) { /* la tarjeta se queda como estaba */ }
    finally { state.loading = false; }
  }

  function start() {
    if (typeof document === 'undefined') return;
    // renderSidebar() reescribe el nombre; se vuelve a pintar sin consultar otra vez.
    var observer = new MutationObserver(function () { if (state.data) paint(); });
    var watch = function () { var n = document.getElementById('sb-nombre'); if (n && !n.dataset.identityWatched) { n.dataset.identityWatched = '1'; observer.observe(n, { childList: true, characterData: true, subtree: true }); } var m = document.querySelector('.sb-foot'); if (m && !m.dataset.identityWatched) { m.dataset.identityWatched = '1'; observer.observe(m, { childList: true, subtree: true }); } };
    var tries = 0, timer = setInterval(function () { watch(); refresh(false); if (state.info || ++tries > 90) clearInterval(timer); }, 1000);
    // Cambio de clínica o de perfil (Mi cuenta): se recarga.
    ['smyl:tenant-changed', 'smyl:profile-updated'].forEach(function (name) { root.addEventListener(name, function () { refresh(true); }); });
  }
  if (typeof document !== 'undefined') { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start(); }

  /* Llave para separar en el navegador lo guardado por cada sesión (p. ej. los envíos pendientes cifrados del chat):
   * clínica + persona. Solo particiona el almacenamiento local; ningún permiso ni alcance depende de ella (eso lo
   * decide el servidor). Así el chat no lee el tenant por su cuenta. */
  function sessionScope(userId) {
    var tenant = String(root.tenantId || ''), user = String(userId || '');
    return tenant && user ? tenant + ':' + user : '';
  }

  return { describe: describe, refresh: refresh, sessionScope: sessionScope };
});
