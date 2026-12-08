(function () {
  'use strict';
  var oauthFunction = 'google-calendar-oauth', syncFunction = 'google-calendar-sync';
  var button = null, dialog = null, connection = null, syncing = false, syncingTenant = null;
  var connectionTenant = null, scheduleAccess = null, scheduleAccessTenant = null;

  function esc(value) { return String(value == null ? '' : value).replace(/[&<>"']/g, function (char) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]; }); }
  async function errorMessage(error, fallback) { try { if (error && error.context && typeof error.context.json === 'function') { var body = await error.context.json(); if (body && body.error) return String(body.error); } } catch (_) {} return fallback; }
  async function invoke(name, action, extra) {
    if (!window.sb || !window.sb.functions) throw new Error('La sesión todavía no está lista.');
    var result = await window.sb.functions.invoke(name, { body: Object.assign({ action: action }, extra || {}) });
    if (result.error) throw new Error(await errorMessage(result.error, 'No se pudo comunicar con Google Calendar.'));
    return result.data || {};
  }
  function activeTenant() { return String(window.tenantId || '').trim(); }
  function canManageSchedule() { return Boolean(window.SmylSchedule && typeof window.SmylSchedule.canManage === 'function' && window.SmylSchedule.canManage()); }
  function setScheduleAccess(allowed) {
    var tenant = activeTenant(), changed = scheduleAccess !== allowed || scheduleAccessTenant !== tenant;
    scheduleAccess = allowed; scheduleAccessTenant = tenant;
    if (button) button.hidden = !allowed;
    if (!allowed) {
      var tab = document.querySelector('#p-agenda [data-schedule-tab="google-review"]'), panel = document.querySelector('#p-agenda [data-schedule-panel="google-review"]');
      showReviewTab(tab, false); if (panel) panel.hidden = true;
    }
    return changed;
  }
  function currentConnection() { var tenant = activeTenant(); return tenant && connectionTenant === tenant ? connection : null; }
  function connectionState(value) { if (value && value.status === 'requires_attention') return 'attention'; return value && value.connected ? 'connected' : 'disconnected'; }
  function updateVisibleStatus(value, tenantAtStart) {
    if (tenantAtStart && tenantAtStart !== activeTenant()) return;
    var target = document.querySelector('#p-agenda [data-google-sync-status]') || document.getElementById('schedule-head-sync'); if (!target) return;
    var state = connectionState(value), copy = state === 'connected' ? 'Google Calendar conectado' : state === 'attention' ? 'Google Calendar requiere atención' : 'Google Calendar no conectado';
    var summary = state === 'connected' ? 'Sincronizado' : state === 'attention' ? 'Requiere atención' : 'Sin conexión';
    target.dataset.state = state; target.dataset.summary = summary; target.textContent = copy; target.setAttribute('aria-label', copy); target.title = summary;
  }
  function applyConnection(value, tenantAtStart) {
    if (!tenantAtStart || tenantAtStart !== activeTenant()) return false;
    connection = value || { connected: false }; connectionTenant = tenantAtStart;
    if (button) button.dataset.state = connectionState(connection);
    updateVisibleStatus(connection, tenantAtStart); return true;
  }
  function markAttention(tenantAtStart) { var activeConnection = currentConnection(); if (tenantAtStart === activeTenant()) applyConnection(Object.assign({}, activeConnection || { connected: false }, { status: 'requires_attention' }), tenantAtStart); }
  function showReviewTab(tab, visible) { if (!tab) return; tab.hidden = !visible; if (!visible && tab.getAttribute('aria-selected') === 'true') { var agenda = document.querySelector('#p-agenda [data-schedule-tab="calendar"]'); if (agenda) agenda.click(); } }
  function fmt(value, appointmentId) { if (!value) return ''; if (window.SmylSchedule && typeof window.SmylSchedule.formatDateTime === 'function') return window.SmylSchedule.formatDateTime(value, appointmentId); var zone = window.SmylScheduleClock ? window.SmylScheduleClock.fallbackTimezone : 'America/Mexico_City'; return new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }).format(new Date(value)); }
  function ensureDialog() { if (dialog) return dialog; dialog = document.createElement('dialog'); dialog.className = 'google-calendar-dialog'; dialog.setAttribute('aria-labelledby', 'google-calendar-title'); dialog.addEventListener('click', function (event) { if (event.target === dialog) dialog.close(); }); document.body.appendChild(dialog); return dialog; }
  function renderLoading() {
    ensureDialog().innerHTML = '<section class="google-calendar-panel"><header class="google-calendar-head"><div class="google-calendar-mark"><span>G</span><div><h2 id="google-calendar-title">Google Calendar</h2><p>Sincronización segura</p></div></div><button class="google-calendar-close" type="button" aria-label="Cerrar">×</button></header><div class="google-calendar-body">' + (window.SmylSkeleton ? window.SmylSkeleton.html('text', { lines: 3, label: 'Consultando la conexión' }) : '<p>Consultando la conexión…</p>') + '</div></section>';
    dialog.querySelector('.google-calendar-close').onclick = function () { dialog.close(); };
  }
  function render(errorText) {
    var activeConnection = currentConnection(), connected = Boolean(activeConnection && activeConnection.connected), name = connected ? (activeConnection.calendar_name || 'Calendario principal') : 'Sin conectar';
    var detail = connected ? (activeConnection.last_sync_at ? 'Última sincronización: ' + fmt(activeConnection.last_sync_at) : 'Listo para sincronizar') : 'Autoriza tu calendario de Google';
    dialog.innerHTML = '<section class="google-calendar-panel"><header class="google-calendar-head"><div class="google-calendar-mark"><span>G</span><div><h2 id="google-calendar-title">Google Calendar</h2><p>Tu calendario profesional</p></div></div><button class="google-calendar-close" type="button" aria-label="Cerrar">×</button></header><div class="google-calendar-body"><p>' + (connected ? 'SMYL envía tus citas. Los cambios de Google esperan tu revisión.' : 'Conecta la cuenta que usas como dentista.') + '</p><div class="google-calendar-state" data-connected="' + connected + '"><span aria-hidden="true"></span><div><strong>' + esc(name) + '</strong><small>' + esc(detail) + '</small></div></div><div class="google-calendar-note"><strong>SMYL conserva el control.</strong> No se comparten pacientes ni notas clínicas.</div>' + (errorText ? '<p class="google-calendar-error" role="alert">' + esc(errorText) + '</p>' : '') + '</div><footer class="google-calendar-actions"><button type="button" class="btn btn-secondary" data-google-cancel>Cerrar</button>' + (connected ? '<button type="button" class="btn btn-secondary" data-google-disconnect>Desconectar</button><button type="button" class="btn btn-primary" data-google-sync>' + (syncing ? 'Sincronizando…' : 'Sincronizar ahora') + '</button>' : '<button type="button" class="btn btn-primary" data-google-connect>Conectar Google</button>') + '</footer></section>';
    dialog.querySelector('.google-calendar-close').onclick = dialog.querySelector('[data-google-cancel]').onclick = function () { dialog.close(); };
    var connect = dialog.querySelector('[data-google-connect]'); if (connect) connect.onclick = begin;
    var disconnect = dialog.querySelector('[data-google-disconnect]'); if (disconnect) disconnect.onclick = remove;
    var sync = dialog.querySelector('[data-google-sync]'); if (sync) { sync.disabled = syncing && syncingTenant === activeTenant(); sync.onclick = syncNow; }
  }
  async function loadStatus() {
    var tenantAtStart = window.tenantId; if (!tenantAtStart) throw new Error('La clínica activa todavía no está disponible.');
    var nextConnection = await invoke(oauthFunction, 'status');
    if (window.tenantId !== tenantAtStart) return null;
    connection = nextConnection || { connected: false }; connectionTenant = tenantAtStart;
    if (button) button.dataset.state = connectionState(connection); updateVisibleStatus(connection, tenantAtStart);
    return connection;
  }
  async function open() {
    renderLoading(); ensureDialog().showModal(); var tenantAtStart = activeTenant();
    try { var loaded = await loadStatus(); if (!loaded) { if (dialog.open) dialog.close(); return; } render(); }
    catch (error) { if (tenantAtStart !== activeTenant()) { if (dialog.open) dialog.close(); return; } markAttention(tenantAtStart); render(error.message); }
  }
  async function begin() { var tenantAtStart=activeTenant(),connect = dialog.querySelector('[data-google-connect]'); if (connect) { connect.disabled = true; connect.textContent = 'Abriendo Google…'; } try { var data = await invoke(oauthFunction, 'start', { return_url: window.location.origin + window.location.pathname }); if (tenantAtStart!==activeTenant())return;if (!data.authorization_url) throw new Error('No se recibió la dirección de autorización.'); window.location.assign(data.authorization_url); } catch (error) { if(tenantAtStart===activeTenant())render(error.message); } }
  async function remove() {
    var disconnect = dialog.querySelector('[data-google-disconnect]'), tenantAtStart = activeTenant(); if (disconnect) { disconnect.disabled = true; disconnect.textContent = 'Desconectando…'; }
    try { var nextConnection = await invoke(oauthFunction, 'disconnect'); if (!applyConnection(nextConnection, tenantAtStart)) return; render(); await renderChanges(); }
    catch (error) { if (tenantAtStart === activeTenant()) render(error.message); }
  }
  async function runSync(silent) {
    var tenantAtStart = activeTenant(), activeConnection = currentConnection();
    if (syncing || !activeConnection || !activeConnection.connected || activeConnection.status === 'requires_attention') return;
    syncing = true; syncingTenant = tenantAtStart; if (!silent && dialog && dialog.open) render();
    try {
      await invoke(syncFunction, 'run'); if (tenantAtStart !== activeTenant()) return;
      var loaded = await loadStatus(); if (!loaded) return; await renderChanges(); if (!silent && dialog && dialog.open) render();
    }
    catch (error) { if (tenantAtStart === activeTenant()) { markAttention(tenantAtStart); if (!silent && dialog && dialog.open) render(error.message); } }
    finally { if (syncingTenant === tenantAtStart) { syncing = false; syncingTenant = null; if (!silent && dialog && dialog.open && tenantAtStart === activeTenant()) render(); } }
  }
  async function syncNow() { await runSync(false); }
  function ensureReviewPanel() {
    var tabs = document.querySelector('#p-agenda .schedule-tabs'); if (!tabs) return null;
    var tab = tabs.querySelector('[data-schedule-tab="google-review"], [data-schedule-tab="google"]'), tabId = 'schedule-tab-google-review', panelId = 'schedule-panel-google-review';
    if (!tabs.hasAttribute('role')) tabs.setAttribute('role', 'tablist');
    if (!tab) {
      tab = document.createElement('button'); tab.type = 'button'; tab.innerHTML = 'Por revisar <span id="schedule-google-count"></span>';
      tab.hidden = true;
      tabs.appendChild(tab);
    }
    tab.dataset.scheduleTab = 'google-review'; tab.id = tabId; tab.setAttribute('role', 'tab'); tab.setAttribute('aria-controls', panelId); if (!tab.hasAttribute('aria-selected')) tab.setAttribute('aria-selected', 'false'); if (tab.getAttribute('aria-selected') !== 'true') tab.tabIndex = -1;
    if (tab.dataset.googleReviewReady !== 'true') {
      tab.dataset.googleReviewReady = 'true'; tab.onclick = function () {
        if (window.SmylSchedule && typeof window.SmylSchedule.selectTab === 'function') window.SmylSchedule.selectTab('google-review');
        else {
          document.querySelectorAll('#p-agenda [data-schedule-tab]').forEach(function (node) { var selected = node === tab; node.setAttribute('aria-selected', String(selected)); node.tabIndex = selected ? 0 : -1; });
          document.querySelectorAll('#p-agenda [data-schedule-panel]').forEach(function (node) { node.hidden = node.dataset.schedulePanel !== 'google-review'; });
        }
        renderChanges();
      };
    }
    var panel = document.querySelector('#p-agenda [data-schedule-panel="google-review"], #p-agenda [data-schedule-panel="google"]');
    if (!panel) {
      panel = document.createElement('section'); panel.hidden = true; panel.innerHTML = '<div class="schedule-section-title"><div><h2>Cambios de Google</h2><p>Acepta o rechaza antes de cambiar SMYL.</p></div><button class="btn btn-secondary" type="button" data-google-refresh>Actualizar</button></div><div id="schedule-google-changes"></div>';
      tabs.parentNode.appendChild(panel);
      panel.querySelector('[data-google-refresh]').onclick = function () { runSync(true).then(renderChanges); };
    }
    panel.dataset.schedulePanel = 'google-review'; panel.id = panelId; panel.setAttribute('role', 'tabpanel'); panel.setAttribute('aria-labelledby', tabId); panel.tabIndex = 0;
    return panel;
  }
  function changeCopy(change) {
    if (change.change_type === 'cancel') return { title: 'Cancelar cita', detail: 'Google eliminó este evento.' };
    if (change.change_type === 'reschedule') return { title: 'Cambiar horario', detail: fmt(change.proposed_start, change.appointment_id) + (change.proposed_end ? ' — ' + fmt(change.proposed_end, change.appointment_id) : '') };
    return { title: 'Evento nuevo', detail: fmt(change.proposed_start, change.appointment_id) + ' · Completa paciente, servicio y sede.' };
  }
  async function renderChanges() {
    if (!canManageSchedule()) { setScheduleAccess(false); return; }
    var panel = ensureReviewPanel(), host = document.getElementById('schedule-google-changes'), count = document.getElementById('schedule-google-count'), tab = document.querySelector('#p-agenda [data-schedule-tab="google-review"]'), tenantAtStart = activeTenant(), activeConnection = currentConnection(); if (!panel || !host) return;
    updateVisibleStatus(activeConnection, tenantAtStart);
    if (!activeConnection || !activeConnection.connected) { showReviewTab(tab, false); host.innerHTML = '<div class="schedule-google-empty"><strong>Conecta Google Calendar</strong><p>Los cambios externos aparecerán aquí.</p><button class="btn btn-primary" type="button" data-open-google>Conectar</button></div>'; host.querySelector('[data-open-google]').onclick = open; if (count) count.textContent = ''; return; }
    if (activeConnection.status === 'requires_attention') { showReviewTab(tab, false); host.innerHTML = '<div class="schedule-google-empty" data-error="true"><strong>Google Calendar requiere atención</strong><p>Verifica la conexión antes de continuar.</p><button class="btn btn-secondary" type="button" data-open-google>Revisar conexión</button></div>'; host.querySelector('[data-open-google]').onclick = open; if (count) count.textContent = ''; return; }
    host.innerHTML = window.SmylSkeleton ? window.SmylSkeleton.html('list', { rows: 2, action: true, label: 'Buscando cambios' }) : '<div class="schedule-google-empty"><p>Buscando cambios…</p></div>';
    try {
      var data = await invoke(syncFunction, 'list_changes'); if (tenantAtStart !== activeTenant() || connectionTenant !== tenantAtStart) return;
      var changes = data.changes || []; if (count) count.textContent = changes.length || ''; showReviewTab(tab, Boolean(changes.length));
      if (!changes.length) { host.innerHTML = '<div class="schedule-google-empty"><strong>Todo al día</strong><p>No hay cambios de Google por revisar.</p></div>'; return; }
      host.innerHTML = '<div class="schedule-google-list">' + changes.map(function (change) { var copy = changeCopy(change); return '<article data-google-change="' + esc(change.id) + '"><div class="schedule-google-change-icon" data-kind="' + esc(change.change_type) + '">G</div><div><span>' + esc(change.google_summary || 'Evento de Google') + '</span><strong>' + esc(copy.title) + '</strong><p>' + esc(copy.detail) + '</p></div><div class="schedule-google-change-actions">' + (change.change_type === 'create' ? '<button class="btn btn-primary" type="button" data-google-book="' + esc(change.proposed_start || '') + '">Agendar en SMYL</button>' : '<button class="btn btn-primary" type="button" data-google-decision="accept">Aceptar</button>') + '<button class="btn btn-secondary" type="button" data-google-decision="reject">' + (change.change_type === 'create' ? 'Descartar' : 'Rechazar') + '</button></div></article>'; }).join('') + '</div>';
      host.querySelectorAll('[data-google-decision]').forEach(function (action) { action.onclick = async function () { var article = action.closest('[data-google-change]'); article.dataset.loading = 'true'; try { await invoke(syncFunction, 'review', { change_id: article.dataset.googleChange, decision: action.dataset.googleDecision }); await runSync(true); } catch (error) { article.dataset.loading = 'false'; window.alert(error.message); } }; });
      host.querySelectorAll('[data-google-book]').forEach(function (action) { action.onclick = function () { var article = action.closest('[data-google-change]'); if (window.SmylSchedule && window.SmylSchedule.bookAt) window.SmylSchedule.bookAt({ start: action.dataset.googleBook, changeId: article.dataset.googleChange }); }; });
    } catch (error) { if (tenantAtStart === activeTenant()) host.innerHTML = '<div class="schedule-google-empty" data-error="true"><strong>No pudimos consultar Google</strong><p>' + esc(error.message) + '</p></div>'; }
  }
  function closeScheduleMore() {
    var menu = document.getElementById('schedule-more-menu'), toggle = document.getElementById('schedule-more-toggle');
    if (menu) menu.hidden = true;
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
  }
  function attach() {
    var actions = document.querySelector('#p-agenda .schedule-head-actions'), menu = document.getElementById('schedule-more-menu'); if (!actions) return false; ensureReviewPanel(); button = document.getElementById('schedule-google-calendar');
    if (!button) { button = document.createElement('button'); button.type = 'button'; button.id = 'schedule-google-calendar'; button.className = menu ? '' : 'btn btn-secondary schedule-google-calendar'; button.setAttribute('aria-haspopup', 'dialog'); button.textContent = 'Configurar Google Calendar'; if (menu) { button.setAttribute('role', 'menuitem'); menu.appendChild(button); } else actions.prepend(button); }
    var allowed = canManageSchedule(); setScheduleAccess(allowed);
    if (button.dataset.googleReady === 'true') { if (allowed) updateVisibleStatus(currentConnection(), activeTenant()); return true; } button.dataset.googleReady = 'true'; button.addEventListener('click', function () { if (!canManageSchedule()) return; closeScheduleMore(); open(); });
    if (!allowed) return true;
    loadStatus().then(function (loaded) { if (!loaded) return; renderChanges(); if (loaded.connected && loaded.status !== 'requires_attention') runSync(true); }).catch(function () { var tenant = activeTenant(); markAttention(tenant); if (button) button.dataset.state = 'attention'; }); return true;
  }
  function handleCallback() { var url = new URL(window.location.href), outcome = url.searchParams.get('google_calendar'); if (!outcome) return; url.searchParams.delete('google_calendar'); window.history.replaceState(window.history.state, '', url.pathname + url.search + '#agenda'); window.setTimeout(function () { if (!canManageSchedule()) { setScheduleAccess(false); return; } if (typeof window.ir === 'function') window.ir('agenda'); attach(); if (outcome === 'connected') runSync(true); else open(); }, 600); }
  window.SmylGoogleCalendar = Object.freeze({ sync: function () { return runSync(true); }, refreshChanges: renderChanges, completeCreate: async function (changeId, appointmentId) { await invoke(syncFunction, 'review', { change_id: changeId, decision: 'accept', appointment_id: appointmentId }); await runSync(true); } });
  window.addEventListener('smyl:schedule-permissions', function (event) {
    var allowed = Boolean(event && event.detail && event.detail.canManage), changed = setScheduleAccess(allowed);
    if (!allowed || !changed) return;
    loadStatus().then(function (loaded) { if (!loaded) return; renderChanges(); if (loaded.connected && loaded.status !== 'requires_attention') runSync(true); }).catch(function () { var tenant = activeTenant(); markAttention(tenant); if (button) button.dataset.state = 'attention'; });
  });
  document.addEventListener('DOMContentLoaded', function () { handleCallback(); if (attach()) return; var observer = new MutationObserver(function () { if (attach()) observer.disconnect(); }); observer.observe(document.body, { childList: true, subtree: true }); window.setInterval(function () { var page = document.getElementById('p-agenda'); if (!page || page.hidden) return; if (!canManageSchedule()) { setScheduleAccess(false); return; } var tenant = activeTenant(); if (tenant && connectionTenant !== tenant) loadStatus().then(function (loaded) { if (loaded) renderChanges(); }).catch(function () { markAttention(tenant); }); else if (currentConnection() && currentConnection().connected) renderChanges(); }, 60000); });
})();
