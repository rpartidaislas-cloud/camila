/* MILA siempre disponible: orbe flotante + panel de conversación sobre toda la app (fase 1: abrir pantallas por texto o voz).
 * Sabe en qué pantalla estás y qué paciente tienes abierto; si falta el paciente, pregunta y ofrece opciones.
 * Solo navega: no guarda ni cobra nada; cada pantalla conserva sus permisos y su revisión humana.
 * La voz usa el reconocimiento del navegador (pulsar para hablar); si no existe, el micrófono no se muestra. */
(function () {
  'use strict';
  var Core = window.SmylMilaCore;
  if (!Core || window.SmylMilaDock) return;
  var booking = null, last = null, pending = null, root, panel, log, input, mic, caption, recog = null, listening = false, heard = false, confirming = false, idleTimer = 0;

  function patients() { try { return Array.isArray(window.todosLosPacientes) ? window.todosLosPacientes : []; } catch (_) { return []; } }
  // La lista de pacientes se carga al visitar Pacientes; si MILA la necesita antes, la pide.
  async function ensurePatients() {
    if (patients().length || typeof window.cargarPacientes !== 'function') return patients();
    try { await window.cargarPacientes(); } catch (_) {}
    await wait(function () { return patients().length; }, 4000);
    return patients();
  }
  function activeScreen() { var el = document.querySelector('.pantalla.activa'); return el ? el.id.replace(/^p-/, '') : ''; }
  function currentPatient() {
    if (activeScreen() !== 'paciente-detalle') return null;
    try { return window.pacienteActual && window.pacienteActual.id ? window.pacienteActual : null; } catch (_) { return null; }
  }
  function wait(test, ms) {
    return new Promise(function (resolve) {
      var t0 = Date.now();
      (function tick() { var v; try { v = test(); } catch (_) { v = null; } if (v) return resolve(v); if (Date.now() - t0 > ms) return resolve(null); setTimeout(tick, 80); })();
    });
  }

  // Preferencias por persona en este navegador (nunca bloquean nada si el almacenamiento no está disponible).
  function pref(key, value) {
    try { if (value === undefined) return localStorage.getItem('smyl_mila_' + key) === '1'; localStorage.setItem('smyl_mila_' + key, value ? '1' : '0'); } catch (_) {}
    return value === undefined ? false : value;
  }
  var rescue = null, follow = function () {}, voiceOut = false, speaking = false;
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var TTS = typeof window.speechSynthesis !== 'undefined' && typeof window.SpeechSynthesisUtterance !== 'undefined';

  function setState(st) { if (!root) return; root.classList.remove('st-idle', 'st-listening', 'st-thinking', 'st-speaking'); root.classList.add('st-' + st); }
  function willSpeak(text) { return voiceOut && (TTS || !!window.SmylMilaVoice) && !!text && !/…$/.test(text); }
  // Paciente al que se refiere lo que MILA va a decir (el servidor exige su autorización de IA antes de mandar el texto a la voz externa).
  function speechPatientId() { try { var p = booking && booking.patient && booking.patient.id ? booking.patient : currentPatient(); return p && p.id ? p.id : null; } catch (_) { return null; } }
  function speak(text) {
    if (!willSpeak(text)) return;
    // Voz de MILA (ElevenLabs) con respaldo automático a la voz del navegador; el módulo se encarga de ambas.
    if (window.SmylMilaVoice) {
      window.SmylMilaVoice.speak(String(text).slice(0, 400), { patientId: speechPatientId(), onstart: function () { speaking = true; setState('speaking'); }, onend: function () { speaking = false; afterSay(); } });
      return;
    }
    try {
      window.speechSynthesis.cancel();
      var u = new window.SpeechSynthesisUtterance(String(text).slice(0, 400)); u.lang = 'es-MX';
      u.onstart = function () { speaking = true; setState('speaking'); };
      u.onend = u.onerror = function () { speaking = false; afterSay(); };
      window.speechSynthesis.speak(u);
    } catch (_) { afterSay(); }
  }
  // Terminada una respuesta: si MILA espera algo (paciente, día, servicio…) vuelve a escuchar sola; si no, la hoja se cierra tras unos segundos.
  function expecting() { return !!(pending || (booking && booking.waiting && !confirming)); }
  function afterSay() {
    if (!panel || panel.hidden) return;
    clearTimeout(idleTimer); setState('idle');
    if (confirming) return;
    if (expecting()) { if (SR) setTimeout(function () { if (!panel.hidden && expecting() && !listening) startVoice(); }, 300); return; }
    idleTimer = setTimeout(function () { toggle(false); }, 8000);
  }
  function setCaption(text) { if (caption) caption.textContent = text || ''; }
  function say(text, who) {
    if (who === 'user') { setCaption(text); return document.createElement('div'); }
    var row = document.createElement('div'); row.className = 'mila-msg mila-msg-mila'; row.textContent = text;
    log.appendChild(row); log.scrollTop = log.scrollHeight;
    speak(text); if (!willSpeak(text) && !/…$/.test(text)) afterSay();
    return row;
  }
  function setMsg(row, text) { row.textContent = text; speak(text); if (!willSpeak(text)) afterSay(); }
  function choices(items, onPick) {
    var box = document.createElement('div'); box.className = 'mila-choices';
    items.forEach(function (it) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'mila-chip'; b.textContent = it.label;
      b.onclick = function () { box.remove(); say(it.label, 'user'); onPick(it); };
      box.appendChild(b);
    });
    log.appendChild(box); log.scrollTop = log.scrollHeight;
  }
  function patientLabel(p) { return Core.fullName(p) + (p.telefono ? ' · ' + p.telefono : '') + (p.record_number ? ' · EXP-' + p.record_number : ''); }

  // Abre al paciente y espera a que su expediente esté listo; devuelve la API del expediente o null.
  async function openPatient(p) {
    if (!currentPatient() || currentPatient().id !== p.id) {
      if (typeof window.verPaciente !== 'function') return null;
      await window.verPaciente(p.id);
    }
    return wait(function () { var s = window.SmylPatient360; return s && currentPatient() && currentPatient().id === p.id && document.querySelector('[data-p360-tab]') ? s : null; }, 8000);
  }

  // Diagnóstico guiado: dice qué falta y ofrece ir a cada paso o dictar la conclusión (el dictado queda como borrador en el campo; guardar es tuyo).
  async function guidedDiagnosis(p) {
    var W = window.SmylCaseWorkspace, name = Core.fullName(p);
    // Espera (máx. 5 s) a que termine de cargar el contexto para no decir «cargando».
    var st = await wait(function () { var x = W && W.diagnosisStatus && W.diagnosisStatus(p.id); return x && !x.tasks.some(function (t) { return /cargand/i.test(t.state); }) ? x : null; }, 5000);
    st = st || (W && W.diagnosisStatus && W.diagnosisStatus(p.id));
    if (!st) return 'Listo, abrí el diagnóstico de ' + name + '.';
    var items = st.tasks.map(function (t) { return t.title + ': ' + (t.state || 'pendiente').toLowerCase(); });
    if (st.impression.available) items.push('conclusión clínica: ' + (st.impression.written ? 'ya escrita (revísala)' : 'sin escribir'));
    var chipsList = st.tasks.map(function (t) { return { label: 'Ir a ' + t.title, task: t }; });
    if (st.impression.canDictate) chipsList.push({ label: st.impression.written ? 'Dictar más a la conclusión' : 'Dictar conclusión', dictate: true });
    if (chipsList.length) choices(chipsList, function (it) {
      if (it.dictate) return execute('impression', p);
      say(W.openDiagnosisTask(p.id, it.task.id) ? 'Abrí ' + it.task.title + '.' : 'No pude abrir ese paso.');
    });
    return 'Listo, abrí el diagnóstico de ' + name + '. Estado: ' + items.join(' · ') + '.';
  }

  var RUN = {
    diagnosis: async function (p) {
      var s = await openPatient(p); if (!s) return 'No pude abrir el expediente.';
      if (!s.open('treatment')) return 'Tu rol no tiene acceso al diagnóstico de este paciente.';
      var ok = await wait(function () { return window.SmylCaseWorkspace && window.SmylCaseWorkspace.open('evaluation'); }, 8000);
      if (ok) return guidedDiagnosis(p);
      return 'Abrí el expediente de ' + Core.fullName(p) + ', pero el diagnóstico aún no carga. Revisa la pestaña Tratamiento.';
    },
    impression: async function (p) {
      var s = await openPatient(p); if (!s) return 'No pude abrir el expediente.';
      if (!s.open('treatment')) return 'Tu rol no tiene acceso al diagnóstico de este paciente.';
      var ok = await wait(function () { return window.SmylCaseWorkspace && window.SmylCaseWorkspace.dictateImpression && window.SmylCaseWorkspace.dictateImpression(p.id); }, 8000);
      if (!ok) return 'Aún no puedo dictar la conclusión aquí: el campo no está disponible (revisa que el plan esté editable) o tu navegador no tiene dictado por voz.';
      return 'Te escucho: dicta la conclusión de ' + Core.fullName(p) + '. Queda como borrador en el campo; revísala y toca «Guardar impresión».';
    },
    // Herramientas de MILA que ya existían: el orbe solo las abre; cada una conserva su consentimiento, permisos y revisión.
    interview: async function (p) {
      var s = await openPatient(p); if (!s) return 'No pude abrir el expediente.';
      var I = window.SmylMilaInterview;
      if (!I || !I.open({ tenant: window.tenantId, patient: p.id, mode: 'history' })) return 'No pude abrir la entrevista de MILA (revisa tus permisos de escritura clínica).';
      return 'Abrí la entrevista de historia clínica de ' + Core.fullName(p) + '. Muestra el código QR al paciente y él da su consentimiento desde su celular.';
    },
    periodontal: async function (p) { return chairside(p, 'periodontal', 'el periodontograma'); },
    guided_photos: async function (p) { return chairside(p, 'guided-photos', 'la serie de fotos guiadas'); },
    radiograph: async function (p) {
      var s = await openPatient(p); if (!s) return 'No pude abrir el expediente.';
      if (!s.open('treatment')) return 'Tu rol no tiene acceso al tratamiento de este paciente.';
      var ok = await wait(function () { return window.SmylCaseWorkspace && window.SmylCaseWorkspace.openRadiographIntake && window.SmylCaseWorkspace.openRadiographIntake(); }, 8000);
      return ok ? 'Listo, abrí la carga de radiografías de ' + Core.fullName(p) + '. Elige o toma la imagen.' : 'No pude abrir la carga de radiografías aquí; entra a Diagnóstico → Evidencia.';
    },
    plan: async function (p) { return stage(p, 'plan', 'el plan de tratamiento'); },
    quote: async function (p) {
      var s = await openPatient(p); if (!s) return 'No pude abrir el expediente.';
      if (!s.open('treatment')) return 'Tu rol no tiene acceso al tratamiento de este paciente.';
      var r = await wait(function () { var v = window.SmylCaseWorkspace && window.SmylCaseWorkspace.openQuote(p.id); return v === null ? null : v; }, 8000);
      if (r === true) return 'Abrí la cotización de ' + Core.fullName(p) + '.';
      return 'Aún no puedo abrir la cotización: primero confirma el plan de tratamiento.';
    },
    billing: async function (p) {
      var s = await openPatient(p); if (!s) return 'No pude abrir el expediente.';
      return s.open('billing') ? 'Abrí los cobros de ' + Core.fullName(p) + '.' : 'Tu rol no tiene acceso a los cobros.';
    },
    files: async function (p) { return tab(p, 'files', 'sus archivos'); },
    history: async function (p) { return tab(p, 'history', 'su historia clínica'); },
    note: async function (p) {
      var s = await openPatient(p); if (!s) return 'No pude abrir el expediente.';
      return s.newNote() ? 'Abrí una nota de evolución de ' + Core.fullName(p) + '. Dicta o escribe y tú la revisas antes de guardar.' : 'Tu rol no puede crear notas clínicas.';
    },
    patient: async function (p) { var s = await openPatient(p); return s ? 'Abrí el expediente de ' + Core.fullName(p) + '.' : 'No pude abrir el expediente.'; },
  };
  async function chairside(p, tool, what) {
    var s = await openPatient(p); if (!s) return 'No pude abrir el expediente.';
    var W = window.SmylCaseWorkspace;
    if (!W || !W.openChairside) return 'Esa herramienta aún no terminó de cargar. Actualiza la página.';
    try { await W.openChairside(tool, window.tenantId, p.id, { isCurrent: function () { return !!currentPatient() && currentPatient().id === p.id; } }); }
    catch (e) { return (e && e.message) || 'No pude abrir ' + what + '.'; }
    return 'Listo, abrí ' + what + ' de ' + Core.fullName(p) + '.';
  }
  async function stage(p, id, what) {
    var s = await openPatient(p); if (!s) return 'No pude abrir el expediente.';
    if (!s.open('treatment')) return 'Tu rol no tiene acceso al tratamiento de este paciente.';
    var ok = await wait(function () { return window.SmylCaseWorkspace && window.SmylCaseWorkspace.open(id); }, 8000);
    return ok ? 'Listo, abrí ' + what + ' de ' + Core.fullName(p) + '.' : 'Abrí el expediente, pero ' + what + ' aún no carga.';
  }
  async function tab(p, key, what) {
    var s = await openPatient(p); if (!s) return 'No pude abrir el expediente.';
    return s.open(key) ? 'Abrí ' + what + ' de ' + Core.fullName(p) + '.' : 'Tu rol no tiene acceso a ' + what + '.';
  }
  var GO = {
    agenda: function () { window.ir('agenda'); return 'Te abrí la agenda.'; },
    appointment: async function () {
      window.ir('agenda');
      var b = await wait(function () { return document.getElementById('schedule-new'); }, 6000);
      if (b) b.click();
      return b ? 'Abrí una cita nueva. Dime o elige los datos y tú la confirmas.' : 'Abrí la agenda; toca «Nueva cita».';
    },
    simulation: function () { window.ir('nuevo-diseno'); return 'Abrí una nueva simulación.'; },
    patients: function () { window.ir('pacientes'); return 'Te abrí la lista de pacientes.'; },
    home: function () { window.ir('dashboard'); return 'Volví al inicio.'; },
  };

  // Un cajón modal abierto (p. ej. Cobros) deja inerte la página aunque se cambie de pantalla: antes de navegar se cierran los cajones del
  // expediente y cualquier diálogo que ya no se ve. Los demás diálogos (confirmaciones, formularios) no se tocan.
  function closeStaleDialogs() {
    // Se saca primero a MILA del diálogo que va a cerrarse, para que no se vaya con él.
    if (root.parentNode !== document.body) document.body.appendChild(root);
    document.querySelectorAll('dialog[open]').forEach(function (d) {
      if (!d.getClientRects().length || d.classList.contains('p360-drawer')) { try { d.close(); } catch (_) {} }
    });
    follow();
  }
  async function execute(actionId, p) {
    closeStaleDialogs();
    var a = Core.actionById(actionId), thinking = say('Un momento…');
    try {
      var msg = a.needsPatient ? await RUN[actionId](p) : await GO[actionId]();
      setMsg(thinking, msg);
    } catch (e) { setMsg(thinking, 'No pude completarlo. Inténtalo desde el menú.'); }
    pending = null;
    if (a.needsPatient && p) {
      last = { p: p, at: Date.now() };
      var nx = Core.nextFor(actionId);
      if (nx.length) choices(nx.map(function (n) { return { label: n.label, id: n.id }; }), function (it) { execute(it.id, p); });
    }
  }

  async function askWho(actionId) {
    pending = { action: actionId };
    var a = Core.actionById(actionId), list = (await ensurePatients()).slice(0, 4);
    // El último paciente con el que se trabajó va primero (10 min): basta un toque para seguir con él.
    if (last && Date.now() - last.at < 600000) list = [last.p].concat(list.filter(function (x) { return x.id !== last.p.id; })).slice(0, 4);
    say('¿De qué paciente? (' + a.label + ')');
    if (list.length) choices(list.map(function (p) { return { label: patientLabel(p), p: p }; }), function (it) { execute(actionId, it.p); });
  }

  async function resolvePatient(actionId, query) {
    await ensurePatients();
    var found = Core.matchPatients(patients(), query);
    if (!found.length) { pending = { action: actionId }; say('No encontré a «' + query + '». ¿Me das el nombre de nuevo?'); return; }
    if (found.length === 1) return execute(actionId, found[0]);
    pending = { action: actionId };
    say('Encontré ' + found.length + ' pacientes. ¿Cuál es?');
    choices(found.slice(0, 6).map(function (p) { return { label: patientLabel(p), p: p }; }), function (it) { execute(actionId, it.p); });
  }

  // Frase libre que las reglas locales no entendieron: la función mila-intent PROPONE una acción de una lista cerrada.
  // Solo viaja lo que dijiste y la pantalla; la respuesta se valida aquí otra vez y abrir sigue exigiendo los permisos de siempre.
  async function askAI(text) {
    var thinking = say('Déjame pensarlo…');
    try {
      var body = { text: text, screen: activeScreen(), has_patient: !!currentPatient(), now: new Date().toString(), tz: Intl.DateTimeFormat().resolvedOptions().timeZone };
      if (booking) body.draft = { patient_query: booking.query || '', when: booking.whenText || '', service_query: booking.service_query || '' };
      var res = await window.sb.functions.invoke('mila-intent', { body: body });
      var d = res && res.data;
      if (res && res.error) throw res.error;
      thinking.remove();
      if (d && d.action === 'appointment') return startBooking(d);
      if (booking && d && d.action === 'none') { say(d.reply || 'No entendí. ¿Para qué día y hora, y con qué servicio? Di «cancelar» para dejarlo.'); return; }
      if (d && Core.actionById(d.action)) { booking = null; return route(d.action, String(d.patient_query || '')); }
      say((d && d.reply) || 'No estoy segura de qué abrir. Prueba con: «abre diagnóstico», «cotización de Ana», «saldo de Luis», «dictar nota», «agenda» o «nueva cita».');
    } catch (_) {
      setMsg(thinking, 'No pude interpretar eso ahora. Prueba con: «abre diagnóstico», «cotización de Ana», «agenda» o «nueva cita», o usa los botones.');
    }
  }

  // ---- Cita por voz: MILA junta paciente, día y servicio, prepara la cita con mila-actions y TÚ la confirmas. ----
  async function api(action, args) {
    var res = await window.sb.functions.invoke('mila-actions', { body: { action: action, arguments: args } });
    if (res.error) { var msg = ''; try { var j = await res.error.context.json(); msg = j && j.error; } catch (_) {} throw new Error(msg || 'No se pudo completar la acción.'); }
    if (res.data && res.data.error) throw new Error(res.data.error);
    return res.data;
  }
  function validWhen(w) { var t = Date.parse(w || ''); return Number.isFinite(t) && t > Date.now() - 60000; }

  function startBooking(d) {
    if (!d.when && !d.patient_query && !d.service_query && !booking) { booking = null; return execute('appointment'); }
    booking = booking || { patient: null, query: '', whenText: '', service_query: '' };
    if (d.patient_query && Core.norm(d.patient_query) !== Core.norm(booking.query)) { booking.query = d.patient_query; booking.patient = null; }
    if (d.when) booking.whenText = d.when;
    if (d.service_query && d.service_query !== booking.service_query) { booking.service_query = d.service_query; booking.serviceId = null; booking.options = null; }
    pending = null;
    return bookStep();
  }
  function bookAsk(q, items, onPick) {
    say(q); if (items && items.length) choices(items, onPick);
    booking.waiting = true;
  }
  async function bookStep() {
    var b = booking; if (!b) return;
    b.waiting = false;
    if (!b.patient) {
      var query = b.query, cur = currentPatient();
      if (!query && cur) { b.patient = cur; }
      else if (!query) return bookAsk('¿Para qué paciente es la cita?', [], null);
      else {
        var found = Core.matchPatients(await ensurePatients(), query);
        if (!found.length) { b.query = ''; return bookAsk('No encontré a «' + query + '». ¿Para qué paciente es la cita?', [], null); }
        if (found.length > 1) return bookAsk('Encontré ' + found.length + ' pacientes. ¿Cuál es?', found.slice(0, 6).map(function (p) { return { label: patientLabel(p), p: p }; }), function (it) { b.patient = it.p; bookStep(); });
        b.patient = found[0];
      }
    }
    if (!validWhen(b.whenText)) { b.whenText = ''; return bookAsk('¿Para qué día y hora agendo la cita de ' + Core.fullName(b.patient) + '?', [], null); }
    try {
      if (!b.options) {
        b.options = await api('buscar_opciones_clinica', { tipo: 'cita', consulta: b.service_query || '' });
        if (b.service_query && !(b.options.services || []).length) b.options = await api('buscar_opciones_clinica', { tipo: 'cita', consulta: '' });
      }
      var r = Core.pickAppointment(b.options, b);
      if (r.missing === 'none_available') { booking = null; return say('Ese profesional no está en esa sucursal; abre la agenda para elegir otro horario.'); }
      if (r.missing) {
        var q = { service: '¿Qué servicio agendo?', branch: '¿En qué sucursal?', professional: '¿Con qué profesional?' }[r.missing];
        var key = { service: 'serviceId', branch: 'branchId', professional: 'professionalId' }[r.missing];
        return bookAsk(q, r.choices, function (it) { b[key] = it.id; bookStep(); });
      }
      var label = r.service.patient_name || r.service.name;
      var prep = await api('preparar_cita', { paciente_id: b.patient.id, sucursal_id: r.branch.id, profesional_id: r.professional.id, servicio_id: r.service.id, inicia_en: new Date(b.whenText).toISOString(), motivo: label });
      showConfirmation(prep);
    } catch (e) { booking = null; say(e.message || 'No pude preparar la cita.'); }
  }
  function showConfirmation(prep) {
    var card = document.createElement('div'); card.className = 'mila-confirm';
    var t = document.createElement('p'); t.textContent = prep.summary + ' ¿La confirmo?'; card.appendChild(t); speak(t.textContent); confirming = true; clearTimeout(idleTimer);
    var ok = document.createElement('button'), no = document.createElement('button');
    ok.type = no.type = 'button'; ok.className = 'mila-chip mila-chip-ok'; no.className = 'mila-chip'; ok.textContent = 'Confirmar cita'; no.textContent = 'Cancelar';
    ok.onclick = async function () {
      ok.disabled = no.disabled = true; confirming = false;
      try { await api('confirm_action', { confirmation_id: prep.confirmation_id }); card.remove(); say('Listo, la cita quedó creada.'); choices([{ label: 'Ver agenda' }], function () { handle('agenda'); }); }
      catch (e) { ok.disabled = no.disabled = false; say(e.message || 'No se pudo crear la cita.'); }
      booking = null;
    };
    no.onclick = async function () { ok.disabled = no.disabled = true; confirming = false; try { await api('cancel_action', { confirmation_id: prep.confirmation_id }); } catch (_) {} card.remove(); say('Cancelada, no se creó nada.'); booking = null; };
    card.appendChild(ok); card.appendChild(no); log.appendChild(card); log.scrollTop = log.scrollHeight;
    booking.waiting = true;
  }

  function handle(text) {
    text = String(text || '').trim(); if (!text) return;
    follow(); clearTimeout(idleTimer); log.textContent = ''; setState('thinking');
    say(text, 'user');
    var r = Core.parse(text), actionId = r.action;
    // Cita en curso: «cancelar» la deja; cualquier otra frase completa lo que falta (la IA la mezcla con el borrador).
    if (booking) {
      if (/^(cancela|cancelar|olvidalo|ya no|no gracias)\b/.test(Core.norm(text))) { booking = null; say('Listo, lo dejé.'); return; }
      return askAI(text);
    }
    // «Agenda una cita para Ana mañana…»: con datos extra la entiende la IA; «nueva cita» a secas solo abre el formulario.
    if (actionId === 'appointment' && r.query) return askAI(text);
    // Respuesta a «¿de qué paciente?»: si no trae una acción nueva, el texto es el nombre.
    if (pending && !actionId) {
      // Un nombre corto es la respuesta; una frase larga se la damos a la IA por si cambió de tema.
      if (text.split(/\s+/).length <= 4) return resolvePatient(pending.action, r.query || text);
      return askAI(text);
    }
    if (pending && actionId && !Core.actionById(actionId).needsPatient) pending = null;
    if (!actionId) return askAI(text);
    route(actionId, r.query);
  }

  function route(actionId, query) {
    var r = { query: query };
    var a = Core.actionById(actionId);
    if (!a.needsPatient) return execute(actionId);
    var cur = currentPatient();
    if (r.query) return resolvePatient(actionId, r.query);
    if (cur) return execute(actionId, cur);
    askWho(actionId);
  }

  function startVoice() {
    if (!SR) return;
    if (listening && recog) { try { recog.stop(); } catch (_) {} return; }
    try { if (window.SmylMilaVoice) window.SmylMilaVoice.cancel(); else if (TTS) window.speechSynthesis.cancel(); } catch (_) {}
    clearTimeout(idleTimer); heard = false;
    recog = new SR(); recog.lang = 'es-MX'; recog.interimResults = true; recog.maxAlternatives = 1;
    recog.onstart = function () { listening = true; setState('listening'); setCaption('Te escucho…'); };
    recog.onend = function () {
      listening = false;
      if (!heard && !panel.hidden) { setState('idle'); setCaption('No te escuché. Toca el orbe para intentar de nuevo.'); idleTimer = setTimeout(function () { toggle(false); }, 6000); }
    };
    recog.onerror = function () { /* onend resuelve el mensaje */ };
    recog.onresult = function (ev) {
      var r = ev.results[ev.results.length - 1], t = r && r[0] && r[0].transcript;
      if (!t) return;
      if (!r.isFinal) { setCaption(t); return; }   // lo que va entendiendo, en vivo
      heard = true; handle(t);
    };
    try { recog.start(); } catch (_) { listening = false; }
  }
  function stopListening() { if (recog) { var r = recog; recog = null; try { r.onend = null; r.stop(); } catch (_) {} } listening = false; }

  function setVoice(on) {
    voiceOut = !!on; pref('voice', voiceOut);
    var b = root.querySelector('.mila-voice'); if (b) b.setAttribute('aria-pressed', String(voiceOut));
    if (!voiceOut) { try { if (window.SmylMilaVoice) window.SmylMilaVoice.cancel(); else if (TTS) window.speechSynthesis.cancel(); } catch (_) {} }
  }

  function toggle(force, quiet) {
    follow();
    var open = typeof force === 'boolean' ? force : panel.hidden;
    panel.hidden = !open; root.classList.toggle('is-open', open);
    document.getElementById('mila-orb').setAttribute('aria-expanded', String(open));
    clearTimeout(idleTimer);
    if (open) {
      log.textContent = ''; setCaption(''); setState('idle');
      root.querySelector('.mila-form').hidden = !!SR;
      if (quiet) return;
      if (SR) startVoice();
      else { setCaption('Escribe lo que necesitas'); showTips(); setTimeout(function () { input.focus(); }, 30); }
    } else {
      stopListening(); confirming = false; booking = null; pending = null;
      try { if (window.SmylMilaVoice) window.SmylMilaVoice.cancel(); else if (TTS) window.speechSynthesis.cancel(); } catch (_) {}
    }
  }
  // Sin reconocimiento de voz en este dispositivo: se ofrece escribir, con atajos.
  function showTips() {
    var cur = currentPatient();
    var tips = cur ? ['Diagnóstico', 'Plan de tratamiento', 'Cotización', 'Cobros'] : ['Agenda', 'Nueva cita', 'Pacientes'];
    choices(tips.map(function (t) { return { label: t }; }), function (it) { handle(it.label); });
  }

  function phone() { return !!(window.matchMedia && window.matchMedia('(max-width:720px)').matches); }

  function build() {
    root = document.createElement('div'); root.id = 'smyl-mila-dock'; root.className = 'mila-dock st-idle';
    root.innerHTML = '<button type="button" id="mila-orb" class="mila-orb" aria-label="Hablar con MILA" aria-expanded="false"><span class="mila-orb-core"></span></button>' +
      '<section class="mila-sheet mila-panel" hidden role="dialog" aria-label="MILA">' +
      '<div class="mila-tools"><button type="button" class="mila-tool mila-type" aria-label="Escribir en lugar de hablar" title="Escribir">⌨</button><button type="button" class="mila-tool mila-voice" aria-label="Respuestas en voz alta" aria-pressed="true" title="Respuestas en voz alta">🔊</button><button type="button" class="mila-tool mila-close" aria-label="Cerrar">×</button></div>' +
      '<p class="mila-caption" aria-live="polite"></p>' +
      '<div class="mila-log" aria-live="polite"></div>' +
      '<button type="button" class="mila-big-orb" aria-label="Toca para hablar"><span></span></button>' +
      '<form class="mila-form" hidden><input type="text" class="mila-input" placeholder="Escribe: «abre diagnóstico»" autocomplete="off" aria-label="Pídele algo a MILA"><button type="submit" class="mila-send">Enviar</button></form></section>';
    document.body.appendChild(root);
    panel = root.querySelector('.mila-panel'); log = root.querySelector('.mila-log'); input = root.querySelector('.mila-input'); caption = root.querySelector('.mila-caption');
    mic = root.querySelector('.mila-big-orb');
    root.querySelector('#mila-orb').onclick = function () { toggle(); };
    root.querySelector('.mila-close').onclick = function () { toggle(false); };
    mic.onclick = function () { if (SR) startVoice(); };
    var vb = root.querySelector('.mila-voice'), tb = root.querySelector('.mila-type'), form = root.querySelector('.mila-form');
    if (!TTS) vb.hidden = true;
    if (!SR) tb.hidden = true;
    vb.onclick = function () { setVoice(!voiceOut); vb.textContent = voiceOut ? '🔊' : '🔇'; };
    tb.onclick = function () { stopListening(); clearTimeout(idleTimer); form.hidden = !form.hidden; if (!form.hidden) input.focus(); };
    // Respuestas en voz alta: activas por defecto en el celular; se recuerda si las silencias.
    var saved = true; try { saved = localStorage.getItem('smyl_mila_voice') !== '0'; } catch (_) {}
    setVoice(saved); vb.textContent = saved ? '🔊' : '🔇';
    function submit() { var v = input.value; input.value = ''; handle(v); }
    form.onsubmit = function (e) { e.preventDefault(); submit(); };
    // Enter se atiende aquí y no se deja subir: algunas pantallas del expediente capturan Enter y bloquearían el envío.
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); submit(); } });
    panel.addEventListener('pointerdown', function () { clearTimeout(idleTimer); if (!expecting() && !confirming && !listening) idleTimer = setTimeout(function () { toggle(false); }, 12000); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !panel.hidden) toggle(false); });
  }

  function start() {
    build();
    // Un diálogo modal (p. ej. el cajón de Cobros) deja inerte todo lo demás: mientras esté abierto, MILA se mueve dentro de él para seguir usable.
    follow = function () {
      var modal = null;
      // Solo cuenta un diálogo realmente visible: uno abierto dentro de una pantalla oculta no se ve ni se puede usar.
      document.querySelectorAll('dialog[open]').forEach(function (d) { try { if (d.matches(':modal') && d.getClientRects().length) modal = d; } catch (_) {} });
      var target = modal || document.body;
      if (root.parentNode !== target) {
        var had = !panel.hidden; target.appendChild(root); if (had) input.focus({ preventScroll: true });
        // Si la app quita ese diálogo del documento con MILA dentro, se rescata de inmediato (si no, el orbe desaparecería).
        // Algunos diálogos repintan su contenido (innerHTML) y se llevarían a MILA: se vuelve a colocar dentro mientras siga abierto.
        if (rescue) { rescue.disconnect(); rescue = null; }
        if (modal) {
          var dlg = modal;
          rescue = new MutationObserver(function () {
            if (dlg.contains(root)) return;
            if (dlg.isConnected && dlg.open) { dlg.appendChild(root); return; }
            document.body.appendChild(root); rescue.disconnect(); rescue = null;
          });
          rescue.observe(dlg, { childList: true });
          if (dlg.parentNode) rescue.observe(dlg.parentNode, { childList: true });
        }
      }
    };
    new MutationObserver(follow).observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ['open'] });
    // Antes de iniciar sesión (pantalla de acceso visible) el orbe no se muestra.
    // MILA es solo para el celular: en pantallas grandes no se muestra.
    var gate = document.getElementById('auth-gate-overlay');
    var sync = function () {
      var show = phone() && !(gate && getComputedStyle(gate).display !== 'none');
      root.hidden = !show;
      if (!show && !panel.hidden) toggle(false);
    };
    if (gate) new MutationObserver(sync).observe(gate, { attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
    if (window.matchMedia) { var mq = window.matchMedia('(max-width:720px)'); if (mq.addEventListener) mq.addEventListener('change', sync); else if (mq.addListener) mq.addListener(sync); }
    sync();
  }
  window.SmylMilaDock = Object.freeze({ open: function () { toggle(true); }, ask: function (t) { toggle(true, true); handle(t); } });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
