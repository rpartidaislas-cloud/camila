/* SMYL · Entrevista inicial por enlace (panel de la clínica).
 * Genera enlaces para que una persona NUEVA (sin ficha) conteste sus datos, el aviso de privacidad y la historia clínica
 * desde su celular. El enlace se muestra una sola vez (solo en la respuesta de «create»): el servidor guarda únicamente su
 * huella, así que la lista de enlaces recientes nunca lo trae. El servidor decide quién puede crear, ver y revocar.
 * Todo texto que viene del servidor se pinta con textContent; el QR se arma con DOMParser y nodos del DOM.
 * Fase 2: pestaña «Por revisar». Las entrevistas enviadas se abren (contacto y respuestas), y la persona decide: «Crear paciente
 * con estas respuestas» (o vincular a un paciente existente sin modificarlo) o «Descartar». Crear el paciente NO escribe historia
 * clínica: las respuestas se pasan al editor prellenado (SmylPatientHistoryMila.apply) y solo «Guardar historia» crea la versión.
 * Permiso y alcance por sucursal los decide Postgres (RPC smyl_interview_intake_*); aquí no se decide nada. */
(function () {
  'use strict';
  var FN = '/functions/v1/smyl-intake-interview';
  var STATUS = { sent: 'Enviado', in_progress: 'En curso', submitted: 'Respondida', accepted: 'Aceptada', rejected: 'Rechazada', expired: 'Vencida', revoked: 'Revocada' };
  var REVOCABLE = { sent: true, in_progress: true };
  var state = { dialog: null, items: null, error: '', forbidden: false, branches: [], branchId: '', created: null, busy: false, notice: '', loading: false, tab: 'links', detail: null, urgent: [], urgentBusy: {}, urgentError: '', unf: null, unfLoading: false, unfError: '', unfDenied: false, unfBusy: {}, remBusy: {}, metrics: null, metricsDays: 30, metricsLoading: false, metricsError: '', metricsDenied: false, metricsSeq: 0 };
  var pendingRelease = {};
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
  // RPC de revisión: con la sesión de la persona; Postgres valida permiso y alcance. Los errores se traducen a texto fijo.
  function rpc(name, args) {
    var sb = window.sb;
    if (!sb || typeof sb.rpc !== 'function') return Promise.reject(Object.assign(new Error('Tu sesión no está lista. Recarga la página.'), { status: 401 }));
    return sb.rpc(name, args).then(function (r) {
      if (r && r.error) {
        var code = String(r.error.code || ''), e;
        if (code === '42501') e = Object.assign(new Error('Sin acceso. Tu rol o tu sucursal no permiten esta acción.'), { status: 403 });
        else if (code === 'P0002') e = Object.assign(new Error('La entrevista ya no existe o no tienes acceso a ella.'), { status: 404 });
        else if (code === '55000') e = Object.assign(new Error('Hay una urgencia sin atender en esta entrevista. Márcala «Ya la contactamos» en «Urgencias» y vuelve a intentarlo.'), { status: 409 });
        else if (code === '23514') e = Object.assign(new Error('Esta entrevista cambió de estado. Actualiza la lista.'), { status: 409 });
        else if (code === 'PGRST202') e = Object.assign(new Error('Esta función aún no está disponible. Pide a quien administra el sistema que termine la actualización.'), { status: 501 });
        else e = Object.assign(new Error('No se pudo completar. Revisa tu conexión e intenta de nuevo.'), { status: 500 });
        throw e;
      }
      return r ? r.data : null;
    }, function () { throw Object.assign(new Error('No hay conexión con el servidor. Revisa tu internet.'), { status: 0 }); });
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
    d.addEventListener('close', function () { state.created = null; state.notice = ''; state.detail = null; state.tab = 'links'; state.unf = null; state.metrics = null; state.metricsError = ''; state.metricsDenied = false; state.metricsLoading = false; state.metricsSeq += 1; });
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
      body.appendChild(renderTabs());
      if (state.tab === 'urgent' && !state.urgent.length) state.tab = 'links';
      if (state.tab === 'unfinished') {
        body.appendChild(renderUnfinished());
      } else if (state.tab === 'metrics') {
        body.appendChild(renderMetrics());
      } else
      if (state.tab === 'urgent') {
        if (state.urgentError) { var ue = el('p', 'ii-error', state.urgentError); ue.setAttribute('role', 'alert'); body.appendChild(ue); }
        body.appendChild(renderUrgent());
      } else if (state.tab === 'review') {
        if (state.notice) { var rn = el('p', 'ii-notice', state.notice); rn.setAttribute('role', 'status'); body.appendChild(rn); }
        if (state.error) { var re = el('p', 'ii-error', state.error); re.setAttribute('role', 'alert'); body.appendChild(re); }
        body.appendChild(state.detail ? renderDetail() : renderReview());
      } else {
        body.appendChild(renderCreate());
        if (state.notice) { var n = el('p', 'ii-notice', state.notice); n.setAttribute('role', 'status'); body.appendChild(n); }
        if (state.error) { var er = el('p', 'ii-error', state.error); er.setAttribute('role', 'alert'); body.appendChild(er); }
        if (state.created) body.appendChild(renderCreated());
        body.appendChild(renderList());
      }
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


  // ---- Fase 2: por revisar ---------------------------------------------------------------------------------------------------
  var COV = { yes: 'Sí', no: 'No', unknown: 'No sabe', not_asked: 'Sin responder' };
  var SEV = { low: 'leve', moderate: 'moderada', high: 'grave' };
  var GENERO = { femenino: 'Mujer', masculino: 'Hombre', otro: 'Otro' };
  function arr(v) { return Object.prototype.toString.call(v) === '[object Array]' ? v : []; }
  function txt(v) { return v == null ? '' : String(v); }
  function reviewItems() {
    return (state.items || []).filter(function (it) { return it.status === 'submitted' || (it.status === 'accepted' && it.has_answers === true); });
  }
  function renderTabs() {
    var nav = el('div', 'ii-tabs'); nav.setAttribute('role', 'tablist');
    var n = reviewItems().length;
    var nu = state.unf ? state.unf.length : 0;
    var tabs = [['links', 'Enlaces'], ['unfinished', nu ? 'Sin terminar (' + nu + ')' : 'Sin terminar'], ['review', n ? 'Por revisar (' + n + ')' : 'Por revisar'], ['metrics', 'Resumen']];
    if (state.urgent.length) tabs.unshift(['urgent', 'Urgencias (' + state.urgent.length + ')']);
    tabs.forEach(function (t) {
      var b = button(t[1], 'ii-tab', function () { if (state.tab !== t[0]) { state.tab = t[0]; state.detail = null; state.notice = ''; state.error = ''; render(); if (t[0] === 'unfinished') loadUnfinished(); if (t[0] === 'metrics') loadMetrics(); } });
      b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(state.tab === t[0])); b.setAttribute('data-ii-tab', t[0]);
      nav.appendChild(b);
    });
    return nav;
  }
  // ---- Sin terminar: entrevistas empezadas y no enviadas. Nombre y teléfono SOLO de quien autorizó que la llamen --------------------
  var UNF_STEPS = { aviso: 'Aviso de privacidad', datos: 'Sus datos', datos_voz: 'Diciendo sus datos a MILA', voz: 'Hablando con MILA', cortada: 'Se cortó la conversación', resumen: 'Resumen sin enviar', preguntas: 'Preguntas de salud' };
  function loadUnfinished() {
    if (state.unfLoading) return;
    state.unfLoading = true; state.unfError = ''; state.unfDenied = false; render();
    rpc('smyl_interview_intake_unfinished_list', {}).then(function (rows) {
      state.unfLoading = false; state.unf = arr(rows); render();
    }, function (e) {
      state.unfLoading = false; state.unf = null;
      if (e && e.status === 403) state.unfDenied = true; else state.unfError = (e && e.message) || 'No se pudo cargar la lista.';
      render();
    });
  }
  // ---- Resumen: métricas de abandono (solo conteos; el servidor no devuelve ningún dato personal) ---------------------------------
  function loadMetrics() {
    var seq = ++state.metricsSeq, days = state.metricsDays;
    state.metricsLoading = true; state.metricsError = ''; state.metricsDenied = false; render();
    rpc('smyl_interview_intake_metrics', { p_days: days }).then(function (m) {
      if (seq !== state.metricsSeq) return;
      state.metricsLoading = false;
      if (!m || typeof m !== 'object' || typeof m.created !== 'number') { state.metrics = null; state.metricsError = 'No se pudo cargar el resumen.'; } else state.metrics = m;
      render();
    }, function (e) {
      if (seq !== state.metricsSeq) return;
      state.metricsLoading = false; state.metrics = null;
      if (e && e.status === 403) state.metricsDenied = true; else state.metricsError = (e && e.message) || 'No se pudo cargar el resumen.';
      render();
    });
  }
  function num(v) { return typeof v === 'number' && isFinite(v) ? v : 0; }
  function pctOf(n, total) { return total > 0 ? Math.round(num(n) * 100 / total) : 0; }
  function renderMetrics() {
    var box = el('section', 'ii-card ii-metrics');
    box.appendChild(el('h3', null, 'Resumen de entrevistas'));
    box.appendChild(el('p', 'ii-hint', 'Cuántas personas abren su enlace y hasta dónde llegan. Son solo conteos de los enlaces creados en el periodo: no muestran nombres ni respuestas.'));
    var per = el('div', 'ii-periods'); per.setAttribute('role', 'group'); per.setAttribute('aria-label', 'Periodo');
    [7, 30, 90].forEach(function (d) {
      var b = button(d + ' días', 'ii-period', function () { if (state.metricsDays !== d) { state.metricsDays = d; loadMetrics(); } }, false);
      b.setAttribute('data-ii-days', String(d)); b.setAttribute('aria-pressed', String(state.metricsDays === d));
      per.appendChild(b);
    });
    box.appendChild(per);
    if (state.metricsDenied) { box.appendChild(el('p', 'ii-empty', 'Sin acceso. Tu rol o tu sucursal no permiten ver el resumen de entrevistas.')); return box; }
    if (state.metricsError) { var me = el('p', 'ii-error', state.metricsError); me.setAttribute('role', 'alert'); box.appendChild(me); }
    var m = state.metrics;
    if (!m) { if (state.metricsLoading) box.appendChild(el('p', 'ii-empty', 'Cargando…')); return box; }
    if (state.metricsLoading) box.appendChild(el('p', 'ii-hint', 'Actualizando…'));
    var total = num(m.created);
    if (!total) { box.appendChild(el('p', 'ii-empty', 'Todavía no hay entrevistas en este periodo.')); return box; }
    var f = el('ol', 'ii-funnel');
    [['Enlaces creados', m.created], ['Abiertos', m.opened], ['Aceptaron el aviso', m.privacy], ['Dejaron sus datos', m.contact], ['Enviadas', m.submitted]].forEach(function (r) {
      var n = num(r[1]), p = pctOf(n, total), li = el('li', 'ii-fn');
      var top = el('div', 'ii-fn-top'); top.appendChild(el('span', 'ii-fn-label', r[0])); top.appendChild(el('strong', 'ii-fn-num', n + ' · ' + p + '%'));
      var bar = el('div', 'ii-bar'), fill = el('span', 'ii-bar-fill'); fill.style.width = Math.min(100, p) + '%'; bar.appendChild(fill);
      li.appendChild(top); li.appendChild(bar); f.appendChild(li);
    });
    box.appendChild(f);
    var st = m.stopped && typeof m.stopped === 'object' ? m.stopped : {};
    var open = 0;
    box.appendChild(el('h4', 'ii-sub-h', 'Dónde se quedan las que siguen abiertas'));
    var dl = el('dl', 'ii-facts ii-stops');
    ['aviso', 'datos', 'datos_voz', 'preguntas', 'voz', 'cortada', 'resumen'].forEach(function (key) { open += num(st[key]); fact(dl, UNF_STEPS[key], String(num(st[key]))); });
    if (!open) box.appendChild(el('p', 'ii-empty', 'No hay entrevistas abiertas sin terminar.')); else box.appendChild(dl);
    box.appendChild(el('h4', 'ii-sub-h', 'Otros datos'));
    var dl2 = el('dl', 'ii-facts');
    fact(dl2, 'Vencieron sin enviar', String(num(m.expired_unsent)));
    fact(dl2, 'Revocadas por la clínica', String(num(m.revoked)));
    fact(dl2, 'Eligieron hablar con MILA', String(num(m.voice)));
    fact(dl2, 'Enviaron sin la segunda parte', String(num(m.stage2_skipped)));
    fact(dl2, 'Urgencias', String(num(m.urgent)));
    fact(dl2, 'Ya revisadas por la clínica', String(num(m.reviewed)));
    box.appendChild(dl2);
    // Seguimiento: ¿sirven el recordatorio por WhatsApp y la llamada? Si el servidor aún no manda estos conteos (migración sin aplicar), se dice.
    box.appendChild(el('h4', 'ii-sub-h', 'Seguimiento de las que no terminaban'));
    if (typeof m.reminded !== 'number' || typeof m.contacted !== 'number') box.appendChild(el('p', 'ii-empty', 'Todavía no disponible: falta actualizar la base de datos.'));
    else {
      var dl3 = el('dl', 'ii-facts ii-followup-metrics');
      var after = function (n, done) { n = num(n); return n ? n + ' · terminaron después: ' + num(done) + ' (' + pctOf(done, n) + '%)' : '0'; };
      fact(dl3, 'Les mandaron recordatorio por WhatsApp', after(m.reminded, m.reminded_submitted));
      fact(dl3, 'Marcadas «Ya la contactamos»', after(m.contacted, m.contacted_submitted));
      box.appendChild(dl3);
      box.appendChild(el('p', 'ii-hint', 'El recordatorio cuenta cuando alguien del equipo tocó «Recordarle por WhatsApp» (SMYL no sabe si el mensaje se envió). Una misma persona puede estar en las dos filas.'));
    }
    box.appendChild(el('p', 'ii-hint', 'Las entrevistas vencidas o revocadas que ya se depuraron cuentan como creadas, pero no muestran hasta dónde llegaron; las urgencias y las enviadas sin la segunda parte solo cuentan las que siguen guardadas (todavía sin aplicar ni descartar).'));
    return box;
  }
  // Recordatorio por WhatsApp (se abre en el WhatsApp de quien lo manda; no se envía nada desde SMYL). Sin datos de salud en el texto:
  // solo el nombre de pila, la sucursal y hasta cuándo sirve el enlace. El enlace no se reenvía (SMYL no guarda el token en claro).
  function waDigits(v) {
    var d = txt(v).replace(/\D/g, '');
    if (d.length === 13 && d.indexOf('521') === 0) d = '52' + d.slice(3);
    else if (d.length === 10) d = '52' + d;
    return /^\d{11,15}$/.test(d) ? d : '';
  }
  function reminderText(it) {
    var nombre = txt(it.nombre).split(/\s+/)[0] || '', exp = '';
    var d = new Date(it.expires_at);
    if (!isNaN(d.getTime())) { try { exp = d.toLocaleDateString('es-MX', { day: 'numeric', month: 'long' }); } catch (e) { exp = ''; } }
    return 'Hola' + (nombre ? ' ' + nombre : '') + ', le escribimos de ' + (it.branch_name ? txt(it.branch_name) : 'su clínica dental') +
      '. Vimos que empezó su entrevista inicial y no la terminó. Puede retomarla con el mismo enlace que le enviamos' +
      (exp ? '; está disponible hasta el ' + exp : '') + '. Si prefiere, con gusto le ayudamos por teléfono.';
  }
  function reminderUrl(it) { var d = waDigits(it.telefono); return d ? 'https://wa.me/' + d + '?text=' + encodeURIComponent(reminderText(it)) : ''; }
  function renderUnfinished() {
    var box = el('section', 'ii-card');
    box.appendChild(el('h3', null, 'Entrevistas sin terminar'));
    box.appendChild(el('p', 'ii-hint', 'Personas que abrieron su enlace y no enviaron la entrevista. Solo ves nombre y teléfono de quien autorizó que la contacten; a esas personas puedes llamarles o mandarles un recordatorio por WhatsApp desde tu celular (al tocarlo queda anotado cuándo se abrió WhatsApp, para que el resto del equipo lo vea). De las demás, únicamente en qué paso se quedaron.'));
    if (state.unfDenied) { box.appendChild(el('p', 'ii-empty', 'Sin acceso. Tu rol o tu sucursal no permiten ver las entrevistas sin terminar.')); return box; }
    if (state.unfError) { var ue = el('p', 'ii-error', state.unfError); ue.setAttribute('role', 'alert'); box.appendChild(ue); }
    box.appendChild(button(state.unfLoading ? 'Actualizando…' : 'Actualizar', 'btn ii-refresh', loadUnfinished, state.unfLoading));
    if (state.unf === null) { if (!state.unfError && !state.unfLoading) box.appendChild(el('p', 'ii-empty', 'Cargando…')); return box; }
    if (!state.unf.length) { box.appendChild(el('p', 'ii-empty', 'No hay entrevistas sin terminar.')); return box; }
    var ul = el('ul', 'ii-list');
    state.unf.forEach(function (it) {
      var li = el('li', 'ii-item'), info = el('div', 'ii-item-info');
      if (it.followup_ok) {
        info.appendChild(el('strong', null, urgentName(it)));
        var tel = safeTel(it.telefono), line = el('span', 'ii-meta');
        if (tel) { var a = el('a', null, 'Llamar ' + txt(it.telefono)); a.href = 'tel:' + tel; line.appendChild(a); }
        else line.appendChild(doc.createTextNode(it.telefono ? txt(it.telefono) : 'Sin teléfono'));
        info.appendChild(line);
      } else {
        info.appendChild(el('strong', null, 'Persona sin identificar'));
        // En aviso y datos la persona todavía no ha visto la casilla de seguimiento.
        info.appendChild(el('span', 'ii-meta', it.step === 'aviso' || it.step === 'datos' || it.step === 'datos_voz' ? 'Todavía no deja sus datos' : 'La persona no autorizó que la contacten'));
      }
      if (it.branch_name) info.appendChild(el('span', 'ii-meta', 'Sucursal: ' + txt(it.branch_name)));
      info.appendChild(el('span', 'ii-meta', 'Se quedó en: ' + (UNF_STEPS[it.step] || 'Preguntas de salud')));
      var when = fmtDateTime(it.last_at); if (when) info.appendChild(el('span', 'ii-meta', 'Última actividad: ' + when));
      var exp = fmtDate(it.expires_at); if (exp) info.appendChild(el('span', 'ii-meta', 'Vence: ' + exp));
      var rem = it.followup_ok ? fmtDateTime(it.followup_reminded_at) : '', veces = Math.max(0, Math.floor(Number(it.followup_reminders) || 0));
      if (rem) info.appendChild(el('span', 'ii-meta ii-reminded', 'Recordatorio por WhatsApp: ' + rem + (veces > 1 ? ' (' + veces + ' veces)' : '')));
      li.appendChild(info);
      if (it.followup_ok) {
        if (it.followup_done_at) li.appendChild(el('span', 'ii-chip', 'Contactada'));
        else {
          var wa = reminderUrl(it);
          if (wa) {
            var w = el('a', 'btn ii-wa', rem ? 'Recordarle otra vez' : 'Recordarle por WhatsApp');
            w.href = wa; w.target = '_blank'; w.rel = 'noopener noreferrer';
            w.setAttribute('aria-label', (rem ? 'Recordarle otra vez por WhatsApp a ' : 'Recordarle por WhatsApp a ') + urgentName(it));
            // No se detiene el enlace: WhatsApp se abre igual. En paralelo se anota en SMYL para que el resto del equipo lo vea.
            w.onclick = (function (row) { return function () { remindedUnfinished(row); }; })(it);
            li.appendChild(w);
          }
          var busy = !!state.unfBusy[it.id];
          var ok = button(busy ? 'Guardando…' : 'Ya la contactamos', 'btn btn-primary ii-review', function () { doneUnfinished(it); }, busy);
          ok.setAttribute('aria-label', 'Ya contactamos a ' + urgentName(it));
          li.appendChild(ok);
        }
      }
      ul.appendChild(li);
    });
    box.appendChild(ul);
    return box;
  }
  // Anota que se abrió un recordatorio por WhatsApp (fecha y contador). Si falla, WhatsApp ya se abrió: solo se avisa en la lista.
  function remindedUnfinished(it) {
    if (state.remBusy[it.id]) return;
    state.remBusy[it.id] = true;
    rpc('smyl_interview_intake_followup_reminded', { p_id: it.id }).then(function (r) {
      delete state.remBusy[it.id];
      if (r && r.ok === true) {
        state.unfError = '';
        it.followup_reminded_at = typeof r.reminded_at === 'string' ? r.reminded_at : new Date().toISOString();
        it.followup_reminders = Math.max(Math.floor(Number(r.reminders) || 0), (Math.floor(Number(it.followup_reminders) || 0)) + 1);
      } else state.unfError = 'No se pudo anotar el recordatorio. Actualiza la lista.';
      render();
    }, function (e) { delete state.remBusy[it.id]; state.unfError = 'No se pudo anotar el recordatorio. ' + ((e && e.message) || 'Revisa tu conexión.'); render(); });
  }
  function doneUnfinished(it) {
    if (state.unfBusy[it.id]) return;
    state.unfBusy[it.id] = true; state.unfError = ''; render();
    rpc('smyl_interview_intake_followup_done', { p_id: it.id }).then(function (r) {
      delete state.unfBusy[it.id];
      if (r && r.ok === true) it.followup_done_at = new Date().toISOString(); else state.unfError = 'No se pudo marcar. Actualiza la lista.';
      render();
    }, function (e) { delete state.unfBusy[it.id]; state.unfError = e.message; render(); });
  }

  // ---- Urgencias: personas que dijeron un síntoma urgente durante la entrevista (aunque no la hayan enviado) -------------------
  function urgentName(it) {
    return [txt(it.nombre), txt(it.apellido)].filter(function (x) { return x; }).join(' ') || 'Persona sin datos todavía';
  }
  function fmtDateTime(iso) {
    var d = new Date(iso); if (isNaN(d.getTime())) return '';
    try { return d.toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch (e) { return d.toString(); }
  }
  function safeTel(v) { var t = txt(v).replace(/[^0-9+]/g, ''); return t.length >= 7 ? t : ''; }
  function renderUrgent() {
    var box = el('section', 'ii-card');
    box.appendChild(el('h3', null, 'Urgencias en entrevistas iniciales'));
    box.appendChild(el('p', 'ii-hint', 'La persona mencionó un síntoma que podría ser urgente. MILA le indicó llamar a la clínica o al 911. Contáctala lo antes posible.'));
    var ul = el('ul', 'ii-list');
    state.urgent.forEach(function (it) {
      var li = el('li', 'ii-item'), info = el('div', 'ii-item-info');
      var name = urgentName(it);
      info.appendChild(el('strong', null, name));
      var tel = safeTel(it.telefono), line = el('span', 'ii-meta');
      if (it.telefono) {
        if (tel) { var a = el('a', null, txt(it.telefono)); a.href = 'tel:' + tel; line.appendChild(a); }
        else line.appendChild(doc.createTextNode(txt(it.telefono)));
      } else line.appendChild(doc.createTextNode(txt(it.nombre) || txt(it.apellido) ? 'Sin teléfono' : 'Aún no dejó su teléfono'));
      var parts = [];
      if (it.branch_name) parts.push(it.branch_name);
      if (it.at) parts.push(fmtDateTime(it.at));
      if (parts.length) line.appendChild(doc.createTextNode(' · ' + parts.join(' · ')));
      info.appendChild(line);
      if (it.detalle) info.appendChild(el('span', 'ii-meta', 'Lo que dijo: ' + txt(it.detalle)));
      li.appendChild(info);
      var busy = !!state.urgentBusy[it.id];
      var ok = button(busy ? 'Guardando…' : 'Ya la contactamos', 'btn btn-primary ii-review', function () { ackUrgent(it); }, busy);
      ok.setAttribute('aria-label', 'Ya contactamos a ' + name);
      li.appendChild(ok);
      ul.appendChild(li);
    });
    box.appendChild(ul);
    return box;
  }
  function ackUrgent(it) {
    if (state.urgentBusy[it.id]) return;
    state.urgentBusy[it.id] = true; state.urgentError = ''; render();
    rpc('smyl_interview_intake_urgent_ack', { p_id: it.id }).then(function () {
      delete state.urgentBusy[it.id];
      state.urgent = state.urgent.filter(function (x) { return x.id !== it.id; });
      refreshUrgentUi(); render();
    }, function (e) { delete state.urgentBusy[it.id]; state.urgentError = e.message; render(); });
  }

  // ---- Aviso de urgencia fuera del diálogo: distintivo en el menú, barra roja y consulta cada 60 s mientras la pestaña está visible ----
  var URGENT_EVERY_MS = 60000, URGENT_FIRST_MS = 5000;
  var urgentTimer = null, urgentStopped = false, urgentRunning = false;
  var dismissed = [];
  function dismissedIds() { return dismissed; }
  function dismissUrgent() {
    // Se recuerda id + hora: si esa entrevista reporta una urgencia NUEVA, la barra vuelve a salir.
    dismissed = dismissed.concat(state.urgent.map(function (x) { return x.id + '|' + x.at; })).slice(-200);
    refreshUrgentUi();
  }
  function refreshUrgentUi() {
    var n = state.urgent.length, badge = doc.getElementById('intake-urgent-badge');
    if (badge) { badge.textContent = String(n); badge.style.display = n ? '' : 'none'; badge.setAttribute('aria-label', n + (n === 1 ? ' urgencia sin atender' : ' urgencias sin atender')); }
    var bar = doc.getElementById('smyl-urgent-bar');
    var seen = dismissedIds();
    var fresh = state.urgent.filter(function (x) { return seen.indexOf(x.id + '|' + x.at) < 0; });
    if (!fresh.length) { if (bar && bar.parentNode) bar.parentNode.removeChild(bar); return; }
    if (!bar) {
      bar = el('div'); bar.id = 'smyl-urgent-bar'; bar.setAttribute('role', 'alert'); bar.setAttribute('aria-live', 'assertive');
      bar.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483000;display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:10px 14px;background:#b42318;color:#fff;font-size:14px;font-weight:600;box-shadow:0 2px 8px rgba(0,0,0,.3)';
      doc.body.appendChild(bar);
    }
    var first = fresh[0], tel = txt(first.telefono);
    var msg = '⚠ Urgencia en una entrevista inicial: ' + urgentName(first) + (tel ? ' · ' + tel : '') + (fresh.length > 1 ? ' (y ' + (fresh.length - 1) + ' más)' : '') + ' — ';
    var t = el('span', null, msg); t.style.flex = '1 1 240px';
    var see = button('Ver', 'ii-link-btn', function () { open({ tab: 'urgent' }); });
    var close = button('Cerrar aviso', 'ii-link-btn', dismissUrgent);
    [see, close].forEach(function (b) { b.style.cssText = 'color:#fff;background:transparent;border:1px solid #fff;border-radius:8px;padding:6px 12px;min-height:36px;cursor:pointer;font:inherit'; });
    bar.replaceChildren(t, see, close);
  }
  function appVisible() { var l = doc.querySelector('.layout'); return !!(l && l.classList.contains('is-visible')); }
  function pollUrgent() {
    if (urgentStopped || urgentRunning) return Promise.resolve();
    var sb = window.sb;
    if (!sb || typeof sb.rpc !== 'function' || !sb.auth || typeof sb.auth.getSession !== 'function') return Promise.resolve();
    urgentRunning = true;
    return sb.auth.getSession().then(function (a) {
      // Sin sesión o antes de entrar a la app (p. ej. esperando el segundo factor): no se consulta y no se muestra nada.
      if (!(a && a.data && a.data.session) || !appVisible()) { state.urgent = []; refreshUrgentUi(); return; }
      return rpc('smyl_interview_intake_urgent_list', {}).then(function (rows) {
        state.urgent = arr(rows); refreshUrgentUi();
        if (state.dialog && state.dialog.open) render();
      }, function (e) {
        if (e && (e.status === 403 || e.status === 501)) { urgentStopped = true; if (urgentTimer) clearInterval(urgentTimer); urgentTimer = null; }
      });
    }).then(function () { urgentRunning = false; }, function () { urgentRunning = false; });
  }
  function startUrgentPolling() {
    if (urgentTimer) return;
    setTimeout(function () { if (doc.visibilityState === 'visible') pollUrgent(); }, URGENT_FIRST_MS);
    urgentTimer = setInterval(function () { if (doc.visibilityState === 'visible') pollUrgent(); }, URGENT_EVERY_MS);
    // Al volver a la pestaña se consulta enseguida (no hasta el siguiente minuto).
    doc.addEventListener('visibilitychange', function () { if (doc.visibilityState === 'visible') pollUrgent(); });
  }
  startUrgentPolling();

  function renderReview() {
    var box = el('section', 'ii-card');
    var top = el('div', 'ii-list-top'); top.appendChild(el('h3', null, 'Entrevistas por revisar'));
    top.appendChild(button('Actualizar', 'ii-link-btn', function () { loadList(); }, state.loading));
    box.appendChild(top);
    box.appendChild(el('p', 'ii-hint', 'Personas que ya contestaron su entrevista. Revísala y crea su ficha, o descártala. Nada se guarda en su historia clínica hasta que tú lo confirmes.'));
    if (state.items === null) { box.appendChild(el('p', 'ii-empty', state.loading ? 'Cargando…' : 'No se pudo cargar la lista.')); return box; }
    var items = reviewItems();
    if (!items.length) { box.appendChild(el('p', 'ii-empty', 'Todo al día. No hay entrevistas por revisar.')); return box; }
    var ul = el('ul', 'ii-list');
    items.forEach(function (it) {
      var li = el('li', 'ii-item'), info = el('div', 'ii-item-info');
      var name = it.contact_name || 'Sin nombre';
      info.appendChild(el('strong', null, name));
      var parts = [];
      if (it.branch_name) parts.push(it.branch_name);
      if (it.submitted_at) parts.push('enviada ' + fmtDate(it.submitted_at));
      info.appendChild(el('span', 'ii-meta', parts.join(' · ')));
      li.appendChild(info);
      if (it.possible_duplicate) { var dup = el('span', 'ii-chip', 'Posible duplicado'); dup.setAttribute('data-status', 'in_progress'); li.appendChild(dup); }
      var chip = el('span', 'ii-chip', it.status === 'accepted' ? 'Falta la historia' : 'Por revisar'); chip.setAttribute('data-status', String(it.status));
      li.appendChild(chip);
      var open = button('Revisar', 'btn btn-primary ii-review', function () { openDetail(it); });
      open.setAttribute('aria-label', 'Revisar la entrevista de ' + name);
      li.appendChild(open);
      ul.appendChild(li);
    });
    box.appendChild(ul);
    return box;
  }

  // Las respuestas guardadas ya vienen ordenadas por sección (mismo formato que el borrador de MILA).
  function answerSections(a) {
    var doc = (a && a.document) || {}, cov = (a && a.coverage) || {}, out = [];
    function add(title, key, lines) { out.push({ title: title, status: COV[cov[key]] || COV.not_asked, lines: lines.filter(function (l) { return l; }) }); }
    add('Alertas médicas', 'alerts', arr(doc.alerts).map(txt));
    add('Alergias', 'allergies', arr(doc.allergy_records).map(function (r) { return txt(r && r.substance) + (r && r.reaction ? ' · ' + txt(r.reaction) : '') + (r && SEV[r.severity] ? ' (' + SEV[r.severity] + ')' : ''); }));
    add('Condiciones médicas', 'conditions', arr(doc.condition_records).map(function (r) { return txt(r && r.name); }));
    if (arr(doc.mental_health).length || cov.mental_health === 'yes') {
      var ml = [arr(doc.mental_health).map(txt).join(', ')];
      var cl = window.SmylHistoryModel && window.SmylHistoryModel.mentalOf ? window.SmylHistoryModel.mentalOf(doc) : null;
      if (cl && cl.comfort.length) ml.push('Le ayuda: ' + cl.comfort.join('; '));
      if (doc.comfort_notes) ml.push('Nota: ' + txt(doc.comfort_notes));
      add('Salud mental', 'mental_health', ml);
    }
    add('Medicamentos', 'medications', arr(doc.medication_records).map(function (r) { var why = txt(r && r.reason); return [r && r.name, r && r.dose, r && r.frequency].map(txt).concat(why ? ['para: ' + why] : []).filter(function (x) { return x; }).join(' · '); }));
    add('Cirugías', 'surgeries', arr(doc.surgery_records).map(function (r) { return txt(r && r.procedure); }));
    add('Motivo y antecedentes dentales', 'dental', [txt(doc.dental_history)]);
    add('Hábitos', 'habits', [txt(doc.habits)]);
    if (doc.emergency_contact) out.push({ title: 'Contacto de emergencia', status: '', lines: [txt(doc.emergency_contact)] });
    if (doc.notes) out.push({ title: 'Notas de la persona', status: '', lines: [txt(doc.notes)] });
    return out;
  }
  function fact(dl, label, value) {
    dl.appendChild(el('dt', null, label)); dl.appendChild(el('dd', null, value || 'No indicado'));
  }

  function openDetail(it) {
    state.detail = { id: it.id, loading: true, data: null, error: '', busy: false, dups: null, result: null };
    state.notice = ''; state.error = ''; render();
    rpc('smyl_interview_intake_get', { p_id: it.id }).then(function (got) {
      var d = state.detail; if (!d || d.id !== it.id) return;
      d.loading = false;
      if (!got || got.ok !== true) d.error = 'Esta entrevista ya no tiene datos para mostrar. Puede que alguien la haya descartado o que haya vencido.';
      else {
        d.data = got;
        if (got.status === 'accepted') d.result = { patient_id: got.linked_patient_id, created: null, already: true };
      }
      render(); focusDetail();
      if (d.data) loadPhotos(d);
    }, function (e) {
      var d = state.detail; if (!d || d.id !== it.id) return;
      d.loading = false; d.error = e.message; render(); focusDetail();
    });
  }
  // Fotos de la caja o la receta (etapa 2b). Si la función aún no existe en la base (migración sin aplicar), no se muestra nada.
  // La IA no lee estas fotos; se borran con la entrevista. Las URL firmadas duran 10 minutos y no se guardan.
  function loadPhotos(d) {
    var sb = window.sb;
    if (!sb || typeof sb.rpc !== 'function') return;
    d.photos = { status: 'loading', items: [] };
    function done(status, items) { if (state.detail !== d) return; d.photos = { status: status, items: items || [] }; render(); }
    var call;
    try { call = sb.rpc('smyl_interview_intake_photos', { p_id: d.id }); } catch (e) { return done('none'); }
    Promise.resolve(call).then(function (r) {
      if (state.detail !== d) return;
      if (r && r.error) {
        var code = String(r.error.code || '');
        return done(code === 'PGRST202' || code === '42883' ? 'none' : 'error');
      }
      var got = r && r.data;
      if (!got || got.ok !== true) return done('none');
      if (got.photos_hidden === true) return done('hidden');
      var items = arr(got.photos).slice(0, 4).filter(function (p) { return p && typeof p.path === 'string'; }).map(function (p) { return { id: String(p.id || ''), path: p.path, url: '', failed: false }; });
      if (!items.length) return done('none');
      done('ok', items);
      var bucket;
      try { bucket = sb.storage.from('smyl-intake-photos'); } catch (e) { items.forEach(function (it) { it.failed = true; }); render(); return; }
      Promise.all(items.map(function (it) {
        return Promise.resolve().then(function () { return bucket.createSignedUrl(it.path, 600); }).then(function (res) {
          var url = res && res.data && res.data.signedUrl;
          if (typeof url === 'string' && /^https?:\/\//i.test(url)) it.url = url; else it.failed = true;
        }, function () { it.failed = true; });
      })).then(function () { if (state.detail === d) render(); });
    }, function () { done('error'); });
  }
  function renderPhotos(d) {
    var ph = d.photos; if (!ph) return null;
    var sec = el('section', 'ii-block ii-photos'); sec.setAttribute('data-ii-photos', ph.status);
    if (ph.status === 'hidden') { sec.appendChild(el('h4', null, 'Fotos de medicamentos')); sec.appendChild(el('p', 'ii-empty', 'Sin acceso. Tu rol no permite ver las fotos de medicamentos.')); return sec; }
    if (ph.status === 'error') { sec.appendChild(el('h4', null, 'Fotos de la caja o la receta')); sec.appendChild(el('p', 'ii-empty', 'No se pudieron cargar las fotos.')); return sec; }
    if (ph.status !== 'ok') return null;
    sec.appendChild(el('h4', null, 'Fotos de la caja o la receta (enviadas por la persona; SMYL no las lee; se borran al guardar la historia o descartar la entrevista)'));
    var row = el('div', 'ii-photo-row');
    ph.items.forEach(function (it, i) {
      var label = 'Foto ' + (i + 1) + ' de la caja o la receta';
      if (it.url) {
        var a = el('a', 'ii-photo'); a.href = it.url; a.target = '_blank'; a.rel = 'noopener'; a.setAttribute('aria-label', 'Abrir ' + label.toLowerCase() + ' en grande');
        var img = el('img'); img.src = it.url; img.alt = label; img.loading = 'lazy'; a.appendChild(img); row.appendChild(a);
      } else row.appendChild(el('p', 'ii-empty', it.failed ? 'No se pudo cargar la foto.' : 'Cargando foto…'));
    });
    sec.appendChild(row);
    return sec;
  }

  function focusDetail() { var h = state.dialog && state.dialog.querySelector('[data-ii-focus]'); if (h) h.focus(); }
  function closeDetail() { state.detail = null; state.notice = ''; state.error = ''; render(); }

  function renderDetail() {
    var d = state.detail, box = el('section', 'ii-card ii-detail');
    var back = button('← Volver a la lista', 'ii-link-btn', closeDetail); box.appendChild(back);
    var h = el('h3', null, d.data && d.data.contact && d.data.contact.nombre ? 'Entrevista de ' + [d.data.contact.nombre, d.data.contact.apellido].filter(function (x) { return x; }).join(' ') : 'Entrevista inicial');
    h.tabIndex = -1; h.setAttribute('data-ii-focus', ''); box.appendChild(h);
    if (d.loading) { box.appendChild(el('p', 'ii-empty', 'Cargando…')); return box; }
    if (d.error && !d.data) { var er = el('p', 'ii-error', d.error); er.setAttribute('role', 'alert'); box.appendChild(er); return box; }
    var r = d.data, c = r.contact || {};
    var meta = [];
    if (r.branch_name) meta.push('Sucursal ' + r.branch_name);
    if (r.submitted_at) meta.push('enviada ' + fmtDate(r.submitted_at));
    if (r.privacy_consent_at) meta.push('aceptó el aviso de privacidad el ' + fmtDate(r.privacy_consent_at) + (r.privacy_notice_version ? ' (versión ' + r.privacy_notice_version + ')' : ''));
    box.appendChild(el('p', 'ii-hint', meta.join(' · ')));
    if (d.error) { var er2 = el('p', 'ii-error', d.error); er2.setAttribute('role', 'alert'); box.appendChild(er2); }

    var sc = el('section', 'ii-block'); sc.appendChild(el('h4', null, 'Datos de contacto'));
    var dl = el('dl', 'ii-facts');
    fact(dl, 'Nombre', [c.nombre, c.apellido].filter(function (x) { return x; }).join(' '));
    fact(dl, 'Teléfono', c.telefono); fact(dl, 'Correo', c.email);
    fact(dl, 'Fecha de nacimiento', c.fecha_nacimiento ? fmtDate(c.fecha_nacimiento + 'T12:00:00') : ''); fact(dl, 'Sexo', GENERO[c.genero] || '');
    sc.appendChild(dl); box.appendChild(sc);

    var a = r.answers;
    var sa = el('section', 'ii-block'); sa.appendChild(el('h4', null, 'Respuestas de salud'));
    if (r.answers_hidden === true) sa.appendChild(el('p', 'ii-empty', 'Sin acceso a las respuestas de salud. Tu rol no permite ver información clínica.'));
    else if (!a || typeof a !== 'object') sa.appendChild(el('p', 'ii-empty', 'Las respuestas ya no están guardadas.'));
    else {
      var who = window.SmylHistoryModel && window.SmylHistoryModel.informantLabel ? window.SmylHistoryModel.informantLabel(a.document && a.document.informant) : '';
      if (who) sa.appendChild(el('p', 'ii-hint', 'Contestó por la persona paciente: ' + who));
      if (a.stage2 === 'skipped') sa.appendChild(el('p', 'ii-warn', 'Etapa 2 sin contestar: la persona envió solo lo esencial. Completa cirugías, antecedentes dentales, hábitos y contacto de emergencia en la cita.'));
      if (a.patient_correction) sa.appendChild(el('p', 'ii-warn', 'Corrección de la persona: ' + txt(a.patient_correction)));
      arr(a.needs_review).forEach(function (t) { var w = el('p', 'ii-warn', txt(t)); sa.appendChild(w); });
      answerSections(a).forEach(function (sec) {
        var row = el('div', 'ii-ans'), t = el('strong', null, sec.title);
        row.appendChild(t); if (sec.status) row.appendChild(el('span', 'ii-ans-st', sec.status));
        sa.appendChild(row);
        if (sec.lines.length) { var ul = el('ul', 'ii-ans-list'); sec.lines.forEach(function (l) { ul.appendChild(el('li', null, l)); }); sa.appendChild(ul); }
      });
      var fu = arr(a.follow_ups);
      if (fu.length) { sa.appendChild(el('p', 'ii-hint', 'Falta confirmar en consulta:')); var fl = el('ul', 'ii-ans-list'); fu.forEach(function (t) { fl.appendChild(el('li', null, txt(t))); }); sa.appendChild(fl); }
    }
    box.appendChild(sa);
    var photosBlock = renderPhotos(d); if (photosBlock) box.appendChild(photosBlock);

    if (d.result) box.appendChild(renderResult(d));
    else {
      if (d.dups) box.appendChild(renderDuplicates(d));
      var acts = el('div', 'ii-actions');
      var go = button(d.busy ? 'Creando…' : 'Crear paciente con estas respuestas', 'btn btn-primary', function () { accept(false, null); }, d.busy || !!d.dups);
      go.setAttribute('data-ii-accept', '');
      var no = button('Descartar', 'ii-revoke', discard, d.busy); no.setAttribute('data-ii-discard', '');
      acts.appendChild(go); acts.appendChild(no); box.appendChild(acts);
      box.appendChild(el('p', 'ii-hint', 'La ficha se crea como prospecto, con los datos de contacto «por verificar». Las respuestas de salud no se guardan en la historia clínica hasta que las revises y pulses «Guardar historia». Descartar borra el contacto y las respuestas.'));
    }
    return box;
  }

  function renderDuplicates(d) {
    var box = el('div', 'ii-dups'); box.setAttribute('role', 'alert');
    box.appendChild(el('strong', null, 'Ya existe alguien con el mismo teléfono o correo'));
    box.appendChild(el('p', 'ii-hint', 'No se creó nada. Si es la misma persona, vincula esta entrevista a su ficha (sus datos no se modifican). Si es otra persona, crea una ficha nueva.'));
    var ul = el('ul', 'ii-list');
    d.dups.matches.forEach(function (m) {
      var li = el('li', 'ii-item'), info = el('div', 'ii-item-info');
      info.appendChild(el('strong', null, txt(m.nombre) || 'Sin nombre'));
      li.appendChild(info);
      var b = button('Vincular a este paciente', 'btn btn-primary', function () { accept(false, m.id); }, d.busy);
      b.setAttribute('aria-label', 'Vincular a ' + (txt(m.nombre) || 'este paciente')); b.setAttribute('data-ii-link-patient', String(m.id));
      li.appendChild(b); ul.appendChild(li);
    });
    box.appendChild(ul);
    if (d.dups.hidden > 0) box.appendChild(el('p', 'ii-hint', 'Hay ' + (d.dups.hidden === 1 ? 'otro registro parecido' : d.dups.hidden + ' registros parecidos') + ' que tu rol no puede ver: Sin acceso.'));
    var force = button('Crear de todos modos', 'btn btn-secondary', function () { accept(true, null); }, d.busy); force.setAttribute('data-ii-force', '');
    box.appendChild(force);
    return box;
  }

  function renderResult(d) {
    var box = el('div', 'ii-result');
    var hasAnswers = d.data && d.data.answers && typeof d.data.answers === 'object';
    box.appendChild(el('strong', null, d.result.created === true ? 'Paciente creado' : d.result.created === false ? 'Entrevista vinculada al paciente' : 'Entrevista aceptada'));
    box.appendChild(el('p', 'ii-hint', hasAnswers
      ? 'Siguiente paso: abre la historia clínica con estas respuestas ya escritas. Revísalas con la persona y pulsa «Guardar historia»; hasta entonces no se guarda nada en su expediente.'
      : d.data && d.data.answers_hidden === true ? 'Sin acceso a las respuestas de salud: tu rol no permite abrirlas en la historia clínica.' : 'Esta entrevista ya no conserva respuestas.'));
    var acts = el('div', 'ii-actions');
    var ficha = button('Abrir ficha del paciente', hasAnswers ? 'btn btn-secondary' : 'btn btn-primary', function () { openPatient(d, false); }); ficha.setAttribute('data-ii-open-patient', '');
    acts.appendChild(ficha);
    if (hasAnswers) {
      var hist = button('Revisar historia con estas respuestas', 'btn btn-primary', function () { openPatient(d, true); }); hist.setAttribute('data-ii-open-history', '');
      acts.appendChild(hist);
      var rel = button('Ya no necesito estas respuestas', 'ii-revoke', release, d.busy); rel.setAttribute('data-ii-release', '');
      acts.appendChild(rel);
    }
    box.appendChild(acts);
    return box;
  }

  function accept(force, link) {
    var d = state.detail; if (!d || d.busy) return;
    d.busy = true; d.error = ''; state.error = ''; render();
    rpc('smyl_interview_intake_accept', { p_id: d.id, p_force_new: !!force, p_link_existing: link || null }).then(function (r) {
      d.busy = false;
      if (r && r.ok === true && r.patient_id) {
        d.dups = null; d.result = { patient_id: r.patient_id, created: r.already ? null : !!r.created, already: !!r.already };
        if (d.data) { d.data.status = 'accepted'; d.data.linked_patient_id = r.patient_id; }
        state.notice = r.already ? 'Esta entrevista ya estaba aceptada.' : r.created ? 'Paciente creado.' : 'Entrevista vinculada al paciente.';
        loadList(true);
      } else if (r && r.ok === false && r.reason === 'duplicates') {
        d.dups = { matches: arr(r.matches), hidden: Number(r.hidden_matches) || 0 };
      } else d.error = 'No se pudo crear el paciente. Intenta de nuevo.';
      render(); focusDetail();
    }, function (e) { d.busy = false; d.error = e.message; render(); });
  }
  function discard() {
    var d = state.detail; if (!d || d.busy) return;
    if (!window.confirm('¿Descartar esta entrevista? Se borrarán sus datos de contacto y sus respuestas. No se puede deshacer.')) return;
    d.busy = true; render();
    rpc('smyl_interview_intake_reject', { p_id: d.id }).then(function () {
      state.detail = null; state.notice = 'Entrevista descartada; se borraron sus datos.'; loadList(true);
    }, function (e) { d.busy = false; d.error = e.message; render(); });
  }
  function release() {
    var d = state.detail; if (!d || d.busy) return;
    if (!window.confirm('¿Borrar las respuestas guardadas de esta entrevista? El paciente y su historia no cambian. No se puede deshacer.')) return;
    d.busy = true; render();
    rpc('smyl_interview_intake_release', { p_id: d.id }).then(function () {
      state.detail = null; state.notice = 'Se borraron las respuestas guardadas de la entrevista.'; loadList(true);
    }, function (e) { d.busy = false; d.error = e.message; render(); });
  }

  // Abre la ficha (y, si se pide, el editor de historia prellenado). Las respuestas viajan en memoria, nunca por la URL ni el almacenamiento.
  function openPatient(d, withHistory) {
    var pid = d.result && d.result.patient_id, tenant = window.tenantId;
    if (!pid) return;
    var a = d.data && d.data.answers, iid = d.id, consentAt = (d.data && d.data.privacy_consent_at) || null;
    state.dialog.close();
    var loaded = typeof window.cargarPacientes === 'function' ? Promise.resolve(window.cargarPacientes()).catch(function () {}) : Promise.resolve();
    loaded.then(function () {
      if (typeof window.verPaciente === 'function') window.verPaciente(pid);
      if (!withHistory || !a) return;
      var tries = 0;
      (function tick() {
        var api = window.SmylPatientHistoryMila;
        if (api && api.available(tenant, pid)) {
          // La nota de la persona va primero en «Verifica» del editor: al guardar la historia se borran las respuestas y no debe perderse.
          var HM = window.SmylHistoryModel, aE = HM && HM.applyConditionEdits ? HM.applyConditionEdits(a) : a;
          var a2 = aE.patient_correction ? Object.assign({}, aE, { needs_review: ['Corrección de la persona: ' + txt(aE.patient_correction)].concat(arr(aE.needs_review)) }) : aE;
          if (api.apply(tenant, pid, a2, { interviewId: iid, consentAt: consentAt })) { pendingRelease[iid] = true; return; }
        }
        if (tries++ < 200) { setTimeout(tick, 150); return; }
        window.alert('No se pudo abrir el editor de historia. Tu rol quizá no puede editar la historia clínica, o la ficha aún no cargó. La entrevista sigue en «Por revisar».');
      })();
    });
  }
  // Al guardar la historia con estas respuestas, la copia temporal de la entrevista se borra.
  addEventListener('smyl:mila-history-saved', function (e) {
    var id = e && e.detail && e.detail.interviewId;
    if (!id || !pendingRelease[id]) return;
    delete pendingRelease[id];
    rpc('smyl_interview_intake_release', { p_id: id }).then(function () { if (state.dialog && state.dialog.open) loadList(true); }, function () {});
  });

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

  function open(opts) {
    if (!window.sb || !window.SUPA_URL || !window.tenantId) return false;
    var d = ensureDialog();
    state.created = null; state.notice = ''; state.error = ''; state.forbidden = false; state.busy = false; state.branchId = '';
    state.detail = null; state.tab = opts && opts.tab === 'review' ? 'review' : (opts && opts.tab === 'urgent' && state.urgent.length ? 'urgent' : 'links');
    state.urgentError = ''; state.unf = null; state.unfError = ''; state.unfDenied = false;
    pollUrgent();
    render(); if (!d.open) d.showModal();
    loadBranches().then(function () { render(); loadList(); loadUnfinished(); });
    return true;
  }

  window.SmylIntakeInterview = Object.freeze({ open: open, STATUS: STATUS });
})();
