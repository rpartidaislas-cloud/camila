/* SMYL · Exploración bucal → «Registros complementarios» fechados: índice de placa (O'Leary) y oclusión/ATM.
 * Lee smyl_oral_exam_records (solo inserción; una corrección es un registro nuevo) y guarda con smyl_add_oral_exam_record.
 * El porcentaje de placa se previsualiza aquí, pero el valor que queda es el que calcula el servidor (se recarga tras guardar).
 * Interpretación solo descriptiva: no se comparan porcentajes con umbrales ni se afirma cumplimiento de ninguna norma.
 * Todo texto que viene del servidor entra con textContent. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.SmylOralExamRecords = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  var MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  var KINDS = { plaque: 'Índice de placa (O\'Leary)', occlusion_tmj: 'Oclusión y ATM' };
  var ORDER = ['plaque', 'occlusion_tmj'];
  var FACES = [['M', 'Mesial'], ['V', 'Vestibular'], ['D', 'Distal'], ['L', 'Lingual o palatina']];
  var QUADRANTS = [['Superior derecho', [18, 17, 16, 15, 14, 13, 12, 11]], ['Superior izquierdo', [21, 22, 23, 24, 25, 26, 27, 28]], ['Inferior derecho', [48, 47, 46, 45, 44, 43, 42, 41]], ['Inferior izquierdo', [31, 32, 33, 34, 35, 36, 37, 38]]];
  var CLASS_OPTS = [['I', 'Clase I'], ['II', 'Clase II'], ['III', 'Clase III'], ['no_evaluable', 'No evaluable']];
  var SOUND_OPTS = [['ninguno', 'Sin ruidos'], ['chasquido', 'Chasquido'], ['crepitacion', 'Crepitación']];
  var CROSSBITE = [['anterior', 'Anterior'], ['posterior_derecha', 'Posterior derecha'], ['posterior_izquierda', 'Posterior izquierda']];
  var COLS = 'id,kind,exam_date,data,score,notes,supersedes,correction_reason,recorded_by,created_at';

  function n(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function label(opts, v) { for (var i = 0; i < opts.length; i++) if (opts[i][0] === v) return opts[i][1]; return String(v); }
  function dateOnly(v) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || '')); if (!m) return 'Sin fecha'; return Number(m[3]) + ' ' + MONTHS[Number(m[2]) - 1] + ' ' + m[1]; }
  function pct(v) { return String(Math.round(Number(v) * 100) / 100); }
  function today() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function q(p) { return p.then(function (r) { if (r.error) throw r.error; return r.data; }); }
  function missingTable(err) { return /PGRST20|42883|42P01|schema cache|does not exist/i.test(String(err && err.code) + ' ' + String(err && err.message)); }
  function errText(err) {
    var code = err && err.code, msg = String(err && err.message || '');
    if (missingTable(err)) return 'Falta aplicar la actualización de la base de datos para estos registros.';
    if (code === '42501') return 'No tienes permiso para registrar la exploración de este paciente.';
    if (code === '22023') return msg || 'Revisa los datos del registro.';
    return msg || 'No se pudo guardar. Intenta de nuevo.';
  }

  /* ── Cálculo y descripción (puros) ── */
  function plaqueScore(examined, plaque) {
    var ex = {}, total = 0, marked = 0;
    (examined || []).forEach(function (t) { if (!ex[t]) { ex[t] = true; total++; } });
    Object.keys(plaque || {}).forEach(function (t) { if (ex[t]) marked += (plaque[t] || []).length; });
    var faces = total * 4;
    return { teeth: total, faces: faces, marked: marked, pct: faces ? Math.round(10000 * marked / faces) / 100 : null };
  }
  function occlusionParts(d) {
    d = d || {}; var out = [];
    function pair(a, b, title) { if (d[a] || d[b]) out.push(title + ': ' + (d[a] ? 'der. ' + label(CLASS_OPTS, d[a]) : '') + (d[a] && d[b] ? ' · ' : '') + (d[b] ? 'izq. ' + label(CLASS_OPTS, d[b]) : '')); }
    pair('molar_right', 'molar_left', 'Molar'); pair('canine_right', 'canine_left', 'Canino');
    if (d.overbite_mm != null) out.push('Sobremordida ' + d.overbite_mm + ' mm');
    if (d.overjet_mm != null) out.push('Resalte ' + d.overjet_mm + ' mm');
    if (d.midline) out.push('Línea media ' + (d.midline === 'centrada' ? 'centrada' : d.midline === 'desviada_derecha' ? 'desviada a la derecha' : 'desviada a la izquierda') + (d.midline_mm != null ? ' ' + d.midline_mm + ' mm' : ''));
    if (d.crossbite && d.crossbite.length) out.push('Mordida cruzada ' + d.crossbite.map(function (c) { return label(CROSSBITE, c).toLowerCase(); }).join(', '));
    if (d.open_bite != null) out.push(d.open_bite ? 'Mordida abierta' : 'Sin mordida abierta');
    if (d.tmj_sounds_right || d.tmj_sounds_left) out.push('Ruidos ATM: ' + (d.tmj_sounds_right ? 'der. ' + label(SOUND_OPTS, d.tmj_sounds_right).toLowerCase() : '') + (d.tmj_sounds_right && d.tmj_sounds_left ? ' · ' : '') + (d.tmj_sounds_left ? 'izq. ' + label(SOUND_OPTS, d.tmj_sounds_left).toLowerCase() : ''));
    if (d.tmj_pain_right != null || d.tmj_pain_left != null) {
      var side = []; if (d.tmj_pain_right) side.push('der.'); if (d.tmj_pain_left) side.push('izq.');
      out.push(side.length ? 'Dolor a la palpación ' + side.join(' y ') : 'Sin dolor a la palpación');
    }
    if (d.max_opening_mm != null) out.push('Apertura máxima ' + d.max_opening_mm + ' mm');
    if (d.opening_deviation) out.push(d.opening_deviation === 'ninguna' ? 'Sin desviación al abrir' : 'Desviación al abrir hacia la ' + d.opening_deviation);
    return out;
  }
  /* Texto de un registro: value (corto, para la fila) y lines (completo, para el historial). */
  function describe(row) {
    if (!row) return { value: '', lines: [] };
    if (row.kind === 'plaque') {
      var d = row.data || {}, s = plaqueScore(d.examined, d.plaque), shown = row.score != null ? pct(row.score) : (s.pct != null ? pct(s.pct) : '');
      return { value: shown + ' % de caras con placa', lines: [s.marked + ' de ' + s.faces + ' caras con placa · ' + s.teeth + (s.teeth === 1 ? ' diente examinado' : ' dientes examinados')] };
    }
    var parts = occlusionParts(row.data);
    return { value: parts.length > 3 ? parts.slice(0, 3).join(' · ') + ' · y ' + (parts.length - 3) + ' más' : parts.join(' · '), lines: parts };
  }
  /* Ordena y separa vigentes de corregidos. Un registro está «corregido» si otro lo cita en supersedes. */
  function organize(rows) {
    var corrected = {}, byKind = { plaque: [], occlusion_tmj: [] };
    (rows || []).forEach(function (r) { if (r && r.supersedes) corrected[r.supersedes] = true; });
    (rows || []).forEach(function (r) { if (r && byKind[r.kind]) byKind[r.kind].push(r); });
    ORDER.forEach(function (k) { byKind[k].sort(function (a, b) { return String(b.exam_date).localeCompare(String(a.exam_date)) || String(b.created_at).localeCompare(String(a.created_at)); }); });
    var latest = {}; ORDER.forEach(function (k) { latest[k] = byKind[k].filter(function (r) { return !corrected[r.id]; })[0] || null; });
    return { byKind: byKind, corrected: corrected, latest: latest };
  }
  function softTissue(doc) {
    var st = doc && doc.soft_tissue, count = 0;
    if (st && typeof st === 'object') Object.keys(st).forEach(function (k) { if (String(st[k] == null ? '' : st[k]).trim()) count++; });
    return { has: count > 0, count: count };
  }

  /* ── Lectura ── o: {tenant, patient}. Devuelve {status:'ready'|'error'|'unavailable', rows, soft:{state, count}} */
  function load(o) {
    var sb = globalThis.sb; if (!sb) return Promise.resolve({ status: 'error', rows: [], soft: { state: 'error' } });
    var recs = q(sb.from('smyl_oral_exam_records').select(COLS).eq('tenant_id', o.tenant).eq('patient_id', o.patient).order('exam_date', { ascending: false }).order('created_at', { ascending: false }).limit(200))
      .then(function (rows) { return { rows: rows || [] }; }, function (err) { return { err: err }; });
    var bg = q(sb.from('smyl_patient_clinical_background').select('document').eq('tenant_id', o.tenant).eq('patient_id', o.patient).maybeSingle())
      .then(function (row) { var s = softTissue(row && row.document); return { state: 'ready', has: s.has, count: s.count }; }, function () { return { state: 'error' }; });
    return Promise.all([recs, bg]).then(function (r) {
      var status = r[0].err ? (missingTable(r[0].err) ? 'unavailable' : 'error') : 'ready';
      return { status: status, rows: r[0].rows || [], soft: r[1] };
    });
  }

  /* ── Filas de la sección ── h: {canWrite, onRegister(kind), onHistory(kind), onSoft()} */
  function row(name, value, meta, btnText, onClick, key) {
    var r = n('div', 'p360-ex-rec'); r.dataset.exRec = key;
    r.append(n('span', 'p360-ex-rec-n', name), n('span', 'p360-ex-rec-v', value), n('span', 'p360-ex-rec-d', meta || ''));
    if (btnText) { var b = n('button', 'p360-ex-btn', btnText); b.type = 'button'; b.dataset.exRecBtn = key; b.onclick = onClick; r.append(b); } else r.append(n('span', 'p360-ex-rec-x'));
    return r;
  }
  function render(state, h) {
    var sec = n('section', 'p360-ex-records'); sec.dataset.exRecords = '1'; sec.setAttribute('aria-label', 'Registros complementarios');
    sec.append(n('h4', 'p360-ex-records-h', 'Registros complementarios'));
    var list = n('div', 'p360-ex-rec-list'); sec.append(list);
    if (!state || state.status === 'loading') { list.append(n('p', 'p360-ex-rec-note', 'Cargando registros complementarios…')); return sec; }
    if (state.status === 'error') list.append(n('p', 'p360-ex-rec-note', 'No se pudieron cargar los registros de placa y oclusión. Vuelve a abrir la ficha para reintentar.'));
    else if (state.status === 'ready') {
      var org = organize(state.rows);
      ORDER.forEach(function (k) {
        var last = org.latest[k], has = org.byKind[k].length > 0;
        var value = last ? describe(last).value : 'Sin registro';
        var meta = last ? dateOnly(last.exam_date) : '';
        if (!last && has) value = 'Sin registro vigente';
        var btn = has ? 'Ver historial' : (h.canWrite ? 'Registrar' : '');
        list.append(row(KINDS[k], value, meta, btn, function () { (has ? h.onHistory : h.onRegister)(k); }, k));
      });
    }
    var soft = state.soft || { state: 'error' };
    var sv = soft.state !== 'ready' ? 'No se pudo consultar' : soft.has ? 'Con datos en antecedentes (' + soft.count + (soft.count === 1 ? ' zona' : ' zonas') + ')' : 'Sin datos en antecedentes';
    list.append(row('Tejidos blandos', sv, 'Solo lectura', 'Ver antecedentes', function () { h.onSoft(); }, 'soft_tissue'));
    return sec;
  }

  /* ── Diálogos ── ctx: {tenant, patient, canWrite, isCurrent, onSaved} */
  function dialog(title) {
    var d = n('dialog', 'p360-dialog p360-ex-dialog'), form = n('form'), head = n('header', 'p360-ex-dialog-h');
    var x = n('button', 'p360-ex-x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Cerrar');
    head.append(n('h2', '', title), x); form.append(head); d.append(form);
    function close() { try { d.close(); } catch (e) { /* ya cerrado */ } d.remove(); }
    x.onclick = close; d.addEventListener('cancel', function () { setTimeout(close, 0); });
    return { d: d, form: form, close: close };
  }
  function actions(form, cancelText, saveText) {
    var fb = n('p', 'p360-ex-feedback'); fb.setAttribute('role', 'status'); fb.setAttribute('aria-live', 'polite');
    var bar = n('div', 'p360-ex-actions'), c = n('button', 'p360-ex-btn', cancelText); c.type = 'button';
    var s = null; if (saveText) { s = n('button', 'p360-ex-save', saveText); s.type = 'submit'; }
    bar.append(c); if (s) bar.append(s); form.append(fb, bar);
    return { fb: fb, cancel: c, save: s };
  }
  function field(text, control, cls) { var l = n('label', 'p360-ex-field' + (cls ? ' ' + cls : '')); l.append(n('span', '', text), control); return l; }
  function select(name, opts, value, blank) {
    var s = n('select'); s.name = name;
    var o0 = n('option', '', blank || 'Sin evaluar'); o0.value = ''; s.append(o0);
    opts.forEach(function (o) { var e = n('option', '', o[1]); e.value = o[0]; s.append(e); });
    s.value = value == null ? '' : String(value); return s;
  }
  function num(name, min, max, value, step) { var i = n('input'); i.type = 'number'; i.name = name; i.min = String(min); i.max = String(max); i.step = step || '0.5'; i.inputMode = 'decimal'; if (value != null) i.value = String(value); return i; }
  function tri(name, value) { return select(name, [['no', 'No'], ['si', 'Sí']], value == null ? '' : value ? 'si' : 'no'); }
  function dateField(prev) { var i = n('input'); i.type = 'date'; i.name = 'exam_date'; i.required = true; i.min = '1900-01-01'; i.max = today(); i.value = prev ? String(prev.exam_date).slice(0, 10) : today(); return field('Fecha del examen', i); }
  function correctionFields(form, prev) {
    if (!prev) return null;
    form.append(n('p', 'p360-ex-banner', 'Corrigiendo el registro del ' + dateOnly(prev.exam_date) + '. El registro anterior se conserva marcado como corregido.'));
    var t = n('textarea'); t.name = 'reason'; t.rows = 2; t.maxLength = 300; t.required = true; t.minLength = 3;
    var f = field('Motivo de la corrección (obligatorio)', t); form.append(f); return t;
  }
  function notesField(form, prev) { var t = n('textarea'); t.name = 'notes'; t.rows = 2; t.maxLength = 500; t.value = prev ? prev.notes || '' : ''; form.append(field('Notas (opcional)', t)); return t; }

  function submit(ctx, dlg, act, kind, prev, collect) {
    dlg.form.onsubmit = function (e) {
      e.preventDefault(); act.fb.textContent = ''; act.fb.dataset.state = '';
      var res = collect(); if (res.error) { act.fb.textContent = res.error; act.fb.dataset.state = 'error'; return; }
      var sb = globalThis.sb; if (!sb) { act.fb.textContent = 'No hay conexión con la base de datos.'; return; }
      act.save.disabled = true;
      q(sb.rpc('smyl_add_oral_exam_record', { p_patient_id: ctx.patient, p_kind: kind, p_exam_date: res.date, p_data: res.data, p_notes: res.notes, p_supersedes: prev ? prev.id : null, p_correction_reason: prev ? res.reason : null }))
        .then(function () { dlg.close(); if (ctx.onSaved) ctx.onSaved(); },
          function (err) { act.fb.textContent = errText(err); act.fb.dataset.state = 'error'; act.save.disabled = false; });
    };
  }

  function plaqueForm(ctx, prev) {
    var dlg = dialog(prev ? 'Corregir índice de placa' : 'Registrar índice de placa'), form = dlg.form;
    var pd = prev && prev.data || {}, examined = {}, faces = {};
    var all = []; QUADRANTS.forEach(function (qd) { qd[1].forEach(function (t) { all.push(String(t)); }); });
    all.forEach(function (t) { examined[t] = prev ? (pd.examined || []).indexOf(t) >= 0 : true; faces[t] = {}; });
    Object.keys(pd.plaque || {}).forEach(function (t) { (pd.plaque[t] || []).forEach(function (f) { if (faces[t]) faces[t][f] = true; }); });
    var dateF = dateField(prev); form.append(dateF);
    var reason = correctionFields(form, prev);
    form.append(n('p', 'p360-ex-help', 'Toca las caras que tienen placa. M mesial · V vestibular · D distal · L lingual o palatina. Marca «Ausente» en los dientes que no estén o no se examinaron.'));
    var preview = n('p', 'p360-ex-preview'); preview.setAttribute('role', 'status'); preview.setAttribute('aria-live', 'polite'); preview.dataset.exPreview = '1';
    form.append(preview);
    var cells = {};
    function update() {
      var list = all.filter(function (t) { return examined[t]; }), plaque = {};
      list.forEach(function (t) { var f = FACES.map(function (x) { return x[0]; }).filter(function (k) { return faces[t][k]; }); if (f.length) plaque[t] = f; });
      var s = plaqueScore(list, plaque);
      preview.textContent = s.pct == null ? 'Marca al menos un diente como examinado.' : 'Índice de placa: ' + pct(s.pct) + ' % de las caras examinadas · ' + s.marked + ' de ' + s.faces + ' caras con placa · ' + s.teeth + (s.teeth === 1 ? ' diente examinado' : ' dientes examinados') + '. Vista previa: el valor guardado lo calcula el servidor.';
      all.forEach(function (t) { var c = cells[t]; c.cell.dataset.absent = examined[t] ? '' : '1'; c.abs.checked = !examined[t]; c.btns.forEach(function (b) { b.disabled = !examined[t]; b.setAttribute('aria-pressed', faces[t][b.dataset.face] ? 'true' : 'false'); }); });
    }
    QUADRANTS.forEach(function (qd) {
      var box = n('fieldset', 'p360-ex-quad'); box.append(n('legend', '', qd[0]));
      var grid = n('div', 'p360-ex-teeth');
      qd[1].forEach(function (num0) {
        var t = String(num0), cell = n('div', 'p360-ex-tooth'); cell.dataset.tooth = t;
        var abs = n('input'); abs.type = 'checkbox'; abs.dataset.absent = t; abs.onchange = function () { examined[t] = !abs.checked; if (!examined[t]) faces[t] = {}; update(); };
        var al = n('label', 'p360-ex-abs'); al.append(abs, n('span', '', 'Ausente'));
        var fg = n('div', 'p360-ex-faces'), btns = [];
        FACES.forEach(function (f) {
          var b = n('button', 'p360-ex-face', f[0]); b.type = 'button'; b.dataset.face = f[0]; b.dataset.tooth = t; b.title = f[1]; b.setAttribute('aria-label', 'Diente ' + t + ', cara ' + f[1].toLowerCase());
          b.onclick = function () { if (faces[t][f[0]]) delete faces[t][f[0]]; else faces[t][f[0]] = true; update(); };
          btns.push(b); fg.append(b);
        });
        cell.append(n('strong', 'p360-ex-tn', t), fg, al); grid.append(cell); cells[t] = { cell: cell, abs: abs, btns: btns };
      });
      box.append(grid); form.append(box);
    });
    var notes = notesField(form, prev);
    var act = actions(form, 'Cancelar', 'Guardar registro'); act.cancel.onclick = dlg.close;
    submit(ctx, dlg, act, 'plaque', prev, function () {
      var list = all.filter(function (t) { return examined[t]; }), plaque = {};
      if (!list.length) return { error: 'Marca al menos un diente como examinado.' };
      list.forEach(function (t) { var f = FACES.map(function (x) { return x[0]; }).filter(function (k) { return faces[t][k]; }); if (f.length) plaque[t] = f; });
      return { date: dateF.querySelector('input').value, data: { examined: list.slice().sort(), plaque: plaque }, notes: notes.value.trim(), reason: reason ? reason.value.trim() : null };
    });
    update(); return dlg;
  }

  function occlusionForm(ctx, prev) {
    var dlg = dialog(prev ? 'Corregir oclusión y ATM' : 'Registrar oclusión y ATM'), form = dlg.form, d = prev && prev.data || {};
    var dateF = dateField(prev); form.append(dateF);
    var reason = correctionFields(form, prev);
    var grid = n('div', 'p360-ex-fields'); form.append(grid);
    function sec(t) { var h = n('h3', 'p360-ex-sec', t); grid.append(h); }
    function add(f) { grid.append(f); return f.querySelector('select,input'); }
    var ctl = {};
    sec('Oclusión');
    [['molar_right', 'Clase molar derecha', CLASS_OPTS], ['molar_left', 'Clase molar izquierda', CLASS_OPTS], ['canine_right', 'Clase canina derecha', CLASS_OPTS], ['canine_left', 'Clase canina izquierda', CLASS_OPTS]]
      .forEach(function (c) { ctl[c[0]] = add(field(c[1], select(c[0], c[2], d[c[0]]))); });
    ctl.overbite_mm = add(field('Sobremordida vertical (mm)', num('overbite_mm', -10, 15, d.overbite_mm)));
    ctl.overjet_mm = add(field('Resalte horizontal (mm)', num('overjet_mm', -10, 15, d.overjet_mm)));
    ctl.midline = add(field('Línea media', select('midline', [['centrada', 'Centrada'], ['desviada_derecha', 'Desviada a la derecha'], ['desviada_izquierda', 'Desviada a la izquierda']], d.midline)));
    var mmF = field('Desviación de la línea media (mm)', num('midline_mm', 0, 10, d.midline_mm)); ctl.midline_mm = add(mmF);
    function syncMid() { var dev = /^desviada/.test(ctl.midline.value); mmF.hidden = !dev; if (!dev) ctl.midline_mm.value = ''; }
    ctl.midline.onchange = syncMid; syncMid();
    var cb = n('fieldset', 'p360-ex-checks p360-ex-wide'); cb.append(n('legend', '', 'Mordida cruzada'));
    var cbBoxes = CROSSBITE.map(function (c) { var l = n('label'), i = n('input'); i.type = 'checkbox'; i.value = c[0]; i.checked = (d.crossbite || []).indexOf(c[0]) >= 0; l.append(i, n('span', '', c[1])); cb.append(l); return i; });
    grid.append(cb);
    ctl.open_bite = add(field('Mordida abierta', tri('open_bite', d.open_bite)));
    sec('Articulación temporomandibular (ATM)');
    ctl.tmj_sounds_right = add(field('Ruidos ATM derecha', select('tmj_sounds_right', SOUND_OPTS, d.tmj_sounds_right)));
    ctl.tmj_sounds_left = add(field('Ruidos ATM izquierda', select('tmj_sounds_left', SOUND_OPTS, d.tmj_sounds_left)));
    ctl.tmj_pain_right = add(field('Dolor a la palpación derecha', tri('tmj_pain_right', d.tmj_pain_right)));
    ctl.tmj_pain_left = add(field('Dolor a la palpación izquierda', tri('tmj_pain_left', d.tmj_pain_left)));
    ctl.max_opening_mm = add(field('Apertura máxima (mm)', num('max_opening_mm', 0, 80, d.max_opening_mm, '1')));
    ctl.opening_deviation = add(field('Desviación en apertura', select('opening_deviation', [['ninguna', 'Ninguna'], ['derecha', 'Hacia la derecha'], ['izquierda', 'Hacia la izquierda']], d.opening_deviation)));
    var notes = notesField(form, prev);
    var act = actions(form, 'Cancelar', 'Guardar registro'); act.cancel.onclick = dlg.close;
    var numRanges = { overbite_mm: [-10, 15, 'Sobremordida'], overjet_mm: [-10, 15, 'Resalte'], midline_mm: [0, 10, 'Desviación de la línea media'], max_opening_mm: [0, 80, 'Apertura máxima'] };
    submit(ctx, dlg, act, 'occlusion_tmj', prev, function () {
      var data = {}, err = null;
      ['molar_right', 'molar_left', 'canine_right', 'canine_left', 'midline', 'tmj_sounds_right', 'tmj_sounds_left', 'opening_deviation'].forEach(function (k) { if (ctl[k].value) data[k] = ctl[k].value; });
      Object.keys(numRanges).forEach(function (k) {
        var raw = String(ctl[k].value).trim().replace(',', '.'); if (!raw) return;
        var v = Number(raw), r = numRanges[k];
        if (!isFinite(v) || v < r[0] || v > r[1]) { err = err || r[2] + ': escribe un valor entre ' + r[0] + ' y ' + r[1] + ' mm.'; return; }
        data[k] = v;
      });
      ['open_bite', 'tmj_pain_right', 'tmj_pain_left'].forEach(function (k) { if (ctl[k].value) data[k] = ctl[k].value === 'si'; });
      var cr = cbBoxes.filter(function (i) { return i.checked; }).map(function (i) { return i.value; }); if (cr.length) data.crossbite = cr;
      if (err) return { error: err };
      if (data.midline_mm != null && !/^desviada/.test(data.midline || '')) return { error: 'La desviación en mm solo aplica si la línea media está desviada.' };
      if (!Object.keys(data).length) return { error: 'Registra al menos un dato de oclusión o ATM.' };
      return { date: dateF.querySelector('input').value, data: data, notes: notes.value.trim(), reason: reason ? reason.value.trim() : null };
    });
    return dlg;
  }

  function openForm(ctx, kind, prev) {
    if (!ctx || !ctx.canWrite || !document) return null;
    var dlg = kind === 'plaque' ? plaqueForm(ctx, prev || null) : occlusionForm(ctx, prev || null);
    dlg.d.dataset.exForm = kind; document.body.append(dlg.d);
    if (dlg.d.showModal) dlg.d.showModal(); else dlg.d.setAttribute('open', '');
    return dlg;
  }

  function openHistory(ctx, kind, rows) {
    var org = organize(rows), list = org.byKind[kind] || [], dlg = dialog('Historial · ' + KINDS[kind]);
    dlg.d.dataset.exHistory = kind;
    var ul = n('ol', 'p360-ex-hist');
    if (!list.length) ul.append(n('li', '', 'Sin registros.'));
    list.forEach(function (r) {
      var li = n('li', 'p360-ex-hist-i'), isCorrected = !!org.corrected[r.id]; li.dataset.exId = r.id; if (isCorrected) li.dataset.corrected = '1';
      var head = n('div', 'p360-ex-hist-h'); head.append(n('strong', '', dateOnly(r.exam_date)));
      if (isCorrected) head.append(n('span', 'p360-ex-tag', 'Corregido'));
      if (r.supersedes) head.append(n('span', 'p360-ex-tag p360-ex-tag-ok', 'Corrección'));
      li.append(head);
      var desc = describe(r); if (kind === 'plaque') li.append(n('p', 'p360-ex-hist-v', desc.value + ' · ' + desc.lines[0])); else desc.lines.forEach(function (l) { li.append(n('p', 'p360-ex-hist-v', l)); });
      if (r.notes) li.append(n('p', 'p360-ex-hist-n', 'Notas: ' + r.notes));
      if (r.supersedes && r.correction_reason) li.append(n('p', 'p360-ex-hist-n', 'Motivo de la corrección: ' + r.correction_reason));
      if (ctx.canWrite && !isCorrected) { var b = n('button', 'p360-ex-btn', 'Corregir'); b.type = 'button'; b.dataset.exFix = r.id; b.onclick = function () { dlg.close(); openForm(ctx, kind, r); }; li.append(b); }
      ul.append(li);
    });
    dlg.form.append(ul);
    var act = actions(dlg.form, 'Cerrar', null); act.cancel.onclick = dlg.close;
    if (ctx.canWrite) { var nb = n('button', 'p360-ex-save', 'Registrar nuevo'); nb.type = 'button'; nb.dataset.exNew = kind; nb.onclick = function () { dlg.close(); openForm(ctx, kind, null); }; act.cancel.parentNode.append(nb); }
    document.body.append(dlg.d); if (dlg.d.showModal) dlg.d.showModal(); else dlg.d.setAttribute('open', '');
    return dlg;
  }

  return { KINDS: KINDS, plaqueScore: plaqueScore, describe: describe, organize: organize, softTissue: softTissue, load: load, render: render, openForm: openForm, openHistory: openHistory, errText: errText };
});
