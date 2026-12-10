/* SMYL · Consultorio: «Mi consulta de hoy», el panel de control del dentista, y la mesa de trabajo cuando el paciente está presente.
 * Panel: cuatro números, la lista del día (una fila por cita con las marcas Nota / Material / Próx. cita), «Por cerrar hoy» y,
 * al tocar una fila, un panel lateral con la lista compacta del protocolo (SmylProtocolChecklist) de ese paciente. Todo se lee con las
 * funciones y tablas que ya existen y con sus permisos; un bloque que no se puede leer dice «Sin acceso» o «No se pudo cargar», nunca 0.
 * Etapa 1: dar de alta a quien llega (solo con teléfono), buscar pacientes, ver quién está hoy en el consultorio y
 * llegar al simulador. Solo junta lo que ya existe (expediente, enlace de registro, simulador); no duplica lógica clínica.
 * Se abre con ir('consultorio'), con ?ir=consultorio y, en la app instalada, es la pantalla de arranque. */
(function () {
  'use strict';
  var Q = window.SmylPatientQuick, V = window.SmylVisitModel, I = window.SmylHistoryInterview, PN = window.SmylPrivacyNotice;
  if (!Q || !V) { console.error('[SMYL] consultorio: faltan smyl-patient-quick.js o smyl-visit-model.js'); return; }

  var STATUS = { in_progress: 'En consulta', arrived: 'En sala', confirmed: 'Por llegar' };
  var ORDER = ['in_progress', 'arrived', 'confirmed'];
  var state = { tenant: null, loaded: false, loading: false, error: '', rows: [], names: {}, services: {}, access: null, accessTenant: null, done: 0, seq: 0, timer: null, visit: null };
  var MEMORY_KEY = 'smyl_visit', MEMORY_HOURS = 6;
  state.interview = null; state.notice = '';
  state.me = null; state.meTenant = null; state.branches = {}; state.branchTz = {}; state.blocks = null; state.blockSeq = 0; state.drawer = null; state.protocol = {};

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function skHtml(kind, opts) { return window.SmylSkeleton ? window.SmylSkeleton.html(kind, opts) : '<p class="co-note-dark">' + ((opts && opts.label) || 'Cargando') + '…</p>'; }
  function skNode(kind, opts) { var h = document.createElement('div'); h.innerHTML = skHtml(kind, opts); return h.firstElementChild; }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function startDay(v) { var d = new Date(v); d.setHours(0, 0, 0, 0); return d; }
  function fmtTime(v) { return new Intl.DateTimeFormat('es-MX', { hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(v)).replace(/\s*([ap])\.?\s?m\.?/i, function (m, x) { return ' ' + x.toLowerCase() + 'm'; }); }
  function greeting() { var h = new Date().getHours(); return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches'; }
  async function query(builder) { var r = await (typeof window.sbTimeout === 'function' ? window.sbTimeout(builder) : builder); if (r && r.error) throw r.error; return r ? r.data : null; }
  async function rpc(name, args) { return query(window.sb.rpc(name, args)); }
  function root() { return document.getElementById('p-consultorio'); }
  function $(sel) { var r = root(); return r ? r.querySelector(sel) : null; }
  function can(key) { var a = state.access; return !a || a.owner || a.perms.indexOf(key) !== -1; }
  function isOwner() { return window.miRolEquipo === 'dueño'; }
  var toolsUnavailable = 'No se pudieron cargar las herramientas clínicas. Actualiza la página para reintentar.';
  function openClinicalTools(options) {
    if (window.SmylClinicalTools?.open) return window.SmylClinicalTools.open(options);
    var note = state.visit ? $('[data-co-visit-note]') : $('[data-co-flash]');
    if (note) { note.setAttribute('role','status'); note.textContent = toolsUnavailable; note.hidden = false; }
  }
  function openPatient(id) { if (typeof window.verPaciente === 'function') window.verPaciente(id); else if (typeof window.ir === 'function') window.ir('pacientes'); }
  /* Abre el expediente y salta a una de sus secciones (history, files, ...). Usa los mismos accesos que el expediente
   * («Más del expediente», data-p360-domain); como se arman al terminar de cargar, se espera hasta ~8 s. Si no aparecen,
   * la persona se queda en el expediente. Un clic por código funciona aunque ese bloque esté plegado. */
  async function openSection(id, key) {
    if (typeof window.verPaciente !== 'function') return openPatient(id);
    try { await window.verPaciente(id); } catch (e) { return; }
    var selector = '#p-paciente-detalle [data-p360-domain="' + key + '"], #p-paciente-detalle [data-record-tab="' + key + '"]';
    for (var i = 0; i < 80; i++) {
      var tab = document.querySelector(selector);
      if (tab) { tab.click(); return; }
      await new Promise(function (r) { setTimeout(r, 100); });
    }
  }
  function remember(id, name) { try { sessionStorage.setItem(MEMORY_KEY, JSON.stringify({ id: id, name: name, at: Date.now() })); } catch (e) {} }
  function forget() { try { sessionStorage.removeItem(MEMORY_KEY); } catch (e) {} }
  function remembered() {
    try { var m = JSON.parse(sessionStorage.getItem(MEMORY_KEY) || 'null'); if (m && m.id && Date.now() - m.at < MEMORY_HOURS * 3600000) return m; } catch (e) {}
    return null;
  }
  function errorText(err) {
    var code = err && err.code, msg = String(err && err.message || '');
    if (code === '42501' || /permission|row-level security/i.test(msg)) return 'Tu rol no permite registrar pacientes. Pide al propietario que active «Pacientes · gestionar».';
    if (code === 'PGRST301') return 'Tu sesión expiró. Vuelve a iniciar sesión y repite la acción.';
    return msg || 'No se pudo completar la operación. Revisa tu conexión e inténtalo de nuevo.';
  }

  /* ── Datos ── */
  async function accessFor(tenant) {
    var user = await window.sb.auth.getUser(), uid = user && user.data && user.data.user && user.data.user.id;
    if (!uid || !tenant || tenant !== window.tenantId) return null;
    if (isOwner()) return { owner:true, perms:[] };
    var roles = await query(window.sb.from('smyl_member_roles').select('role_id').eq('tenant_id', tenant).eq('user_id', uid));
    var ids = (roles || []).map(function (r) { return r.role_id; }), perms = [];
    if (ids.length) perms = (await query(window.sb.from('smyl_role_permissions').select('permission_key').eq('tenant_id', tenant).in('role_id', ids))).map(function (r) { return r.permission_key; });
    return { owner: false, perms: perms };
  }
  async function loadAccess() {
    var tenant = state.tenant;
    state.accessTenant = tenant;
    var access = await accessFor(tenant).catch(function () { return null; });
    if (state.tenant === tenant) state.access = access;
  }
  async function namesFor(ids) {
    var unique = Array.from(new Set(ids.filter(Boolean))), out = [];
    for (var i = 0; i < unique.length; i += 100) out = out.concat((await query(window.sb.from('camila_pacientes').select('id,nombre,apellido,telefono').eq('tenant_id', state.tenant).in('id', unique.slice(i, i + 100)))) || []);
    return out;
  }
  /* Nombres de estado: los mismos que VISIT_STATUS de smyl-patient-360.js (una prueba los compara). */
  var VISIT = { confirmed: 'Confirmada', arrived: 'Ya llegó', in_progress: 'En consulta', completed: 'Terminada', no_show: 'No vino', cancelled: 'Cancelada', scheduled: 'Agendada', pending: 'Pendiente', checked_in: 'Ya llegó', rescheduled: 'Cambio de horario' };
  var STARTED = ['arrived', 'checked_in', 'in_progress', 'completed'];
  function visitLabel(status) { return VISIT[status] || 'Registrada'; }
  function isDenied(e) { return !!e && (e.code === '42501' || /permission|row-level security|No tienes (permiso|acceso)/i.test(String(e.message || ''))); }
  function batches(ids) { var u = Array.from(new Set((ids || []).filter(Boolean))), out = []; for (var i = 0; i < u.length; i += 100) out.push(u.slice(i, i + 100)); return out; }
  async function gather(ids, fn) { var parts = await Promise.all(batches(ids).map(fn)); return [].concat.apply([], parts.map(function (p) { return p || []; })); }
  /* Un bloque de datos: {status:'ok', by:{…}} | {status:'noaccess'} | {status:'error'}. Nunca lanza: un bloque caído no tumba a los demás. */
  async function block(denied, run) {
    if (denied) return { status: 'noaccess' };
    try { return { status: 'ok', by: await run() }; } catch (e) { return { status: isDenied(e) ? 'noaccess' : 'error' }; }
  }
  function mineFlag(value) { try { var k = 'smyl_home_mine_' + (window.tenantId || ''); if (value === undefined) return window.localStorage.getItem(k); window.localStorage.setItem(k, value); } catch (e) {} return null; }
  /* Mismo criterio que «Mis citas» de smyl-daily-home.js: vinculada a un profesional y sin schedule.manage = solo las suyas; con schedule.manage, el interruptor. */
  function mineOnly() { if (!state.me) return false; return can('schedule.manage') ? mineFlag() === '1' : true; }
  function visibleRows() { var m = mineOnly() ? state.me.id : null; return state.rows.filter(function (r) { return !m || r.professional_id === m; }); }

  async function loadMe() {
    if (state.meTenant === state.tenant) return;
    var tenant = state.tenant;
    try {
      var user = await window.sb.auth.getUser(), uid = user && user.data && user.data.user && user.data.user.id;
      if (!uid) throw new Error('sin sesión');
      var rows = await query(window.sb.from('smyl_professionals').select('id,display_name').eq('tenant_id', tenant).eq('user_id', uid).eq('active', true).limit(1));
      state.me = rows && rows[0] ? { id: rows[0].id, name: String(rows[0].display_name || '') } : null;
      state.meTenant = tenant;
    } catch (e) { state.me = null; }
  }
  async function load(force) {
    if (!window.tenantId || !window.sb || state.loading) return;
    if (state.loaded && state.tenant === window.tenantId && !force) return;
    state.loading = true; state.error = ''; state.tenant = window.tenantId;
    if (!state.loaded) renderList();
    var start = startDay(new Date()), end = new Date(start); end.setDate(end.getDate() + 1);
    try {
      var res = await Promise.all([
        query(window.sb.from('smyl_appointments').select('id,patient_id,branch_id,service_id,professional_id,starts_at,status').eq('tenant_id', state.tenant).gte('starts_at', start.toISOString()).lt('starts_at', end.toISOString()).order('starts_at')),
        query(window.sb.from('smyl_services').select('id,name').eq('tenant_id', state.tenant)).catch(function () { return []; }),
        query(window.sb.from('smyl_branches').select('id,name,timezone').eq('tenant_id', state.tenant)).catch(function () { return []; })
      ]);
      state.rows = (res[0] || []).filter(function (r) { return r.status !== 'cancelled'; }).sort(function (a, b) { return new Date(a.starts_at) - new Date(b.starts_at); });
      state.services = {}; (res[1] || []).forEach(function (s) { state.services[s.id] = s.name; });
      state.branches = {}; state.branchTz = {}; (res[2] || []).forEach(function (b) { state.branches[b.id] = b.name; if (b.timezone) state.branchTz[b.id] = b.timezone; });
      state.done = state.rows.filter(function (r) { return r.status === 'completed'; }).length;
      if (!state.access || state.accessTenant !== state.tenant) await loadAccess();
      await loadMe();
      state.names = {}; (await namesFor(state.rows.map(function (r) { return r.patient_id; }))).forEach(function (p) { state.names[p.id] = p; });
      state.loaded = true;
    } catch (e) { state.error = errorText(e); }
    finally { state.loading = false; }
    renderAll();
    if (state.loaded) loadBlocks();
  }

  /* ── Datos de las marcas, en tandas de 100 y en paralelo; cada bloque falla por separado ── */
  async function loadBlocks(scope) {
    var seq = scope ? state.blockSeq : ++state.blockSeq, tenant = state.tenant;
    var rows = scope ? state.rows.filter(function (r) { return r.id === scope; }) : state.rows;
    var ids = rows.map(function (r) { return r.id; }), pids = rows.map(function (r) { return r.patient_id; }).filter(Boolean);
    var denied = !!state.access && !can('clinical.read');
    if (!scope) { state.blocks = {}; renderBoard(); }
    function put(kind, fresh, keys) {
      if (seq !== state.blockSeq || tenant !== state.tenant || !state.blocks) return;
      var cur = state.blocks[kind];
      if (scope) {
        if (fresh.status !== 'ok') return;
        if (cur && cur.status === 'ok') { keys.forEach(function (k) { delete cur.by[k]; }); Object.assign(cur.by, fresh.by); }
        else state.blocks[kind] = fresh;
      } else state.blocks[kind] = fresh;
      renderBoard();
    }
    var enc = block(denied, async function () {
      var by = {};
      (await gather(ids, function (b) { return query(window.sb.from('smyl_encounters').select('id,appointment_id,status').eq('tenant_id', tenant).in('appointment_id', b)); })).forEach(function (e) {
        var x = by[e.appointment_id] || (by[e.appointment_id] = { ids: [], open: false }); x.ids.push(e.id); if (e.status === 'open') x.open = true;
      });
      return by;
    });
    var note = (async function () {
      var e = await enc;
      return block(denied, async function () {
        var toAppt = {}; if (e.status === 'ok') Object.keys(e.by).forEach(function (a) { e.by[a].ids.forEach(function (i) { toAppt[i] = a; }); });
        var encIds = Object.keys(toAppt);
        var lists = await Promise.all([
          gather(ids, function (b) { return query(window.sb.from('smyl_clinical_notes').select('id,appointment_id,encounter_id,status').eq('tenant_id', tenant).in('appointment_id', b)); }),
          encIds.length ? gather(encIds, function (b) { return query(window.sb.from('smyl_clinical_notes').select('id,appointment_id,encounter_id,status').eq('tenant_id', tenant).in('encounter_id', b)); }) : Promise.resolve([])
        ]);
        var seen = {}, by = {};
        lists[0].concat(lists[1]).forEach(function (n) {
          if (!n || n.status === 'voided' || seen[n.id]) return; seen[n.id] = true;
          var a = n.appointment_id || toAppt[n.encounter_id]; if (a) by[a] = (by[a] || 0) + 1;
        });
        return by;
      });
    })();
    var material = block(false, async function () {
      var by = {};
      (await gather(ids, function (b) { return rpc('smyl_inventory_appointment_material', { p_appointment_ids: b }); })).forEach(function (r) { by[r.appointment_id] = { live: Number(r.live_count || 0), declared: !!r.declared_none }; });
      return by;
    });
    /* Cuenta: solo el estado y si ya hay cargo; los importes que devuelve la función no se guardan ni se muestran. */
    var billing = block(!!state.access && !can('finance.read'), async function () {
      var by = {};
      (await gather(ids, function (b) { return rpc('smyl_appointment_billing', { p_appointment_ids: b }); })).forEach(function (x) { by[x.appointment_id] = { s: String(x.billing_state || ''), charged: Number(x.charged_amount || 0) > 0 }; });
      return by;
    });
    var next = block(false, async function () {
      var by = {};
      (await gather(pids, function (b) { return query(window.sb.from('smyl_appointments').select('id,patient_id,branch_id,starts_at,status').eq('tenant_id', tenant).in('patient_id', b).gt('starts_at', new Date().toISOString()).not('status', 'in', '(cancelled,no_show,completed)').order('starts_at')); })).forEach(function (a) { (by[a.patient_id] || (by[a.patient_id] = [])).push({ id: a.id, starts_at: a.starts_at, branch_id: a.branch_id || '' }); });
      return by;
    });
    var hist = block(denied || !window.SmylHistoryModel, async function () {
      var by = {};
      (await gather(pids, function (b) { return query(window.sb.from('smyl_patient_histories').select('patient_id,document').eq('tenant_id', tenant).in('patient_id', b)); })).forEach(function (h) { by[h.patient_id] = h.document || {}; });
      return by;
    });
    var apptKeys = ids, patKeys = pids;
    await Promise.all([
      enc.then(function (v) { put('enc', v, apptKeys); }), note.then(function (v) { put('note', v, apptKeys); }), material.then(function (v) { put('material', v, apptKeys); }), billing.then(function (v) { put('billing', v, apptKeys); }),
      next.then(function (v) { put('next', v, patKeys); }), hist.then(function (v) { put('hist', v, patKeys); })
    ]);
  }
  /* Lo que se ve de una marca: 'na' (aún no llegó) | 'loading' | 'ok' | 'pending' | 'noaccess' | 'error'. */
  function markOf(kind, r) {
    if (STARTED.indexOf(r.status) < 0) return 'na';
    if (kind === 'billing' && r.status === 'checked_in') return 'na';   // la función de cuenta no devuelve este estado
    var b = state.blocks && state.blocks[kind];
    if (!b) return 'loading';
    if (b.status !== 'ok') return b.status;
    if (kind === 'note') return (b.by[r.id] || 0) > 0 ? 'ok' : 'pending';
    if (kind === 'material') { var m = b.by[r.id]; return m && (m.live > 0 || m.declared) ? 'ok' : 'pending'; }
    if (kind === 'billing') {
      var c = b.by[r.id]; if (!c) return 'noaccess';   // con permiso, una cita iniciada sin fila = fuera del alcance de finanzas del paciente
      return c.s === 'paid' || c.s === 'free' || c.s === 'no_charge' || c.s === 'covered' || (c.s === 'due' && c.charged) ? 'ok' : 'pending';
    }
    if (!r.patient_id) return 'na';
    return (b.by[r.patient_id] || []).some(function (x) { return x.id !== r.id; }) ? 'ok' : 'pending';
  }
  function allergyLine(patientId) {
    var h = state.blocks && state.blocks.hist, H = window.SmylHistoryModel;
    if (!patientId || !h || h.status !== 'ok' || !H || !h.by[patientId]) return '';
    var band = H.safetyBand(h.by[patientId]);
    return band.allergies.length ? 'Alergia: ' + band.allergies.map(function (x) { return x.name + (x.high ? ' (grave)' : ''); }).join(', ') : '';
  }
  /* Si la historia no se pudo leer, «sin alergia» y «no sé» no pueden verse igual: se dice por qué. */
  function histProblem() {
    var h = state.blocks && state.blocks.hist;
    if (!h) return '';
    if (h.status === 'noaccess') return 'Sin acceso';
    return h.status === 'error' || !window.SmylHistoryModel ? 'No se pudo cargar' : '';
  }
  /* Un refresco por cita: se juntan los ids pendientes y ninguno se descarta. */
  function scheduleRefresh(apptId) {
    state.refreshIds = state.refreshIds || {}; state.refreshIds[apptId] = true;
    clearTimeout(state.refreshTimer);
    state.refreshTimer = setTimeout(function () { var ids = Object.keys(state.refreshIds); state.refreshIds = {}; ids.forEach(function (id) { loadBlocks(id); }); }, 500);
  }

  /* ── Pantalla ── */
  var MARKS = [['note', 'Nota'], ['material', 'Material'], ['next', 'Próx. cita'], ['billing', 'Cuenta']];
  var MARK_TEXT = { ok: ' ✓', pending: ' pendiente', na: ' –', loading: ' …', noaccess: ': Sin acceso', error: ': No se pudo cargar' };
  var MARK_SPOKEN = { ok: 'listo', pending: 'pendiente', na: 'no aplica aún', loading: 'cargando', noaccess: 'Sin acceso', error: 'No se pudo cargar' };
  function markNode(kind, label, status) {
    var n = el('span', 'co-mk', label + MARK_TEXT[status]); n.dataset.mark = kind; n.dataset.s = status;
    n.setAttribute('aria-label', label + ': ' + MARK_SPOKEN[status]); return n;
  }
  function fullDate(v) { var t = new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: 'numeric', month: 'long' }).format(v); return t.charAt(0).toUpperCase() + t.slice(1); }
  function branchLabel() {
    var scope = window.SmylBranchScope && typeof window.SmylBranchScope.get === 'function' ? window.SmylBranchScope.get() : '';
    if (scope && scope !== 'all' && state.branches[scope]) return state.branches[scope];
    var used = Array.from(new Set(state.rows.map(function (r) { return r.branch_id; }).filter(Boolean)));
    if (used.length === 1 && state.branches[used[0]]) return state.branches[used[0]];
    var all = Object.keys(state.branches);
    return all.length > 1 ? 'Todas las sucursales' : all.length === 1 ? state.branches[all[0]] : '';
  }
  function renderAll() {
    var title = $('[data-co-greeting]'), sub = $('[data-co-sub]'), when = $('[data-co-when]');
    if (title) title.textContent = 'Mi consulta de hoy' + (state.me && state.me.name ? ' · ' + state.me.name : '');
    if (when) when.textContent = [fullDate(new Date()), state.loaded ? branchLabel() : ''].filter(Boolean).join(' · ');
    var rows = visibleRows();
    var inRoom = rows.filter(function (r) { return r.status === 'in_progress'; }).length;
    if (sub) sub.textContent = state.loaded ? (rows.length ? 'Hoy: ' + rows.length + (rows.length === 1 ? ' cita' : ' citas') + (inRoom ? ', ' + inRoom + ' en consulta.' : '.') : mineOnly() ? 'No tienes citas asignadas hoy.' : 'Hoy no hay citas en la agenda.') : '';
    var newBtn = $('[data-co-new]'); if (newBtn) newBtn.hidden = !can('patients.manage');
    var mine = $('[data-co-mine]'); if (mine) { var canToggle = !!state.me && can('schedule.manage') && state.loaded; mine.hidden = !canToggle; mine.setAttribute('aria-pressed', String(mineOnly())); }
    renderResume();
    renderFlash();
    renderBoard();
  }
  function renderBoard() { renderKpis(); renderList(); renderPending(); }

  function kpiValue(kind, rows) {
    var B = state.blocks || {};
    if (kind === 'today') { var seen = {}, n = 0; rows.forEach(function (r) { if (!r.patient_id) n++; else if (!seen[r.patient_id]) { seen[r.patient_id] = true; n++; } }); return { v: String(n) }; }
    if (kind === 'done') return { v: String(rows.filter(function (r) { return r.status === 'completed'; }).length) };
    if (kind === 'material') {
      var m = B.material; if (!m) return { v: '…' };
      if (m.status === 'noaccess') return { v: 'Sin acceso', text: true }; if (m.status === 'error') return { v: 'No se pudo cargar', text: true };
      return { v: String(rows.filter(function (r) { var x = m.by[r.id]; return x && x.live > 0; }).length) };
    }
    var nt = B.note, mt = B.material;
    if (!nt || !mt) return { v: '…' };
    if (nt.status === 'error' || mt.status === 'error') return { v: 'No se pudo cargar', text: true };
    if (nt.status === 'noaccess' && mt.status === 'noaccess') return { v: 'Sin acceso', text: true };
    var count = closeCandidates().filter(function (r) { return markOf('note', r) === 'pending' || markOf('material', r) === 'pending'; }).length;
    return { v: String(count), note: nt.status === 'noaccess' ? 'Solo por material' : mt.status === 'noaccess' ? 'Solo por nota' : '' };
  }
  function renderKpis() {
    var host = $('[data-co-kpis]'); if (!host) return;
    host.hidden = !state.loaded; host.replaceChildren(); if (!state.loaded) return;
    var rows = visibleRows();
    [['today', 'Pacientes hoy'], ['done', 'Atendidos'], ['open', 'Consultas sin cerrar'], ['material', 'Material descontado hoy']].forEach(function (k) {
      var d = kpiValue(k[0], rows), box = el('div', 'co-kpi'); box.dataset.kpi = k[0];
      var val = el('b', d.text ? 'co-kpi-text' : '', d.v); if (d.text) val.dataset.s = d.v === 'Sin acceso' ? 'noaccess' : 'error';
      box.append(val, el('small', '', k[1])); if (d.note) box.append(el('small', 'co-kpi-note', d.note));
      host.append(box);
    });
  }
  function actionFor(r) {
    if (!r.patient_id) return { label: 'Abrir', go: function () { openClinicalTools({ appointmentId: r.id, branchId: r.branch_id }); } };
    if (r.status === 'in_progress') return { label: 'Abrir', go: function () { openVisit(r.patient_id, r.id); } };
    if (r.status === 'completed' || r.status === 'no_show') {
      var missing = markOf('note', r) === 'pending' || markOf('material', r) === 'pending';
      return { label: missing ? 'Cerrar' : 'Abrir', go: function (b) { openDrawer(r.id, b); } };
    }
    return { label: 'Atender', go: function () { openVisit(r.patient_id, r.id); } };
  }
  function renderList() {
    var host = $('[data-co-list]'); if (!host) return;
    host.replaceChildren();
    if (state.loading && !state.loaded) { host.append(skNode('list', { rows: 4, action: true, label: 'Cargando la jornada' })); return; }
    if (state.error) { var b = el('button', 'co-retry', 'Intentar de nuevo'); b.type = 'button'; b.onclick = function () { load(true); }; host.append(el('p', 'co-note', state.error), b); return; }
    var rows = visibleRows();
    if (!rows.length) { host.append(el('p', 'co-note', mineOnly() ? 'No tienes citas asignadas hoy.' : 'Hoy no hay citas en la agenda. Da de alta a quien llegue con el botón «Paciente nuevo».')); return; }
    var hp = histProblem();
    if (hp && rows.some(function (r) { return STARTED.indexOf(r.status) >= 0; })) { var warn = el('p', 'co-note co-blockmsg', 'Alergias: ' + hp + '. Pregunta por alergias antes de empezar.'); warn.dataset.block = 'hist'; host.append(warn); }
    var list = el('ul', 'co-day');
    rows.forEach(function (r) {
      var p = state.names[r.patient_id], name = p ? Q.listName(p) : r.patient_id ? 'Paciente' : 'Cita sin paciente vinculado', li = el('li', 'co-drow');
      li.dataset.appt = r.id; li.dataset.status = r.status;
      if (state.drawer && state.drawer.id === r.id) li.dataset.selected = 'true';
      var main = el('button', 'co-drow-main'); main.type = 'button';
      main.setAttribute('aria-label', r.patient_id ? 'Ver el protocolo de ' + name + ', ' + visitLabel(r.status) : 'Ver cita sin paciente vinculado');
      var who = el('span', 'co-dwho'); who.append(el('b', '', name));
      var alert = allergyLine(r.patient_id), problem = STARTED.indexOf(r.status) >= 0 ? histProblem() : '';
      if (alert) { var al = el('span', 'co-dalert', alert); al.dataset.alert = ''; who.append(al); }
      else if (problem) { var off = el('span', 'co-dalert-off', 'Alergias: ' + problem); off.dataset.allergyState = problem === 'Sin acceso' ? 'noaccess' : 'error'; who.append(off); }
      else if (p && Q.isPending(p) && p.telefono) who.append(el('small', '', p.telefono));
      else if (state.services[r.service_id]) who.append(el('small', '', state.services[r.service_id]));
      var chip = el('span', 'co-chip', visitLabel(r.status)); chip.dataset.status = r.status;
      var marks = el('span', 'co-dmarks'); MARKS.forEach(function (m) { marks.append(markNode(m[0], m[1], markOf(m[0], r))); });
      main.append(el('span', 'co-dtime', fmtTime(r.starts_at)), who, chip, marks);
      main.onclick = function () { if (r.patient_id) openDrawer(r.id, main); else openClinicalTools({ appointmentId: r.id, branchId: r.branch_id }); };
      var act = actionFor(r), go = el('button', 'co-drow-go', act.label); go.type = 'button'; go.setAttribute('aria-label', act.label + ': ' + name);
      go.onclick = function () { act.go(go); };
      li.append(main, go); list.append(li);
    });
    host.append(list);
  }
  function closeCandidates() {
    return visibleRows().filter(function (r) {
      if (r.status === 'completed' || r.status === 'in_progress') return true;
      if (r.status === 'arrived' || r.status === 'checked_in') { var e = state.blocks && state.blocks.enc; return !!(e && e.status === 'ok' && e.by[r.id] && e.by[r.id].open); }
      return false;
    });
  }
  function renderPending() {
    var host = $('[data-co-pending]'); if (!host) return;
    host.hidden = !state.loaded || !!state.error; host.replaceChildren(); if (host.hidden) return;
    host.append(el('h2', 'co-heading', 'Por cerrar hoy'), el('p', 'co-note co-rule', 'Una consulta se cierra cuando tiene nota guardada y material registrado (o «Sin material»).'));
    var B = state.blocks || {};
    [['note', 'Notas'], ['material', 'Material'], ['next', 'Próximas citas'], ['billing', 'Cuenta']].forEach(function (k) {
      var b = B[k[0]]; if (b && b.status !== 'ok') { var m = el('p', 'co-note co-blockmsg', k[1] + ': ' + (b.status === 'noaccess' ? 'Sin acceso' : 'No se pudo cargar')); m.dataset.block = k[0]; host.append(m); }
    });
    if (!B.note || !B.material) { host.append(el('p', 'co-note', 'Revisando lo pendiente…')); return; }
    var items = closeCandidates().map(function (r) {
      var miss = []; MARKS.forEach(function (m) { if (markOf(m[0], r) === 'pending') miss.push(m[0]); }); return { r: r, miss: miss };
    }).filter(function (x) { return x.miss.length; });
    if (!items.length) { if (B.note.status === 'ok' || B.material.status === 'ok') host.append(el('p', 'co-note', 'No hay consultas por cerrar.')); return; }
    var LABEL = { note: 'Sin nota', material: 'Sin material registrado', next: 'Sin próxima cita', billing: 'Sin cuenta' };
    var list = el('ul', 'co-day co-pend');
    items.forEach(function (x) {
      var r = x.r, p = state.names[r.patient_id], name = p ? Q.listName(p) : 'Paciente', li = el('li', 'co-drow co-prow'); li.dataset.appt = r.id; li.dataset.pend = x.miss.join(',');
      var who = el('span', 'co-dwho'); who.append(el('b', '', name)); if (p && Q.isPending(p) && p.telefono) who.append(el('small', '', p.telefono)); var tags = el('span', 'co-dmarks');
      x.miss.forEach(function (k) { var t = el('span', 'co-mk', LABEL[k]); t.dataset.s = 'pending'; t.dataset.mark = k; tags.append(t); });
      var info = el('span', 'co-drow-main co-pinfo'); info.append(el('span', 'co-dtime', fmtTime(r.starts_at)), who, el('span', 'co-chip', visitLabel(r.status)), tags);
      var go = el('button', 'co-drow-go', 'Cerrar'); go.type = 'button'; go.setAttribute('aria-label', 'Cerrar: ' + name);
      go.onclick = function () { if (r.patient_id) openDrawer(r.id, go); };
      if (r.patient_id) li.append(info, go); else li.append(info);
      list.append(li);
    });
    host.append(list);
  }

  /* ── Panel lateral: la lista compacta del protocolo de ESE paciente (la misma que en la ficha) ── */
  function apptRow(id) { return state.rows.find(function (r) { return r.id === id; }) || null; }
  function openFicha(patientId) {
    closeDrawer(true);
    Promise.resolve(typeof window.verPaciente === 'function' ? window.verPaciente(patientId) : openPatient(patientId)).then(function () {
      setTimeout(function () { if (window.SmylPatient360 && typeof window.SmylPatient360.open === 'function') window.SmylPatient360.open('visits'); }, 700);
    }).catch(function () {});
  }
  // «Abrir plan de tratamiento» desde Después: cierra el cajón, abre la ficha y, cuando está lista, la pestaña de tratamiento (reintenta unas veces).
  function openFichaTab(patientId, tab, after) {
    closeDrawer(true);
    Promise.resolve(typeof window.verPaciente === 'function' ? window.verPaciente(patientId) : openPatient(patientId)).then(function () {
      var tries = 0;
      (function go() {
        var P = window.SmylPatient360;
        if (!P || typeof P.open !== 'function') return;
        // Solo en la ficha de ESTE paciente (como forBilling): mientras carga, o si no se pudo cambiar de ficha, no se toca la anterior.
        if (typeof P.context === 'function' && !P.context(window.tenantId, patientId)) { if (tries++ < 40) setTimeout(go, 150); return; }
        var ok = false; try { ok = P.open(tab); } catch (e) { ok = false; }
        if (!ok && tries++ < 40) setTimeout(go, 150);
        else if (ok && typeof after === 'function') setTimeout(function () { try { after(); } catch (e) { /* opcional */ } }, 0);
      })();
    }).catch(function () {});
  }
  function canManageInventory() { var a = state.access; return !!a && (a.owner || a.perms.indexOf('inventory.manage') >= 0); }
  function canConsumeInventory() { var a = state.access; return !!a && (a.owner || a.perms.indexOf('inventory.manage') >= 0 || a.perms.indexOf('inventory.consume') >= 0); }
  function openDrawer(apptId, trigger) {
    var r = apptRow(apptId), host = $('[data-co-drawer]'); if (!r || !r.patient_id || !host) return;
    closeDrawer(true);
    var prev = state.protocol[apptId];
    state.drawer = { id: apptId, ctl: null, saved: !!(prev && prev.materials && prev.materials.noteSaved) };
    host.hidden = false; root().classList.add('co-drawer-open');
    renderDrawer(); renderList();
    var x = host.querySelector('[data-co-drawer-close]'); if (x) x.focus();
  }
  function closeDrawer(silent) {
    var dr = state.drawer; state.drawer = null;
    if (dr && dr.ctl && typeof dr.ctl.dispose === 'function') { try { dr.ctl.dispose(); } catch (e) {} }
    var host = $('[data-co-drawer]'); if (host) { host.hidden = true; host.replaceChildren(); }
    var r = root(); if (r) r.classList.remove('co-drawer-open');
    if (dr && !silent) { renderList(); var again = $('[data-appt="' + dr.id + '"] .co-drow-main'); if (again) again.focus(); }
  }
  function renderDrawer() {
    var dr = state.drawer, host = $('[data-co-drawer]'), r = dr && apptRow(dr.id); if (!host || !r) return;
    host.replaceChildren();
    var p = state.names[r.patient_id], name = p ? Q.listName(p) : 'Paciente';
    var head = el('div', 'co-dhead'), t = el('div', 'co-q'), h = el('h2', '', name); h.id = 'co-drawer-title';
    t.append(h, el('small', '', [p && Q.isPending(p) && p.telefono ? p.telefono : '', fmtTime(r.starts_at) + ' · ' + visitLabel(r.status)].filter(Boolean).join(' · ')));
    var x = el('button', 'co-dclose', 'Cerrar'); x.type = 'button'; x.dataset.coDrawerClose = ''; x.setAttribute('aria-label', 'Cerrar el panel de ' + name); x.onclick = function () { closeDrawer(); };
    head.append(t, x); host.append(head);
    var al = allergyLine(r.patient_id); if (al) { var a = el('p', 'co-dalert co-dalert-box', al); a.dataset.alert = ''; host.append(a); }
    else if (STARTED.indexOf(r.status) >= 0 && histProblem()) { var off = el('p', 'co-dalert-off', 'Alergias: ' + histProblem()); off.dataset.allergyState = 'unknown'; host.append(off); }
    var acts = el('div', 'co-dacts');
    var ficha = el('button', 'co-sec', 'Abrir ficha › Consulta'); ficha.type = 'button'; ficha.dataset.coDrawerFicha = ''; ficha.onclick = function () { openFicha(r.patient_id); };
    var visit = el('button', 'co-sec', 'Recorrido de la visita'); visit.type = 'button'; visit.onclick = function () { closeDrawer(true); openVisit(r.patient_id, r.id); };
    acts.append(ficha, visit); host.append(acts);
    var C = window.SmylProtocolChecklist, PS = window.SmylProcedureSafety;
    var why = r.status === 'no_show' ? 'Esta cita quedó como «No vino»: no hay protocolo que llenar.'
      : !C || !PS || !PS.saveProcedureNote ? 'La lista del protocolo no está disponible en esta pantalla. Ábrela desde la ficha.'
      : state.access && !(can('clinical.read') && can('clinical.write')) ? 'Tu rol no puede registrar la consulta. Abre la ficha para ver lo que sí tienes permitido.' : '';
    if (why) { var m = el('p', 'co-note', why); m.dataset.coDrawerWhy = ''; host.append(m); return; }
    var box = el('div', 'co-dproto'); box.dataset.coProtocol = ''; host.append(box);
    var tenant = state.tenant, patient = r.patient_id;
    function procOpts() { var cur = apptRow(dr.id) || r; return { tenant: tenant, patient: patient, patientName: name, appointmentId: dr.id, encounterId: (window.SmylEncounterPanel && window.SmylEncounterPanel.openEncounterId && window.SmylEncounterPanel.openEncounterId(tenant, patient)) || null, branchId: cur.branch_id || null }; }
    function nextText() {
      var n = state.blocks && state.blocks.next; var list = n && n.status === 'ok' ? (n.by[patient] || []).filter(function (z) { return z.id !== dr.id; }) : [];
      return list.length ? fmtLong(list[0].starts_at) : null;
    }
    function nextAt() {
      var n = state.blocks && state.blocks.next; var list = n && n.status === 'ok' ? (n.by[patient] || []).filter(function (z) { return z.id !== dr.id; }) : [];
      return list.length ? { at: list[0].starts_at, timeZone: state.branchTz[list[0].branch_id] || '' } : null;
    }
    dr.ctl = C.mount(box, {
      patient: patient, tenant: tenant,
      // «Imágenes de esta zona»: abre la ficha en Tratamiento; «Ver todas» intenta además la revisión de imágenes.
      onOpenEvidence: function () { openFichaTab(patient, 'treatment', function () { if (window.SmylCaseWorkspace && typeof window.SmylCaseWorkspace.open === 'function') window.SmylCaseWorkspace.open('review'); }); },
      onAddEvidence: function () { openFichaTab(patient, 'treatment'); },
      safety: function () {
        var h = state.blocks && state.blocks.hist, H = window.SmylHistoryModel;
        if (!H || !h || h.status !== 'ok') return { allergyText: 'No se pudo leer la historia clínica: revisa las alergias en la ficha.' };
        return H.safetyBand(h.by[patient] || {});
      },
      procedureOptions: procOpts,
      patientLine: function () { var cur = apptRow(dr.id) || r, pp = state.names[patient]; return { name: name, birth: pp && pp.fecha_nacimiento || '', when: cur && cur.starts_at ? fmtTime(cur.starts_at) : '' }; },
      onNoteSaved: function () { scheduleRefresh(dr.id); },
      // Fase 7: tras firmar, ofrece las indicaciones de posconsulta con la fila de la nota firmada leída del servidor.
      offerAftercare: function (noteId) {
        var A = window.SmylAftercare; if (!noteId || !A || typeof A.openNote !== 'function' || !can('clinical.read')) return;
        query(window.sb.from('smyl_clinical_notes').select('id,tenant_id,patient_id,appointment_id,status,revision,signed_at').eq('tenant_id', tenant).eq('patient_id', patient).eq('id', noteId).maybeSingle()).then(function (note) {
          if (!note || note.status !== 'signed' || state.tenant !== tenant) return;
          var cur = apptRow(dr.id) || r;
          A.openNote({ db: window.sb, clinic: tenant, patient: patient, note: note, isOwner: isOwner(), name: name, serviceId: cur && cur.service_id || '', current: function () { return state.tenant === tenant && window.tenantId === tenant; } });
        }, function () { /* opcional: la ficha conserva el acceso a las indicaciones */ });
      },
      onOpenPlan: function () { openFichaTab(patient, 'treatment'); },
      onQuote: function () { closeDrawer(true); if (window.SmylProposals && window.SmylProposals.forPatient) window.SmylProposals.forPatient(patient); },
      marketingConsent: function () { return window.SmylProtocolChecklist.readMarketingConsent(patient); },
      onSchedule: function (o) {
        var S = window.SmylSchedule;
        closeDrawer(true);
        // Con fecha sugerida, la agenda abre «Nueva cita» de este paciente en esa fecha; sin ella (o sin agenda), como siempre.
        if (o && o.preferredStart && S && typeof S.forPatient === 'function') { S.forPatient(patient, o.preferredStart, { serviceId: o.serviceId || '', followUp: true }); return; }
        if (typeof window.ir === 'function') window.ir('agenda');
      },
      // «Después» · WhatsApp: confirmar la próxima cita y recordar saldo abren el chat con el mensaje listo (nunca envían solos).
      nextAppointmentAt: nextAt, findChat: function () { return typeof C.findWhatsappChat === 'function' ? C.findWhatsappChat(tenant, patient) : Promise.resolve(null); },
      nextAppointment: nextText, canInventory: canConsumeInventory(), canManageInventory: canManageInventory(),
      appointment: function () { var cur = apptRow(dr.id); return cur ? { id: cur.id, branchId: cur.branch_id || '', serviceId: cur.service_id || '', status: cur.status || '', startsAt: cur.starts_at || '' } : null; },
      onCharged: function () { scheduleRefresh(dr.id); },
      state: state.protocol[dr.id],
      onChange: function (st) {
        state.protocol[dr.id] = st;
        var saved = !!(st && st.materials && st.materials.noteSaved);
        if (saved !== dr.saved) { dr.saved = saved; scheduleRefresh(dr.id); }
      }
    });
    // Parte del plan ligada a la cita (Fase 6): si la hay, la tarjeta la muestra y siembra pieza, caras y servicio. Sin permiso o sin la función no se muestra nada; no bloquea la consulta.
    if (dr.ctl && typeof dr.ctl.setPlanItem === 'function' && typeof C.loadPlanItem === 'function') {
      var planCtl = dr.ctl, planAppt = apptRow(dr.id);
      C.loadPlanItem(planAppt ? { id: planAppt.id } : null, state.protocol[dr.id]).then(function (res) { if (dr.ctl === planCtl) planCtl.setPlanItem(res); }, function () { /* opcional */ });
    }
  }

  /* ── Búsqueda ── */
  function renderResults(rows, q) {
    var host = $('[data-co-results]'); if (!host) return;
    host.replaceChildren();
    if (rows == null) { host.hidden = true; return; }
    host.hidden = false;
    rows.forEach(function (p) {
      var li = el('li'), b = el('button', 'co-hit'); b.type = 'button';
      var info = el('span', 'co-q'); info.append(el('b', '', Q.listName(p)), el('small', '', p.telefono || p.email || 'Sin teléfono ni correo'));
      b.append(el('span', 'co-av', Q.initials(Q.isPending(p) ? '' : Q.displayName(p))), info);
      b.onclick = function () { openVisit(p.id); };
      li.append(b); host.append(li);
    });
    if (!rows.length) {
      var li2 = el('li', 'co-none'); li2.append(el('span', '', 'No encontré a nadie con «' + q + '».'));
      if (can('patients.manage')) { var c = el('button', 'co-link-btn', 'Crear paciente nuevo'); c.type = 'button'; c.onclick = function () { openNew(q); }; li2.append(c); }
      host.append(li2);
    }
  }
  function onSearch(e) {
    var q = e.target.value.trim(), mine = ++state.seq; clearTimeout(state.timer);
    if (q.length < 2) { renderResults(null); return; }
    state.timer = setTimeout(async function () {
      try { var rows = await rpc('smyl_search_patients', { p_tenant_id: state.tenant, p_query: q, p_limit: 6 }); if (mine === state.seq) renderResults(rows || [], q); }
      catch (err) { if (mine !== state.seq) return; var host = $('[data-co-results]'); host.hidden = false; host.replaceChildren(el('li', 'co-none', 'No se pudo buscar. Revisa tu conexión.')); }
    }, 250);
  }

  /* ── Paciente nuevo ── */
  function dialog() { return document.getElementById('co-dialog'); }
  function closeDialog() { var d = dialog(); if (d && d.open) d.close(); }
  function setError(text) { var box = document.querySelector('#co-dialog [data-co-error]'); if (box) { box.textContent = text || ''; box.hidden = !text; } }
  function openNew(seed) {
    var d = dialog(); if (!d) return;
    var digits = Q.digits(seed || ''), tel = digits.length >= 8 && /^[\d\s()+.-]+$/.test(seed) ? seed : '', name = seed && !tel ? seed : '';
    d.innerHTML = '<form class="co-form" novalidate><header><h2>Paciente nuevo</h2><button type="button" class="co-x" data-co-cancel aria-label="Cerrar">×</button></header>'
      + '<label>Teléfono (WhatsApp)<input name="tel" type="tel" inputmode="tel" autocomplete="off" maxlength="40" placeholder="33 1234 5678" value="' + esc(tel) + '"></label>'
      + '<label>Nombre <small>(opcional ahora)</small><input name="nombre" autocomplete="off" maxlength="150" placeholder="Si no lo tienes, queda por registrar" value="' + esc(name) + '"></label>'
      + '<p class="co-error" role="alert" data-co-error hidden></p><div data-co-dups></div>'
      + '<button type="submit" class="co-submit">Crear paciente</button></form>';
    var form = d.querySelector('form'), acknowledged = false, saving = false;
    d.querySelector('[data-co-cancel]').onclick = closeDialog;
    form.onsubmit = async function (e) {
      e.preventDefault(); if (saving) return;
      var out = Q.prepare({ tel: form.tel.value, nombre: form.nombre.value });
      if (!out.ok) { setError(out.error); form[out.field].focus(); return; }
      saving = true; setError(''); form.querySelector('.co-submit').disabled = true;
      try {
        if (!acknowledged && out.row.telefono) {
          var hits = await rpc('smyl_patient_duplicates', { p_tenant_id: state.tenant, p_email: '', p_telefono: out.row.telefono, p_exclude_id: null }).catch(function () { return []; });
          if (hits && hits.length) { showDuplicates(d.querySelector('[data-co-dups]'), hits, function () { acknowledged = true; form.requestSubmit(); }); return; }
        }
        var fields = Object.assign({ tenant_id: state.tenant }, out.row);
        if (out.pending) fields.registro_estado = 'pendiente';
        var row;
        try { row = await query(window.sb.from('camila_pacientes').insert([fields]).select('id,nombre,apellido,telefono,email').single()); }
        catch (first) {
          // Si la columna registro_estado aún no existe en la base, se reintenta sin ella (la marca se deduce del nombre).
          if (!out.pending || !/registro_estado|schema cache|42703|PGRST204/i.test(String((first && first.code) || '') + ' ' + String((first && first.message) || ''))) throw first;
          delete fields.registro_estado;
          row = await query(window.sb.from('camila_pacientes').insert([fields]).select('id,nombre,apellido,telefono,email').single());
        }
        if (!row || !row.id) throw new Error('No se confirmó el alta del paciente.');
        showCreated(row, out.pending);
      } catch (err) { setError(errorText(err)); }
      finally { saving = false; var s = form.querySelector('.co-submit'); if (s) s.disabled = false; }
    };
    if (!d.open) d.showModal();
    (tel ? form.nombre : form.tel).focus();
  }
  function showDuplicates(host, hits, other) {
    host.replaceChildren();
    var box = el('div', 'co-dups'); box.setAttribute('role', 'alert'); box.append(el('strong', '', 'Ya existe alguien con ese teléfono'));
    hits.slice(0, 3).forEach(function (h) {
      var row = el('div', 'co-dup'); row.append(el('span', '', (h.name || 'Paciente') + (h.phone ? ', ' + h.phone : '')));
      var use = el('button', 'co-link-btn', 'Empezar su visita'); use.type = 'button'; use.onclick = function () { closeDialog(); openVisit(h.id); };
      row.append(use); box.append(row);
    });
    var again = el('button', 'co-link-btn', 'Es otra persona, crear de todos modos'); again.type = 'button'; again.onclick = other; box.append(again);
    host.append(box);
  }
  function showCreated(row, pending) {
    var d = dialog(), name = Q.listName(Object.assign({ registro_estado: pending ? 'pendiente' : '' }, row));
    d.innerHTML = '<div class="co-form co-created"><header><h2>Paciente creado</h2><button type="button" class="co-x" data-co-cancel aria-label="Cerrar">×</button></header>'
      + '<p class="co-ok"><b>' + esc(name) + '</b>' + (row.telefono ? '<span>' + esc(row.telefono) + '</span>' : '') + (pending ? '<span> Queda por registrar hasta que complete sus datos.</span>' : '') + '</p><div class="co-actions"></div></div>';
    d.querySelector('[data-co-cancel]').onclick = closeDialog;
    var actions = d.querySelector('.co-actions');
    function act(text, cls, fn) { var b = el('button', cls || 'co-secondary', text); b.type = 'button'; b.onclick = fn; actions.append(b); return b; }
    act('Empezar la visita', 'co-submit', function () { closeDialog(); openVisit(row.id); });
    if (pending && typeof window.enviarEnlaceRegistro === 'function') act('Enviar enlace para que llene sus datos', 'co-secondary', function (e) { window.enviarEnlaceRegistro({ id: row.id, telefono: row.telefono }, e.currentTarget); });
    act('Listo', 'co-ghost', closeDialog);
  }


  /* ── Recorrido de la visita ── */
  var STEP_MARK = { done: '✓', todo: '', unknown: '', optional: '' };
  function showView(which) {
    var home = $('[data-co-home]'), visit = $('[data-co-visit]'), iv = $('[data-co-interview]'), cl = $('[data-co-close]'), cs = $('[data-co-consent]');
    if (home) home.hidden = which !== 'home';
    if (visit) visit.hidden = which !== 'visit';
    if (iv) iv.hidden = which !== 'interview';
    if (cl) cl.hidden = which !== 'close';
    if (cs) cs.hidden = which !== 'consent';
    var wrap = $('.co-wrap'); if (wrap) wrap.dataset.coView = which;
    if (which !== 'home') closeDrawer(true);
    var r = root(); if (r && r.scrollIntoView) { try { r.scrollIntoView({ block: 'start' }); } catch (e) {} }
  }
  function fmtDay(v) { return new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(v)); }
  function canSignConsent() { return !!PN && (can('patients.manage') || can('clinical.write')); }
  function modelFor(v) {
    return V.build({ patient: v.patient, history: v.history, files: v.files, historyModel: window.SmylHistoryModel, canManage: can('patients.manage'), canWriteClinical: !!I && can('clinical.write'),
      consent: v.consent, consentSummary: PN ? PN.statusText(v.consent, fmtDay) : '', canSignConsent: canSignConsent(), canViewConsent: can('clinical.read') });
  }
  function appointmentOf(patientId, appointmentId) {
    return state.rows.find(function (r) { return r.patient_id === patientId && (appointmentId ? r.id === appointmentId : ORDER.indexOf(r.status) >= 0); }) || null;
  }
  async function loadVisit(id, appointmentId) {
    if (appointmentId === undefined && state.visit?.id === id) appointmentId = state.visit.appointmentId;
    var v = state.visit = { id: id, appointmentId:appointmentId || null, loading: true, error: '', patient: null, history: undefined, files: undefined, revision: 0, rawDoc: null, next: undefined, consent: undefined };
    renderVisit();
    try {
      var res = await Promise.all([
        query(window.sb.from('camila_pacientes').select('*').eq('tenant_id', state.tenant).eq('id', id).maybeSingle()),
        query(window.sb.from('smyl_patient_histories').select('revision,document').eq('tenant_id', state.tenant).eq('patient_id', id).maybeSingle()).then(function (row) { v.revision = row ? Number(row.revision) || 0 : 0; v.rawDoc = row ? row.document : null; return row ? Object.assign(window.SmylHistoryModel ? window.SmylHistoryModel.defaultHistory() : {}, row.document) : null; }).catch(function () { return undefined; }),
        query(window.sb.from('smyl_patient_files').select('category').eq('tenant_id', state.tenant).eq('patient_id', id).eq('status', 'active').limit(300)).catch(function () { return undefined; }),
        rpc('smyl_patient_consent_status', { p_patient_id: id }).catch(function () { return undefined; }),
        query(window.sb.from('smyl_appointments').select('starts_at').eq('tenant_id', state.tenant).eq('patient_id', id).eq('status', 'confirmed').gt('starts_at', new Date().toISOString()).order('starts_at').limit(1)).then(function (rows) { return rows && rows[0] ? rows[0].starts_at : null; }).catch(function () { return undefined; })
      ]);
      if (state.visit !== v) return;
      if (!res[0]) throw new Error('No encontré a este paciente.');
      if (!state.access || state.accessTenant !== state.tenant) await loadAccess();
      v.patient = res[0]; v.history = res[1]; v.files = res[2]; v.consent = res[3]; v.next = res[4]; v.loading = false;
      remember(id, Q.listName(v.patient) === 'Por registrar' ? (v.patient.telefono || 'Por registrar') : Q.displayName(v.patient));
    } catch (e) { if (state.visit !== v) return; v.loading = false; v.error = errorText(e); }
    renderVisit();
  }
  function openVisit(id, appointmentId) { showView('visit'); loadVisit(id,appointmentId || null); }
  function closeVisit() { state.visit = null; state.interview = null; stopConsent(); showView('home'); renderResume(); }
  function endVisit() { forget(); state.visit = null; state.interview = null; stopConsent(); state.flash = 'Visita terminada.'; showView('home'); renderResume(); renderFlash(); renderPill('consultorio'); }
  function renderFlash() { var f = $('[data-co-flash]'); if (!f) return; f.textContent = state.flash || ''; f.hidden = !state.flash; state.flash = ''; }
  function visitAction(id, step, button) {
    var v = state.visit, patient = v && v.patient; if (!patient) return;
    if (id === 'complete') { if (typeof window.abrirModalPaciente === 'function') { window.abrirModalPaciente(patient.id); watchModal(patient.id); } }
    else if (id === 'qr') openQr(patient);
    else if (id === 'link') { if (typeof window.enviarEnlaceRegistro === 'function') window.enviarEnlaceRegistro({ id: patient.id, telefono: patient.telefono }, button); }
    else if (id === 'confirm') confirmData(patient, button);
    else if (id === 'interview') startInterview(step.state === 'done');
    else if (id === 'consent') openConsentChoice(patient);
    else if (id === 'consent-view') viewConsent();
    else if (id === 'history') openSection(patient.id, 'history');
    else if (id === 'files') openSection(patient.id, 'files');
    else if (id === 'simulator') openClinicalTools({tool:'simulator',patientId:patient.id,patientName:Q.listName(patient),appointmentId:state.visit.appointmentId});
  }
  async function confirmData(patient, button) {
    button.disabled = true;
    try {
      var row = await query(window.sb.from('camila_pacientes').update({ registro_estado: 'completo', updated_at: new Date().toISOString() }).eq('id', patient.id).eq('tenant_id', state.tenant).eq('registro_estado', 'por_verificar').select('id').single());
      if (!row) throw new Error('La confirmación no fue registrada.');
      loadVisit(patient.id);
    } catch (e) { button.disabled = false; var note = $('[data-co-visit-note]'); if (note) note.textContent = 'No se pudo confirmar. Puede que otra persona ya lo hiciera o que tu rol no lo permita; actualiza e inténtalo de nuevo.'; }
  }
  /* El formulario de datos es el del panel: al cerrarse, se vuelve a leer al paciente. */
  function watchModal(id) {
    var modal = document.getElementById('modal-paciente'), seen = false, ticks = 0;
    if (!modal) return;
    var timer = setInterval(function () {
      var open = modal.classList.contains('visible'); // así abre y cierra el formulario del panel (abrirModalPaciente / cerrarModalPaciente)
      ticks++;
      if (open) seen = true;
      if ((seen && !open) || ticks > 900) { clearInterval(timer); if (seen && state.visit && state.visit.id === id) loadVisit(id); }
    }, 800);
  }
  function renderVisit() {
    var host = $('[data-co-visit]'), v = state.visit; if (!host || !v) return;
    host.replaceChildren();
    var back = el('button', 'co-link-btn co-back', '‹ Consultorio'); back.type = 'button'; back.onclick = closeVisit; host.append(back);
    if (v.loading) { host.append(skNode('detail', { label: 'Cargando al paciente' })); return; }
    if (v.error) { var retry = el('button', 'co-retry', 'Intentar de nuevo'); retry.type = 'button'; retry.onclick = function () { loadVisit(v.id); }; host.append(el('p', 'co-note', v.error), retry); return; }
    var p = v.patient, appt = appointmentOf(p.id,v.appointmentId), label = Q.listName(p), model = modelFor(v);
    var head = el('div', 'co-vhead'), who = el('div', 'co-q');
    who.append(el('h1', 'co-vname', label), el('small', '', [p.telefono, appt ? visitLabel(appt.status) + ', ' + fmtTime(appt.starts_at) : ''].filter(Boolean).join('. ')));
    head.append(el('span', 'co-av co-av-lg', Q.initials(Q.isPending(p) ? '' : Q.displayName(p))), who); host.append(head);
    var bar = el('div', 'co-bar'); bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', String(model.total)); bar.setAttribute('aria-valuenow', String(model.done)); bar.setAttribute('aria-label', 'Avance de la visita');
    var fill = el('i'); fill.style.width = Math.round(model.done / model.total * 100) + '%'; bar.append(fill);
    host.append(bar, el('p', 'co-vprogress', model.done === model.total ? 'Todo listo para esta visita.' : model.done + ' de ' + model.total + ' pasos listos.'));
    if (state.notice) { var ok = el('p', 'co-success', state.notice); ok.setAttribute('role', 'status'); host.append(ok); state.notice = ''; }
    var list = el('ol', 'co-steps');
    model.steps.forEach(function (step, i) {
      var li = el('li', 'co-step'); li.dataset.state = step.state; li.dataset.key = step.key; if (step.current) li.dataset.current = 'true';
      var mark = el('span', 'co-mark', step.state === 'done' ? STEP_MARK.done : String(i + 1)); mark.setAttribute('aria-hidden', 'true');
      var body = el('div', 'co-sbody'), t = el('b', '', step.title); body.append(t, el('small', '', step.text));
      var acts = el('div', 'co-sacts');
      step.actions.forEach(function (a) { var b = el('button', a.primary ? 'co-sgo' : 'co-sec', a.label); b.type = 'button'; b.onclick = function () { visitAction(a.id, step, b); }; acts.append(b); });
      if (step.key === 'estudios' && v.appointmentId && appt && state.access && can('cloud.read') && can('cloud.upload') && can('clinical.read') && window.SmylCloud?.openFromAppointment) {
        var upload = el('button', 'co-sec', 'Guardar en la Nube'); upload.type = 'button';
        upload.onclick = async function () {
          upload.disabled = true;
          function feedback(text) { var note = $('[data-co-visit-note]'); if (note && state.visit === v) { note.setAttribute('role','status'); note.textContent = text; } }
          try {
            await window.SmylCloud.openFromAppointment({tenant:state.tenant,patientId:p.id,appointmentId:appt.id,patientName:label,
              when:new Date(appt.starts_at).toLocaleDateString('es-MX')+' · '+fmtTime(appt.starts_at),
              isOpen:function(){return state.visit === v && upload.isConnected && upload.getClientRects().length > 0;},onSaved:feedback});
          } catch (error) { feedback(error.message); } finally { upload.disabled = false; }
        };
        acts.append(upload);
      }
      body.append(acts); li.append(mark, body); list.append(li);
    });
    host.append(list);
    host.append(el('p', 'co-note', ''));
    host.lastChild.dataset.coVisitNote = '';
    var full = el('button', 'co-tile co-full', 'Abrir expediente completo'); full.type = 'button'; full.onclick = function () { openPatient(p.id); };
    var close = el('button', 'co-sgo co-close', 'Cerrar la visita'); close.type = 'button'; close.onclick = openClose;
    var tools = el('button','co-tile co-full','Herramientas clínicas');
    tools.type = 'button';
    tools.onclick = function () {
      openClinicalTools({ patientId:p.id,patientName:label,appointmentId:v.appointmentId,branchId:v.appointmentId && appt ? appt.branch_id : null });
    };
    host.insertBefore(tools,bar);
    // Receta médica: captura, emisión e impresión (la validación legal vive en la función SQL; ver docs/RECETA_REQUISITOS.md).
    if (window.SmylPrescriptions && typeof window.SmylPrescriptions.open === 'function') {
      var rx = el('button', 'co-tile co-full', 'Receta médica'); rx.type = 'button';
      rx.onclick = function () { window.SmylPrescriptions.open({ patientId: p.id, patientName: label, appointmentId: v.appointmentId || null, branchId: appt ? appt.branch_id : null }); };
      host.insertBefore(rx, bar);
    }
    host.append(full, close);
  }

  /* ── Historia por preguntas ──
   * Una pregunta a la vez, con el mismo documento y el mismo guardado que el editor del expediente (SmylHistoryInterview arma el
   * documento con SmylHistoryModel). El borrador vive solo en memoria; lo único que guarda es «Guardar historia» al final. */
  var ROW_FIELDS = {
    allergy: [['substance', 'Alergia a', 'Ej. penicilina'], ['reaction', 'Reacción (opcional)', 'Ej. urticaria']],
    alert: [['text', 'Qué debe saberse', 'Ej. toma anticoagulantes']],
    condition: [['name', 'Condición', 'Ej. hipertensión']],
    medication: [['name', 'Medicamento', 'Ej. losartán'], ['dose', 'Dosis (opcional)', 'Ej. 50 mg'], ['frequency', 'Frecuencia (opcional)', 'Ej. cada 24 horas']],
    surgery: [['procedure', 'Cirugía u hospitalización', 'Ej. apendicectomía']]
  };
  var SEVERITY = [['low', 'Baja'], ['moderate', 'Moderada'], ['high', 'Alta']];
  function startInterview(all) {
    var v = state.visit, H = window.SmylHistoryModel;
    if (!I || !H || !v || !v.patient || v.history === undefined) return;
    var keys = all ? I.QUESTIONS.map(function (q) { return q.key; }) : I.pendingKeys(v.rawDoc, H);
    if (!keys.length) keys = I.QUESTIONS.map(function (q) { return q.key; });
    state.interview = { patientId: v.patient.id, draft: I.create(v.rawDoc, H), keys: keys, index: 0, phase: 'question', saving: false, error: '' };
    showView('interview'); renderInterview();
  }
  function interviewDirty() { var iv = state.interview, v = state.visit; return !!(iv && I.isDirty(iv.draft, v && v.rawDoc)); }
  function leaveInterview() {
    if (interviewDirty() && !window.confirm('¿Salir sin guardar? Las respuestas de esta entrevista se perderán.')) return;
    state.interview = null; showView('visit'); renderVisit();
  }
  function questionIndex(key) { return I.QUESTIONS.map(function (q) { return q.key; }).indexOf(key); }
  function syncInterviewNav() {
    var iv = state.interview; if (!iv || iv.phase !== 'question') return;
    var next = $('[data-co-next]'); if (next) next.disabled = !I.isAnswered(iv.draft, iv.keys[iv.index]);
  }
  function ivButton(text, cls, fn) { var b = el('button', cls, text); b.type = 'button'; b.onclick = fn; return b; }
  function renderInterview() {
    var iv = state.interview, host = $('[data-co-interview]'), v = state.visit; if (!host || !iv) return;
    host.replaceChildren();
    var name = v && v.patient ? (Q.isPending(v.patient) ? 'Por registrar' : Q.displayName(v.patient)) : '';
    var top = el('div', 'co-ivtop'); top.append(ivButton('‹ Salir', 'co-link-btn', leaveInterview), el('span', 'co-ivname', name)); host.append(top);
    if (iv.phase === 'review') { renderReview(host); return; }
    var key = iv.keys[iv.index], q = I.question(key), a = iv.draft.answers[key];
    var seg = el('div', 'co-seg'); seg.setAttribute('role', 'progressbar'); seg.setAttribute('aria-valuemin', '1'); seg.setAttribute('aria-valuemax', String(iv.keys.length)); seg.setAttribute('aria-valuenow', String(iv.index + 1)); seg.setAttribute('aria-label', 'Pregunta ' + (iv.index + 1) + ' de ' + iv.keys.length);
    iv.keys.forEach(function (k, i) { var s2 = el('i'); if (i <= iv.index) s2.dataset.on = 'true'; seg.append(s2); });
    host.append(seg, el('p', 'co-vprogress', 'Pregunta ' + (iv.index + 1) + ' de ' + iv.keys.length));
    var title = el('h1', 'co-qtitle', q.title); title.tabIndex = -1; host.append(title);
    if (q.hint) { var hint = el('p', 'co-hint', q.hint); if (q.safety) hint.dataset.safety = 'true'; host.append(hint); }
    var locked = q.kind === 'text' ? !!a.text.trim() : a.rows.some(function (r) { return Object.keys(r).some(function (f) { return String(r[f] || '').trim(); }); });
    var choice = el('div', 'co-choice'); choice.setAttribute('role', 'group'); choice.setAttribute('aria-label', q.label);
    [['no', 'No'], ['yes', 'Sí']].concat(q.safety ? [] : [['unknown', 'No lo sé']]).forEach(function (c) {
      var b = ivButton(c[1], 'co-ch', function () { iv.draft = I.setStatus(iv.draft, key, c[0]); renderInterview(); });
      b.setAttribute('aria-pressed', String(a.status === c[0])); b.dataset.value = c[0];
      if (locked && c[0] !== 'yes') { b.disabled = true; b.title = 'Quita primero lo que ya está registrado'; }
      choice.append(b);
    });
    host.append(choice);
    if (q.safety && !locked) host.append(ivButton('No lo sé, confirmarlo después', 'co-sec co-later', function () { iv.draft = I.setStatus(iv.draft, key, 'unknown'); renderInterview(); }));
    if (a.status === 'unknown' && !locked) host.append(el('p', 'co-note', 'Quedará como «no se sabe» y la historia seguirá pendiente de confirmar.'));
    if (a.status === 'yes' || locked) host.append(q.kind === 'text' ? textEditor(iv, q, a) : rowsEditor(iv, q, a));
    var nav = el('div', 'co-ivnav');
    nav.append(ivButton('Anterior', 'co-sec', function () { if (iv.index > 0) { iv.index--; renderInterview(); } else leaveInterview(); }));
    var next = ivButton(iv.index === iv.keys.length - 1 ? 'Revisar' : 'Siguiente', 'co-sgo', function () { if (iv.index < iv.keys.length - 1) iv.index++; else iv.phase = 'review'; renderInterview(); });
    next.dataset.coNext = ''; next.disabled = !I.isAnswered(iv.draft, key); nav.append(next); host.append(nav);
    title.focus({ preventScroll: false });
  }
  function labeledInput(label, placeholder, value, onInput, tag) {
    var wrap = el('label', 'co-field'), input = document.createElement(tag || 'input');
    if (!tag) input.type = 'text'; else input.rows = 3;
    input.value = value || ''; input.placeholder = placeholder || ''; input.maxLength = tag ? 600 : 150; input.autocomplete = 'off';
    input.addEventListener('input', function () { onInput(input.value); syncInterviewNav(); });
    wrap.append(el('span', '', label), input); return wrap;
  }
  function textEditor(iv, q, a) {
    var box = el('div', 'co-editor');
    box.append(labeledInput(q.primaryLabel, q.primaryHint, a.text, function (value) { iv.draft = I.setText(iv.draft, q.key, value); }, 'textarea'));
    return box;
  }
  function rowsEditor(iv, q, a) {
    var box = el('div', 'co-editor'), record = q.kind === 'alert' ? 'alert' : q.record;
    a.rows.forEach(function (row, i) {
      var card = el('fieldset', 'co-rowcard'); if (a.rows.length > 1) card.append(el('legend', '', q.primaryLabel + ' ' + (i + 1)));
      ROW_FIELDS[record].forEach(function (f) { card.append(labeledInput(f[1], f[2], row[f[0]], function (value) { iv.draft = I.setField(iv.draft, q.key, i, f[0], value); })); });
      if (record === 'allergy') {
        var sev = el('div', 'co-sev'); sev.setAttribute('role', 'group'); sev.setAttribute('aria-label', 'Gravedad');
        SEVERITY.forEach(function (c) { var b = ivButton(c[1], 'co-chipbtn', function () { iv.draft = I.setField(iv.draft, q.key, i, 'severity', row.severity === c[0] ? '' : c[0]); renderInterview(); }); b.setAttribute('aria-pressed', String(row.severity === c[0])); sev.append(b); });
        card.append(el('span', 'co-fieldlabel', 'Gravedad (opcional)'), sev);
      }
      var empty = !Object.keys(row).some(function (f) { return String(row[f] || '').trim(); });
      if (a.rows.length > 1 || !empty) card.append(ivButton('Quitar', 'co-link-btn co-remove', function () { iv.draft = I.removeRow(iv.draft, q.key, i); renderInterview(); }));
      box.append(card);
    });
    if (a.rows.length < (window.SmylHistoryModel.MAX_RECORDS || 20)) box.append(ivButton('+ ' + q.add, 'co-sec co-addrow', function () { iv.draft = I.addRow(iv.draft, q.key); renderInterview(); }));
    return box;
  }
  function renderReview(host) {
    var iv = state.interview, probs = I.problems(iv.draft), dirty = interviewDirty();
    var title = el('h1', 'co-qtitle', 'Revisa y guarda'); title.tabIndex = -1;
    host.append(title, el('p', 'co-hint', 'Esto es lo que quedará en la historia clínica. Puedes cambiar cualquier respuesta.'));
    var list = el('ul', 'co-review');
    I.QUESTIONS.forEach(function (q) {
      var li = el('li'), lines = I.summary(iv.draft, q.key), problem = probs.filter(function (p) { return p.key === q.key; })[0];
      var info = el('div', 'co-q'); info.append(el('b', '', q.label)); lines.forEach(function (l) { info.append(el('small', '', l)); });
      if (problem) { var pe = el('small', 'co-problem', problem.message); info.append(pe); }
      li.append(info, ivButton('Cambiar', 'co-link-btn', function () { iv.keys = I.QUESTIONS.map(function (x) { return x.key; }); iv.index = questionIndex(q.key); iv.phase = 'question'; renderInterview(); }));
      list.append(li);
    });
    host.append(list);
    var err = el('p', 'co-error-box', iv.error); err.setAttribute('role', 'alert'); err.hidden = !iv.error; host.append(err);
    if (!dirty) host.append(el('p', 'co-note', 'No hay cambios que guardar.'));
    var save = ivButton(iv.saving ? 'Guardando…' : 'Guardar historia', 'co-sgo co-save', saveInterview); save.disabled = iv.saving || !dirty || probs.length > 0; save.dataset.coSave = '';
    var back = ivButton('Volver', 'co-sec', function () { iv.phase = 'question'; iv.index = Math.min(iv.index, iv.keys.length - 1); renderInterview(); });
    var nav = el('div', 'co-ivnav'); nav.append(back, save); host.append(nav);
    title.focus({ preventScroll: false });
  }
  async function saveInterview() {
    var iv = state.interview, v = state.visit; if (!iv || iv.saving || !v) return;
    if (I.problems(iv.draft).length) return;
    iv.saving = true; iv.error = ''; renderInterview();
    try {
      await rpc('smyl_save_patient_history', { p_patient_id: iv.patientId, p_expected_revision: v.revision, p_document: I.toDocument(iv.draft) });
      state.interview = null; state.notice = 'Historia guardada.'; showView('visit'); loadVisit(iv.patientId);
    } catch (e) {
      iv.saving = false;
      iv.error = e && e.code === '40001' ? 'La historia cambió en otra sesión y tus respuestas no se guardaron. Sal y vuelve a empezar para ver lo último.'
        : e && e.code === '42501' ? 'Tu rol no permite guardar datos clínicos.' : errorText(e);
      renderInterview();
    }
  }


  /* ── Cierre de la visita ──
   * Resumen de lo que quedó hecho y lo que falta, y los pasos que suelen seguir: agendar, cobrar y despedirse. No bloquea nada:
   * se puede terminar con pasos pendientes (siguen en «Te falta resolver» del expediente). Cobros y la agenda se abren en sus
   * pantallas; el mensaje de WhatsApp solo lleva cortesía y la próxima cita. */
  function fmtLong(v) { return new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(v)) + ' a las ' + fmtTime(v); }
  function openClose() { if (!state.visit || !state.visit.patient) return; showView('close'); renderClose(); }
  function backToVisit() { showView('visit'); renderVisit(); }
  function renderClose() {
    var host = $('[data-co-close]'), v = state.visit; if (!host || !v || !v.patient) return;
    host.replaceChildren();
    var p = v.patient, name = Q.isPending(p) ? 'Por registrar' : Q.displayName(p);
    var top = el('div', 'co-ivtop'); top.append(ivButton('‹ Volver a la visita', 'co-link-btn', backToVisit), el('span', 'co-ivname', name)); host.append(top);
    var title = el('h1', 'co-qtitle', 'Cerrar la visita'); title.tabIndex = -1; host.append(title);
    var model = modelFor(v), sum = V.closing(model);
    host.append(el('p', 'co-hint', sum.missing ? 'Quedó pendiente ' + (sum.missing === 1 ? '1 cosa' : sum.missing + ' cosas') + '. Puedes terminar la visita igual y retomarlo después.' : sum.unchecked ? 'No pude comprobar todo con tu rol, revisa lo que aparece como «sin comprobar».' : 'Todo lo de esta visita quedó listo.'));
    var list = el('ul', 'co-review co-closing');
    sum.items.forEach(function (it) {
      var li = el('li'), info = el('div', 'co-q'), mark = el('span', 'co-cmark', it.state === 'done' ? '✓' : it.state === 'todo' ? '!' : '?');
      mark.dataset.state = it.state; mark.setAttribute('aria-hidden', 'true');
      info.append(el('b', '', it.title), el('small', '', it.state === 'unknown' ? 'Sin comprobar.' : it.text));
      li.dataset.state = it.state; li.append(mark, info);
      if (it.state !== 'done') li.append(ivButton(it.state === 'todo' ? 'Completar' : 'Ver', 'co-link-btn', backToVisit));
      list.append(li);
    });
    host.append(list);
    /* Próxima cita */
    var next = v.next, nextText = next ? fmtLong(next) : '';
    var sec = el('div', 'co-csec');
    sec.append(el('b', '', 'Próxima cita'), el('small', '', next === undefined ? 'No se pudo comprobar.' : next ? nextText : 'Todavía no tiene una agendada.'));
    if (can('schedule.manage') && window.SmylSchedule && typeof window.SmylSchedule.bookFor === 'function') {
      var book = ivButton(next ? 'Agendar otra cita' : 'Agendar cita', next ? 'co-sec' : 'co-sgo', function () { window.SmylSchedule.bookFor({ id: p.id, nombre: p.nombre, apellido: p.apellido, telefono: p.telefono, email: p.email }); });
      book.dataset.coBook = ''; sec.append(book);
    }
    host.append(sec);
    /* Cobro */
    if (can('finance.read')) {
      var pay = el('div', 'co-csec'); pay.append(el('b', '', 'Cuenta del paciente'), el('small', '', 'Abre Cobros y caja para revisar el cargo pendiente de esta visita.'));
      var go = ivButton('Ir a Cobros y caja', 'co-sec', function () { if (typeof window.ir === 'function') window.ir('caja'); }); go.dataset.coPay = ''; pay.append(go); host.append(pay);
    }
    /* Despedida por WhatsApp */
    var message = V.farewell({ name: Q.isPending(p) ? '' : Q.displayName(p), nextText: nextText }), url = Q.whatsappUrl(p.telefono, message);
    var wa = el('div', 'co-csec'); wa.append(el('b', '', 'Despedida'), el('small', '', 'Mensaje que se enviará (puedes editarlo en WhatsApp):'));
    var box = el('p', 'co-msg', message); box.dataset.coMsg = ''; wa.append(box);
    var send = ivButton('Enviar por WhatsApp', 'co-sec', function () { window.open(url, '_blank', 'noopener'); }); send.dataset.coSend = '';
    if (!url) { send.disabled = true; wa.append(send, el('small', '', 'Falta un teléfono válido para enviarlo.')); } else wa.append(send);
    host.append(wa);
    var end = ivButton('Terminar la visita', 'co-sgo co-end co-endfull', endVisit);
    host.append(end);
    title.focus({ preventScroll: false });
  }


  /* ── Código QR de registro ──
   * La persona escanea el código y llena sus datos en su propio celular (registro-paciente.html, enlace de un solo uso que
   * vence a los 7 días). Mientras el código está abierto, la pantalla revisa cada pocos segundos si ya terminó. */
  var QR_POLL_MS = Number(window.SMYL_QR_POLL_MS) || 4000, QR_MAX_POLLS = 150;
  state.qr = null;
  function qrSvg(text) {
    if (typeof window.qrcode !== 'function') return '';
    try { var code = window.qrcode(0, 'M'); code.addData(text); code.make(); return code.createSvgTag({ cellSize: 6, margin: 2, scalable: true }); } catch (e) { return ''; }
  }
  function registrationUrl(token) { return location.origin + location.pathname.replace(/[^/]*$/, '') + 'registro-paciente.html?token=' + encodeURIComponent(token); }
  function stopQr() { if (state.qr) { clearInterval(state.qr.timer); state.qr = null; } }
  function qrError(err) {
    var code = err && err.code, msg = String(err && err.message || '');
    if (code === '42501') return 'Tu rol no permite crear enlaces de registro.';
    if (/PGRST202|42883|schema cache/i.test(code + ' ' + msg)) return 'Falta aplicar la migración de enlaces de registro en la base de datos.';
    if (code === '22023') return 'Este paciente ya tiene su registro completo.';
    return 'No se pudo crear el código. Revisa tu conexión e inténtalo de nuevo.';
  }
  async function readRegistration(id) {
    var row;
    try { row = await query(window.sb.from('camila_pacientes').select('registro_estado,nombre').eq('tenant_id', state.tenant).eq('id', id).maybeSingle()); }
    catch (e) { row = await query(window.sb.from('camila_pacientes').select('nombre').eq('tenant_id', state.tenant).eq('id', id).maybeSingle()); }   // sin la columna aún: se deduce del nombre
    return row;
  }
  async function openQr(patient) {
    var d = dialog(); if (!d) return;
    stopQr();
    var q = state.qr = { id: patient.id, timer: null, polls: 0 };
    d.innerHTML = '<div class="co-form co-qr"><header><h2>Que llene sus datos</h2><button type="button" class="co-x" data-co-cancel aria-label="Cerrar">×</button></header><div data-co-qr-body>' + skHtml('text', { lines: 3, label: 'Preparando el código' }) + '</div></div>';
    d.querySelector('[data-co-cancel]').onclick = closeDialog;
    d.addEventListener('close', function () { if (state.qr === q) stopQr(); }, { once: true });
    if (!d.open) d.showModal();
    var body = d.querySelector('[data-co-qr-body]');
    try {
      var token = await rpc('smyl_create_registration_link', { p_patient_id: patient.id });
      if (state.qr !== q) return;
      if (!/^[0-9a-f]{64}$/.test(String(token || ''))) throw new Error('Respuesta inesperada.');
      var url = registrationUrl(token), svg = qrSvg(url);
      body.replaceChildren();
      var box = el('div', 'co-qrbox'); box.setAttribute('role', 'img'); box.setAttribute('aria-label', 'Código QR para que el paciente llene sus datos');
      if (svg) box.innerHTML = svg; else box.append(el('p', 'co-note-dark', 'No se pudo dibujar el código. Usa el enlace de abajo.'));
      var hint = el('p', 'co-qrhint', 'Que lo escanee con la cámara de su celular. El enlace sirve una sola vez y vence en 7 días.');
      var status = el('p', 'co-qrstatus'); status.setAttribute('role', 'status'); status.dataset.coQrStatus = '';
      var dot = el('i', 'co-pulse'); dot.setAttribute('aria-hidden', 'true'); status.append(dot, el('span', '', 'Esperando a que termine…'));
      var field = document.createElement('input'); field.className = 'co-qrlink'; field.readOnly = true; field.value = url; field.setAttribute('aria-label', 'Enlace de registro'); field.onfocus = function () { field.select(); };
      var acts = el('div', 'co-actions'), wa = Q.whatsappUrl(patient.telefono, 'Hola, para tener tu expediente listo antes de tu cita, completa tus datos aquí (vence en 7 días): ' + url);
      function act(text, cls, fn) { var b = el('button', cls, text); b.type = 'button'; b.onclick = fn; acts.append(b); return b; }
      if (wa) act('Enviarlo por WhatsApp', 'co-secondary', function () { window.open(wa, '_blank', 'noopener'); }).dataset.coQrWa = '';
      var copy = act('Copiar enlace', 'co-secondary', async function () { try { await navigator.clipboard.writeText(url); copy.textContent = 'Enlace copiado'; } catch (e) { field.focus(); field.select(); copy.textContent = 'Selecciona y copia el enlace'; } });
      act('Cerrar', 'co-ghost', closeDialog);
      body.append(box, hint, status, field, acts);
      q.timer = setInterval(async function () {
        if (state.qr !== q) return;
        q.polls++;
        if (q.polls > QR_MAX_POLLS) { clearInterval(q.timer); status.replaceChildren(el('span', '', 'Dejé de esperar. Cierra y vuelve a abrir el código si hace falta.')); return; }
        try {
          var row = await readRegistration(patient.id);
          if (state.qr !== q || !row) return;
          if (!Q.isPending(row)) {
            clearInterval(q.timer);
            status.replaceChildren(el('span', 'co-qrdone', '✓ Ya llenó sus datos.'), el('small', '', row.registro_estado === 'por_verificar' ? ' Falta que los confirmes.' : ''));
            acts.replaceChildren(); act('Ver sus datos', 'co-submit', function () { closeDialog(); loadVisit(patient.id); });
          }
        } catch (e) { /* sin conexión un momento: se sigue intentando */ }
      }, QR_POLL_MS);
    } catch (err) {
      if (state.qr !== q) return;
      body.replaceChildren(el('p', 'co-error', qrError(err)), (function () { var b = el('button', 'co-ghost', 'Cerrar'); b.type = 'button'; b.onclick = closeDialog; return b; })());
    }
  }


  /* «Pedir firma»: una sola puerta. Se explica qué firma el paciente y se elige DÓNDE firma. */
  function openConsentChoice(patient) {
    var d = dialog(); if (!d) return;
    d.innerHTML = '<div class="co-form co-qr"><header><h2>Consentimiento de privacidad</h2><button type="button" class="co-x" data-co-cancel aria-label="Cerrar">×</button></header><div data-co-choice-body></div></div>';
    d.querySelector('[data-co-cancel]').onclick = closeDialog;
    var body = d.querySelector('[data-co-choice-body]');
    body.append(el('p', 'co-choice-what', 'El paciente va a firmar que leyó cómo la clínica cuida sus datos personales y de salud, y va a decidir si permite el uso de inteligencia artificial, WhatsApp y promociones. Decir que no no cambia su atención.'));
    body.append(el('p', 'co-choice-ask', '¿Dónde va a firmar?'));
    function opt(title, text, fn, attr) { var b = el('button', 'co-choice-opt'); b.type = 'button'; b.dataset[attr] = ''; b.append(el('strong', '', title), el('span', '', text)); b.onclick = fn; body.append(b); }
    opt('En esta pantalla', 'Le pasas este celular o tablet y firma con el dedo.', function () { closeDialog(); startConsent(); }, 'coChoiceHere');
    opt('En su celular', 'Escanea un código QR o le mandas un enlace por WhatsApp.', function () { openConsentLink(patient); }, 'coChoicePhone');
    if (!d.open) d.showModal();
  }

  /* ── Firma desde el celular del paciente ──
   * Se crea un enlace de un solo uso (vence a las 48 h) a aviso-firma.html. El paciente lee, decide (IA, WhatsApp, promociones),
   * firma con el dedo y la firma queda en su ficha. Mientras el código está abierto se revisa cada pocos segundos si ya firmó. */
  function consentLinkUrl(token) { return location.origin + location.pathname.replace(/[^/]*$/, '') + 'aviso-firma.html?token=' + encodeURIComponent(token); }
  function consentLinkError(err) {
    var code = err && err.code, msg = String(err && err.message || '');
    if (code === '42501') return 'Tu rol no permite enviar avisos a firmar.';
    if (/PGRST202|42883|schema cache/i.test(code + ' ' + msg)) return 'Falta aplicar la migración de firma por enlace en la base de datos.';
    return 'No se pudo crear el enlace. Revisa tu conexión e inténtalo de nuevo.';
  }
  async function openConsentLink(patient) {
    var d = dialog(); if (!d) return;
    stopQr();
    var q = state.qr = { id: patient.id, timer: null, polls: 0 };
    d.innerHTML = '<div class="co-form co-qr"><header><h2>Que firme desde su celular</h2><button type="button" class="co-x" data-co-cancel aria-label="Cerrar">×</button></header><div data-co-qr-body>' + skHtml('text', { lines: 3, label: 'Preparando el enlace' }) + '</div></div>';
    d.querySelector('[data-co-cancel]').onclick = closeDialog;
    d.addEventListener('close', function () { if (state.qr === q) stopQr(); }, { once: true });
    if (!d.open) d.showModal();
    var body = d.querySelector('[data-co-qr-body]');
    try {
      var token = await rpc('smyl_create_consent_link', { p_patient_id: patient.id });
      if (state.qr !== q) return;
      if (!/^[0-9a-f]{64}$/.test(String(token || ''))) throw new Error('Respuesta inesperada.');
      var url = consentLinkUrl(token), svg = qrSvg(url);
      body.replaceChildren();
      var box = el('div', 'co-qrbox'); box.setAttribute('role', 'img'); box.setAttribute('aria-label', 'Código QR para que el paciente firme el aviso de privacidad');
      if (svg) box.innerHTML = svg; else box.append(el('p', 'co-note-dark', 'No se pudo dibujar el código. Usa el enlace de abajo.'));
      var cap = el('p', 'co-qrcap', 'Escanéalo con la cámara del celular'); 
      var hint = el('p', 'co-qrhint', 'El enlace sirve una sola vez y vence en 48 horas. Si generas otro, el anterior deja de servir.');
      var status = el('p', 'co-qrstatus'); status.setAttribute('role', 'status'); status.dataset.coQrStatus = '';
      var dot = el('i', 'co-pulse'); dot.setAttribute('aria-hidden', 'true'); status.append(dot, el('span', '', 'Esperando su firma…'));
      var field = document.createElement('input'); field.className = 'co-qrlink'; field.readOnly = true; field.value = url; field.setAttribute('aria-label', 'Enlace para firmar el aviso'); field.onfocus = function () { field.select(); };
      var more = document.createElement('details'); more.className = 'co-qrmore'; var sum = document.createElement('summary'); sum.textContent = 'Ver el enlace'; more.append(sum, field);
      var acts = el('div', 'co-actions'), wa = Q.whatsappUrl(patient.telefono, 'Hola, antes de tu atención te pedimos leer y firmar nuestro aviso de privacidad desde tu celular (el enlace vence en 48 horas): ' + url);
      function act(text, cls, fn) { var b = el('button', cls, text); b.type = 'button'; b.onclick = fn; acts.append(b); return b; }
      if (wa) act('Enviarlo por WhatsApp', 'co-submit', function () { window.open(wa, '_blank', 'noopener'); }).dataset.coQrWa = '';
      var copy = act('Copiar enlace', 'co-secondary', async function () { try { await navigator.clipboard.writeText(url); copy.textContent = 'Enlace copiado'; } catch (e) { field.focus(); field.select(); copy.textContent = 'Selecciona y copia el enlace'; } });
      act('Cerrar', 'co-ghost', closeDialog);
      var what = el('p', 'co-qrwhat', 'El paciente va a firmar que leyó cómo la clínica cuida sus datos personales y de salud, y a decidir si permite IA, WhatsApp y promociones. Decir que no no cambia su atención.');
      body.append(what, box, cap, status, acts, more, hint);
      q.timer = setInterval(async function () {
        if (state.qr !== q) return;
        q.polls++;
        if (q.polls > QR_MAX_POLLS) { clearInterval(q.timer); status.replaceChildren(el('span', '', 'Dejé de esperar. Cierra y vuelve a abrir el enlace si hace falta.')); return; }
        try {
          var st = await rpc('smyl_patient_consent_status', { p_patient_id: patient.id });
          if (state.qr !== q || !st || !st.signed) return;
          clearInterval(q.timer);
          status.replaceChildren(el('span', 'co-qrdone', '✓ Ya firmó el aviso.'));
          acts.replaceChildren(); act('Ver la visita', 'co-submit', function () { closeDialog(); loadVisit(patient.id); });
        } catch (e) { /* sin conexión un momento: se sigue intentando */ }
      }, QR_POLL_MS);
    } catch (err) {
      if (state.qr !== q) return;
      body.replaceChildren(el('p', 'co-error', consentLinkError(err)), (function () { var b = el('button', 'co-ghost', 'Cerrar'); b.type = 'button'; b.onclick = closeDialog; return b; })());
    }
  }


  /* ── Firma del aviso de privacidad ──
   * El paciente lee el aviso, firma con el dedo y se guarda con smyl_record_patient_consent: la base conserva el TEXTO EXACTO que
   * se mostró (y calcula su huella), su versión, si era el modelo provisional, quién firmó y la imagen. La firma solo vive en memoria
   * hasta guardar; no se guarda nada en el navegador. */
  state.consent = null;
  function stopConsent() { if (state.consent && state.consent.onResize) window.removeEventListener('resize', state.consent.onResize); state.consent = null; }
  async function clinicName() {
    if (state.clinicName !== undefined) return state.clinicName;
    try { var row = await query(window.sb.from('camila_tenants').select('nombre').eq('id', state.tenant).maybeSingle()); state.clinicName = row && row.nombre ? String(row.nombre) : ''; }
    catch (e) { state.clinicName = ''; }
    return state.clinicName;
  }
  async function startConsent() {
    var v = state.visit; if (!v || !v.patient || !PN) return;
    var name = await clinicName();
    var context = null;
    try { var ctxRes = await window.sb.rpc('smyl_privacy_notice_context'); context = ctxRes && !ctxRes.error && ctxRes.data ? { address: ctxRes.data.clinic_address, email: ctxRes.data.clinic_email } : null; } catch (e) { context = null; }
    if (state.visit !== v) return;
    state.consent = { patientId: v.patient.id, notice: PN.render(name, context), clinic: name, context: context, strokes: [], relation: 'patient', checked: false, read: false, choice: {}, name: Q.isPending(v.patient) ? '' : Q.displayName(v.patient), saving: false, error: '', onResize: null };
    showView('consent'); renderConsent();
  }
  function consentInk(c) { var cv = c.canvas; return PN.inkOf(c.strokes.map(function (st) { return st.map(function (pt) { return { x: pt.x * cv.clientWidth, y: pt.y * cv.clientHeight }; }); })); }
  var CONSENT_CHOICES = [['ai_processing', 'Inteligencia artificial', 'Que la clínica use herramientas de IA de proveedores externos para apoyar su atención (por ejemplo, analizar o simular fotografías). Puede negarse sin que se le niegue la atención.'], ['whatsapp', 'WhatsApp', 'Que la clínica le escriba por WhatsApp para recordatorios de cita y seguimiento.'], ['marketing', 'Promociones', 'Que la clínica le envíe promociones e información de sus servicios.']];
  function consentCheck(c) {
    var res = PN.validate({ name: c.name, relation: c.relation, read: c.read, checked: c.checked, ink: c.canvas ? consentInk(c) : { ok: false } });
    if (!res.ok) return res;
    for (var i = 0; i < CONSENT_CHOICES.length; i++) if (typeof c.choice[CONSENT_CHOICES[i][0]] !== 'boolean') return { ok: false, field: 'choice', message: 'Falta elegir Sí o No en: ' + CONSENT_CHOICES[i][1] + '.' };
    return res;
  }
  function syncConsent() {
    var c = state.consent; if (!c) return;
    var res = consentCheck(c), save = $('[data-co-consent-save]'), hint = $('[data-co-consent-hint]'), clear = $('[data-co-consent-clear]');
    var cbx = $('[data-co-consent-check]'); if (cbx) cbx.disabled = !c.read;
    if (save) save.disabled = c.saving || !res.ok;
    if (hint) hint.textContent = c.saving ? '' : res.ok ? '' : res.message;
    if (clear) clear.disabled = !c.strokes.length;
  }
  function paintSignature(c) {
    var cv = c.canvas, ctx = cv.getContext('2d'), dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#0F2236';
    c.strokes.forEach(function (st) {
      ctx.beginPath();
      st.forEach(function (pt, i) { if (i) ctx.lineTo(pt.x * w, pt.y * h); else ctx.moveTo(pt.x * w, pt.y * h); });
      if (st.length === 1) ctx.lineTo(st[0].x * w + 0.1, st[0].y * h);
      ctx.stroke();
    });
  }
  /* PNG de la firma sobre fondo blanco y de tamaño acotado (la base acepta hasta ~120 KB). */
  function signatureImage(c) {
    var out = document.createElement('canvas'), cv = c.canvas, tries = [[600, 200], [450, 150], [300, 100]], png = '';
    for (var i = 0; i < tries.length; i++) {
      out.width = tries[i][0]; out.height = tries[i][1];
      var ctx = out.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, out.width, out.height);
      ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#0F2236';
      c.strokes.forEach(function (st) { ctx.beginPath(); st.forEach(function (pt, k) { var x = pt.x * out.width, y = pt.y * out.height; if (k) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); if (st.length === 1) ctx.lineTo(st[0].x * out.width + 0.1, st[0].y * out.height); ctx.stroke(); });
      png = out.toDataURL('image/png');
      if (png.length <= 110000) break;
    }
    return png;
  }
  function leaveConsent() {
    var c = state.consent;
    if (c && c.strokes.length && !window.confirm('¿Salir sin guardar la firma? Se perderá lo que dibujó.')) return;
    stopConsent(); showView('visit'); renderVisit();
  }
  function renderConsent() {
    var c = state.consent, host = $('[data-co-consent]'), v = state.visit; if (!host || !c) return;
    if (c.onResize) window.removeEventListener('resize', c.onResize);
    host.replaceChildren();
    var top = el('div', 'co-ivtop'); top.append(ivButton('‹ Volver a la visita', 'co-link-btn', leaveConsent), el('span', 'co-ivname', v && v.patient ? (Q.isPending(v.patient) ? 'Por registrar' : Q.displayName(v.patient)) : '')); host.append(top);
    if (c.notice.provisional) { var warn = el('p', 'co-warn', 'Aviso incompleto: registra el domicilio de la sucursal y el correo de la clínica en Configuración. Conviene que tu asesor legal revise el aviso.'); warn.dataset.coProvisional = ''; host.append(warn); }
    var title = el('h1', 'co-qtitle', c.notice.title); title.tabIndex = -1; host.append(title);
    host.append(el('p', 'co-hint', 'Pásale el celular al paciente. Con su firma confirma que leyó cómo la clínica cuida sus datos personales y de salud, y registra qué permite sobre IA, WhatsApp y promociones. Decir que no no cambia su atención.'));
    var box = el('div', 'co-notice'); box.tabIndex = 0; box.setAttribute('role', 'region'); box.setAttribute('aria-label', 'Texto del aviso de privacidad');
    c.notice.text.split('\n\n').forEach(function (par) { box.append(el('p', '', par)); }); host.append(box);
    var more = el('p', 'co-note', 'Desliza el texto hasta el final para poder aceptarlo.'); more.dataset.coConsentMore = ''; host.append(more);
    function checkRead() { if (!c.read && box.scrollTop + box.clientHeight >= box.scrollHeight - 4) { c.read = true; more.hidden = true; syncConsent(); } }
    box.addEventListener('scroll', checkRead);
    var who = labeledInput('Nombre de quien firma', 'Nombre completo', c.name, function (value) { c.name = value; });
    who.querySelector('input').autocomplete = 'name'; host.append(who);
    var rel = el('div', 'co-choice'); rel.setAttribute('role', 'group'); rel.setAttribute('aria-label', 'Quién firma');
    [['patient', 'Firma el paciente'], ['guardian', 'Firma su tutor']].forEach(function (o) {
      var b = ivButton(o[1], 'co-ch co-ch-sm', function () { c.relation = o[0]; rel.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', String(x.dataset.value === c.relation)); }); syncConsent(); });
      b.dataset.value = o[0]; b.setAttribute('aria-pressed', String(c.relation === o[0])); rel.append(b);
    });
    host.append(rel);
    var ok = el('label', 'co-check'), cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = c.checked; cb.dataset.coConsentCheck = '';
    cb.addEventListener('change', function () { c.checked = cb.checked; syncConsent(); });
    ok.append(cb, el('span', '', 'Leí el aviso de privacidad y doy mi consentimiento.')); host.append(ok);
    host.append(el('span', 'co-fieldlabel', 'Sus decisiones'));
    CONSENT_CHOICES.forEach(function (ch) {
      var grp = el('div', 'co-choicebox'); grp.dataset.coChoice = ch[0];
      grp.append(el('b', '', ch[1]), el('small', '', ch[2]));
      var yn = el('div', 'co-choice'); yn.setAttribute('role', 'group'); yn.setAttribute('aria-label', ch[1]);
      [['si', 'Sí acepto', true], ['no', 'No acepto', false]].forEach(function (o) {
        var b = ivButton(o[1], 'co-ch co-ch-sm', function () { c.choice[ch[0]] = o[2]; yn.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); }); syncConsent(); });
        b.dataset.value = o[0]; b.setAttribute('aria-pressed', String(c.choice[ch[0]] === o[2])); yn.append(b);
      });
      grp.append(yn); host.append(grp);
    });
    host.append(el('span', 'co-fieldlabel', 'Firma con el dedo'));
    var pad = el('div', 'co-pad'), cv = document.createElement('canvas'); cv.className = 'co-canvas'; cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', 'Espacio para firmar'); c.canvas = cv; pad.append(cv);
    var clear = ivButton('Borrar', 'co-link-btn co-padclear', function () { c.strokes = []; paintSignature(c); syncConsent(); }); clear.dataset.coConsentClear = ''; pad.append(clear); host.append(pad);
    var err = el('p', 'co-error-box', c.error); err.setAttribute('role', 'alert'); err.hidden = !c.error; err.dataset.coConsentError = ''; host.append(err);
    var hint = el('p', 'co-note', ''); hint.dataset.coConsentHint = ''; host.append(hint);
    var save = ivButton(c.saving ? 'Guardando…' : 'Guardar firma', 'co-sgo co-endfull', saveConsent); save.dataset.coConsentSave = ''; host.append(save);
    /* Dibujo con el dedo o el lápiz: los puntos se guardan normalizados al tamaño del lienzo (sobreviven a girar el celular). */
    var drawing = null;
    function at(e) { var r = cv.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }; }
    cv.addEventListener('pointerdown', function (e) { if (c.saving) return; e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch (x) {} drawing = [at(e)]; c.strokes.push(drawing); paintSignature(c); syncConsent(); });
    cv.addEventListener('pointermove', function (e) { if (!drawing) return; e.preventDefault(); drawing.push(at(e)); paintSignature(c); });
    function end() { if (!drawing) return; drawing = null; syncConsent(); }
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    c.onResize = function () { paintSignature(c); syncConsent(); }; window.addEventListener('resize', c.onResize);
    paintSignature(c); checkRead(); more.hidden = c.read; syncConsent();
    title.focus({ preventScroll: false });
  }
  async function saveConsent() {
    var c = state.consent, v = state.visit; if (!c || c.saving || !v) return;
    var res = consentCheck(c); if (!res.ok) { c.error = res.message; renderConsent(); return; }
    c.saving = true; c.error = ''; syncConsent();
    try {
      var png = signatureImage(c);
      await rpc('smyl_record_patient_consent', PN.payload({ patientId: c.patientId, clinicName: c.clinic, context: c.context, name: c.name, relation: c.relation, signaturePng: png }));
      /* Las tres decisiones del paciente se guardan aparte (cada una con su fecha); la firma ya quedó guardada. */
      var failed = 0;
      for (var k = 0; k < CONSENT_CHOICES.length; k++) {
        try { await rpc('smyl_set_patient_privacy_choice', { p_patient_id: c.patientId, p_purpose: CONSENT_CHOICES[k][0], p_action: c.choice[CONSENT_CHOICES[k][0]] ? 'granted' : 'revoked', p_note: 'Elegido por el paciente al firmar el aviso en la clínica.' }); } catch (e2) { failed++; }
      }
      var id = c.patientId; stopConsent(); state.notice = failed ? 'Firma guardada, pero no se pudieron guardar sus decisiones. Regístralas en Privacidad y derechos.' : 'Firma guardada.'; showView('visit'); loadVisit(id);
    } catch (e) {
      c.saving = false;
      c.error = e && e.code === '42501' ? 'Tu rol no permite registrar firmas.' : /PGRST202|42883|schema cache/i.test((e && e.code || '') + ' ' + (e && e.message || '')) ? 'Falta aplicar la migración de firmas en la base de datos.' : e && e.code === '22023' ? String(e.message || 'Los datos de la firma no son válidos.') : errorText(e);
      var box = $('[data-co-consent-error]'); if (box) { box.textContent = c.error; box.hidden = false; } syncConsent();
    }
  }
  /* Ver la firma guardada (solo con clinical.read): imagen, quién y cuándo firmó, y el texto exacto que se firmó. */
  async function viewConsent() {
    var v = state.visit, d = dialog(); if (!v || !v.consent || !v.consent.id || !d) return;
    d.innerHTML = '<div class="co-form co-sigview"><header><h2>Aviso firmado</h2><button type="button" class="co-x" data-co-cancel aria-label="Cerrar">×</button></header><div data-co-sig-body>' + skHtml('text', { lines: 3, label: 'Cargando el aviso firmado' }) + '</div></div>';
    d.querySelector('[data-co-cancel]').onclick = closeDialog; if (!d.open) d.showModal();
    var body = d.querySelector('[data-co-sig-body]');
    try {
      var row = await rpc('smyl_get_patient_consent', { p_consent_id: v.consent.id });
      body.replaceChildren();
      var img = document.createElement('img'); img.className = 'co-sigimg'; img.alt = 'Firma de ' + row.signer_name; img.src = /^data:image\/png;base64,[A-Za-z0-9+\/=]+$/.test(row.signature_png || '') ? row.signature_png : '';
      body.append(img, el('p', 'co-ok', ''));
      var meta = body.lastChild; meta.append(el('b', '', row.signer_name + (row.signer_relation === 'guardian' ? ' (tutor)' : '')), el('span', '', fmtDay(row.signed_at) + '. Versión ' + row.notice_version + (row.provisional ? ', texto modelo provisional.' : '.')));
      var det = document.createElement('details'); det.className = 'co-sigtext'; var sum = el('summary', '', 'Ver el texto que firmó'); det.append(sum);
      String(row.notice_text || '').split('\n\n').forEach(function (par) { det.append(el('p', '', par)); }); det.append(el('small', '', 'Huella del texto: ' + String(row.notice_sha256 || '').slice(0, 16) + '…'));
      body.append(det, (function () { var b = el('button', 'co-ghost', 'Cerrar'); b.type = 'button'; b.onclick = closeDialog; return b; })());
    } catch (e) { body.replaceChildren(el('p', 'co-error', e && e.code === '42501' ? 'Tu rol no permite ver firmas.' : 'No se pudo cargar la firma.')); }
  }

  /* Mientras haya una visita sin terminar y se esté en otra pantalla (p. ej. el expediente), un botón fijo permite regresar a ella. */
  function renderPill(route) {
    var pill = document.getElementById('smyl-co-pill'), m = remembered();
    if (!m || route === 'consultorio') { if (pill) pill.hidden = true; return; }
    if (!pill) {
      pill = el('button', 'smyl-co-pill'); pill.id = 'smyl-co-pill'; pill.type = 'button';
      pill.onclick = function () { var again = remembered(); if (!again) return; if (typeof window.ir === 'function') window.ir('consultorio'); openVisit(again.id); };
      document.body.append(pill);
    }
    pill.textContent = 'Volver a la visita de ' + m.name; pill.hidden = false;
  }
  /* Cuando se vuelve al Consultorio con una visita sin terminar, se ofrece retomarla (no se fuerza). */
  function renderResume() {
    var host = $('[data-co-resume]'); if (!host) return;
    host.replaceChildren();
    var m = remembered(); if (!m) { host.hidden = true; return; }
    host.hidden = false;
    var b = el('button', 'co-resume-btn'); b.type = 'button';
    var info = el('span', 'co-q'); info.append(el('small', '', 'Visita en curso'), el('b', '', m.name));
    b.append(info, el('span', 'co-chip', 'Continuar')); b.onclick = function () { openVisit(m.id); };
    host.append(b);
  }

  /* ── Montaje ── */
  function build() {
    var host = document.querySelector('.contenido');
    if (!host || root()) return;
    var page = el('section', 'pantalla consultorio'); page.id = 'p-consultorio'; page.setAttribute('aria-labelledby', 'co-title');
    page.innerHTML = '<div class="co-wrap" data-co-view="home"><header class="co-head"><span class="co-logo">SMYL</span><button type="button" class="co-link-btn" data-co-panel>Panel completo</button></header>'
      + '<div data-co-home><div class="co-top"><div><h1 id="co-title" data-co-greeting>Mi consulta de hoy</h1><p class="co-when" data-co-when></p><p class="co-sub" data-co-sub></p></div>'
      + '<button type="button" class="co-mine" data-co-mine aria-pressed="false" hidden>Solo mis citas</button></div>'
      + '<p class="co-flash" data-co-flash role="status" hidden></p><div data-co-resume hidden></div>'
      + '<div class="co-kpis" data-co-kpis role="group" aria-label="Resumen del día" hidden></div>'
      + '<div class="co-quick"><button type="button" class="co-primary" data-co-new><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="8" r="4"/><path d="M3 20c0-3.5 3-6 7-6M18 8v6M15 11h6"/></svg>Paciente nuevo</button>'
      + '<button type="button" class="co-tile" data-co-agenda><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 11h18"/></svg>Agenda</button>'
      + '<div class="co-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="search" data-co-q placeholder="Buscar paciente" aria-label="Buscar paciente" autocomplete="off" spellcheck="false"></div></div>'
      + '<ul class="co-results" data-co-results hidden></ul>'
      + '<h2 class="co-heading" id="co-day-heading">Lista del día</h2><div data-co-list aria-labelledby="co-day-heading"></div>'
      + '<section data-co-pending aria-label="Por cerrar hoy" hidden></section>'
      + '<section aria-labelledby="co-tools-heading"><h2 class="co-heading" id="co-tools-heading">Herramientas clínicas</h2><div data-co-clinical-tools></div></section>'
      + '<footer class="co-foot"><button type="button" class="co-link-btn" data-co-logout>Cerrar sesión</button></footer></div>'
      + '<div data-co-visit hidden></div><div data-co-interview hidden></div><div data-co-close hidden></div><div data-co-consent hidden></div></div>'
      + '<aside class="co-drawer" data-co-drawer role="dialog" aria-modal="false" aria-labelledby="co-drawer-title" hidden></aside>'
      + '<dialog id="co-dialog" class="co-dialog"></dialog>';
    host.append(page);
    var toolsHost = page.querySelector('[data-co-clinical-tools]');
    if (window.SmylClinicalTools?.mountTools) window.SmylClinicalTools.mountTools(toolsHost);
    else toolsHost.append(el('p','co-note',toolsUnavailable));
    page.querySelector('[data-co-new]').onclick = function () { openNew(); };
    page.querySelector('[data-co-panel]').onclick = function () { if (typeof window.ir === 'function') window.ir('dashboard'); };
    page.querySelector('[data-co-agenda]').onclick = function () { if (typeof window.ir === 'function') window.ir('agenda'); };
    page.querySelector('[data-co-logout]').onclick = function () { if (typeof window.cerrarSesion === 'function') window.cerrarSesion(); };
    page.querySelector('[data-co-q]').addEventListener('input', onSearch);
    page.querySelector('[data-co-mine]').onclick = function () { mineFlag(mineOnly() ? '0' : '1'); renderAll(); };
    page.addEventListener('keydown', function (e) { if (e.key === 'Escape' && state.drawer && !e.defaultPrevented && !(dialog() && dialog().open) && !(document.activeElement && document.activeElement.closest && document.activeElement.closest('dialog[open]'))) { e.stopPropagation(); closeDrawer(); } });
    page.querySelector('#co-dialog').addEventListener('click', function (e) { if (e.target === e.currentTarget) closeDialog(); });
  }
  function init() {
    build();
    if (window.TITULOS) window.TITULOS.consultorio = 'Consultorio';
    var previous = window.ir;
    if (typeof previous === 'function') window.ir = function (name) { var result = previous(name); if (name === 'consultorio') { var q = $('[data-co-q]'); if (q) { q.value = ''; renderResults(null); } state.visit = null; state.interview = null; closeDrawer(true); stopQr(); stopConsent(); showView('home'); renderResume(); load(true); } renderPill(name); return result; };
    window.addEventListener('smyl:appointments-changed', function () { if (state.loaded) load(true); });
  }
  window.SmylConsultorio = { reload: function () { return load(true); }, openVisit: openVisit, accessFor:accessFor };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
