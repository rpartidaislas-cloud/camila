/* SMYL · Entrevista inicial por enlace (panel de la clínica).
 * Genera enlaces para que una persona NUEVA (sin ficha) conteste sus datos, el aviso de privacidad y la historia clínica
 * desde su celular. El enlace se muestra una sola vez (solo en la respuesta de «create»): el servidor guarda únicamente su
 * huella, así que la lista de enlaces recientes nunca lo trae. El servidor decide quién puede crear, ver y revocar.
 * Todo texto que viene del servidor se pinta con textContent; el QR se arma con DOMParser y nodos del DOM. */
(function () {
  'use strict';
  var FN = '/functions/v1/smyl-intake-interview';
  var STATUS = { sent: 'Enviado', in_progress: 'En curso', submitted: 'Respondida', accepted: 'Aceptada', rejected: 'Rechazada', expired: 'Vencida', revoked: 'Revocada' };
  var REVOCABLE = { sent: true, in_progress: true };
  var state = { dialog: null, items: null, error: '', forbidden: false, branches: [], branchId: '', created: null, busy: false, notice: '', loading: false };
  var doc = document;

  function el(tag, cls, text) { var e = doc.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function call(body) {
    var sb = window.sb;
    if (!sb || !window.SUPA_URL) return Promise.reject(new Error('Tu sesión no está lista. Recarga la página.'));
    return sb.auth.getSession().then(function (auth) {
      var token = auth && auth.data && auth.data.session && auth.data.session.access_token;
      if (!token) throw new Error('Tu sesión expiró. Vuelve a iniciar sesión.');
      return fetch(window.SUPA_URL + FN, { method: 'POST', headers: { Authorization: 'Bearer ' + token, apikey: window.SUPA_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    }).then(function (res) {
      return res.json().then(function (d) { return d; }, function () { return {}; }).then(function (data) {
        if (!res.ok || !data || data.ok === false) {
          var e = new Error((data && typeof data.error === 'string' && data.error) || 'El servicio no respondió. Intenta de nuevo.');
          e.status = res.status; throw e;
        }
        return data;
      });
    }, function (err) { if (err && err.status) throw err; throw new Error('No hay conexión con el servidor. Revisa tu internet.'); });
  }
  function fmtDate(iso) {
    var d = new Date(iso); if (isNaN(d.getTime())) return '';
    try { return d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }); } catch (e) { return d.toDateString(); }
  }
  function safeLink(link) { return typeof link === 'string' && /^https?:\/\/[^\s]+$/.test(link) ? link : ''; }
  function qrNode(text) {
    if (typeof window.qrcode !== 'function' || typeof window.DOMParser !== 'function') return null;
    try {
      var q = window.qrcode(0, 'M'); q.addData(text); q.make();
      var svg = q.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
      var node = new window.DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
      if (!node || String(node.nodeName).toLowerCase() !== 'svg') return null;
      return doc.importNode(node, true);
    } catch (e) { return null; }
  }

  function ensureDialog() {
    if (state.dialog) return state.dialog;
    var d = doc.createElement('dialog');
    d.id = 'smyl-intake-dialog'; d.className = 'ii-dialog'; d.setAttribute('aria-labelledby', 'ii-title');
    d.addEventListener('close', function () { state.created = null; state.notice = ''; });
    doc.body.appendChild(d); state.dialog = d; return d;
  }
  function button(text, cls, fn, disabled) {
    var b = el('button', cls, text); b.type = 'button'; if (fn) b.onclick = fn; if (disabled) b.disabled = true; return b;
  }

  function render() {
    var d = state.dialog; if (!d) return;
    var root = el('div', 'ii-box');
    var head = el('header', 'ii-head'), tw = el('div', 'ii-titles');
    tw.appendChild(el('span', 'ii-kicker', 'ENTREVISTA INICIAL'));
    var h = el('h2', null, 'Enlace para una persona nueva'); h.id = 'ii-title'; tw.appendChild(h);
    tw.appendChild(el('p', 'ii-sub', 'Para quien aún no tiene ficha: contesta sus datos, el aviso de privacidad y la historia clínica desde su celular.'));
    var x = button('×', 'ii-x', function () { d.close(); }); x.setAttribute('aria-label', 'Cerrar');
    head.appendChild(tw); head.appendChild(x); root.appendChild(head);

    var body = el('div', 'ii-body');
    if (state.forbidden) {
      body.appendChild(el('p', 'ii-empty', 'Sin acceso. Tu rol no permite crear enlaces de entrevista inicial. Pídelo a quien administra la clínica.'));
    } else {
      body.appendChild(renderCreate());
      if (state.notice) { var n = el('p', 'ii-notice', state.notice); n.setAttribute('role', 'status'); body.appendChild(n); }
      if (state.error) { var er = el('p', 'ii-error', state.error); er.setAttribute('role', 'alert'); body.appendChild(er); }
      if (state.created) body.appendChild(renderCreated());
      body.appendChild(renderList());
    }
    root.appendChild(body);
    d.replaceChildren(root);
  }

  function renderCreate() {
    var box = el('section', 'ii-card');
    box.appendChild(el('h3', null, 'Generar enlace'));
    if (state.branches.length > 1) {
      var lab = el('label', null, 'Sucursal'); lab.setAttribute('for', 'ii-branch');
      var sel = el('select'); sel.id = 'ii-branch';
      var ph = el('option', null, 'Elige una sucursal'); ph.value = ''; sel.appendChild(ph);
      state.branches.forEach(function (b) { var o = el('option', null, b.name || 'Sucursal'); o.value = b.branch_id; sel.appendChild(o); });
      sel.value = state.branchId; sel.onchange = function () { state.branchId = sel.value; };
      box.appendChild(lab); box.appendChild(sel);
    }
    var go = button(state.busy ? 'Generando…' : 'Generar enlace', 'btn btn-primary ii-go', create, state.busy);
    go.setAttribute('data-ii-create', '');
    box.appendChild(go);
    box.appendChild(el('p', 'ii-hint', 'El enlace se muestra una sola vez; vence en 7 días y solo sirve para una persona.'));
    return box;
  }

  function renderCreated() {
    var c = state.created, box = el('section', 'ii-card ii-created');
    box.setAttribute('aria-label', 'Enlace generado');
    box.appendChild(el('h3', null, 'Enlace listo'));
    var warn = el('p', 'ii-warn', 'Cópialo ahora: al cerrar esta ventana ya no se podrá volver a ver. Si lo pierdes, genera otro.');
    box.appendChild(warn);
    var wrap = el('div', 'ii-created-grid');
    var qr = qrNode(c.link), qbox = el('div', 'ii-qr'); qbox.setAttribute('role', 'img'); qbox.setAttribute('aria-label', 'Código QR del enlace de entrevista inicial');
    if (qr) qbox.appendChild(qr); else qbox.appendChild(el('span', null, 'Usa el enlace.'));
    var side = el('div', 'ii-created-side');
    var lab = el('label', null, 'Enlace'); lab.setAttribute('for', 'ii-link');
    var input = el('input'); input.id = 'ii-link'; input.type = 'text'; input.readOnly = true; input.value = c.link; input.onfocus = function () { input.select(); };
    side.appendChild(lab); side.appendChild(input);
    var copy = button('Copiar enlace', 'btn btn-primary', function () {
      var p = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(c.link) : Promise.reject();
      p.then(function () { copy.textContent = 'Enlace copiado'; }, function () { input.focus(); input.select(); copy.textContent = 'Selecciona y copia el enlace'; });
    });
    side.appendChild(copy);
    var meta = (c.branch_name ? 'Sucursal: ' + c.branch_name + '. ' : '') + (c.expires_at ? 'Vence el ' + fmtDate(c.expires_at) + '.' : '');
    if (meta) side.appendChild(el('p', 'ii-hint', meta));
    wrap.appendChild(qbox); wrap.appendChild(side); box.appendChild(wrap);
    return box;
  }

  function renderList() {
    var box = el('section', 'ii-card');
    var top = el('div', 'ii-list-top'); top.appendChild(el('h3', null, 'Enlaces recientes'));
    top.appendChild(button('Actualizar', 'ii-link-btn', function () { loadList(); }, state.loading));
    box.appendChild(top);
    if (state.items === null) { box.appendChild(el('p', 'ii-empty', state.loading ? 'Cargando…' : 'No se pudo cargar la lista.')); return box; }
    if (!state.items.length) { box.appendChild(el('p', 'ii-empty', 'Todavía no has generado enlaces.')); return box; }
    var ul = el('ul', 'ii-list');
    state.items.forEach(function (it) {
      var li = el('li', 'ii-item'), info = el('div', 'ii-item-info');
      var name = it.contact_name ? it.contact_name : 'Sin datos todavía';
      info.appendChild(el('strong', null, name));
      var parts = [];
      if (it.branch_name) parts.push(it.branch_name);
      if (it.created_at) parts.push('creado ' + fmtDate(it.created_at));
      if (it.submitted_at) parts.push('respondido ' + fmtDate(it.submitted_at));
      else if (it.expires_at && REVOCABLE[it.status]) parts.push('vence ' + fmtDate(it.expires_at));
      info.appendChild(el('span', 'ii-meta', parts.join(' · ')));
      var chip = el('span', 'ii-chip', STATUS[it.status] || 'Desconocido'); chip.setAttribute('data-status', String(it.status || ''));
      li.appendChild(info); li.appendChild(chip);
      if (REVOCABLE[it.status]) {
        var rv = button('Revocar', 'ii-revoke', function () { revoke(it, rv); });
        rv.setAttribute('aria-label', 'Revocar el enlace de ' + name);
        li.appendChild(rv);
      }
      ul.appendChild(li);
    });
    box.appendChild(ul);
    return box;
  }

  function create() {
    if (state.busy) return;
    state.error = ''; state.notice = '';
    var body = { action: 'create' };
    if (state.branches.length > 1) {
      if (!state.branchId) { state.error = 'Elige la sucursal para este enlace.'; render(); return; }
      body.branch_id = state.branchId;
    } else if (state.branches.length === 1) body.branch_id = state.branches[0].branch_id;
    state.busy = true; state.created = null; render();
    call(body).then(function (r) {
      var link = safeLink(r.link);
      if (!link) throw new Error('El servidor no devolvió un enlace válido. Intenta de nuevo.');
      var b = state.branches.filter(function (x) { return x.branch_id === r.branch_id; })[0];
      state.created = { link: link, expires_at: r.expires_at || '', branch_name: b ? b.name : '' };
      state.busy = false; render(); loadList(true);
      var input = state.dialog.querySelector('#ii-link'); if (input) input.focus();
    }, function (e) { state.busy = false; fail(e); });
  }
  function revoke(it, btn) {
    if (!window.confirm('¿Revocar este enlace? Quien lo tenga ya no podrá usarlo. No se puede deshacer.')) return;
    btn.disabled = true; state.error = ''; state.notice = '';
    call({ action: 'revoke', id: it.id }).then(function () { state.notice = 'Enlace revocado.'; loadList(); }, function (e) { fail(e); });
  }
  function fail(e) {
    if (e && e.status === 403) { state.forbidden = true; hideNav(); } else state.error = (e && e.message) || 'No se pudo completar.';
    render();
  }
  function hideNav() { var n = doc.getElementById('nav-intake-interview'); if (n) n.style.display = 'none'; }
  function loadList(keepNotice) {
    state.loading = true; if (!keepNotice) state.error = '';
    call({ action: 'list' }).then(function (r) { state.items = r.items || []; state.loading = false; render(); },
      function (e) { state.loading = false; if (state.items === null || (e && e.status === 403)) fail(e); else { state.error = e.message; render(); } });
    render();
  }
  function loadBranches() {
    var sb = window.sb; if (!sb || typeof sb.rpc !== 'function') return Promise.resolve();
    return sb.rpc('smyl_my_branches').then(function (r) { state.branches = (r && !r.error && r.data) || []; }, function () { state.branches = []; });
  }

  function open() {
    if (!window.sb || !window.SUPA_URL || !window.tenantId) return false;
    var d = ensureDialog();
    state.created = null; state.notice = ''; state.error = ''; state.forbidden = false; state.busy = false; state.branchId = '';
    render(); if (!d.open) d.showModal();
    loadBranches().then(function () { render(); loadList(); });
    return true;
  }

  window.SmylIntakeInterview = Object.freeze({ open: open, STATUS: STATUS });
})();
