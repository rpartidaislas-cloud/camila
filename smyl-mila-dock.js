/* MILA siempre disponible: orbe flotante + panel de conversación sobre toda la app (fase 1: abrir pantallas por texto o voz).
 * Sabe en qué pantalla estás y qué paciente tienes abierto; si falta el paciente, pregunta y ofrece opciones.
 * Solo navega: no guarda ni cobra nada; cada pantalla conserva sus permisos y su revisión humana.
 * La voz usa el reconocimiento del navegador (pulsar para hablar); si no existe, el micrófono no se muestra. */
(function () {
  'use strict';
  var Core = window.SmylMilaCore;
  if (!Core || window.SmylMilaDock) return;
  var last = null, pending = null, root, panel, log, input, mic, recog = null, listening = false;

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

  function say(text, who) {
    var row = document.createElement('div'); row.className = 'mila-msg mila-msg-' + (who || 'mila'); row.textContent = text;
    log.appendChild(row); log.scrollTop = log.scrollHeight; return row;
  }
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

  var RUN = {
    diagnosis: async function (p) {
      var s = await openPatient(p); if (!s) return 'No pude abrir el expediente.';
      if (!s.open('treatment')) return 'Tu rol no tiene acceso al diagnóstico de este paciente.';
      var ok = await wait(function () { return window.SmylCaseWorkspace && window.SmylCaseWorkspace.open('evaluation'); }, 8000);
      return ok ? 'Listo, abrí el diagnóstico de ' + Core.fullName(p) + '.' : 'Abrí el expediente de ' + Core.fullName(p) + ', pero el diagnóstico aún no carga. Revisa la pestaña Tratamiento.';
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

  async function execute(actionId, p) {
    var a = Core.actionById(actionId), thinking = say('Un momento…');
    try {
      var msg = a.needsPatient ? await RUN[actionId](p) : await GO[actionId]();
      thinking.textContent = msg;
    } catch (e) { thinking.textContent = 'No pude completarlo. Inténtalo desde el menú.'; }
    pending = null;
    if (a.needsPatient && p) {
      last = { p: p, at: Date.now() };
      var nx = Core.nextFor(actionId);
      if (nx.length) choices(nx.map(function (n) { return { label: n.label, id: n.id }; }), function (it) { execute(it.id, p); });
    }
    if (window.matchMedia && window.matchMedia('(max-width:720px)').matches) toggle(false);
  }

  async function askWho(actionId) {
    pending = { action: actionId };
    var a = Core.actionById(actionId), list = (await ensurePatients()).slice(0, 4);
    // El último paciente con el que se trabajó va primero (10 min): basta un toque para seguir con él.
    if (last && Date.now() - last.at < 600000) list = [last.p].concat(list.filter(function (x) { return x.id !== last.p.id; })).slice(0, 4);
    say('¿De qué paciente quieres abrir ' + a.label.toLowerCase() + '?');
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
      var res = await window.sb.functions.invoke('mila-intent', { body: { text: text, screen: activeScreen(), has_patient: !!currentPatient() } });
      var d = res && res.data;
      if (res && res.error) throw res.error;
      thinking.remove();
      if (d && Core.actionById(d.action)) return route(d.action, String(d.patient_query || ''));
      say((d && d.reply) || 'No estoy segura de qué abrir. Prueba con: «abre diagnóstico», «cotización de Ana», «saldo de Luis», «dictar nota», «agenda» o «nueva cita».');
    } catch (_) {
      thinking.textContent = 'No pude interpretar eso ahora. Prueba con: «abre diagnóstico», «cotización de Ana», «agenda» o «nueva cita», o usa los botones.';
    }
  }

  function handle(text) {
    text = String(text || '').trim(); if (!text) return;
    say(text, 'user');
    var r = Core.parse(text), actionId = r.action;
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
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    if (listening && recog) { recog.stop(); return; }
    recog = new SR(); recog.lang = 'es-MX'; recog.interimResults = false; recog.maxAlternatives = 1;
    recog.onstart = function () { listening = true; mic.classList.add('is-listening'); mic.setAttribute('aria-pressed', 'true'); };
    recog.onend = function () { listening = false; mic.classList.remove('is-listening'); mic.setAttribute('aria-pressed', 'false'); };
    recog.onerror = function () { say('No alcancé a escucharte. Inténtalo de nuevo o escríbeme.'); };
    recog.onresult = function (ev) { var t = ev.results[0] && ev.results[0][0] && ev.results[0][0].transcript; if (t) handle(t); };
    try { recog.start(); } catch (_) {}
  }

  function toggle(force) {
    var open = typeof force === 'boolean' ? force : panel.hidden;
    panel.hidden = !open; root.classList.toggle('is-open', open);
    document.getElementById('mila-orb').setAttribute('aria-expanded', String(open));
    if (open) {
      if (!log.children.length) greet();
      setTimeout(function () { input.focus(); }, 30);
    }
  }
  function greet() {
    var cur = currentPatient();
    say(cur ? 'Hola, estás en el expediente de ' + Core.fullName(cur) + '. ¿Qué abro?' : 'Hola, soy MILA. Dime qué necesitas abrir, por ejemplo «diagnóstico de Ana».');
    var tips = cur ? ['Diagnóstico', 'Plan de tratamiento', 'Cotización', 'Cobros', 'Nota de evolución'] : ['Agenda', 'Nueva cita', 'Pacientes'];
    choices(tips.map(function (t) { return { label: t }; }), function (it) { handle(it.label); });
  }

  function build() {
    root = document.createElement('div'); root.id = 'smyl-mila-dock'; root.className = 'mila-dock';
    root.innerHTML = '<button type="button" id="mila-orb" class="mila-orb" aria-label="Hablar con MILA" aria-expanded="false" title="MILA (Alt+M)"><span class="mila-orb-core"></span></button>' +
      '<section class="mila-panel" hidden role="dialog" aria-label="MILA"><header class="mila-head"><strong>MILA</strong><span>Asistente de la clínica</span><button type="button" class="mila-close" aria-label="Cerrar">×</button></header>' +
      '<div class="mila-log" aria-live="polite"></div>' +
      '<form class="mila-form"><input type="text" class="mila-input" placeholder="Escribe o habla: «abre diagnóstico»" autocomplete="off" aria-label="Pídele algo a MILA"><button type="button" class="mila-mic" aria-label="Hablar" aria-pressed="false">🎙</button><button type="submit" class="mila-send">Enviar</button></form></section>';
    document.body.appendChild(root);
    panel = root.querySelector('.mila-panel'); log = root.querySelector('.mila-log'); input = root.querySelector('.mila-input'); mic = root.querySelector('.mila-mic');
    if (!(window.SpeechRecognition || window.webkitSpeechRecognition)) mic.hidden = true;
    root.querySelector('#mila-orb').onclick = function () { toggle(); };
    root.querySelector('.mila-close').onclick = function () { toggle(false); };
    mic.onclick = startVoice;
    function submit() { var v = input.value; input.value = ''; handle(v); }
    root.querySelector('.mila-form').onsubmit = function (e) { e.preventDefault(); };
    root.querySelector('.mila-send').onclick = function (e) { e.preventDefault(); submit(); };
    // Enter se atiende aquí y no se deja subir: algunas pantallas del expediente capturan Enter y bloquearían el envío.
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); submit(); } });
    document.addEventListener('keydown', function (e) {
      if (e.altKey && (e.key === 'm' || e.key === 'M')) { e.preventDefault(); toggle(); }
      else if (e.key === 'Escape' && !panel.hidden) toggle(false);
    });
  }

  function start() {
    build();
    // Un diálogo modal (p. ej. el cajón de Cobros) deja inerte todo lo demás: mientras esté abierto, MILA se mueve dentro de él para seguir usable.
    var follow = function () {
      var modal = null;
      document.querySelectorAll('dialog[open]').forEach(function (d) { try { if (d.matches(':modal')) modal = d; } catch (_) {} });
      var target = modal || document.body;
      if (root.parentNode !== target) { var had = !panel.hidden; target.appendChild(root); if (had) input.focus({ preventScroll: true }); }
    };
    new MutationObserver(follow).observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ['open'] });
    // Antes de iniciar sesión (pantalla de acceso visible) el orbe no se muestra.
    var gate = document.getElementById('auth-gate-overlay');
    if (gate) {
      var sync = function () { root.hidden = getComputedStyle(gate).display !== "none"; };
      new MutationObserver(sync).observe(gate, { attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
      sync();
    }
  }
  window.SmylMilaDock = Object.freeze({ open: function () { toggle(true); }, ask: function (t) { toggle(true); handle(t); } });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
