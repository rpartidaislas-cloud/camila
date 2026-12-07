/* Correo de propuestas SMYL. OAuth y envíos se ejecutan exclusivamente en Edge Functions. */
(function () {
  'use strict';

  var SENDER = 'apps@smyldesign.ai';
  var settingsCard = null;
  var settingsBusy = false;
  var currentConnection = null;

  function node(tag, className, text) {
    var element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
  }

  function endpoint(name) {
    return (window.SUPA_URL || 'https://rpxshsiwoxdbuevjjpfw.supabase.co') + '/functions/v1/' + name;
  }

  async function sessionToken() {
    var result = await window.sb?.auth?.getSession?.();
    var token = result?.data?.session?.access_token;
    if (!token) {
      var error = new Error('SESSION_REQUIRED');
      error.status = 401;
      throw error;
    }
    return token;
  }

  async function call(name, payload) {
    var bearer = await sessionToken();
    var response = await fetch(endpoint(name), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + bearer, apikey: window.SUPA_KEY || '', 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store'
    });
    var data = {};
    try { data = await response.json(); } catch (_) {}
    if (!response.ok) {
      var error = new Error(data.error || 'UNAVAILABLE');
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  function formatDate(value) {
    if (!value || !Number.isFinite(Date.parse(value))) return 'Sin registro';
    return new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
  }

  function connectionView(data) {
    var connection = data?.connection || { status: 'not_connected', identityStatus: 'unavailable' };
    if (data?.providerConfigured === false) return {
      key: 'setup_pending', label: 'Falta activar el servicio', title: 'El servicio seguro todavía no está listo',
      detail: 'La aplicación está preparada, pero el administrador debe completar la autorización de Google antes de conectar el remitente.'
    };
    if (connection.status === 'active' && connection.identityStatus === 'verified_by_send') return {
      key: 'ready', label: 'Listo para enviar', title: 'Correo conectado y verificado',
      detail: 'Las propuestas autorizadas pueden enviarse desde ' + SENDER + '.'
    };
    if (connection.status === 'active') return {
      key: 'verify', label: 'Requiere una prueba', title: 'Correo conectado; falta comprobar la entrega',
      detail: 'Envía una prueba al propio remitente antes de usarlo con pacientes.'
    };
    if (connection.status === 'reconnect_required') return {
      key: 'warning', label: 'Necesita reconexión', title: 'La autorización dejó de ser válida',
      detail: 'Vuelve a autorizar Gmail. Ninguna propuesta se enviará hasta completar este paso.'
    };
    return {
      key: 'offline', label: 'Sin conectar', title: 'Conecta el remitente de SMYL',
      detail: 'Google pedirá únicamente permiso para enviar correo desde ' + SENDER + '.'
    };
  }

  function errorView(error) {
    var code = error?.data?.code || '';
    if (error?.status === 401) return { title: 'Tu sesión venció', detail: 'Vuelve a iniciar sesión para consultar el correo.', code: 'session' };
    if (error?.status === 403) return { title: 'Acceso restringido', detail: error.message || 'Sólo la persona propietaria puede administrar el remitente.', code: 'permission' };
    if (code === 'schema_not_ready') return { title: 'Falta instalar la integración', detail: 'La pantalla ya está preparada, pero las tablas de correo aún no están activas en el servidor.', code: 'setup' };
    if (code === 'provider_not_configured') return { title: 'Falta activar Google', detail: 'El administrador debe completar las credenciales y la verificación OAuth de Gmail.', code: 'setup' };
    return { title: 'No pudimos consultar el correo', detail: 'Comprueba tu conexión y vuelve a intentarlo. No se envió ningún mensaje.', code: 'network' };
  }

  function settings() {
    if (settingsCard) return settingsCard;
    var page = document.getElementById('p-correo') || document.getElementById('p-precios');
    if (!page) return null;
    var host = page.querySelector('#messaging-email-host') || page;
    var card = node('section', 'card gmail-settings');
    var header = node('header', 'gmail-settings-head');
    var identity = node('div', 'gmail-heading');
    var icon = node('span', 'gmail-icon', '@');
    var headingCopy = node('div');
    headingCopy.append(node('span', 'gmail-kicker', 'CORREO TRANSACCIONAL'), node('h2', '', 'Correo de propuestas'), node('p', '', 'Entrega accesos privados de mySmyl con confirmación humana.'));
    var badge = node('span', 'gmail-badge', 'Consultando…');
    identity.append(icon, headingCopy); header.append(identity, badge);

    var body = node('div', 'gmail-settings-body');
    var summary = node('section', 'gmail-summary');
    var state = node('h3', 'gmail-state', 'Comprobando la conexión…');
    state.setAttribute('role', 'status'); state.setAttribute('aria-live', 'polite');
    var detail = node('p', 'gmail-detail', 'El remitente y los permisos se validan en el servidor.');
    var facts = node('dl', 'gmail-facts');
    var actions = node('div', 'gmail-actions');
    var feedback = node('p', 'gmail-feedback');
    feedback.setAttribute('role', 'status'); feedback.setAttribute('aria-live', 'polite');
    summary.append(state, detail, facts, actions, feedback);

    var readiness = node('aside', 'gmail-readiness');
    readiness.append(node('span', 'gmail-kicker', 'LISTO PARA OPERAR'), node('h3', '', 'Tres controles antes de enviar'));
    var steps = node('ol');
    [
      ['1', 'Conexión privada', 'El permiso queda cifrado en el servidor.'],
      ['2', 'Prueba de entrega', 'Se comprueba el remitente sin usar datos de pacientes.'],
      ['3', 'Confirmación por propuesta', 'Cada envío requiere autorización explícita del equipo.']
    ].forEach(function (item) {
      var row = node('li'); var copy = node('div');
      copy.append(node('strong', '', item[1]), node('span', '', item[2])); row.append(node('i', '', item[0]), copy); steps.append(row);
    });
    readiness.append(steps);
    var top = node('div', 'gmail-top'); top.append(summary, readiness); body.append(top);

    var activity = node('section', 'gmail-activity');
    var activityHead = node('header'); var activityTitle = node('div');
    activityTitle.append(node('span', 'gmail-kicker', 'ACTIVIDAD'), node('h3', '', 'Envíos recientes'));
    var refresh = node('button', 'btn btn-secondary gmail-refresh', 'Actualizar'); refresh.type = 'button';
    refresh.onclick = function () { refreshSettings(); };
    activityHead.append(activityTitle, refresh);
    var recent = node('div', 'gmail-recent'); activity.append(activityHead, recent); body.append(activity);
    card.append(header, body); host.append(card);
    settingsCard = { card: card, badge: badge, state: state, detail: detail, facts: facts, actions: actions, feedback: feedback, recent: recent, refresh: refresh };
    return settingsCard;
  }

  function addFact(list, label, value) {
    var item = node('div'); item.append(node('dt', '', label), node('dd', '', value)); list.append(item);
  }

  function button(label, className, handler) {
    var result = node('button', className, label); result.type = 'button'; result.onclick = handler; return result;
  }

  function deliveryLabel(delivery) {
    return ({ accepted: 'Aceptado por Gmail', failed: 'No enviado', uncertain: 'Confirmación pendiente', sending: 'En proceso', claimed: 'Preparando' })[delivery.status] || 'Sin confirmar';
  }

  function renderActivity(ui, deliveries) {
    ui.recent.replaceChildren();
    if (!deliveries?.length) {
      var empty = node('div', 'gmail-empty');
      empty.append(node('span', '', '✉'), node('strong', '', 'Todavía no hay envíos'), node('p', '', 'Cuando compartas una propuesta por correo, su resultado aparecerá aquí.'));
      ui.recent.append(empty); return;
    }
    deliveries.forEach(function (delivery) {
      var row = node('article', 'gmail-delivery-row'); row.dataset.status = delivery.status;
      var mark = node('span', 'gmail-delivery-mark', delivery.status === 'accepted' ? '✓' : delivery.status === 'failed' ? '!' : '…');
      var copy = node('div', 'gmail-delivery-copy');
      copy.append(node('strong', '', delivery.patientName || 'Paciente'), node('span', '', 'Propuesta v' + (delivery.shareVersion || '—') + ' · ' + formatDate(delivery.acceptedAt || delivery.failedAt || delivery.createdAt)));
      var status = node('span', 'gmail-delivery-status', deliveryLabel(delivery));
      row.append(mark, copy, status); ui.recent.append(row);
    });
  }

  function renderSettings(data, message) {
    var ui = settings(); if (!ui) return;
    var connection = data.connection || { status: 'not_connected', senderEmail: SENDER, identityStatus: 'unavailable' };
    currentConnection = connection;
    var view = connectionView(data);
    ui.card.dataset.state = view.key; ui.badge.textContent = view.label;
    ui.state.textContent = view.title; ui.detail.textContent = view.detail;
    ui.facts.replaceChildren();
    addFact(ui.facts, 'Remitente', connection.senderEmail || SENDER);
    addFact(ui.facts, 'Última verificación', formatDate(connection.lastVerifiedAt));
    addFact(ui.facts, 'Alcance', 'Sólo enlaces privados de mySmyl');
    ui.actions.replaceChildren();
    if (data.providerConfigured !== false && connection.status !== 'active') {
      ui.actions.append(button(connection.status === 'reconnect_required' ? 'Reconectar Gmail' : 'Conectar Gmail', 'btn btn-primary', function () { connectGmail(connection.status === 'reconnect_required'); }));
    }
    if (data.providerConfigured !== false && connection.status === 'active') {
      ui.actions.append(button(connection.identityStatus === 'verified_by_send' ? 'Repetir prueba' : 'Enviar prueba', 'btn btn-primary', testConnection));
      ui.actions.append(button('Reconectar', 'btn btn-secondary', function () { connectGmail(true); }));
      ui.actions.append(button('Desconectar', 'btn btn-tertiary gmail-disconnect', disconnectGmail));
    }
    ui.feedback.textContent = message || '';
    renderActivity(ui, data.deliveries || []);
  }

  function renderFailure(error) {
    var ui = settings(); if (!ui) return;
    var view = errorView(error); ui.card.dataset.state = 'error'; ui.badge.textContent = 'Requiere atención';
    ui.state.textContent = view.title; ui.detail.textContent = view.detail; ui.facts.replaceChildren();
    addFact(ui.facts, 'Remitente previsto', SENDER); addFact(ui.facts, 'Resultado', 'No se envió ningún correo');
    ui.actions.replaceChildren(button('Volver a comprobar', 'btn btn-primary', function () { refreshSettings(); }));
    ui.feedback.textContent = ''; renderActivity(ui, []);
  }

  async function refreshSettings(message) {
    var ui = settings(); if (!ui || settingsBusy) return;
    var owner = window.miRolEquipo === 'dueño';
    ui.card.hidden = false;
    if (!owner) {
      ui.card.dataset.state = 'restricted'; ui.badge.textContent = 'Sólo propietario';
      ui.state.textContent = 'Administración restringida'; ui.detail.textContent = 'La persona propietaria de la clínica configura el remitente y consulta el historial de envíos.';
      ui.facts.replaceChildren(); ui.actions.replaceChildren(); renderActivity(ui, []); return;
    }
    settingsBusy = true; ui.refresh.disabled = true; ui.badge.textContent = 'Consultando…'; ui.feedback.textContent = message || '';
    try { renderSettings(await call('gmail-connection', { action: 'status' }), message); }
    catch (error) { renderFailure(error); }
    finally { settingsBusy = false; ui.refresh.disabled = false; }
  }

  async function connectGmail(reconnect) {
    var ui = settings(); if (!ui || settingsBusy) return;
    settingsBusy = true; ui.actions.querySelectorAll('button').forEach(function (item) { item.disabled = true; });
    ui.feedback.textContent = 'Abriendo la autorización segura de Google…';
    try {
      var data = await call('gmail-oauth-start', { intent: reconnect ? 'reconnect' : 'connect' });
      if (!/^https:\/\/accounts\.google\.com\//.test(data.authorizeUrl || '')) throw new Error('INVALID_URL');
      location.assign(data.authorizeUrl);
    } catch (error) {
      settingsBusy = false; renderFailure(error);
    }
  }

  async function testConnection() {
    var ui = settings(); if (!ui || settingsBusy) return;
    settingsBusy = true; ui.feedback.textContent = 'Enviando una prueba sin datos de pacientes…';
    ui.actions.querySelectorAll('button').forEach(function (item) { item.disabled = true; });
    try { await call('gmail-connection', { action: 'test' }); settingsBusy = false; await refreshSettings('Prueba aceptada por Gmail. Revisa la bandeja de ' + SENDER + '.'); }
    catch (error) { settingsBusy = false; renderFailure(error); }
  }

  async function disconnectGmail() {
    if (settingsBusy || !currentConnection || !confirm('¿Desconectar el correo? Las propuestas dejarán de enviarse hasta autorizarlo de nuevo.')) return;
    var ui = settings(); settingsBusy = true; ui.feedback.textContent = 'Desconectando Gmail…';
    try {
      var result = await call('gmail-connection', { action: 'disconnect' });
      settingsBusy = false;
      await refreshSettings(result.googleRevocationConfirmed ? 'Correo desconectado.' : 'Correo desconectado en SMYL; Google no confirmó la revocación remota.');
    } catch (error) { settingsBusy = false; renderFailure(error); }
  }

  function openSettings() {
    window.MySmylPortal?.close?.(true);
    window.ir?.('correo');
    setTimeout(function () { refreshSettings(); }, 0);
  }

  function deliveryCopy(delivery) {
    if (delivery?.status === 'accepted') return 'Gmail aceptó el envío. Esto no confirma entrega ni lectura.';
    if (delivery?.status === 'failed') return 'No se envió. Revisa la causa antes de intentarlo otra vez.';
    if (delivery?.status === 'uncertain' || delivery?.status === 'sending') return 'No pudimos confirmar el resultado. Comprueba la actividad antes de volver a intentar.';
    return 'Preparando el envío…';
  }

  function createDeliveryAction(options) {
    var section = node('section', 'gmail-delivery');
    var head = node('div', 'gmail-delivery-head');
    var headCopy = node('div'); headCopy.append(node('span', 'gmail-kicker', 'ENTREGA SEGURA'), node('h2', '', 'Enviar por correo'));
    var state = node('span', 'gmail-delivery-chip', 'Comprobando…'); head.append(headCopy, state);
    var copy = node('p', 'portal-hint', 'SMYL enviará únicamente el enlace privado. Entrega el código de acceso por separado.');
    var consentLabel = node('label', 'portal-check gmail-consent'); var consent = node('input'); consent.type = 'checkbox';
    consentLabel.append(consent, node('span', '', 'Confirmo que el correo del expediente pertenece a este paciente y autorizo este envío.'));
    var actions = node('div', 'gmail-delivery-actions');
    var send = node('button', 'ms-primary', 'Enviar propuesta'); send.type = 'button'; send.disabled = true;
    var status = node('p', 'gmail-delivery-feedback', 'Consultando el remitente…'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    actions.append(send); section.append(head, copy, consentLabel, actions, status);
    var connection = null; var idempotencyKey = null; var last = null; var busy = false;
    function update() { send.disabled = busy || !consent.checked || connection?.status !== 'active' || ['accepted', 'uncertain', 'sending'].includes(last?.status); }
    consent.onchange = update;
    async function load() {
      try {
        var data = await call('gmail-connection', { action: 'status' }); connection = data.connection;
        if (connection.status !== 'active') {
          state.textContent = 'No conectado'; status.textContent = 'Configura el correo antes de enviar.';
          var setup = node('button', 'mp-secondary', 'Configurar correo'); setup.type = 'button'; setup.onclick = openSettings;
          actions.replaceChildren(setup); consentLabel.hidden = true;
        } else {
          state.textContent = connection.identityStatus === 'verified_by_send' ? 'Listo' : 'Prueba pendiente';
          status.textContent = connection.identityStatus === 'verified_by_send' ? 'El remitente está verificado y listo.' : 'La conexión está activa; recomendamos realizar una prueba desde Correo.';
          update();
        }
      } catch (_) { state.textContent = 'Sin confirmar'; status.textContent = 'No pudimos consultar el correo. No se envió nada.'; send.hidden = true; consentLabel.hidden = true; }
    }
    send.onclick = async function () {
      if (busy || !consent.checked || connection?.status !== 'active') return;
      busy = true; if (!idempotencyKey) idempotencyKey = crypto.randomUUID(); send.textContent = last?.status === 'failed' ? 'Reintentando…' : 'Enviando…'; update();
      try {
        var result = await call('gmail-send-proposal', { shareId: options.shareId, token: options.token, idempotencyKey: idempotencyKey, consentConfirmed: true });
        last = result.delivery; status.textContent = deliveryCopy(last); state.textContent = last.status === 'accepted' ? 'Aceptado por Gmail' : 'Comprobar estado';
        if (last.status === 'failed') { idempotencyKey = null; send.textContent = 'Intentar de nuevo'; } else send.textContent = last.status === 'accepted' ? 'Envío aceptado' : 'Comprobar actividad';
      } catch (error) {
        last = error.data?.delivery || last; var code = error.data?.code || '';
        if (error.status === 412) { connection.status = 'reconnect_required'; status.textContent = 'La autorización venció o el enlace requiere revisión.'; send.textContent = 'Configurar correo'; send.onclick = openSettings; }
        else if (code === 'invalid_recipient') { status.textContent = 'El expediente no tiene un correo válido. Corrígelo antes de enviar.'; idempotencyKey = null; send.textContent = 'Revisar correo'; }
        else if (code === 'request_uncertain') { status.textContent = deliveryCopy(last || { status: 'uncertain' }); send.textContent = 'Comprobar actividad'; }
        else if (error.status === 429) { status.textContent = 'Se alcanzó el límite de seguridad. Intenta más tarde.'; idempotencyKey = null; send.textContent = 'Intentar más tarde'; }
        else { status.textContent = 'No se envió. Revisa la conexión e inténtalo nuevamente.'; idempotencyKey = null; send.textContent = 'Intentar de nuevo'; }
      } finally { busy = false; update(); }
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
      setTimeout(function () { window.ir?.('correo'); refreshSettings(result === 'connected' ? 'Gmail quedó conectado. Envía una prueba para completar la verificación.' : result === 'denied' ? 'Cancelaste la autorización. No se guardó ningún permiso.' : 'La conexión no se completó. Intenta de nuevo.'); }, 0);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.SmylGmail = { createDeliveryAction: createDeliveryAction, refreshSettings: refreshSettings, openSettings: openSettings };
})();
