/* SMYL · Historia clínica → «Exploración bucal» (solo lectura).
 * Resume lo que ya existe en el documento dental (odontograma y periodontograma) sin duplicar consultas: lo lee de
 * smyl-dental-record.js (SmylDentalProgress.exploration) y lleva a la captura actual con «Ver» / «Completar exploración».
 * Debajo, «Registros complementarios» (placa, oclusión/ATM, tejidos blandos) los pinta smyl-oral-exam-records.js. Esta banda no guarda
 * nada por sí misma. No calcula CPOD: los códigos del odontograma no distinguen la causa de una pieza ausente
 * ni si una restauración fue por caries, así que ese índice no se puede obtener sin adivinar. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.SmylOralExploration = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  var DEEP_MM = 4;
  var MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

  function activeEvents(doc) {
    var f = doc && doc.findings, events = f && f.schema === 2 && Array.isArray(f.events) ? f.events : [];
    var superseded = {}; events.forEach(function (e) { if (e && e.supersedes) superseded[e.supersedes] = true; });
    return { all: events, active: events.filter(function (e) { return e && !superseded[e.id] && e.state !== 'resolved'; }) };
  }
  function odontogram(doc) {
    var ev = activeEvents(doc), teeth = {}, notes = 0;
    ev.active.forEach(function (e) { teeth[e.tooth] = true; });
    Object.keys((doc && doc.teeth) || {}).forEach(function (k) { var t = doc.teeth[k]; if (t && String(t.observation || t.action || '').trim()) notes++; });
    var recorded = ev.all.length > 0 || notes > 0, count = Object.keys(teeth).length;
    var key = !recorded ? 'Sin anotaciones registradas' : count ? count + (count === 1 ? ' pieza con hallazgos' : ' piezas con hallazgos') : notes ? notes + (notes === 1 ? ' pieza con notas' : ' piezas con notas') : 'Sin hallazgos vigentes';
    var meta = !recorded ? '' : ev.active.length ? ev.active.length + (ev.active.length === 1 ? ' hallazgo vigente' : ' hallazgos vigentes') : '';
    /* Dentición (Fase 3a): ausente = permanente. Los conteos de arriba ya incluyen piezas temporales (51-85). Sólo se muestra si no es permanente. */
    var eff = doc && typeof globalThis !== 'undefined' && globalThis.SmylDentalModel && globalThis.SmylDentalModel.effectiveDentition ? globalThis.SmylDentalModel.effectiveDentition(doc) : doc && doc.dentition;
    var dent = eff === 'mixed' || eff === 'primary' ? eff : 'permanent';
    var dentLabel = dent === 'mixed' ? 'Dentición mixta' : dent === 'primary' ? 'Dentición temporal' : '';
    if (dentLabel) meta = meta ? dentLabel + ' · ' + meta : dentLabel;
    return { recorded: recorded, status: recorded ? 'registrado' : 'sin iniciar', statusLabel: recorded ? 'Registrado' : 'Sin iniciar', key: key, meta: meta, teethWithFindings: count, dentition: dent };
  }
  /* Los sitios «sondeados» son los que tienen profundidad registrada; el sangrado se cuenta solo entre ellos. Nunca se divide entre 192. */
  function periodontogram(exam) {
    if (!exam || (exam.status !== 'draft' && exam.status !== 'closed')) return { present: false, status: 'sin iniciar', statusLabel: 'Sin iniciar', closed: false, key: 'Sin anotaciones registradas', meta: '', probed: 0, deep: 0, bleeding: 0 };
    var probed = 0, deep = 0, bleeding = 0;
    Object.keys(exam.teeth || {}).forEach(function (tooth) {
      var sites = exam.teeth[tooth] || {};
      Object.keys(sites).forEach(function (site) {
        var v = sites[site]; if (!v || typeof v.depth !== 'number') return;
        probed++; if (v.depth >= DEEP_MM) deep++; if (v.bleeding === true) bleeding++;
      });
    });
    var closed = exam.status === 'closed';
    var key = probed ? deep + (deep === 1 ? ' sitio' : ' sitios') + ' con sondaje ≥ ' + DEEP_MM + ' mm · sangrado en ' + bleeding + ' de ' + probed + (probed === 1 ? ' sitio sondeado' : ' sitios sondeados') : 'Aún sin sondaje registrado';
    return { present: true, status: closed ? 'cerrado' : 'en borrador', statusLabel: closed ? 'Cerrado' : 'En borrador', closed: closed, key: key, meta: exam.date ? 'Examen del ' + dateOnly(exam.date) : '', probed: probed, deep: deep, bleeding: bleeding };
  }
  function dateOnly(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || '')); if (!m) return 'Sin fecha';
    return Number(m[3]) + ' ' + MONTHS[Number(m[2]) - 1] + ' ' + m[1];
  }
  function dateTime(v) {
    var d = new Date(v); if (!v || isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);
  }
  function summarize(doc) {
    var o = odontogram(doc), p = periodontogram(doc && doc.periodontogram), missing = [];
    if (!o.recorded) missing.push('el odontograma');
    if (!p.present) missing.push('el periodontograma'); else if (!p.closed) missing.push('cerrar el periodontograma');
    var state = !o.recorded && !p.present ? 'none' : missing.length ? 'incomplete' : 'complete';
    var missingText = missing.join(' y ');
    var title = state === 'complete' ? 'completa' : state === 'none' ? 'sin iniciar' : 'incompleta (falta ' + missingText + ')';
    var next = !o.recorded ? 'odontogram' : !p.present || !p.closed ? 'periodontal' : 'odontogram';
    return { state: state, missing: missing, title: title, odontogram: o, periodontogram: p, next: next, notice: state === 'complete' ? '' : 'La exploración está incompleta (falta ' + missingText + '). Puedes continuar.' };
  }
  function studies(files, extra) {
    var photos = 0, rx = 0, last = '', ids = {};
    (files || []).forEach(function (f) {
      if (!f) return; ids[f.id] = true;
      var when = f.captured_at || f.created_at || '';
      if (f.category === 'clinical_photo') photos++; else if (f.category === 'radiograph') rx++; else return;
      if (when && when > last) last = when;
    });
    (extra || []).forEach(function (s) { if (s.fileId && ids[s.fileId]) return; rx++; if (s.date && s.date > last) last = s.date; });
    return { photos: photos, radiographs: rx, total: photos + rx, last: last };
  }

  function n(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function card(kind, title, part, label, onView) {
    var c = n('article', 'p360-ex-card'); c.dataset.exCard = kind; c.dataset.state = part.status;
    var head = n('div', 'p360-ex-card-h'); head.append(n('h4', '', title), n('span', 'p360-ex-badge', part.statusLabel));
    var key = n('p', 'p360-ex-key', part.key), meta = n('p', 'p360-ex-meta', part.meta);
    var b = n('button', 'p360-ex-btn', label); b.type = 'button'; b.dataset.exView = kind; b.onclick = onView;
    c.append(head, key, meta, b); return c;
  }
  function who(id, o, names) { if (!id) return ''; if (id === o.actor) return 'Tú'; return names[id] || 'Miembro del equipo'; }

  /* Pinta el contenido de la banda. data = respuesta de SmylDentalProgress.exploration o null. */
  function paint(band, o, data, names, openState, rec) {
    band.replaceChildren();
    var head = n('header', 'p360-hc-band-h'), title = n('div', 'p360-hc-title'), copy = n('div');
    title.append(n('span', 'p360-hc-num', String(o.number)), copy); title.firstChild.setAttribute('aria-hidden', 'true');
    var h = n('h3', '', 'Exploración bucal'); h.id = 'p360-hc-exploration-t'; copy.append(h);
    band.dataset.state = 'neutral'; band.dataset.exploration = 'loading';
    if (!data || data.state === 'loading') { h.textContent = 'Exploración bucal'; copy.append(n('small', '', 'Cargando exploración…')); head.append(title); band.append(head); return; }
    if (data.state === 'restricted') { band.dataset.exploration = 'restricted'; h.textContent = 'Exploración bucal · Sin acceso'; copy.append(n('small', '', 'Tu rol no permite consultar el odontograma ni el periodontograma.')); head.append(title); band.append(head); return; }
    if (data.state === 'error') { band.dataset.exploration = 'error'; h.textContent = 'Exploración bucal'; copy.append(n('small', '', 'No se pudo cargar la exploración. Vuelve a abrir la ficha para reintentar.')); head.append(title); band.append(head); return; }
    var s = summarize(data.document); band.dataset.exploration = s.state;
    h.textContent = 'Exploración bucal · ' + s.title;
    var when = data.updatedAt ? dateTime(data.updatedAt) : '', by = who(data.updatedBy, o, names);
    copy.append(n('small', 'p360-ex-updated', when ? 'Última actualización: ' + when + (by ? ' · ' + by : '') : 'Sin actualizaciones registradas.'));
    head.append(title);
    var main = n('button', 'p360-hc-edit p360-ex-main', s.state === 'complete' ? 'Actualizar exploración' : 'Completar exploración'); main.type = 'button'; main.dataset.exMain = '1';
    main.onclick = function () { o.go(s.next); }; head.append(main); band.append(head);
    var grid = n('div', 'p360-ex-grid');
    grid.append(card('odontogram', 'Odontograma', s.odontogram, 'Ver', function () { o.go('odontogram'); }), card('periodontal', 'Periodontograma', s.periodontogram, 'Ver', function () { o.go('periodontal'); }));
    band.append(grid);
    var R = globalThis.SmylOralExamRecords;
    if (R && R.render && o.rctx) band.append(R.render(rec, {
      canWrite: !!o.canWrite,
      onRegister: function (k) { R.openForm(o.rctx, k, null); },
      onHistory: function (k) { R.openHistory(o.rctx, k, rec && rec.rows || []); },
      onSoft: function () { o.go('background'); }
    }));
    var st = studies(o.studyFiles ? o.studyFiles() : [], data.studies), det = n('details', 'p360-ex-studies'); det.dataset.exStudies = '1'; if (openState) det.open = true;
    det.append(n('summary', '', 'Estudios de apoyo' + (st.total ? ' · ' + st.total : '')));
    var body = n('div', 'p360-ex-studies-b');
    body.append(n('p', '', st.total ? st.photos + (st.photos === 1 ? ' fotografía' : ' fotografías') + ' · ' + st.radiographs + (st.radiographs === 1 ? ' radiografía' : ' radiografías') + (st.last ? ' · última: ' + (/^\d{4}-\d{2}-\d{2}$/.test(st.last) ? dateOnly(st.last) : dateTime(st.last).split(',')[0]) : '') : 'Aún no hay fotografías ni radiografías.'));
    var vb = n('button', 'p360-ex-btn', 'Ver estudios'); vb.type = 'button'; vb.dataset.exStudiesView = '1'; vb.onclick = function () { o.go('studies'); }; body.append(vb);
    det.append(body); band.append(det);
  }

  /* o: {host, tenant, patient, canRead, canWrite, actor, studyFiles(), actors(ids)->Promise<{id:name}>, go(target), isCurrent()} */
  function mount(o) {
    var doc = globalThis.document; if (!o || !o.host || !doc) return Promise.resolve(false);
    var host = o.host, main = host.querySelector('.p360-hc-main'), index = host.querySelector('.p360-hc-index');
    if (!main || !index || host.querySelector('#p360-hc-exploration')) return Promise.resolve(false);
    var after = host.querySelector('#p360-hc-background'), afterBtn = host.querySelector('[data-hc-goto="background"]');
    o.number = host.querySelectorAll('.p360-hc-band').length + 1;
    var band = n('section', 'p360-hc-band p360-ex'); band.id = 'p360-hc-exploration'; band.dataset.tone = 'exploration'; band.tabIndex = -1; band.setAttribute('aria-labelledby', 'p360-hc-exploration-t');
    if (after && after.parentNode === main) after.after(band); else main.insertBefore(band, main.querySelector('.p360-hc-footer') || null);
    var btn = n('button'); btn.type = 'button'; btn.dataset.hcGoto = 'exploration';
    var dot = n('span', 'p360-hc-dot'); dot.dataset.state = 'neutral'; dot.setAttribute('aria-hidden', 'true'); btn.append(dot, doc.createTextNode(o.number + ' · Exploración'));
    if (afterBtn && afterBtn.parentNode === index) afterBtn.after(btn); else index.insertBefore(btn, index.querySelector('.p360-hc-progress') || null);
    btn.onclick = function () { band.scrollIntoView({ block: 'start' }); band.focus({ preventScroll: true }); };
    var names = {}, open = false, seq = 0, rec = { status: 'loading' }, recSeq = 0;
    o.rctx = { tenant: o.tenant, patient: o.patient, canWrite: !!o.canWrite, isCurrent: o.isCurrent, onSaved: function () { loadRecords(); } };
    /* Registros complementarios (placa, oclusión/ATM, tejidos blandos): se leen una vez por ficha y tras cada guardado. */
    function loadRecords() {
      var R = globalThis.SmylOralExamRecords; if (!R || !R.load || o.canRead === false) return;
      var token = ++recSeq;
      R.load(o).then(function (state) {
        if (token !== recSeq || !band.isConnected || (o.isCurrent && !o.isCurrent())) return;
        rec = state; refresh();
      }, function () { if (token !== recSeq || !band.isConnected) return; rec = { status: 'error', rows: [], soft: { state: 'error' } }; refresh(); });
    }
    function read() {
      if (o.canRead === false) return { state: 'restricted' };
      var p = globalThis.SmylDentalProgress; return p && p.exploration ? p.exploration(o.tenant, o.patient) : null;
    }
    function refresh() {
      if (!band.isConnected || (o.isCurrent && !o.isCurrent())) return;
      var det = band.querySelector('[data-ex-studies]'); if (det) open = det.open;
      var data = read(), token = ++seq; paint(band, o, data, names, open, rec);
      if (data && data.state === 'ready' && data.updatedBy && !names[data.updatedBy] && data.updatedBy !== o.actor && o.actors) {
        Promise.resolve(o.actors([data.updatedBy])).then(function (map) { if (token !== seq || !map || !map[data.updatedBy]) return; names[data.updatedBy] = map[data.updatedBy]; refresh(); }, function () {});
      }
    }
    function same(e) { var d = e.detail || {}; return d.tenant === o.tenant && d.patient === o.patient; }
    function onLoaded(e) { if (!band.isConnected) return stop(); if (same(e)) refresh(); }
    function onCtx(e) { if (!band.isConnected) return stop(); if (same(e) && (e.detail || {}).reason !== 'draft') refresh(); }
    function stop() { removeEventListener('smyl:dental-record-loaded', onLoaded); removeEventListener('smyl:dental-context-updated', onCtx); }
    addEventListener('smyl:dental-record-loaded', onLoaded);
    addEventListener('smyl:dental-context-updated', onCtx);
    refresh(); loadRecords(); return Promise.resolve(true);
  }
  /* Para avisos en otras pantallas (Plan de tratamiento): null si aún no se sabe o no hay acceso. */
  function status(tenant, patient) {
    var p = globalThis.SmylDentalProgress, data = p && p.exploration ? p.exploration(tenant, patient) : null;
    if (!data || data.state !== 'ready') return null; return summarize(data.document);
  }
  return { summarize: summarize, odontogram: odontogram, periodontogram: periodontogram, studies: studies, mount: mount, status: status, DEEP_MM: DEEP_MM };
});
