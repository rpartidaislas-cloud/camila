/* SMYL · Sucursal de UN paciente: asignarla (si no tiene) o trasladarla (si ya tiene) desde su ficha o desde su chat.
 *
 * Solo cambia la sucursal de registro del paciente; nunca toca historia clínica. Quién puede hacerlo y hacia dónde lo decide
 * el servidor (smyl_set_patient_branch): aquí la lista solo ayuda a elegir y los avisos del servidor se muestran tal cual.
 */
(function () {
  'use strict';

  var cache = { tenant: null, rows: null, promise: null };
  var openDialog = null;

  function node(tag, cls, text) {
    var element = document.createElement(tag);
    if (cls) element.className = cls;
    if (text != null) element.textContent = text;
    return element;
  }

  function scope() { return window.SmylBranchScope || null; }

  // Sucursales visibles para esta persona, de SmylBranchScope (nombre e id). Vacío si no hay selector de sucursales.
  function scopedBranches() {
    var s = scope();
    var rows = s && typeof s.branches === 'function' ? s.branches() : [];
    return (Array.isArray(rows) ? rows : []).map(function (row) { return { id: row.branch_id || row.id, name: row.name, active: row.active !== false }; })
      .filter(function (row) { return row.id; });
  }

  function isGlobal() {
    var s = scope();
    return !!(s && typeof s.isGlobal === 'function' && s.isGlobal());
  }

  // Lee smyl_branches una vez por clínica. Si falla, se devuelve lo que ya se sabe (nunca se inventa una sucursal).
  function load(force) {
    var tenant = window.tenantId || null;
    if (!force && cache.rows && cache.tenant === tenant) return Promise.resolve(cache.rows);
    if (!force && cache.promise && cache.tenant === tenant) return cache.promise;
    cache.tenant = tenant;
    var request = Promise.resolve().then(function () {
      var builder = window.sb.from('smyl_branches').select('id,name,active').eq('tenant_id', tenant);
      return typeof window.sbTimeout === 'function' ? window.sbTimeout(builder) : builder;
    }).then(function (result) {
      if (!result || result.error || !Array.isArray(result.data)) throw (result && result.error) || new Error('sin datos');
      if (cache.tenant === tenant) cache.rows = result.data.map(function (row) { return { id: row.id, name: row.name, active: row.active !== false }; });
      return cache.rows || [];
    }).catch(function () {
      return scopedBranches();
    }).then(function (rows) {
      if (cache.promise === request) cache.promise = null;
      return rows;
    });
    cache.promise = request;
    return request;
  }

  // Nombre de una sucursal o '' si todavía no se conoce (quien llama decide qué texto mostrar).
  function branchName(id) {
    if (!id) return '';
    var known = scopedBranches().concat(cache.rows || []);
    for (var i = 0; i < known.length; i++) if (known[i].id === id) return known[i].name || '';
    return '';
  }

  // Aviso hablado para lectores de pantalla (cada pantalla muestra además el suyo).
  function announce(text) {
    var live = document.getElementById('smyl-pbranch-live');
    if (!live) {
      live = node('div', 'smyl-pbranch-live'); live.id = 'smyl-pbranch-live';
      live.setAttribute('role', 'status'); live.setAttribute('aria-live', 'polite');
      document.body.appendChild(live);
    }
    live.textContent = '';
    setTimeout(function () { live.textContent = text; }, 30);
  }

  function errorText(error) {
    var text = String(error && (error.message || error.error_description || error.error) || '').replace(/^Error:\s*/i, '').trim();
    if (/PGRST202|Could not find the function|schema cache/i.test(text) || (error && error.status === 404)) return 'Esta función aún no está disponible en tu clínica. Avisa al administrador.';
    return text || 'No se pudo guardar la sucursal. Intenta de nuevo.';
  }

  function open(options) {
    options = options || {};
    if (openDialog && openDialog.isConnected) return openDialog;
    var patientId = options.patientId;
    if (!patientId) return null;
    var currentId = options.currentBranchId || null;
    var transfer = Boolean(currentId);
    var returnFocus = document.activeElement;
    var busy = false;
    var uid = 'smyl-pbranch-' + Math.random().toString(36).slice(2, 8);

    var dialog = node('dialog', 'smyl-v2-dialog smyl-pbranch-dialog');
    dialog.setAttribute('aria-labelledby', uid + '-title');
    var form = node('form', 'smyl-pbranch-form'); form.noValidate = true;
    var title = node('h2', '', transfer ? 'Trasladar a otra sucursal' : 'Asignar sucursal'); title.id = uid + '-title'; title.tabIndex = -1;
    var who = node('p', 'smyl-pbranch-who', options.patientName || 'Paciente');
    var current = transfer ? node('p', 'smyl-pbranch-current', 'Sucursal actual: ' + (options.currentBranchName || branchName(currentId) || 'sucursal registrada')) : null;

    var selectLabel = node('label', 'smyl-pbranch-field'); selectLabel.setAttribute('for', uid + '-select');
    selectLabel.append(node('span', '', transfer ? 'Nueva sucursal' : 'Sucursal'));
    var select = node('select'); select.id = uid + '-select'; select.required = true; select.disabled = true;
    select.append(new Option('Cargando sucursales…', ''));
    selectLabel.append(select);

    var reasonLabel = null, reason = null;
    if (transfer) {
      reasonLabel = node('label', 'smyl-pbranch-field'); reasonLabel.setAttribute('for', uid + '-reason');
      reasonLabel.append(node('span', '', 'Motivo (opcional)'));
      reason = node('input'); reason.type = 'text'; reason.id = uid + '-reason'; reason.maxLength = 200; reason.autocomplete = 'off';
      reasonLabel.append(reason);
    }

    var note = node('p', 'smyl-pbranch-note', 'Solo cambia la sucursal de registro; no toca la historia clínica.');
    var warn = transfer ? node('p', 'smyl-pbranch-warn', 'El paciente dejará de verse en la sucursal anterior, salvo que se comparta.') : null;
    var message = node('p', 'smyl-pbranch-message'); message.id = uid + '-message'; message.setAttribute('role', 'alert'); message.hidden = true;
    select.setAttribute('aria-describedby', uid + '-message');

    var actions = node('div', 'smyl-pbranch-actions');
    var cancel = node('button', 'btn btn-secondary', 'Cancelar'); cancel.type = 'button';
    var save = node('button', 'btn btn-primary', transfer ? 'Trasladar' : 'Asignar sucursal'); save.type = 'submit'; save.disabled = true;
    actions.append(cancel, save);

    form.append(title, who);
    if (current) form.append(current);
    form.append(selectLabel);
    if (reasonLabel) form.append(reasonLabel);
    form.append(note);
    if (warn) form.append(warn);
    form.append(message, actions);
    dialog.append(form);
    document.body.appendChild(dialog);
    openDialog = dialog;

    function showError(text) { message.textContent = text || ''; message.hidden = !text; }
    function sync() { save.disabled = busy || !select.value; }
    function finish() {
      if (dialog.open) dialog.close();
      dialog.remove();
      if (openDialog === dialog) openDialog = null;
      if (returnFocus && returnFocus.isConnected && typeof returnFocus.focus === 'function') returnFocus.focus({ preventScroll: true });
    }

    cancel.onclick = function () { if (!busy) finish(); };
    // Escape: cierra salvo mientras se guarda (así no se pierde el resultado del servidor).
    dialog.addEventListener('cancel', function (event) { event.preventDefault(); if (!busy) finish(); });
    // El navegador ya deja inerte lo de fuera; esto mantiene el Tab dentro del cuadro aun sin soporte de <dialog>.
    dialog.addEventListener('keydown', function (event) {
      if (event.key !== 'Tab') return;
      var items = Array.prototype.filter.call(dialog.querySelectorAll('select, input, button'), function (el) { return !el.disabled && !el.hidden; });
      if (!items.length) { event.preventDefault(); return; }
      var first = items[0], last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    });
    select.addEventListener('change', function () { showError(''); sync(); });

    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      if (busy || !select.value) return;
      var target = select.value;
      busy = true; save.disabled = true; select.disabled = true; cancel.disabled = true; if (reason) reason.disabled = true;
      var idle = save.textContent; save.textContent = 'Guardando…'; showError('');
      try {
        var builder = window.sb.rpc('smyl_set_patient_branch', { p_patient_id: patientId, p_branch_id: target, p_reason: reason ? reason.value.trim() : '' });
        var result = await (typeof window.sbTimeout === 'function' ? window.sbTimeout(builder) : builder);
        if (result && result.error) throw result.error;
        var data = result && result.data;
        var landed = (data && data.to) || target;
        busy = false;
        finish();
        var label = branchName(landed);
        announce(label ? 'Sucursal del paciente: ' + label + '.' : 'Sucursal del paciente actualizada.');
        if (typeof options.onDone === 'function') { try { options.onDone(landed, data || null); } catch (_) {} }
      } catch (error) {
        busy = false; save.textContent = idle; select.disabled = false; cancel.disabled = false; if (reason) reason.disabled = false; sync();
        showError(errorText(error)); select.focus();
      }
    });

    try { if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', ''); } catch (_) { dialog.setAttribute('open', ''); }
    title.focus({ preventScroll: true });

    load(false).then(function (rows) {
      if (!dialog.isConnected) return;
      var visible = null;
      // Quien no es de perfil global solo puede elegir entre sus sucursales (el servidor decide en última instancia).
      var mine = scopedBranches();
      if (!isGlobal() && mine.length) { visible = {}; mine.forEach(function (b) { visible[b.id] = true; }); }
      var list = rows.filter(function (row) { return row.active && row.id !== currentId && (!visible || visible[row.id]); });
      select.replaceChildren();
      if (!list.length) {
        select.append(new Option(transfer ? 'No hay otra sucursal disponible' : 'No hay sucursales disponibles', ''));
        select.disabled = true;
        showError(transfer ? 'No hay otra sucursal activa a la que puedas trasladar al paciente.' : 'No hay sucursales activas a las que puedas asignar al paciente.');
        sync(); return;
      }
      select.append(new Option('Elige la sucursal…', ''));
      list.forEach(function (row) { select.append(new Option(row.name || 'Sucursal', row.id)); });
      select.disabled = false;
      sync();
      select.focus({ preventScroll: true });
    });
    return dialog;
  }

  // Registro de uso (no es un control de acceso): avisa al servidor que se abrió la ficha de un paciente. El servidor decide
  // si queda anotado (solo cuando es de OTRA sucursal que la persona sí puede ver). Es secundario: nunca lanza, nunca muestra
  // un aviso y nunca detiene la pantalla; si falla se ignora. Un mismo paciente se avisa una vez cada 30 min por sesión.
  var LOG_WINDOW_MS = 30 * 60 * 1000;
  var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  var loggedAt = {};
  function logAccess(patientId, via) {
    try {
      if (via !== 'ficha' && via !== 'chat') return false;
      if (typeof patientId !== 'string' || !UUID_RE.test(patientId)) return false;
      if (!window.sb || typeof window.sb.rpc !== 'function') return false;
      var key = patientId.toLowerCase(), now = Date.now();
      if (loggedAt[key] && now - loggedAt[key] < LOG_WINDOW_MS) return false;
      loggedAt[key] = now;
      var request = window.sb.rpc('smyl_log_patient_access', { p_patient_id: patientId, p_via: via });
      if (request && typeof request.then === 'function') request.then(null, function () {});
      return true;
    } catch (_) {
      return false;
    }
  }

  window.SmylPatientBranch = { open: open, branchName: branchName, load: load, logAccess: logAccess };
})();
