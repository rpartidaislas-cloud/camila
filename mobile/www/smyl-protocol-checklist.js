/* SMYL · Lista del protocolo de la consulta de hoy.
 * El doctor la llena con toques o dictándole a MILA. La lista NO guarda nada: al final abre «Registrar procedimiento»
 * (SmylProcedureSafety.open) ya prellenado y ahí se revisa y se guarda como siempre; el servidor valida todo.
 * La extracción del dictado es determinista (reglas, sin IA): solo propone lo que encuentra y nunca marca alergias ni
 * confirma el sitio. Lo que propone MILA queda «por revisar» y no cuenta como hecho hasta que el doctor lo confirma.
 * Lógica pura arriba (se prueba en Node); `mount` dibuja con createElement/textContent, nunca con HTML armado a mano. */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SmylProtocolChecklist = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var MAX_DID = 1000, MAX_SECONDS = 110;
  var GROUPS = [['before', 'Antes de empezar'], ['during', 'Durante'], ['after', 'Al terminar']];
  var STEPS = [
    { key: 'allergies', group: 'before', title: 'Alergias revisadas', optional: false },
    { key: 'bp', group: 'before', title: 'Presión arterial', optional: true },
    { key: 'site', group: 'before', title: 'Pieza y zona confirmadas', optional: false },
    { key: 'anesthesia', group: 'during', title: 'Anestesia', optional: false },
    { key: 'did', group: 'during', title: 'Lo que se hizo', optional: false },
    { key: 'materials', group: 'during', title: 'Materiales usados', optional: true },
    { key: 'instructions', group: 'after', title: 'Indicaciones al paciente', optional: true },
    { key: 'next', group: 'after', title: 'Próxima cita', optional: true },
    { key: 'save', group: 'after', title: 'Revisar y guardar', optional: false, action: true }
  ];
  var WORDS = { un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12 };
  var TOOTH_ONE = /^(?:[1-4][1-8]|[5-8][1-5])$/;

  function safety() {
    if (root && root.SmylProcedureSafety) return root.SmylProcedureSafety;
    if (typeof module === 'object' && typeof require === 'function') { try { return require('./smyl-procedure-safety.js'); } catch (e) { return null; } }
    return null;
  }
  function str(v) { return String(v == null ? '' : v); }
  function plain(text) { return str(text).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function blank() {
    return {
      allergies: { done: false },
      bp: { sys: '', dia: '', na: false, proposed: false },
      site: { tooth: '', confirmed: false, at: null, proposed: false },
      anesthesia: { agent: '', carts: null, none: false, at: null, proposed: false },
      did: { text: '', proposed: false },
      materials: { text: '', na: false },
      instructions: { text: '', na: false },
      next: { na: false, has: false },
      message: ''
    };
  }
  function normalize(state) {
    var b = blank(), s = state && typeof state === 'object' ? state : {};
    Object.keys(b).forEach(function (k) {
      if (k === 'message') b.message = str(s.message);
      else if (s[k] && typeof s[k] === 'object') Object.keys(b[k]).forEach(function (f) { if (s[k][f] !== undefined) b[k][f] = s[k][f]; });
    });
    return b;
  }

  /* ---------- Extracción del dictado ---------- */
  function parseDictation(text) {
    var raw = str(text).trim(), out = {};
    if (!raw) return out;
    var n = plain(raw), PS = safety();
    // Presión: solo si se dice «presión / tensión / TA» (dos cifras sueltas como 46/36 no se toman por presión).
    var bp = null, m, ok = function (a, b) { var r = PS && PS.bpFrom(a, b); return r && typeof r === 'object' ? r : null; };
    m = /(?:presion|tension|\bta\b)(?:\s+arterial)?[^0-9]{0,25}?\b(\d{2,3})\s*(?:\/|sobre|y|con|por|-)?\s*(\d{2,3})\b/.exec(n);
    if (m) bp = ok(m[1], m[2]);
    if (bp) { out.systolic = bp.systolic; out.diastolic = bp.diastolic; }
    // Pieza(s) FDI válidas.
    var teeth = [], re = /(?:\bpiezas?|\bdientes?|\borganos? dentarios?|\bod)\s*(?:numero|no\.?|#)?\s*(\b\d{2}\b(?:\s*(?:,|y|e)\s*\b\d{2}\b)*)/g;
    while ((m = re.exec(n))) (m[1].match(/\d{2}/g) || []).forEach(function (t) { if (TOOTH_ONE.test(t)) teeth.push(t); });
    var site = teeth.length && PS ? PS.formatTeeth(teeth) : '';
    if (site) out.tooth = site;
    // Anestesia.
    var none = /sin anestesia/.test(n);
    if (none) out.noAnesthesia = true;
    else {
      var found = [['lidocaine', n.search(/lidocain/)], ['articaine', n.search(/articain/)], ['mepivacaine', n.search(/mepivacain/)]].filter(function (x) { return x[1] >= 0; }).sort(function (a, b) { return a[1] - b[1]; })[0];
      if (found) out.agent = found[0];
      m = /\b(\d{1,2}|un|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)\s+(?:cartuchos?|carpules?)\b/.exec(n);
      if (m) {
        var c = /^\d+$/.test(m[1]) ? Number(m[1]) : WORDS[m[1]];
        var max = PS && PS.MAX_CARTRIDGES || 12;
        if (c >= 1 && c <= max) out.cartridges = c;
      }
    }
    out.did = raw.slice(0, MAX_DID).trim();
    return out;
  }

  /* ---------- Estado de cada paso ---------- */
  function bpValue(st) { var PS = safety(); return PS ? PS.bpFrom(st.bp.sys, st.bp.dia) : null; }
  function siteOk(st) { var PS = safety(); return !!(PS && st.site.tooth && PS.siteError(st.site.tooth) === ''); }
  /* 'done' | 'na' | 'proposed' | 'todo' */
  function stepStatus(state, key) {
    var st = normalize(state);
    switch (key) {
      case 'allergies': return st.allergies.done ? 'done' : 'todo';
      case 'bp': if (st.bp.na) return 'na'; if (st.bp.proposed) return 'proposed'; return bpValue(st) && typeof bpValue(st) === 'object' ? 'done' : 'todo';
      case 'site': if (st.site.proposed) return 'proposed'; return siteOk(st) && st.site.confirmed ? 'done' : 'todo';
      case 'anesthesia': if (st.anesthesia.proposed) return 'proposed'; return st.anesthesia.none || (st.anesthesia.agent && st.anesthesia.carts >= 1) ? 'done' : 'todo';
      case 'did': if (st.did.proposed) return 'proposed'; return st.did.text.trim() ? 'done' : 'todo';
      case 'materials': return st.materials.na ? 'na' : st.materials.text.trim() ? 'done' : 'todo';
      case 'instructions': return st.instructions.na ? 'na' : st.instructions.text.trim() ? 'done' : 'todo';
      case 'next': return st.next.na ? 'na' : st.next.has ? 'done' : 'todo';
      default: return 'todo';
    }
  }
  // «Revisar y guardar» es la acción final, no un paso por llenar: no cuenta en el avance.
  function progress(state) {
    var keys = STEPS.filter(function (s) { return !s.action; }).map(function (s) { return s.key; }), done = 0;
    keys.forEach(function (k) { var v = stepStatus(state, k); if (v === 'done' || v === 'na') done++; });
    return { done: done, total: keys.length };
  }

  /* ---------- Aplicar el dictado (propuestas, sin pisar al doctor) ---------- */
  function applyDictation(state, parsed) {
    var st = normalize(clone(normalize(state))), p = parsed || {}, applied = [], skipped = [], PS = safety();
    st.message = '';
    function add(key, text) { applied.push({ key: key, text: text }); }
    function skip(key, what) { skipped.push({ key: key, text: 'No cambié ' + what + ': ya lo habías escrito' }); }
    if (p.systolic && p.diastolic) {
      if (st.bp.na || ((st.bp.sys !== '' || st.bp.dia !== '') && !st.bp.proposed)) skip('bp', 'la presión');
      else { st.bp.sys = String(p.systolic); st.bp.dia = String(p.diastolic); st.bp.proposed = true; add('bp', 'Presión ' + p.systolic + '/' + p.diastolic); }
    }
    if (p.tooth) {
      if (st.site.tooth.trim() && !st.site.proposed) skip('site', 'la pieza');
      else { st.site.tooth = p.tooth; st.site.confirmed = false; st.site.at = null; st.site.proposed = true; add('site', 'Pieza ' + p.tooth); }
    }
    if (p.noAnesthesia || p.agent || p.cartridges) {
      if ((st.anesthesia.none || st.anesthesia.agent || st.anesthesia.carts) && !st.anesthesia.proposed) skip('anesthesia', 'la anestesia');
      else {
        var a = st.anesthesia, label = [];
        if (p.noAnesthesia) { a.none = true; a.agent = ''; a.carts = null; label.push('Sin anestesia'); }
        else {
          a.none = false;
          if (p.agent) { a.agent = p.agent; var ag = PS && PS.ANESTHETICS.filter(function (x) { return x.id === p.agent; })[0]; label.push(ag ? ag.short : p.agent); }
          if (p.cartridges) { a.carts = p.cartridges; label.push(p.cartridges + (p.cartridges === 1 ? ' cartucho' : ' cartuchos')); }
        }
        a.at = null; a.proposed = true; add('anesthesia', label.join(', '));
      }
    }
    if (p.did) {
      if (st.did.text.trim() && !st.did.proposed) skip('did', 'lo que se hizo');
      else {
        st.did.text = (st.did.text.trim() ? st.did.text.trim() + ' ' : '') + p.did;
        st.did.text = st.did.text.slice(0, MAX_DID); st.did.proposed = true; add('did', 'Lo que se hizo');
      }
    }
    return { state: st, applied: applied, skipped: skipped };
  }

  /* ---------- Datos para abrir «Registrar procedimiento» ---------- */
  function prefill(state) {
    var st = normalize(state), a = st.anesthesia, out = { type: a.none ? 'none' : 'anesthesia' };
    var tooth = st.site.tooth.trim(), bp = bpValue(st);
    if (tooth) out.tooth = tooth;
    out.siteConfirmed = stepStatus(st, 'site') === 'done';
    if (out.siteConfirmed && st.site.at) out.siteAt = st.site.at;
    out.allergiesReviewed = !!st.allergies.done;
    if (st.bp.sys !== '' || st.bp.dia !== '') { out.systolic = st.bp.sys; out.diastolic = st.bp.dia; }
    if (!a.none && a.agent) { out.agent = a.agent; out.cartridges = a.carts >= 1 ? a.carts : 1; if (a.at && !a.proposed) out.anesthesiaAt = a.at; }
    var did = st.did.text.trim();
    if (did) {
      var mat = st.materials.text.trim(), ins = st.instructions.text.trim();
      if (mat && !st.materials.na) did += '\nMateriales: ' + mat;
      if (ins && !st.instructions.na) did += '\nIndicaciones: ' + ins;
      out.did = did;
    }
    return out;
  }

  /* ---------- Dibujo ---------- */
  function mount(host, ctx) {
    if (!host || typeof document === 'undefined') return null;
    var c = ctx || {}, PS = safety(), st = normalize(c.state), mila = null, disposed = false;
    var els = {}, panel = null, recState = null;
    function el(tag, cls, text, attrs) {
      var e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text != null) e.textContent = text;
      if (attrs) Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
      return e;
    }
    function btn(text, cls, fn) { var b = el('button', cls || 'pc-btn', text, { type: 'button' }); if (fn) b.addEventListener('click', fn); return b; }
    function changed() { st.message = ''; if (typeof c.onChange === 'function') c.onChange(st); paint(); }
    function nextText() { try { return typeof c.nextAppointment === 'function' ? c.nextAppointment() : null; } catch (e) { return null; } }
    function finish(msg) { st = blank(); st.message = msg; if (typeof c.onChange === 'function') c.onChange(st); if (host.isConnected) draw(); }

    function datum(key) {
      var s = normalize(st);
      switch (key) {
        case 'allergies': try { var b = typeof c.safety === 'function' ? c.safety() : null; return b && b.allergyText ? b.allergyText : 'Consulta la historia clínica.'; } catch (e) { return ''; }
        case 'bp': { if (s.bp.na) return 'No aplica'; var bp = bpValue(s); if (bp === false) return 'Revisa las cifras: la sistólica debe ser mayor'; return bp ? bp.systolic + '/' + bp.diastolic : 'Sin registrar'; }
        case 'site': { if (!s.site.tooth.trim()) return 'Sin pieza'; var e = PS ? PS.siteError(s.site.tooth) : ''; return e || s.site.tooth + (s.site.confirmed ? ' · confirmada' : ' · falta confirmar'); }
        case 'anesthesia': { var a = s.anesthesia; if (a.none) return 'Sin anestesia'; var ag = PS && a.agent ? PS.ANESTHETICS.filter(function (x) { return x.id === a.agent; })[0] : null; return ag ? ag.short + ' · ' + (a.carts ? a.carts + (a.carts === 1 ? ' cartucho' : ' cartuchos') : 'faltan los cartuchos') : 'Sin registrar'; }
        case 'did': return s.did.text.trim() ? s.did.text.trim().slice(0, 80) + (s.did.text.trim().length > 80 ? '…' : '') : 'Sin escribir';
        case 'materials': return s.materials.na ? 'No aplica' : s.materials.text.trim() || 'Opcional';
        case 'instructions': return s.instructions.na ? 'No aplica' : s.instructions.text.trim() || 'Opcional';
        case 'next': { if (s.next.na) return 'No aplica'; return nextText() || 'Sin cita próxima'; }
        default: return 'Abre el registro con estos datos para revisarlos y guardar.';
      }
    }
    function paint() {
      st.next.has = !!nextText();
      var pr = progress(st);
      if (els.count) els.count.textContent = pr.done + ' de ' + pr.total + ' pasos';
      if (els.bar) { els.bar.style.width = Math.round(pr.done / pr.total * 100) + '%'; els.barBox.setAttribute('aria-valuenow', String(pr.done)); }
      STEPS.forEach(function (step) {
        var row = els['row_' + step.key]; if (!row) return;
        var status = step.action ? 'todo' : stepStatus(st, step.key);
        row.dataset.state = status;
        els['box_' + step.key].textContent = status === 'done' ? '✓' : status === 'na' ? '–' : status === 'proposed' ? '?' : '';
        els['tag_' + step.key].textContent = status === 'proposed' ? 'propuesto por MILA · revisa' : status === 'na' ? 'No aplica' : '';
        els['tag_' + step.key].hidden = !(status === 'proposed' || status === 'na');
        els['dat_' + step.key].textContent = datum(step.key);
        if (step.key === 'bp') {
          var bad = bpValue(st) === false; els.bpErr.hidden = !bad; els.bpErr.textContent = bad ? 'Revisa las cifras: la sistólica debe ser mayor' : '';
        }
        if (step.key === 'site') { var er = st.site.tooth.trim() && PS ? PS.siteError(st.site.tooth) : ''; els.siteErr.hidden = !er; els.siteErr.textContent = er || ''; }
        if (els['na_' + step.key]) els['na_' + step.key].setAttribute('aria-pressed', String(status === 'na'));
      });
      if (els.msg) { els.msg.hidden = !st.message; els.msg.textContent = st.message || ''; }
    }
    // El doctor toca la casilla de algo propuesto: lo da por revisado.
    function accept(key) {
      if (key === 'bp') st.bp.proposed = false;
      if (key === 'site') { st.site.proposed = false; }
      if (key === 'anesthesia') { st.anesthesia.proposed = false; st.anesthesia.at = new Date().toISOString(); }
      if (key === 'did') st.did.proposed = false;
    }
    function naBtn(key, group) {
      var b = btn('No aplica', 'pc-btn pc-na', function () {
        var o = st[key]; o.na = !o.na; if (o.na && o.text !== undefined) o.text = ''; if (o.na && key === 'bp') { o.sys = ''; o.dia = ''; o.proposed = false; }
        changed(); draw();
      });
      b.setAttribute('aria-pressed', 'false'); els['na_' + key] = b; return b;
    }
    function field(label, input) { var l = el('label', 'pc-field'); l.append(el('span', null, label), input); return l; }
    function textInput(tag, value, max, place, fn) {
      var i = el(tag, 'pc-input'); i.value = value; i.maxLength = max; if (place) i.placeholder = place; if (tag === 'textarea') i.rows = 2;
      i.addEventListener('input', function () { fn(i.value); changed(); }); return i;
    }

    function body(key) {
      var w = el('div', 'pc-body');
      if (key === 'allergies') {
        w.append(btn('Ya revisé las alergias', 'pc-btn pc-step-btn', function () { st.allergies.done = !st.allergies.done; changed(); }));
      } else if (key === 'bp') {
        var sys = el('input', 'pc-input pc-num', null, { type: 'number', inputmode: 'numeric', min: '50', max: '260', 'aria-label': 'Sistólica' }), dia = el('input', 'pc-input pc-num', null, { type: 'number', inputmode: 'numeric', min: '30', max: '160', 'aria-label': 'Diastólica' });
        sys.value = st.bp.sys; dia.value = st.bp.dia;
        var on = function () { st.bp.sys = sys.value; st.bp.dia = dia.value; st.bp.na = false; st.bp.proposed = false; changed(); };
        sys.addEventListener('input', on); dia.addEventListener('input', on);
        var pair = el('div', 'pc-pair'); pair.append(sys, el('span', null, '/'), dia); w.append(pair);
        els.bpErr = el('p', 'pc-err', '', { role: 'alert' }); els.bpErr.hidden = true; w.append(els.bpErr);
      } else if (key === 'site') {
        var t = textInput('input', st.site.tooth, 60, 'Ej. 36, o 16, 17', function (v) { st.site.tooth = v; st.site.confirmed = false; st.site.at = null; st.site.proposed = false; if (conf) conf.setAttribute('aria-pressed', 'false'); });
        els.siteErr = el('p', 'pc-err', '', { role: 'alert' }); els.siteErr.hidden = true;
        var conf = btn('Confirmado con el paciente', 'pc-btn pc-step-btn', function () {
          if (!siteOk(st)) { changed(); return; }
          st.site.confirmed = !st.site.confirmed; st.site.at = st.site.confirmed ? new Date().toISOString() : null; st.site.proposed = false;
          conf.setAttribute('aria-pressed', String(st.site.confirmed)); changed();
        });
        conf.setAttribute('aria-pressed', String(!!st.site.confirmed));
        w.append(field('Pieza o zona', t), els.siteErr, conf);
      } else if (key === 'anesthesia') {
        var chips = el('div', 'pc-chips', null, { role: 'group', 'aria-label': 'Anestésico' }), a = st.anesthesia;
        (PS ? PS.ANESTHETICS : []).forEach(function (x) {
          var b = btn(x.short, 'pc-btn pc-chip', function () { a.agent = x.id; a.none = false; a.proposed = false; a.at = new Date().toISOString(); if (!a.carts) a.carts = 1; changed(); draw(); });
          b.setAttribute('aria-pressed', String(a.agent === x.id)); chips.append(b);
        });
        var nb = btn('Sin anestesia', 'pc-btn pc-chip', function () { a.none = !a.none; a.agent = ''; a.carts = null; a.proposed = false; a.at = a.none ? new Date().toISOString() : null; changed(); draw(); });
        nb.setAttribute('aria-pressed', String(!!a.none)); chips.append(nb);
        var max = PS ? PS.MAX_CARTRIDGES : 12, step = el('div', 'pc-step-count');
        var cart = el('strong', null, a.carts ? String(a.carts) : '—', { 'data-pc-carts': '' });
        var bump = function (d) { return function () { if (a.none || !a.agent) return; a.carts = Math.max(1, Math.min(max, (a.carts || 0) + d)); a.proposed = false; a.at = new Date().toISOString(); changed(); cart.textContent = String(a.carts); }; };
        var minus = btn('−', 'pc-btn pc-round', bump(-1)), plus = btn('+', 'pc-btn pc-round', bump(1));
        minus.setAttribute('aria-label', 'Menos cartuchos'); plus.setAttribute('aria-label', 'Más cartuchos');
        step.append(el('span', null, 'Cartuchos'), minus, cart, plus);
        w.append(chips, step);
      } else if (key === 'did') {
        w.append(field('Qué se hizo', textInput('textarea', st.did.text, MAX_DID, 'Ej. Se realizó la apertura cameral.', function (v) { st.did.text = v; st.did.proposed = false; })));
      } else if (key === 'materials') {
        w.append(field('Materiales', textInput('input', st.materials.text, 300, 'Ej. resina A2, ionómero', function (v) { st.materials.text = v; st.materials.na = false; })));
      } else if (key === 'instructions') {
        w.append(field('Indicaciones', textInput('textarea', st.instructions.text, 600, 'Ej. No comer por 2 horas.', function (v) { st.instructions.text = v; st.instructions.na = false; })));
      } else if (key === 'next') {
        w.append(btn('Agendar', 'pc-btn pc-step-btn', function () { if (typeof c.onSchedule === 'function') c.onSchedule(); paint(); setTimeout(function () { if (host.isConnected) paint(); }, 1500); }));
      } else if (key === 'save') {
        var go = btn('Revisar y guardar', 'pc-btn pc-primary pc-save', function () {
          if (typeof c.openProcedure !== 'function') return;
          c.openProcedure(prefill(st), function () { finish('Guardado. Revisa y firma la nota en «Por terminar».'); });
        });
        if (typeof c.openProcedure !== 'function') go.disabled = true;
        w.append(go);
      }
      return w;
    }

    function draw() {
      els = {};
      var wrap = el('section', 'pc-wrap', null, { 'aria-label': 'Protocolo de hoy' });
      var head = el('div', 'pc-head'), tt = el('div', 'pc-title');
      tt.append(el('h3', null, 'Protocolo de hoy'));
      els.count = el('p', 'pc-count'); tt.append(els.count);
      head.append(tt, btn('Hablar con MILA', 'pc-btn pc-mila-btn', function () { startRec(); }));
      els.milaBtn = head.lastChild;
      els.barBox = el('div', 'pc-bar', null, { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(progress(st).total), 'aria-label': 'Avance del protocolo' });
      els.bar = el('span'); els.barBox.append(els.bar);
      els.msg = el('p', 'pc-msg', '', { role: 'status' }); els.msg.hidden = true;
      panel = el('div', 'pc-mila', null, { 'aria-live': 'polite' }); panel.hidden = true; els.panel = panel;
      wrap.append(head, els.barBox, els.msg, panel);
      GROUPS.forEach(function (g) {
        var sec = el('div', 'pc-group'); sec.append(el('h4', null, g[1]));
        STEPS.filter(function (s) { return s.group === g[0]; }).forEach(function (step) {
          var row = el('div', 'pc-row'); row.dataset.step = step.key; els['row_' + step.key] = row;
          var top = el('div', 'pc-top');
          var box = el('button', 'pc-box', '', { type: 'button', 'aria-label': 'Confirmar: ' + step.title }); els['box_' + step.key] = box;
          if (step.action) box.hidden = true;
          box.addEventListener('click', function () {
            if (step.key === 'allergies') { st.allergies.done = !st.allergies.done; changed(); return; }
            if (stepStatus(st, step.key) === 'proposed') { accept(step.key); changed(); }
          });
          var txt = el('div', 'pc-txt'); els['tag_' + step.key] = el('small', 'pc-tag', ''); els['dat_' + step.key] = el('small', 'pc-dat', '');
          txt.append(el('strong', null, step.title), els['tag_' + step.key], els['dat_' + step.key]);
          top.append(box, txt); if (step.optional) top.append(naBtn(step.key));
          row.append(top, body(step.key)); sec.append(row);
        });
        wrap.append(sec);
      });
      host.replaceChildren(wrap);
      paint(); if (mila) showPanel(mila);
    }

    /* ---------- MILA ---------- */
    function showPanel(info) {
      mila = info; if (!panel) return; panel.replaceChildren(); panel.hidden = !info;
      if (!info) return;
      if (info.status) panel.append(el('p', 'pc-mila-status', info.status));
      if (info.error) panel.append(el('p', 'pc-err', info.error));
      if (info.recording) { panel.append(el('p', 'pc-mila-status', 'Escuchando… ' + info.seconds + ' s'), btn('Terminar dictado', 'pc-btn pc-primary', function () { stopRec(); })); }
      if (info.transcript) { panel.append(el('strong', null, 'Tú dijiste'), el('p', 'pc-said', info.transcript)); }
      if (info.applied) {
        panel.append(el('strong', null, 'Lo que anoté'));
        var ul = el('ul', 'pc-applied');
        info.applied.forEach(function (x) { ul.append(el('li', null, x.text)); });
        info.skipped.forEach(function (x) { ul.append(el('li', 'pc-skipped', x.text)); });
        if (!info.applied.length && !info.skipped.length) ul.append(el('li', null, 'Nada'));
        panel.append(ul, el('p', 'pc-hint', 'Revisa cada paso azul y tócalo para confirmarlo.'));
      }
    }
    function receive(transcript) {
      var res = applyDictation(st, parseDictation(transcript));
      st = res.state; if (typeof c.onChange === 'function') c.onChange(st);
      mila = { transcript: str(transcript).trim(), applied: res.applied, skipped: res.skipped };
      draw();
      return res;
    }
    var rec = null;
    function mimeType() { return ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(function (t) { return root.MediaRecorder && root.MediaRecorder.isTypeSupported && root.MediaRecorder.isTypeSupported(t); }) || ''; }
    function stopTracks() { if (rec) { if (rec.timer) clearInterval(rec.timer); if (rec.stream) rec.stream.getTracks().forEach(function (t) { t.stop(); }); } }
    function stopRec() { if (rec && rec.recorder && rec.recorder.state === 'recording') rec.recorder.stop(); }
    function startRec() {
      if (rec) return;
      var nav = root.navigator;
      if (!nav || !nav.mediaDevices || !nav.mediaDevices.getUserMedia || !root.MediaRecorder) { showPanel({ error: 'Este dispositivo no permite dictar. Puedes llenar la lista tocando cada paso.' }); return; }
      nav.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).then(function (stream) {
        var chunks = [], type = mimeType(), recorder = new root.MediaRecorder(stream, type ? { mimeType: type } : undefined), started = Date.now();
        rec = { recorder: recorder, stream: stream, timer: null };
        recorder.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
        recorder.onstop = function () {
          var seconds = Math.max(1, Math.ceil((Date.now() - started) / 1000)), blob = new Blob(chunks, { type: (recorder.mimeType || 'audio/webm').split(';')[0] });
          stopTracks(); rec = null;
          if (!host.isConnected || !blob.size) { if (host.isConnected) showPanel({ error: 'No se escuchó nada. Puedes llenar la lista tocando cada paso.' }); return; }
          send(blob, seconds);
        };
        recorder.start();
        rec.timer = setInterval(function () {
          if (!host.isConnected) { clearInterval(rec.timer); recorder.onstop = null; try { recorder.stop(); } catch (e) { /* ya detenido */ } stopTracks(); rec = null; return; }
          var s = Math.floor((Date.now() - started) / 1000);
          showPanel({ recording: true, seconds: s });
          if (s >= MAX_SECONDS) stopRec();
        }, 1000);
        showPanel({ recording: true, seconds: 0 });
      }).catch(function () { rec = null; showPanel({ error: 'No se pudo usar el micrófono. Puedes llenar la lista tocando cada paso.' }); });
    }
    function send(blob, seconds) {
      showPanel({ status: 'MILA está transcribiendo…' });
      var fail = function (m) { if (host.isConnected) showPanel({ error: str(m) + ' Puedes llenar la lista tocando cada paso.' }); };
      Promise.resolve(root.sb && root.sb.auth && root.sb.auth.getSession ? root.sb.auth.getSession() : null).then(function (r) {
        var session = r && r.data && r.data.session;
        if (!session) throw new Error('Tu sesión terminó. Vuelve a iniciar sesión para dictar.');
        var form = new FormData(), ext = blob.type.indexOf('mp4') >= 0 ? 'm4a' : blob.type.indexOf('ogg') >= 0 ? 'ogg' : 'webm';
        form.append('audio', blob, 'protocolo.' + ext); form.append('duracion_segundos', String(seconds)); form.append('contexto', 'procedure_checklist'); form.append('paciente_id', String(c.patient || ''));
        return root.fetch(root.SUPA_URL + '/functions/v1/mila-clinical-dictation', { method: 'POST', headers: { Authorization: 'Bearer ' + session.access_token, apikey: root.SUPA_KEY }, body: form })
          .then(function (resp) { return resp.json().catch(function () { return {}; }).then(function (payload) { return { ok: resp.ok, payload: payload || {} }; }); });
      }).then(function (r) {
        if (!host.isConnected) return;
        if (!r.ok) throw new Error(r.payload.error || 'No se pudo procesar el dictado.');
        var transcript = str(r.payload.transcript).trim();
        if (!transcript) throw new Error('MILA no reconoció texto en el dictado.');
        receive(transcript);
      }).catch(function (e) { fail(e && e.message || 'No se pudo procesar el dictado.'); });
    }

    draw();
    return { receive: receive, state: function () { return st; }, dispose: function () { disposed = true; stopTracks(); rec = null; } };
  }

  return { STEPS: STEPS, parseDictation: parseDictation, progress: progress, applyDictation: applyDictation, prefill: prefill, stepStatus: stepStatus, blank: blank, mount: mount };
});
