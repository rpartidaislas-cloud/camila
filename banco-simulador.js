/* Banco de pruebas del simulador (solo equipo). Calibra el análisis previo de la foto (analyze_smile_case_v1 + smyl-case-rules.js)
   y el verificador del resultado (verify_smile_result_v1) con fotos reales del equipo.
   Privacidad: las fotos viven SOLO en la memoria de esta pestaña (nunca se suben a Storage ni se guardan); en pantalla y en el CSV se llaman
   «foto 1…N», sin nombres de archivo. Solo se muestran códigos, estados y números (nunca texto libre del modelo). Todo con textContent. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.SmylBench = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  var MAX_PHOTOS = 30, MAX_SIDE = 1280;
  var ANALYSIS_ACTION = 'analyze_smile_case_v1', VERIFY_ACTION = 'verify_smile_result_v1';
  var STATE_LABEL = { detected: 'Detectado', not_observed: 'No observado', uncertain: 'Incierto' };
  var USABLE_LABEL = { yes: 'Sí', no: 'No', uncertain: 'Incierto' };
  var VERDICT_LABEL = { aceptable: 'Aceptable', requiere_revision: 'Requiere revisión', rechazado: 'Rechazado', no_verificado: 'No verificado' };
  var OBJECTIVES = [['veneers', 'Diseñar mi sonrisa (carillas)'], ['whitening', 'Aclarar los dientes'], ['alignment', 'Verlos alineados'], ['combined', 'Alinear y carillas']];
  // Elementos del análisis (estado + confianza). «extra» es el campo con código (tipo de aparato, nivel de apiñamiento).
  var ELEMENTS = [
    ['spaces_or_possible_missing', 'Espacio entre dientes o posible diente faltante', null], ['orthodontic_appliance', 'Brackets o aparato', 'type'],
    ['single_dark_tooth', 'Un diente más oscuro', null], ['possible_restorations', 'Posibles coronas o arreglos', null],
    ['gum_appearance_concern', 'Encías por revisar', null], ['possible_child_dentition', 'Posible dentición infantil', null], ['crowding', 'Apiñamiento', 'level']
  ];
  var CHECKS = [
    ['appliance_remaining', 'Quedó aparato'], ['face_or_lips_changed', 'Cambió la cara o los labios'], ['tooth_count_changed', 'Cambió el número de dientes'],
    ['teeth_fused_or_extra', 'Dientes pegados o de más'], ['gum_or_tissue_changed', 'Cambió la encía'], ['tooth_positions_changed', 'Dientes en otra posición'],
    ['visible_change', 'Hay un cambio visible'], ['image_artifacts', 'Textos, manchas o deformaciones'], ['identity_changed', 'Ya no parece la misma persona']
  ];
  var TEXT = {
    needSession: 'Inicia sesión en SMYL con tu cuenta del equipo para usar el banco.', session: 'Sesión activa.',
    limit: 'Llegaste al límite de ' + MAX_PHOTOS + ' fotos en esta sesión. Recarga la página para empezar otra.',
    serverOff: 'El servidor no tiene activada esta prueba.', noNetwork: 'No se pudo conectar. Revisa tu conexión.',
    needSign: 'El servidor pide la firma de autorización de la persona de esta foto. Cada foto o par pide la suya.', signCancel: 'Sin firma no se envía la foto.'
  };

  var isObj = function (v) { return !!v && typeof v === 'object' && !Array.isArray(v); };
  var code = function (v) { return typeof v === 'string' && /^[a-z0-9_]{1,48}$/i.test(v) ? v : null; };
  var num = function (v) { return typeof v === 'number' && isFinite(v) ? v : null; };
  var pct = function (v) { return num(v) === null ? '—' : Math.round(v * 100) + '%'; };
  var state = function (v) { return STATE_LABEL[v] ? v : null; };

  // ── CSV: solo estados, códigos y números ───────────────────────────────────────────────────────────
  var HEADER = ['modo', 'foto', 'objetivo', 'http', 'resultado', 'motivo', 'ms', 'foto_util', 'problema_foto', 'foto_conf', 'vista', 'dientes_arriba', 'dientes_conf'];
  ELEMENTS.forEach(function (e) { HEADER.push(e[0] + '_estado', e[0] + '_conf'); if (e[2]) HEADER.push(e[0] + '_' + e[2]); });
  HEADER.push('bloqueo', 'avisos', 'pide_edad', 'pide_aparato', 'opcion_aparato', 'sugerencias', 'cierre_espacios', 'veredicto', 'motivos_veredicto', 'quitar_aparato');
  CHECKS.forEach(function (c) { HEADER.push(c[0] + '_estado', c[0] + '_conf'); });
  HEADER.push('dientes_antes', 'dientes_despues', 'esperaba');
  function csvCell(value) {
    if (value === null || value === undefined) return '';
    var text = String(value);
    if (/^[=+\-@\t\r]/.test(text) && isNaN(Number(text))) text = "'" + text; // evita fórmulas al abrir en una hoja de cálculo
    return /[",\n\r]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }
  function csvRow(record) { return HEADER.map(function (key) { return csvCell(record[key]); }).join(','); }
  function buildCsv(records) { return '﻿' + [HEADER.join(',')].concat(records.map(csvRow)).join('\r\n') + '\r\n'; }

  // Fila de CSV de un análisis ya hecho (con la decisión de las reglas para el objetivo elegido).
  function analysisRecord(item, objective, rules) {
    var r = { modo: 'analisis', foto: item.label, objetivo: objective, http: item.http, resultado: item.analyzed ? 'analizado' : 'sin_analisis', motivo: item.analyzed ? '' : item.reason, ms: item.ms, esperaba: String(item.expected || '').slice(0, 60) };
    if (!item.analyzed) return r;
    var a = item.analysis, photo = isObj(a.photo) ? a.photo : {}, teeth = isObj(a.upper_front_teeth_visible) ? a.upper_front_teeth_visible : {};
    r.foto_util = code(photo.usable); r.problema_foto = code(photo.problem); r.foto_conf = num(photo.confidence); r.vista = code(a.view);
    r.dientes_arriba = num(teeth.count); r.dientes_conf = num(teeth.confidence);
    ELEMENTS.forEach(function (e) { var el = isObj(a[e[0]]) ? a[e[0]] : {}; r[e[0] + '_estado'] = state(el.state); r[e[0] + '_conf'] = num(el.confidence); if (e[2]) r[e[0] + '_' + e[2]] = code(el[e[2]]); });
    var d = decision(a, objective, rules);
    if (d) {
      r.bloqueo = d.block ? d.block.code : ''; r.avisos = d.notices.map(function (n) { return n.code; }).join('|');
      r.pide_edad = d.askAdult ? 'si' : 'no'; r.pide_aparato = d.askAppliance ? 'si' : 'no';
      r.opcion_aparato = d.applianceOption ? 'si:' + d.applianceOption.type + ':' + (d.applianceOption.defaultOn ? 'activada' : 'apagada') : 'no';
      r.sugerencias = d.suggestions.map(function (s) { return s.code || s.objective; }).join('|'); r.cierre_espacios = d.contactClosure;
    }
    return r;
  }
  function verifyRecord(item) {
    var r = { modo: 'verificador', foto: item.label, objetivo: item.objective, http: item.http, resultado: item.verified ? 'verificado' : 'sin_verificar', motivo: item.verified ? '' : item.reason, ms: item.ms, quitar_aparato: item.removeAppliance ? 'si' : 'no', esperaba: item.expected || '' };
    if (!item.verified) return r;
    r.veredicto = item.verdict; r.motivos_veredicto = item.reasons.join('|');
    var c = isObj(item.checks) ? item.checks : {};
    CHECKS.forEach(function (k) { var el = isObj(c[k[0]]) ? c[k[0]] : {}; r[k[0] + '_estado'] = state(el.state); r[k[0] + '_conf'] = num(el.confidence); });
    var tc = isObj(c.tooth_count_changed) ? c.tooth_count_changed : {};
    r.dientes_antes = num(tc.before_count); r.dientes_despues = num(tc.after_count);
    return r;
  }
  function decision(analysis, objective, rules) {
    if (!rules || !isObj(analysis)) return null;
    try { return rules.decide(analysis, objective, {}); } catch (e) { return null; }
  }

  // Reduce la foto a ≤1280 px de lado largo. El simulador rápido recorta la boca con una función que vive dentro de su página
  // (prepararRecorteDental), no reutilizable sin cargarla entera: por eso el banco envía la foto completa reducida y lo dice en pantalla.
  function reducePhoto(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        try {
          var scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.max(1, Math.round(img.naturalWidth * scale)), h = Math.max(1, Math.round(img.naturalHeight * scale));
          var canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h; canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          var dataUrl = canvas.toDataURL('image/jpeg', 0.9); URL.revokeObjectURL(url);
          resolve({ b64: dataUrl.split(',')[1], mimeType: 'image/jpeg', dataUrl: dataUrl, w: w, h: h });
        } catch (e) { URL.revokeObjectURL(url); reject(e); }
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('No se pudo leer la foto.')); };
      img.src = url;
    });
  }

  // env: { document, fetch, endpoint, key, getToken(), reduce(file), now(), uuid(), consent (SmylSimConsent), rules (SmylCaseRules), download(blob, name) }
  function mount(env) {
    var doc = env.document, $ = function (id) { return doc.getElementById(id); };
    var st = { used: 0, analysis: [], verify: [], consentAt: null, busy: false, token: null, caps: {}, signature: null, signing: null };
    var make = function (tag, cls, text) { var el = doc.createElement(tag); if (cls) el.className = cls; if (text != null) el.textContent = text; return el; };
    var say = function (text, bad) { var el = $('bench-status'); el.textContent = text || ''; el.className = 'bench-status' + (bad ? ' is-bad' : ''); };

    // ── Entrada de datos ─────────────────────────────────────────────────────────────────────────
    function ready() { return !!st.token && !!st.consentAt && !st.busy; }
    function refresh() {
      var left = MAX_PHOTOS - st.used;
      $('bench-count').textContent = 'Fotos usadas en esta sesión: ' + st.used + ' de ' + MAX_PHOTOS;
      $('bench-run-analysis').disabled = !(ready() && st.analysis.some(function (i) { return i.status === 'pending'; }));
      $('bench-run-verify').disabled = !(ready() && st.pair && st.pair.before && st.pair.after);
      $('bench-csv').disabled = !(st.analysis.some(function (i) { return i.status === 'done'; }) || st.verify.some(function (i) { return i.status === 'done'; }));
      $('bench-files').disabled = left <= 0; $('bench-before').disabled = left <= 0; $('bench-after').disabled = left <= 0;
    }
    async function addPhotos(files) {
      var added = 0, full = false;
      for (var i = 0; i < files.length; i += 1) {
        if (st.used >= MAX_PHOTOS) { full = true; break; }
        try { var image = await env.reduce(files[i]); st.used += 1; st.analysis.push({ n: st.used, label: 'foto ' + st.used, image: image, status: 'pending', expected: '' }); added += 1; }
        catch (e) { say('No se pudo leer una de las fotos; se omitió.', true); }
      }
      renderAnalysis(); refresh();
      if (full) say((added ? added + (added === 1 ? ' foto lista. ' : ' fotos listas. ') : '') + TEXT.limit, true);
      else if (added) say(added + (added === 1 ? ' foto lista.' : ' fotos listas.') + ' Reducidas a ' + MAX_SIDE + ' px.');
    }
    async function pickPair(which, files) {
      if (!files || !files.length) { if (st.pair) st.pair[which] = null; refresh(); return; }
      if (st.used >= MAX_PHOTOS) { say(TEXT.limit, true); return; }
      try {
        var image = await env.reduce(files[0]); st.used += 1; st.pair = st.pair || {};
        st.pair[which] = { n: st.used, image: image };
        $('bench-' + which + '-info').textContent = 'foto ' + st.used + ' lista';
      } catch (e) { say('No se pudo leer la foto.', true); }
      refresh();
    }

    // ── Llamadas al servidor ─────────────────────────────────────────────────────────────────────
    async function post(body) {
      var t0 = env.now(), res, data = null;
      try {
        res = await env.fetch(env.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + st.token, 'apikey': env.key }, body: JSON.stringify(body) });
        try { data = await res.json(); } catch (e) { data = null; }
      } catch (e) { return { ok: false, status: 0, data: null, ms: Math.round(env.now() - t0), network: true }; }
      return { ok: res.ok, status: res.status, data: data, ms: Math.round(env.now() - t0) };
    }
    var common = function () { return { aiConsent: st.consentAt, patientId: null, simulationConsentId: st.signature || null, simulationParams: { bench: true } }; };
    async function capability(kind) {
      if (kind in st.caps) return st.caps[kind];
      var r = await post({ action: 'smile_case_capabilities' }), d = r.data || {};
      var okay = r.ok && (kind === 'analysis' ? d.caseAnalysis === true && d.enabled === true : d.resultVerifier === true && d.verifierEnabled === true);
      if (!r.network) st.caps[kind] = okay;
      return okay;
    }
    // Si el servidor exige la firma de autorización (SMYL_REQUIRE_SIM_AI_CONSENT), se pide una vez y se reintenta la misma foto.
    function askSignature() {
      if (st.signing) return st.signing;
      var consent = env.consent;
      if (!consent || !consent.enabled || !consent.enabled()) return Promise.reject(new Error(TEXT.signCancel));
      var box = $('bench-sign'), section = consent.buildSection(), go = make('button', 'bench-btn bench-primary', 'Guardar firma y continuar'), no = make('button', 'bench-btn', 'Ahora no');
      go.type = 'button'; no.type = 'button'; go.disabled = !section.valid();
      section.onChange(function () { go.disabled = !section.valid(); });
      box.replaceChildren(make('p', 'bench-note', TEXT.needSign), section.el, go, no); box.hidden = false;
      st.signing = new Promise(function (resolve, reject) {
        var finish = function (fn, value) { box.hidden = true; box.replaceChildren(); st.signing = null; fn(value); };
        no.addEventListener('click', function () { finish(reject, new Error(TEXT.signCancel)); });
        go.addEventListener('click', async function () {
          go.disabled = true; section.busy(true); section.error('');
          try { var firma = await consent.record(section); st.signature = firma.id; finish(resolve, firma.id); }
          catch (e) { section.error(e && e.message || 'No se pudo guardar la firma.'); section.busy(false); go.disabled = !section.valid(); }
        });
      });
      return st.signing;
    }
    async function callWithConsent(build) {
      // La firma es de UNA persona: no se reutiliza entre fotos ni pares (se anula al terminar cada uno).
      st.signature = null;
      try {
        var r = await post(build());
        if (r.status === 403 && r.data && r.data.code === 'patient_ai_consent_missing') {
          await askSignature(); r = await post(build());
        }
        return r;
      } finally { st.signature = null; }
    }
    var reasonOf = function (r, data) { return r.network ? 'sin_conexion' : code(data && data.reason) || code(data && data.code) || ('http_' + r.status); };

    async function analyzeOne(item) {
      item.status = 'running'; renderAnalysis();
      var r = await callWithConsent(function () { return Object.assign({ action: ANALYSIS_ACTION, requestId: 'bench-' + env.uuid(), imageBase64: item.image.b64, mimeType: item.image.mimeType }, common()); });
      item.ms = r.ms; item.http = r.status;
      var d = r.data;
      if (r.ok && d && d.analyzed === true && isObj(d.analysis)) { item.analyzed = true; item.analysis = d.analysis; }
      else { item.analyzed = false; item.reason = reasonOf(r, d); }
      item.status = 'done';
    }
    async function runAnalysis() {
      if (!ready()) return;
      st.busy = true; refresh(); say('Analizando…');
      try {
        if (!await capability('analysis')) { say(TEXT.serverOff, true); return; }
        var todo = st.analysis.filter(function (i) { return i.status === 'pending'; });
        for (var i = 0; i < todo.length; i += 1) {
          try { await analyzeOne(todo[i]); } catch (e) { todo[i].status = 'done'; todo[i].analyzed = false; todo[i].reason = 'sin_firma'; todo[i].http = null; }
          renderAnalysis(); say('Analizadas ' + (i + 1) + ' de ' + todo.length + '.');
        }
        say('Listo. Revisa la tabla y descarga el CSV.');
      } finally { st.busy = false; refresh(); renderAnalysis(); }
    }
    async function runVerify() {
      if (!ready() || !st.pair || !st.pair.before || !st.pair.after) return;
      st.busy = true; refresh(); say('Verificando…');
      var item = { label: 'par ' + (st.verify.length + 1) + ' (fotos ' + st.pair.before.n + ' y ' + st.pair.after.n + ')', objective: $('bench-verify-objective').value, removeAppliance: $('bench-remove-appliance').checked, status: 'running', expected: '' };
      st.verify.push(item); renderVerify();
      try {
        if (!await capability('verify')) { item.status = 'done'; item.verified = false; item.reason = 'desactivado'; item.http = null; say(TEXT.serverOff, true); return; }
        var pair = st.pair;
        var r = await callWithConsent(function () { return Object.assign({ action: VERIFY_ACTION, beforeBase64: pair.before.image.b64, beforeMimeType: pair.before.image.mimeType, afterBase64: pair.after.image.b64, afterMimeType: pair.after.image.mimeType, objective: item.objective, removeAppliance: item.removeAppliance, generationRequestId: null }, common()); });
        item.ms = r.ms; item.http = r.status; var d = r.data;
        if (r.ok && d && d.verified === true && VERDICT_LABEL[d.verdict] && d.verdict !== 'no_verificado') {
          item.verified = true; item.verdict = d.verdict; item.reasons = (Array.isArray(d.reasons) ? d.reasons : []).map(code).filter(Boolean).slice(0, 10); item.checks = isObj(d.checks) ? d.checks : null; item.model = code(d.model) || null;
        } else { item.verified = false; item.reason = reasonOf(r, d); }
        item.status = 'done'; say('Listo. Revisa el veredicto y descarga el CSV.');
      } catch (e) { item.status = 'done'; item.verified = false; item.reason = 'sin_firma'; item.http = null; }
      finally { st.busy = false; refresh(); renderVerify(); }
    }

    // ── Pantalla ─────────────────────────────────────────────────────────────────────────────────
    function table(rows, headers) {
      var t = make('table', 'bench-table'), head = make('tr');
      headers.forEach(function (h) { var th = make('th', '', h); th.scope = 'col'; head.append(th); });
      var thead = make('thead'); thead.append(head); t.append(thead);
      var body = make('tbody');
      rows.forEach(function (cells) { var tr = make('tr'); cells.forEach(function (c, i) { var td = make(i === 0 ? 'th' : 'td', '', c == null ? '—' : String(c)); td.setAttribute('data-label', headers[i]); if (i === 0) td.scope = 'row'; tr.append(td); }); body.append(tr); });
      t.append(body); return t;
    }
    var stateCell = function (el) { return el && STATE_LABEL[el.state] ? STATE_LABEL[el.state] : '—'; };
    function analysisCard(item) {
      var card = make('article', 'bench-card'), head = make('div', 'bench-card-head');
      var img = make('img'); img.src = item.image.dataUrl; img.alt = item.label; img.width = 72; head.append(img);
      var title = make('div'); title.append(make('strong', '', item.label), make('span', 'bench-meta', item.status === 'running' ? 'Analizando…' : item.status === 'pending' ? 'En espera' : (item.ms != null ? (item.ms / 1000).toFixed(1) + ' s' : '')));
      head.append(title); card.append(head);
      if (item.status === 'done' && !item.analyzed) card.append(make('p', 'bench-warn', 'Sin análisis · motivo: ' + item.reason + (item.http ? ' · http ' + item.http : '')));
      if (item.status === 'done' && item.analyzed) {
        var a = item.analysis, photo = isObj(a.photo) ? a.photo : {}, teeth = isObj(a.upper_front_teeth_visible) ? a.upper_front_teeth_visible : {}, rows = [];
        rows.push(['¿La foto sirve?', USABLE_LABEL[photo.usable] || '—', pct(photo.confidence), code(photo.problem) || '—']);
        rows.push(['Dientes de arriba visibles', '—', pct(teeth.confidence), num(teeth.count) === null ? '—' : String(teeth.count)]);
        ELEMENTS.forEach(function (e) { var el = isObj(a[e[0]]) ? a[e[0]] : {}; rows.push([e[1], stateCell(el), pct(el.confidence), e[2] ? (code(el[e[2]]) || '—') : '—']); });
        card.append(table(rows, ['Elemento', 'Estado', 'Confianza', 'Detalle']));
        var d = decision(a, $('bench-objective').value, env.rules);
        if (d) {
          var list = make('ul', 'bench-decision');
          [['Bloqueo', d.block ? d.block.code : 'ninguno'], ['Avisos', d.notices.length ? d.notices.map(function (n) { return n.code; }).join(', ') : 'ninguno'],
            ['Opción «sin brackets»', d.applianceOption ? 'sí · ' + d.applianceOption.type + ' · ' + (d.applianceOption.defaultOn ? 'activada' : 'apagada') + ' por defecto' : 'no'],
            ['Pide confirmar edad', d.askAdult ? 'sí' : 'no'], ['Pregunta por aparato', d.askAppliance ? 'sí' : 'no'], ['Espacios', d.contactClosure]].forEach(function (p) { list.append(make('li', '', p[0] + ': ' + p[1])); });
          card.append(make('h4', '', 'Lo que decidirían las reglas'), list);
        }
      }
      var label = make('label', 'bench-expected', 'Lo que esperaba (sin nombres)'), input = make('input'); input.type = 'text'; input.maxLength = 60; input.value = item.expected || '';
      input.addEventListener('input', function () { item.expected = input.value; }); label.append(input); card.append(label);
      if (item.status === 'done') { var again = make('button', 'bench-btn', 'Analizar de nuevo'); again.type = 'button'; again.disabled = !ready(); again.addEventListener('click', function () { item.status = 'pending'; item.analyzed = false; runAnalysis(); }); card.append(again); }
      return card;
    }
    function renderAnalysis() {
      var box = $('bench-analysis-results'); box.replaceChildren();
      if (!st.analysis.length) { box.append(make('p', 'bench-empty', 'Todavía no hay fotos.')); return; }
      st.analysis.forEach(function (item) { box.append(analysisCard(item)); });
    }
    function verifyCard(item) {
      var card = make('article', 'bench-card');
      card.append(make('strong', '', item.label), make('span', 'bench-meta', ' · ' + (OBJECTIVES.filter(function (o) { return o[0] === item.objective; })[0] || [0, item.objective])[1] + (item.removeAppliance ? ' · quitar aparato' : '') + (item.ms != null ? ' · ' + (item.ms / 1000).toFixed(1) + ' s' : '')));
      if (item.status === 'running') card.append(make('p', 'bench-meta', 'Verificando…'));
      else if (!item.verified) card.append(make('p', 'bench-warn', 'Sin veredicto · motivo: ' + item.reason + (item.http ? ' · http ' + item.http : '')));
      else {
        card.append(make('p', 'bench-verdict bench-v-' + item.verdict, 'Veredicto: ' + VERDICT_LABEL[item.verdict] + ' (' + item.verdict + ')'), make('p', 'bench-meta', 'Motivos: ' + (item.reasons.length ? item.reasons.join(', ') : 'ninguno')));
        if (item.checks) {
          var c = item.checks, rows = CHECKS.map(function (k) { var el = isObj(c[k[0]]) ? c[k[0]] : {}; var extra = k[0] === 'tooth_count_changed' ? (num(el.before_count) === null ? '—' : el.before_count + ' → ' + el.after_count) : '—'; return [k[1], stateCell(el), pct(el.confidence), extra]; });
          card.append(table(rows, ['Señal', 'Estado', 'Confianza', 'Dientes antes → después']));
        } else card.append(make('p', 'bench-meta', 'Este servidor no devolvió las señales (aún no tiene la actualización del banco).'));
      }
      var label = make('label', 'bench-expected', 'Lo que esperaba'), sel = make('select');
      [['', 'Sin marcar'], ['aceptable', 'Aceptable'], ['requiere_revision', 'Requiere revisión'], ['rechazado', 'Rechazado']].forEach(function (o) { var op = make('option', '', o[1]); op.value = o[0]; sel.append(op); });
      sel.value = item.expected || ''; sel.addEventListener('change', function () { item.expected = sel.value; }); label.append(sel); card.append(label);
      return card;
    }
    function renderVerify() {
      var box = $('bench-verify-results'); box.replaceChildren();
      if (!st.verify.length) box.append(make('p', 'bench-empty', 'Todavía no hay pares.'));
      st.verify.forEach(function (item) { box.append(verifyCard(item)); });
    }
    function setMode(mode) {
      $('bench-panel-analysis').hidden = mode !== 'analysis'; $('bench-panel-verify').hidden = mode !== 'verify';
      $('bench-tab-analysis').setAttribute('aria-selected', String(mode === 'analysis')); $('bench-tab-verify').setAttribute('aria-selected', String(mode === 'verify'));
    }
    function download() {
      var records = st.analysis.filter(function (i) { return i.status === 'done'; }).map(function (i) { return analysisRecord(i, $('bench-objective').value, env.rules); })
        .concat(st.verify.filter(function (i) { return i.status === 'done'; }).map(verifyRecord));
      var d = new Date(), name = 'banco-simulador-' + d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + '.csv';
      env.download(new Blob([buildCsv(records)], { type: 'text/csv;charset=utf-8' }), name);
    }
    function clearAll() {
      st.analysis = []; st.verify = []; st.pair = null;
      ['bench-files', 'bench-before', 'bench-after'].forEach(function (id) { $(id).value = ''; });
      $('bench-before-info').textContent = ''; $('bench-after-info').textContent = '';
      renderAnalysis(); renderVerify(); refresh(); say('Fotos y resultados quitados de la memoria. El contador de la sesión no se reinicia.');
    }

    var objective = $('bench-objective'), verifyObjective = $('bench-verify-objective');
    OBJECTIVES.forEach(function (o) { [objective, verifyObjective].forEach(function (s) { var op = make('option', '', o[1]); op.value = o[0]; s.append(op); }); });
    objective.addEventListener('change', renderAnalysis);
    $('bench-consent').addEventListener('change', function () { st.consentAt = this.checked ? new Date().toISOString() : null; refresh(); renderAnalysis(); });
    $('bench-files').addEventListener('change', function () { var files = Array.from(this.files || []); this.value = ''; addPhotos(files); });
    $('bench-before').addEventListener('change', function () { pickPair('before', Array.from(this.files || [])); });
    $('bench-after').addEventListener('change', function () { pickPair('after', Array.from(this.files || [])); });
    $('bench-run-analysis').addEventListener('click', runAnalysis);
    $('bench-run-verify').addEventListener('click', runVerify);
    $('bench-csv').addEventListener('click', download);
    $('bench-clear').addEventListener('click', clearAll);
    $('bench-tab-analysis').addEventListener('click', function () { setMode('analysis'); });
    $('bench-tab-verify').addEventListener('click', function () { setMode('verify'); });
    setMode('analysis'); renderAnalysis(); renderVerify();
    return Promise.resolve(env.getToken()).then(function (token) {
      st.token = token || null;
      $('bench-session').textContent = st.token ? TEXT.session : TEXT.needSession;
      if (!st.token) { var link = make('a', '', ' Abrir SMYL'); link.href = 'app.html'; $('bench-session').append(link); }
      refresh();
    }).catch(function () { $('bench-session').textContent = TEXT.needSession; refresh(); }).then(function () { return { state: st, refresh: refresh }; });
  }

  // Arranque en el navegador.
  function boot() {
    var client = null, url = 'https://rpxshsiwoxdbuevjjpfw.supabase.co', key = 'sb_publishable_2YmASbqlTpFXz12VxzzKJw_m9TWVLLo';
    try { client = window.supabase.createClient(url, key); } catch (e) { client = null; }
    if (window.SmylSimConsent && client) window.SmylSimConsent.configure({ rpc: function (name, args) { return client.rpc(name, args); }, scope: function () { return 'banco'; } });
    return mount({
      document: document, fetch: window.fetch.bind(window), endpoint: url + '/functions/v1/claude', key: key,
      getToken: function () { return client ? client.auth.getSession().then(function (r) { return r.data && r.data.session && r.data.session.access_token || null; }) : null; },
      reduce: reducePhoto, now: function () { return performance.now(); }, uuid: function () { return crypto.randomUUID(); },
      consent: window.SmylSimConsent, rules: window.SmylCaseRules,
      download: function (blob, name) { var a = document.createElement('a'), href = URL.createObjectURL(blob); a.href = href; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(href); }, 1000); }
    });
  }
  if (typeof document !== 'undefined' && typeof window !== 'undefined' && document.getElementById && document.getElementById('bench-root')) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  }
  return { mount: mount, buildCsv: buildCsv, analysisRecord: analysisRecord, verifyRecord: verifyRecord, csvCell: csvCell, HEADER: HEADER, MAX_PHOTOS: MAX_PHOTOS, MAX_SIDE: MAX_SIDE, reducePhoto: reducePhoto };
});
