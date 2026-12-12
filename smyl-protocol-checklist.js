/* SMYL · Consulta por procedimiento: «La nota se llena tocando».
 * La nota ya viene escrita según el procedimiento (limpieza, resina, extracción, endodoncia u otro) y el doctor toca sus espacios para
 * elegir: la plantilla (la oración con espacios) vive en smyl-consulta-plantillas.js, propuesta pendiente del responsable clínico. El texto que
 * se guarda es el que se lee en la nota (sin los espacios opcionales que quedaron vacíos) más las líneas «Servicios/Materiales/Indicaciones» de «Después»; no hay vista previa aparte.
 * Etapas: «Antes» (servicio, material y seguridad: una casilla confirma paciente, sitio y alergias; consentimiento, presión y peso solo si la
 * regla lo pide), «Durante» (la nota) y «Después» (cuenta y próxima cita). Si la pieza cambia después de confirmarla, se vuelve a pedir.
 * «Firmar nota» abre una confirmación en la misma tarjeta (resumen y, si hay algo que propuso MILA sin revisar, una casilla), guarda con SmylProcedureSafety.saveProcedureNote (sin ventana), la firma con la misma ruta que la ficha (reautenticar +
 * smyl_sign_clinical_note) y después corre el motor de siempre. «Guardar borrador» guarda sin firmar. Si firmar falla o se cancela, la nota
 * queda guardada como borrador y el material y la cuenta siguen su curso. El servidor valida todo y una nota firmada es inmutable.
 * Servicio: viene el de la cita de hoy (se puede cambiar o agregar otro). Al elegirlo, el Material se llena con el kit sugerido del
 * inventario (editable; queda «por confirmar» hasta que el doctor lo confirme). Al guardar la nota, además del descuento, se deja la
 * cuenta por cobrar con smyl_post_consulta_charges (clave idempotente fija; el servidor no duplica). Cada pista es independiente.
 * Pieza: se elige en el odontograma (SmylToothMap). Material: se elige del inventario real de la sucursal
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

  var MAX_DID = 1000, MAX_NOTE = 4000, MAX_SECONDS = 110, MAX_SERVICES = 10;
  var BOCA = 'Boca completa';
  var CHARGE_STATES = ['arrived', 'in_progress', 'completed'];
  var SERVICE_STATUS_TEXT = { created: 'Cuenta lista', exists: 'Ya tenía cargo', covered: 'Cubierto por el presupuesto', no_charge: 'Cita sin costo', no_price: 'Falta precio en el catálogo: regístralo en Cobros' };
  var NO_APPT_TEXT = 'Sin cita de hoy: se cobra desde Cobros';
  var NO_SERVICE_TEXT = 'Sin servicio: se cobra desde Cobros';
  var CONFIRM_SERVICE_ACCOUNT_TEXT = 'Confirma el servicio para dejar la cuenta';
  var NO_STOCK_LOCATION_TEXT = 'Sin inventario en esta sucursal: anótalo a mano';
  var NOT_ACTIVE_TEXT = 'La cuenta automática aún no está activa; regístrala en Cobros';
  var NO_ACCESS_CHARGE_TEXT = 'Sin acceso para dejar la cuenta';
  var UNSURE_CHARGE_TEXT = 'No se pudo confirmar la cuenta: reintentar';
  var MANUAL_TEXT = 'La cita ya tenía cargos capturados en Cobros: revisa que no se repita';
  var CLOSED_CHARGE_TEXT = 'No se pudo confirmar la cuenta: revisa Cobros antes de registrarla a mano';
  var NO_CONFIRMED_SERVICE_TEXT = 'Servicio sin confirmar: la cuenta se registra en Cobros';
  var KIT_NO_ACCESS = 'Sin acceso al kit; elige el material a mano';
  var DATUM_BY_ORIGIN = { kit: 'Del kit, por confirmar: ', history: 'Sugerido, por confirmar: ', sug: 'Sugerido, por confirmar: ', ai: 'Sugerido por IA, por confirmar: ' };
  var CHIP_BY_ORIGIN = { kit: 'del kit', history: 'sugerido', sug: 'sugerido', ai: 'IA' };
  var AI_NONE = 'La IA no encontró material de tu inventario para este servicio.';
  var AI_ERRORS = { credits: 'Sin créditos de IA: recarga en Mi cuenta.', forbidden: 'Tu rol no puede pedir sugerencias de material.', no_inventory: 'No hay insumos con existencia en esta ubicación.', quota: 'Llegaste al límite de sugerencias de IA por ahora. Intenta más tarde.' };
  var AI_FAIL = 'No se pudo obtener la sugerencia. Intenta de nuevo.';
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
  function plantillas() {
    if (root && root.SmylConsultaPlantillas) return root.SmylConsultaPlantillas;
    if (typeof module === 'object' && typeof require === 'function') { try { return require('./smyl-consulta-plantillas.js'); } catch (e) { return null; } }
    return null;
  }
  function str(v) { return String(v == null ? '' : v); }
  function plain(text) { return str(text).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
  // «34 años» a partir de «AAAA-MM-DD» (vacío si no hay fecha válida).
  function ageText(birth) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(str(birth)); if (!m) return '';
    var t = new Date(), y = t.getFullYear() - Number(m[1]);
    if (t.getMonth() + 1 < Number(m[2]) || (t.getMonth() + 1 === Number(m[2]) && t.getDate() < Number(m[3]))) y--;
    return y >= 0 && y < 130 ? y + (y === 1 ? ' año' : ' años') : '';
  }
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
      anesthesia: { agent: '', carts: null, none: false, at: null, proposed: false, technique: '', from: '' },
      // text: nota que se manda al registro (si hay procedimiento, sale de `proc`; ver syncDid); proposed: MILA dictó algo.
      did: { text: '', proposed: false },
      // Procedimiento: id (limpieza|resina|extraccion|endodoncia|otro), auto = elegido por el nombre del servicio, values = lo tocado
      // en la plantilla (incluye `observaciones` = el comentario), surfaces = caras de resina, scope = zona de una limpieza,
      // anes/comment = el doctor agregó el renglón de anestesia o el comentario (limpieza). note/noteEdited: de versiones anteriores (ya no se usan).
      proc: { id: '', auto: true, values: {}, surfaces: [], scope: BOCA, note: '', noteEdited: false, anes: false, comment: false, defaultsFrom: '', defaults: {}, defaultsOk: false },
      // defaultsOk: el doctor confirmó al firmar lo prellenado (deja de marcarse «por revisar»). defaultsFrom: servicio cuyos valores «de siempre» ya se aplicaron (una vez por servicio); defaults: { clave: valor } lo que se aplicó (para quitarlo si el doctor no lo tocó y cambia el formato).
      // La nota guardada por esta tarjeta (id fijo desde el primer intento: un reintento actualiza, nunca duplica) y lo que pide la firma.
      note: { id: '', revision: null, signed: false, signError: '', draftAt: '' },
      sign: { consentId: '', weight: '' },
      // items: lo elegido del inventario; text: «otros materiales» (nota); na: «Sin material»; noteSaved/op: descuento pendiente tras guardar la nota.
      // proposed: el kit puso material y falta que el doctor lo confirme; result: cómo terminó el descuento ('' = pendiente).
      materials: { text: '', na: false, items: [], location: '', noteSaved: false, op: null, proposed: false, result: '' },
      instructions: { text: '', na: false },
      next: { na: false, has: false },
      // Parte del plan de tratamiento ligada a la cita: solo la ejecución y si ya quedó ligada (la nota se guarda una vez con ella); off = el doctor desmarcó la casilla.
      plan: { executionId: '', linked: false, off: false },
      // Registro de la consulta (todo opcional, no bloquea la firma): horas HH:MM, quién asistió e instrumental estéril (ciclo o paquete).
      reg: { start: '', startAuto: false, end: '', endAuto: false, assistant: '', sterile: false, cycle: '' },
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
    if (!b.proc.values || typeof b.proc.values !== 'object' || Array.isArray(b.proc.values)) b.proc.values = {};
    if (!Array.isArray(b.proc.surfaces)) b.proc.surfaces = [];
    b.proc.defaultsFrom = str(b.proc.defaultsFrom); b.proc.defaultsOk = b.proc.defaultsOk === true; if (!b.proc.defaults || typeof b.proc.defaults !== 'object' || Array.isArray(b.proc.defaults)) b.proc.defaults = {};
    b.proc.scope = str(b.proc.scope) || BOCA; b.proc.note = str(b.proc.note); b.proc.id = str(b.proc.id);
    // Estado guardado antes de las plantillas (o escrito a mano): el texto de «Qué se hizo» pasa a «Otro» sin perder nada.
    var T0 = plantillas();
    if (T0 && !b.proc.id && b.did.text.trim()) { b.proc.id = 'otro'; b.proc.auto = false; b.proc.values.que = b.did.text.trim().slice(0, MAX_DID); }
    b.plan.executionId = str(b.plan.executionId); b.plan.linked = b.plan.linked === true; b.plan.off = b.plan.off === true;
    b.anesthesia.from = b.anesthesia.proposed === true ? str(b.anesthesia.from) : '';
    b.reg.start = str(b.reg.start).slice(0, 5); b.reg.end = str(b.reg.end).slice(0, 5); b.reg.assistant = str(b.reg.assistant).slice(0, 60); b.reg.sterile = b.reg.sterile === true; b.reg.startAuto = b.reg.startAuto === true && !!b.reg.start; b.reg.endAuto = b.reg.endAuto === true && !!b.reg.end; b.reg.cycle = str(b.reg.cycle).slice(0, 40);
    if (!Array.isArray(b.charge.ids)) b.charge.ids = [];
    if (!Array.isArray(b.charge.items)) b.charge.items = [];
    if (!b.charge.names || typeof b.charge.names !== 'object') b.charge.names = {};
    syncDid(b);
    return b;
  }

  /* ---------- Procedimiento y nota ---------- */
  function procDef(st) { var T = plantillas(); return T && st.proc && st.proc.id ? T.PROCEDURES[st.proc.id] || null : null; }
  function anesthesiaLabel(st) {
    var a = st.anesthesia, PS = safety();
    if (a.none) return 'Sin anestesia';
    var ag = PS && a.agent ? PS.ANESTHETICS.filter(function (x) { return x.id === a.agent; })[0] : null;
    return a.agent ? (ag ? ag.short : a.agent) + (a.carts >= 1 ? ', ' + a.carts + (a.carts === 1 ? ' cartucho' : ' cartuchos') : '') : '';
  }
  function safetyTeeth(text) { var PS = safety(); return PS ? PS.parseTeeth(text) : []; }
  function pd0Scope(st) { var d = procDef(st); return !!(d && d.site === 'scope'); }
  function hasAnesData(st) { var a = st.anesthesia; return !!(a.agent || a.none || a.carts || a.proposed); }
  /* Lo que la plantilla necesita saber del estado para escribir la oración. */
  function noteModel(st) {
    var tooth = str(st.site.tooth).trim(), teeth = safetyTeeth(tooth), a = st.anesthesia, PS = safety();
    var ag = PS && a.agent ? PS.ANESTHETICS.filter(function (x) { return x.id === a.agent; })[0] : null, pd = procDef(st);
    return { values: st.proc.values, teeth: teeth, area: teeth.length ? '' : tooth, surfaces: st.proc.surfaces, comment: st.proc.values.observaciones,
      anesthesia: { agent: a.agent, label: ag ? ag.short : a.agent, none: !!a.none, carts: a.carts, technique: a.technique },
      anesShown: !!(pd && (pd.anesthesia === 'expected' || st.proc.anes || hasAnesData(st))), commentShown: !!(st.proc.comment || str(st.proc.values.observaciones).trim()) };
  }
  /* El texto de la nota: lo mismo que se lee en pantalla ([] vacío si todavía no se llenó nada: no se inventa un encabezado solo). */
  function noteText(st) {
    var T = plantillas(), p = procDef(st); if (!T || !p) return '';
    var v = st.proc.values;
    var tooth = str(st.site.tooth).trim(), site = pd0Scope(st) ? !!tooth && tooth !== BOCA : !!tooth;
    if (!T.hasContent(p.id, v, v.observaciones) && !hasAnesData(st) && !site) return '';
    return T.sentenceText(p.id, noteModel(st));
  }
  // Frase de registro: «Registro: inicio 10:32, fin 11:05. Asistió: Ana López. Instrumental estéril (ciclo 12).» Vacía si no hay nada.
  function regText(st) {
    var r = st.reg || {}, parts = [], t = [];
    if (str(r.start).trim()) t.push('inicio ' + str(r.start).trim());
    if (str(r.end).trim()) t.push('fin ' + str(r.end).trim());
    if (t.length) parts.push('Registro: ' + t.join(', ') + '.');
    if (str(r.assistant).trim()) parts.push('Asistió: ' + str(r.assistant).trim() + '.');
    if (r.sterile === true) parts.push(str(r.cycle).trim() ? 'Instrumental estéril (ciclo ' + str(r.cycle).trim() + ').' : 'Instrumental estéril.');
    return parts.join(' ');
  }
  // La frase de registro va al final de la nota; si la nota base está vacía no se inventa una nota solo con el registro.
  function generatedNote(st) { var base = noteText(st); if (!base.trim()) return ''; var r = regText(st); return r ? base.slice(0, Math.max(0, MAX_NOTE - r.length - 1)) + ' ' + r : base; }   // se recorta la base, nunca la frase de registro
  // Minutos entre dos horas «HH:MM» del mismo día (negativo si el fin es antes del inicio); null si falta alguna.
  function regMinutes(a, b) {
    var m1 = /^(\d\d):(\d\d)$/.exec(str(a).trim()), m2 = /^(\d\d):(\d\d)$/.exec(str(b).trim());
    if (!m1 || !m2) return null;
    return (+m2[1] * 60 + +m2[2]) - (+m1[1] * 60 + +m1[2]);
  }
  function durText(m) { var h = Math.floor(m / 60), r = m % 60; return h ? h + ' h' + (r ? ' ' + r + ' min' : '') : m + ' min'; }
  function hhmm(d) { d = d || new Date(); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  // `did.text` siempre se deriva de `proc`: es el texto que se guarda en la nota.
  function syncDid(st) {
    if (!procDef(st)) return;
    st.did.text = generatedNote(st).slice(0, MAX_NOTE);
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
    var pd0 = procDef(st);
    if (p.tooth) {
      if (pd0 && pd0.site === 'scope') skip('site', 'la zona');
      else if (st.site.tooth.trim() && !st.site.proposed) skip('site', 'la pieza');
      else { st.site.tooth = p.tooth; st.site.confirmed = false; st.site.at = null; st.site.proposed = true; add('site', 'Pieza ' + p.tooth); }
    }
    if (p.noAnesthesia || p.agent || p.cartridges) {
      if ((st.anesthesia.none || st.anesthesia.agent || st.anesthesia.carts) && !st.anesthesia.proposed) skip('anesthesia', 'la anestesia');
      else {
        var a = st.anesthesia, label = [];
        // Lo dictado reemplaza por completo una propuesta de «lo de siempre» del servicio: no hereda cartuchos ni técnica ni se marca como del servicio.
        if (a.from) { a.agent = ''; a.carts = null; a.technique = ''; a.none = false; } a.from = '';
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
      if (plantillas()) {
        // Lo dictado va a «Observaciones» (o a «Qué se hizo» si el procedimiento es «Otro»); la nota se vuelve a redactar sola.
        if (!st.proc.id) { st.proc.id = 'otro'; st.proc.auto = false; }
        var other = st.proc.id === 'otro', key = other ? 'que' : 'observaciones', cur = str(st.proc.values[key]).trim(), nm = other ? 'lo que se hizo' : 'las observaciones';
        if (cur && !st.did.proposed) skip('did', nm);
        else {
          st.proc.values[key] = ((cur ? cur + ' ' : '') + p.did).slice(0, MAX_DID); st.did.proposed = true;
          add('did', other ? 'Lo que se hizo' : 'Observaciones');
        }
        st.proc.auto = false; syncDid(st);
      } else if (st.did.text.trim() && !st.did.proposed) skip('did', 'lo que se hizo');
      else {
        st.did.text = (st.did.text.trim() ? st.did.text.trim() + ' ' : '') + p.did;
        st.did.text = st.did.text.slice(0, MAX_DID); st.did.proposed = true; add('did', 'Lo que se hizo');
      }
    }
    syncDid(st);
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
  // Lote(s) que se usarían (informativo; los reales se eligen al descontar): [{name, text}] con «lote L1 · cad. 01/2099» unidos con « + ». Sin lotes o sin alcance, nada.
  function lotPreview(items, lots, today) {
    var out = [];
    (Array.isArray(items) ? items : []).forEach(function (it) {
      if (!it || !isLotTracked(it, lots)) return;
      var r = planConsumption([it], lots, today); if (!r.lines) return;
      var parts = r.lines.map(function (ln) {
        var l = lotsOf(lots, it.item_id).filter(function (x) { return x.lot_id === ln.lot_id; })[0]; if (!l) return '';
        var e = l.expires_on ? /^(\d{4})-(\d{2})/.exec(str(l.expires_on)) : null;
        return 'lote ' + (str(l.lot_code).trim() || 'sin código') + (e ? ' · cad. ' + e[2] + '/' + e[1] : '');
      }).filter(Boolean);
      if (parts.length) out.push({ name: str(it.name), text: parts.join(' + ') });
    });
    return out;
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
    var st = normalize(state), a = st.anesthesia, pd = procDef(st);
    // Anestesia opcional (limpieza) y sin elegir = «Sin anestesia». Una extracción quirúrgica se registra como cirugía (el registro pide consentimiento y presión).
    var surgery = !!(pd && pd.id === 'extraccion' && st.proc.values.tipo === 'Quirúrgica'), noAnes = a.none || !!(pd && pd.anesthesia === 'optional' && !a.agent && !a.carts && !a.proposed);
    var out = { type: surgery ? 'surgery' : noAnes ? 'none' : 'anesthesia' };
    var tooth = st.site.tooth.trim(), bp = bpValue(st);
    if (tooth) out.tooth = tooth;
    out.siteConfirmed = stepStatus(st, 'site') === 'done';
    if (out.siteConfirmed && st.site.at) out.siteAt = st.site.at;
    out.allergiesReviewed = !!st.allergies.done;
    if (st.bp.sys !== '' || st.bp.dia !== '') { out.systolic = st.bp.sys; out.diastolic = st.bp.dia; }
    if (!a.none && a.agent) { out.agent = a.agent; out.cartridges = a.carts >= 1 ? a.carts : 1; if (a.at && !a.proposed) out.anesthesiaAt = a.at; }
    if (st.sign && st.sign.consentId) { out.consentId = st.sign.consentId; out.consentVerified = true; }
    var w = Number(st.sign && st.sign.weight); if (isFinite(w) && w > 0) out.weightKg = w;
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
    var els = {}, panel = null, pk = null, consumeError = '', pop = null, signOpen = false, signBusy = false, signErr = '', safetyCtx = null, safetyPromise = null, signKey = '', asaView = { state: 'idle', value: null }, svcForce = false, svcTab = '', sheet = null, reqSeen = { proc: '', list: [] }, hitOn = false, hitTimer = null, view = 0, viewTouched = false, reviewed = false, reviewSnap = null, signFixable = false, safeKey = '', safeHit = false;
    var catalog = { status: 'idle', rows: [], cats: [], query: '' }, kitBusy = {}, aiState = {}, kitSnap = {}, kitSaving = false, kitSaveMsg = '', kitSaveTone = '';
    var canInv = !!c.canInventory, canManage = !!c.canManageInventory;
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
    // Parte del plan de la cita (la lee el anfitrión con loadPlanItem): {executionId,label,serviceId,teeth,surfaces,status} o null. Solo se guarda en `st.plan` lo mínimo.
    var plan = null, planNotice = '', planPending = false;
    function persist() { if (typeof c.onChange === 'function') c.onChange(st); }
    // Id de la nota firmada para ofrecer «Preparar indicaciones y seguimiento»; sobrevive a finish() y se limpia al editar o empezar otra consulta.
    var aftercareId = '';
    // Chat de WhatsApp del paciente para «Después» (se busca una vez por tarjeta; no se borra al terminar la consulta).
    var wa = { state: 'idle', conv: null };
    // Permiso de promociones del paciente (se lee una vez por tarjeta, cuando ya hay chat): { state: 'idle'|'loading'|'done', value: 'granted'|'revoked'|'unknown'|null }.
    var mk = { state: 'idle', value: null };
    function changed() { aftercareId = ''; st.message = ''; if (!signBusy) signErr = ''; clearHit(); persist(); paint(); }
    function clearHit() { hitOn = false; if (hitTimer) { clearTimeout(hitTimer); hitTimer = null; } }
    // El doctor ya escribió datos del procedimiento: la plantilla deja de seguir al servicio.
    function touch() { st.proc.auto = false; }
    function nextText() { try { return typeof c.nextAppointment === 'function' ? c.nextAppointment() : null; } catch (e) { return null; } }
    function appt() { try { var a = typeof c.appointment === 'function' ? c.appointment() : null; return a && a.id ? a : null; } catch (e) { return null; } }
    function locked() { return !!st.materials.noteSaved; }
    // Mientras se guarda o se firma, la nota no se puede cambiar (lo que se firma es lo que se leyó al pulsar).
    function frozen() { return locked() || signBusy; }
    function runOf() { var op = st.materials.op; return op ? runs[op.key] || null : null; }
    function busy() { var r = runOf(); return !!(r && r.status === 'running'); }
    function finish(msg, details) { st = blank(); plan = null; planNotice = ''; planPending = false; st.message = msg; st.details = details || []; pk = null; consumeError = ''; kitBusy = {}; aiState = {}; signOpen = false; signBusy = false; signErr = ''; signKey = ''; reviewed = false; reviewSnap = null; signFixable = false; safeKey = ''; safeHit = false; reqSeen = { proc: '', list: [] }; view = 0; viewTouched = false; clearHit(); initProc(); persist(); if (host.isConnected) draw(); }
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
      var ch = st.charge, nt = st.note, parts = [nt.signed ? 'Nota firmada' : 'Nota guardada'], mp = matPart(), lines = [];
      if (mp) parts.push(mp);
      if (ch.status === 'skip') parts.push(ch.msg);
      else if (ch.status === 'final') parts.push(ch.error);
      else { var sm = chargeSummary(ch); sm.parts.forEach(function (x) { parts.push(x); }); lines = sm.lines; }
      var tail = nt.signed ? '.' : nt.signError ? '. La nota se guardó como borrador; fírmala desde Notas clínicas. ' + nt.signError : '. Revisa y firma la nota en «Por terminar».';
      finish(parts.join(' · ') + tail, lines);
      return true;
    }
    function matDone(result) { st.materials.result = result; persist(); tryFinish(); }
    function firstServiceName() { var x = st.service.items[0]; return x ? str(x.name) : ''; }
    // Primer servicio con el tipo de consulta que declara el catálogo (si ya se leyó y la columna existe).
    function firstService() {
      var x = st.service.items[0]; if (!x) return { name: '' };
      var f = catalog.rows.filter(function (y) { return y.id === x.id; })[0];
      return { name: str(x.name) || (f ? str(f.name) : ''), consulta_tipo: f ? f.consulta_tipo : null };
    }
    // Cambia el procedimiento. La zona de una limpieza ocupa el lugar de la pieza (siempre válida para SmylProcedureSafety.siteError).
    function setProc(id, auto) {
      var T = plantillas(), nd = T && T.PROCEDURES[id]; if (!nd) return;
      var od = procDef(st), wasScope = !!(od && od.site === 'scope'), isScope = nd.site === 'scope';
      st.proc.id = id; st.proc.auto = !!auto;
      if (isScope && !wasScope) { st.proc.scope = st.proc.scope || BOCA; st.site.tooth = st.proc.scope; st.site.confirmed = false; st.site.at = null; st.site.proposed = false; }
      else if (!isScope && wasScope) { st.site.tooth = ''; st.site.confirmed = false; st.site.at = null; st.site.proposed = false; }
      st.proc.anes = false;
    }
    // Procedimiento tomado del servicio mientras el doctor no lo cambie a mano. true = cambió.
    function reguess() {
      var T = plantillas(); if (!T || !st.proc.auto) return false;
      var g = T.procedureFor(firstService());
      if (g === st.proc.id) return false;
      setProc(g, true); applyDefaults(); return true;
    }
    function jsonEq(a, b) { try { return JSON.stringify(a) === JSON.stringify(b); } catch (e) { return false; } }
    // «Lo de siempre»: quita lo que se aplicó por defecto y el doctor no tocó (para que no pase a «Observaciones» al cambiar de formato).
    function dropDefaults() {
      var d = st.proc.defaults || {}, v = st.proc.values;
      Object.keys(d).forEach(function (k) { if (jsonEq(v[k], d[k])) delete v[k]; });
      // La anestesia que vino de «lo de siempre» del servicio y el doctor no tocó (sigue «propuesta») se retira; si ya la tocó o la confirmó, se queda.
      var a = st.anesthesia; if (a.from && a.from === st.proc.defaultsFrom && a.proposed) { st.anesthesia = Object.assign({}, blank().anesthesia); }
      st.proc.defaults = {}; st.proc.defaultsFrom = '';
    }
    // «Lo de siempre» del primer servicio: solo a claves vacías de la plantilla elegida por el servicio, una vez por servicio. La anestesia solo se propone (clave `_anestesia`, por confirmar); nunca toca pieza, caras ni observaciones. true = se llenó algo.
    function applyDefaults() {
      var T = plantillas(), x = st.service.items[0];
      if (!T || !x || frozen() || catalog.status !== 'ok' || !st.proc.auto || !st.proc.id || st.proc.defaultsFrom === x.id) return false;
      var f = catalog.rows.filter(function (y) { return y.id === x.id; })[0]; if (!f) return false;
      if (T.procedureFor(firstService()) !== st.proc.id) return false;
      if (st.proc.defaultsFrom) dropDefaults();
      st.proc.defaultsFrom = x.id; st.proc.defaults = {}; st.proc.defaultsOk = false;
      var raw = f.consulta_defaults; if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { persist(); return false; }
      var clean = T.clean(st.proc.id, raw), have = T.clean(st.proc.id, st.proc.values), n = 0;
      // Anestesia «de siempre» (clave reservada `_anestesia`): solo si la anestesia está vacía y MILA/dictado no propuso nada; queda «propuesta» para que el doctor la confirme.
      var an = T.cleanAnesthesia ? T.cleanAnesthesia(raw, PS) : null, aa = st.anesthesia;
      if (an && !(aa.none || aa.agent || aa.carts) && !aa.proposed) {
        if (an.none) { aa.none = true; aa.agent = ''; aa.carts = null; }
        else { aa.none = false; aa.agent = an.agent; aa.carts = an.carts; if (!aa.technique) aa.technique = an.technique; }
        aa.at = null; aa.proposed = true; aa.from = x.id; n++;
      }
      Object.keys(clean).forEach(function (k) {
        if (k === 'que' || have[k] !== undefined) return;
        var val = JSON.parse(JSON.stringify(clean[k])); st.proc.values[k] = val; st.proc.defaults[k] = JSON.parse(JSON.stringify(val)); n++;
      });
      persist(); return n > 0;
    }
    // Lo capturado en la plantilla anterior no se pierde: pasa a «Observaciones» (o a «¿Qué se hizo?» si la nueva es «Otro»). Incluye caras (resina) y zona (limpieza); anestesia y pieza se conservan.
    // Nunca se recorta texto clínico: si no cabe (MAX_DID) devuelve { fits: false } y no se cambia nada.
    function carryPlan(oldId, newId) {
      var T = plantillas(), od = T && T.PROCEDURES[oldId], nd = T && T.PROCEDURES[newId], v = st.proc.values, parts = [], keys = [];
      if (od) od.fields.forEach(function (f) {
        if (f.key === 'que') return;
        var x = v[f.key], t = Array.isArray(x) ? x.join(', ') : str(x).trim();
        if (t) parts.push(f.label + ': ' + t);
        keys.push(f.key);
      });
      var surf = T ? T.SURFACES.filter(function (k) { return st.proc.surfaces.indexOf(k) >= 0; }) : [], dropSurf = !!(surf.length && nd && nd.site !== 'teeth_surfaces');
      if (dropSurf) parts.push('Caras: ' + surf.join('-'));
      var area = str(st.site.tooth).trim();
      if (od && od.site === 'scope' && nd && nd.site !== 'scope' && area && area !== BOCA) parts.push('Zona: ' + area);
      if (od && od.site !== 'scope' && nd && nd.site === 'scope' && area) parts.push('Pieza: ' + area);
      var obs = str(v.observaciones).trim(), que = str(v.que).trim(), extra = parts.join('; ');
      var text = (newId === 'otro' ? [que, obs, extra] : [obs, que, extra]).filter(Boolean).join(' ');
      return { fits: text.length <= MAX_DID, text: text, keys: keys, dropSurf: dropSurf, moved: !!(extra || (newId === 'otro' ? obs : que)) };
    }
    function carryApply(plan, newId) {
      var v = st.proc.values; plan.keys.forEach(function (k) { delete v[k]; });
      if (plan.dropSurf) st.proc.surfaces = [];
      if (newId === 'otro') { v.que = plan.text; v.observaciones = ''; } else { v.observaciones = plan.text; v.que = ''; }
    }
    // El formato de la nota sale del servicio (consulta_tipo y, si no, su nombre): al agregar, quitar o resolver el servicio la plantilla lo sigue, aunque ya se haya tocado algo. No se mueve nada mientras se guarda o se firma.
    function followService() {
      var T = plantillas(); if (!T || frozen()) return false;
      var x = st.service.items[0]; if (x && !str(x.name) && !firstService().name) return false;   // el nombre aún no se conoce
      var g = T.procedureFor(firstService()); if (g === st.proc.id) return applyDefaults();
      var snap = JSON.stringify([st.proc.values, st.proc.defaults, st.proc.defaultsFrom]);
      dropDefaults();
      var plan = carryPlan(st.proc.id, g);
      if (!plan.fits) { var sv = JSON.parse(snap); st.proc.values = sv[0]; st.proc.defaults = sv[1]; st.proc.defaultsFrom = sv[2]; st.message = 'El formato de la nota no cambió con el servicio: lo capturado no cabe en «' + (g === 'otro' ? '¿Qué se hizo?' : 'Observaciones') + '» (máximo ' + MAX_DID + ' caracteres). Acórtalo y cambia el servicio otra vez.'; return false; }
      carryApply(plan, g); setProc(g, true); st.did.proposed = false; applyDefaults();
      if (plan.moved) st.message = 'El formato de la nota cambió con el servicio. Lo capturado pasó a «' + (g === 'otro' ? '¿Qué se hizo?' : 'Observaciones') + '».';
      return true;
    }
    function initProc() {
      var T = plantillas(); if (!T) return;
      if (!st.proc.id) { setProc(T.procedureFor(firstService()), true); applyDefaults(); } else reguess();
      if (st.proc.id && procDef(st) && procDef(st).site === 'scope' && st.site.tooth !== st.proc.scope && !st.site.tooth.trim()) { st.site.tooth = st.proc.scope; }
      persist();
    }
    function allergyInfo() {
      if (typeof c.safety !== 'function') return { text: 'Alergias: Sin acceso', tone: 'error', alerts: [], confirmed: true };
      try {
        var b = c.safety();
        if (!b || !str(b.allergyText).trim()) return { text: 'Alergias: No se pudo cargar', tone: 'error', alerts: [], confirmed: true };
        var alerts = (Array.isArray(b.alerts) ? b.alerts : []).map(function (x) { return str(x).trim(); }).filter(Boolean);
        var tone = b.tone === 'alert' ? 'alert' : b.tone === 'clear' ? 'clear' : 'unknown';
        if (alerts.length) tone = 'alert';
        return { text: str(b.allergyText), tone: tone, alerts: alerts, confirmed: b.confirmed !== false };
      } catch (e) { return { text: 'Alergias: No se pudo cargar', tone: 'error', alerts: [], confirmed: true }; }
    }
    function datum(key) {
      var s = normalize(st), prop = stepStatus(s, key) === 'proposed' ? (key === 'anesthesia' && s.anesthesia.from ? 'Lo de siempre del servicio: ' : 'MILA propone: ') : '', pd = procDef(s);
      switch (key) {
        case 'services': { if (!s.service.items.length) return 'Sin servicio elegido'; return stepStatus(s, 'services') === 'proposed' ? 'Tomado de la cita: ' + s.service.items.map(svcLabel).join(', ') : ''; }
        case 'allergies': return allergyInfo().text;
        case 'bp': { if (s.bp.na) return 'No aplica'; var bp = bpValue(s); if (bp === false) return 'Revisa las cifras: la sistólica debe ser mayor'; return bp ? prop + bp.systolic + '/' + bp.diastolic : 'Sin registrar'; }
        case 'site': {
          if (!s.site.tooth.trim()) return pd && pd.site !== 'optional' ? 'Falta elegirla' : 'Sin pieza';
          var e = PS ? PS.siteError(s.site.tooth) : '';
          if (e) return 'Revisa la pieza';
          var what = pd && pd.site === 'scope' ? s.site.tooth : 'Pieza ' + s.site.tooth;
          return prop + what + (s.site.proposed ? '' : s.site.confirmed ? ' · confirmada' : ' · falta confirmar');
        }
        case 'anesthesia': { var a = s.anesthesia; if (a.none) return prop + 'Sin anestesia'; var ag = PS && a.agent ? PS.ANESTHETICS.filter(function (x) { return x.id === a.agent; })[0] : null; return ag ? prop + ag.short + (a.carts ? ' ×' + a.carts : ' · faltan los cartuchos') : 'Sin registrar'; }
        case 'did': return prop ? 'MILA propone texto: revísalo' : '';
        case 'materials': { if (s.materials.na) return 'Sin material'; var ms = materialSummary(s); return ms ? (stepStatus(s, 'materials') === 'proposed' ? DATUM_BY_ORIGIN[matOrigin()] : '') + ms : (canInv ? 'Sin elegir' : 'Sin registrar'); }
        case 'instructions': return s.instructions.na ? 'No aplica' : s.instructions.text.trim() || 'Opcional';
        case 'next': { if (s.next.na) return 'No aplica'; var nx = nextText(); if (nx) return nx; var sg = nextSuggestion(); return sg ? sg.text : 'Sin cita próxima'; }
        default: return '';
      }
    }
    // Próxima cita sugerida: el primer servicio dice cada cuántos días (next_visit_days) y aún no hay otra cita. Fecha = hoy + N días a la hora de la cita de hoy (10:00 si no se sabe).
    function everyLabel(d) {
      var t = { 7: '1 semana', 14: '2 semanas', 30: '1 mes', 90: '3 meses', 180: '6 meses', 365: '1 año' };
      return t[d] || d + ' días';
    }
    function nextSuggestion() {
      var x = st.service.items[0]; if (!x || st.next.na || nextText()) return null;
      var f = catalog.rows.filter(function (y) { return y.id === x.id; })[0], d = f ? Number(f.next_visit_days) : 0;
      if (!f || f.next_visit_days == null || !isFinite(d) || Math.floor(d) !== d || d < 1 || d > 730) return null;
      var a = appt(), t0 = a && a.startsAt ? new Date(a.startsAt) : null, now = new Date(), ok = !!t0 && !isNaN(t0.getTime());
      var when = new Date(now.getFullYear(), now.getMonth(), now.getDate() + d, ok ? t0.getHours() : 10, ok ? t0.getMinutes() : 0, 0, 0);
      return { start: when.toISOString(), serviceId: x.id, days: d, text: 'Sugerida: ' + when.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) + ' · en ' + everyLabel(d) };
    }
    // Estado de la cuenta, sin importes (los importes se ven en Cobros).
    function cuentaText() {
      var ch = st.charge, a = appt();
      if (ch.status === 'running') return 'Dejando lista la cuenta…';
      if (ch.status === 'done') { var sm = chargeSummary(ch); return sm.parts.join(' · '); }
      if (ch.status === 'final') return ch.error;
      if (ch.status === 'skip') return ch.msg;
      if (ch.status === 'error') return ch.error || UNSURE_CHARGE_TEXT;
      if (!st.service.items.length) return NO_SERVICE_TEXT;
      if (st.service.proposed) return CONFIRM_SERVICE_ACCOUNT_TEXT;
      if (!a || CHARGE_STATES.indexOf(a.status) < 0) return NO_APPT_TEXT;
      return 'Al firmar queda por cobrar: ' + st.service.items.map(svcLabel).join(', ');
    }
    function paint() {
      st.next.has = !!nextText();
      syncDid(st);
      if (!host.isConnected) closePop(false);
      STEPS.forEach(function (step) {
        var row = els['row_' + step.key]; if (!row || step.action) return;
        var status = stepStatus(st, step.key);
        row.dataset.state = status;
        if (els['dat_' + step.key]) { var d = datum(step.key); els['dat_' + step.key].textContent = d; els['dat_' + step.key].hidden = !d; }
        if (els['acc_' + step.key]) els['acc_' + step.key].hidden = status !== 'proposed';
        if (els['na_' + step.key]) els['na_' + step.key].setAttribute('aria-pressed', String(status === 'na'));
      });
      paintPatient(); paintNote(); paintSteps(); paintAside(); paintPlan();
      if (sheet && locked()) sheet.close(false);
      if (els.matChips) paintMaterialChips();
      paintLots(); paintReg();
      if (els.matHint) els.matHint.textContent = kitApplied() ? matHintText() : 'Se descuenta al firmar.';
      if (els.matAi) paintAiBox(els.matAi, false);
      if (els.acc_materials) els.acc_materials.textContent = matOrigin() === 'kit' ? 'Confirmar el material del kit' : 'Confirmar el material sugerido';
      if (els.matKit) paintSaveKit();
      if (els.svcChips) paintServiceChips();
      if (els.msg) { els.msg.hidden = !st.message; els.msg.textContent = st.message || ''; els.msg.classList.toggle('pc-msg-warn', /^Confirma el (material|servicio)/.test(st.message)); }
      if (els.acare) els.acare.hidden = !(aftercareId && (st.note.signed || st.message));
      if (els.details) {
        els.details.replaceChildren(); els.details.hidden = !st.details.length;
        st.details.forEach(function (t) { els.details.append(el('li', t === MANUAL_TEXT ? 'pc-warn' : null, t)); });
      }
      if (els.cuenta) els.cuenta.textContent = cuentaText();
      if (els.nextBtn) els.nextBtn.textContent = nextText() ? 'Cambiar' : 'Agendar';
      paintMessages();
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
      paintFooter(); paintSafety(); paintImages(); paintSign();
    }
    /* ---------- La nota con espacios ---------- */
    function nowIso() { return new Date().toISOString(); }
    function narrow() { return !!(root.matchMedia && root.matchMedia('(max-width: 640px)').matches); }
    // Lo que falta para firmar: los espacios obligatorios de la nota y lo propuesto por confirmar (servicio, kit).
    function missingList() {
      var T = plantillas(), pd = procDef(st), miss = T.blanksMissing(pd.id, noteModel(st));
      if (st.materials.proposed && st.materials.items.length) miss.unshift(matOrigin() === 'kit' ? 'confirmar el material del kit' : 'confirmar el material sugerido');
      if (!safetyDone()) miss.unshift('confirmar paciente, sitio y alergias');
      if (st.service.proposed && st.service.items.length) miss.unshift('confirmar el servicio');
      return miss;
    }
    // ¿Este dato sigue tal cual lo prellenó «lo de siempre» y el doctor aún no lo revisa? (mismo punteado que lo de MILA)
    function defaultBlank(key) { var d = st.proc.defaults || {}; return !st.proc.defaultsOk && Object.prototype.hasOwnProperty.call(d, key) && jsonEq(st.proc.values[key], d[key]); }
    function defaultsPending() { return Object.keys(st.proc.defaults || {}).some(defaultBlank); }
    // ¿Este espacio lo llenó MILA y falta revisarlo? (punteado azul hasta que el doctor lo toca o confirma al firmar)
    function proposedBlank(b) {
      if (b.id === 'teeth' || b.id === 'surfaces' || b.id === 'site') return !!st.site.proposed;
      if (b.id === 'agent' || b.id === 'carts' || b.id === 'technique') return !!st.anesthesia.proposed;
      if (b.id === 'comment' || b.id === 'que') return !!st.did.proposed;
      return defaultBlank(b.id);
    }
    function blankButton(b) {
      var text = b.filled ? b.text : (b.kind === 'text' || b.kind === 'comment') ? 'escribir' : 'elegir';
      var cls = 'nt-bl' + (b.filled ? '' : b.required ? ' is-req' : ' is-opt') + (b.filled && proposedBlank(b) ? ' is-proposed' : '') + (b.kind === 'text' || b.kind === 'comment' ? ' is-long' : '');
      var e = el('button', cls, text, { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': String(!!(pop && pop.id === b.id)), 'data-blank': b.id, 'aria-label': text + ', ' + b.label });
      if (pop && pop.id === b.id) e.classList.add('is-open');
      e.addEventListener('click', function () { if (pop && pop.id === b.id) { closePop(true); return; } openBlank(b, e); });
      return e;
    }
    // «Otro»: lo que se hizo es un cuadro de texto que crece solo (fuera de la oración, para no perder el cursor al repintar).
    function growQue() { var t = els.que; if (!t || !t.scrollHeight) return; t.style.height = 'auto'; t.style.height = Math.max(t.scrollHeight + 2, 76) + 'px'; }
    function syncQue(other) {
      if (!els.queWrap) return;
      els.queWrap.hidden = !other; if (!other) return;
      var v = str(st.proc.values.que);
      if (els.que.value !== v && document.activeElement !== els.que) els.que.value = v;
      els.que.readOnly = frozen(); els.que.classList.toggle('is-proposed', !!st.did.proposed);
      growQue();
    }
    function isQueBlank(x) { return !!x && typeof x === 'object' && x.id === 'que'; }
    function findBlank(id) {
      var r = null;
      [els.paper, els.optRow].forEach(function (box) { if (!r && box) r = box.querySelector('[data-blank="' + id + '"]'); });
      return r;
    }
    // Un espacio opcional vacío no va en la oración: se ofrece como ficha «+ …» debajo de la nota.
    function blankChip(b) {
      var open = !!(pop && pop.id === b.id);
      var e = el('button', 'nt-opt-chip' + (open ? ' is-open' : ''), '+ ' + b.label, { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': String(open), 'data-blank': b.id });
      e.addEventListener('click', function () { if (pop && pop.id === b.id) { closePop(true); return; } openBlank(b, e); });
      return e;
    }
    function isBlankObj(x) { return !!x && typeof x === 'object'; }
    function isOptEmpty(x) { return isBlankObj(x) && !x.required && !x.filled; }
    // «+ Anestesia» / «+ Comentario»: se agregan a la nota como un espacio más.
    function addToNote(what) {
      if (frozen()) return;
      if (what === 'Anestesia') { st.proc.anes = true; changed(); closePop(false); var x = findBlank('agent'); if (x) x.click(); }
      else { st.proc.comment = true; changed(); closePop(false); var y = findBlank('comment'); if (y) y.click(); }
    }
    function paintNote() {
      var T = plantillas(), pd = procDef(st); if (!T || !pd || !els.paper) return;
      var other = pd.id === 'otro', act = document.activeElement;
      var inNote = !!(act && (els.paper.contains(act) || (els.optRow && els.optRow.contains(act))));
      var had = inNote ? (act.getAttribute('data-blank') || (act.getAttribute('data-add') ? 'add:' + act.getAttribute('data-add') : '')) : '';
      syncQue(other);
      if (els.defNote) { var dx = st.service.items[0], dd = st.proc.defaults || {}, anFrom = !!(dx && st.anesthesia.proposed && st.anesthesia.from === dx.id), on = !!(dx && st.proc.defaultsFrom === dx.id && (anFrom || Object.keys(dd).some(function (k) { return jsonEq(st.proc.values[k], dd[k]); }))); els.defNote.hidden = !on; els.defNote.textContent = on ? 'Con lo de siempre de ' + (svcRow(dx).name || 'este servicio') + (defaultsPending() || anFrom ? ': revisa lo marcado' : '') : ''; }
      els.paper.replaceChildren(); els.optChips.replaceChildren();
      var chips = [], seen = {};
      T.sentenceParts(pd.id, noteModel(st)).forEach(function (pg) {
        if (other && pg.sentences[0].clauses[0].parts.some(isQueBlank)) return;
        var node = el(pg.heading ? 'h3' : 'p', 'nt-p' + (pg.heading ? ' nt-h' : '') + (pg.comment ? ' nt-comment' : '')), any = false;
        pg.sentences.forEach(function (sn) {
          // Una cláusula cuyos espacios son todos opcionales y están vacíos no se escribe (no deja palabras colgando): sus espacios pasan a fichas.
          var kept = sn.clauses.filter(function (cl) {
            var bs = cl.parts.filter(isBlankObj);
            if (!bs.length || !bs.every(isOptEmpty)) return true;
            bs.forEach(function (b) { if (!seen[b.id]) { seen[b.id] = true; chips.push(b); } });
            return false;
          });
          if (!kept.length) return;
          if (any) node.append(' ');
          var txt = '';
          kept.forEach(function (cl, ci) {
            if (ci) { node.append(cl.pre); txt += cl.pre; }
            cl.parts.forEach(function (x, xi) {
              if (typeof x === 'string') { var t = !ci && !xi ? x.charAt(0).toUpperCase() + x.slice(1) : x; node.append(t); txt += t; }
              else { node.append(blankButton(x)); txt += x.text; }
            });
          });
          node.append(/[.!?]$/.test(txt.trim()) ? '' : sn.end || ''); any = true;
        });
        if (any) els.paper.append(node);
      });
      chips.forEach(function (b) { els.optChips.append(blankChip(b)); });
      // «+ Agregar»: anestesia (si no está en la nota) y comentario (menos en «Otro», donde «¿Qué se hizo?» ya es libre).
      var m = noteModel(st), opts = [];
      if (!m.anesShown) opts.push('Anestesia');
      if (!m.commentShown && pd.id !== 'otro') opts.push('Comentario');
      opts.forEach(function (o) {
        var ch = el('button', 'nt-opt-chip', '+ ' + o, { type: 'button', 'data-add': o }); ch.disabled = frozen();
        ch.addEventListener('click', function () { addToNote(o); }); els.optChips.append(ch);
      });
      els.optRow.dataset.options = opts.join(','); els.optRow.hidden = !els.optChips.firstChild || locked();
      if (had && !pop) { var kept2 = had.indexOf('add:') === 0 ? els.optRow.querySelector('[data-add="' + had.slice(4) + '"]') : findBlank(had); if (kept2) kept2.focus(); }
      if (pop && pop.id && !pop.own) { var again = findBlank(pop.id); if (again) { pop.anchor = again; again.setAttribute('aria-expanded', 'true'); again.classList.add('is-open'); placePop(); } }
    }
    // Alertas médicas (una línea cada una) y, si las alergias no están confirmadas, el enlace a Historia clínica: una sola caja para todo.
    function fillAlerts(box, linkBtn, ai) {
      if (box) {
        box.replaceChildren(); box.hidden = !ai.alerts.length;
        ai.alerts.forEach(function (a) { box.append(el('p', 'nt-al-line', 'Alerta médica: ' + a)); });
      }
      if (linkBtn) linkBtn.hidden = !(ai.confirmed === false && typeof c.onConfirmAllergies === 'function');
    }
    function confirmLink() { return btn('Confirmar en Historia clínica', 'pc-btn nt-link nt-al-link', function () { if (typeof c.onConfirmAllergies === 'function') c.onConfirmAllergies(); }); }
    function paintPatient() {
      var ai = allergyInfo(), txt = (ai.tone === 'alert' ? '⚠ ' : '') + ai.text;
      if (els.row_allergies) els.row_allergies.dataset.tone = ai.tone;
      if (els.dat_allergies) els.dat_allergies.textContent = txt;
      fillAlerts(els.alA, els.alAb, ai);
      // Copia de lectura para la línea del encabezado en pantallas angostas (solo una se ve a la vez).
      if (els.alM) { els.alM.dataset.tone = ai.tone; els.alMt.textContent = txt; fillAlerts(els.alMa, els.alMb, ai); }
      if (els.status) els.status.hidden = !els.status.textContent.trim() && !els.status.querySelector('button');
    }
    function matResolved() { var m = st.materials; return !!(m.na || (m.items.length && !m.proposed) || str(m.text).trim()); }
    // Las etapas del día: hecho (✓), actual (la primera sin hacer) o pendiente. Solo una está abierta (view); la barra de arriba y los encabezados plegados se repintan aquí.
    // Antes: servicio, material y seguridad (paciente, sitio, alergias; consentimiento, presión y peso cuando aplican). Durante: la nota. Después: cuenta y próxima cita.
    var STAGE_TITLES = ['Antes', 'Durante', 'Después'];
    // La misma regla que viaja al guardar (prefill → siteConfirmed): una pieza propuesta (MILA o el plan) no cuenta como confirmada.
    function safetyDone() { return !!(st.site.confirmed && !st.site.proposed && st.allergies.done); }
    // Consentimiento o presión que el procedimiento exige y faltan (solo con las lecturas de seguridad ya cargadas; la validación de siempre sigue en prepareProcedure).
    function extrasMissing() {
      if (!safetyCtx || safetyCtx.loading) return [];
      var nd = needs(), bp = bpValue(st), out = [];
      if (nd.consent && !st.sign.consentId) out.push('el consentimiento informado');
      if (nd.bpRequired && !(bp && typeof bp === 'object')) out.push('la presión arterial de hoy');
      return out;
    }
    function paintSteps() {
      var T = plantillas(), pd = procDef(st); if (!T || !pd || !els.nstep1) return;
      var done = [!!(st.service.items.length && !st.service.proposed) && matResolved() && safetyDone(), !T.blanksMissing(pd.id, noteModel(st)).length, !!st.note.signed], cur = done.indexOf(false), lk = locked();
      // «Lo de siempre» sin revisar: se abre en la nota aunque esté completa, para que el doctor la vea antes de pasar al cierre.
      if (!view && defaultsPending() && done[0] && (cur < 0 || cur > 1)) view = 2;
      if (!view) view = cur < 0 ? 3 : cur + 1;
      if (els.wrap) els.wrap.dataset.view = String(view);
      var m = st.materials, mat = m.na ? 'Sin material' : (m.items.length || str(m.text).trim()) ? (m.proposed && m.items.length ? 'Por confirmar: ' : '') + materialSummary(st) : 'Material sin elegir', sums = [
        (st.service.items.length ? st.service.items.map(svcLabel).join(', ') : 'Sin servicio') + ' · ' + mat + (safetyDone() ? '' : ' · falta confirmar seguridad'),
        pd.id === 'otro' ? 'Nota libre' : pd.label || '',
        'Cuenta y próxima cita'
      ];
      for (var i = 1; i <= 3; i++) {
        var open = view === i, h = els['h' + i], stt = done[i - 1] ? 'done' : i - 1 === cur ? 'current' : 'pending';
        els['nstep' + i].dataset.state = stt; els['nstep' + i].dataset.open = String(open);
        els['n' + i].textContent = done[i - 1] ? '✓' : String(i);
        // Plegada: el encabezado es un botón que la abre y muestra el resumen; abierta, el resumen de servicio y cierre sobra.
        els['v' + i].textContent = i === 2 || !open ? sums[i - 1] : '';
        if (open) { h.removeAttribute('role'); h.removeAttribute('aria-expanded'); h.setAttribute('tabindex', '-1'); }
        else { h.setAttribute('role', 'button'); h.setAttribute('aria-expanded', 'false'); h.setAttribute('tabindex', '0'); }
        var sb = els['stage' + i]; if (sb) {
          sb.dataset.state = stt; sb.disabled = lk; els['stn' + i].textContent = done[i - 1] ? '✓' : String(i);
          if (open) sb.setAttribute('aria-current', 'step'); else sb.removeAttribute('aria-current');
        }
      }
      if (els.next3) els.next3.disabled = lk;
      if (els.next1) els.next1.disabled = lk; if (els.next2) els.next2.disabled = lk;
    }
    // Cambia la etapa abierta. Solo la persona (barra, «Siguiente», encabezado plegado) o goTo la mueven; draw() y paint() no.
    function setView(n, focusHead) {
      view = n; viewTouched = true; if (n === 1) refreshSafety(); paintSteps();
      if (!focusHead) return;
      var box = els['nstep' + n], h = els['h' + n];
      try { if (box) box.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { /* sin scroll */ }
      try { if (h) h.focus({ preventScroll: true }); } catch (e) { /* sin foco */ }
    }
    // «Para firmar»: ASA y lista de lo que se necesita (servicio, espacios obligatorios de la nota, material).
    // Lectura solo para mostrar el ASA: no toca safetyCtx, safetyPromise ni el estado de la nota (lo que se guarda).
    function loadAsaView() {
      if (asaView.state !== 'idle' || !PS || typeof PS.loadAsa !== 'function' || !c.tenant || !c.patient) return;
      asaView.state = 'loading';
      Promise.resolve().then(function () { return PS.loadAsa(c.tenant, c.patient); }).then(function (a) {
        if (disposed) return; asaView.state = a != null && str(a) !== '' ? 'ok' : 'none'; asaView.value = a; if (host.isConnected) paintAside();
      }, function (e) { if (disposed) return; asaView.state = isNoAccess(e) ? 'denied' : 'error'; if (host.isConnected) paintAside(); });
    }
    // Primera letra en mayúscula para la lista del panel.
    function cap(t) { t = str(t); return t.charAt(0).toUpperCase() + t.slice(1); }
    // Lo que se pide antes de firmar, con la misma fuente del botón (missingList). Lo que ya se cumplió se queda con ✓ mientras se trabaja con la misma plantilla.
    function requiredRows() {
      var pd = procDef(st), miss = missingList();
      if (reqSeen.proc !== pd.id) reqSeen = { proc: pd.id, list: [] };
      miss.forEach(function (m) { if (reqSeen.list.indexOf(m) < 0) reqSeen.list.push(m); });
      return reqSeen.list.map(function (m) { return { t: cap(m), ok: miss.indexOf(m) < 0 }; });
    }
    function paintAside() {
      var T = plantillas(), pd = procDef(st); if (!els.ck || !T || !pd) return;
      // ASA: solo si hay algo que decir (registrado, sin acceso o error); sin registrar o cargando no se muestra.
      var asaTxt = asaView.state === 'ok' ? 'ASA ' + asaView.value : asaView.state === 'denied' ? 'ASA: Sin acceso' : asaView.state === 'error' ? 'ASA: no se pudo cargar' : '';
      els.asa.textContent = asaTxt; els.asa.hidden = !asaTxt || signOpen;
      var items = requiredRows(), miss = missingList();
      if (!items.length) items.push({ t: 'Todo listo', ok: true });
      els.ck.hidden = signOpen;
      els.ck.replaceChildren();
      items.forEach(function (it) {
        var li = el('li', 'nt-ck-i' + (hitOn && !it.ok ? ' is-hit' : '')); li.dataset.ok = String(it.ok);
        li.append(el('span', 'nt-ck-m', it.ok ? '✓' : '○', { 'aria-hidden': 'true' }), el('span', 'nt-sr', it.ok ? 'Listo: ' : 'Falta: '), it.t);
        els.ck.append(li);
      });
      if (els.missing) els.missing.classList.toggle('is-hit', hitOn && miss.length > 0);
    }
    function paintFooter() {
      if (!els.foot) return;
      var miss = missingList(), lock = locked();
      els.foot.hidden = lock || signOpen;
      els.missing.textContent = miss.length ? 'Falta ' + miss.length + ': ' + miss.join(', ') : '✓ Listo para firmar';
      els.missing.dataset.ok = String(!miss.length); els.saveBtn.dataset.ready = String(!miss.length);
      els.footErr.hidden = !(signErr && !signOpen); els.footErr.textContent = signErr && !signOpen ? signErr : '';
      els.saveBtn.textContent = miss.length ? 'Firmar nota · falta ' + miss.length : 'Firmar nota';
      els.saveBtn.disabled = signBusy; els.draftBtn.disabled = signBusy;
      els.draftBtn.textContent = signBusy && !signOpen ? 'Guardando…' : 'Guardar borrador';
      var at = st.note.draftAt ? new Date(st.note.draftAt) : null, hhmm = at && !isNaN(at.getTime()) ? ('0' + at.getHours()).slice(-2) + ':' + ('0' + at.getMinutes()).slice(-2) : '';
      els.draftSaved.textContent = hhmm ? 'Borrador guardado · ' + hhmm : ''; els.draftSaved.hidden = !hhmm;
      [1, 2].forEach(function (n) {
        var d = els['draft' + n], ds = els['draftSaved' + n]; if (!d) return;
        d.hidden = lock || signOpen; d.disabled = signBusy; d.textContent = els.draftBtn.textContent;
        ds.textContent = els.draftSaved.textContent; ds.hidden = d.hidden || !hhmm;
      });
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
        if (frozen()) return;
        var o = st[key]; o.na = !o.na;
        if (o.na && o.text !== undefined) o.text = '';
        if (key === 'materials') o.proposed = false;
        if (o.na && key === 'materials') { o.items = []; aiState = {}; kitPurge(); if (pk && pk.refresh) pk.refresh(); }
        if (o.na && key === 'bp') { o.sys = ''; o.dia = ''; o.proposed = false; }
        changed(); draw();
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
          return { locations: list, location: loc, items: stockItems(r[0], r[1], r[2], todayKey()), names: names, lots: Array.isArray(r[1]) ? r[1] : [] };
        });
      });
    }
    // Lote previsto (solo lectura): con el mismo reparto que el descuento. Los lotes reales se eligen al descontar tras firmar. Sin acceso a inventario o sin lotes, no se muestra nada.
    var lotPrev = { loc: '', lots: null, tried: '' };
    function paintLots() {
      if (!els.matLots) return;
      var m = st.materials, show = canInv && !m.na && !locked() && m.items.length > 0, loc = m.location || (m.items[0] && m.items[0].location_id) || '', lots = null;
      if (show && loc) {
        if (pk && pk.stock && pk.stock.location === loc && pk.stock.lots) lots = pk.stock.lots;
        else if (lotPrev.loc === loc && lotPrev.lots) lots = lotPrev.lots;
        var key = loc + '|' + m.items.map(function (x) { return x.item_id; }).join(',');
        if (!(pk && pk.stock && pk.stock.location === loc) && lotPrev.tried !== key) {
          lotPrev.tried = key;
          Promise.resolve().then(function () { return loadLots(loc); }).then(function (r) { if (disposed) return; lotPrev.loc = loc; lotPrev.lots = Array.isArray(r) ? r : []; if (host.isConnected) paintLots(); }, function () { /* sin lotes: no se muestra nada */ });
        }
      }
      var rows = show && lots ? lotPreview(m.items, lots, todayKey()) : [];
      els.matLots.replaceChildren(); els.matLots.hidden = !rows.length;
      rows.forEach(function (x) { els.matLots.append(el('p', 'nt-lot', 'Lote previsto: ' + x.name + ' · ' + x.text)); });
    }
    function paintMaterialChips() {
      els.matChips.replaceChildren(); els.matChips.hidden = !st.materials.items.length;
      var anyKit = st.materials.items.some(function (x) { return kitQtyOf(x.item_id) > 0; });
      st.materials.items.forEach(function (it) {
        var k = Math.min(kitQtyOf(it.item_id), it.qty), org = itemOrigin(it.item_id), tag = k > 0 ? (k >= it.qty ? CHIP_BY_ORIGIN[org] : CHIP_BY_ORIGIN[org] === 'del kit' ? 'kit + a mano' : CHIP_BY_ORIGIN[org] + ' + a mano') : anyKit ? 'a mano' : '';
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
    // ¿Algún kit puso material? (si no, el material es solo lo que el doctor eligió)
    function kitApplied() { return Object.keys(st.service.kit).some(function (k) { var r = st.service.kit[k]; return !!(r && r.status === 'ok' && (r.c || []).length); }); }
    // ¿Todo lo propuesto viene del historial de la clínica (no de un kit guardado)?
    function histRecs() { return Object.keys(st.service.kit).map(function (k) { return { id: k, rec: st.service.kit[k] }; }).filter(function (x) { return x.rec && x.rec.status === 'ok' && (x.rec.c || []).length; }); }
    function histOnly() { var l = histRecs(); return !!l.length && l.every(function (x) { return x.rec.src === 'history'; }); }
    function histHint() {
      var h = histRecs()[0], sv = h && st.service.items.filter(function (x) { return x.id === h.id; })[0], n = h ? Math.round(num(h.rec.n)) : 0;
      return 'Sugerido por lo que usa la clínica con ' + (sv ? svcLabel(sv) : 'este servicio') + (n > 0 ? ' (' + n + (n === 1 ? ' consulta' : ' consultas') + ')' : '') + '. Se descuenta al firmar.';
    }
    function confirmMatMsg() { return 'Confirma el material ' + (matOrigin() === 'kit' ? 'del kit' : 'sugerido') + ' (toca «Confirmar» o edítalo) antes de firmar: se descuenta del inventario.'; }
    function svcLabel(x) { return x.name || 'Servicio de la cita'; }
    function r3(n) { return Math.round(n * 1000) / 1000; }
    function inSvc(sid) { return st.service.items.some(function (x) { return x.id === sid; }); }
    // Origen de lo que puso este insumo: 'history' (historial de la clínica), 'ai' (sugerencia de IA), 'sug' (ambos) o 'kit' (un kit guardado, aunque haya más).
    function itemOrigin(itemId) { var any = false, kit = false, h = false, a = false; Object.keys(st.service.kit).forEach(function (k) { var r = st.service.kit[k]; (r.c || []).forEach(function (x) { if (x.item_id === itemId && num(x.qty) > 0) { any = true; if (r.src === 'history') h = true; else if (r.src === 'ai') a = true; else kit = true; } }); }); return !any || kit ? 'kit' : h && a ? 'sug' : a ? 'ai' : 'history'; }
    // Origen de todo lo propuesto: 'ai' | 'history' | 'sug' (ambos) | 'kit'.
    function matOrigin() { var l = histRecs(); if (!l.length) return 'kit'; var h = l.some(function (x) { return x.rec.src === 'history'; }), a = l.some(function (x) { return x.rec.src === 'ai'; }), k = l.some(function (x) { return x.rec.src !== 'history' && x.rec.src !== 'ai'; }); return k ? 'kit' : h && a ? 'sug' : a ? 'ai' : 'history'; }
    function matHintText() {
      var o = matOrigin();
      return o === 'history' ? histHint() : o === 'ai' ? 'Sugerido por IA a partir de tu inventario: revisa cantidades. Se descuenta al firmar.' : o === 'sug' ? 'Sugerido por el historial de la clínica y por IA: revisa cantidades. Se descuenta al firmar.' : 'Viene del kit del servicio. Se descuenta al firmar.';
    }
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
      var rec = st.service.kit[sid]; delete st.service.kit[sid]; delete kitBusy[sid]; delete aiState[sid];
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
    // Sin kit: lo que la clínica suele usar con este servicio (RPC nueva). Si no existe o falla, se queda como «sin kit», sin error visible.
    function usualRows(sid) {
      return Promise.resolve().then(function () { return sb().rpc('smyl_service_material_usual', { p_service_id: sid, p_days: 180 }); }).then(function (r) {
        if (r && r.error) throw r.error; var d = r && r.data; return Array.isArray(d) ? d : [];
      }).then(null, function (e) { if (isNoAccess(e)) throw e; return []; });
    }
    function kitLines(rows) {
      return (rows || []).map(function (r) { return { item_id: str(r.item_id), expected_quantity: r3(num(r.expected_quantity)) }; }).filter(function (r) { return r.item_id && r.expected_quantity > 0; })
        .sort(function (a, b) { return a.item_id < b.item_id ? -1 : a.item_id > b.item_id ? 1 : 0; });
    }
    // Suma el kit a la selección: tope = existencia utilizable; sin existencia no se agrega y se avisa.
    function kitAdd(sid, stock, rows, meta) {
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
      st.service.kit[sid] = { status: 'ok', c: contrib, notes: notes, src: meta && (meta.src === 'history' || meta.src === 'ai') ? meta.src : 'kit', n: meta && meta.n ? meta.n : 0 };
    }
    function applyKit(sid) {
      var rec = st.service.kit[sid];
      if (kitBusy[sid] || locked() || !inSvc(sid) || (rec && ['error', 'needloc', 'loading'].indexOf(rec.status) < 0)) return Promise.resolve();
      if (!canInv) { st.service.kit[sid] = { status: 'noaccess', c: [], notes: [KIT_NO_ACCESS] }; persist(); paint(); return Promise.resolve(); }
      var mine = { status: 'loading', c: [], notes: [] }; kitBusy[sid] = true; st.service.kit[sid] = mine; paint();
      return loadStock().then(function (stock) {
        if (!stock.locations.length) return { status: 'noloc', notes: [NO_STOCK_LOCATION_TEXT] };
        if (!stock.location) return { status: 'needloc', notes: ['Elige la ubicación en «Material» y se aplicará el kit'] };
        // Si la lectura de existencias salió bien, la persona tiene inventory.read: un kit vacío es «sin kit», no «sin acceso» (RLS no distingue).
        return kitRows(sid).then(function (rows) {
          if (rows.length) return { status: 'ok', stock: stock, rows: rows, snap: kitLines(rows) };
          return usualRows(sid).then(function (h) {
            var rs = [], n = 0;
            h.forEach(function (x) {
              var id = str(x && x.item_id), q = r3(num(x && x.typical_quantity));
              if (!id || q <= 0 || !stock.items.some(function (i) { return i.item_id === id; })) return;     // sin existencia aquí: se omite en silencio
              rs.push({ item_id: id, expected_quantity: q }); n = Math.max(n, Math.round(num(x.appointments)));
            });
            return rs.length ? { status: 'ok', stock: stock, rows: rs, src: 'history', n: n, snap: [] } : { status: 'nokit', notes: [KIT_NONE], snap: [], loc: stock.location };
          });
        });
      }).then(null, function (e) {
        return isNoAccess(e) ? { status: 'noaccess', notes: [KIT_NO_ACCESS] } : { status: 'error', notes: ['No se pudo leer el kit: ' + friendly(e)] };
      }).then(function (r) {
        if (st.service.kit[sid] !== mine) { if (kitBusy[sid]) delete kitBusy[sid]; return; }     // se quitó el servicio, se reinició o esta vista ya no es la activa
        delete kitBusy[sid];
        if (disposed || !host.isConnected || !inSvc(sid)) { delete st.service.kit[sid]; return; }
        if (r.snap) kitSnap[sid] = r.snap;
        if (r.status === 'ok') { kitAdd(sid, r.stock, r.rows, r); if (r.src === 'history') st.service.kit[sid].notes = []; } else st.service.kit[sid] = r.loc ? { status: r.status, c: [], notes: r.notes, loc: r.loc } : { status: r.status, c: [], notes: r.notes };
        persist(); paint(); if (pk && pk.paintList) pk.paintList();
      });
    }
    /* ---------- «Sugerir material con IA» (solo a pedido) ---------- */
    function canAi() { var s = sb(); return !!(canInv && s && s.functions && typeof s.functions.invoke === 'function'); }
    function aiLoc(sid) { var rec = st.service.kit[sid]; return st.materials.location || (rec && rec.loc) || ''; }
    // Solo cuando el servicio quedó «sin kit» (ni kit ni historial útil) y ya hay ubicación; nunca con «sin acceso».
    function aiOffer(sid) { var rec = st.service.kit[sid]; return !!(rec && rec.status === 'nokit' && canAi() && aiLoc(sid) && !frozen() && !st.materials.na && inSvc(sid)); }
    // supabase-js deja el cuerpo de una respuesta HTTP de error en error.context (un Response): se lee sin confiar en que exista.
    function aiErrBody(e) {
      var ctx = e && e.context;
      if (ctx && typeof ctx.json === 'function') return Promise.resolve().then(function () { return ctx.json(); }).then(function (b) { return b && typeof b === 'object' ? b : {}; }, function () { return {}; });
      return Promise.resolve(ctx && typeof ctx === 'object' ? ctx : {});
    }
    function aiFailText(b) {
      var msg = b && typeof b.error === 'string' ? b.error.trim().slice(0, 240) : '', code = b && typeof b.code === 'string' ? b.code : '';
      return msg || AI_ERRORS[code] || AI_FAIL;
    }
    function suggestAi(sid) {
      var rec = st.service.kit[sid], loc = aiLoc(sid), cur = aiState[sid];
      if (!aiOffer(sid) || (cur && cur.loading)) return Promise.resolve();
      var mine = { loading: true, msg: '', tone: '' }; aiState[sid] = mine; paint();
      var live = function () { return aiState[sid] === mine && st.service.kit[sid] === rec && inSvc(sid) && aiLoc(sid) === loc && !frozen() && !st.materials.na && !disposed && host.isConnected; };
      return Promise.resolve().then(function () { return sb().functions.invoke('material-suggest', { body: { service_id: sid, location_id: loc } }); }).then(function (r) {
        var d = r && r.data;
        if (r && r.error) return aiErrBody(r.error).then(function (b) { return { fail: b }; });
        if (d && d.ok === true && Array.isArray(d.items)) return { items: d.items };
        return { fail: d && typeof d === 'object' ? d : {} };
      }, function (e) { return aiErrBody(e).then(function (b) { return { fail: b }; }); }).then(function (r) {
        if (r.fail || !live()) return r;
        return loadStock(loc).then(function (stock) { r.stock = stock; return r; });
      }).then(null, function () { return { fail: {} }; }).then(function (r) {
        if (aiState[sid] !== mine) return;
        if (!live()) { delete aiState[sid]; if (!disposed && host.isConnected) paint(); return; }
        if (r.fail) { aiState[sid] = { loading: false, msg: aiFailText(r.fail), tone: 'err' }; paint(); return; }
        var rows = [], seen = {};
        r.items.forEach(function (x) {
          var id = str(x && x.item_id), q = r3(num(x && x.quantity));
          if (!id || q <= 0 || !r.stock || r.stock.location !== loc || !r.stock.items.some(function (i) { return i.item_id === id; })) return;     // sin existencia aquí: se omite en silencio
          if (seen[id] !== undefined) rows[seen[id]].expected_quantity = r3(rows[seen[id]].expected_quantity + q); else { seen[id] = rows.length; rows.push({ item_id: id, expected_quantity: q }); }
        });
        if (rows.length) { kitAdd(sid, r.stock, rows, { src: 'ai' }); st.service.kit[sid].notes = []; }
        if (!rows.length || !st.service.kit[sid].c.length) { st.service.kit[sid] = rec; aiState[sid] = { loading: false, msg: AI_NONE, tone: '' }; paint(); return; }
        delete aiState[sid]; persist(); paint(); if (pk && pk.paintList) pk.paintList();
      });
    }
    // Botón (o aviso) por servicio en «sin kit»; se usa en la nota de servicios y en la hoja de material.
    function paintAiBox(box, append) {
      if (!append) box.replaceChildren();
      var many = st.service.items.length > 1;
      st.service.items.forEach(function (x) {
        var a = aiState[x.id], offer = aiOffer(x.id); if (!offer && !(a && !a.loading && a.msg && st.service.kit[x.id] && st.service.kit[x.id].status === 'nokit')) return;
        if (offer) {
          var b = btn(a && a.loading ? 'Buscando sugerencia…' : 'Sugerir material con IA' + (many ? ' (' + svcLabel(x) + ')' : ''), 'pc-btn pc-step-btn pc-ai-btn', function () { suggestAi(x.id); });
          b.disabled = !!(a && a.loading); b.dataset.aiSvc = x.id; if (many) b.setAttribute('aria-label', 'Sugerir material con IA para ' + svcLabel(x)); box.append(b);
        }
        if (a && !a.loading && a.msg) box.append(el('p', a.tone === 'err' ? 'pc-err' : 'pc-hint', (many ? svcLabel(x) + ': ' : '') + a.msg, { 'data-ai-note': a.tone || 'info' }));
      });
      if (!append) box.hidden = !box.firstChild;
    }
    function applyKits() { return Promise.all(st.service.items.map(function (x) { return applyKit(x.id); })); }
    function addService(row) {
      var s0 = st.service; if (frozen() || s0.items.length >= MAX_SERVICES || inSvc(row.id)) return;
      if (!s0.items.length) svcForce = false;
      s0.items.push({ id: row.id, name: str(row.name) }); s0.proposed = false; st.message = ''; var g = followService(), m = st.message; changed(); st.message = m; if (g) draw(); else paint(); applyKit(row.id);
    }
    function removeService(id) {
      if (frozen()) return;
      st.service.items = st.service.items.filter(function (x) { return x.id !== id; }); st.service.proposed = false;
      kitDrop(id); st.message = ''; var g = followService(), m = st.message; changed(); st.message = m; if (g) draw(); else paint(); if (pk && pk.refresh) pk.refresh();
    }
    function planSurfaces() { var T = plantillas(); return plan ? (T ? T.SURFACES.filter(function (k) { return plan.surfaces.indexOf(k) >= 0; }) : plan.surfaces) : []; }
    function planLine() {
      var teeth = plan.teeth.slice().sort(function (a, b) { return Number(a) - Number(b); }), sf = planSurfaces();
      return 'Parte del plan: ' + plan.label + (teeth.length ? ' · ' + (teeth.length > 1 ? 'piezas ' : 'pieza ') + teeth.join(', ') : '') + (sf.length ? ' · caras ' + sf.join('-') : '');
    }
    // La casilla «Esta consulta realiza…»: marcada por omisión; una vez ligada (primer guardado con la ejecución) queda fija.
    // Solo se puede ligar en el alta de la nota: si ya se guardó (borrador con revisión o descuento hecho) sin la parte, ya no se promete «realizada».
    function noteSaved() { return !!st.materials.noteSaved || st.note.revision != null; }
    function planWanted() { return !!plan && (st.plan.linked || (!st.plan.off && !noteSaved())); }
    // Una sola vez por parte: servicio (si no hay), pieza y caras (si están vacías), como «propuesto» para que el doctor lo confirme. Nunca pisa lo que ya puso.
    function seedPlan(retry) {
      if (!plan || locked() || signBusy) return false;
      var first = st.plan.executionId !== plan.executionId;
      if (retry ? !planPending : !first) return false;
      planPending = false;
      if (first) st.plan = { executionId: plan.executionId, linked: false, off: false };
      var svcChanged = false, T = plantillas(), PS = safety();
      if (first && plan.serviceId && !st.service.items.length) { st.service.items.push({ id: plan.serviceId, name: '' }); st.service.seeded = true; svcChanged = true; }
      if (svcChanged) { var f0 = catalog.rows.filter(function (y) { return y.id === plan.serviceId; })[0]; if (f0) st.service.items[0].name = str(f0.name); followService(); }
      var pd = procDef(st), seeded = false;
      if (plan.teeth.length && !str(st.site.tooth).trim() && !(pd && pd.site === 'scope')) {
        var tx = PS && PS.formatTeeth ? PS.formatTeeth(plan.teeth) : plan.teeth.join(', ');
        if (tx) { st.site.tooth = tx; st.site.confirmed = false; st.site.at = null; st.site.proposed = true; seeded = true; }
      }
      var sf = planSurfaces();
      if (sf.length && !st.proc.surfaces.length) {
        if (pd && pd.site === 'teeth_surfaces') { st.proc.surfaces = sf; st.site.proposed = true; seeded = true; }
        else if (catalog.status === 'idle' || catalog.status === 'loading') planPending = true;
      }
      if (plan.teeth.length && !str(st.site.tooth).trim() && (catalog.status === 'idle' || catalog.status === 'loading')) planPending = true;
      persist();
      if (svcChanged) applyKit(plan.serviceId);
      return svcChanged || seeded;
    }
    function setPlanItem(res) {
      if (disposed) return;
      var r0 = res && typeof res === 'object' && ('item' in res || 'notice' in res) ? res : { item: res, notice: '' };
      plan = cleanPlan(r0.item); planNotice = plan ? '' : str(r0.notice);
      if (plan) seedPlan(false);
      if (host.isConnected) draw();
    }
    // Servicio de la cita de hoy: se toma una sola vez y llega ya elegido (el doctor lo revisa en la hoja de firma: «Al firmar queda por cobrar: …»).
    function seedService() {
      var s0 = st.service, a = appt(); if (s0.seeded || !a) return;
      s0.seeded = true;
      if (a.serviceId && !s0.items.length) { s0.items.push({ id: a.serviceId, name: '' }); }
      persist();
    }
    function ensureCatalog() {
      if (catalog.status !== 'idle') return;
      if (!root.sb) { catalog.status = 'error'; return; }
      catalog.status = 'loading';
      // consulta_tipo (20270122100000) y en_consulta (20270123120000): sin las columnas se lee el catálogo como antes.
      function read(cols) { return Promise.resolve(sb().from('smyl_services').select(cols).eq('tenant_id', c.tenant).eq('active', true)); }
      // consulta_defaults y next_visit_days («lo de siempre» y próxima cita sugerida): si aún no existen se lee como antes.
      function noColumn(e) { return !!e && (e.code === '42703' || e.code === 'PGRST204' || /consulta_tipo|en_consulta|consulta_defaults|next_visit_days/i.test(str(e.message) + ' ' + str(e.details))); }
      read('id,name,active,category,consulta_tipo,en_consulta,consulta_defaults,next_visit_days').then(function (r) {
        if (r && r.error && noColumn(r.error)) return read('id,name,active,category,consulta_tipo,en_consulta').then(function (r1) {
          if (r1 && r1.error && noColumn(r1.error)) return read('id,name,active,category,consulta_tipo').then(function (r2) { return r2 && r2.error && noColumn(r2.error) ? read('id,name,active,category') : r2; });
          return r1;
        });
        return r;
      }).then(function (r) {
        if (r && r.error) throw r.error;
        catalog.rows = ((r && r.data) || []).filter(function (x) { return x && x.id && x.active !== false; }).sort(function (a, b) { return str(a.name).localeCompare(str(b.name)); });
        catalog.status = 'ok';
        // Categorías propias de la clínica (smyl_service_categories, migración 20270126100000): sin la tabla se usan las 14 de siempre.
        return Promise.resolve(sb().from('smyl_service_categories').select('key,name,sort_order,hidden').eq('tenant_id', c.tenant)).then(function (rc) { catalog.cats = rc && !rc.error && Array.isArray(rc.data) ? rc.data : []; }, function () { catalog.cats = []; });
      }).then(function () {
        st.service.items.forEach(function (x) { if (!x.name) { var f = catalog.rows.filter(function (y) { return y.id === x.id; })[0]; if (f) x.name = str(f.name); } });
      }).then(null, function (e) { catalog.status = isNoAccess(e) ? 'noaccess' : 'error'; }).then(function () { if (disposed || !host.isConnected) return; if (!viewTouched) view = 0; if (frozen()) { paint(); return; } if (st.service.items.length && followService()) { persist(); draw(); } else if (reguess()) { persist(); draw(); } else paint(); if (planPending && seedPlan(true)) { persist(); draw(); } });
    }
    // Formato de nota que daría un servicio (lo decide procedureFor: «Tipo de consulta» del servicio y, si no, su nombre).
    function formatLabel(svc) { var T = plantillas(); if (!T) return ''; var id = T.procedureFor(svc); return id === 'otro' ? 'Nota libre' : T.PROCEDURES[id].label; }
    function svcRow(x) { var f = catalog.rows.filter(function (y) { return y.id === x.id; })[0]; return { id: x.id, name: str(x.name) || (f ? str(f.name) : ''), consulta_tipo: f ? f.consulta_tipo : null }; }
    // Categorías de la clínica (las mismas de Servicios, en su orden). Una clave desconocida o vacía cae en «Otros».
    function categoryList() { var M = root.SmylServiceCatalogModel; return M && M.mergeCategories ? M.mergeCategories(catalog.cats) : [{ key: 'other', name: 'Otros', hidden: false }]; }
    function catKey(row) { var k = str(row && row.category), l = categoryList(); for (var i = 0; i < l.length; i++) if (l[i].key === k) return k; return 'other'; }
    function catLabel(k) { var l = categoryList(); for (var i = 0; i < l.length; i++) if (l[i].key === k) return l[i].name; return 'Otros'; }
    // Pestañas: «★ Frecuentes» (servicios con en_consulta) solo si hay alguno; luego solo las categorías con servicios activos.
    function svcTabs() {
      var tabs = [], rows = catalog.rows;
      if (rows.some(function (f) { return f.en_consulta === true; })) tabs.push({ key: 'fav', label: '★ Frecuentes' });
      categoryList().forEach(function (cat) { if (!cat.hidden && rows.some(function (f) { return catKey(f) === cat.key; })) tabs.push({ key: cat.key, label: cat.name }); });
      return tabs;
    }
    // Pestaña inicial: Frecuentes si hay; si no, la categoría del servicio de la cita; si no, la primera.
    function defaultTab(tabs) {
      if (!tabs.length) return 'search';
      if (tabs[0].key === 'fav') return 'fav';
      var a = appt(), f = a && a.serviceId ? catalog.rows.filter(function (y) { return y.id === a.serviceId; })[0] : null;
      if (f) { var k = catKey(f); if (tabs.some(function (t) { return t.key === k; })) return k; }
      return tabs[0].key;
    }
    function svcOptRow(f) { return { id: f.id, name: str(f.name), consulta_tipo: f.consulta_tipo }; }
    function toggleOpt(r) { if (frozen()) return; if (inSvc(r.id)) removeService(r.id); else addService({ id: r.id, name: r.name }); }
    function paintServiceBrowser() {
      var box = els.svcBrowser, tabsBox = els.svcTabs, list = els.svcOpts, q = els.svcQ, say = els.svcStatus;
      var ok = catalog.status === 'ok' && catalog.rows.length;
      var msg = catalog.status === 'loading' || catalog.status === 'idle' ? 'Cargando servicios…' : catalog.status === 'noaccess' ? 'Sin acceso al catálogo' : catalog.status === 'error' ? 'Sin acceso al catálogo (no se pudo cargar)' : !catalog.rows.length ? 'El catálogo no tiene servicios activos' : '';
      els.svcMsg.textContent = msg; els.svcMsg.hidden = !msg;
      tabsBox.replaceChildren(); list.replaceChildren(); say.hidden = true;
      tabsBox.hidden = q.hidden = !ok; if (!ok) { q.hidden = true; return; }
      var tabs = svcTabs();
      if (!svcTab || (svcTab !== 'search' && !tabs.some(function (t) { return t.key === svcTab; }))) svcTab = defaultTab(tabs);
      tabs.concat([{ key: 'search', label: '⌕ Buscar' }]).forEach(function (t) {
        var on = svcTab === t.key, b = btn(t.label, 'nt-svc-tab' + (on ? ' is-sel' : '') + (t.key === 'search' ? ' nt-svc-tab-s' : ''), function () { svcTab = t.key; if (t.key === 'search') { paintServiceBrowser(); try { q.focus(); } catch (e) { /* sin foco */ } } else paintServiceBrowser(); });
        b.setAttribute('aria-pressed', String(on)); b.setAttribute('data-tab', t.key); b.disabled = frozen(); tabsBox.append(b);
      });
      q.hidden = svcTab !== 'search'; q.disabled = frozen();
      if (st.service.items.length >= MAX_SERVICES) { say.textContent = 'Máximo ' + MAX_SERVICES + ' servicios.'; say.hidden = false; }
      var rows, term = plain(q.value.trim());
      if (svcTab === 'search') {
        if (!term) { say.textContent = 'Escribe el nombre del servicio.'; say.hidden = false; return; }
        rows = catalog.rows.filter(function (f) { return plain(f.name).indexOf(term) >= 0; });
        if (!rows.length) { say.textContent = 'Ningún servicio coincide con «' + q.value.trim() + '».'; say.hidden = false; return; }
      } else rows = catalog.rows.filter(function (f) { return svcTab === 'fav' ? f.en_consulta === true : catKey(f) === svcTab; });
      if (rows.length > 30) { say.textContent = (say.hidden ? '' : say.textContent + ' ') + 'Mostrando 30 de ' + rows.length + ': escribe para buscar.'; say.hidden = false; }
      rows.slice(0, 30).forEach(function (f) {
        var r = svcOptRow(f), on = inSvc(r.id), o = btn('', 'nt-svc-opt' + (on ? ' is-on' : ''), function () { toggleOpt(r); });
        o.append(el('span', 'nt-opt-n', r.name), el('span', 'nt-opt-f', (svcTab === 'search' ? catLabel(catKey(f)) + ' · ' : '') + formatLabel(r)));
        o.setAttribute('aria-pressed', String(on)); o.setAttribute('data-svc', r.id); o.disabled = frozen(); list.append(o);
      });
    }
    function paintServiceChips() {
      // La lista del catálogo solo se abre si se pide: con servicio de la cita se ve solo ese; sin servicio, un botón «Elegir servicio».
      var items = st.service.items, open = svcForce, a = appt();
      els.svcBrowser.hidden = !open; els.svcRow.hidden = false; els.svcChange.hidden = open; els.svcDone.hidden = !open;
      els.svcChange.textContent = items.length ? '+ Otro servicio' : 'Elegir servicio'; els.svcDone.textContent = items.length ? 'Listo' : 'Cerrar';
      els.svcChange.disabled = frozen();
      els.svcChips.replaceChildren();
      items.forEach(function (x) {
        var r = svcRow(x), chip = btn(r.name || 'Servicio de la cita', 'pc-btn nt-svc-chip pc-svc-chip', function () { removeService(x.id); });
        chip.append(el('span', 'nt-chip-x', ' ✕')); chip.dataset.svcName = r.name || 'Servicio de la cita';
        chip.setAttribute('aria-label', 'Quitar ' + (r.name || 'servicio de la cita')); chip.disabled = frozen();
        if (a && a.serviceId && x.id === a.serviceId) els.svcChips.append(el('span', 'nt-svc-cita', 'De la cita:'));
        els.svcChips.append(chip);
      });
      if (open) paintServiceBrowser(); else els.svcMsg.hidden = true;
      if (els.hintQue) els.hintQue.hidden = !!items.length;
      els.svcNotes.replaceChildren();
      items.forEach(function (x) {
        var rec = st.service.kit[x.id]; if (!rec) return;
        var lines = rec.status === 'loading' ? ['Buscando el kit…'] : rec.notes.slice();
        if (rec.status === 'ok' && (rec.c || []).length) lines.unshift(rec.src === 'ai' ? 'Material sugerido por IA: confírmalo en «Material»' : rec.src === 'history' ? 'Material sugerido por lo que usa la clínica' + (num(rec.n) > 0 ? ' (' + Math.round(num(rec.n)) + (Math.round(num(rec.n)) === 1 ? ' consulta' : ' consultas') + ')' : '') + ': confírmalo en «Material»' : 'Material del kit agregado: confírmalo en «Material»');
        lines.forEach(function (t) { var p = el('p', 'pc-hint pc-kit-note', svcLabel(x) + ': ' + t, { 'data-kit-note': rec.status }); els.svcNotes.append(p); });
        if (rec.status === 'error') els.svcNotes.append(btn('Reintentar kit', 'pc-btn pc-step-btn', function () { applyKit(x.id); }));
      });
      paintAiBox(els.svcNotes, true);
    }
    function buildPicker(box) {
      pk = { stock: null, status: 'idle', query: '', refresh: null };
      var status = el('p', 'pc-hint', '', { role: 'status' }), locWrap = el('label', 'pc-field'), locSel = el('select', 'pc-input');
      locWrap.append(el('span', null, 'Ubicación del material'), locSel); locWrap.hidden = true;
      var search = el('input', 'pc-input', null, { type: 'search', placeholder: 'Buscar material por nombre', 'aria-label': 'Buscar material', autocomplete: 'off' });
      var listBox = el('div', 'pc-mlist', null, { role: 'list' });
      box.append(status, locWrap, search, listBox);   // el único «Listo» es el del encabezado de «Material de hoy»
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

    /* ---------- Ventana de cada espacio (popover; hoja inferior en pantallas angostas) ---------- */
    function focusBlank(id) { var b = findBlank(id); if (b) b.focus(); }
    function closePop(refocus) {
      var p = pop; if (!p) return; pop = null;
      document.removeEventListener('pointerdown', p.onDown, true); document.removeEventListener('keydown', p.onKey, true);
      root.removeEventListener('resize', p.onMove); document.removeEventListener('scroll', p.onMove, true);
      if (p.node.parentNode) p.node.remove(); if (p.scrim && p.scrim.parentNode) p.scrim.remove();
      if (p.anchor && p.anchor.setAttribute) { p.anchor.setAttribute('aria-expanded', 'false'); p.anchor.classList.remove('is-open'); }
      if (p.id && els.paper) { var b = findBlank(p.id); if (b) { b.setAttribute('aria-expanded', 'false'); b.classList.remove('is-open'); } }
      if (refocus && p.id) { if (p.own) p.anchor.focus(); else focusBlank(p.id); }
    }
    function placePop() {
      if (!pop) return;
      if (!host.isConnected) { closePop(false); return; }
      var n = pop.node, a = pop.anchor; if (n.classList.contains('is-sheet') || n.classList.contains('is-inline')) return;
      var r = a.getBoundingClientRect(), vw = root.innerWidth || 800, vh = root.innerHeight || 600, w = n.offsetWidth, h = n.offsetHeight;
      var left = Math.max(8, Math.min(r.left, vw - w - 8)), top = r.bottom + 6;
      if (top + h > vh - 8 && r.top - h - 6 >= 8) top = r.top - h - 6;
      n.style.left = left + 'px'; n.style.top = Math.max(8, Math.min(top, vh - h - 8)) + 'px';
    }
    function popItems(node) { return [].slice.call(node.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled])')); }
    function openPop(anchor, id, title, fill, opts) {
      closePop(false);
      // El odontograma (ventana ancha) se abre dentro de la tarjeta, debajo de la nota o de «Seguridad», para no tapar la barra de etapas ni la nota. En celular sigue siendo hoja desde abajo.
      var sheet = narrow(), host2 = !sheet && opts && opts.wide && anchor.closest ? anchor.closest('.nt-paper, .nt-optrow, .nt-safety') : null;
      var node = el('div', 'nt-pop' + (sheet ? ' is-sheet' : '') + (host2 ? ' is-inline' : '') + (opts && opts.wide ? ' nt-pop-wide' : ''), null, { role: 'dialog', 'aria-label': title, tabindex: '-1' });
      var body = el('div', 'nt-pop-b'); node.append(el('div', 'nt-pop-h', title), body);
      var scrim = sheet ? el('div', 'nt-scrim') : null;
      // own: el botón que la abrió no es un espacio de la nota (p. ej. la pieza en «Antes»): el foco vuelve a él y paintNote no la re-ancla.
      pop = { id: id, anchor: anchor, node: node, scrim: scrim, body: body, own: !!(els.safeSite && anchor === els.safeSite) };
      var p = pop;
      p.onDown = function (e) { if (!node.contains(e.target) && !(p.anchor && p.anchor.contains(e.target))) closePop(false); };
      p.onKey = function (e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePop(true); return; }
        if (e.key === 'Tab' && node.contains(document.activeElement)) {
          var its = popItems(node), first = its[0], last = its[its.length - 1];
          if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
        if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && node.contains(document.activeElement) && document.activeElement.classList.contains('nt-opt')) {
          var opts2 = [].slice.call(node.querySelectorAll('.nt-opt')), i = opts2.indexOf(document.activeElement);
          e.preventDefault(); opts2[(i + (e.key === 'ArrowDown' ? 1 : opts2.length - 1)) % opts2.length].focus();
        }
      };
      p.onMove = function () { placePop(); };
      document.addEventListener('pointerdown', p.onDown, true); document.addEventListener('keydown', p.onKey, true);
      root.addEventListener('resize', p.onMove); document.addEventListener('scroll', p.onMove, true);
      fill(body, p);
      if (scrim) document.body.append(scrim);
      if (host2 && host2.classList.contains('nt-safety')) host2.append(node); else if (host2) (els.optRow || host2).after(node); else document.body.append(node);
      anchor.setAttribute('aria-expanded', 'true'); anchor.classList.add('is-open');
      placePop();
      if (host2) { try { node.scrollIntoView({ block: 'nearest' }); } catch (e) { /* sin scroll */ } }
      var first = node.querySelector('.nt-opt.is-on, .nt-opt, [data-pop-focus], textarea, input') || node;
      try { first.focus({ preventScroll: true }); } catch (e) { first.focus(); }
      return p;
    }
    function doneBtn() { return btn('Listo', 'pc-btn pc-primary nt-done', function () { closePop(true); }); }
    // Lista de una sola elección: ✓ en la elegida; tocarla otra vez la quita.
    function listPop(anchor, id, title, items, selected, pick) {
      openPop(anchor, id, title, function (body) {
        var box = el('div', 'nt-list', null, { role: 'listbox', 'aria-label': title });
        items.forEach(function (it) {
          var on = it.value === selected, b = el('button', 'nt-opt' + (on ? ' is-on' : ''), it.label, { type: 'button', role: 'option', 'aria-selected': String(on) });
          b.addEventListener('click', function () { pick(it.value === selected && !it.keep ? '' : it.value); });
          box.append(b);
        });
        body.append(box);
      });
    }
    function checkPop(anchor, f) {
      openPop(anchor, f.key, f.label, function (body) {
        var box = el('div', 'nt-list', null, { role: 'group', 'aria-label': f.label });
        f.options.forEach(function (opt) {
          var cur = Array.isArray(st.proc.values[f.key]) ? st.proc.values[f.key] : [], on = cur.indexOf(opt) >= 0;
          var b = el('button', 'nt-opt nt-check' + (on ? ' is-on' : ''), opt, { type: 'button', role: 'checkbox', 'aria-checked': String(on) });
          b.addEventListener('click', function () {
            var v = st.proc.values, a = Array.isArray(v[f.key]) ? v[f.key].slice() : [], at = a.indexOf(opt);
            if (at >= 0) a.splice(at, 1); else a.push(opt);
            v[f.key] = a; touch(); st.did.proposed = false; changed();
            var now = a.indexOf(opt) >= 0; b.classList.toggle('is-on', now); b.setAttribute('aria-checked', String(now));
          });
          box.append(b);
        });
        body.append(box, doneBtn());
      });
    }
    function textPop(anchor, b) {
      var long = b.kind === 'comment' || b.field === 'que', key = b.kind === 'comment' ? 'observaciones' : b.field;
      openPop(anchor, b.id, b.label, function (body) {
        var i = el(long ? 'textarea' : 'input', 'pc-input nt-text', null, { 'aria-label': b.label, 'data-pop-focus': '' });
        i.maxLength = long ? MAX_DID : 120; i.value = str(st.proc.values[key]);
        if (long) { i.rows = 4; i.placeholder = b.kind === 'comment' ? 'Algo que no cupo arriba…' : 'Ej. Se realizó la apertura cameral.'; } else i.placeholder = 'Ej. MB 20, DB 19';
        i.addEventListener('input', function () { touch(); st.proc.values[key] = i.value; st.did.proposed = false; changed(); });
        body.append(i, doneBtn());
      });
    }
    function setScope(area) {
      touch(); st.proc.scope = area; st.site.tooth = area; st.site.confirmed = false; st.site.at = null; st.site.proposed = false; changed();
    }
    function scopePop(anchor) {
      var cur = st.site.tooth.trim() || BOCA;
      listPop(anchor, 'scope', 'Zona tratada', [BOCA].concat(plantillas().SCOPES).map(function (a) { return { value: a, label: a, keep: true }; }), cur, function (v) { setScope(v || BOCA); closePop(true); });
    }
    function clearSite() { st.site.confirmed = false; st.site.at = null; st.site.proposed = false; }
    // Odontograma en una ventana pequeña: solo aparece al tocar la pieza. Varias piezas; en resina, las caras tratadas.
    function sitePop(anchor, b) {
      var pd = procDef(st), surf = pd.site === 'teeth_surfaces', other = pd.id === 'otro';
      openPop(anchor, b.id, surf ? 'Pieza y caras' : other ? 'Pieza o zona' : 'Pieza', function (body) {
        var mapHost = el('div', 'pc-map'), planHost = el('div', 'pc-plan-pick', null, { role: 'group', 'aria-label': 'Piezas del plan' }), surfBox = null;
        // Tocar una pieza (en el mapa o en «Del plan:») hace lo mismo: elegirla o quitarla.
        function pickTooth(id) { if (frozen()) return; st.site.tooth = PS.toggleTooth(st.site.tooth, id); clearSite(); changed(); drawMap(); placePop(); }
        function planTeeth() { return plan && plan.teeth ? plan.teeth.slice().sort(function (a, b) { return Number(a) - Number(b); }) : []; }
        function drawMap() {
          if (!root.SmylToothMap || !PS) { mapHost.replaceChildren(el('p', 'pc-hint', 'El odontograma no está disponible: recarga la página.')); planHost.hidden = true; return; }
          var sel = PS.parseTeeth(st.site.tooth), pt = st.plan.off ? [] : planTeeth(), all = sel.concat(pt);
          var hasPrimary = all.some(function (x) { return /^[5-8]/.test(x); }), hasPerm = all.some(function (x) { return /^[1-4]/.test(x); });
          // Sin una dentición registrada para el paciente se muestra la permanente; una pieza temporal ya elegida (o del plan) nunca se oculta.
          var mode = hasPrimary ? (hasPerm ? 'mixed' : 'primary') : 'permanent', set = {}, inPlan = {}; sel.forEach(function (x) { set[x] = 1; }); pt.forEach(function (x) { inPlan[x] = 1; });
          root.SmylToothMap.render(mapHost, { dentition: mode, layout: 'rows', state: function (id) {
              return { selected: !!set[id], className: (set[id] ? 'pc-tooth-on' : '') + (inPlan[id] ? ' pc-tooth-plan' : ''), label: (set[id] ? 'Elegida' : 'Sin elegir') + (inPlan[id] ? ' · en el plan' : '') };
            }, onSelect: pickTooth });
          planHost.replaceChildren(); planHost.hidden = !pt.length;
          if (pt.length) {
            planHost.append(el('span', null, 'Del plan:'));
            pt.forEach(function (id) {
              var x = btn(id + ' · ' + plan.label, 'pc-btn pc-plan-tooth', function () { pickTooth(id); });
              x.dataset.planTooth = id; x.setAttribute('aria-pressed', String(!!set[id])); x.disabled = frozen(); planHost.append(x);
            });
          }
        }
        body.append(planHost, mapHost); drawMap();
        if (surf) {
          surfBox = el('div', 'nt-surf', null, { role: 'group', 'aria-label': 'Caras tratadas' }); surfBox.append(el('span', 'nt-surf-k', 'Caras'));
          plantillas().SURFACES.forEach(function (s) {
            var on = st.proc.surfaces.indexOf(s) >= 0, x = btn(s, 'pc-btn pc-surf-b', function () {
              if (frozen()) return; var i = st.proc.surfaces.indexOf(s); if (i >= 0) st.proc.surfaces.splice(i, 1); else st.proc.surfaces.push(s); touch(); st.did.proposed = false; changed();
              x.setAttribute('aria-pressed', String(st.proc.surfaces.indexOf(s) >= 0));
            });
            x.setAttribute('aria-pressed', String(on)); x.setAttribute('aria-label', 'Cara ' + (s === 'L/P' ? 'lingual o palatina' : s === 'M' ? 'mesial' : s === 'O' ? 'oclusal' : s === 'D' ? 'distal' : 'vestibular')); surfBox.append(x);
          });
          body.append(surfBox);
        }
        if (other) {
          var zones = el('div', 'nt-zones', null, { role: 'group', 'aria-label': 'O elige una zona' });
          PS.AREAS.forEach(function (a) { zones.append(btn(a, 'pc-btn nt-zone', function () { st.site.tooth = a; clearSite(); changed(); drawMap(); })); });
          body.append(el('p', 'pc-hint', 'O una zona:'), zones);
        }
        body.append(doneBtn());
        if (b.id === 'surfaces' && surfBox) { var f1 = surfBox.querySelector('button'); if (f1) f1.setAttribute('data-pop-focus', ''); }
      }, { wide: true });
    }
    // Anestesia: anestésico + cartuchos en la misma ventana; la dosis máxima se calcula si se conoce el peso.
    function weightKnown() { var w = safetyCtx && safetyCtx.weightKg != null ? safetyCtx.weightKg : Number(st.sign.weight); return isFinite(w) && w > 0 ? w : null; }
    function anesPop(anchor, b) {
      var pd = procDef(st), a = st.anesthesia, max = PS ? PS.MAX_CARTRIDGES : 12;
      ensureSafety();
      openPop(anchor, b.id === 'carts' ? 'carts' : 'agent', 'Anestesia', function (body) {
        function render() {
          body.replaceChildren();
          var items = (PS ? PS.ANESTHETICS : []).map(function (x) { return { value: x.id, label: x.short, keep: true }; });
          items.unshift({ value: 'none', label: 'Sin anestesia', keep: true });
          var cur = a.none ? 'none' : a.agent, box = el('div', 'nt-list', null, { role: 'listbox', 'aria-label': 'Anestésico' });
          items.forEach(function (it) {
            var on = it.value === cur, o = el('button', 'nt-opt' + (on ? ' is-on' : ''), it.label, { type: 'button', role: 'option', 'aria-selected': String(on) });
            o.addEventListener('click', function () {
              if (frozen()) return; st.did.proposed = false;
              if (it.value === 'none') { a.none = true; a.agent = ''; a.carts = null; a.technique = ''; a.proposed = false; a.at = nowIso(); changed(); closePop(true); return; }
              a.none = false; a.agent = it.value; a.proposed = false; a.at = nowIso(); if (!a.carts) a.carts = 1; changed(); render();
              var again = body.querySelector('.nt-opt.is-on'); if (again) again.focus();
            });
            box.append(o);
          });
          body.append(box);
          var step = el('div', 'pc-step-count nt-carts'), cart = el('strong', null, a.carts ? String(a.carts) : '—', { 'data-pc-carts': '' });
          var bump = function (d) { return function () { if (frozen() || a.none || !a.agent) return; a.carts = Math.max(1, Math.min(max, (a.carts || 0) + d)); a.proposed = false; a.at = nowIso(); changed(); render(); var f = body.querySelector(d > 0 ? '[aria-label="Más cartuchos"]' : '[aria-label="Menos cartuchos"]'); if (f) f.focus(); }; };
          var minus = btn('−', 'pc-btn pc-round', bump(-1)), plus = btn('+', 'pc-btn pc-round', bump(1));
          minus.setAttribute('aria-label', 'Menos cartuchos'); plus.setAttribute('aria-label', 'Más cartuchos'); minus.disabled = a.none || !a.agent; plus.disabled = a.none || !a.agent;
          step.append(el('span', null, 'Cartuchos'), minus, cart, plus); body.append(step);
          if (a.agent && PS) {
            var w = weightKnown(), d = PS.dose(a.agent, a.carts, w), ag = PS.ANESTHETICS.filter(function (x) { return x.id === a.agent; })[0];
            var info = el('p', 'pc-hint nt-dose', d.cartridges + (d.cartridges === 1 ? ' cartucho' : ' cartuchos') + ' · ' + d.mg + ' mg' + (d.maxMg ? ' · máximo para ' + w + ' kg: ' + Math.round(d.maxMg) + ' mg' : ''));
            body.append(info);
            if (d.level === 'over') body.append(el('p', 'pc-err nt-warn', 'Supera la dosis máxima recomendada para el peso del paciente (' + Math.round(d.maxMg) + ' mg de ' + ag.short + '). Registra lo que realmente se administró.', { role: 'alert' }));
            else if (d.level === 'warn') body.append(el('p', 'pc-err nt-warn', 'Cerca del máximo recomendado para el peso del paciente.', { role: 'alert' }));
            else if (d.level === 'noweight') body.append(el('p', 'pc-hint nt-warn', 'Sin el peso no se calcula el máximo: se pide al firmar.'));
          }
          var acts = el('div', 'pc-actions'); acts.append(doneBtn());
          if (pd.anesthesia === 'optional') acts.append(btn('Quitar este renglón', 'pc-btn pc-step-btn', function () { if (frozen()) return; st.anesthesia = Object.assign({}, blank().anesthesia); st.proc.anes = false; changed(); closePop(true); }));
          body.append(acts);
        }
        render(); pop.rerender = render;
      });
    }
    function openBlank(b, anchor) {
      if (locked() || signBusy) return;
      var pd = procDef(st), f = b.field ? pd.fields.filter(function (x) { return x.key === b.field; })[0] : null;
      if (f && f.type === 'one') listPop(anchor, b.id, f.label, f.options.map(function (o) { return { value: o, label: o }; }), st.proc.values[f.key] || '', function (v) { touch(); st.proc.values[f.key] = v; st.did.proposed = false; changed(); closePop(true); });
      else if (f && f.type === 'many') checkPop(anchor, f);
      else if (b.kind === 'text' || b.kind === 'comment') textPop(anchor, b);
      else if (b.kind === 'scope') scopePop(anchor);
      else if (b.kind === 'teeth' || b.kind === 'surfaces' || b.kind === 'site') sitePop(anchor, b);
      else if (b.kind === 'agent' || b.kind === 'carts') anesPop(anchor, b);
      else if (b.kind === 'technique') listPop(anchor, 'technique', b.label, plantillas().TECHNIQUES.map(function (o) { return { value: o, label: o }; }), st.anesthesia.technique, function (v) { st.anesthesia.technique = v; st.anesthesia.proposed = false; changed(); closePop(true); });
    }
    // Cambiar de procedimiento: el texto de «Qué se hizo» no se pierde al cambiar de plantilla: pasa a Observaciones.
    function chooseProc(id) {
      if (frozen() || st.proc.id === id) return;
      aftercareId = '';
      var carried = '';
      if (st.proc.id === 'otro' && id !== 'otro' && str(st.proc.values.que).trim()) {
        var v = st.proc.values, o = str(v.observaciones).trim();
        v.observaciones = ((o ? o + ' ' : '') + str(v.que).trim()).slice(0, MAX_DID); v.que = ''; carried = 'El texto de «Qué se hizo» pasó a «Observaciones».';
      }
      setProc(id, false); st.did.proposed = false; persist(); draw();
      if (carried) { st.message = carried; paint(); }
    }
    /* ---------- Cuerpos de cada bloque ---------- */
    function acceptBtn(key) {
      var acc = btn(key === 'services' ? 'Confirmar servicio' : key === 'materials' ? 'Confirmar el material del kit' : 'Confirmar lo que propuso MILA', 'pc-btn pc-step-btn pc-accept', function () { accept(key); changed(); });
      acc.hidden = true; els['acc_' + key] = acc; return acc;
    }
    // Un bloque con título, estado a la derecha y su cuerpo. `data-step` conserva el nombre del paso interno.
    function sec(key, title, cls) {
      var w = el('section', 'pc-sec' + (cls ? ' ' + cls : '')); w.dataset.step = key; els['row_' + key] = w;
      var h = el('div', 'pc-sec-h'); els['dat_' + key] = el('small', 'pc-dat', ''); h.append(el('h4', null, title), els['dat_' + key]); w.append(h);
      return w;
    }
    // «Servicio de hoy»: fichas (botones) con el servicio de la cita y los del catálogo; elegido el primero, una fila compacta con «Cambiar servicio». Es la sección data-step="services".
    function servicesBlock() {
      var w = sec('services', 'Servicio', 'pc-svc nt-svcsec');
      var head = el('div', 'nt-sec-head'); head.append(acceptBtn('services'));
      els.svcMsg = el('p', 'pc-hint nt-svc-msg', '', { role: 'status' }); els.svcMsg.hidden = true;
      els.svcChips = el('div', 'nt-svc-chips'); els.svcNotes = el('div', 'pc-svc-notes nt-kitnote', null, { 'aria-live': 'polite' });
      els.svcDone = btn('Listo', 'pc-btn nt-link nt-svc-done', function () { svcForce = false; paintServiceChips(); });
      els.svcChange = btn('+ Otro servicio', 'pc-btn nt-link nt-svc-change', function () { if (frozen()) return; svcForce = true; ensureCatalog(); paintServiceChips(); });
      els.svcRow = el('div', 'nt-svc-row'); els.svcRow.append(els.svcChips, els.svcChange, els.svcDone);
      var bx = el('div', 'nt-svc-browser pc-svc-picker'); els.svcBrowser = bx;
      els.svcTabs = el('div', 'nt-svc-tabs', null, { role: 'group', 'aria-label': 'Categorías de servicios' });
      els.svcQ = el('input', 'pc-input nt-svc-q', null, { type: 'text', placeholder: 'Buscar servicio por nombre', 'aria-label': 'Buscar servicio', autocomplete: 'off' }); els.svcQ.hidden = true;
      els.svcStatus = el('p', 'pc-hint nt-svc-msg', '', { role: 'status' }); els.svcStatus.hidden = true;
      els.svcOpts = el('div', 'nt-svc-opts', null, { role: 'group', 'aria-label': 'Servicios' });
      els.svcQ.addEventListener('input', paintServiceBrowser);
      bx.append(els.svcTabs, els.svcQ, els.svcStatus, els.svcOpts);
      w.append(head, els.svcMsg, els.svcRow, bx);
      return w;
    }
    // Lleva al doctor al botón que falta confirmar.
    function goTo(key) { var b = els['acc_' + key]; if (!b || b.hidden) return; setView(key === 'services' || key === 'materials' ? 1 : 2, false); try { b.scrollIntoView({ block: 'center' }); } catch (e) { /* sin scroll */ } b.focus(); }
    // Un nodo que la Ficha presta a la tarjeta (menú «Otras notas», estado de la consulta): se mueve aquí en cada dibujo.
    function slot(fn) { try { var n = typeof fn === 'function' ? fn() : null; return n && n.nodeType === 1 ? n : null; } catch (e) { return null; } }
    // Un solo encabezado, una línea: paciente («Cita 10:30»), «Dictar» y «Otras notas»; debajo, el estado de la consulta. Las alergias van en «Para firmar» (en pantalla angosta, aquí).
    function patientBar() {
      var info = typeof c.patientLine === 'function' ? (function () { try { return c.patientLine() || {}; } catch (e) { return {}; } })() : {};
      var top = el('div', 'nt-top'), w = el('div', 'nt-head'), who = el('div', 'nt-who'), line = el('div', 'nt-who-l');
      var meta = [ageText(info.birth), info.when ? 'Cita ' + info.when : ''].filter(Boolean).join(' · ');
      if (info.name && c.showName !== false) line.append(el('b', null, info.name)); if (meta) line.append(el('small', null, meta));
      if (line.childNodes.length) who.append(line);
      els.alM = el('div', 'nt-al-m'); els.alMt = el('span', 'nt-al-m-t', '', { role: 'status' }); els.alMa = el('div', 'nt-al-a'); els.alMb = confirmLink(); els.alMb.hidden = true; els.alM.append(els.alMt, els.alMa, els.alMb); who.append(els.alM);
      var acts = el('div', 'nt-head-a');
      els.milaBtn = btn('Dictar', 'pc-btn pc-mila-btn', function () { startRec(); });
      try {
        var NS = 'http://www.w3.org/2000/svg', ic = document.createElementNS(NS, 'svg'), mk = function (tag, at) { var n = document.createElementNS(NS, tag); Object.keys(at).forEach(function (k) { n.setAttribute(k, at[k]); }); return n; };
        ic.setAttribute('viewBox', '0 0 24 24'); ic.setAttribute('width', '16'); ic.setAttribute('height', '16'); ic.setAttribute('aria-hidden', 'true'); ic.setAttribute('class', 'nt-ic');
        ic.append(mk('rect', { x: '9', y: '3', width: '6', height: '11', rx: '3', fill: 'none', stroke: 'currentColor', 'stroke-width': '2' }), mk('path', { d: 'M5 11a7 7 0 0 0 14 0M12 18v3', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round' }));
        els.milaBtn.prepend(ic);
      } catch (e) { /* sin icono */ }
      acts.append(els.milaBtn); var extra = slot(c.headerActions); if (extra) acts.append(extra);
      w.append(who, acts); top.append(w);
      var state = slot(c.statusLine); if (state) { var sw = el('div', 'nt-status'); sw.append(state); top.append(sw); els.status = sw; }
      return top;
    }
    // Encabezado de cada paso: círculo con el número (✓ cuando está hecho), título y un dato corto.
    function stepHead(n, title) {
      var h = el('div', 'nt-step-h'); els['n' + n] = el('span', 'nt-n', String(n), { 'aria-hidden': 'true' }); els['v' + n] = el('span', 'nt-step-v', '');
      h.append(els['n' + n], el('h3', 'nt-step-t', title), els['v' + n]); els['h' + n] = h;
      // Plegada, el encabezado abre la etapa (paintSteps le pone role=button y tabindex solo entonces).
      h.addEventListener('click', function () { if (view !== n && !locked()) setView(n, true); });
      h.addEventListener('keydown', function (e) { if ((e.key === 'Enter' || e.key === ' ') && e.target === h && view !== n && !locked()) { e.preventDefault(); setView(n, true); } });
      return h;
    }
    // El formato de la nota sale del servicio elegido (el «Tipo de consulta» del servicio y, si no declara ninguno, su nombre); no hay menú de procedimiento.
    // «Siguiente» al pie de «Antes»; «Durante» y «Después» terminan en «Firmar nota» (openSign, con sus reglas de siempre).
    function nextBtn(n) {
      var w = el('div', 'nt-next-w'), b = btn(n === 1 ? 'Siguiente: Durante' : 'Firmar nota', 'pc-btn pc-primary nt-next', function () { if (n === 1) setView(2, true); else openSign(); });
      b.dataset.next = String(n); els['next' + n] = b; w.append(b);
      // En el teléfono el pie de «Antes de firmar» solo se ve en la etapa Después: la barra fija de «Siguiente» de Antes y Durante lleva también
      // «Guardar borrador» (mismo guardado que el del pie; en escritorio se oculta porque el pie ya está a la vista).
      if (n < 3) {
        var d = btn('Guardar borrador', 'pc-btn nt-link nt-next-draft', function () { runSave(false); }), ds = el('span', 'nt-next-saved', '', { role: 'status' });
        ds.hidden = true; els['draft' + n] = d; els['draftSaved' + n] = ds; w.append(d, ds);
      }
      return w;
    }
    function procBar() {
      var w = el('div', 'pc-proc nt-proc nt-step'); els.nstep1 = w; w.append(stepHead(1, 'Antes'), servicesBlock(), materialsRow(), safetyBlock(), imagesBlock(), sterileBlock(), nextBtn(1));
      return w;
    }
    /* ---------- Guardar lo de hoy como kit del servicio ---------- */
    function todayLines() { return kitLines(st.materials.items.map(function (x) { return { item_id: x.item_id, expected_quantity: x.qty }; })); }
    function sameLines(a, b) { return a.length === b.length && a.every(function (x, i) { return x.item_id === b[i].item_id && Math.abs(x.expected_quantity - b[i].expected_quantity) < 1e-6; }); }
    function paintSaveKit() {
      var sv = st.service.items.length === 1 ? st.service.items[0] : null, mine = todayLines(), snap = sv ? kitSnap[sv.id] : null;
      var show = !!(canInv && canManage && sv && mine.length && !locked() && !st.materials.proposed && !(snap && sameLines(snap, mine)));
      els.matKit.hidden = !show && !kitSaveMsg;
      els.matKitBtn.hidden = !show; els.matKitBtn.disabled = kitSaving;
      els.matKitBtn.textContent = 'Guardar como kit de ' + (sv ? svcLabel(sv) : 'este servicio');
      els.matKitMsg.hidden = !kitSaveMsg; els.matKitMsg.textContent = kitSaveMsg; els.matKitMsg.className = kitSaveTone === 'err' ? 'pc-err' : 'pc-hint';
    }
    function kitSayNow(t, tone) { kitSaveMsg = t; kitSaveTone = tone || ''; kitSaving = false; if (host.isConnected && els.matKit) paintSaveKit(); }
    function saveKit() {
      var sv = st.service.items.length === 1 ? st.service.items[0] : null, mine = todayLines();
      if (!canManage || kitSaving || !sv || !mine.length || locked()) return;
      var sid = sv.id, nm = svcLabel(sv); kitSaving = true; kitSaveMsg = ''; paintSaveKit();
      Promise.resolve(sb().from('smyl_service_materials').select('item_id,expected_quantity').eq('tenant_id', c.tenant).eq('service_id', sid)).then(function (r) {
        if (r && r.error) throw r.error;
        var exp = kitLines((r && r.data) || []), names = {};
        st.materials.items.forEach(function (x) { names[x.item_id] = x.name; });
        if (sameLines(exp, mine)) { kitSnap[sid] = exp; kitSayNow('El kit de ' + nm + ' ya es igual a lo de hoy.'); return; }
        var list = mine.slice(0, 6).map(function (x) { return str(names[x.item_id]) + ' ×' + fmt(x.expected_quantity); }).join(', ') + (mine.length > 6 ? ' y ' + (mine.length - 6) + ' más' : '');
        var ask = exp.length ? 'Esto reemplaza el kit de ' + nm + ' (' + exp.length + (exp.length === 1 ? ' insumo' : ' insumos') + ') por lo de hoy: ' + list + '.' : 'Se guarda como kit de ' + nm + ': ' + list + '.';
        if (!(typeof root.confirm === 'function' && root.confirm(ask))) { kitSayNow(''); return; }
        return call('smyl_save_treatment_kit', { p_service_id: sid, p_lines: mine, p_expected: exp }).then(function () {
          kitSnap[sid] = mine;
          var rec = st.service.kit[sid];
          if (rec && rec.status === 'ok') rec.src = 'kit'; else if (inSvc(sid)) st.service.kit[sid] = { status: 'ok', c: [], notes: [], src: 'kit', n: 0 };
          persist(); kitSayNow('Kit guardado'); paint();
        });
      }).then(null, function (e) {
        kitSayNow(e && e.code === '40001' ? 'El kit cambió mientras tanto; vuelve a intentarlo.' : isNoAccess(e) ? 'Tu rol no puede editar kits.' : 'No se pudo guardar el kit.', 'err');
      });
    }
    function materialsRow() {
      var w = sec('materials', 'Material', 'pc-cl nt-row');
      var acts = el('div', 'nt-row-a'), more = el('div', 'nt-more', null, { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Material de hoy', tabindex: '-1' }); more.hidden = true;
      var scrim = el('div', 'nt-sheet-scrim'); scrim.hidden = true;
      els.matChips = el('div', 'pc-chips pc-mat-chips'); els.matChips.hidden = true;
      var other = field(canInv ? 'Anotar otro material (es solo una nota: no descuenta)' : 'Materiales', textInput('input', st.materials.text, 300, 'Ej. resina A2, ionómero', function (v) { st.materials.text = v; st.materials.na = false; }));
      var change = btn(canInv ? 'Cambiar' : 'Anotar', 'pc-btn nt-link pc-add-mat', function () {
        if (locked()) return;
        if (sheet) { sheet.close(true); return; }
        openSheet();
        if (canInv) { if (!picker.firstChild) buildPicker(picker); pk.load(); }
      });
      change.setAttribute('aria-expanded', 'false'); change.setAttribute('aria-haspopup', 'dialog');
      // Hoja lateral «Material de hoy»: Esc o el fondo la cierran y el foco vuelve a «Cambiar».
      function focusables() { return [].slice.call(more.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled])')).filter(function (x) { return x.offsetParent !== null; }); }
      function onKey(e) {
        if (e.key === 'Escape' && !pop) { e.preventDefault(); e.stopPropagation(); close(true); return; }
        if (e.key === 'Tab' && !pop) {
          var its = focusables(), f0 = its[0], l0 = its[its.length - 1], cur = document.activeElement;
          if (!its.length) { e.preventDefault(); return; }
          if (!more.contains(cur) || cur === more) { e.preventDefault(); (e.shiftKey ? l0 : f0).focus(); }
          else if (e.shiftKey && cur === f0) { e.preventDefault(); l0.focus(); } else if (!e.shiftKey && cur === l0) { e.preventDefault(); f0.focus(); }
        }
      }
      // Mientras la hoja está abierta, el resto de la tarjeta no recibe foco ni clics (inert).
      var inerted = [];
      function setInert(on) {
        if (!on) { inerted.forEach(function (n) { n.inert = false; }); inerted = []; return; }
        var node = more, top = more.closest('.pc-wrap');
        while (node && node !== top && node.parentNode) {
          [].slice.call(node.parentNode.children).forEach(function (n) { if (n !== node && n !== scrim && !n.inert) { n.inert = true; inerted.push(n); } });
          node = node.parentNode;
        }
      }
      function close(refocus) {
        if (!sheet) return; sheet = null; more.hidden = true; scrim.hidden = true; document.removeEventListener('keydown', onKey, true);
        setInert(false); change.setAttribute('aria-expanded', 'false'); if (refocus) change.focus();
      }
      function openSheet() {
        sheet = { close: close }; more.hidden = false; scrim.hidden = false; document.addEventListener('keydown', onKey, true);
        setInert(true); change.setAttribute('aria-expanded', 'true');
        var f1 = focusables()[0] || more; try { f1.focus({ preventScroll: true }); } catch (e) { f1.focus(); }
      }
      scrim.addEventListener('click', function () { close(true); });
      var sh = el('div', 'nt-sheet-h'), done = btn('Listo', 'pc-btn pc-primary nt-sheet-done', function () { if (st.materials.proposed && st.materials.items.length) { st.materials.proposed = false; changed(); } close(true); });
      sh.append(el('h3', 'nt-sheet-t', 'Material de hoy'), done);
      acts.append(acceptBtn('materials'), change);
      var picker = el('div', 'pc-picker'); if (!canInv) picker.hidden = true;
      els.matHint = el('p', 'pc-hint nt-sheet-hint', 'Se descuenta al firmar.');
      els.matAi = el('div', 'pc-ai-box', null, { 'aria-live': 'polite' }); els.matAi.hidden = true;
      more.append(sh, els.matHint, els.matAi);
      if (canInv && canManage) { els.matKit = el('div', 'pc-savekit'); els.matKit.hidden = true; els.matKitBtn = btn('Guardar como kit', 'pc-btn pc-step-btn', saveKit); els.matKitMsg = el('p', 'pc-hint', '', { 'aria-live': 'polite' }); els.matKitMsg.hidden = true; els.matKit.append(els.matKitBtn, els.matKitMsg); }
      if (canInv) more.append.apply(more, [els.matChips, picker].concat(els.matKit ? [els.matKit] : [], [naBtn('materials', 'Sin material'), other]));
      else more.append(el('p', 'pc-hint pc-noacc', NO_ACCESS_TEXT), els.matChips, other, naBtn('materials', 'Sin material'));
      els.matLots = el('div', 'nt-lots', null, { 'aria-live': 'polite' }); els.matLots.hidden = true;
      w.append(acts, els.matLots, els.svcNotes, scrim, more);
      return w;
    }
    function nextRow() {
      var w = sec('next', 'Próxima cita', 'pc-cl nt-row'), acts = el('div', 'nt-row-a');
      els.nextBtn = btn('Agendar', 'pc-btn nt-link pc-step-btn', function () { var sg = nextSuggestion(); if (typeof c.onSchedule === 'function') { if (sg) c.onSchedule({ preferredStart: sg.start, serviceId: sg.serviceId }); else c.onSchedule(); } paint(); setTimeout(function () { if (host.isConnected) paint(); }, 1500); });
      acts.append(els.nextBtn); w.append(acts); return w;
    }
    // «Después»: si el anfitrión sabe abrir el plan, un atajo para anotar lo nuevo que se encontró; y, si sabe cotizar, «Cotizar».
    function planRow() {
      var hasPlan = typeof c.onOpenPlan === 'function', hasQuote = typeof c.onQuote === 'function';
      var w = el('section', 'pc-sec pc-cl nt-row nt-plan'); w.dataset.step = hasPlan ? 'plan-open' : 'quote';
      var acts = el('div', 'nt-row-a');
      if (hasPlan) {
        els.planOpen = btn('Abrir plan de tratamiento', 'pc-btn nt-link pc-step-btn nt-plan-open', function () { try { c.onOpenPlan(); } catch (e) { /* el anfitrión decide cómo abrir el plan */ } });
        acts.append(els.planOpen);
      }
      if (hasQuote) {
        els.quote = btn('Cotizar', 'pc-btn nt-link pc-step-btn nt-quote', function () { try { c.onQuote(); } catch (e) { /* el anfitrión decide cómo abrir la cotización */ } });
        acts.append(els.quote);
      }
      w.append(el('h4', null, 'Plan de tratamiento'), el('p', 'pc-dat', hasPlan ? '¿Encontraste algo nuevo? Anótalo en el plan.' : 'Prepara la cotización del tratamiento.'), acts);
      return w;
    }
    function cuentaRow() {
      var w = el('section', 'pc-sec pc-cl nt-row'); w.dataset.step = 'cuenta';
      els.cuenta = el('p', 'pc-dat pc-cuenta', ''); els.cuenta.setAttribute('data-pc-cuenta', '');
      w.append(el('h4', null, 'Cuenta'), els.cuenta); return w;
    }
    // «Después» · WhatsApp: los botones solo preparan (abren el chat con la plantilla llena); una persona revisa y envía.
    // Las reglas siguen en Mensajes: «no contactar», plantilla aprobada fuera de las 24 h, permisos del chat.
    function waEnabled() { return typeof c.findChat === 'function'; }
    // Sin permiso de Mensajes se dice «Sin acceso» (nunca «sin chat»). El permiso llega tarde: se reintenta con «smyl:inbox-access».
    function waAccess() { var I = root.SmylInbox; try { return !!(I && typeof I.canAccess === 'function' && I.canAccess()); } catch (e) { return false; } }
    function onInboxAccess() { if (disposed || !host.isConnected) return; if (wa.state !== 'loading') wa = { state: 'idle', conv: null }; paintMessages(); }
    if (typeof c.findChat === 'function' && root.addEventListener) root.addEventListener('smyl:inbox-access', onInboxAccess);
    function loadChat() {
      if (!waEnabled() || !waAccess() || wa.state !== 'idle') return;
      wa = { state: 'loading', conv: null };
      Promise.resolve().then(function () { return c.findChat(); }).then(function (id) {
        if (disposed) return; wa = id ? { state: 'ok', conv: String(id) } : { state: 'none', conv: null }; if (host.isConnected) paintMessages();
      }, function () { if (disposed) return; wa = { state: 'error', conv: null }; if (host.isConnected) paintMessages(); });
    }
    // Próxima cita: ISO o { at, timeZone } (zona de la sucursal; respaldo America/Mexico_City, como los avisos de Agenda).
    function nextAt() {
      try {
        var v = typeof c.nextAppointmentAt === 'function' ? c.nextAppointmentAt() : null, at = v && typeof v === 'object' ? v.at : v, d = at ? new Date(at) : null;
        return d && !isNaN(d.getTime()) && d.getTime() > Date.now() ? { date: d, tz: waZone(v && typeof v === 'object' ? v.timeZone : '') } : null;
      } catch (e) { return null; }
    }
    function waZone(z) { try { if (!z) return 'America/Mexico_City'; new Intl.DateTimeFormat('es-MX', { timeZone: z }); return z; } catch (e) { return 'America/Mexico_City'; } }
    function clinicName() { var t = root.tenantData || {}, cf = t.config || {}; return String(cf.consultorio || t.nombre || '').trim(); }
    function firstName() { var n = patientName(); return n && n !== 'Paciente' ? n.trim().split(/\s+/)[0] : ''; }
    function quiet(fn) { Promise.resolve().then(fn).then(null, function () { /* el chat avisa sus propios errores */ }); }
    // Pedir reseña: solo prepara el mensaje en el chat; el servidor vuelve a comprobar el permiso de promociones al enviar.
    function sendReview() {
      var I = root.SmylInbox; if (wa.state !== 'ok' || mk.value !== 'granted' || !I || typeof I.sendTemplate !== 'function') return;
      var conv = wa.conv, vars = [firstName(), clinicName()];
      quiet(function () { return I.sendTemplate(conv, { preferred: ['solicitud_resena_v1'], variables: vars, requireConsent: 'marketing', missingText: 'No hay una plantilla de reseña aprobada todavía. Solicítala en Mensajería → Plantillas.' }); });
    }
    function loadMarketing() {
      if (typeof c.marketingConsent !== 'function' || mk.state !== 'idle') return;
      mk = { state: 'loading', value: null };
      Promise.resolve().then(function () { return c.marketingConsent(); }).then(function (v) {
        if (disposed) return; mk = { state: 'done', value: v === 'granted' || v === 'revoked' || v === 'unknown' || v === 'noaccess' ? v : null }; if (host.isConnected) paintMessages();
      }, function () { if (disposed) return; mk = { state: 'done', value: null }; if (host.isConnected) paintMessages(); });
    }
    function sendCollect() { var I = root.SmylInbox; if (wa.state !== 'ok' || !I || typeof I.collect !== 'function') return; quiet(function () { return I.collect(wa.conv); }); }
    // Mismo formato que smyl-schedule-message.js («jueves 24 de diciembre», «10:30 am»), en la zona de la sucursal.
    function confirmText(n) {
      var d = n.date, tz = n.tz;
      var fecha = new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: 'numeric', month: 'long', timeZone: tz }).format(d).replace(',', '');
      var hora = new Intl.DateTimeFormat('es-MX', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: tz }).format(d).replace(/\s*([ap])\.?\s?m\.?/i, function (m, x) { return ' ' + x.toLowerCase() + 'm'; });
      var name = firstName(), clinic = clinicName();
      return { fecha: fecha, hora: hora, name: name, clinic: clinic, text: 'Hola' + (name ? ' ' + name : '') + ', tu próxima cita' + (clinic ? ' en ' + clinic : '') + ' quedó para el ' + fecha + ' a las ' + hora + '. Si necesitas cambiarla, responde a este mensaje.' };
    }
    function sendConfirm() {
      var I = root.SmylInbox, d = nextAt(); if (wa.state !== 'ok' || !d || !I || typeof I.compose !== 'function') return;
      var m = confirmText(d), conv = wa.conv;
      quiet(function () { return I.compose(conv, m.text, { template: { names: ['cita_confirmada_v1'], variables: [m.name, m.clinic, m.fecha, m.hora] } }); });
    }
    function msgRow() {
      var w = el('section', 'pc-sec pc-cl nt-row nt-wa'); w.dataset.step = 'whatsapp'; els.waRow = w; w.hidden = true;
      var acts = el('div', 'nt-row-a');
      els.waCollect = btn('Recordar saldo', 'pc-btn nt-link pc-step-btn nt-wa-collect', sendCollect);
      els.waConfirm = btn('Confirmar próxima cita', 'pc-btn nt-link pc-step-btn nt-wa-confirm', sendConfirm);
      els.waNote = el('p', 'pc-dat nt-wa-note', '');
      els.waReview = btn('Pedir reseña', 'pc-btn nt-link pc-step-btn nt-wa-review', sendReview); els.waReview.hidden = true;
      els.waMk = el('p', 'pc-dat nt-wa-mk', ''); els.waMk.hidden = true;
      acts.append(els.waCollect, els.waConfirm, els.waReview); w.append(el('h4', null, 'WhatsApp'), els.waNote, els.waMk, acts); return w;
    }
    function paintMessages() {
      if (!els.waRow) return;
      var on = waEnabled(); els.waRow.hidden = !on; if (!on) return;
      var access = waAccess(); loadChat();
      var ok = access && wa.state === 'ok', d = ok ? nextAt() : null;
      els.waCollect.hidden = !ok; els.waConfirm.hidden = !d;
      if (ok) loadMarketing();
      var mkOn = ok && typeof c.marketingConsent === 'function' && mk.state === 'done';
      els.waReview.hidden = !(mkOn && mk.value === 'granted');
      els.waMk.textContent = !mkOn || mk.value === 'granted' ? '' : mk.value === 'revoked' ? 'Reseña: el paciente no acepta promociones.'
        : mk.value === 'unknown' ? 'Reseña: falta su permiso para promociones (regístralo en Privacidad).'
        : mk.value === 'noaccess' ? 'Reseña: sin acceso a la privacidad del paciente.' : 'Reseña: no pudimos revisar su permiso para promociones.';
      els.waMk.hidden = !els.waMk.textContent;
      els.waNote.textContent = !access ? 'Sin acceso a Mensajes.' : wa.state === 'none' ? 'Sin chat de WhatsApp vinculado. Vincúlalo desde Mensajes.'
        : wa.state === 'error' ? 'No pudimos revisar su chat de WhatsApp. Ábrelo desde Mensajes.'
        : ok ? 'Abre el chat con el mensaje listo; tú lo revisas y lo envías.' : 'Buscando su chat de WhatsApp…';
    }

    /* ---------- Guardar borrador y «Firmar nota» ---------- */
    function needs() {
      var pd = procDef(st), a = st.anesthesia, asa = safetyCtx ? safetyCtx.asa : null;
      var type = prefill(st).type, asaErr = !safetyCtx || !!safetyCtx.asaError, bpNeed = !!(PS && PS.needsBp(type, asa, asaErr));
      return { type: type, consent: type === 'surgery', bp: bpNeed || st.bp.sys !== '' || st.bp.dia !== '', bpRequired: bpNeed, asaError: asaErr, weight: !!(a.agent && !a.none && !(safetyCtx && safetyCtx.weightKg != null)), asa: asa };
    }
    // Lee ASA, presión de hoy, peso reciente y consentimientos (una vez por tarjeta); el diálogo usa los mismos lectores.
    function ensureSafety() {
      if (safetyCtx || !PS || typeof PS.loadSafetyContext !== 'function' || !c.tenant || !c.patient) return;
      safetyCtx = { loading: true, asa: null, asaError: false, weightKg: null, bp: null, consents: [], consentsError: false };
      safetyPromise = Promise.resolve().then(function () { return PS.loadSafetyContext(c.tenant, c.patient); }).then(function (r) {
        if (disposed) return;
        safetyCtx = Object.assign({ loading: false }, r);
        if (r.bp && st.bp.sys === '' && st.bp.dia === '') { st.bp.sys = String(r.bp.systolic); st.bp.dia = String(r.bp.diastolic); st.bp.proposed = false; persist(); }
        if (host.isConnected) { signKey = ''; safeKey = ''; paint(); if (pop && pop.rerender) pop.rerender(); }
      }, function () { safetyCtx = Object.assign({}, safetyCtx, { loading: false, asaError: true }); if (!disposed && host.isConnected) { signKey = ''; safeKey = ''; paint(); } });
    }
    // Al volver a «Antes» se releen consentimientos, presión, peso y ASA (p. ej. un consentimiento firmado durante la visita).
    function refreshSafety() { if (safetyCtx && !safetyCtx.loading && !signBusy && !locked()) { safetyCtx = null; safetyPromise = null; safeKey = ''; } ensureSafety(); }
    function safetyReady() { ensureSafety(); return safetyPromise || Promise.resolve(); }
    function procOpts() {
      var o = typeof c.procedureOptions === 'function' ? c.procedureOptions() : {};
      return Object.assign({ tenant: c.tenant, patient: c.patient }, o, { asa: safetyCtx ? safetyCtx.asa : null, asaError: !safetyCtx || !!safetyCtx.asaError });   // sin lecturas de seguridad = no se sabe el ASA: se pide la presión
    }
    function valuesFor() {
      var pf = prefill(st), v = Object.assign({}, pf, { plan: pf.did || '' });
      if (safetyCtx && safetyCtx.weightKg != null) v.weightKg = safetyCtx.weightKg;
      return v;
    }
    function saveNote(values, flags, opts) {
      if (typeof c.saveNote === 'function') return Promise.resolve(c.saveNote(values, flags, opts));
      if (!PS || typeof PS.saveProcedureNote !== 'function') return Promise.reject(new Error('No se puede guardar la nota desde aquí: recarga la página.'));
      return PS.saveProcedureNote(opts, values, flags);
    }
    function signMessage(e) { return str(e && (e.message || e.error_description) || 'No se pudo firmar la nota.').replace(/^Error:\s*/i, ''); }
    // Mismo camino que la ficha: reautenticar (si existe) y firmar con la revisión que devolvió el guardado.
    function signSaved() {
      var id = st.note.id, rev = st.note.revision;
      return Promise.resolve().then(function () {
        if (root.SmylAuthGuard && typeof root.SmylAuthGuard.reauthenticate === 'function') return root.SmylAuthGuard.reauthenticate(root.sb, 'firmar la nota clínica');
        return true;
      }).then(function (ok) {
        if (!ok) { var ce = new Error('Se canceló la verificación de identidad.'); ce.cancelled = true; throw ce; }
        if (rev == null) throw new Error('No se pudo confirmar la revisión de la nota guardada.');
        return call('smyl_sign_clinical_note', { p_id: id, p_expected_revision: rev });
      }).then(function () { st.note.signed = true; st.note.signError = ''; }, function (e) {
        st.note.signed = false; st.note.signError = e && e.cancelled ? e.message : 'No se pudo firmar: ' + signMessage(e);
      });
    }
    // Borrador y firma guardan igual con SmylProcedureSafety (sin ventana); el motor (cuenta y material) corre solo si la firma se completó.
    function runSave(complete) {
      if (locked() || signBusy) return Promise.resolve();
      var pd = procDef(st); if (!pd) return Promise.resolve();
      signErr = ''; signFixable = false; aftercareId = '';
      // El borrador solo guarda la nota: no deja cuenta ni descuenta material, así que no exige confirmarlos. Firmar sí.
      if (complete && st.service.proposed && st.service.items.length) { st.message = 'Confirma el servicio de la cita (toca «Confirmar servicio» o cámbialo) antes de firmar: con él se deja la cuenta.'; closeSign(); paint(); goTo('services'); return Promise.resolve(); }
      if (complete && st.materials.proposed && st.materials.items.length) { st.message = confirmMatMsg(); closeSign(); paint(); goTo('materials'); return Promise.resolve(); }
      if (complete && !safetyDone()) { closeSign(); openSign(); return Promise.resolve(); }
      if (complete && reviewPending()) { signErr = 'Marca «Revisé lo que propuso MILA o lo de siempre» antes de firmar.'; paint(); return Promise.resolve(); }
      // La cita es la de este momento (la misma que usará la cuenta, aunque la agenda cambie mientras se guarda); se fija solo si la validación pasa.
      var fixed = appt();
      if (!st.note.id) st.note.id = uuid();
      persist(); signBusy = true; closePop(false); paint();
      return (complete ? safetyReady() : Promise.resolve()).then(function () {
        var values = valuesFor(), opts = procOpts(); if (fixed && fixed.id) opts.appointmentId = fixed.id;
        // Primer guardado con la casilla marcada: la nota nace ligada a la parte del plan (la base la completa al firmar).
        var sendsPlan = planWanted() && !st.plan.linked; if (sendsPlan) opts.execution = { id: plan.executionId };
        if (PS && typeof PS.prepareProcedure === 'function') {
          var chk = PS.prepareProcedure(values, { asa: opts.asa, asaError: opts.asaError }, complete);
          if (chk.error) { signBusy = false; signErr = chk.error; signFixable = true; paint(); return null; }
        }
        // La cuenta se fija al firmar (no al guardar un borrador): lo que se cobra es la cita y los servicios de ese momento.
        if (complete) { st.charge.apptFixed = true; st.charge.appt = fixed ? fixed.id : ''; st.charge.apptStatus = fixed ? fixed.status || '' : ''; persist(); }
        var flags = { complete: complete, silent: true, noteId: st.note.id, revision: st.note.revision }, saved = null;
        return saveNote(values, flags, opts).then(function (res) {
          saved = res || {};
          // sendsPlan solo es verdad en el alta (la nota aún no existía): saveProcedureNote usa entonces smyl_create_procedure_note_v1 con la ejecución.
          if (sendsPlan) { st.plan.linked = true; st.plan.executionId = plan.executionId; }
          if (saved.noteId) st.note.id = saved.noteId;
          if (saved.revision != null) st.note.revision = saved.revision;
          persist();
          return complete ? signSaved() : null;
        }).then(function () {
          signBusy = false; signOpen = false;
          // Borrador: solo queda guardada la nota (misma nota en el siguiente guardado). Sin cuenta, sin descuento y sin bloquear la tarjeta.
          if (!complete) { st.note.draftAt = nowIso(); persist(); paint(); }
          // Firma fallida o cancelada: la nota queda como borrador y la tarjeta abierta para reintentar; la cuenta y el material se registran solo con la firma.
          else if (!st.note.signed) { signErr = st.note.signError || 'No se pudo firmar la nota.'; if (narrow()) { view = 3; viewTouched = true; } persist(); paint(); }
          else { if (typeof c.offerAftercare === 'function' && root.SmylAftercare && st.note.id) aftercareId = String(st.note.id); persist(); afterSaved(); }
          if (saved && typeof saved.announce === 'function') { try { saved.announce({ signed: !!st.note.signed }); } catch (e) { /* el aviso a la ficha es opcional */ } }
          if (typeof c.onNoteSaved === 'function') { try { c.onNoteSaved({ signed: !!st.note.signed, noteId: st.note.id }); } catch (e) { /* opcional */ } }
        }, function (e) {
          // Nada se guardó: se queda en la tarjeta, con el motivo junto al botón; reintentar reutiliza el mismo id de nota (no duplica).
          signBusy = false; signErr = signMessage(e) || 'No se pudo guardar la nota.'; paint();
        });
      });
    }
    function closeSign() { if (reviewed) reviewAll(false); signOpen = false; signKey = ''; reviewed = false; reviewSnap = null; paint(); }
    function openSign() {
      if (locked() || signBusy) return;
      var miss = missingList();
      if (st.service.proposed && st.service.items.length) { st.message = 'Confirma el servicio de la cita (toca «Confirmar servicio» o cámbialo) antes de firmar: con él se deja la cuenta.'; paint(); goTo('services'); return; }
      if (st.materials.proposed && st.materials.items.length) { st.message = confirmMatMsg(); paint(); goTo('materials'); return; }
      if (!safetyDone() || extrasMissing().length) { signErr = ''; clearHit(); hitOn = true; hitTimer = setTimeout(function () { hitTimer = null; hitOn = false; if (!disposed && host.isConnected) paintAside(); }, 2500); safeHit = true; view = 1; viewTouched = true; paint(); try { els.safety.scrollIntoView({ block: 'center' }); } catch (e) { /* sin scroll */ } if (!els.safeCb.disabled) els.safeCb.focus(); return; }
      if (miss.length) {
        // Sin párrafo rojo: se marcan los pendientes (lista y barra) un momento y se lleva al primer espacio obligatorio.
        signErr = ''; clearHit(); hitOn = true; paint();
        hitTimer = setTimeout(function () { hitTimer = null; hitOn = false; if (!disposed && host.isConnected) paintAside(); }, 2500);
        var first = els.paper.querySelector('.nt-bl.is-req') || (procDef(st).id === 'otro' && !str(st.proc.values.que).trim() ? els.que : null); view = 2; viewTouched = true; paintSteps(); if (first) first.focus();
        return;
      }
      // Fin automático: hay inicio y no hay fin (o el fin lo puso una apertura anterior), se anota la hora de ahora antes de armar el texto de la firma.
      // Si «ahora» queda antes del inicio (inicio mal escrito), no se inventa un fin. La hoja lo marca para que la persona lo confirme o lo cambie.
      if (st.reg.start && (!st.reg.end || st.reg.endAuto)) { var nowT = hhmm(); if (nowT >= st.reg.start) { st.reg.end = nowT; st.reg.endAuto = true; } else { st.reg.end = ''; st.reg.endAuto = false; } syncDid(st); persist(); }
      signErr = ''; signFixable = false; signOpen = true; signKey = ''; reviewed = false; reviewSnap = null;
      ensureSafety(); paint();
      try { els.sign.scrollIntoView({ block: 'nearest' }); } catch (e) { /* sin scroll */ }
      (els.signCb.parentNode.hidden ? els.signGo : els.signCb).focus();
    }
    function siteText() {
      var pd = procDef(st), tooth = str(st.site.tooth).trim(); if (!tooth) return 'sin pieza';
      var teeth = safetyTeeth(tooth);
      if (!teeth.length) return tooth.charAt(0).toLowerCase() + tooth.slice(1);
      var surf = pd.site === 'teeth_surfaces' && st.proc.surfaces.length ? ', caras ' + plantillas().SURFACES.filter(function (x) { return st.proc.surfaces.indexOf(x) >= 0; }).join('-') : '';
      return (teeth.length > 1 ? 'piezas ' : 'pieza ') + teeth.join(', ') + surf;
    }
    // Frase de alergias para la confirmación, sin repetir la palabra: «alergias: penicilina», «Alergias sin confirmar», «sin alergias referidas».
    function allergyShort() {
      var t = allergyInfo().text.trim(), m = /^alergias:\s*(.+)$/i.exec(t);
      if (m) return 'alergias: ' + m[1].charAt(0).toLowerCase() + m[1].slice(1);
      if (/^alergias sin confirmar/i.test(t)) return 'Alergias sin confirmar';
      return t.charAt(0).toLowerCase() + t.slice(1);
    }
    function buildSafetyExtras(nd) {
      els.signExtra.replaceChildren();
      if (nd.consent) {
        var sel = el('select', 'pc-input', null, { 'aria-label': 'Consentimiento informado' }), lab = field('Consentimiento informado (obligatorio en una cirugía)', sel);
        sel.append(new Option('No vinculado', ''));
        (safetyCtx && safetyCtx.consents || []).forEach(function (r) { sel.append(new Option(str(r.procedure_title) + ' · ' + new Date(r.signed_at).toLocaleDateString('es-MX'), r.id)); });
        sel.value = st.sign.consentId; if (sel.value !== st.sign.consentId) st.sign.consentId = '';
        sel.addEventListener('change', function () { if (frozen()) return; st.sign.consentId = sel.value; signErr = ''; persist(); paint(); });
        var help = !safetyCtx || safetyCtx.loading ? 'Buscando consentimientos…' : safetyCtx.consentsError ? 'No se pudieron consultar los consentimientos; no se marcará como verificado.' : (safetyCtx.consents || []).length ? '' : 'No hay documentos vigentes. Crea el consentimiento desde Historia clínica.';
        els.signExtra.append(lab); if (help) els.signExtra.append(el('p', 'pc-hint', help));
      }
      if (nd.bp) {
        var sys = el('input', 'pc-input pc-num', null, { type: 'number', inputmode: 'numeric', min: '50', max: '260', 'aria-label': 'Sistólica' }), dia = el('input', 'pc-input pc-num', null, { type: 'number', inputmode: 'numeric', min: '30', max: '160', 'aria-label': 'Diastólica' });
        sys.value = st.bp.sys; dia.value = st.bp.dia;
        var on = function () { if (frozen()) return; st.bp.sys = sys.value; st.bp.dia = dia.value; st.bp.na = false; st.bp.proposed = false; signErr = ''; persist(); paintSignNotes(); };
        sys.addEventListener('input', on); dia.addEventListener('input', on);
        var pair = el('div', 'pc-pair'); pair.append(sys, el('span', null, '/'), dia);
        var wrapBp = el('div', 'pc-field'); wrapBp.append(el('span', null, 'Presión arterial de hoy'), pair);
        els.bpHint = el('p', 'pc-hint', ''); els.bpErr = el('p', 'pc-err', '', { role: 'alert' }); els.bpWarn = el('p', 'pc-err', '', { role: 'alert' });
        els.signExtra.append(wrapBp, els.bpHint, els.bpErr, els.bpWarn);
      } else { els.bpErr = null; els.bpHint = null; els.bpWarn = null; }
      if (nd.weight) {
        var wi = el('input', 'pc-input pc-num', null, { type: 'number', inputmode: 'decimal', step: '0.1', min: '1', max: '400', 'aria-label': 'Peso del paciente en kilogramos' }); wi.value = st.sign.weight;
        wi.addEventListener('input', function () { if (frozen()) return; st.sign.weight = wi.value; persist(); paintSignNotes(); });
        els.signExtra.append(field('Peso del paciente (kg): para calcular la dosis máxima de anestesia (opcional)', wi));
      }
    }
    // Lo que MILA propuso en la nota (o «lo de siempre») y el doctor aún no revisa: se confirma en la hoja de firma.
    function reviewList() { return [st.bp.proposed && 'presión', st.anesthesia.proposed && 'anestesia', st.did.proposed && 'observaciones'].filter(Boolean); }
    function reviewPending() { return reviewList().length > 0 || defaultsPending(); }
    function reviewAll(on) {
      if (signBusy) { paint(); return; }
      if (on && !reviewed) {
        reviewSnap = { bp: st.bp.proposed, did: st.did.proposed, def: st.proc.defaultsOk, anes: st.anesthesia.proposed, at: st.anesthesia.at };
        st.bp.proposed = false; st.did.proposed = false; st.proc.defaultsOk = true; if (st.anesthesia.proposed) { st.anesthesia.proposed = false; if (!st.anesthesia.at) st.anesthesia.at = nowIso(); }
      } else if (!on && reviewed && reviewSnap) {
        // Desmarcar devuelve lo propuesto a «por revisar»: sin la casilla no se firma.
        st.bp.proposed = reviewSnap.bp; st.did.proposed = reviewSnap.did; st.proc.defaultsOk = reviewSnap.def; st.anesthesia.proposed = reviewSnap.anes; st.anesthesia.at = reviewSnap.at;
      }
      reviewed = on; if (!on) reviewSnap = null;
      signErr = ''; persist(); paint();
    }
    // La pieza o zona de la nota (si el formato la tiene), para revisarla en «Antes» con la misma ventana que en la nota.
    function siteBlank() {
      var T = plantillas(), pd = procDef(st), r = null; if (!T || !pd) return null;
      T.sentenceParts(pd.id, noteModel(st)).forEach(function (pg) { pg.sentences.forEach(function (sn) { sn.clauses.forEach(function (cl) { cl.parts.forEach(function (x) {
        if (!r && x && typeof x === 'object' && (x.kind === 'teeth' || x.kind === 'site' || x.kind === 'scope')) r = x;
      }); }); }); });
      return r;
    }
    // «Antes» — Seguridad: una casilla confirma paciente, sitio y alergias (se guardan por separado); debajo, lo que pide este procedimiento (consentimiento, presión, peso).
    function safetyBlock() {
      var w = el('section', 'pc-sec nt-safety', null, { 'aria-label': 'Seguridad antes de empezar' }); w.dataset.step = 'safety'; els.safety = w;
      var h = el('div', 'pc-sec-h'); h.append(el('h4', null, 'Seguridad')); w.append(h);
      els.safeSite = btn('', 'pc-btn nt-link nt-safe-site', function () { var b = siteBlank(); if (!b || frozen()) return; if (pop && pop.id === b.id) { closePop(true); return; } openBlank(b, els.safeSite); });
      els.safeSite.setAttribute('aria-haspopup', 'dialog'); els.safeSite.hidden = true;
      var lab = el('label', 'nt-check'); els.safeCb = el('input', null, null, { type: 'checkbox' });
      var tx = el('span'); els.safeDetail = el('small', null, '');
      tx.append(el('b', null, 'Confirmé paciente, sitio y alergias'), els.safeDetail); lab.append(els.safeCb, tx);
      els.safeCb.addEventListener('change', function () { confirmAll(els.safeCb.checked); });
      els.safeErr = el('p', 'pc-err nt-safe-err', '', { role: 'alert' }); els.safeErr.hidden = true;
      els.signExtra = el('div', 'nt-extra');
      w.append(els.safeSite, lab, els.safeErr, els.signExtra);
      return w;
    }
    /* «Antes» — Imágenes de esta zona: radiografías, fotos y hallazgos confirmados de las piezas de la consulta. Solo lectura. */
    var img = { key: '', token: 0, status: 'idle', data: null, open: false, teeth: [] };
    var IMG_TYPES = { periapical: 'Periapical', panoramic: 'Panorámica', panoramica: 'Panorámica', panoramic_xray: 'Panorámica', bitewing: 'Bitewing', aleta: 'Bitewing', cbct: 'Tomografía', tomography: 'Tomografía', tomografia: 'Tomografía', photo: 'Foto', foto: 'Foto', intraoral: 'Foto intraoral', extraoral: 'Foto extraoral' };
    var IMG_SRC = { radiograph: 'Radiografía', photo: 'Foto', odontogram: 'Odontograma' };
    function imgTeeth() {
      var t = safetyTeeth(str(st.site.tooth));
      if (!t.length && plan && plan.teeth && plan.teeth.length) t = plan.teeth.slice();
      return Array.isArray(t) ? t.slice() : [];
    }
    function imgKey(t) { return t.map(String).sort().join(','); }
    function imgNum(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
    function imgDate(v) {
      var s = str(v), m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s), d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(s);
      return isNaN(d.getTime()) ? '' : d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' });
    }
    function imgZone(t) { return t.length ? (t.length === 1 ? 'Pieza ' : 'Piezas ') + t.join(', ') : 'Toda la boca'; }
    function imgLoad(force) {
      if (!c.tenant || !c.patient) return;
      var t = imgTeeth(), key = imgKey(t);
      if (!force && img.key === key && img.status !== 'idle') return;
      var my = ++img.token; img.key = key; img.teeth = t; img.status = 'loading'; img.data = null;
      Promise.resolve().then(function () { return sb().rpc('smyl_consulta_tooth_evidence', { p_patient_id: c.patient, p_teeth: t }); }).then(function (r) {
        if (r && r.error) throw r.error;
        return r ? r.data : null;
      }).then(function (d) {
        if (disposed || my !== img.token) return;
        var ok = d && typeof d === 'object';
        img.data = ok ? { studies: Array.isArray(d.studies) ? d.studies : [], findings: Array.isArray(d.findings) ? d.findings : [], truncated: !!d.truncated } : { studies: [], findings: [], truncated: false };
        img.status = img.data.studies.length || img.data.findings.length ? 'ok' : 'empty';
        if (host.isConnected) paintImages();
      }, function (e) {
        if (disposed || my !== img.token) return;
        var msg = str(e && e.message);
        img.status = e && (e.code === 'PGRST202' || /Could not find the function/i.test(msg)) ? 'missing' : isNoAccess(e) ? 'noaccess' : 'error';
        if (host.isConnected) paintImages();
      });
    }
    // Al guardar evidencia (radiografía, foto o archivo) la lista se actualiza sola, si ya se había cargado alguna vez y es del mismo paciente.
    var IMG_EVENTS = ['smyl:dental-context-updated', 'smyl:clinical-photo-indexed', 'smyl:patient-file-created'];
    function onImgEvent(e) {
      if (disposed || img.status === 'idle' || !host.isConnected) return;
      var d = (e && e.detail) || {};
      if (d.patient && String(d.patient) !== String(c.patient)) return;
      if (d.tenant && c.tenant && String(d.tenant) !== String(c.tenant)) return;
      if (d.reason === 'draft' || d.reason === 'dentition') return; // borradores del mapa: no cambian las imágenes
      imgLoad(true); paintImages();
    }
    if (typeof window !== 'undefined' && window.addEventListener) IMG_EVENTS.forEach(function (n) { window.addEventListener(n, onImgEvent); });
    function imgHost(name, arg) {
      var fn = c[name]; if (typeof fn !== 'function') return;
      try { fn({ teeth: arg.slice() }); } catch (e) { /* el anfitrión decide */ }
    }
    function imagesBlock() {
      var w = el('section', 'pc-sec nt-img', null, { 'aria-label': 'Imágenes de esta zona' }); w.dataset.step = 'images'; els.img = w; w.hidden = true;
      var h = el('div', 'pc-sec-h'); h.append(el('h4', null, 'Imágenes de esta zona')); w.append(h);
      els.imgMsg = el('p', 'nt-img-msg', '', { role: 'status' });
      els.imgRetry = btn('Reintentar', 'pc-btn nt-link nt-img-retry', function () { imgLoad(true); paintImages(); });
      els.imgToggle = btn('', 'pc-btn nt-link nt-img-toggle', function () { img.open = !img.open; paintImages(); });
      els.imgToggle.setAttribute('aria-expanded', 'false');
      els.imgBody = el('div', 'nt-img-body'); els.imgBody.hidden = true;
      els.imgAct = el('div', 'nt-img-act');
      els.imgAll = btn('Ver todas', 'pc-btn nt-link nt-img-all', function () { imgHost('onOpenEvidence', img.teeth); });
      els.imgAdd = btn('Agregar radiografía o foto', 'pc-btn nt-link nt-img-add', function () { if (frozen()) return; imgHost('onAddEvidence', img.teeth); });
      els.imgAct.append(els.imgAll, els.imgAdd);
      w.append(els.imgMsg, els.imgRetry, els.imgToggle, els.imgBody, els.imgAct);
      return w;
    }
    function paintImages() {
      if (!els.img) return;
      if (view === 1) imgLoad(false);
      var s = img.status, d = img.data, lk = frozen();
      if (s === 'idle') { els.img.hidden = true; return; }
      els.img.hidden = s === 'missing';
      var msg = s === 'loading' ? 'Buscando imágenes…' : s === 'noaccess' ? 'Sin acceso' : s === 'error' ? 'No se pudieron leer las imágenes.'
        : s === 'empty' ? 'Sin radiografías ni fotos de ' + (img.teeth.length ? (img.teeth.length === 1 ? 'la pieza ' : 'las piezas ') + img.teeth.join(', ') : 'la boca') + ' todavía.' : '';
      els.imgMsg.textContent = msg; els.imgMsg.hidden = !msg;
      els.imgRetry.hidden = s !== 'error';
      var show = s === 'ok' && d; els.imgToggle.hidden = !show;
      if (!show) els.imgBody.hidden = true;
      else {
        var nr = 0, np = 0; d.studies.forEach(function (x) { if (x && x.source === 'photo') np++; else nr++; });
        var parts = [imgZone(img.teeth)];
        if (nr) parts.push(imgNum(nr, 'radiografía', 'radiografías'));
        if (np) parts.push(imgNum(np, 'foto', 'fotos'));
        if (d.findings.length) parts.push(imgNum(d.findings.length, 'hallazgo confirmado', 'hallazgos confirmados'));
        els.imgToggle.textContent = parts.join(' · ');
        els.imgToggle.setAttribute('aria-expanded', String(!!img.open)); els.imgBody.hidden = !img.open;
        if (img.open) {
          els.imgBody.replaceChildren();
          if (d.studies.length) {
            els.imgBody.append(el('h5', 'nt-img-h', 'Estudios'));
            var ul = el('ul', 'nt-img-list');
            d.studies.forEach(function (x) {
              x = x || {}; var ty = IMG_TYPES[str(x.type).toLowerCase()] || str(x.type) || IMG_SRC[x.source] || 'Estudio';
              var li = el('li', 'nt-img-i'), fe = imgDate(x.date), pz = Array.isArray(x.teeth) && x.teeth.length ? 'Piezas ' + x.teeth.join(', ') : '';
              li.append(el('b', null, ty), el('span', null, [fe, pz, str(x.label)].filter(Boolean).join(' · ')));
              ul.append(li);
            });
            els.imgBody.append(ul);
          }
          if (d.findings.length) {
            els.imgBody.append(el('h5', 'nt-img-h', 'Hallazgos confirmados'));
            var ul2 = el('ul', 'nt-img-list');
            d.findings.forEach(function (x) {
              x = x || {}; var li = el('li', 'nt-img-i'), where = [x.tooth != null && str(x.tooth) !== '' ? 'Pieza ' + x.tooth : '', str(x.surface)].filter(Boolean).join(' · ');
              li.append(el('b', null, where || 'Hallazgo'), el('span', null, [str(x.text), imgDate(x.date), IMG_SRC[x.source] || ''].filter(Boolean).join(' · ')));
              ul2.append(li);
            });
            els.imgBody.append(ul2);
          }
          if (d.truncated) els.imgBody.append(el('p', 'nt-img-more', 'Se muestran los más recientes.'));
        }
      }
      els.imgAll.hidden = typeof c.onOpenEvidence !== 'function';
      els.imgAdd.hidden = typeof c.onAddEvidence !== 'function'; els.imgAdd.disabled = lk;
      els.imgAct.hidden = els.imgAll.hidden && els.imgAdd.hidden;
    }
    // Registro opcional en «Antes», justo debajo de Seguridad (fuera de su sección: la casilla de seguridad sigue siendo una sola).
    function sterileBlock() {
      var sl = el('label', 'nt-check nt-sterile'); els.sterileCb = el('input', null, null, { type: 'checkbox' });
      sl.append(els.sterileCb, el('span', null, 'Instrumental estéril'));
      els.sterileCb.addEventListener('change', function () { if (frozen()) { paint(); return; } st.reg.sterile = els.sterileCb.checked; changed(); });
      els.cycle = el('input', 'nt-cycle', null, { type: 'text', maxlength: '40', placeholder: 'Ciclo o paquete (opcional)', 'aria-label': 'Ciclo o paquete de esterilización' }); els.cycle.value = st.reg.cycle;
      els.cycle.addEventListener('input', function () { if (frozen()) { paint(); return; } st.reg.cycle = els.cycle.value; changed(); });
      var sw = el('div', 'nt-sterile-w'); sw.append(sl, els.cycle);
      return sw;
    }
    // «Durante»: inicio, fin y quién asistió (opcional; se agrega al final del texto de la nota).
    function regRow() {
      var w = el('div', 'nt-reg', null, { role: 'group', 'aria-label': 'Registro de la consulta' });
      function lab(text, input) { var l = el('label', 'nt-reg-f'); l.append(el('span', null, text), input); return l; }
      function set(k, v) { if (frozen()) { paint(); return; } st.reg[k] = v; changed(); }
      els.regStart = el('input', 'pc-input nt-time', null, { type: 'time' });
      els.regEnd = el('input', 'pc-input nt-time', null, { type: 'time' });
      els.regAsst = el('input', 'pc-input nt-asst', null, { type: 'text', maxlength: '60', placeholder: 'Nombre (opcional)' });
      // Un solo botón a la vista: «Empezar ahora» pone el inicio; con inicio puesto pasa a «Terminar ahora», que pone el fin.
      // Las dos horas se pueden escribir o corregir a mano; si no se pulsa «Terminar ahora», al abrir la firma se propone la hora (endAuto).
      els.regNow = btn('Empezar ahora', 'pc-btn nt-reg-btn nt-reg-now', function () { if (frozen()) return; st.reg.start = hhmm(); st.reg.startAuto = false; changed(); });
      els.regStop = btn('Terminar ahora', 'pc-btn nt-reg-btn nt-reg-end', function () { if (frozen() || !st.reg.start) return; st.reg.end = hhmm(); st.reg.endAuto = false; changed(); });
      els.regInfo = el('p', 'nt-reg-info', '', { role: 'status' }); els.regInfo.hidden = true;
      ['input', 'change'].forEach(function (ev) {
        els.regStart.addEventListener(ev, function () { if (!frozen()) st.reg.startAuto = false; set('start', els.regStart.value); });
        els.regEnd.addEventListener(ev, function () { if (!frozen()) st.reg.endAuto = false; set('end', els.regEnd.value); });
      });
      els.regAsst.addEventListener('input', function () { set('assistant', els.regAsst.value); });
      var act = el('div', 'nt-reg-act'); act.append(els.regNow, els.regStop);
      w.append(lab('Inicio', els.regStart), lab('Fin', els.regEnd), act, lab('Asistió', els.regAsst), els.regInfo);
      return w;
    }
    function paintReg() {
      var lk = frozen(), r = st.reg;
      function sync(i, v) { if (i && document.activeElement !== i && i.value !== v) i.value = v; }
      if (els.regStart) {
        sync(els.regStart, r.start); sync(els.regEnd, r.end); sync(els.regAsst, r.assistant);
        els.regStart.disabled = lk; els.regEnd.disabled = lk; els.regAsst.disabled = lk; els.regNow.disabled = lk; els.regNow.hidden = !!r.start;
        els.regStop.disabled = lk; els.regStop.hidden = !r.start || (!!r.end && !r.endAuto);
        var mins = regMinutes(r.start, r.end), warn = mins !== null && mins < 0;
        var solo = mins === null && r.startAuto && !!r.start;
        els.regInfo.hidden = mins === null && !solo; els.regInfo.dataset.warn = String(warn);
        els.regInfo.textContent = solo ? 'Hora de inicio puesta (inicio automático al confirmar la seguridad): corrígela si hace falta.' : mins === null ? '' : warn ? 'El fin queda antes del inicio: revisa las horas.' : 'Duración: ' + durText(mins) + (r.startAuto ? ' (inicio automático al confirmar la seguridad)' : '') + (r.endAuto ? ' (fin propuesto al abrir la firma)' : '');
      }
      if (els.sterileCb) { els.sterileCb.checked = r.sterile; els.sterileCb.disabled = lk; sync(els.cycle, r.cycle); els.cycle.disabled = lk; }
    }
    function patientName() { try { return (typeof c.patientLine === 'function' && (c.patientLine() || {}).name) || 'Paciente'; } catch (e) { return 'Paciente'; } }
    function paintSafety() {
      if (!els.safety) return;
      var lk = frozen();
      if (view === 1 && !locked()) ensureSafety();
      var nd = needs(), key = [nd.consent, nd.bp, nd.weight, nd.asaError, safetyCtx && safetyCtx.loading, safetyCtx && safetyCtx.consents && safetyCtx.consents.length].join('|');
      if (key !== safeKey) { safeKey = key; buildSafetyExtras(nd); }
      var ok = safetyDone(); els.safeCb.checked = ok; els.safeCb.disabled = lk;
      els.safeDetail.textContent = [patientName(), siteText(), allergyShort()].join(' · ') + (st.bp.proposed ? ' y la presión que propuso MILA' : '');
      var sb = siteBlank(); els.safeSite.hidden = !sb;
      if (sb) { var t = str(st.site.tooth).trim(); els.safeSite.textContent = t ? cap(siteText()) + ' · cambiar' : 'Elegir pieza o zona'; els.safeSite.disabled = lk; }
      var ex = extrasMissing(); if (ok && !ex.length) safeHit = false;
      els.safeErr.hidden = !safeHit; els.safeErr.textContent = !safeHit ? '' : !ok ? 'Antes de firmar, confirma paciente, sitio y alergias (si cambiaste la pieza, confírmala de nuevo).' : 'Antes de firmar falta ' + ex.join(' y ') + '.';
      els.signExtra.querySelectorAll('input,select').forEach(function (x) { x.disabled = lk; });
      paintSignNotes();
    }
    function paintSignNotes() {
      var nd = needs();
      if (els.bpHint) els.bpHint.textContent = nd.type === 'surgery' ? 'Obligatoria en una cirugía.' : nd.bpRequired ? (nd.asaError && !nd.asa ? PS.ASA_ERROR_TEXT : 'Obligatoria: el paciente es ASA ' + nd.asa + '.') : 'Opcional si el paciente no es de riesgo.';
      if (els.bpErr) { var bad = bpValue(st) === false; els.bpErr.hidden = !bad; els.bpErr.textContent = bad ? 'Revisa las cifras: la sistólica debe ser mayor' : ''; }
      if (els.bpWarn) { var bp = bpValue(st), al = bp && PS ? PS.bpAlert(bp) : null; els.bpWarn.hidden = !al; els.bpWarn.textContent = al ? al.text : ''; }
    }
    // Lo que pasará de verdad al firmar, leído del estado (no un texto fijo).
    function signMaterialText() {
      var m = st.materials, has = m.items.length > 0;
      if (m.na || (!has && !str(m.text).trim())) return 'Sin material';
      if (!canInv) return 'Se anota, no se descuenta (tu rol no descuenta inventario)';
      if (!has) return 'Se anota, no se descuenta (es solo una nota)';
      return 'Se descuenta: ' + materialSummary(st);
    }
    function signCuentaText() {
      if (!st.service.items.length) return NO_SERVICE_TEXT;
      if (st.service.proposed) return CONFIRM_SERVICE_ACCOUNT_TEXT;
      var a = appt(); if (!a || CHARGE_STATES.indexOf(a.status) < 0) return NO_APPT_TEXT;
      return 'Queda por cobrar: ' + st.service.items.map(svcLabel).join(', ');
    }
    function paintSign() {
      if (!els.sign) return;
      var show = signOpen && !locked(); els.sign.hidden = !show; els.signScrim.hidden = !show;
      if (!show) return;
      // Si MILA propone algo nuevo con la casilla marcada, la revisión anterior ya no basta.
      if (reviewed && reviewPending()) { reviewed = false; reviewSnap = null; }
      var pend = reviewList(), dflt = defaultsPending(), rv = reviewed || reviewPending();
      els.signCb.parentNode.hidden = !rv; els.signCb.checked = reviewed;
      els.signDetail.textContent = [pend.length ? 'Lo que propuso MILA (' + pend.join(', ') + ')' : '', dflt ? 'lo de siempre prellenado (marcado en la nota)' : ''].filter(Boolean).join(' y ');
      els.sumSafe.textContent = [patientName(), siteText(), allergyShort()].join(' · ');
      els.sumMat.textContent = signMaterialText(); els.sumCta.textContent = signCuentaText(); els.sumReg.textContent = (regText(st) || '—') + (st.reg.endAuto && st.reg.end ? ' (fin: hora de este equipo al abrir la firma; cámbiala en «Durante» si no es)' : '');
      var pw = planWanted(); els.sumPlanT.hidden = !pw; els.sumPlan.hidden = !pw; els.sumPlan.textContent = pw ? 'Al firmar, «' + plan.label + '» queda como realizada en el plan.' : '';
      els.signErr.hidden = !signErr; els.signErr.textContent = signErr || ''; els.signFix.hidden = !(signErr && signFixable);
      els.signGo.disabled = signBusy; els.signBack.disabled = signBusy; els.signCb.disabled = signBusy;
      els.signFix.disabled = signBusy;
      els.signGo.textContent = signBusy ? 'Firmando…' : 'Firmar';
    }
    // «Antes»: una casilla confirma las dos cosas (se guardan por separado): sitio y alergias. La pieza y la presión que propuso MILA quedan revisadas.
    function confirmAll(on) {
      if (frozen()) { paint(); return; }
      st.site.confirmed = on; st.site.at = on ? nowIso() : null; st.allergies.done = on;
      // Al confirmar la seguridad empieza la consulta: se propone la hora de inicio si está vacía (desmarcar no la borra).
      if (on && !st.reg.start) { st.reg.start = hhmm(); st.reg.startAuto = true; }
      if (on) { st.site.proposed = false; st.bp.proposed = false; safeHit = false; }
      signErr = ''; persist(); paint();
    }
    function signBlock() {
      var w = el('section', 'nt-sign', null, { 'aria-label': 'Firmar nota' }); w.hidden = true; els.sign = w;
      // Fondo atenuado (solo celular, por CSS): tocarlo es «Volver».
      els.signScrim = el('div', 'nt-sign-scrim'); els.signScrim.hidden = true; els.signScrim.addEventListener('click', function () { if (!signBusy) closeSign(); });
      var lab = el('label', 'nt-check'); els.signCb = el('input', null, null, { type: 'checkbox' });
      var tx = el('span'), strong = el('b', null, 'Revisé lo que propuso MILA o lo de siempre'); els.signDetail = el('small', null, '');
      tx.append(strong, els.signDetail); lab.append(els.signCb, tx); lab.hidden = true;
      els.signCb.addEventListener('change', function () { reviewAll(els.signCb.checked); });
      var sum = el('dl', 'nt-sum'); els.sumSafe = el('dd', null, '');
      els.sumMat = el('dd', null, ''); els.sumCta = el('dd', null, ''); els.sumReg = el('dd', null, '');
      els.sumPlanT = el('dt', null, 'Plan'); els.sumPlan = el('dd', null, ''); els.sumPlanT.hidden = true; els.sumPlan.hidden = true;
      sum.append(el('dt', null, 'Al firmar'), el('dd', null, 'Ya no se edita; se corrige con adenda.'), el('dt', null, 'Seguridad'), els.sumSafe, el('dt', null, 'Material'), els.sumMat, el('dt', null, 'Cuenta'), els.sumCta, el('dt', null, 'Registro'), els.sumReg); sum.append(els.sumPlanT, els.sumPlan);
      els.signErr = el('p', 'pc-err', '', { role: 'alert' }); els.signErr.hidden = true;
      // Si falta consentimiento, presión o peso, se corrigen en «Antes» (donde se capturan).
      els.signFix = btn('Corregir en «Antes»', 'pc-btn nt-link nt-sign-fix', function () { if (signBusy) return; closeSign(); setView(1, true); }); els.signFix.hidden = true;
      var foot = el('div', 'nt-foot nt-sign-foot'); els.signBack = btn('Volver', 'pc-btn nt-link', function () { closeSign(); els.saveBtn.focus(); });
      els.signGo = btn('Firmar', 'pc-btn pc-primary pc-sign-go', function () { runSave(true); });
      foot.append(els.signBack, el('span', 'nt-sp'), els.signGo);
      w.append(el('h3', 'nt-sign-t', 'Firmar nota'), lab, sum, els.signErr, els.signFix, foot);
      return w;
    }

    // «Parte del plan»: qué parte del tratamiento aceptado trae esta cita y la casilla que la liga a la nota (solo texto del servidor con textContent).
    function planBlock() {
      var w = el('section', 'pc-plan', null, { 'aria-label': 'Parte del plan de tratamiento', 'data-pc-plan': '' }); els.plan = w; w.hidden = true;
      els.planLine = el('p', 'pc-plan-line'); els.planLine.dataset.pcPlanLine = '';
      var lab = el('label', 'pc-plan-check'); els.planCb = el('input', null, null, { type: 'checkbox', 'data-pc-plan-check': '' }); els.planCbText = el('span');
      lab.append(els.planCb, els.planCbText);
      els.planCb.addEventListener('change', function () { if (frozen() || st.plan.linked || !plan) { paint(); return; } st.plan.off = !els.planCb.checked; signErr = ''; persist(); paint(); });
      els.planNote = el('p', 'pc-hint pc-plan-note', '', { role: 'status' }); els.planNote.dataset.pcPlanNote = '';
      w.append(els.planLine, lab, els.planNote);
      return w;
    }
    function paintPlan() {
      if (!els.plan) return;
      var show = !!plan || !!planNotice; els.plan.hidden = !show; if (!show) return;
      els.planLine.hidden = !plan; els.planCb.parentNode.hidden = !plan;
      if (plan) {
        var saved = st.plan.linked || st.materials.noteSaved || st.note.revision != null;
        els.planLine.textContent = planLine();
        els.planCb.checked = planWanted();
        els.planCb.disabled = signBusy || saved || locked();
        els.planCbText.textContent = st.plan.linked ? 'Ligada a «' + plan.label + '»' : 'Esta consulta realiza «' + plan.label + '»';
        els.planCb.parentNode.hidden = !st.plan.linked && saved;
        els.planNote.textContent = st.plan.linked ? 'Queda en curso y pasa a realizada cuando firmes la nota.' : saved ? 'Esta nota ya se guardó sin ligar la parte; regístrala desde Procedimientos aceptados.' : '';
        els.planNote.hidden = !els.planNote.textContent;
      } else { els.planNote.textContent = planNotice; els.planNote.hidden = false; }
    }
    function draw() {
      closePop(false); if (sheet) sheet.close(false);
      els = {};
      var T = plantillas(), pd = procDef(st);
      if (!T || !pd) { host.replaceChildren(el('p', 'pc-err', 'La consulta por procedimiento no está disponible: recarga la página.')); return; }
      var wrap = el('section', 'pc-wrap nt nt-live', null, { 'aria-label': 'Consulta por procedimiento' }); els.wrap = wrap;
      els.msg = el('p', 'pc-msg', '', { role: 'status' }); els.msg.hidden = true;
      els.details = el('ul', 'pc-details'); els.details.hidden = true;
      els.acare = btn('Preparar indicaciones y seguimiento', 'pc-btn pc-aftercare', function () { if (aftercareId && typeof c.offerAftercare === 'function') { try { c.offerAftercare(aftercareId); } catch (e) { /* opcional */ } } }); els.acare.hidden = true;
      panel = el('div', 'pc-mila', null, { 'aria-live': 'polite' }); panel.hidden = true; els.panel = panel;
      var bar = patientBar(), step1 = procBar();
      var card = el('div', 'nt-note nt-step'); els.nstep2 = card; els.paper = el('div', 'nt-paper', null, { 'aria-label': 'Nota de la consulta' });
      // «Otro»: cuadro de texto libre «¿Qué se hizo?» (crece al escribir).
      els.queWrap = el('div', 'nt-que'); els.queWrap.hidden = true;
      els.hintQue = el('p', 'nt-hint', 'Elige el servicio para llenar la nota más rápido'); els.hintQue.hidden = !!st.service.items.length;
      els.que = el('textarea', 'nt-que-ta', null, { rows: '2', maxlength: String(MAX_DID), placeholder: '¿Qué se hizo?', 'aria-label': '¿Qué se hizo?', 'data-que': '' }); els.que.value = str(st.proc.values.que);
      els.que.addEventListener('input', function () { if (frozen()) return; touch(); st.proc.values.que = els.que.value; st.did.proposed = false; changed(); growQue(); });
      els.queWrap.append(els.hintQue, els.que);
      els.defNote = el('p', 'pc-hint nt-defaults', ''); els.defNote.hidden = true;
      // Lo opcional que falta no va en la oración: fichas «+ …» debajo de la nota.
      els.optRow = el('div', 'nt-optrow'); els.optChips = el('div', 'nt-optchips', null, { role: 'group', 'aria-label': 'Agregar a la nota' });
      els.optRow.append(el('span', 'nt-optrow-l', 'Agregar si hizo falta:'), els.optChips); els.optRow.hidden = true;
      card.append(stepHead(2, 'Durante'), els.defNote, els.queWrap, els.paper, els.optRow, regRow(), nextBtn(2));
      var closeBox = el('div', 'nt-close nt-step'), rows = el('div', 'nt-rows'); els.nstep3 = closeBox; rows.append(cuentaRow(), nextRow(), msgRow()); if (typeof c.onOpenPlan === 'function' || typeof c.onQuote === 'function') rows.append(planRow()); closeBox.append(stepHead(3, 'Después'), rows, nextBtn(3));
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
      // Pie (dentro de «Para firmar»): lo que falta, «Firmar nota» y el borrador.
      els.foot = el('div', 'nt-foot');
      els.draftBtn = btn('Guardar borrador', 'pc-btn nt-link pc-draft', function () { runSave(false); });
      els.missing = el('span', 'pc-missing', '', { role: 'status' });
      els.saveBtn = btn('Firmar nota', 'pc-btn pc-primary pc-save', function () { openSign(); });
      els.draftSaved = el('span', 'pc-draft-saved', '', { role: 'status' }); els.draftSaved.hidden = true;
      els.foot.append(els.missing, els.saveBtn, els.draftBtn, els.draftSaved);
      els.footErr = el('p', 'pc-err nt-foot-err', '', { role: 'alert' }); els.footErr.hidden = true;
      // Columna derecha «Para firmar»: alergias, ASA, lista, pie y la hoja de firma.
      var aside = el('aside', 'nt-aside', null, { 'aria-label': 'Para firmar' });
      var al = el('div', 'pc-allergy nt-al'); al.dataset.step = 'allergies'; els.row_allergies = al;
      els.dat_allergies = el('span', 'pc-dat pc-allergy-text', '', { role: 'status' }); els.alA = el('div', 'nt-al-a'); els.alAb = confirmLink(); els.alAb.hidden = true; al.append(els.dat_allergies, els.alA, els.alAb);
      els.asa = el('p', 'nt-asa'); els.asa.hidden = true; els.ck = el('ul', 'nt-ck');
      var signEl = signBlock();
      aside.append(el('h3', 'nt-aside-h', 'Para firmar'), al, els.asa, els.ck, els.foot, els.footErr, els.signScrim, signEl);
      var stages = el('nav', 'nt-stages', null, { 'aria-label': 'Etapas de la consulta' });
      STAGE_TITLES.forEach(function (t, k) {
        var n = k + 1, b = el('button', 'nt-stage', null, { type: 'button', 'data-stage': String(n) });
        els['stn' + n] = el('span', 'nt-stage-n', String(n), { 'aria-hidden': 'true' }); b.append(els['stn' + n], el('span', 'nt-stage-t', t));
        b.addEventListener('click', function () { setView(n, true); });
        els['stage' + n] = b; stages.append(b);
      });
      var main = el('div', 'nt-main'); main.append(stages, step1, card, closeBox, els.retry);
      var cols = el('div', 'nt-cols'); cols.append(main, aside);
      wrap.append(bar, planBlock(), els.msg, els.details, els.acare, panel, cols);
      host.replaceChildren(wrap);
      loadAsaView();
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
        panel.append(ul, el('p', 'pc-hint', 'Revisa lo que marcó MILA (en azul) y confírmalo.'));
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
      if (!nav || !nav.mediaDevices || !nav.mediaDevices.getUserMedia || !root.MediaRecorder) { showPanel({ error: 'Este dispositivo no permite dictar. Puedes llenar la consulta tocando las opciones.' }); return; }
      nav.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).then(function (stream) {
        var chunks = [], type = mimeType(), recorder = new root.MediaRecorder(stream, type ? { mimeType: type } : undefined), started = Date.now();
        rec = { recorder: recorder, stream: stream, timer: null };
        recorder.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
        recorder.onstop = function () {
          var seconds = Math.max(1, Math.ceil((Date.now() - started) / 1000)), blob = new Blob(chunks, { type: (recorder.mimeType || 'audio/webm').split(';')[0] });
          stopTracks(); rec = null;
          if (!host.isConnected || !blob.size) { if (host.isConnected) showPanel({ error: 'No se escuchó nada. Puedes llenar la consulta tocando las opciones.' }); return; }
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
      }).catch(function () { rec = null; showPanel({ error: 'No se pudo usar el micrófono. Puedes llenar la consulta tocando las opciones.' }); });
    }
    function send(blob, seconds) {
      showPanel({ status: 'MILA está transcribiendo…' });
      var fail = function (m) { if (host.isConnected) showPanel({ error: str(m) + ' Puedes llenar la consulta tocando las opciones.' }); };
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
    initProc();
    plan = cleanPlan(typeof c.planItem === 'function' ? (function () { try { return c.planItem(); } catch (e) { return null; } })() : c.planItem);
    if (plan) seedPlan(false);
    draw();
    watch();
    applyKits();
    ensureCatalog();
    return { receive: receive, setPlanItem: setPlanItem, setFormat: chooseProc, state: function () { return st; }, afterSaved: afterSaved, dispose: function () { disposed = true; if (typeof window !== 'undefined' && window.removeEventListener) IMG_EVENTS.forEach(function (n) { window.removeEventListener(n, onImgEvent); }); if (root.removeEventListener) root.removeEventListener('smyl:inbox-access', onInboxAccess); closePop(false); if (sheet) sheet.close(false); stopTracks(); rec = null; live = live.filter(function (p) { return p !== self; }); } };
  }

  /* La parte del plan que la cita lleva ligada (smyl_appointment_procedure). La lee quien monta la tarjeta y se la pasa con setPlanItem.
     Entra solo una parte «aceptada», o «en curso» con la nota de esta misma consulta. Sin permiso o sin la función en el servidor: no se muestra nada. Otro fallo: aviso discreto; nunca bloquea la consulta. */
  function cleanPlan(x) {
    if (!x || typeof x !== 'object') return null;
    var id = str(x.executionId || x.execution_id); if (!id) return null;
    function list(v) { return Array.isArray(v) ? v.map(str).filter(Boolean) : []; }
    return { executionId: id, label: str(x.label).trim() || 'Procedimiento del plan', serviceId: str(x.serviceId || x.service_id), teeth: list(x.teeth), surfaces: list(x.surfaces), status: str(x.status) };
  }
  var PLAN_READ_FAIL = 'No se pudo leer la parte del plan de esta cita';
  function loadPlanItem(appointment, state) {
    var a = appointment && appointment.id ? appointment : null;
    if (!a || !root.sb || typeof root.sb.rpc !== 'function') return Promise.resolve({ item: null, notice: '' });
    return Promise.resolve().then(function () { return root.sb.rpc('smyl_appointment_procedure', { p_appointment_id: a.id }); }).then(function (r) {
      if (r && r.error) throw r.error;
      var row = r ? r.data : null; if (Array.isArray(row)) row = row[0] || null;
      if (!row || typeof row !== 'object' || !row.execution_id) return { item: null, notice: '' };
      var mine = !!(state && state.plan && state.plan.linked && state.plan.executionId === row.execution_id);
      if (row.status !== 'accepted' && !(row.status === 'in_progress' && mine)) return { item: null, notice: '' };
      return { item: cleanPlan({ executionId: row.execution_id, label: row.label, serviceId: row.service_id, teeth: row.teeth, surfaces: row.surfaces, status: row.status }), notice: '' };
    }).then(null, function (e) {
      var code = e && e.code, msg = str(e && e.message);
      if (isNoAccess(e) || code === 'PGRST202' || code === '42883' || /could not find the function|function .* does not exist/i.test(msg)) return { item: null, notice: '' };
      return { item: null, notice: PLAN_READ_FAIL };
    });
  }

  // Chat de WhatsApp vinculado al paciente (el mismo vínculo que usa Cobros). Solo busca si el usuario tiene Mensajes; la tabla la filtra RLS.
  function findWhatsappChat(tenant, patient) {
    var I = root.SmylInbox, sb = root.sb;
    if (!tenant || !patient || !I || typeof I.canAccess !== 'function' || !I.canAccess() || !sb || typeof sb.from !== 'function') return Promise.resolve(null);
    return Promise.resolve().then(function () {
      return sb.from('camila_lana_handoffs').select('lana_conversation_id,lana_channel,updated_at').eq('tenant_id', tenant).eq('patient_id', patient).order('updated_at', { ascending: false }).limit(5);
    }).then(function (r) {
      if (r && r.error) throw r.error;
      var row = ((r && r.data) || []).find(function (x) { return x && x.lana_channel === 'whatsapp' && x.lana_conversation_id; });
      return row ? String(row.lana_conversation_id) : null;
    });
  }

  // Permiso de promociones del paciente ('granted' | 'revoked' | 'unknown'), o null si no se pudo leer. El servidor valida permiso y alcance.
  function readMarketingConsent(patient) {
    var sb = root.sb;
    if (!patient || !sb || typeof sb.rpc !== 'function') return Promise.resolve(null);
    return Promise.resolve().then(function () { return sb.rpc('smyl_patient_privacy_status', { p_patient_id: patient }); }).then(function (r) {
      if (r && r.error && (r.error.code === '42501' || /permiso/i.test(str(r.error.message)))) return 'noaccess';
      if (!r || r.error) return null;
      var d = r.data, m = d && typeof d === 'object' ? d.marketing : null, st = m && typeof m === 'object' ? m.state : null;
      if (!m) return null;   // sin la clave no se sabe: no se dice «falta su permiso»
      return st === 'granted' || st === 'revoked' || st === 'unknown' ? st : 'unknown';
    }, function () { return null; });
  }

  return { findWhatsappChat: findWhatsappChat, readMarketingConsent: readMarketingConsent, loadPlanItem: loadPlanItem, STEPS: STEPS, parseDictation: parseDictation, progress: progress, applyDictation: applyDictation, prefill: prefill, stepStatus: stepStatus, blank: blank, mount: mount,
    noteText: noteText, noteModel: noteModel, ageText: ageText, chargeFailure: chargeFailure, chargeOutcome: chargeOutcome, chargeSummary: chargeSummary, CHARGE_STATES: CHARGE_STATES,
    todayKey: todayKey, usableLots: usableLots, stockItems: stockItems, planConsumption: planConsumption, eligibleLocations: eligibleLocations, materialSummary: materialSummary, regText: regText, lotPreview: lotPreview, NO_ACCESS_TEXT: NO_ACCESS_TEXT };
});
