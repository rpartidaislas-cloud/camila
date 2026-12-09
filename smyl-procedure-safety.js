/* Procedimiento: verificación de seguridad y registro de anestesia, en una pantalla propia (v2).
 *
 * Se abre desde tres lugares y es la MISMA pantalla: la herramienta «Procedimiento» de Consultorio y Agenda
 * (smyl-clinical-tools.js), el botón «Registrar procedimiento» de la pestaña Consulta del expediente y la etapa
 * «En tratamiento» del plan. Cuando nace de una aceptación, conserva decisión, concepto, capítulo, consentimiento y
 * nota en `smyl_procedure_executions`. La aceptación económica nunca equivale a trabajo clínico realizado: sólo la
 * firma profesional de la nota convierte la ejecución en completada.
 *
 * Tres tipos, para no pedir de más:
 *   - Sin anestesia: sitio y alergias. La presión es opcional.
 *   - Con anestesia: además el anestésico y los cartuchos. La presión es obligatoria si el paciente es ASA II o más.
 *   - Cirugía: la presión siempre.
 * Dosis máximas: referencia habitual para adultos sanos (lidocaína 2% y articaína 4% con epinefrina, 7 mg/kg hasta 500 mg;
 * mepivacaína 3%, 6,6 mg/kg hasta 400 mg; cartucho de 1,8 ml). Es un aviso: el registro refleja lo que se administró y la
 * decisión clínica es del profesional. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SmylProcedureSafety = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var ANESTHETICS = [
    { id: 'lidocaine', label: 'Lidocaína 2% con epinefrina', short: 'Lidocaína 2%', mgPerCartridge: 36, maxMgPerKg: 7, maxMg: 500 },
    { id: 'articaine', label: 'Articaína 4% con epinefrina', short: 'Articaína 4%', mgPerCartridge: 72, maxMgPerKg: 7, maxMg: 500 },
    { id: 'mepivacaine', label: 'Mepivacaína 3% sin vasoconstrictor', short: 'Mepivacaína 3%', mgPerCartridge: 54, maxMgPerKg: 6.6, maxMg: 400 }
  ];
  var MAX_CARTRIDGES = 12;
  var TYPES = [['none', 'Sin anestesia'], ['anesthesia', 'Con anestesia'], ['surgery', 'Cirugía']];
  var AREAS = ['Cuadrante superior derecho', 'Cuadrante superior izquierdo', 'Cuadrante inferior derecho', 'Cuadrante inferior izquierdo', 'Arcada superior', 'Arcada inferior', 'Boca completa'];
  var TOOTH = '(?:[1-4][1-8]|[5-8][1-5])'; // permanentes 11–48 y temporales 51–85
  var TOOTH_LIST = new RegExp('^' + TOOTH + '(?:\\s*(?:,|;|/|-| y )\\s*' + TOOTH + ')*$', 'i');

  function agent(id) { return ANESTHETICS.filter(function (a) { return a.id === id; })[0] || null; }
  function num(value) {
    if (value === '' || value == null) return null;
    var n = Number(value);
    return isFinite(n) ? n : null;
  }
  function round1(n) { return Math.round(n * 10) / 10; }

  // Dosis administrada frente al máximo por peso. level: ok | warn (desde 75%) | over | noweight | none
  function dose(agentId, cartridges, weightKg) {
    var a = agent(agentId), c = Math.max(0, Math.min(MAX_CARTRIDGES, Math.floor(num(cartridges) || 0)));
    if (!a || !c) return { level: 'none', mg: 0, maxMg: null, pct: 0, cartridges: c };
    var mg = round1(a.mgPerCartridge * c), w = num(weightKg);
    if (!w || w < 1 || w > 400) return { level: 'noweight', mg: mg, maxMg: null, pct: 0, cartridges: c };
    var maxMg = round1(Math.min(a.maxMgPerKg * w, a.maxMg)), pct = Math.round(mg / maxMg * 100);
    return { level: pct > 100 ? 'over' : pct >= 75 ? 'warn' : 'ok', mg: mg, maxMg: maxMg, pct: pct, cartridges: c };
  }

  function bpFrom(sys, dia) {
    var s = num(sys), d = num(dia);
    if (s == null && d == null) return null;
    if (s == null || d == null || s < 50 || s > 260 || d < 30 || d > 160 || d >= s) return false;
    return { systolic: Math.round(s), diastolic: Math.round(d) };
  }
  // Aviso (no bloqueo) por presión fuera de rango para atender.
  function bpAlert(bp) {
    if (!bp) return null;
    if (bp.systolic >= 180 || bp.diastolic >= 110) return { kind: 'high', text: 'Presión alta (' + bp.systolic + '/' + bp.diastolic + '). Valora diferir un procedimiento electivo y pide valoración médica.' };
    if (bp.systolic < 90 || bp.diastolic < 60) return { kind: 'low', text: 'Presión baja (' + bp.systolic + '/' + bp.diastolic + '). Valora al paciente antes de anestesiar.' };
    return null;
  }
  // Sitio: una o varias piezas FDI (11–48, o temporales 51–85) o una zona de la lista.
  function siteError(text) {
    var t = String(text || '').trim();
    if (!t) return 'Escribe la pieza o elige una zona.';
    if (TOOTH_LIST.test(t) || AREAS.indexOf(t) >= 0) return '';
    return 'Escribe piezas válidas (11 a 48, o 51 a 85 si son temporales), separadas por comas, o elige una zona.';
  }
  /* Odontograma de selección (FDI). Cuadrantes en el orden en que se ven en boca: arriba derecha/izquierda, abajo derecha/izquierda. */
  var QUADRANTS = {
    permanent: [{ key: 'q1', label: 'Superior derecho', teeth: ['18', '17', '16', '15', '14', '13', '12', '11'] }, { key: 'q2', label: 'Superior izquierdo', teeth: ['21', '22', '23', '24', '25', '26', '27', '28'] },
      { key: 'q4', label: 'Inferior derecho', teeth: ['48', '47', '46', '45', '44', '43', '42', '41'] }, { key: 'q3', label: 'Inferior izquierdo', teeth: ['31', '32', '33', '34', '35', '36', '37', '38'] }],
    deciduous: [{ key: 'q5', label: 'Superior derecho', teeth: ['55', '54', '53', '52', '51'] }, { key: 'q6', label: 'Superior izquierdo', teeth: ['61', '62', '63', '64', '65'] },
      { key: 'q8', label: 'Inferior derecho', teeth: ['85', '84', '83', '82', '81'] }, { key: 'q7', label: 'Inferior izquierdo', teeth: ['71', '72', '73', '74', '75'] }]
  };
  var TOOTH_TOKEN = new RegExp(TOOTH, 'g');
  /* Piezas escritas en el campo (solo si TODO el texto es una lista de piezas; una zona como «Arcada superior» no marca ninguna). */
  function parseTeeth(text) {
    var t = String(text || '').trim();
    if (!t || !TOOTH_LIST.test(t)) return [];
    var seen = {}, out = [];
    (t.match(TOOTH_TOKEN) || []).forEach(function (n) { if (!seen[n]) { seen[n] = 1; out.push(n); } });
    return out;
  }
  function formatTeeth(list) {
    var seen = {};
    return (list || []).filter(function (n) { return TOOTH_LIST.test(String(n)) && !seen[n] && (seen[n] = 1); }).sort(function (a, b) { return Number(a) - Number(b); }).join(', ');
  }
  function toggleTooth(text, tooth) {
    var list = parseTeeth(text), at = list.indexOf(tooth);
    if (at >= 0) list.splice(at, 1); else list.push(tooth);
    return formatTeeth(list);
  }
  // asaError: no se pudo leer el ASA. Se falla del lado seguro: con anestesia se exige la presión de hoy (nunca se supone ASA I).
  var ASA_ERROR_TEXT = 'No se pudo leer el ASA del paciente: registra la presión de hoy.';
  function needsBp(type, asa, asaError) {
    if (type === 'surgery') return true;
    if (type === 'anesthesia' && asaError) return true;
    return type === 'anesthesia' && (asa === 'II' || asa === 'III' || asa === 'IV');
  }

  // values: {type, tooth, siteConfirmed, siteAt, allergiesReviewed, consentVerified, systolic, diastolic, agent, cartridges, anesthesiaAt, weightKg}
  // opts: {asa}. Devuelve {error} o {value}.
  function build(values, opts) {
    var v = values || {}, o = opts || {}, type = ['none', 'anesthesia', 'surgery'].indexOf(v.type) >= 0 ? v.type : 'anesthesia';
    var bad = siteError(v.tooth);
    if (bad) return { error: bad };
    if (!v.siteConfirmed) return { error: 'Confirma el sitio con el paciente antes de guardar.' };
    if (!v.allergiesReviewed) return { error: 'Confirma que revisaste las alergias del paciente.' };
    if (type === 'surgery' && !(v.consentVerified && v.consentId)) return { error: 'Vincula un consentimiento informado vigente antes de registrar una cirugía.' };
    var bp = bpFrom(v.systolic, v.diastolic);
    if (bp === false) return { error: 'Revisa la presión arterial: la sistólica debe ser mayor que la diastólica.' };
    if (!bp && needsBp(type, o.asa, o.asaError)) return { error: type === 'surgery' ? 'En una cirugía se registra la presión arterial de hoy.' : o.asaError && !o.asa ? ASA_ERROR_TEXT : 'Registra la presión arterial de hoy (el paciente es ASA ' + o.asa + ').' };
    var tooth = String(v.tooth).trim().slice(0, 60);
    // v3: `confirmed_tooth` es la pieza que el paciente confirmó; el servidor rechaza el bloque si `tooth` cambió después.
    var out = { v: 3, type: type, site: { tooth: tooth, confirmed: true, confirmed_tooth: tooth }, checks: { allergies_reviewed: true, consent_verified: !!v.consentVerified } };
    if (v.siteAt) out.site.at = v.siteAt;
    if (v.consentId) out.informed_consent_id = String(v.consentId);
    if (bp) { out.bp = { systolic: bp.systolic, diastolic: bp.diastolic }; var al = bpAlert(bp); if (al) out.bp.alert = al.kind; }
    var a = type === 'none' ? null : agent(v.agent);
    if (type === 'anesthesia' && !a) return { error: 'Elige el anestésico que se usó.' };
    if (a) {
      var d = dose(a.id, v.cartridges, v.weightKg);
      if (!d.cartridges) return { error: 'Indica cuántos cartuchos de anestesia se usaron.' };
      out.anesthesia = { agent: a.id, agent_label: a.label, cartridges: d.cartridges, mg: d.mg, max_mg: d.maxMg, weight_kg: num(v.weightKg) };
      if (d.level === 'over') out.anesthesia.over_max = true;
      if (v.anesthesiaAt) out.anesthesia.at = v.anesthesiaAt;
    }
    return { value: out };
  }

  /* Qué falta para poder firmar (en lenguaje clínico). Un bloque anterior (v<4) o ya completo no falta nada. */
  function missing(block, opts) {
    var b = block, o = opts || {}, out = [];
    if (!b || typeof b !== 'object') return ['el procedimiento'];
    if (b.stage === 'complete' || Number(b.v) < 4) return [];
    var site = b.site || {}, tooth = String(site.tooth || '').trim();
    if (!tooth) out.push('la pieza o zona');
    if (!(site.confirmed === true && String(site.confirmed_tooth || '').trim().toLowerCase() === tooth.toLowerCase() && tooth)) out.push('confirmar el sitio con el paciente');
    if (!(b.checks && b.checks.allergies_reviewed === true)) out.push('revisar las alergias');
    if (!b.bp && needsBp(b.type, o.asa, o.asaError)) out.push('la presión arterial');
    if (b.type === 'surgery' && !b.informed_consent_id) out.push('el consentimiento informado');
    if (b.type === 'anesthesia' && !(b.anesthesia && b.anesthesia.agent)) out.push('el anestésico');
    else if (b.type === 'anesthesia' && !(Number(b.anesthesia.cartridges) >= 1)) out.push('los cartuchos');
    return out;
  }
  /* Como build(), pero permite guardar a medias (borrador v4). Solo se rechaza lo que está mal escrito; lo que falta se lista en `missing`.
     El estado final (`stage`) lo vuelve a decidir el servidor. */
  function buildDraft(values, opts) {
    var v = values || {}, o = opts || {}, type = ['none', 'anesthesia', 'surgery'].indexOf(v.type) >= 0 ? v.type : 'anesthesia';
    var tooth = String(v.tooth || '').trim().slice(0, 60);
    if (tooth) { var bad = siteError(tooth); if (bad) return { error: bad }; }
    var bp = bpFrom(v.systolic, v.diastolic);
    if (bp === false) return { error: 'Revisa la presión arterial: escribe las dos cifras y la sistólica debe ser mayor que la diastólica.' };
    var out = { v: 4, stage: 'draft', type: type, checks: { allergies_reviewed: !!v.allergiesReviewed, consent_verified: !!(v.consentVerified && v.consentId) } };
    if (tooth) { out.site = v.siteConfirmed ? { tooth: tooth, confirmed: true, confirmed_tooth: tooth } : { tooth: tooth, confirmed: false }; if (v.siteConfirmed && v.siteAt) out.site.at = v.siteAt; }
    if (v.consentId) out.informed_consent_id = String(v.consentId);
    if (bp) { out.bp = { systolic: bp.systolic, diastolic: bp.diastolic }; var al = bpAlert(bp); if (al) out.bp.alert = al.kind; }
    var a = type === 'none' ? null : agent(v.agent);
    if (a && num(v.cartridges) >= 1) {
      var d = dose(a.id, v.cartridges, v.weightKg);
      if (d.cartridges) {
        out.anesthesia = { agent: a.id, agent_label: a.label, cartridges: d.cartridges, mg: d.mg, max_mg: d.maxMg, weight_kg: num(v.weightKg) };
        if (d.level === 'over') out.anesthesia.over_max = true;
        if (v.anesthesiaAt) out.anesthesia.at = v.anesthesiaAt;
      }
    }
    var miss = missing(out, o);
    if (!miss.length) out.stage = 'complete';
    return { value: out, missing: miss };
  }

  function line(procedure) {
    if (!procedure || typeof procedure !== 'object') return '';
    var parts = [];
    if (procedure.site && procedure.site.tooth) parts.push('Sitio ' + procedure.site.tooth + (procedure.site.confirmed === true ? ' confirmado' : ' (sin confirmar)'));
    if (procedure.bp) parts.push('PA ' + procedure.bp.systolic + '/' + procedure.bp.diastolic + (procedure.bp.alert === 'high' ? ' (alta)' : procedure.bp.alert === 'low' ? ' (baja)' : ''));
    var an = procedure.anesthesia;
    if (an) parts.push((an.agent_label || an.agent) + ' · ' + an.cartridges + (an.cartridges === 1 ? ' cartucho' : ' cartuchos') + ' (' + an.mg + ' mg)' + (an.over_max ? ' · sobre el máximo' : ''));
    else if (procedure.type === 'none') parts.push('sin anestesia');
    else parts.push('anestesia por registrar');
    return parts.join(' · ');
  }
  // Texto objetivo de la nota, ya redactado.
  function objectiveText(procedure) {
    var l = line(procedure);
    if (!l) return '';
    var head = procedure.type === 'surgery' ? 'Procedimiento quirúrgico. ' : 'Procedimiento. ';
    var reviewed = !procedure.checks || procedure.checks.allergies_reviewed !== false;
    return head + l + '. ' + (reviewed ? 'Alergias revisadas' : 'Alergias por revisar') + (procedure.checks && procedure.checks.consent_verified ? '; consentimiento informado firmado' : '') + '.';
  }

  /* ------------------------------------------------------------- interfaz */
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  var active = null;

  function uuid() { return window.crypto && crypto.randomUUID ? crypto.randomUUID() : null; }
  function rpc(name, args) { return Promise.resolve(window.sb.rpc(name, args)).then(function (res) { if (res && res.error) throw res.error; return res ? res.data : null; }); }
  function acceptedLabel(row) { var item = row && row.item_snapshot || {}; return String(item.label || item.name || 'Procedimiento aceptado'); }
  function acceptedTarget(row) {
    var item = row && row.item_snapshot || {}, teeth = Array.isArray(item.teeth) ? item.teeth : [], surfaces = Array.isArray(item.surfaces) ? item.surfaces : [];
    return teeth.length ? teeth.join(', ') + (surfaces.length ? ' · ' + surfaces.join(', ') : '') : String(item.area || '').trim();
  }
  function typeFor(row) { return /cirug|extracci|implante|injerto/.test(acceptedLabel(row).toLowerCase()) ? 'surgery' : 'anesthesia'; }
  function statusText(status) { return { accepted: 'Aceptado · por realizar', in_progress: 'Borrador pendiente de firma', deferred: 'Pospuesto', cancelled: 'Cancelado', completed: 'Completado y firmado' }[status] || 'Por revisar'; }

  function dialogHtml(st) {
    return '<form class="ps-form" novalidate>'
      + '<header class="ps-head"><div><span class="ps-kicker">' + (st.note ? 'RETOMAR PROCEDIMIENTO' : 'PROCEDIMIENTO') + '</span><h2 id="ps-title">' + esc(st.patientName || 'Paciente') + '</h2></div><button type="button" class="ps-x" data-ps-close aria-label="Cerrar">×</button></header>'
      + '<div class="ps-body">'
      + (st.execution ? '<section class="ps-accepted"><span>CONCEPTO ACEPTADO</span><strong>' + esc(acceptedLabel(st.execution)) + '</strong><small>' + esc(acceptedTarget(st.execution) || 'Sin pieza específica') + '</small></section>' : '')
      + '<div class="ps-type p360-proc-pick" role="group" aria-label="Tipo de procedimiento">' + TYPES.map(function (t) { return '<button type="button" data-ps-type="' + t[0] + '" aria-pressed="' + (st.type === t[0]) + '">' + t[1] + '</button>'; }).join('') + '</div>'
      + '<section class="ps-sec"><h3><span>1</span> Sitio</h3>'
      + '<div class="ps-chart" data-ps-chart role="group" aria-label="Odontograma: toca las piezas">' + chartHtml(false) + '</div>'
      + '<div class="ps-legend" aria-hidden="true"><span class="ps-legend-sel">Seleccionada</span><span class="ps-legend-finding" data-ps-legend hidden>Con hallazgo en el odontograma</span></div><p class="ps-hint">Numeración FDI. Toca una o varias piezas.</p>'
      + '<button type="button" class="ps-link" data-ps-deciduous aria-pressed="false">Mostrar dientes temporales</button>'
      + '<label class="ps-field">Pieza o zona<input data-ps="tooth" maxlength="60" autocomplete="off" placeholder="Toca las piezas arriba o escribe, ej. 36, o 16, 17" value="' + esc(st.tooth) + '"></label>'
      + '<div class="ps-areas" data-ps-areas hidden>' + AREAS.map(function (a) { return '<button type="button" data-ps-area="' + esc(a) + '">' + esc(a) + '</button>'; }).join('') + '</div>'
      + '<button type="button" class="ps-link" data-ps-areas-toggle>Otra zona (cuadrante, arcada, boca completa)</button>'
      + '<label class="p360-proc-check is-key"><input type="checkbox" data-ps="site"> <span><strong>Confirmé el sitio con el paciente</strong><small>Pieza y lado correctos antes de empezar.</small></span></label></section>'
      + '<section class="ps-sec"><h3><span>2</span> Seguridad</h3>'
      + '<label class="p360-proc-check"><input type="checkbox" data-ps="allergy"> <span><strong>Revisé las alergias</strong><small data-ps-allergy-text>Consultando el expediente…</small></span></label>'
      + '<label class="ps-field">Consentimiento informado<select data-ps="consent"><option value="">No vinculado</option></select><small data-ps-consent-help>Se mostrarán únicamente documentos vigentes de este paciente.</small></label>'
      + '<div class="p360-proc-bp"><span>Presión arterial de hoy</span><div><input type="number" data-ps="sys" inputmode="numeric" min="50" max="260" aria-label="Sistólica"> / <input type="number" data-ps="dia" inputmode="numeric" min="30" max="160" aria-label="Diastólica"></div><small data-ps-bp-hint></small></div>'
      + '<p class="p360-proc-warn" data-ps-bp-alert role="alert" hidden></p></section>'
      + '<section class="ps-sec" data-ps-anest><h3><span>3</span> Anestesia</h3>'
      + '<div class="p360-proc-pick" role="group" aria-label="Anestésico">' + ANESTHETICS.map(function (a) { return '<button type="button" data-an="' + a.id + '" aria-pressed="false">' + esc(a.short) + '</button>'; }).join('') + '</div>'
      + '<div class="p360-proc-dose" data-proc-dose hidden><div class="p360-proc-stepper"><button type="button" data-ps-step="-1" aria-label="Menos cartuchos">−</button><output data-carts>1</output><button type="button" data-ps-step="1" aria-label="Más cartuchos">+</button></div><div class="p360-proc-dose-text" data-dose-text></div></div>'
      + '<div class="p360-proc-meter" data-meter aria-hidden="true" hidden><span></span></div>'
      + '<label class="p360-proc-weight" data-weight-box hidden>Peso del paciente (kg)<input type="number" data-ps="weight" step="0.1" min="1" max="400" inputmode="decimal"></label>'
      + '<p class="p360-proc-warn" data-dose-warn role="alert" hidden></p></section>'
      + '<section class="ps-sec"><h3><span data-ps-n4>4</span> Qué se hizo e indicaciones</h3>'
      + '<div class="ps-quote" data-ps-quote hidden></div>'
      + '<label class="ps-field">Se usará en la nota<textarea data-ps="did" maxlength="2000" rows="3" placeholder="Ej. Se realizó la apertura cameral. Indicaciones entregadas por WhatsApp."></textarea></label>'
      + '<p class="ps-hint">Para firmar la nota hace falta esta descripción; puedes completarla después.</p></section>'
      + '</div>'
      + '<p class="ps-missing" data-ps-missing role="status"></p>'
      + '<p class="ps-error" data-ps-error role="alert" hidden></p>'
      + '<footer class="ps-foot"><button type="button" class="btn btn-secondary" data-ps-close>Cancelar</button><button type="submit" class="btn btn-primary" data-ps-save>Guardar</button></footer>'
      + '</form>';
  }

  // Cita ↔ concepto de la cotización, desde Consulta: si lo que se hace hoy ya estaba cotizado y cargado, se liga la cita a su concepto
  // (no se cobra dos veces y el avance del tratamiento se actualiza). Es opcional y nunca se liga solo; sin permiso o sin conceptos, no aparece.
  function quoteLink(dialog, st) {
    var box = dialog.querySelector('[data-ps-quote]');
    if (!box || !window.sb || typeof window.sb.rpc !== 'function') return;
    function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
    function qty(n) { n = Number(n) || 0; return Number.isInteger(n) ? String(n) : n.toFixed(1); }
    async function load() {
      var rows;
      try { rows = await rpc('smyl_appointment_quote_candidates', { p_appointment_id: st.appointmentId }); } catch (_) { box.hidden = true; return; }
      if (!dialog.isConnected) return;
      rows = Array.isArray(rows) ? rows : [];
      var here = rows.filter(function (r) { return r.linked_here; }), open = rows.filter(function (r) { return !r.linked_here && Number(r.remaining) > 0; });
      box.replaceChildren();
      if (!here.length && !open.length) { box.hidden = true; return; }
      box.hidden = false;
      box.append(el('strong', '', 'Concepto de la cotización'));
      var error = el('p', 'ps-quote-error'); error.setAttribute('role', 'alert'); error.hidden = true;
      function act(label, fn) {
        var b = el('button', 'ps-quote-btn', label); b.type = 'button';
        b.onclick = function () { b.disabled = true; error.hidden = true; Promise.resolve(fn()).then(function () { window.dispatchEvent(new CustomEvent('smyl:appointments-changed')); window.dispatchEvent(new CustomEvent('smyl:finance-updated')); return load(); }, function (e) { b.disabled = false; error.textContent = (e && e.message) || 'No se pudo actualizar el enlace.'; error.hidden = false; }); };
        return b;
      }
      var list = el('div', 'ps-quote-list');
      here.forEach(function (r) {
        var item = el('span', 'ps-quote-item'); item.append(el('i', 'ps-quote-linked', '✓ ' + r.label), act('Quitar', function () { return rpc('smyl_unlink_appointment_quote_item', { p_appointment_id: st.appointmentId, p_item_id: r.proposal_item_id }); }));
        list.append(item);
      });
      if (!here.length) open.slice(0, 4).forEach(function (r) {
        var item = el('span', 'ps-quote-item');
        if (r.suggested) item.append(el('i', 'ps-quote-hint', 'Sugerido'));
        item.append(act('Ligar a «' + r.label + '»' + (Number(r.remaining) > 1 ? ' (quedan ' + qty(r.remaining) + ')' : ''), function () { return rpc('smyl_link_appointment_quote_item', { p_appointment_id: st.appointmentId, p_proposal_id: r.proposal_id, p_item_id: r.proposal_item_id }); }));
        list.append(item);
      });
      box.append(list);
      if (!here.length) box.append(el('small', 'ps-hint', 'Si lo que haces hoy ya estaba cotizado, ligarlo evita cobrarlo dos veces y hace avanzar el tratamiento.'));
      box.append(error);
    }
    load();
  }

  /* Siluetas por tipo de diente (mismo dibujo del selector de radiografías). Las inferiores se voltean con CSS. */
  var GLYPH = {
    incisor: ['M16 2C12 2 10 9 10 18L9 29C5 33 4 41 6 49C8 55 12 57 16 57C20 57 24 55 26 49C28 41 27 33 23 29L22 18C22 9 20 2 16 2Z', 'M10 39C13 42 19 42 22 39'],
    canine: ['M16 1C12 1 11 9 11 20L10 31C7 35 6 42 8 48L16 57L24 48C26 42 25 35 22 31L21 20C21 9 20 1 16 1Z', 'M11 39L16 47L21 39'],
    premolar: ['M8 3C7 12 9 23 11 30C6 34 5 42 7 49C9 55 13 57 16 54C19 57 23 55 25 49C27 42 26 34 21 30C23 23 25 12 24 4C21 0 18 13 16 25C14 13 11 0 8 3Z', 'M11 36C14 33 18 33 21 36M16 34V51'],
    molar: ['M6 4C5 13 8 24 10 31C5 34 4 42 6 50C8 56 12 57 16 54C20 57 24 56 26 50C28 42 27 34 22 31C24 23 27 13 26 4C23 0 20 14 18 26C17 15 15 2 13 2C11 2 9 15 8 26C7 18 7 7 6 4Z', 'M10 36C13 33 19 33 22 36M16 34V52']
  };
  function toothKind(n) { var d = Number(n) % 10; return d <= 2 ? 'incisor' : d === 3 ? 'canine' : d <= 5 ? 'premolar' : 'molar'; }
  function glyphSvg(n) {
    var g = GLYPH[toothKind(n)];
    return '<svg class="ps-glyph" viewBox="0 0 32 60" aria-hidden="true" focusable="false"><path class="ps-glyph-shape" d="' + g[0] + '"/><path class="ps-glyph-detail" d="' + g[1] + '"/></svg>';
  }
  function chartHtml(deciduous) {
    return '<div class="ps-chart-sides" aria-hidden="true"><span>Derecha del paciente</span><span>Izquierda del paciente</span></div><div class="ps-chart-grid">'
      + QUADRANTS[deciduous ? 'deciduous' : 'permanent'].map(function (q) {
        var lower = q.key === 'q3' || q.key === 'q4' || q.key === 'q7' || q.key === 'q8';
        return '<div class="ps-quad' + (lower ? ' is-lower' : '') + '" data-q="' + q.key + '" role="group" aria-label="Cuadrante ' + q.key.slice(1) + ', ' + q.label.toLowerCase() + '"><span class="ps-quad-label">' + q.label + '</span><div class="ps-teeth">'
          + q.teeth.map(function (n) { return '<button type="button" class="ps-tooth" data-kind="' + toothKind(n) + '" data-ps-tooth="' + n + '" aria-pressed="false" aria-label="Pieza ' + n + '">' + glyphSvg(n) + '<span class="ps-num">' + n + '</span></button>'; }).join('') + '</div></div>';
      }).join('') + '</div>';
  }

  /* ---------- Datos del expediente y guardado sin ventana ---------- */
  // El mismo cargador lo usa la ventana «Procedimiento» y la tarjeta «La nota se llena tocando» (smyl-protocol-checklist.js).
  function hasSb(name) { return !!(window.sb && typeof window.sb[name] === 'function'); }
  /* ASA del tratamiento activo ('I'…'IV' o null). Rechaza si la lectura falla. */
  function loadAsa(tenant, patient) {
    if (!hasSb('rpc')) return Promise.resolve(null);
    return Promise.resolve(window.sb.rpc('smyl_list_treatments', { p_patient_id: patient })).then(function (res) {
      if (res && res.error) throw res.error;   // un error de lectura NO es «sin tratamientos»: quien llama falla del lado seguro
      var list = res && Array.isArray(res.data) ? res.data : [], act = list.filter(function (t) { return t.status === 'active'; })[0];
      return act ? act.asa || null : null;
    });
  }
  /* Peso reciente (≤180 días: la dosis máxima depende de él) y presión tomada HOY en «Signos vitales». */
  function loadVitals(tenant, patient) {
    if (!hasSb('from')) return Promise.resolve({ weightKg: null, bp: null });
    return Promise.resolve(window.sb.from('smyl_patient_vital_signs').select('measured_at,systolic,diastolic,weight_kg').eq('tenant_id', tenant).eq('patient_id', patient).order('measured_at', { ascending: false }).limit(10)).then(function (res) {
      var rows = res && Array.isArray(res.data) ? res.data : [], out = { weightKg: null, bp: null };
      var withW = rows.filter(function (r) { return r.weight_kg != null && r.measured_at && (Date.now() - new Date(r.measured_at).getTime()) <= 180 * 86400000; })[0];
      if (withW) out.weightKg = Number(withW.weight_kg);
      var withBp = rows.filter(function (r) { return r.systolic != null && r.diastolic != null; })[0];
      if (withBp && new Date().toDateString() === new Date(withBp.measured_at).toDateString()) out.bp = { systolic: withBp.systolic, diastolic: withBp.diastolic };
      return out;
    });
  }
  /* Consentimientos informados vigentes del paciente. Rechaza si la lectura falla (no se marca como verificado). */
  function loadConsents(patient) {
    return rpc('smyl_list_informed_consents', { p_patient_id: patient }).then(function (rows) { return Array.isArray(rows) ? rows.filter(function (row) { return !row.revoked_at; }) : []; });
  }
  /* Todo junto, sin que una lectura fallida tumbe a las demás: { asa, weightKg, bp, consents, consentsError }. */
  function loadSafetyContext(tenant, patient) {
    var out = { asa: null, asaError: false, weightKg: null, bp: null, consents: [], consentsError: false };
    return Promise.all([
      loadAsa(tenant, patient).then(function (a) { out.asa = a; }, function () { out.asaError = true; /* no se pudo leer: con anestesia se pide la presión */ }),
      loadVitals(tenant, patient).then(function (v) { out.weightKg = v.weightKg; out.bp = v.bp; }, function () { /* se captura a mano */ }),
      (hasSb('rpc') ? loadConsents(patient) : Promise.resolve([])).then(function (c) { out.consents = c; }, function () { out.consentsError = true; })
    ]).then(function () { return out; });
  }

  /* Valida y arma el bloque `procedure`. complete=false: borrador (buildDraft, se guarda a medias). complete=true: además pasa por build()
     (sitio y alergias confirmados, consentimiento y presión cuando corresponden) y no se acepta nada que falte. Devuelve {error} o {value, missing}. */
  function prepareProcedure(values, opts, complete) {
    var v = values || {};
    if (complete) { var strict = build(v, opts); if (strict.error) return { error: strict.error }; }
    var built = buildDraft(v, opts);
    if (built.error) return built;
    if (complete && built.missing.length) return { error: 'Para firmar falta: ' + built.missing.join(', ') + '.' };
    return built;
  }
  // ¿La nota que ya existe en el servidor trae lo mismo que lo que se guardaría ahora? Compara solo lo que manda el cliente: el servidor agrega
  // y decide algunos campos por su cuenta (p. ej. la etapa) y la hora de guardado cambia en cada intento.
  function sameNote(saved, doc) {
    function covers(a, b, key) {
      if (key === 'saved_at' || key === 'stage') return true;
      if (b && typeof b === 'object' && !Array.isArray(b)) return !!a && typeof a === 'object' && Object.keys(b).every(function (k) { return covers(a[k], b[k], k); });
      return JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
    }
    try { return covers(saved, doc, ''); } catch (_) { return false; }
  }
  /* Guarda la nota de procedimiento SIN ventana: la misma lógica que el diálogo (profesional, documento, RPC, enlace con la atención y avisos).
     o: { tenant, patient, appointmentId, execution, note: {id, revision, document}, encounterId, asa }
     values: lo de currentValues() + `plan` (texto de la nota).  flags: { complete, noteId, revision, silent }
     Con flags.noteId + flags.revision la nota ya guardada se ACTUALIZA (nunca se duplica); si el alta ya existe, el servidor devuelve la misma fila.
     Con flags.silent no se avisa a la ficha: quien llama usa res.announce() cuando termine. Devuelve { noteId, revision, saved, proc, missing, announce }. */
  async function saveProcedureNote(o, values, flags) {
    o = o || {}; var f = flags || {}, v = values || {};
    var built = prepareProcedure(v, { asa: o.asa, asaError: o.asaError }, !!f.complete);
    if (built.error) { var ve = new Error(built.error); ve.validation = true; throw ve; }
    var proc = built.value; proc.saved_at = new Date().toISOString();
    var professional = null;
    try {
      var actor = window.miUsuario && window.miUsuario.id;
      if (actor) {
        var r = await window.sb.from('smyl_professionals').select('id').eq('tenant_id', o.tenant).eq('user_id', actor).eq('active', true).limit(1);
        professional = r && Array.isArray(r.data) && r.data[0] ? r.data[0].id : null;
      }
    } catch (_) { professional = null; }
    var plan = String(v.plan == null ? '' : v.plan).trim();
    var doc = { subjective: '', objective: objectiveText(proc), assessment: '', diagnosis: '', diagnosis_code: '', prognosis: '', plan: plan, procedure: proc };
    var note = o.note, noteId = note ? note.id : (f.noteId || uuid()), saved;
    if (note) saved = await rpc('smyl_update_procedure_note', { p_note_id: note.id, p_expected_revision: note.revision, p_document: Object.assign({}, note.document, { objective: objectiveText(proc), plan: plan, procedure: proc }) });
    else if (f.noteId && f.revision != null) saved = await rpc('smyl_update_procedure_note', { p_note_id: f.noteId, p_expected_revision: f.revision, p_document: doc });
    else if (o.execution) saved = await rpc('smyl_create_procedure_note_v1', { p_execution_id: o.execution.id, p_note_id: noteId, p_appointment_id: o.appointmentId || null, p_professional_id: professional, p_informed_consent_id: v.consentId || null, p_document: doc });
    else saved = await rpc('smyl_create_clinical_note', { p_id: noteId, p_patient_id: o.patient, p_appointment_id: o.appointmentId || null, p_professional_id: professional, p_note_type: 'procedure', p_document: doc });
    // Un reintento después de una respuesta perdida: el alta es idempotente y devuelve la fila que ya existía. Si esa fila (aún borrador)
    // trae otro contenido que lo que se lee ahora, se actualiza con su revisión; una nota firmada nunca se reescribe.
    if (!note && !(f.noteId && f.revision != null) && saved && saved.status === 'draft' && saved.revision != null && saved.document && sameNote(saved.document, doc) === false) {
      saved = await rpc('smyl_update_procedure_note', { p_note_id: noteId, p_expected_revision: saved.revision, p_document: doc });
    }
    if (o.encounterId && window.SmylEncounters) { try { window.SmylEncounters.link(noteId, o.encounterId); } catch (_) { /* la atención nunca bloquea el guardado */ } }
    function announce(extra) {
      if (typeof CustomEvent !== 'function' || !window.dispatchEvent) return;
      window.dispatchEvent(new CustomEvent('smyl:clinical-note-created', { detail: Object.assign({ tenant: o.tenant, patient: o.patient, noteId: noteId, procedureExecutionId: o.execution && o.execution.id }, extra || {}) }));
      window.dispatchEvent(new CustomEvent('smyl:procedure-execution-updated', { detail: { tenant: o.tenant, patient: o.patient, treatmentId: o.execution && o.execution.treatment_id } }));
    }
    var res = { noteId: noteId, revision: saved && saved.revision != null ? saved.revision : null, saved: saved, proc: proc, missing: built.missing, announce: announce };
    if (!f.silent) announce();
    return res;
  }

  function open(opts) {
    var o = opts || {};
    if (!o.tenant || !o.patient) return false;
    if (active) { try { active.dialog.close(); } catch (_) { /* ya cerrado */ } }
    var st = { tenant: o.tenant, patient: o.patient, patientName: o.patientName || '', appointmentId: o.appointmentId || null, execution: o.execution || null, type: o.execution ? typeFor(o.execution) : 'anesthesia', tooth: o.plannedTooth || (o.execution ? acceptedTarget(o.execution).split(' · ')[0] : ''), agent: 'none', carts: 1, weightFromRecord: null, asa: null, siteAt: null, anesthesiaAt: null, busy: false, saved: false, consentId: null };
    if (o.note && o.note.id && o.note.document && o.note.document.procedure && typeof o.note.document.procedure === 'object') {
      var pb = o.note.document.procedure, pst = pb.site || {};
      st.note = { id: o.note.id, revision: o.note.revision, document: o.note.document };
      st.type = ['none', 'anesthesia', 'surgery'].indexOf(pb.type) >= 0 ? pb.type : st.type;
      st.tooth = String(pst.tooth || ''); st.siteAt = pst.at || null; st.consentId = pb.informed_consent_id || null;
      if (pb.anesthesia) { st.agent = pb.anesthesia.agent || 'none'; st.carts = Math.max(1, Math.min(MAX_CARTRIDGES, Number(pb.anesthesia.cartridges) || 1)); st.anesthesiaAt = pb.anesthesia.at || null; }
    }
    // Lista del protocolo (smyl-protocol-checklist.js): datos para revisar en esta misma pantalla. Se ignora si se retoma una nota.
    var pf = !o.note && o.prefill && typeof o.prefill === 'object' ? o.prefill : null;
    if (pf) {
      if (['none', 'anesthesia', 'surgery'].indexOf(pf.type) >= 0) st.type = pf.type;
      if (pf.tooth) st.tooth = String(pf.tooth).slice(0, 60);
      if (pf.agent && agent(pf.agent)) st.agent = pf.agent;
      if (pf.cartridges) st.carts = Math.max(1, Math.min(MAX_CARTRIDGES, Math.floor(Number(pf.cartridges)) || 1));
      st.siteAt = pf.siteConfirmed === true && pf.siteAt ? String(pf.siteAt) : null;
      st.anesthesiaAt = pf.anesthesiaAt ? String(pf.anesthesiaAt) : null;
    }
    var dialog = document.createElement('dialog');
    dialog.className = 'ps-dialog';
    dialog.setAttribute('aria-labelledby', 'ps-title');
    dialog.innerHTML = dialogHtml(st);
    st.dialog = dialog; active = st;
    document.body.append(dialog);
    var form = dialog.querySelector('form'), q = function (n) { return dialog.querySelector('[data-ps="' + n + '"]'); };
    if (st.note) {
      var prev = st.note.document.procedure, prevSite = prev.site || {};
      // La confirmación del sitio solo se conserva si la pieza sigue siendo la confirmada.
      q('site').checked = prevSite.confirmed === true && String(prevSite.confirmed_tooth || '').trim().toLowerCase() === String(prevSite.tooth || '').trim().toLowerCase();
      q('allergy').checked = !!(prev.checks && prev.checks.allergies_reviewed === true);
      if (prev.bp) { q('sys').value = prev.bp.systolic; q('dia').value = prev.bp.diastolic; }
      if (prev.anesthesia && prev.anesthesia.weight_kg != null) q('weight').value = prev.anesthesia.weight_kg;
      q('did').value = String(st.note.document.plan || '');
    }
    if (pf) {
      q('site').checked = pf.siteConfirmed === true && !!String(st.tooth || '').trim();
      q('allergy').checked = pf.allergiesReviewed === true;
      if (pf.systolic != null && pf.systolic !== '') q('sys').value = pf.systolic;
      if (pf.diastolic != null && pf.diastolic !== '') q('dia').value = pf.diastolic;
      if (pf.did) q('did').value = String(pf.did).slice(0, 2000);
    }
    function currentValues() {
      return { type: st.type, tooth: st.tooth, siteConfirmed: q('site').checked, siteAt: st.siteAt, allergiesReviewed: q('allergy').checked, consentVerified: !!st.consentId, consentId: st.consentId,
        systolic: q('sys').value, diastolic: q('dia').value, agent: st.agent, cartridges: st.carts, anesthesiaAt: st.anesthesiaAt,
        weightKg: st.weightFromRecord != null ? st.weightFromRecord : num(q('weight').value) };
    }
    /* Dice, mientras se escribe, qué falta para poder firmar. Guardar siempre es posible si lo escrito es coherente. */
    function paintMissing() {
      var el = dialog.querySelector('[data-ps-missing]'); if (!el) return;
      var r = buildDraft(currentValues(), { asa: st.asa, asaError: st.asaError });
      if (r.error) { el.textContent = ''; el.dataset.state = ''; return; }
      el.dataset.state = r.missing.length ? 'todo' : 'ready';
      el.textContent = r.missing.length ? 'Puedes guardar y retomar después. Para firmar falta: ' + r.missing.join(', ') + '.' : 'Listo para firmar.';
    }
    dialog.addEventListener('input', paintMissing); dialog.addEventListener('click', function () { setTimeout(paintMissing, 0); }); dialog.addEventListener('change', paintMissing);

    function close() { try { dialog.close(); } catch (_) { /* ya cerrado */ } }
    dialog.addEventListener('close', function () { dialog.remove(); if (active === st) active = null; }, { once: true });
    dialog.querySelectorAll('[data-ps-close]').forEach(function (b) { b.onclick = close; });
    function showError(text) { var e = dialog.querySelector('[data-ps-error]'); e.hidden = !text; e.textContent = text || ''; if (text) e.scrollIntoView({ block: 'nearest' }); }

    function paint() {
      dialog.querySelectorAll('[data-ps-type]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.psType === st.type)); });
      var anest = dialog.querySelector('[data-ps-anest]'), has = st.agent !== 'none', hint = dialog.querySelector('[data-ps-bp-hint]');
      anest.hidden = st.type === 'none';
      dialog.querySelector('[data-ps-n4]').textContent = st.type === 'none' ? '3' : '4';
      hint.textContent = needsBp(st.type, st.asa, st.asaError) ? (st.type === 'surgery' ? 'Obligatoria en una cirugía.' : st.asaError && !st.asa ? ASA_ERROR_TEXT : 'Obligatoria: el paciente es ASA ' + st.asa + '.') : 'Opcional si el paciente no es de riesgo.';
      dialog.querySelectorAll('[data-an]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.an === st.agent)); });
      var dose$ = dialog.querySelector('[data-proc-dose]'), warn = dialog.querySelector('[data-dose-warn]'), meter = dialog.querySelector('[data-meter]'), weightBox = dialog.querySelector('[data-weight-box]');
      dose$.hidden = !has || st.type === 'none'; meter.hidden = dose$.hidden; weightBox.hidden = dose$.hidden || st.weightFromRecord != null; warn.hidden = true;
      if (!dose$.hidden) {
        dialog.querySelector('[data-carts]').textContent = String(st.carts);
        var w = st.weightFromRecord != null ? st.weightFromRecord : num(q('weight').value), d = dose(st.agent, st.carts, w), a = agent(st.agent);
        dialog.querySelector('[data-dose-text]').innerHTML = '<strong>' + d.cartridges + (d.cartridges === 1 ? ' cartucho' : ' cartuchos') + ' · ' + d.mg + ' mg</strong><br><small>' + (d.maxMg ? 'Máximo para ' + w + ' kg: ' + Math.round(d.maxMg) + ' mg' + (st.weightFromRecord != null ? ' (peso de los signos vitales)' : '') : 'Escribe el peso para calcular el máximo.') + '</small>';
        meter.dataset.level = d.level; meter.firstChild.style.width = Math.min(100, d.pct || 0) + '%';
        if (d.level === 'over') { warn.hidden = false; warn.textContent = 'Supera la dosis máxima recomendada para el peso del paciente (' + Math.round(d.maxMg) + ' mg de ' + a.short + '). Registra lo que realmente se administró.'; }
        else if (d.level === 'warn') { warn.hidden = false; warn.textContent = 'Cerca del máximo recomendado para el peso del paciente.'; }
        else if (d.level === 'noweight') { warn.hidden = false; warn.textContent = 'Sin peso no se puede calcular el máximo. Regístralo en «Signos vitales» o escríbelo aquí.'; }
      }
      var bp = bpFrom(q('sys').value, q('dia').value), al = bpAlert(bp), bpWarn = dialog.querySelector('[data-ps-bp-alert]');
      bpWarn.hidden = !al; bpWarn.textContent = al ? al.text : '';
    }

    dialog.querySelectorAll('[data-ps-type]').forEach(function (b) { b.onclick = function () { st.type = b.dataset.psType; if (st.type === 'none') st.agent = 'none'; paint(); }; });
    function resetSite() { var c = q('site'); if (c && c.checked) { c.checked = false; } st.siteAt = null; }
    var findings = {};
    function loadFindings() {
      try {
        var list = window.SmylDentalProgress && window.SmylDentalProgress.findings ? window.SmylDentalProgress.findings(st.tenant, st.patient) : null;
        findings = {}; (list || []).forEach(function (f) { var t = String(f.tooth || ''); if (t) (findings[t] = findings[t] || []).push(f.condition || 'Hallazgo'); });
      } catch (_) { findings = {}; }
    }
    /* Pinta las piezas elegidas y marca con un punto las que ya tienen un hallazgo en el odontograma del paciente. */
    function syncChart() {
      var chosen = parseTeeth(st.tooth), legend = dialog.querySelector('[data-ps-legend]'); if (legend) legend.hidden = !Object.keys(findings).length;
      dialog.querySelectorAll('[data-ps-tooth]').forEach(function (b) {
        var n = b.dataset.psTooth, has = findings[n];
        b.setAttribute('aria-pressed', String(chosen.indexOf(n) >= 0));
        b.classList.toggle('has-finding', !!has);
        b.title = has ? 'Pieza ' + n + ' · ' + has.slice(0, 3).join(', ') : 'Pieza ' + n;
        b.setAttribute('aria-label', 'Pieza ' + n + (has ? ', con hallazgo: ' + has.slice(0, 3).join(', ') : ''));
      });
    }
    function bindChart() {
      dialog.querySelectorAll('[data-ps-tooth]').forEach(function (b) {
        b.onclick = function () { var v = toggleTooth(st.tooth, b.dataset.psTooth); q('tooth').value = v; st.tooth = v; resetSite(); syncChart(); };
      });
      syncChart();
    }
    var chart = dialog.querySelector('[data-ps-chart]'), decBtn = dialog.querySelector('[data-ps-deciduous]');
    decBtn.onclick = function () {
      var on = decBtn.getAttribute('aria-pressed') !== 'true';
      decBtn.setAttribute('aria-pressed', String(on)); decBtn.textContent = on ? 'Mostrar dientes permanentes' : 'Mostrar dientes temporales';
      chart.innerHTML = chartHtml(on); bindChart();
    };
    loadFindings(); bindChart();
    /* El mapa puede terminar de cargar después de abrir el diálogo: se reintenta un momento. */
    var tries = 0, timer = setInterval(function () { tries++; loadFindings(); syncChart(); if (tries >= 6 || Object.keys(findings).length) clearInterval(timer); }, 700);
    dialog.addEventListener('close', function () { clearInterval(timer); }, { once: true });
    q('tooth').oninput = function () { st.tooth = this.value; resetSite(); syncChart(); };
    dialog.querySelector('[data-ps-areas-toggle]').onclick = function () { var box = dialog.querySelector('[data-ps-areas]'); box.hidden = !box.hidden; };
    dialog.querySelectorAll('[data-ps-area]').forEach(function (b) { b.onclick = function () { q('tooth').value = b.dataset.psArea; st.tooth = b.dataset.psArea; resetSite(); syncChart(); }; });
    q('site').onchange = function () { st.siteAt = this.checked ? new Date().toISOString() : null; };
    dialog.querySelectorAll('[data-an]').forEach(function (b) { b.onclick = function () { st.agent = b.dataset.an; st.anesthesiaAt = new Date().toISOString(); paint(); }; });
    dialog.querySelectorAll('[data-ps-step]').forEach(function (b) { b.onclick = function () { st.carts = Math.max(1, Math.min(MAX_CARTRIDGES, st.carts + Number(b.dataset.psStep))); st.anesthesiaAt = new Date().toISOString(); paint(); }; });
    q('weight').oninput = paint; q('sys').oninput = paint; q('dia').oninput = paint;
    dialog.querySelector('.ps-body').addEventListener('click', function () { showError(''); });
    dialog.querySelector('.ps-body').addEventListener('input', function () { showError(''); });
    paint();

    // Datos del expediente: alergias, riesgo médico del tratamiento activo, presión y peso recientes.
    var allergyText = dialog.querySelector('[data-ps-allergy-text]');
    function allergies(tries) {
      try {
        var ctx = window.SmylPatient360 && window.SmylPatient360.context && window.SmylPatient360.context(st.tenant, st.patient);
        if (ctx) { allergyText.textContent = ctx.allergies && ctx.allergies.length ? 'En el expediente: ' + ctx.allergies.map(function (a) { return a.substance || a.summary; }).filter(Boolean).slice(0, 4).join(', ') + '.' : 'Sin alergias registradas en el expediente.'; return; }
      } catch (_) { /* reintenta */ }
      if (tries > 0 && dialog.isConnected) setTimeout(function () { allergies(tries - 1); }, 600); else allergyText.textContent = 'Revisa la historia clínica del paciente.';
    }
    allergies(4);
    if (st.appointmentId) quoteLink(dialog, st);
    var consent = q('consent'), consentHelp = dialog.querySelector('[data-ps-consent-help]');
    if (hasSb('rpc')) {
      loadConsents(st.patient).then(function (rows) {
        rows.forEach(function (row) { var option = document.createElement('option'); option.value = row.id; option.textContent = row.procedure_title + ' · ' + new Date(row.signed_at).toLocaleDateString('es-MX'); consent.append(option); });
        if (st.consentId) { if (rows.some(function (row) { return row.id === st.consentId; })) consent.value = st.consentId; else { st.consentId = null; consentHelp.textContent = 'El consentimiento que estaba vinculado ya no está vigente: elige otro.'; paintMissing(); return; } }
        consentHelp.textContent = rows.length ? rows.length + (rows.length === 1 ? ' documento vigente disponible.' : ' documentos vigentes disponibles.') : 'No hay documentos vigentes. Crea el consentimiento desde Historia clínica.';
      }).catch(function () { consentHelp.textContent = 'No se pudieron consultar los consentimientos; no se marcará como verificado.'; });
    }
    consent.onchange = function () { st.consentId = this.value || null; showError(''); };
    loadAsa(st.tenant, st.patient).then(function (asa) { if (asa && dialog.isConnected) { st.asa = asa; paint(); } }).catch(function () { st.asaError = true; if (dialog.isConnected) paint(); });
    loadVitals(st.tenant, st.patient).then(function (v) {
      if (!dialog.isConnected) return;
      if (v.weightKg != null) st.weightFromRecord = v.weightKg;
      var hint = dialog.querySelector('[data-ps-bp-hint]');
      if (v.bp && !q('sys').value && !q('dia').value) { q('sys').value = v.bp.systolic; q('dia').value = v.bp.diastolic; paint(); hint.textContent += ' Tomada hoy en Signos vitales.'; }
      else paint();
    }).catch(function () { /* se captura a mano */ });

    form.onsubmit = async function (e) {
      e.preventDefault();
      if (st.busy) return;
      showError('');
      var values = Object.assign(currentValues(), { plan: String(q('did').value || '').trim() });
      var built = prepareProcedure(values, { asa: st.asa, asaError: st.asaError }, false);
      if (built.error) { showError(built.error); return; }
      st.busy = true;
      var save = dialog.querySelector('[data-ps-save]'); save.disabled = true; save.textContent = 'Guardando…';
      try {
        var res = await saveProcedureNote({ tenant: st.tenant, patient: st.patient, appointmentId: st.appointmentId, execution: st.execution, note: st.note, encounterId: o.encounterId, asa: st.asa, asaError: st.asaError }, values, { complete: false, silent: true });
        st.saved = true;
        success(dialog, st, res.proc, res.missing);
        res.announce();
        if (typeof o.onSaved === 'function') { try { o.onSaved(res.proc, res.saved); } catch (_) { /* no afecta al guardado */ } }
      } catch (error) {
        st.busy = false; save.disabled = false; save.textContent = 'Guardar';
        showError((error && error.message) || 'No se pudo guardar el procedimiento. Inténtalo de nuevo.');
      }
    };
    dialog.addEventListener('cancel', function () { /* Esc cierra */ });
    paintMissing();
    dialog.showModal();
    q('tooth').focus();
    return true;
  }

  function success(dialog, st, proc, missingList) {
    var f = dialog.querySelector('form'), todo = Array.isArray(missingList) && missingList.length;
    f.innerHTML = '<header class="ps-head"><div><span class="ps-kicker">' + (todo ? 'BORRADOR GUARDADO' : 'LISTO') + '</span><h2 id="ps-title">' + (todo ? 'Procedimiento guardado a medias' : 'Procedimiento registrado') + '</h2></div><button type="button" class="ps-x" data-ps-close aria-label="Cerrar">×</button></header>'
      + '<div class="ps-body"><p class="ps-done">' + esc(line(proc)) + '</p>'
      + (todo ? '<p class="ps-hint">Para poder firmar falta: <strong>' + esc(missingList.join(', ')) + '</strong>. Lo encuentras en «Por terminar», en la pestaña Consulta, para retomarlo cuando quieras.</p>'
              : '<p class="ps-hint">Quedó como <strong>borrador clínico enlazado</strong>. El procedimiento seguirá “en curso” hasta que el profesional revise y firme la nota.</p>') + '</div>'
      + '<footer class="ps-foot"><button type="button" class="btn btn-secondary" data-ps-close>Cerrar</button>' + (todo ? '' : '<button type="button" class="btn btn-primary" data-ps-go>Ir a firmar la nota</button>') + '</footer>';
    f.querySelectorAll('[data-ps-close]').forEach(function (b) { b.onclick = function () { dialog.close(); }; });
    var go = f.querySelector('[data-ps-go]'); if (go) go.onclick = async function () {
      dialog.close();
      try {
        var current = window.pacienteActual && window.pacienteActual.id === st.patient;
        if (typeof window.verPaciente === 'function') await window.verPaciente(st.patient);
        setTimeout(function () { if (window.SmylPatient360 && window.SmylPatient360.open) window.SmylPatient360.open('visits'); }, current ? 500 : 1200);
      } catch (_) { /* el usuario puede abrir el expediente a mano */ }
    };
    f.querySelector('[data-ps-go]').focus();
  }

  async function executions(opts, write) {
    if (!opts || !opts.patient || !opts.treatmentId || !window.sb) return [];
    var name = write === false ? 'smyl_list_procedure_executions_v1' : 'smyl_sync_procedure_executions_v1';
    var rows = await rpc(name, { p_patient_id: opts.patient, p_treatment_id: opts.treatmentId });
    return Array.isArray(rows) ? rows : [];
  }

  function goNotes() {
    try { if (window.SmylPatient360 && window.SmylPatient360.open) window.SmylPatient360.open('visits'); }
    catch (_) { /* conserva la pantalla actual */ }
  }

  async function openNext(opts) {
    try {
      var rows = await executions(opts, opts.canWrite !== false);
      var row = rows.filter(function (item) { return item.status === 'accepted'; })[0] || rows.filter(function (item) { return item.status === 'deferred'; })[0];
      if (row && row.status === 'deferred' && opts.canWrite !== false) {
        await rpc('smyl_set_procedure_execution_status_v1', { p_execution_id: row.id, p_expected_revision: row.revision, p_status: 'accepted', p_reason: '' });
        row.status = 'accepted';
        row.revision += 1;
      }
      if (row) return open(Object.assign({}, opts, { execution: row }));
      if (rows.some(function (item) { return item.status === 'in_progress'; })) { goNotes(); return true; }
    } catch (_) { /* el registro libre sigue disponible si el backend aún no está activo */ }
    return open(opts);
  }

  /* Cita ligada a la parte (Fase 6). Solo con permiso de agenda y con la lectura disponible: si la función aún no existe en el servidor
     o falla, la lista queda como siempre (sin «Agendar»). `opts.canSchedule` (booleano) permite al anfitrión decidirlo sin consultar roles. */
  var scheduleAccess = { tenant: '', at: 0, value: false };
  function canSchedule(opts) {
    if (opts && typeof opts.canSchedule === 'boolean') return Promise.resolve(opts.canSchedule);
    if (!opts || !opts.tenant || !window.sb || typeof window.sb.rpc !== 'function') return Promise.resolve(false);
    if (scheduleAccess.tenant === opts.tenant && Date.now() - scheduleAccess.at < 60000) return Promise.resolve(scheduleAccess.value);
    // Misma consulta de permiso que usan otras pantallas (el servidor resuelve dueño y roles); cualquier fallo = sin botón.
    return Promise.resolve(window.sb.rpc('smyl_has_permission', { p_tenant_id: opts.tenant, p_permission: 'schedule.manage' })).then(function (res) {
      if (res && res.error) throw res.error; return (res && res.data) === true;
    }).then(function (value) { scheduleAccess = { tenant: opts.tenant, at: Date.now(), value: value }; return value; }, function () { return false; });
  }
  // {execution_id: {appointmentId, startsAt, status}} de las citas vivas; null = no se muestra nada nuevo (sin permiso, sin agenda o la función aún no existe).
  function scheduleInfo(opts) {
    var S = window.SmylSchedule;
    if (!S || typeof S.forPatient !== 'function' || !opts || !opts.patient) return Promise.resolve(null);
    return canSchedule(opts).then(function (ok) {
      if (!ok) return null;
      return rpc('smyl_patient_procedure_appointments', { p_patient_id: opts.patient }).then(function (list) {
        var map = {}; (Array.isArray(list) ? list : []).forEach(function (x) { if (x && x.execution_id && x.appointment_id) map[x.execution_id] = { appointmentId: x.appointment_id, startsAt: x.starts_at, status: x.appointment_status }; });
        return map;
      });
    }).then(null, function () { return null; });
  }
  function bookedText(startsAt) {
    var d = new Date(startsAt); if (isNaN(d.getTime())) return 'Agendada';
    return 'Agendada: ' + new Intl.DateTimeFormat('es-MX', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(d);
  }
  function scheduleProcedure(row, opts) {
    var item = row && row.item_snapshot || {};
    window.SmylSchedule.forPatient(opts.patient, null, { procedure: { executionId: row.id, label: acceptedLabel(row), serviceId: String(item.service_id || item.serviceId || '') } });
  }

  function renderAccepted(host, opts) {
    if (!host || !opts || !opts.treatmentId) { if (host) host.hidden = true; return Promise.resolve([]); }
    host.hidden = false; host.replaceChildren(); host.setAttribute('aria-busy', 'true');
    var loading = document.createElement('p'); loading.className = 'cw-procedure-loading'; loading.textContent = 'Consultando procedimientos aceptados…'; host.append(loading);
    return executions(opts, opts.canWrite !== false).then(function (rows) {
      var wantsSchedule = rows.some(function (x) { return x.status === 'accepted'; });
      return (wantsSchedule ? scheduleInfo(opts) : Promise.resolve(null)).then(function (booked) { return { rows: rows, booked: booked }; });
    }).then(function (pack) {
      var rows = pack.rows, booked = pack.booked;
      if (!host.isConnected) return rows;
      host.replaceChildren(); host.removeAttribute('aria-busy');
      var head = document.createElement('header'), copy = document.createElement('div');
      copy.innerHTML = '<span class="cw-kicker">PROCEDIMIENTOS ACEPTADOS</span><strong>Del presupuesto a la atención</strong><p>Cada concepto conserva su decisión, nota y estado clínico.</p>';
      var counter = document.createElement('span'); counter.className = 'cw-procedure-counter'; counter.textContent = rows.filter(function (r) { return r.status === 'completed'; }).length + ' de ' + rows.length + ' completados'; head.append(copy, counter); host.append(head);
      if (!rows.length) { var empty = document.createElement('p'); empty.className = 'cw-procedure-empty'; empty.textContent = 'Todavía no hay conceptos aceptados para este capítulo.'; host.append(empty); return rows; }
      var list = document.createElement('div'); list.className = 'cw-procedure-list';
      rows.forEach(function (row) {
        var card = document.createElement('article'); card.className = 'cw-procedure-card'; card.dataset.state = row.status;
        var marker = document.createElement('span'); marker.className = 'cw-procedure-marker'; marker.textContent = row.status === 'completed' ? '✓' : row.status === 'cancelled' ? '×' : '•';
        var info = document.createElement('div'); info.className = 'cw-procedure-copy'; var title = document.createElement('strong'); title.textContent = acceptedLabel(row); var target = document.createElement('p'); target.textContent = acceptedTarget(row) || 'Sin pieza específica'; var state = document.createElement('small'); state.textContent = statusText(row.status) + (row.status_reason ? ' · ' + row.status_reason : ''); info.append(title, target, state);
        var action = document.createElement('button'); action.type = 'button'; action.className = row.status === 'accepted' ? 'btn btn-primary' : 'btn btn-secondary';
        if (row.status === 'accepted' || row.status === 'deferred') {
          action.textContent = row.status === 'deferred' ? 'Reactivar y registrar' : 'Registrar'; action.disabled = opts.canWrite === false;
          action.onclick = function () {
            if (row.status === 'deferred') rpc('smyl_set_procedure_execution_status_v1', { p_execution_id: row.id, p_expected_revision: row.revision, p_status: 'accepted', p_reason: '' }).then(function (updated) { open(Object.assign({}, opts, { execution: updated })); }).catch(function (error) { alert(error.message || 'No se pudo reactivar.'); });
            else open(Object.assign({}, opts, { execution: row }));
          };
        } else if (row.status === 'in_progress') { action.textContent = 'Revisar y firmar'; action.onclick = goNotes; }
        else { action.textContent = row.status === 'completed' ? 'Ver nota' : 'Sin acción'; action.disabled = row.status === 'cancelled'; action.onclick = goNotes; }
        if (booked && row.status === 'accepted') {
          var cita = booked[row.id];
          if (cita) {
            var when = document.createElement('small'); when.className = 'cw-procedure-booked'; when.textContent = bookedText(cita.startsAt); info.append(when);
            var unlink = document.createElement('button'); unlink.type = 'button'; unlink.className = 'cw-procedure-unlink'; unlink.textContent = 'Quitar de la cita'; info.append(unlink);
            unlink.onclick = function () {
              if (typeof window.confirm === 'function' && !window.confirm('¿Quitar «' + acceptedLabel(row) + '» de esa cita? La cita se queda, sin este procedimiento.')) return;
              unlink.disabled = true;
              rpc('smyl_unlink_appointment_procedure', { p_appointment_id: cita.appointmentId }).then(function () { renderAccepted(host, opts); }, function (error) {
                unlink.disabled = false; var bad = info.querySelector('.cw-procedure-unlink-error') || document.createElement('small'); bad.className = 'cw-procedure-unlink-error'; bad.textContent = (error && error.message) || 'No se pudo quitar de la cita.'; info.append(bad);
              });
            };
          } else {
            var book = document.createElement('button'); book.type = 'button'; book.className = 'btn btn-secondary cw-procedure-book'; book.textContent = 'Agendar'; book.onclick = function () { scheduleProcedure(row, opts); };
            card.append(marker, info, book, action); list.append(card); return;
          }
        }
        card.append(marker, info, action); list.append(card);
      });
      host.append(list); return rows;
    }).catch(function (error) {
      if (!host.isConnected) return [];
      host.removeAttribute('aria-busy'); host.replaceChildren(); var note = document.createElement('p'); note.className = 'cw-procedure-error'; note.textContent = (error && error.message) || 'No se pudieron consultar los procedimientos aceptados.'; host.append(note); return [];
    });
  }

  return {
    ANESTHETICS: ANESTHETICS, MAX_CARTRIDGES: MAX_CARTRIDGES, TYPES: TYPES, AREAS: AREAS,
    dose: dose, build: build, line: line, objectiveText: objectiveText, bpFrom: bpFrom, bpAlert: bpAlert, siteError: siteError, missing: missing, buildDraft: buildDraft, parseTeeth: parseTeeth, formatTeeth: formatTeeth, toggleTooth: toggleTooth, QUADRANTS: QUADRANTS, needsBp: needsBp,
    ASA_ERROR_TEXT: ASA_ERROR_TEXT, loadAsa: loadAsa, loadVitals: loadVitals, loadConsents: loadConsents, loadSafetyContext: loadSafetyContext, prepareProcedure: prepareProcedure, saveProcedureNote: saveProcedureNote,
    open: open, openNext: openNext, renderAccepted: renderAccepted, executions: executions,
    acceptedLabel: acceptedLabel, acceptedTarget: acceptedTarget, statusText: statusText
  };
});
