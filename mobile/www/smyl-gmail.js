/* SMYL · Centro multicuenta de correo para propuestas. Tokens y envíos viven sólo en Edge Functions. */
(function () {
  'use strict';

  var uiCache = null;
  var currentData = null;
  var busy = false;
  var activityFilter = 'all';

  function node(tag, className, text) {
    var element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
  }

  function button(label, className, handler) {
    var result = node('button', className, label);
    result.type = 'button';
    if (handler) result.addEventListener('click', handler);
    return result;
  }

  function endpoint(name) {
    return (window.SUPA_URL || 'https://rpxshsiwoxdbuevjjpfw.supabase.co') + '/functions/v1/' + name;
  }

  async function sessionToken() {
    var result = await window.sb?.auth?.getSession?.();
    var token = result?.data?.session?.access_token;
    if (!token) { var error = new Error('SESSION_REQUIRED'); error.status = 401; throw error; }
    return token;
  }

  async function call(name, payload) {
    var response = await fetch(endpoint(name), {
      method: 'POST', cache: 'no-store',
      headers: { Authorization: 'Bearer ' + await sessionToken(), apikey: window.SUPA_KEY || '', 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {})
    });
    var data = {};
    try { data = await response.json(); } catch (_) {}
    if (!response.ok) { var error = new Error(data.error || 'UNAVAILABLE'); error.status = response.status; error.data = data; throw error; }
    return data;
  }

  function formatDate(value) {
    if (!value || !Number.isFinite(Date.parse(value))) return 'Sin registro';
    return new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
  }

  function accountState(account) {
    if (account.status === 'active' && account.identityStatus === 'verified_by_send') return { key: 'ready', label: 'Lista', text: 'Conectada y verificada' };
    if (account.status === 'active') return { key: 'verify', label: 'Falta prueba', text: 'Conectada; comprueba la entrega' };
    if (account.status === 'reconnect_required') return { key: 'warning', label: 'Reconectar', text: 'La autorización dejó de ser válida' };
    return { key: 'offline', label: 'Desconectada', text: 'No puede enviar propuestas' };
  }

  function deliveryLabel(delivery) {
    return ({ accepted: 'Aceptado por Gmail', failed: 'No enviado', uncertain: 'Confirmación pendiente', sending: 'En proceso', claimed: 'Preparando' })[delivery.status] || 'Sin confirmar';
  }

  function settings() {
    if (uiCache) return uiCache;
    var page = document.getElementById('p-correo') || document.getElementById('p-precios');
    if (!page) return null;
    var host = page.querySelector('#messaging-email-host') || page;
    var shell = node('section', 'gmail-console');

    var head = node('header', 'gmail-console-head');
    var identity = node('div', 'gmail-console-identity');
    var provider = node('span', 'gmail-provider-icon', 'M'); provider.setAttribute('aria-hidden', 'true');
    var copy = node('div'); copy.append(node('span', 'gmail-kicker', 'CUENTAS CONECTADAS'), node('h2', '', 'Remitentes de la clínica'), node('p', '', 'SMYL usa la cuenta predeterminada de cada sucursal y permite cambiarla antes de enviar.'));
    identity.append(provider, copy);
    var headActions = node('div', 'gmail-head-actions');
    var health = node('span', 'gmail-health', 'Consultando…');
    var add = button('Conectar cuenta', 'btn btn-primary gmail-add');
    headActions.append(health, add); head.append(identity, headActions);

    var summary = node('div', 'gmail-summary-strip');
    var accounts = node('div', 'gmail-account-list');
    var empty = node('div', 'gmail-setup-empty');
    var activity = node('section', 'gmail-activity');
    var activityHead = node('header');
    var activityCopy = node('div'); activityCopy.append(node('span', 'gmail-kicker', 'ACTIVIDAD'), node('h3', '', 'Envíos recientes'));
    var activityActions = node('div', 'gmail-activity-actions');
    var filter = document.createElement('select'); filter.className = 'gmail-filter'; filter.setAttribute('aria-label', 'Filtrar envíos por cuenta');
    var refresh = button('Actualizar', 'btn btn-secondary gmail-refresh');
    activityActions.append(filter, refresh); activityHead.append(activityCopy, activityActions);
    var recent = node('div', 'gmail-recent'); activity.append(activityHead, recent);

    var safety = document.createElement('details'); safety.className = 'gmail-safety';
    var safetySummary = document.createElement('summary'); safetySummary.textContent = 'Seguridad y alcance del correo';
    var safetyGrid = node('div', 'gmail-safety-grid');
    [['Sólo envío', 'Google autoriza enviar; SMYL no lee la bandeja ni los contactos.'], ['Acceso privado', 'Viaja el enlace de mySmyl; el código se entrega por separado.'], ['Auditoría mínima', 'Se registra quién envió, la cuenta, la sucursal y el resultado técnico; nunca el cuerpo ni el destinatario.']].forEach(function (item) {
      var cell = node('div'); cell.append(node('strong', '', item[0]), node('span', '', item[1])); safetyGrid.append(cell);
    });
    safety.append(safetySummary, safetyGrid, node('p', 'gmail-safety-note', '“Aceptado por Gmail” confirma la solicitud de envío; no demuestra lectura ni recepción final.'));

    var feedback = node('p', 'gmail-global-feedback'); feedback.setAttribute('role', 'status'); feedback.setAttribute('aria-live', 'polite');
    var dialog = document.createElement('dialog'); dialog.className = 'gmail-manage-dialog';
    shell.append(head, feedback, summary, empty, accounts, activity, safety, dialog); host.append(shell);
    uiCache = { shell: shell, health: health, add: add, feedback: feedback, summary: summary, empty: empty, accounts: accounts, activity: activity, filter: filter, refresh: refresh, recent: recent, dialog: dialog };
    add.onclick = function () { connectGmail(null); };
    refresh.onclick = function () { refreshSettings(); };
    filter.onchange = function () { activityFilter = filter.value; renderActivity(currentData); };
    return uiCache;
  }

  function renderSummary(data) {
    var ui = settings(); if (!ui) return;
    var list = data.connections || [];
    var ready = list.filter(function (item) { return accountState(item).key === 'ready'; }).length;
    var attention = list.filter(function (item) { return !['ready', 'offline'].includes(accountState(item).key); }).length;
    ui.summary.replaceChildren();
    [['Cuentas', list.length], ['Listas para enviar', ready], ['Requieren atención', attention]].forEach(function (item) {
      var stat = node('div', 'gmail-summary-stat'); stat.append(node('strong', '', String(item[1])), node('span', '', item[0])); ui.summary.append(stat);
    });
    ui.summary.hidden = !list.length;
    ui.health.textContent = ready ? ready + (ready === 1 ? ' cuenta lista' : ' cuentas listas') : list.length ? 'Configuración pendiente' : 'Sin cuentas';
    ui.health.dataset.state = ready ? 'ready' : list.length ? 'warning' : 'offline';
  }

  function branchDescription(account, branches) {
    if (account.allBranches) return 'Disponible en todas las sucursales';
    var names = (account.branches || []).map(function (assignment) {
      var branch = branches.find(function (item) { return item.id === assignment.branchId; });
      return branch ? branch.name + (assignment.isDefault ? ' · predeterminada' : '') : '';
    }).filter(Boolean);
    return names.length ? names.join(', ') : 'Sin sucursales asignadas';
  }

  function renderAccounts(data) {
    var ui = settings(); if (!ui) return;
    var list = data.connections || [];
    var caps = data.capabilities || {};
    ui.accounts.replaceChildren(); ui.empty.replaceChildren();
    ui.add.hidden = !caps.canManage || data.providerConfigured === false;
    ui.add.disabled = busy;
    if (!list.length) {
      var icon = node('span', 'gmail-setup-icon', 'M');
      var copy = node('div'); copy.append(node('h3', '', caps.canManage ? 'Conecta el primer correo de la clínica' : 'Todavía no hay cuentas disponibles'), node('p', '', caps.canManage ? 'Google pedirá permiso únicamente para identificar la cuenta y enviar mensajes. Después podrás asignarla a una o varias sucursales.' : 'Pide a un administrador global que conecte y asigne una cuenta de correo.'));
      ui.empty.append(icon, copy);
      if (caps.canManage && data.providerConfigured !== false) ui.empty.append(button('Conectar con Google', 'btn btn-primary', function () { connectGmail(null); }));
      ui.empty.hidden = false; ui.activity.hidden = !(data.deliveries || []).length;
      return;
    }
    ui.empty.hidden = true; ui.activity.hidden = false;
    list.forEach(function (account) {
      var state = accountState(account);
      var card = node('article', 'gmail-account-card'); card.dataset.state = state.key;
      var top = node('div', 'gmail-account-top');
      var mark = node('span', 'gmail-account-mark', (account.displayName || account.senderEmail || 'G').trim().charAt(0).toUpperCase());
      var name = node('div', 'gmail-account-name');
      var title = node('div'); title.append(node('h3', '', account.displayName || 'Cuenta de la clínica'));
      if (account.isTenantDefault) title.append(node('span', 'gmail-default-chip', 'Predeterminada'));
      name.append(title, node('p', '', account.senderEmail));
      var badge = node('span', 'gmail-account-status', state.label); badge.dataset.state = state.key;
      top.append(mark, name, badge);
      var branch = node('p', 'gmail-account-branch', branchDescription(account, data.branches || []));
      var meta = node('div', 'gmail-account-meta');
      var verified = node('span'); verified.append(node('small', '', 'Última prueba'), node('strong', '', formatDate(account.lastVerifiedAt)));
      var status = node('span'); status.append(node('small', '', 'Estado'), node('strong', '', state.text));
      meta.append(verified, status);
      var actions = node('div', 'gmail-account-actions');
      if (caps.canManage) {
        if (state.key === 'verify') actions.append(button('Enviar prueba', 'btn btn-primary', function () { testConnection(account); }));
        if (state.key === 'warning' || state.key === 'offline') actions.append(button('Reconectar', 'btn btn-primary', function () { connectGmail(account); }));
        actions.append(button('Administrar', 'btn btn-secondary', function () { openManager(account); }));
      }
      card.append(top, branch, meta, actions); ui.accounts.append(card);
    });
  }

  function renderActivity(data) {
    var ui = settings(); if (!ui || !data) return;
    var connections = data.connections || [];
    var selected = ui.filter.value || activityFilter;
    ui.filter.replaceChildren();
    var all = document.createElement('option'); all.value = 'all'; all.textContent = 'Todas las cuentas'; ui.filter.append(all);
    connections.forEach(function (account) { var option = document.createElement('option'); option.value = String(account.id); option.textContent = account.senderEmail; ui.filter.append(option); });
    ui.filter.value = connections.some(function (account) { return String(account.id) === selected; }) ? selected : 'all';
    activityFilter = ui.filter.value;
    var deliveries = (data.deliveries || []).filter(function (item) { return activityFilter === 'all' || String(item.connectionId) === activityFilter; });
    ui.recent.replaceChildren();
    if (!deliveries.length) {
      var empty = node('div', 'gmail-activity-empty'); empty.append(node('span', '', '✉'), node('strong', '', 'Todavía no hay envíos'), node('p', '', 'Cuando compartas una propuesta, el resultado aparecerá aquí.')); ui.recent.append(empty); return;
    }
    deliveries.forEach(function (delivery) {
      var row = node('article', 'gmail-delivery-row'); row.dataset.status = delivery.status;
      var patient = node('div', 'gmail-delivery-primary'); patient.append(node('strong', '', delivery.patientName || 'Paciente'), node('span', '', 'Propuesta v' + (delivery.shareVersion || '—')));
      var route = node('div', 'gmail-delivery-route'); route.append(node('strong', '', delivery.senderEmail || 'Cuenta'), node('span', '', delivery.branchName || 'Sin sucursal'));
      var audit = node('div', 'gmail-delivery-audit'); audit.append(node('strong', '', delivery.actorName || 'Equipo'), node('span', '', formatDate(delivery.acceptedAt || delivery.failedAt || delivery.createdAt)));
      var status = node('span', 'gmail-delivery-status', deliveryLabel(delivery));
      row.append(patient, route, audit, status); ui.recent.append(row);
    });
  }

  function renderSettings(data, message) {
    currentData = data;
    var ui = settings(); if (!ui) return;
    ui.shell.dataset.state = 'ready'; ui.feedback.textContent = message || '';
    renderSummary(data); renderAccounts(data); renderActivity(data);
  }

  function renderFailure(error) {
    var ui = settings(); if (!ui) return;
    currentData = null; ui.shell.dataset.state = 'error'; ui.health.textContent = 'Requiere atención'; ui.health.dataset.state = 'error';
    ui.summary.hidden = true; ui.accounts.replaceChildren(); ui.empty.hidden = false; ui.empty.replaceChildren(); ui.activity.hidden = true;
    var title = error?.status === 403 ? 'Tu rol no puede consultar el correo' : error?.data?.code === 'schema_not_ready' ? 'Falta instalar la actualización multicuenta' : 'No pudimos consultar las cuentas';
    var detail = error?.status === 403 ? 'La actividad de correo requiere permiso de lectura de Mensajería.' : error?.data?.code === 'schema_not_ready' ? 'La interfaz está lista, pero el servidor todavía necesita la migración de varias cuentas.' : 'Comprueba la conexión y vuelve a intentarlo. No se envió ningún mensaje.';
    var copy = node('div'); copy.append(node('h3', '', title), node('p', '', detail)); ui.empty.append(node('span', 'gmail-setup-icon', '!'), copy, button('Volver a comprobar', 'btn btn-primary', function () { refreshSettings(); }));
  }

  async function refreshSettings(message) {
    var ui = settings(); if (!ui || busy) return;
    busy = true; ui.refresh.disabled = true; ui.add.disabled = true; ui.health.textContent = 'Consultando…'; ui.feedback.textContent = message || '';
    try { renderSettings(await call('gmail-connection', { action: 'status' }), message); }
    catch (error) { renderFailure(error); }
    finally { busy = false; ui.refresh.disabled = false; if (currentData?.capabilities?.canManage) ui.add.disabled = false; }
  }

  async function connectGmail(account) {
    if (busy) return;
    var ui = settings(); busy = true; ui.feedback.textContent = account ? 'Abriendo Google para reconectar ' + account.senderEmail + '…' : 'Abriendo Google para conectar otra cuenta…';
    try {
      var data = await call('gmail-oauth-start', { intent: account ? 'reconnect' : 'connect', connectionId: account?.id || null });
      if (!/^https:\/\/accounts\.google\.com\//.test(data.authorizeUrl || '')) throw new Error('INVALID_URL');
      location.assign(data.authorizeUrl);
    } catch (error) { busy = false; renderFailure(error); }
  }

  async function testConnection(account) {
    if (busy) return;
    var ui = settings(); busy = true; ui.feedback.textContent = 'Enviando una prueba a ' + account.senderEmail + ' sin datos de pacientes…';
    try { await call('gmail-connection', { action: 'test', connectionId: account.id }); busy = false; await refreshSettings('Prueba aceptada por Gmail. Revisa la bandeja de ' + account.senderEmail + '.'); }
    catch (error) { busy = false; ui.feedback.textContent = error.message || 'No se pudo completar la prueba.'; await refreshSettings(ui.feedback.textContent); }
  }

  function openManager(account) {
    var ui = settings(); if (!ui || !currentData?.capabilities?.canManage) return;
    var dialog = ui.dialog; dialog.replaceChildren();
    var head = node('header', 'gmail-dialog-head');
    var copy = node('div'); copy.append(node('span', 'gmail-kicker', 'ADMINISTRAR CUENTA'), node('h2', '', account.senderEmail), node('p', '', 'Define dónde puede usarse y cuándo debe seleccionarse automáticamente.'));
    var close = button('Cerrar', 'btn btn-secondary', function () { dialog.close(); }); head.append(copy, close);
    var form = document.createElement('form'); form.className = 'gmail-account-form'; form.method = 'dialog';
    var label = document.createElement('label'); label.append(node('span', '', 'Nombre visible'));
    var input = document.createElement('input'); input.type = 'text'; input.maxLength = 120; input.value = account.displayName || ''; input.placeholder = 'Ej. Clínica Guadalupe'; label.append(input);
    var tenantDefault = document.createElement('label'); tenantDefault.className = 'gmail-check-row';
    var tenantCheck = document.createElement('input'); tenantCheck.type = 'checkbox'; tenantCheck.checked = account.isTenantDefault === true; tenantDefault.append(tenantCheck, node('span', '', 'Usar como cuenta general cuando una sucursal no tenga otra predeterminada'));
    var allRow = document.createElement('label'); allRow.className = 'gmail-check-row';
    var allCheck = document.createElement('input'); allCheck.type = 'checkbox'; allCheck.checked = account.allBranches === true; allRow.append(allCheck, node('span', '', 'Disponible en todas las sucursales'));
    var branchBox = node('fieldset', 'gmail-branch-settings'); var legend = document.createElement('legend'); legend.textContent = 'Sucursales asignadas'; branchBox.append(legend);
    var assignmentMap = new Map((account.branches || []).map(function (item) { return [item.branchId, item]; }));
    (currentData.branches || []).forEach(function (branch) {
      var row = node('div', 'gmail-branch-row');
      var assignLabel = document.createElement('label'); var assign = document.createElement('input'); assign.type = 'checkbox'; assign.value = branch.id; assign.checked = account.allBranches || assignmentMap.has(branch.id); assign.dataset.assignment = 'true'; assignLabel.append(assign, node('span', '', branch.name));
      var defaultLabel = document.createElement('label'); defaultLabel.className = 'gmail-branch-default'; var preferred = document.createElement('input'); preferred.type = 'checkbox'; preferred.value = branch.id; preferred.checked = assignmentMap.get(branch.id)?.isDefault === true; preferred.dataset.branchDefault = 'true'; defaultLabel.append(preferred, node('span', '', 'Predeterminada'));
      preferred.onchange = function () { if (preferred.checked) assign.checked = true; };
      assign.onchange = function () { if (!assign.checked) preferred.checked = false; };
      row.append(assignLabel, defaultLabel); branchBox.append(row);
    });
    function syncBranches() { branchBox.hidden = allCheck.checked; }
    allCheck.onchange = syncBranches; syncBranches();
    var feedback = node('p', 'gmail-dialog-feedback'); feedback.setAttribute('role', 'status');
    var actions = node('footer', 'gmail-dialog-actions');
    var disconnect = button('Desconectar cuenta', 'btn btn-tertiary gmail-danger', function () { disconnectConnection(account, dialog); });
    var save = button('Guardar cambios', 'btn btn-primary', async function () {
      if (busy) return;
      var branchIds = Array.from(branchBox.querySelectorAll('[data-assignment]:checked')).map(function (item) { return item.value; });
      var defaultBranchIds = Array.from(branchBox.querySelectorAll('[data-branch-default]:checked')).map(function (item) { return item.value; });
      busy = true; save.disabled = true; feedback.textContent = 'Guardando…';
      try {
        await call('gmail-connection', { action: 'save', connectionId: account.id, displayName: input.value, allBranches: allCheck.checked, isTenantDefault: tenantCheck.checked, branchIds: branchIds, defaultBranchIds: defaultBranchIds });
        dialog.close(); busy = false; await refreshSettings('Configuración guardada.');
      } catch (error) { busy = false; save.disabled = false; feedback.textContent = error.message || 'No se pudieron guardar los cambios.'; }
    });
    actions.append(disconnect, save); form.append(label, tenantDefault, allRow, branchBox, feedback, actions); dialog.append(head, form); dialog.showModal();
  }

  async function disconnectConnection(account, dialog) {
    if (busy || !confirm('¿Desconectar ' + account.senderEmail + '? Las demás cuentas seguirán funcionando.')) return;
    busy = true;
    try { var result = await call('gmail-connection', { action: 'disconnect', connectionId: account.id }); dialog.close(); busy = false; await refreshSettings(result.googleRevocationConfirmed ? 'Cuenta desconectada.' : 'Cuenta desconectada en SMYL; Google no confirmó la revocación remota.'); }
    catch (error) { busy = false; var feedback = dialog.querySelector('.gmail-dialog-feedback'); if (feedback) feedback.textContent = error.message || 'No se pudo desconectar la cuenta.'; }
  }

  function openSettings() {
    window.MySmylPortal?.close?.(true); window.ir?.('correo'); setTimeout(function () { refreshSettings(); }, 0);
  }

  function deliveryCopy(delivery) {
    if (delivery?.status === 'accepted') return 'Gmail aceptó el envío. Esto no confirma entrega ni lectura.';
    if (delivery?.status === 'failed') return 'No se envió. Revisa la causa antes de intentarlo otra vez.';
    if (delivery?.status === 'uncertain' || delivery?.status === 'sending') return 'No pudimos confirmar el resultado. Comprueba la actividad antes de volver a intentar.';
    return 'Preparando el envío…';
  }

  function createDeliveryAction(options) {
    var section = node('section', 'gmail-delivery');
    var head = node('div', 'gmail-delivery-head'); var headCopy = node('div'); headCopy.append(node('span', 'gmail-kicker', 'ENTREGA SEGURA'), node('h2', '', 'Enviar por correo'));
    var state = node('span', 'gmail-delivery-chip', 'Comprobando…'); head.append(headCopy, state);
    var route = node('div', 'gmail-send-route');
    var copy = node('p', 'portal-hint', 'SMYL enviará únicamente el enlace privado. Entrega el código de acceso por separado.');
    var consentLabel = node('label', 'portal-check gmail-consent'); var consent = node('input'); consent.type = 'checkbox'; consentLabel.append(consent, node('span', '', 'Confirmo que el correo del expediente pertenece a este paciente y autorizo este envío.'));
    var actions = node('div', 'gmail-delivery-actions'); var send = node('button', 'ms-primary', 'Enviar propuesta'); send.type = 'button'; send.disabled = true;
    var status = node('p', 'gmail-delivery-feedback', 'Buscando el remitente de la sucursal…'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    actions.append(send); section.append(head, route, copy, consentLabel, actions, status);
    var connections = []; var selectedId = ''; var idempotencyKey = null; var last = null; var sending = false;
    function update() { send.disabled = sending || !consent.checked || !selectedId || ['accepted', 'uncertain', 'sending'].includes(last?.status); }
    consent.onchange = update;
    async function load() {
      try {
        var data = await call('gmail-connection', { action: 'resolve', shareId: options.shareId });
        connections = data.connections || []; selectedId = data.recommendedConnectionId || connections[0]?.id || '';
        route.replaceChildren();
        if (!connections.length) {
          state.textContent = 'Sin cuenta disponible'; status.textContent = 'No hay una cuenta verificada para esta sucursal.'; consentLabel.hidden = true;
          actions.replaceChildren(button('Abrir correo', 'mp-secondary', openSettings)); return;
        }
        var routeCopy = node('div'); routeCopy.append(node('span', '', 'Se enviará desde'), node('strong', '', connections.find(function (item) { return item.id === selectedId; })?.senderEmail || 'Cuenta de la clínica'));
        route.append(routeCopy);
        if (connections.length > 1) {
          var select = document.createElement('select'); select.setAttribute('aria-label', 'Cuenta remitente');
          connections.forEach(function (item) { var option = document.createElement('option'); option.value = item.id; option.textContent = (item.displayName ? item.displayName + ' · ' : '') + item.senderEmail; select.append(option); });
          select.value = selectedId; select.onchange = function () { selectedId = select.value; idempotencyKey = null; routeCopy.querySelector('strong').textContent = connections.find(function (item) { return item.id === selectedId; })?.senderEmail || 'Cuenta de la clínica'; update(); };
          route.append(select);
        }
        if (data.branch?.name) route.append(node('small', '', 'Sucursal: ' + data.branch.name));
        state.textContent = 'Listo'; status.textContent = 'Remitente verificado y disponible.'; update();
      } catch (error) { state.textContent = 'Sin confirmar'; status.textContent = error.message || 'No pudimos consultar el correo. No se envió nada.'; send.hidden = true; consentLabel.hidden = true; }
    }
    send.onclick = async function () {
      if (sending || !consent.checked || !selectedId) return;
      sending = true; if (!idempotencyKey) idempotencyKey = crypto.randomUUID(); send.textContent = last?.status === 'failed' ? 'Reintentando…' : 'Enviando…'; update();
      try {
        var result = await call('gmail-send-proposal', { shareId: options.shareId, token: options.token, connectionId: selectedId, idempotencyKey: idempotencyKey, consentConfirmed: true });
        last = result.delivery; status.textContent = deliveryCopy(last); state.textContent = last.status === 'accepted' ? 'Aceptado por Gmail' : 'Comprobar estado';
        if (last.status === 'failed') { idempotencyKey = null; send.textContent = 'Intentar de nuevo'; } else send.textContent = last.status === 'accepted' ? 'Envío aceptado' : 'Comprobar actividad';
      } catch (error) {
        last = error.data?.delivery || last; var code = error.data?.code || '';
        if (error.status === 412) { status.textContent = 'La cuenta o el enlace requiere revisión.'; send.textContent = 'Configurar correo'; send.onclick = openSettings; }
        else if (code === 'invalid_recipient') { status.textContent = 'El expediente no tiene un correo válido. Corrígelo antes de enviar.'; idempotencyKey = null; send.textContent = 'Revisar correo'; }
        else if (code === 'request_uncertain') { status.textContent = deliveryCopy(last || { status: 'uncertain' }); send.textContent = 'Comprobar actividad'; }
        else if (error.status === 429) { status.textContent = 'Se alcanzó el límite de seguridad. Intenta más tarde.'; idempotencyKey = null; send.textContent = 'Intentar más tarde'; }
        else { status.textContent = 'No se envió. Revisa la cuenta e inténtalo nuevamente.'; idempotencyKey = null; send.textContent = 'Intentar de nuevo'; }
      } finally { sending = false; update(); }
    };
    load(); return section;
  }

  function init() {
    var ui = settings(); if (!ui) return;
    var page = document.getElementById('p-correo') || document.getElementById('p-precios');
    if (page) new MutationObserver(function () { if (page.classList.contains('activa')) refreshSettings(); }).observe(page, { attributes: true, attributeFilter: ['class'] });
    var current = new URL(location.href); var result = current.searchParams.get('gmail');
    if (result) {
      current.searchParams.delete('gmail'); history.replaceState(null, '', current.pathname + current.search + current.hash);
      setTimeout(function () { window.ir?.('correo'); refreshSettings(result === 'connected' ? 'Cuenta conectada. Envía una prueba para dejarla lista.' : result === 'denied' ? 'Cancelaste la autorización. No se guardó ningún permiso.' : 'La conexión no se completó. Intenta de nuevo.'); }, 0);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.SmylGmail = { createDeliveryAction: createDeliveryAction, refreshSettings: refreshSettings, openSettings: openSettings };
})();
