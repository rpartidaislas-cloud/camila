/* SMYL · Lista del protocolo de la consulta de hoy.
 * El doctor la llena con toques o dictándole a MILA. La lista NO guarda la nota: al final abre «Registrar procedimiento»
 * (SmylProcedureSafety.open) ya prellenado y ahí se revisa y se guarda como siempre; el servidor valida todo.
 * Una sola tarjeta compacta: cada paso es una línea y solo el paso activo se abre. Seis pasos a la vista (Servicio, Alergias,
 * Pieza, Anestesia, Qué se hizo, Material); presión, indicaciones y próxima cita quedan detrás de «Más».
 * Servicio: viene el de la cita de hoy (se puede cambiar o agregar otro). Al elegirlo, el Material se llena con el kit sugerido del
 * inventario (editable; queda «por confirmar» hasta que el doctor lo confirme). Al guardar la nota, además del descuento, se deja la
 * cuenta por cobrar con smyl_post_consulta_charges (clave idempotente fija; el servidor no duplica). Cada pista es independiente.
 * Pieza: se elige en el odontograma (SmylToothMap) o se escribe. Material: se elige del inventario real de la sucursal
 * (existencia utilizable, sin caducados) y se descuenta SOLO después de que la nota se guardó, en un único movimiento de
 * consumo con id y clave idempotente fijos por intento (un reintento no duplica). Lotes: el más próximo a caducar primero.
 * La extracción del dictado es determinista (reglas, sin IA): solo propone lo que encuentra y nunca marca alergias ni
 * confirma el sitio. Lo dictado como material es solo texto: no descuenta nada. Lo que propone MILA queda «por revisar».
 * Lógica pura arriba (se prueba en Node); `mount` dibuja con createElement/textContent, nunca con HTML armado a mano. */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SmylProtocolChecklist = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var MAX_DID = 1000, MAX_SECONDS = 110, MAX_SERVICES = 10;
  var CHARGE_STATES = ['arrived', 'in_progress', 'completed'];
  var SERVICE_STATUS_TEXT = { created: 'Cuenta lista', exists: 'Ya tenía cargo', covered: 'Cubierto por el presupuesto', no_charge: 'Cita sin costo', no_price: 'Falta precio en el catálogo: regístralo en Cobros' };
  var NO_APPT_TEXT = 'Sin cita atendida: la cuenta se registra en Cobros';
  var NO_SERVICE_TEXT = 'Sin servicio elegido: la cuenta se registra en Cobros';
  var NOT_ACTIVE_TEXT = 'La cuenta automática aún no está activa; regístrala en Cobros';
  var NO_ACCESS_CHARGE_TEXT = 'Sin acceso para dejar la cuenta';
  var UNSURE_CHARGE_TEXT = 'No se pudo confirmar la cuenta: reintentar';
  var MANUAL_TEXT = 'La cita ya tenía cargos capturados en Cobros: revisa que no se repita';
  var CLOSED_CHARGE_TEXT = 'No se pudo confirmar la cuenta: revisa Cobros antes de registrarla a mano';
  var NO_CONFIRMED_SERVICE_TEXT = 'Servicio sin confirmar: la cuenta se registra en Cobros';
  var KIT_NO_ACCESS = 'Sin acceso al kit; elige el material a mano';
  var KIT_NONE = 'Este servicio no tiene kit; agrégalo en Inventario';
  var MOVEMENT_REASON = 'Protocolo de la consulta de hoy';
  var NO_ACCESS_TEXT = 'Sin acceso a inventario: el material se anota pero no se descuenta';
  // main = visible siempre; los demás van detrás de «Más» y no cuentan en el avance.
  var STEPS = [
    { key: 'services', title: 'Servicio', main: true },
    { key: 'allergies', title: 'Alergias', main: true },
    { key: 'site', title: 'Pieza', main: true },
    { key: 'anesthesia', title: 'Anestesia', main: true },
    { key: 'did', title: 'Qué se hizo', main: true },
    { key: 'materials', title: 'Material', main: true },
    { key: 'bp', title: 'Presión arterial', main: false },
    { key: 'instructions', title: 'Indicaciones', main: false },
    { key: 'next', title: 'Próxima cita', main: false },
    { key: 'save', title: 'Revisar y guardar', main: false, action: true }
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
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function fmt(n) { return String(Math.round(num(n) * 1000) / 1000); }

  function blank() {
    return {
      // items: [{id, name}]; seeded: ya se tomó el servicio de la cita; proposed: viene de la cita y falta confirmarlo;
      // kit: { [serviceId]: { status, c: [{item_id, qty}] lo que ese kit puso, notes: [texto] } }.
      service: { items: [], seeded: false, proposed: false, kit: {} },
      // Cuenta por cobrar: clave y servicios se fijan UNA vez al guardar la nota. status: '' | 'skip' | 'running' | 'done' | 'error' (se puede reintentar) | 'final'.
      charge: { key: '', appt: '', apptStatus: '', ids: [], names: {}, status: '', items: [], manual: false, error: '', msg: '' },
      allergies: { done: false },
      bp: { sys: '', dia: '', na: false, proposed: false },
      site: { tooth: '', confirmed: false, at: null, proposed: false },
      anesthesia: { agent: '', carts: null, none: false, at: null, proposed: false },
      did: { text: '', proposed: false },
      // items: lo elegido del inventario; text: «otros materiales» (nota); na: «Sin material»; noteSaved/op: descuento pendiente tras guardar la nota.
      // proposed: el kit puso material y falta que el doctor lo confirme; result: cómo terminó el descuento ('' = pendiente).
      materials: { text: '', na: false, items: [], location: '', noteSaved: false, op: null, proposed: false, result: '' },
      instructions: { text: '', na: false },
      next: { na: false, has: false },
      message: '',
      details: []
    };
  }
  function normalize(state) {
    var b = blank(), s = state && typeof state === 'object' ? state : {};
    Object.keys(b).forEach(function (k) {
      if (k === 'message') b.message = str(s.message);
      else if (k === 'details') b.details = Array.isArray(s.details) ? s.details.map(str) : [];
      else if (s[k] && typeof s[k] === 'object') Object.keys(b[k]).forEach(function (f) { if (s[k][f] !== undefined) b[k][f] = s[k][f]; });
    });
    if (!Array.isArray(b.materials.items)) b.materials.items = [];
    if (!Array.isArray(b.service.items)) b.service.items = [];
    if (!b.service.kit || typeof b.service.kit !== 'object') b.service.kit = {};
    if (!Array.isArray(b.charge.ids)) b.charge.ids = [];
    if (!Array.isArray(b.charge.items)) b.charge.items = [];
    if (!b.charge.names || typeof b.charge.names !== 'object') b.charge.names = {};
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
      case 'services': return !st.service.items.length ? 'todo' : st.service.proposed ? 'proposed' : 'done';
      case 'allergies': return st.allergies.done ? 'done' : 'todo';
      case 'bp': if (st.bp.na) return 'na'; if (st.bp.proposed) return 'proposed'; return bpValue(st) && typeof bpValue(st) === 'object' ? 'done' : 'todo';
      case 'site': if (st.site.proposed) return 'proposed'; return siteOk(st) && st.site.confirmed ? 'done' : 'todo';
      case 'anesthesia': if (st.anesthesia.proposed) return 'proposed'; return st.anesthesia.none || (st.anesthesia.agent && st.anesthesia.carts >= 1) ? 'done' : 'todo';
      case 'did': if (st.did.proposed) return 'proposed'; return st.did.text.trim() ? 'done' : 'todo';
      // «na» aquí es «Sin material». Hecho = hay material elegido o anotado, o se dijo que no hubo.
      // El material que puso un kit queda «por confirmar» (proposed) hasta que el doctor lo confirma o lo edita.
      case 'materials': if (st.materials.na) return 'na'; if (st.materials.proposed && st.materials.items.length) return 'proposed'; return (st.materials.items.length || st.materials.text.trim()) ? 'done' : 'todo';
      case 'instructions': return st.instructions.na ? 'na' : st.instructions.text.trim() ? 'done' : 'todo';
      case 'next': return st.next.na ? 'na' : st.next.has ? 'done' : 'todo';
      default: return 'todo';
    }
  }
  // Solo cuentan los seis pasos a la vista; «Revisar y guardar» es la acción final y lo de «Más» es opcional.
  function progress(state) {
    var keys = STEPS.filter(function (s) { return s.main; }).map(function (s) { return s.key; }), done = 0;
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

  /* ---------- Material del inventario (lógica pura) ---------- */
  function dateKey(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  // «Hoy» para decidir qué está caducado: la fecha más tardía entre la local y la UTC, así nunca se ofrece un lote que el servidor ya vería caducado.
  function todayKey(now) {
    var d = now || new Date(), utc = d.toISOString().slice(0, 10), local = dateKey(d);
    return utc > local ? utc : local;
  }
  function lotsOf(lots, itemId) { return (Array.isArray(lots) ? lots : []).filter(function (l) { return l && l.item_id === itemId && l.lot_id; }); }
  // Lotes con existencia y sin caducar (la caducidad vacía no caduca), el más próximo a caducar primero (FEFO); sin fecha al final.
  function usableLots(lots, itemId, today) {
    return lotsOf(lots, itemId).filter(function (l) {
      var exp = l.expires_on ? str(l.expires_on).slice(0, 10) : '';
      return num(l.on_hand) > 0 && (!exp || exp >= today);
    }).sort(function (a, b) {
      var ea = a.expires_on ? str(a.expires_on).slice(0, 10) : '9999-12-31', eb = b.expires_on ? str(b.expires_on).slice(0, 10) : '9999-12-31';
      return ea < eb ? -1 : ea > eb ? 1 : str(a.lot_code).localeCompare(str(b.lot_code)) || str(a.lot_id).localeCompare(str(b.lot_id));
    });
  }
  function isLotTracked(item, lots) {
    if (item && typeof item.track_lot === 'boolean') return item.track_lot;
    return !!(item && lotsOf(lots, item.item_id).length);
  }
  /* Productos que se pueden ofrecer: existencia utilizable > 0 (sin lotes caducados). Con lotes, el tope es lo que suman los lotes vigentes. */
  function stockItems(snapshot, lots, itemRows, today) {
    var flags = {};
    (Array.isArray(itemRows) ? itemRows : []).forEach(function (r) { if (r && r.id) flags[r.id] = !!r.track_lot; });
    var out = [];
    (Array.isArray(snapshot) ? snapshot : []).forEach(function (r) {
      if (!r || !r.item_id) return;
      var usable = r.usable_on_hand != null ? num(r.usable_on_hand) : num(r.on_hand);
      var item = { item_id: r.item_id, name: str(r.item_name), unit: str(r.unit), track_lot: flags.hasOwnProperty(r.item_id) ? flags[r.item_id] : undefined };
      var cap = isLotTracked(item, lots) ? usableLots(lots, r.item_id, today).reduce(function (t, l) { return t + num(l.on_hand); }, 0) : usable;
      cap = Math.min(cap, usable);
      if (cap > 0) { item.track_lot = isLotTracked(item, lots); item.cap = cap; out.push(item); }
    });
    return out.sort(function (a, b) { return a.name.localeCompare(b.name); });
  }
  /* Líneas del movimiento de consumo. Con lote: se reparte entre lotes vigentes por caducidad más próxima. Sin alcanzar: error claro. */
  function planConsumption(items, lots, today) {
    var lines = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i], need = Math.round(num(it.qty) * 1000) / 1000;
      if (need <= 0) continue;
      if (!isLotTracked(it, lots)) { lines.push({ item_id: it.item_id, lot_id: null, quantity: need, unit_cost: null }); continue; }
      var avail = usableLots(lots, it.item_id, today), left = need;
      for (var j = 0; j < avail.length && left > 1e-9; j++) {
        var take = Math.min(left, num(avail[j].on_hand));
        lines.push({ item_id: it.item_id, lot_id: avail[j].lot_id, quantity: Math.round(take * 1000) / 1000, unit_cost: null });
        left = Math.round((left - take) * 1000) / 1000;
      }
      if (left > 1e-9) return { error: 'No alcanza ' + str(it.name) + ': hay ' + fmt(need - left) + ' con lote vigente y se necesitan ' + fmt(need) + '.' };
    }
    if (!lines.length) return { error: 'No hay material por descontar.' };
    return { lines: lines };
  }
  // Ubicaciones de la sucursal de la cita (o la activa). Solo si no se conoce la sucursal, todas las activas que la persona puede ver.
  function eligibleLocations(locs, branchId) {
    var act = (Array.isArray(locs) ? locs : []).filter(function (l) { return l && l.active !== false; });
    // Con sucursal conocida solo se ofrecen sus ubicaciones (si no tiene, no se cae a las de otras sucursales).
    return branchId ? act.filter(function (l) { return l.branch_id === branchId; }) : act;
  }
  function materialLabel(it) { return str(it.name) + ' ×' + fmt(it.qty); }
  function materialSummary(st) {
    var m = normalize(st).materials, parts = m.items.map(materialLabel);
    if (m.text.trim()) parts.push(m.text.trim());
    return parts.join(', ');
  }
  function uuid() {
    var c = root && root.crypto;
    if (c && c.randomUUID) return c.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (ch) { var r = Math.random() * 16 | 0; return (ch === 'x' ? r : (r & 3 | 8)).toString(16); });
  }
  function isNoAccess(e) { return !!e && (e.code === '42501' || /permiso|row-level/i.test(str(e.message))); }
  function friendly(e) {
    var m = str(e && (e.message || e.error_description) || 'No se pudo completar.');
    if (/existencia insuficiente/i.test(m)) return 'La existencia cambió o ya no alcanza. Actualiza y vuelve a intentarlo.';
    if (/caducad/i.test(m)) return 'Un lote ya caducó. Actualiza y vuelve a intentarlo.';
    if (isNoAccess(e)) return 'Tu rol no permite descontar material.';
    return m.replace(/^Error:\s*/i, '');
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
      var mat = st.materials.na ? '' : materialSummary(st), ins = st.instructions.text.trim(), svcs = st.service.items.map(function (x) { return x.name || 'Servicio de la cita'; }).join(', ');
      if (svcs) did += '\nServicios: ' + svcs;
      if (mat) did += '\nMateriales: ' + mat;
      if (ins && !st.instructions.na) did += '\nIndicaciones: ' + ins;
      out.did = did;
    }
    return out;
  }

  /* ---------- Cuenta por cobrar (lógica pura) ---------- */
  function money(v) { var n = Number(v); return v == null || v === '' || !isFinite(n) || n <= 0 ? '' : '$' + n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  /* Clasifica el error de smyl_post_consulta_charges. unavailable = la migración no se ha aplicado; retry = red o respuesta ambigua. */
  function chargeFailure(e) {
    var code = str(e && (e.code || e.status)), msg = str(e && e.message);
    if (code === 'PGRST202' || code === '42883' || /could not find the function|function .* does not exist/i.test(msg)) return { status: 'final', kind: 'unavailable', error: NOT_ACTIVE_TEXT };
    if (code === '42501') return { status: 'final', kind: 'noaccess', error: NO_ACCESS_CHARGE_TEXT };
    if (code === '23514' || code === '22023' || code === '23503') return { status: 'final', kind: 'rejected', error: msg.replace(/^Error:\s*/i, '') || 'El servidor no aceptó la cuenta.' };
    return { status: 'error', kind: 'retry', error: UNSURE_CHARGE_TEXT };
  }
  /* Respuesta del servidor → lo que se guarda en el estado. null si no trae la forma esperada (se trata como no confirmada). */
  function chargeOutcome(data) {
    var d = data && typeof data === 'object' ? data : null;
    if (!d || !Array.isArray(d.items) || !d.items.length) return null;
    var items = d.items.map(function (x) { var o = { service_id: str(x && x.service_id), status: str(x && x.status) }; if (x && x.total_amount != null && isFinite(Number(x.total_amount))) o.total_amount = Number(x.total_amount); return o; });
    return { status: 'done', items: items, manual: !!d.manual_charges_present, error: '' };
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  /* Resumen compacto («Cuenta lista (2 servicios)») y una línea por servicio. Sin importes si el servidor no los mandó (nunca 0). */
  function chargeSummary(ch) {
    var by = {}, order = ['created', 'exists', 'covered', 'no_charge', 'no_price'], parts = [], lines = [];
    ch.items.forEach(function (it) {
      by[it.status] = (by[it.status] || 0) + 1;
      var label = SERVICE_STATUS_TEXT[it.status] || 'Cuenta sin confirmar', amt = money(it.total_amount);
      lines.push((ch.names && ch.names[it.service_id] || 'Servicio') + ': ' + label + (amt ? ' · ' + amt : ''));
    });
    order.forEach(function (k) {
      if (!by[k]) return;
      parts.push(k === 'created' ? 'Cuenta lista (' + plural(by[k], 'servicio', 'servicios') + ')' : SERVICE_STATUS_TEXT[k] + (ch.items.length > 1 ? ' (' + by[k] + ')' : ''));
    });
    if (!parts.length) parts.push('Cuenta sin confirmar');
    if (ch.manual) lines.push(MANUAL_TEXT);
    return { parts: parts, lines: lines };
  }

  /* ---------- Descuentos en curso (compartidos entre montajes) ---------- */
  // La tarjeta se vuelve a montar cuando la ficha refresca las notas (justo al guardar). El estado del descuento vive aquí, por clave
  // idempotente, para que todo montaje se suscriba al MISMO resultado: nunca dos inserciones ni un falso «no se pudo descontar».
  var runs = {}, live = [];
  // Lo mismo para la cuenta por cobrar, por clave idempotente: una sola llamada en vuelo aunque la tarjeta se vuelva a montar.
  var charges = {};

  /* ---------- Dibujo ---------- */
  function mount(host, ctx) {
    if (!host || typeof document === 'undefined') return null;
    var c = ctx || {}, PS = safety(), st = normalize(c.state), mila = null, disposed = false;
    var els = {}, panel = null, openKey, moreOpen = false, pk = null, consumeError = '';
    var catalog = { status: 'idle', rows: [], query: '' }, kitBusy = {};
    var canInv = !!c.canInventory;
    var self = { patient: c.patient, host: host, adopt: null, settle: null, settleCharge: null };
    live.push(self);
    function el(tag, cls, text, attrs) {
      var e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text != null) e.textContent = text;
      if (attrs) Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
      return e;
    }
    function btn(text, cls, fn) { var b = el('button', cls || 'pc-btn', text, { type: 'button' }); if (fn) b.addEventListener('click', fn); return b; }
    function persist() { if (typeof c.onChange === 'function') c.onChange(st); }
    function changed() { st.message = ''; persist(); paint(); }
    function nextText() { try { return typeof c.nextAppointment === 'function' ? c.nextAppointment() : null; } catch (e) { return null; } }
    function appt() { try { var a = typeof c.appointment === 'function' ? c.appointment() : null; return a && a.id ? a : null; } catch (e) { return null; } }
    function locked() { return !!st.materials.noteSaved; }
    function runOf() { var op = st.materials.op; return op ? runs[op.key] || null : null; }
    function busy() { var r = runOf(); return !!(r && r.status === 'running'); }
    function finish(msg, details) { st = blank(); st.message = msg; st.details = details || []; pk = null; consumeError = ''; kitBusy = {}; openKey = undefined; persist(); if (host.isConnected) draw(); }
    // Las dos pistas de después de guardar (descuento y cuenta) son independientes; el resumen sale cuando ambas terminaron.
    function matPart() {
      var r = st.materials.result;
      return r === 'done' ? 'Material descontado' : r === 'off' ? 'El material no se descontó: regístralo en Inventario'
        : r === 'unsure' ? 'No se pudo comprobar si el material se descontó; revisa Inventario antes de registrarlo a mano'
        : r === 'na-fail' ? 'No se pudo registrar «Sin material» en la cita' : '';
    }
    function chargeSettled() { return ['skip', 'done', 'final'].indexOf(st.charge.status) >= 0; }
    function tryFinish() {
      var m = st.materials; if (!m.noteSaved) return false;
      if (!m.result || !chargeSettled()) { if (host.isConnected) paint(); return false; }
      var ch = st.charge, parts = ['Nota guardada'], mp = matPart(), lines = [];
      if (mp) parts.push(mp);
      if (ch.status === 'skip') parts.push(ch.msg);
      else if (ch.status === 'final') parts.push(ch.error);
      else { var sm = chargeSummary(ch); sm.parts.forEach(function (x) { parts.push(x); }); lines = sm.lines; }
      finish(parts.join(' · ') + '. Revisa y firma la nota en «Por terminar».', lines);
      return true;
    }
    function matDone(result) { st.materials.result = result; persist(); tryFinish(); }
    function mainTodo() { var s = STEPS.filter(function (x) { return x.main && ['done', 'na'].indexOf(stepStatus(st, x.key)) < 0; })[0]; return s ? s.key : ''; }
    function advance(from) {
      var keys = STEPS.filter(function (x) { return x.main; }).map(function (x) { return x.key; }), at = keys.indexOf(from);
      var next = keys.slice(at + 1).concat(keys.slice(0, at)).filter(function (k) { return ['done', 'na'].indexOf(stepStatus(st, k)) < 0; })[0];
      openKey = next || ''; paint();
    }

    function datum(key) {
      var s = normalize(st), prop = stepStatus(s, key) === 'proposed' ? 'MILA propone: ' : '';
      switch (key) {
        case 'services': { if (!s.service.items.length) return 'Sin elegir'; return (stepStatus(s, 'services') === 'proposed' ? 'De la cita: ' : '') + s.service.items.map(svcLabel).join(', '); }
        case 'allergies': try { var b = typeof c.safety === 'function' ? c.safety() : null; return (s.allergies.done ? 'Revisadas · ' : '') + (b && b.allergyText ? b.allergyText : 'Consulta la historia clínica.'); } catch (e) { return ''; }
        case 'bp': { if (s.bp.na) return 'No aplica'; var bp = bpValue(s); if (bp === false) return 'Revisa las cifras: la sistólica debe ser mayor'; return bp ? prop + bp.systolic + '/' + bp.diastolic : 'Sin registrar'; }
        case 'site': { if (!s.site.tooth.trim()) return 'Sin pieza'; var e = PS ? PS.siteError(s.site.tooth) : ''; return e ? 'Revisa la pieza' : prop + 'Pieza ' + s.site.tooth + (s.site.proposed ? '' : s.site.confirmed ? ' · confirmada' : ' · falta confirmar'); }
        case 'anesthesia': { var a = s.anesthesia; if (a.none) return 'Sin anestesia'; var ag = PS && a.agent ? PS.ANESTHETICS.filter(function (x) { return x.id === a.agent; })[0] : null; return ag ? prop + ag.short + (a.carts ? ' ×' + a.carts : ' · faltan los cartuchos') : 'Sin registrar'; }
        case 'did': return s.did.text.trim() ? prop + s.did.text.trim().slice(0, 70) + (s.did.text.trim().length > 70 ? '…' : '') : 'Sin escribir';
        case 'materials': { if (s.materials.na) return 'Sin material'; var ms = materialSummary(s); return ms ? (stepStatus(s, 'materials') === 'proposed' ? 'Del kit, por confirmar: ' : '') + ms : (canInv ? 'Sin elegir' : 'Sin registrar'); }
        case 'instructions': return s.instructions.na ? 'No aplica' : s.instructions.text.trim() || 'Opcional';
        case 'next': { if (s.next.na) return 'No aplica'; return nextText() || 'Sin cita próxima'; }
        default: return '';
      }
    }
    function paint() {
      st.next.has = !!nextText();
      var pr = progress(st);
      if (els.count) els.count.textContent = pr.done + ' de ' + pr.total + ' pasos';
      if (els.bar) { els.bar.style.width = Math.round(pr.done / pr.total * 100) + '%'; els.barBox.setAttribute('aria-valuenow', String(pr.done)); }
      STEPS.forEach(function (step) {
        var row = els['row_' + step.key]; if (!row || step.action) return;
        var status = stepStatus(st, step.key);
        row.dataset.state = status; row.dataset.open = String(openKey === step.key);
        els['head_' + step.key].setAttribute('aria-expanded', String(openKey === step.key));
        els['box_' + step.key].textContent = status === 'done' ? '✓' : status === 'na' ? '–' : status === 'proposed' ? '?' : '';
        els['dat_' + step.key].textContent = datum(step.key);
        if (els['acc_' + step.key]) els['acc_' + step.key].hidden = status !== 'proposed';
        if (els['na_' + step.key]) els['na_' + step.key].setAttribute('aria-pressed', String(status === 'na'));
      });
      if (els.bpErr) { var bad = bpValue(st) === false; els.bpErr.hidden = !bad; els.bpErr.textContent = bad ? 'Revisa las cifras: la sistólica debe ser mayor' : ''; }
      if (els.siteErr) { var er = st.site.tooth.trim() && PS ? PS.siteError(st.site.tooth) : ''; els.siteErr.hidden = !er; els.siteErr.textContent = er || ''; }
      if (els.teeth) {
        var list = PS ? PS.parseTeeth(st.site.tooth) : []; els.teeth.replaceChildren(); els.teeth.hidden = !list.length;
        list.forEach(function (t) { els.teeth.append(el('span', 'pc-tag-chip', t)); });
      }
      if (els.matChips) paintMaterialChips();
      if (els.svcChips) paintServiceChips();
      if (openKey === 'services') ensureCatalog();
      if (els.moreBtn) { els.moreBtn.setAttribute('aria-expanded', String(moreOpen)); els.more.hidden = !moreOpen; }
      if (els.msg) { els.msg.hidden = !st.message; els.msg.textContent = st.message || ''; els.msg.classList.toggle('pc-msg-warn', /^Confirma el (material|servicio)/.test(st.message)); }
      if (els.details) {
        els.details.replaceChildren(); els.details.hidden = !st.details.length;
        st.details.forEach(function (t) { els.details.append(el('li', t === MANUAL_TEXT ? 'pc-warn' : null, t)); });
      }
      if (els.retry) {
        els.retry.hidden = !locked();
        if (locked()) {
          var m0 = st.materials, ch = st.charge, matActive = !!m0.op && !m0.result, chgActive = ch.status === 'running' || ch.status === 'error';
          var rr = runOf(), why = consumeError || (rr && rr.error) || '';
          els.retryHead.textContent = 'La nota se guardó.' + (m0.result === 'done' ? ' Material descontado.' : '') + (ch.status === 'done' ? ' Cuenta lista.' : '');
          els.matBox.hidden = !matActive; els.chgBox.hidden = !chgActive;
          els.retryText.textContent = busy() ? 'Descontando el material del inventario…'
            : rr && rr.unsure ? 'Descuento sin confirmar: no se pudo comprobar si el material se descontó. Puedes reintentar la comprobación; no se envía otra vez hasta saberlo.'
            : 'El material no se pudo descontar' + (why ? ': ' + why : '.') + ' Puedes reintentar.';
          els.retryText.className = busy() ? 'pc-hint' : 'pc-err';
          els.chgText.textContent = ch.status === 'running' ? 'Dejando lista la cuenta…' : ch.error || UNSURE_CHARGE_TEXT;
          els.chgText.className = ch.status === 'running' ? 'pc-hint' : 'pc-err';
          els.chgBtn.hidden = ch.status !== 'error'; els.chgClose.disabled = ch.status === 'running';
        }
        if (els.retryBtn) els.retryBtn.disabled = busy();
        if (els.retryClose) els.retryClose.disabled = busy();
      }
      if (els.saveBtn) els.saveBtn.hidden = locked();
    }
    // El doctor confirma algo propuesto por MILA: lo da por revisado.
    function accept(key) {
      if (key === 'bp') st.bp.proposed = false;
      if (key === 'site') { st.site.proposed = false; }
      if (key === 'anesthesia') { st.anesthesia.proposed = false; st.anesthesia.at = new Date().toISOString(); }
      if (key === 'did') st.did.proposed = false;
      if (key === 'services') st.service.proposed = false;
      if (key === 'materials') st.materials.proposed = false;
    }
    function naBtn(key, label) {
      var b = btn(label || 'No aplica', 'pc-btn pc-na', function () {
        if (locked()) return;
        var o = st[key]; o.na = !o.na;
        if (o.na && o.text !== undefined) o.text = '';
        if (key === 'materials') o.proposed = false;
        if (o.na && key === 'materials') { o.items = []; kitPurge(); if (pk && pk.refresh) pk.refresh(); }
        if (o.na && key === 'bp') { o.sys = ''; o.dia = ''; o.proposed = false; }
        changed(); draw();
        if (o.na && key === 'materials') advance('materials');
      });
      b.setAttribute('aria-pressed', 'false'); els['na_' + key] = b; return b;
    }
    function field(label, input) { var l = el('label', 'pc-field'); l.append(el('span', null, label), input); return l; }
    function textInput(tag, value, max, place, fn) {
      var i = el(tag, 'pc-input'); i.value = value; i.maxLength = max; if (place) i.placeholder = place; if (tag === 'textarea') i.rows = 2;
      i.addEventListener('input', function () { fn(i.value); changed(); }); return i;
    }

    /* ---------- Material: inventario ---------- */
    function sb() { return root.sb; }
    function call(name, args) { return Promise.resolve(sb().rpc(name, args)).then(function (r) { if (r && r.error) throw r.error; return r ? r.data : null; }); }
    function select(table, cols) { return Promise.resolve(sb().from(table).select(cols).eq('tenant_id', c.tenant)).then(function (r) { if (r && r.error) throw r.error; return (r && r.data) || []; }); }
    function branchId() {
      var a = appt(); if (a && a.branchId) return a.branchId;
      var bs = root.SmylBranchScope, v = bs && typeof bs.get === 'function' ? bs.get() : ''; return v && v !== 'all' ? v : '';
    }
    function loadLocations() { return select('smyl_inventory_locations', 'id,name,branch_id,active').then(function (rows) { return eligibleLocations(rows, branchId()); }); }
    function loadLots(location) { return call('smyl_inventory_lot_stock', { p_location_id: location }); }
    function loadStock(want) {
      return loadLocations().then(function (list) {
        if (!list.length) return { locations: [], location: '', items: [], names: {} };
        var loc = want || st.materials.location;
        if (!list.some(function (l) { return l.id === loc; })) loc = list.length === 1 ? list[0].id : '';
        if (!loc) return { locations: list, location: '', items: [], names: {} };
        return Promise.all([call('smyl_inventory_snapshot', { p_location_id: loc }), loadLots(loc), select('smyl_inventory_items', 'id,name,track_lot').catch(function () { return []; })]).then(function (r) {
          var names = {}; (r[2] || []).forEach(function (x) { if (x && x.id && x.name) names[x.id] = str(x.name); }); (r[0] || []).forEach(function (x) { if (x && x.item_id && x.item_name) names[x.item_id] = str(x.item_name); });
          return { locations: list, location: loc, items: stockItems(r[0], r[1], r[2], todayKey()), names: names };
        });
      });
    }
    function paintMaterialChips() {
      els.matChips.replaceChildren(); els.matChips.hidden = !st.materials.items.length;
      var anyKit = st.materials.items.some(function (x) { return kitQtyOf(x.item_id) > 0; });
      st.materials.items.forEach(function (it) {
        var k = Math.min(kitQtyOf(it.item_id), it.qty), tag = k > 0 ? (k >= it.qty ? 'del kit' : 'kit + a mano') : anyKit ? 'a mano' : '';
        var b = btn(materialLabel(it) + (tag ? ' · ' + tag : '') + '  ✕', 'pc-btn pc-chip pc-mat-chip', function () { if (locked()) return; setQty(it.item_id, 0); });
        b.setAttribute('aria-label', 'Quitar ' + it.name); b.disabled = locked(); els.matChips.append(b);
      });
    }
    function setQty(itemId, qty, info) {
      var items = st.materials.items, at = -1;
      items.forEach(function (x, i) { if (x.item_id === itemId) at = i; });
      var cap = at >= 0 ? items[at].cap : info ? info.cap : 0;
      qty = Math.max(0, Math.min(cap, qty));
      if (qty <= 0) { if (at >= 0) items.splice(at, 1); }
      else if (at >= 0) items[at].qty = qty;
      else items.push({ item_id: itemId, name: info.name, unit: info.unit, qty: qty, cap: info.cap, track_lot: info.track_lot, location_id: pk && pk.stock ? pk.stock.location : '' });
      if (items.length) st.materials.na = false;
      if (pk && pk.stock) st.materials.location = pk.stock.location;
      st.materials.proposed = false;   // el doctor lo tocó: ya lo revisó
      kitClamp(itemId);
      changed(); if (pk && pk.paintList) pk.paintList();
    }
    function qtyOf(itemId) { var it = st.materials.items.filter(function (x) { return x.item_id === itemId; })[0]; return it ? it.qty : 0; }
    /* ---------- Servicio y kit sugerido ---------- */
    function svcLabel(x) { return x.name || 'Servicio de la cita'; }
    function r3(n) { return Math.round(n * 1000) / 1000; }
    function inSvc(sid) { return st.service.items.some(function (x) { return x.id === sid; }); }
    function kitQtyOf(itemId) { var t = 0; Object.keys(st.service.kit).forEach(function (k) { (st.service.kit[k].c || []).forEach(function (x) { if (x.item_id === itemId) t += num(x.qty); }); }); return r3(t); }
    // Lo que los kits pusieron nunca supera lo que hay elegido: si el doctor bajó la cantidad a mano, se descuenta de los últimos kits.
    function kitClamp(itemId) {
      var it = st.materials.items.filter(function (x) { return x.item_id === itemId; })[0], over = r3(kitQtyOf(itemId) - (it ? it.qty : 0));
      if (over <= 1e-9) return;
      Object.keys(st.service.kit).reverse().forEach(function (k) {
        (st.service.kit[k].c || []).forEach(function (x) { if (x.item_id !== itemId || over <= 1e-9) return; var cut = Math.min(x.qty, over); x.qty = r3(x.qty - cut); over = r3(over - cut); });
      });
    }
    function kitPurge() { Object.keys(st.service.kit).forEach(function (k) { st.service.kit[k].c = []; }); }
    function kitReset() { st.service.kit = {}; }
    // Al quitar un servicio se resta SOLO lo que su kit puso (sin bajar de 0).
    function kitDrop(sid) {
      var rec = st.service.kit[sid]; delete st.service.kit[sid]; delete kitBusy[sid];
      ((rec && rec.c) || []).forEach(function (x) {
        var items = st.materials.items, at = -1; items.forEach(function (it, i) { if (it.item_id === x.item_id) at = i; });
        if (at < 0) return;
        items[at].qty = Math.max(0, r3(items[at].qty - num(x.qty)));
        if (items[at].qty <= 1e-9) items.splice(at, 1);
      });
    }
    function kitRows(sid) {
      return Promise.resolve(sb().from('smyl_service_materials').select('item_id,expected_quantity').eq('tenant_id', c.tenant).eq('service_id', sid)).then(function (r) { if (r && r.error) throw r.error; return (r && r.data) || []; });
    }
    // Suma el kit a la selección: tope = existencia utilizable; sin existencia no se agrega y se avisa.
    function kitAdd(sid, stock, rows) {
      var m = st.materials, contrib = [], notes = [], added = false;
      rows.forEach(function (r) {
        var want = r3(num(r.expected_quantity)); if (want <= 0) return;
        var it = stock.items.filter(function (x) { return x.item_id === r.item_id; })[0], nm = stock.names && stock.names[r.item_id] || 'un insumo del kit';
        if (!it) { notes.push('Sin existencia: ' + nm); return; }
        var cur = qtyOf(it.item_id), add = Math.min(want, Math.max(0, r3(it.cap - cur)));
        if (add < want) notes.push('Solo hay ' + fmt(it.cap) + ' de ' + it.name + ' (el kit pide ' + fmt(want) + ')');
        if (add <= 0) return;
        var have = m.items.filter(function (x) { return x.item_id === it.item_id; })[0];
        if (have) have.qty = r3(have.qty + add);
        else m.items.push({ item_id: it.item_id, name: it.name, unit: it.unit, qty: add, cap: it.cap, track_lot: it.track_lot, location_id: stock.location });
        contrib.push({ item_id: it.item_id, qty: add }); added = true;
      });
      if (added) { m.na = false; m.location = stock.location; m.proposed = true; }
      st.service.kit[sid] = { status: 'ok', c: contrib, notes: notes };
    }
    function applyKit(sid) {
      var rec = st.service.kit[sid];
      if (kitBusy[sid] || locked() || !inSvc(sid) || (rec && ['error', 'needloc', 'loading'].indexOf(rec.status) < 0)) return Promise.resolve();
      if (!canInv) { st.service.kit[sid] = { status: 'noaccess', c: [], notes: [KIT_NO_ACCESS] }; persist(); paint(); return Promise.resolve(); }
      var mine = { status: 'loading', c: [], notes: [] }; kitBusy[sid] = true; st.service.kit[sid] = mine; paint();
      return loadStock().then(function (stock) {
        if (!stock.locations.length) return { status: 'noloc', notes: ['No hay ubicaciones de inventario para esta sucursal; elige el material a mano'] };
        if (!stock.location) return { status: 'needloc', notes: ['Elige la ubicación en «Material» y se aplicará el kit'] };
        // Si la lectura de existencias salió bien, la persona tiene inventory.read: un kit vacío es «sin kit», no «sin acceso» (RLS no distingue).
        return kitRows(sid).then(function (rows) { return rows.length ? { status: 'ok', stock: stock, rows: rows } : { status: 'nokit', notes: [KIT_NONE] }; });
      }).then(null, function (e) {
        return isNoAccess(e) ? { status: 'noaccess', notes: [KIT_NO_ACCESS] } : { status: 'error', notes: ['No se pudo leer el kit: ' + friendly(e)] };
      }).then(function (r) {
        if (st.service.kit[sid] !== mine) { if (kitBusy[sid]) delete kitBusy[sid]; return; }     // se quitó el servicio, se reinició o esta vista ya no es la activa
        delete kitBusy[sid];
        if (disposed || !host.isConnected || !inSvc(sid)) { delete st.service.kit[sid]; return; }
        if (r.status === 'ok') kitAdd(sid, r.stock, r.rows); else st.service.kit[sid] = { status: r.status, c: [], notes: r.notes };
        persist(); paint(); if (pk && pk.paintList) pk.paintList();
      });
    }
    function applyKits() { return Promise.all(st.service.items.map(function (x) { return applyKit(x.id); })); }
    function addService(row) {
      var s0 = st.service; if (locked() || s0.items.length >= MAX_SERVICES || inSvc(row.id)) return;
      s0.items.push({ id: row.id, name: str(row.name) }); s0.proposed = false; changed(); applyKit(row.id);
    }
    function removeService(id) {
      if (locked()) return;
      st.service.items = st.service.items.filter(function (x) { return x.id !== id; }); st.service.proposed = false;
      kitDrop(id); changed(); if (pk && pk.refresh) pk.refresh();
    }
    // Servicio de la cita de hoy: se toma una sola vez y queda «por confirmar».
    function seedService() {
      var s0 = st.service, a = appt(); if (s0.seeded || !a) return;
      s0.seeded = true;
      if (a.serviceId && !s0.items.length) { s0.items.push({ id: a.serviceId, name: '' }); s0.proposed = true; }
      persist();
    }
    function ensureCatalog() {
      if (catalog.status !== 'idle') return;
      if (!root.sb) { catalog.status = 'error'; return; }
      catalog.status = 'loading';
      Promise.resolve(sb().from('smyl_services').select('id,name,active').eq('tenant_id', c.tenant).eq('active', true)).then(function (r) {
        if (r && r.error) throw r.error;
        catalog.rows = ((r && r.data) || []).filter(function (x) { return x && x.id && x.active !== false; }).sort(function (a, b) { return str(a.name).localeCompare(str(b.name)); });
        catalog.status = 'ok';
        st.service.items.forEach(function (x) { if (!x.name) { var f = catalog.rows.filter(function (y) { return y.id === x.id; })[0]; if (f) x.name = str(f.name); } });
      }).then(null, function (e) { catalog.status = isNoAccess(e) ? 'noaccess' : 'error'; }).then(function () { if (!disposed && host.isConnected) paint(); });
    }
    function paintServiceChips() {
      els.svcChips.replaceChildren(); els.svcChips.hidden = !st.service.items.length;
      st.service.items.forEach(function (x) {
        var b = btn(svcLabel(x) + '  ✕', 'pc-btn pc-chip pc-svc-chip', function () { removeService(x.id); });
        b.setAttribute('aria-label', 'Quitar ' + svcLabel(x)); b.disabled = locked(); els.svcChips.append(b);
      });
      els.svcNotes.replaceChildren();
      st.service.items.forEach(function (x) {
        var rec = st.service.kit[x.id]; if (!rec) return;
        var lines = rec.status === 'loading' ? ['Buscando el kit…'] : rec.notes.slice();
        if (rec.status === 'ok' && (rec.c || []).length) lines.unshift('Material del kit agregado: confírmalo en «Material»');
        lines.forEach(function (t) { var p = el('p', 'pc-hint pc-kit-note', svcLabel(x) + ': ' + t, { 'data-kit-note': rec.status }); els.svcNotes.append(p); });
        if (rec.status === 'error') els.svcNotes.append(btn('Reintentar kit', 'pc-btn pc-step-btn', function () { applyKit(x.id); }));
      });
      if (els.svcList) paintServiceList();
    }
    function paintServiceList() {
      els.svcList.replaceChildren();
      var say = function (t) { els.svcStatus.textContent = t || ''; els.svcStatus.hidden = !t; };
      if (catalog.status === 'loading' || catalog.status === 'idle') { say('Cargando servicios…'); els.svcSearch.hidden = true; return; }
      if (catalog.status !== 'ok') { say(catalog.status === 'noaccess' ? 'Sin acceso al catálogo de servicios' : 'No se pudo cargar el catálogo de servicios'); els.svcSearch.hidden = true; return; }
      els.svcSearch.hidden = false;
      // Los ya elegidos no se vuelven a ofrecer.
      var q = plain(els.svcSearch.value.trim()), rows = catalog.rows.filter(function (x) { return !inSvc(x.id) && (!q || plain(x.name).indexOf(q) >= 0); });
      if (!catalog.rows.length) { say('No hay servicios visibles: sin acceso al catálogo o catálogo vacío.'); return; }
      if (!rows.length && !q) { say('Ya elegiste todos los servicios del catálogo.'); return; }
      if (st.service.items.length >= MAX_SERVICES) { say('Máximo ' + MAX_SERVICES + ' servicios.'); return; }
      say(!rows.length ? 'Ningún servicio coincide con «' + els.svcSearch.value.trim() + '».' : rows.length > 8 ? 'Mostrando 8 de ' + rows.length + ': escribe para buscar.' : '');
      rows.slice(0, 8).forEach(function (x) {
        var b = btn(str(x.name), 'pc-btn pc-step-btn pc-svc-row', function () { addService(x); });
        b.disabled = locked(); els.svcList.append(b);
      });
    }
    function buildPicker(box) {
      pk = { stock: null, status: 'idle', query: '', refresh: null };
      var status = el('p', 'pc-hint', '', { role: 'status' }), locWrap = el('label', 'pc-field'), locSel = el('select', 'pc-input');
      locWrap.append(el('span', null, 'Ubicación del material'), locSel); locWrap.hidden = true;
      var search = el('input', 'pc-input', null, { type: 'search', placeholder: 'Buscar material por nombre', 'aria-label': 'Buscar material', autocomplete: 'off' });
      var listBox = el('div', 'pc-mlist', null, { role: 'list' }), done = btn('Listo', 'pc-btn pc-step-btn', function () { box.hidden = true; if (st.materials.proposed) { st.materials.proposed = false; changed(); } });
      box.append(status, locWrap, search, listBox, done);
      function say(text, tone) { status.textContent = text || ''; status.hidden = !text; status.className = tone === 'err' ? 'pc-err' : 'pc-hint'; }
      function paintList() {
        listBox.replaceChildren();
        if (!pk.stock || !pk.stock.location) { search.hidden = true; return; }
        search.hidden = false;
        var q = plain(search.value.trim()), all = pk.stock.items, rows = all.filter(function (it) { return !q || plain(it.name).indexOf(q) >= 0; });
        if (!all.length) { say('No hay materiales con existencia en esta ubicación.'); return; }
        say(rows.length > 8 ? 'Mostrando 8 de ' + rows.length + ': escribe para buscar.' : '');
        if (!rows.length) { say('Ningún material coincide con «' + search.value.trim() + '».'); return; }
        rows.slice(0, 8).forEach(function (it) {
          var row = el('div', 'pc-mrow', null, { role: 'listitem' }), q0 = qtyOf(it.item_id);
          var name = el('span', 'pc-mname', it.name + ' · ' + fmt(it.cap) + (it.cap === 1 ? ' disponible' : ' disponibles')), nm = el('span', 'pc-mcol');
          nm.append(name); if (it.unit) nm.append(el('small', 'pc-munit', 'Unidad: ' + it.unit));
          var minus = btn('−', 'pc-btn pc-round', function () { setQty(it.item_id, qtyOf(it.item_id) - 1, it); }), plus = btn('+', 'pc-btn pc-round', function () { setQty(it.item_id, qtyOf(it.item_id) + 1, it); });
          minus.setAttribute('aria-label', 'Menos ' + it.name); plus.setAttribute('aria-label', 'Más ' + it.name);
          minus.disabled = q0 <= 0; plus.disabled = q0 >= it.cap;
          var count = el('strong', 'pc-mqty', fmt(q0), { 'data-pc-mqty': it.item_id });
          var step = el('span', 'pc-step-count'); step.append(minus, count, plus); row.append(nm, step); listBox.append(row);
        });
      }
      pk.paintList = paintList; search.addEventListener('input', paintList);
      function load(want) {
        say('Cargando inventario…'); listBox.replaceChildren(); search.hidden = true; locWrap.hidden = true;
        return loadStock(want).then(function (stock) {
          if (disposed || !pk) return;
          pk.stock = stock; pk.status = 'ready';
          if (!stock.locations.length) { say('No hay ubicaciones de inventario para esta sucursal.'); return; }
          locWrap.hidden = stock.locations.length < 2; locSel.replaceChildren();
          if (!stock.location) locSel.append(new Option('Elige la ubicación…', ''));
          stock.locations.forEach(function (l) { locSel.append(new Option(l.name, l.id)); });
          locSel.value = stock.location;
          if (!stock.location) { say('Elige de qué ubicación sale el material.'); return; }
          if (st.materials.location && st.materials.location !== stock.location) { st.materials.items = []; changed(); }
          st.materials.location = stock.location; paintList();
        }).catch(function (e) {
          if (disposed || !pk) return;
          pk.status = 'error'; listBox.replaceChildren(); search.hidden = true;
          if (isNoAccess(e)) { say(NO_ACCESS_TEXT, 'err'); return; }
          say('No se pudo cargar el inventario: ' + friendly(e), 'err'); listBox.append(btn('Reintentar', 'pc-btn pc-step-btn', function () { load(); }));
        });
      }
      locSel.addEventListener('change', function () {
        if (!locSel.value) return;
        if (st.materials.items.length) { st.materials.items = []; changed(); }
        kitReset();
        load(locSel.value).then(function () { applyKits(); });
      });
      pk.refresh = function () { if (pk.paintList) pk.paintList(); };
      pk.load = load;
    }

    /* El descuento ocurre SOLO tras guardar la nota. Id y clave fijos por intento: reintentar no duplica. */
    // 'found' | 'none' | 'unknown' (la consulta falló: no se puede afirmar ni una cosa ni la otra).
    function statusFound(key) { return call('smyl_inventory_operation_status', { p_idempotency_key: key }).then(function (r) { return r && r.found ? 'found' : 'none'; }, function () { return 'unknown'; }); }
    function unconfirmed() { var e = new Error('No se pudo confirmar el descuento: la comprobación falló.'); e.unconfirmed = true; return e; }
    function consume(existed) {
      var m = st.materials, a = appt(), op = m.op;
      // Reintento: si el movimiento ya existe con esta clave (respuesta perdida, otra vista), termina como éxito antes de recalcular nada.
      return (existed ? statusFound(op.key) : Promise.resolve('none')).then(function (found) {
        if (found === 'found') return op.id;
        if (found === 'unknown') throw unconfirmed();   // sin saber si ya existe, no se recalcula ni se vuelve a enviar
        return loadLots(m.location).then(function (lots) {
          var plan = planConsumption(m.items, lots, todayKey());
          if (plan.error) throw new Error(plan.error);
          return call('smyl_post_inventory_movement', { p_id: op.id, p_idempotency_key: op.key, p_movement_type: 'consumption', p_source_location_id: m.location, p_destination_location_id: null,
            p_patient_id: c.patient || null, p_appointment_id: a ? a.id : null, p_professional_id: null, p_reason: MOVEMENT_REASON, p_lines: plan.lines, p_occurred_at: op.at })
            .catch(function (err) {
              // Si la respuesta se perdió, el movimiento pudo registrarse: se consulta por su clave antes de dar error.
              var code = err && (err.code || err.status), ambiguous = !code || /timeout|network|fetch|conexi|tiempo|abort/i.test(str(err && err.message));
              if (!ambiguous) throw err;
              return statusFound(op.key).then(function (ok) { if (ok === 'found') return op.id; if (ok === 'unknown') throw unconfirmed(); throw err; });
            });
        });
      });
    }
    // Se suscribe al resultado del descuento de esta clave (en curso, terminado o fallido) para pintarlo.
    self.settle = function (r) { if (r.status === 'done') matDone('done'); else { consumeError = r.error; if (host.isConnected) paint(); } };
    function watch() {
      watchCharge();
      var m = st.materials, op = m.op; if (!m.noteSaved || !op || m.result) return;
      var r = runs[op.key];
      if (!r) { statusFound(op.key).then(function (found) { if (found === 'found' && !runs[op.key] && st.materials.op === op && !st.materials.result) matDone('done'); }); return; }
      if (r.status === 'running') { r.members = r.members.filter(function (mem) { return mem.host.isConnected; }); if (r.members.indexOf(self) < 0) r.members.push(self); }
      else if (r.status === 'done') matDone('done');
      else consumeError = r.error;
    }
    self.adopt = function (other) { st = other; watch(); if (host.isConnected) draw(); };
    function runConsume() {
      var m = st.materials, existed = !!m.op;
      if (!m.op) { m.op = { id: uuid(), key: uuid(), at: new Date().toISOString() }; persist(); }
      var key = m.op.key, r = runs[key];
      if (r && r.status === 'running') { watch(); paint(); return r.promise; }
      r = runs[key] = { status: 'running', error: '', members: [], promise: null }; m.op.status = 'running'; consumeError = '';
      // Otros montajes de la misma ficha (la tarjeta se vuelve a montar al refrescar las notas) comparten este estado y este resultado.
      live = live.filter(function (p) { return p.host.isConnected || p === self; });
      live.forEach(function (p) { if (p !== self && p.patient === c.patient && p.adopt) p.adopt(st); });
      watch(); paint();
      var end = function (status, error, unsure) { r.status = status; r.error = error || ''; r.unsure = !!unsure; m.op.status = status; var ms = r.members; r.members = []; ms.forEach(function (mem) { mem.settle(r); }); };
      r.promise = Promise.resolve().then(function () { return consume(existed); }).then(function () { end('done'); }, function (e) { end('error', e && e.unconfirmed ? e.message : friendly(e), !!(e && e.unconfirmed)); });
      return r.promise;
    }
    /* ---------- Cuenta por cobrar: solo después de guardar la nota, independiente del descuento ---------- */
    function applyChargePatch(patch) {
      Object.assign(st.charge, patch); persist();
      if (patch.status !== 'error' && typeof c.onCharged === 'function') { try { c.onCharged(); } catch (e) { /* el refresco es opcional */ } }
      tryFinish();
    }
    self.settleCharge = function (r) { applyChargePatch(r.patch); };
    function watchCharge() {
      var ch = st.charge; if (ch.status !== 'running') return;
      var r = charges[ch.key];
      if (r && r.status === 'running') { r.members = r.members.filter(function (mem) { return mem.host.isConnected; }); if (r.members.indexOf(self) < 0) r.members.push(self); }
      else if (r && r.status === 'ended') applyChargePatch(r.patch);
      else { ch.status = 'error'; ch.error = UNSURE_CHARGE_TEXT; persist(); }   // sin rastro de la llamada: reintentar es seguro (el servidor no duplica)
    }
    function chargeSkip(msg) { st.charge.status = 'skip'; st.charge.msg = msg; persist(); tryFinish(); return Promise.resolve(); }
    function runCharge() {
      var ch = st.charge, key = ch.key, r = charges[key];
      if (r && r.status === 'running') { ch.status = 'running'; watchCharge(); paint(); return r.promise; }
      ch.status = 'running'; ch.error = ''; persist();
      r = charges[key] = { status: 'running', members: [], promise: null, patch: null };
      live = live.filter(function (p) { return p.host.isConnected || p === self; });
      live.forEach(function (p) { if (p !== self && p.patient === c.patient && p.adopt) p.adopt(st); });
      r.members.push(self); paint();
      var end = function (patch) { r.status = 'ended'; r.patch = patch; var ms = r.members; r.members = []; ms.forEach(function (mem) { mem.settleCharge(r); }); };
      var args = { p_appointment_id: ch.appt, p_service_ids: ch.ids.slice(), p_idempotency_key: key };
      r.promise = Promise.resolve().then(function () { return call('smyl_post_consulta_charges', args); }).then(function (data) {
        var out = chargeOutcome(data); end(out || { status: 'error', error: UNSURE_CHARGE_TEXT });
      }, function (e) { var f = chargeFailure(e); end({ status: f.status, error: f.error }); });
      return r.promise;
    }
    function startCharge() {
      var ch = st.charge;
      if (chargeSettled()) { tryFinish(); return Promise.resolve(); }
      if (ch.status === 'running') { watchCharge(); return Promise.resolve(); }
      if (!ch.key) {
        // La cita se fijó al pulsar «Revisar y guardar» (la misma que usa la nota); sin eso, la de ahora.
        var a = ch.apptFixed ? (ch.appt ? { id: ch.appt, status: ch.apptStatus } : null) : appt(), ids = st.service.items.map(function (x) { return x.id; });
        if (st.service.proposed && ids.length) return chargeSkip(NO_CONFIRMED_SERVICE_TEXT);
        if (!a || CHARGE_STATES.indexOf(a.status) < 0) return chargeSkip(NO_APPT_TEXT);
        if (!ids.length) return chargeSkip(NO_SERVICE_TEXT);
        ch.key = uuid(); ch.appt = a.id; ch.ids = ids; ch.names = {}; st.service.items.forEach(function (x) { ch.names[x.id] = svcLabel(x); }); persist();
      }
      return runCharge();
    }
    function startMaterial() {
      var m = st.materials, a = appt();
      if (m.result) return Promise.resolve();
      if (canInv && m.items.length) return runConsume();
      if (canInv && m.na && a) {
        return call('smyl_declare_no_material', { p_appointment_id: a.id, p_note: 'Declarado desde el protocolo de la consulta' }).then(function () { matDone('na'); }, function () { matDone('na-fail'); });
      }
      matDone('none'); return Promise.resolve();
    }
    // La nota ya se guardó (SmylProcedureSafety lo avisa con onSaved). El descuento y la cuenta son dos pistas independientes: si una falla la otra sigue.
    function afterSaved() {
      st.materials.noteSaved = true; persist(); if (host.isConnected) paint();
      return Promise.all([startMaterial(), startCharge()]).then(function () {});
    }

    /* ---------- Cuerpos de cada paso ---------- */
    function body(key) {
      var w = el('div', 'pc-body');
      if (['bp', 'site', 'anesthesia', 'did', 'services', 'materials'].indexOf(key) >= 0) {
        var acc = btn(key === 'services' ? 'Confirmar servicio' : key === 'materials' ? 'Confirmar el material del kit' : 'Confirmar lo que propuso MILA', 'pc-btn pc-step-btn pc-accept', function () { accept(key); changed(); if (key === 'services' || key === 'materials') advance(key); }); acc.hidden = true; els['acc_' + key] = acc; w.append(acc);
      }
      if (key === 'services') {
        els.svcChips = el('div', 'pc-chips pc-svc-chips'); els.svcChips.hidden = true; els.svcNotes = el('div', 'pc-svc-notes', null, { 'aria-live': 'polite' });
        var sp = el('div', 'pc-svc-picker'); sp.hidden = true;
        els.svcStatus = el('p', 'pc-hint', '', { role: 'status' }); els.svcStatus.hidden = true;
        els.svcSearch = el('input', 'pc-input', null, { type: 'text', placeholder: 'Buscar servicio por nombre', 'aria-label': 'Buscar servicio', autocomplete: 'off' });
        els.svcList = el('div', 'pc-mlist pc-svc-list', null, { role: 'list' });
        els.svcSearch.addEventListener('input', paintServiceList);
        sp.append(els.svcStatus, els.svcSearch, els.svcList, btn('Listo', 'pc-btn pc-step-btn', function () { sp.hidden = true; addSvc.setAttribute('aria-expanded', 'false'); }));
        var addSvc = btn('+ Servicio', 'pc-btn pc-step-btn pc-add-svc', function () {
          if (locked()) return; sp.hidden = !sp.hidden; addSvc.setAttribute('aria-expanded', String(!sp.hidden)); ensureCatalog(); paintServiceList();
        });
        addSvc.setAttribute('aria-expanded', 'false');
        w.append(els.svcChips, els.svcNotes, addSvc, sp);
      } else if (key === 'allergies') {
        w.append(btn('Ya revisé las alergias', 'pc-btn pc-step-btn', function () { st.allergies.done = !st.allergies.done; changed(); if (st.allergies.done) advance('allergies'); }));
      } else if (key === 'bp') {
        var sys = el('input', 'pc-input pc-num', null, { type: 'number', inputmode: 'numeric', min: '50', max: '260', 'aria-label': 'Sistólica' }), dia = el('input', 'pc-input pc-num', null, { type: 'number', inputmode: 'numeric', min: '30', max: '160', 'aria-label': 'Diastólica' });
        sys.value = st.bp.sys; dia.value = st.bp.dia;
        var on = function () { st.bp.sys = sys.value; st.bp.dia = dia.value; st.bp.na = false; st.bp.proposed = false; changed(); };
        sys.addEventListener('input', on); dia.addEventListener('input', on);
        var pair = el('div', 'pc-pair'); pair.append(sys, el('span', null, '/'), dia, naBtn(key)); w.append(pair);
        els.bpErr = el('p', 'pc-err', '', { role: 'alert' }); els.bpErr.hidden = true; w.append(els.bpErr);
      } else if (key === 'site') {
        var t, conf;
        els.teeth = el('div', 'pc-teeth', null, { 'aria-label': 'Piezas elegidas' }); els.teeth.hidden = true;
        var mapHost = el('div', 'pc-map'); mapHost.hidden = true;
        var mapBtn = btn('Elegir en odontograma', 'pc-btn pc-step-btn pc-map-btn', function () {
          mapHost.hidden = !mapHost.hidden; mapBtn.setAttribute('aria-expanded', String(!mapHost.hidden)); if (!mapHost.hidden) drawMap();
        });
        mapBtn.setAttribute('aria-expanded', 'false');
        if (!root.SmylToothMap || !PS) mapBtn.hidden = true;
        var drawMap = function () {
          if (!root.SmylToothMap || !PS) return;
          var sel = PS.parseTeeth(st.site.tooth), hasPrimary = sel.some(function (x) { return /^[5-8]/.test(x); }), hasPerm = sel.some(function (x) { return /^[1-4]/.test(x); });
          // Sin una dentición registrada para el paciente se muestra la permanente; una pieza temporal ya elegida nunca se oculta.
          var mode = hasPrimary ? (hasPerm ? 'mixed' : 'primary') : 'permanent', set = {}; sel.forEach(function (x) { set[x] = 1; });
          root.SmylToothMap.render(mapHost, { dentition: mode, state: function (id) { return { selected: !!set[id], className: set[id] ? 'pc-tooth-on' : '', label: set[id] ? 'Elegida' : 'Sin elegir' }; },
            onSelect: function (id) {
              st.site.tooth = PS.toggleTooth(st.site.tooth, id); st.site.confirmed = false; st.site.at = null; st.site.proposed = false;
              t.value = st.site.tooth; conf.setAttribute('aria-pressed', 'false'); changed(); drawMap();
            } });
        };
        t = textInput('input', st.site.tooth, 60, 'Ej. 36, o 16, 17', function (v) { st.site.tooth = v; st.site.confirmed = false; st.site.at = null; st.site.proposed = false; conf.setAttribute('aria-pressed', 'false'); if (!mapHost.hidden) drawMap(); });
        els.siteErr = el('p', 'pc-err', '', { role: 'alert' }); els.siteErr.hidden = true;
        conf = btn('Confirmado con el paciente', 'pc-btn pc-step-btn', function () {
          if (!siteOk(st)) { changed(); return; }
          st.site.confirmed = !st.site.confirmed; st.site.at = st.site.confirmed ? new Date().toISOString() : null; st.site.proposed = false;
          conf.setAttribute('aria-pressed', String(st.site.confirmed)); changed(); if (st.site.confirmed) advance('site');
        });
        conf.setAttribute('aria-pressed', String(!!st.site.confirmed));
        var bar = el('div', 'pc-actions'); bar.append(mapBtn, conf);
        w.append(els.teeth, bar, mapHost, field('Pieza o zona (también puedes escribirla)', t), els.siteErr);
      } else if (key === 'anesthesia') {
        var chips = el('div', 'pc-chips', null, { role: 'group', 'aria-label': 'Anestésico' }), a = st.anesthesia;
        (PS ? PS.ANESTHETICS : []).forEach(function (x) {
          var b = btn(x.short, 'pc-btn pc-chip', function () { a.agent = x.id; a.none = false; a.proposed = false; a.at = new Date().toISOString(); if (!a.carts) a.carts = 1; changed(); draw(); });
          b.setAttribute('aria-pressed', String(a.agent === x.id)); chips.append(b);
        });
        var nb = btn('Sin anestesia', 'pc-btn pc-chip', function () { a.none = !a.none; a.agent = ''; a.carts = null; a.proposed = false; a.at = a.none ? new Date().toISOString() : null; changed(); draw(); if (a.none) advance('anesthesia'); });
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
        els.matChips = el('div', 'pc-chips pc-mat-chips'); els.matChips.hidden = true;
        var other = field(canInv ? 'Otros materiales (nota, no descuenta)' : 'Materiales', textInput('input', st.materials.text, 300, 'Ej. resina A2, ionómero', function (v) { st.materials.text = v; st.materials.na = false; }));
        var acts = el('div', 'pc-actions');
        if (canInv) {
          var picker = el('div', 'pc-picker'); picker.hidden = true;
          var add = btn('+ Material', 'pc-btn pc-step-btn pc-add-mat', function () {
            if (locked()) return;
            picker.hidden = !picker.hidden; add.setAttribute('aria-expanded', String(!picker.hidden));
            if (!picker.hidden) { if (!picker.firstChild) buildPicker(picker); pk.load(); }
          });
          add.setAttribute('aria-expanded', 'false'); acts.append(add, naBtn('materials', 'Sin material'));
          w.append(els.matChips, acts, picker, other);
        } else {
          w.append(el('p', 'pc-hint pc-noacc', NO_ACCESS_TEXT), other, el('div', 'pc-actions')); w.lastChild.append(naBtn('materials', 'Sin material'));
        }
      } else if (key === 'instructions') {
        var ta = textInput('textarea', st.instructions.text, 600, 'Ej. No comer por 2 horas.', function (v) { st.instructions.text = v; st.instructions.na = false; });
        w.append(field('Indicaciones', ta), naBtn(key));
      } else if (key === 'next') {
        var ab = el('div', 'pc-actions'); ab.append(btn('Agendar', 'pc-btn pc-step-btn', function () { if (typeof c.onSchedule === 'function') c.onSchedule(); paint(); setTimeout(function () { if (host.isConnected) paint(); }, 1500); }), naBtn(key));
        w.append(ab);
      }
      return w;
    }
    function rowFor(step) {
      var row = el('div', 'pc-row'); row.dataset.step = step.key; els['row_' + step.key] = row;
      var top = el('div', 'pc-top');
      var box = el('button', 'pc-box', '', { type: 'button', 'aria-label': 'Confirmar: ' + step.title }); els['box_' + step.key] = box;
      box.addEventListener('click', function () {
        if (step.key === 'allergies') { st.allergies.done = !st.allergies.done; changed(); if (st.allergies.done) advance('allergies'); return; }
        if (stepStatus(st, step.key) === 'proposed') { accept(step.key); changed(); return; }
        openKey = openKey === step.key ? '' : step.key; paint();
      });
      var hb = el('button', 'pc-hbtn', null, { type: 'button', 'aria-expanded': 'false' }); els['head_' + step.key] = hb;
      els['dat_' + step.key] = el('small', 'pc-dat', '');
      hb.append(el('strong', null, step.title), els['dat_' + step.key], el('span', 'pc-chev', '›', { 'aria-hidden': 'true' }));
      hb.addEventListener('click', function () { openKey = openKey === step.key ? '' : step.key; paint(); });
      top.append(box, hb); row.append(top, body(step.key)); return row;
    }

    function draw() {
      els = {};
      if (openKey === undefined) openKey = mainTodo();
      var wrap = el('section', 'pc-wrap', null, { 'aria-label': 'Protocolo de hoy' });
      var head = el('div', 'pc-head'), tt = el('div', 'pc-title');
      tt.append(el('h3', null, 'Protocolo de hoy'));
      els.count = el('p', 'pc-count'); tt.append(els.count);
      head.append(tt, btn('Hablar con MILA', 'pc-btn pc-mila-btn', function () { startRec(); }));
      els.milaBtn = head.lastChild;
      els.barBox = el('div', 'pc-bar', null, { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(progress(st).total), 'aria-label': 'Avance del protocolo' });
      els.bar = el('span'); els.barBox.append(els.bar);
      els.msg = el('p', 'pc-msg', '', { role: 'status' }); els.msg.hidden = true;
      els.details = el('ul', 'pc-details'); els.details.hidden = true;
      panel = el('div', 'pc-mila', null, { 'aria-live': 'polite' }); panel.hidden = true; els.panel = panel;
      wrap.append(head, els.barBox, els.msg, els.details, panel);
      var list = el('div', 'pc-list');
      STEPS.filter(function (s) { return s.main; }).forEach(function (s) { list.append(rowFor(s)); });
      var optional = STEPS.filter(function (s) { return !s.main && !s.action; });
      // Si MILA propuso algo de «Más», se muestra abierto para que no pase sin revisar.
      if (optional.some(function (s) { return stepStatus(st, s.key) === 'proposed'; })) moreOpen = true;
      els.moreBtn = btn('Más: presión, indicaciones, próxima cita', 'pc-btn pc-more-btn', function () { moreOpen = !moreOpen; paint(); });
      els.more = el('div', 'pc-more'); optional.forEach(function (s) { els.more.append(rowFor(s)); });
      list.append(els.moreBtn, els.more);
      wrap.append(list);
      // Descuento pendiente tras guardar la nota: nunca se vuelve a guardar la nota, solo se reintenta el material.
      els.retry = el('div', 'pc-retry', null, { role: 'alert' }); els.retryHead = el('p', 'pc-hint'); els.retryText = el('p', 'pc-err'); els.matBox = el('div', 'pc-retry-box'); els.chgBox = el('div', 'pc-retry-box'); els.chgText = el('p', 'pc-err');
      els.retryBtn = btn('Reintentar descuento', 'pc-btn pc-primary', function () { runConsume(); });
      els.retryClose = btn('Cerrar sin descontar', 'pc-btn', function () {
        if (busy()) return; var op = st.materials.op;
        if (!op) { matDone('off'); return; }
        // Antes de decir que no se descontó, se comprueba que de verdad no exista el movimiento.
        els.retryClose.disabled = true; statusFound(op.key).then(function (found) {
          if (found === 'unknown') { els.retryClose.disabled = false; matDone('unsure'); return; }
          matDone(found === 'found' ? 'done' : 'off');
        });
      });
      els.chgBtn = btn('Reintentar cuenta', 'pc-btn pc-primary', function () { runCharge(); }); els.chgBtn.setAttribute('data-pc-retry-charge', '');
      var ra = el('div', 'pc-actions'); ra.append(els.retryBtn, els.retryClose); els.matBox.append(els.retryText, ra);
      els.chgClose = btn('Cerrar sin la cuenta', 'pc-btn', function () {
        if (st.charge.status === 'running') return;
        st.charge.status = 'final'; st.charge.error = CLOSED_CHARGE_TEXT; persist(); tryFinish();
      });
      var ca = el('div', 'pc-actions'); ca.append(els.chgBtn, els.chgClose);
      els.chgBox.append(els.chgText, ca); els.retry.append(els.retryHead, els.matBox, els.chgBox); els.retry.hidden = true;
      var go = btn('Revisar y guardar', 'pc-btn pc-primary pc-save', function () {
        if (typeof c.openProcedure !== 'function' || locked()) return;
        // El servicio de la cita se cobra: el doctor lo confirma antes (o lo cambia).
        if (st.service.proposed && st.service.items.length) { openKey = 'services'; st.message = 'Confirma el servicio de la cita (toca «Confirmar servicio» o cámbialo) antes de guardar: con él se deja la cuenta.'; paint(); return; }
        // El material del kit se descuenta del inventario al guardar: el doctor lo confirma antes (o lo edita).
        if (st.materials.proposed && st.materials.items.length) { openKey = 'materials'; st.message = 'Confirma el material del kit (toca «Confirmar» o edítalo) antes de guardar: se descuenta del inventario.'; paint(); return; }
        var fixed = appt(); st.charge.apptFixed = true; st.charge.appt = fixed ? fixed.id : ''; st.charge.apptStatus = fixed ? fixed.status || '' : ''; persist();
        c.openProcedure(prefill(st), function () { afterSaved(); });
      });
      if (typeof c.openProcedure !== 'function') go.disabled = true;
      els.saveBtn = go; wrap.append(els.retry, go);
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
      var firstProposed = STEPS.filter(function (x) { return x.main && stepStatus(st, x.key) === 'proposed'; })[0]; if (firstProposed) openKey = firstProposed.key;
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

    seedService();
    draw();
    watch();
    applyKits();
    if (st.service.items.some(function (x) { return !x.name; })) ensureCatalog();
    return { receive: receive, state: function () { return st; }, afterSaved: afterSaved, dispose: function () { disposed = true; stopTracks(); rec = null; live = live.filter(function (p) { return p !== self; }); } };
  }

  return { STEPS: STEPS, parseDictation: parseDictation, progress: progress, applyDictation: applyDictation, prefill: prefill, stepStatus: stepStatus, blank: blank, mount: mount,
    chargeFailure: chargeFailure, chargeOutcome: chargeOutcome, chargeSummary: chargeSummary, CHARGE_STATES: CHARGE_STATES,
    todayKey: todayKey, usableLots: usableLots, stockItems: stockItems, planConsumption: planConsumption, eligibleLocations: eligibleLocations, materialSummary: materialSummary, NO_ACCESS_TEXT: NO_ACCESS_TEXT };
});
