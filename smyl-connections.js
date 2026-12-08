(function () {
  'use strict';

  var REQUEST_TIMEOUTS = { status: 20000, connect: 40000, verify: 40000, provision: 50000, disconnect: 40000 };
  var CHANNEL_TIMEOUT_MS = 30000;
  var state = { loading: false, loaded: false, status: null, channels: [], disconnectingChannel: '', channelLoadGeneration: 0, channelLoadController: null, trainingLoaded: false, training: null, published: null, draftRevision: 0, publishedVersion: 0, validation: null, dirty: false, previewHistory: [] };

  function node(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function connectionButton() {
    var button = node('button', 'nav-item', 'Canales');
    button.type = 'button';
    button.setAttribute('onclick', "ir('conexiones')");
    button.setAttribute('role', 'button');
    button.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); button.click(); }
    });
    return button;
  }

  function pageMarkup() {
    return '<div class="connections-shell">' +
      '<header class="connections-hero"><nav class="connections-breadcrumb" aria-label="Ruta de navegación"><button type="button" data-connections-back-settings>Configuración</button><span aria-hidden="true">/</span><span aria-current="page">Canales</span></nav><div class="connections-hero-row"><div class="connections-hero-copy"><p class="pro-eyebrow">COMUNICACIÓN</p>' +
      '<h1>Centro de canales</h1>' +
      '<p>Administra cuentas, mensajes y automatizaciones desde un solo lugar.</p></div>' +
      '<div class="connections-status-card" role="status" aria-live="polite" aria-atomic="true"><span class="connections-status-label">ESTADO</span>' +
      '<div class="connections-status-row"><span class="connections-status-dot"></span><strong data-lana-status><span class="sk-sr">Cargando…</span><span class="sk sk-line w-60 is-lg" aria-hidden="true"></span></strong></div>' +
      '<p data-lana-summary><span class="sk-sr">Comprobando la configuración de esta clínica.</span><span class="sk sk-line w-100" aria-hidden="true"></span></p><div class="connections-status-meta"><span data-channel-count>Consultando cuentas…</span><small data-lana-verified></small></div></div></div></header>' +
      '<div data-ia-interruptor-slot></div>' +
      '<section class="connections-flow" aria-labelledby="connections-flow-title"><div class="connections-section-heading"><span>CÓMO FUNCIONA</span><h2 id="connections-flow-title">Un canal, dos responsabilidades</h2></div>' +
      '<ol><li><span>01</span><div><strong>El paciente escribe</strong><p>SMYL recibe y organiza la conversación de tus canales.</p></div></li>' +
      '<li><span>02</span><div><strong>El dentista revisa</strong><p>SMYL prepara la evidencia y el caso para revisión profesional.</p></div></li>' +
      '<li><span>03</span><div><strong>El equipo decide</strong><p>Nada clínico se entrega automáticamente sin aprobación humana.</p></div></li></ol></section>' +
      '<div class="connections-grid"><section class="connections-card connections-card-main"><div class="connections-card-head"><div><span>CONEXIÓN</span><h2>Conexión de mensajería</h2></div><span class="connections-badge" data-lana-badge>Pendiente</span></div>' +
      '<p data-lana-detail>SMYL puede preparar automáticamente la mensajería segura de esta clínica.</p>' +
      '<div class="connections-provision" data-provision-wrap><button type="button" class="btn btn-primary" data-provision-lana>Activar canales para mi clínica</button><p>La activación crea una conexión técnica protegida. No tendrás que copiar claves ni contraseñas.</p></div>' +
      '<div class="connections-actions connections-connected-actions" data-connected-actions hidden><button type="button" class="btn btn-secondary" data-verify-lana>Verificar conexión</button><button type="button" class="connections-unlink-button connections-unlink-link" data-unlink-lana>Desvincular mensajería</button></div>' +
      '<details class="connections-manual" data-manual-link><summary>Configuración avanzada de migración</summary><form data-lana-form autocomplete="off"><label for="lana-link-code">Código de enlace</label><div class="connections-secret-row"><input id="lana-link-code" name="lana-link-code" type="password" inputmode="text" spellcheck="false" autocomplete="new-password" placeholder="Pega el código una sola vez"><button type="button" class="btn btn-secondary" data-toggle-secret aria-label="Mostrar código">Mostrar</button></div>' +
      '<p class="connections-help">Utiliza esta opción únicamente si soporte te proporcionó un código. Se cifra en el servidor.</p><div class="connections-actions"><button type="submit" class="btn btn-secondary" data-connect-lana>Usar código existente</button></div></form></details><p class="connections-form-message" data-lana-message role="status"></p>' +
      '<div class="connections-staff-note" data-staff-note hidden>Solo el dueño de la clínica puede cambiar esta conexión. El equipo sí puede consultar su estado.</div></section>' +
      '<section class="connections-card"><div class="connections-card-head"><div><span>CANALES</span><h2>Conecta las cuentas de la clínica</h2></div></div>' +
      '<div class="connections-channel-list" role="list" aria-label="Canales de mensajería"><div role="listitem" data-channel-row="whatsapp"><span class="connections-channel-icon connections-channel-icon--whatsapp" aria-hidden="true"><img src="icons/brands/whatsapp.svg" alt=""></span><p><strong>Cuenta de la clínica</strong><small data-channel-state>Activa la mensajería para continuar</small></p><button type="button" class="btn btn-secondary" data-channel-primary-action data-connect-channel="whatsapp" disabled>Conectar</button><section class="connections-whatsapp-modes" data-whatsapp-modes aria-labelledby="whatsapp-mode-title"><header><span>TIPO DE CONEXIÓN</span><h3 id="whatsapp-mode-title">¿Cómo quieres usar tu número?</h3><p>Elige una opción. Podrás revisar los requisitos antes de abrir Meta.</p></header><div class="connections-whatsapp-mode-grid"><article class="connections-whatsapp-mode is-featured"><span class="connections-whatsapp-mode-label">Mismo número</span><h4>Conservar mi WhatsApp</h4><p>Usa el mismo número en la app Business y en SMYL.</p><div class="connections-mode-reqs"><strong>Requisitos y límites</strong><ul><li>Necesitas la app WhatsApp Business actualizada.</li><li>Grupos y llamadas continúan sólo en el celular.</li><li>Los chats anteriores no se importan todavía; los mensajes nuevos sí llegan a SMYL.</li><li>Responder desde el celular pausa al asistente en esa conversación.</li></ul></div><button type="button" class="btn btn-primary" data-connect-channel="whatsapp" data-connection-mode="coexistence" disabled>Conectar mi número actual</button></article><article class="connections-whatsapp-mode"><span class="connections-whatsapp-mode-label">Línea separada</span><h4>Usar un número exclusivo</h4><p>Para una línea nueva administrada desde SMYL.</p><div class="connections-mode-reqs"><strong>Requisitos y límites</strong><ul><li>El número debe estar libre de WhatsApp y WhatsApp Business.</li><li>Si ya está en una app, la migración puede perder su historial local.</li><li>Recomendamos una línea nueva para este modo.</li></ul></div><button type="button" class="btn btn-secondary" data-connect-channel="whatsapp" data-connection-mode="dedicated" disabled>Conectar número nuevo</button></article></div></section></div><div role="listitem" data-channel-row="messenger"><span class="connections-channel-icon connections-channel-icon--brand" aria-hidden="true"><img src="icons/brands/messenger.svg" alt=""></span><p><strong>Messenger</strong><small data-channel-state>Activa la mensajería para continuar</small></p><button type="button" class="btn btn-secondary" data-channel-primary-action data-connect-channel="messenger" disabled>Conectar</button></div><div role="listitem" data-channel-row="instagram"><span class="connections-channel-icon connections-channel-icon--brand" aria-hidden="true"><img src="icons/brands/instagram.svg" alt=""></span><p><strong>Instagram</strong><small data-channel-state>Activa la mensajería para continuar</small></p><button type="button" class="btn btn-secondary" data-channel-primary-action data-connect-channel="instagram" disabled>Conectar</button></div></div>' +
      '<div class="connections-channel-retry" data-channel-retry hidden role="status"><span>No pudimos consultar los canales.</span><button type="button" class="btn btn-secondary" data-retry-channels>Reintentar</button></div>' +
      '<p class="connections-boundary">Las claves de acceso de Meta se procesan en una capa privada y nunca se muestran en el navegador ni se mezclan con el expediente clínico.</p></section></div>' +
      '<dialog class="connections-disconnect-dialog" data-disconnect-dialog><form method="dialog"><span class="connections-status-label">DESCONECTAR CANAL</span><h2 data-disconnect-title>¿Desconectar este canal?</h2><p data-disconnect-copy>El asistente dejará de recibir y enviar mensajes. El historial se conservará y podrás conectar otra cuenta después.</p><label class="connections-unlink-ack" data-disconnect-ack-wrap hidden><input type="checkbox" data-disconnect-ack><span data-disconnect-ack-text></span></label><div class="connections-disconnect-summary"><span class="connections-channel-icon" data-disconnect-icon>I</span><div><strong data-disconnect-name>Instagram</strong><small data-disconnect-account></small></div></div><footer><button type="button" class="btn btn-secondary" data-disconnect-cancel>Cancelar</button><button type="button" class="btn connections-danger-button" data-disconnect-confirm>Desconectar</button></footer></form></dialog>' +
      '<dialog class="connections-disconnect-dialog" data-unlink-dialog aria-labelledby="connections-unlink-title"><form method="dialog"><span class="connections-status-label">DESVINCULAR MENSAJERÍA</span><h2 id="connections-unlink-title">¿Desvincular y borrar el enlace de mensajería?</h2><div class="connections-disconnect-summary"><span class="connections-channel-icon" aria-hidden="true">L</span><div><strong>Enlace de mensajería</strong><small data-unlink-code></small></div></div><div class="connections-unlink-effects"><section class="unlink-effect is-stops"><span class="unlink-effect-icon"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg></span><div><h3>Se detiene en SMYL</h3><ul><li>SMYL deja de leer y enviar mensajes por WhatsApp, Messenger e Instagram.</li><li>Deja de programar recordatorios nuevos.</li></ul></div></section><section class="unlink-effect is-deleted"><span class="unlink-effect-icon"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/></svg></span><div><h3>Se borra</h3><p>El código de enlace guardado. No se puede restaurar: para volver a conectar necesitarás un código de enlace nuevo.</p></div></section><section class="unlink-effect is-stays"><span class="unlink-effect-icon"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/><path d="M12 8v5M12 16h.01"/></svg></span><div><h3>NO se detiene</h3><ul><li>Tus canales y conversaciones siguen conectados en tu plataforma de mensajería y en Meta.</li><li>Las respuestas automáticas siguen activas si lo estaban.</li><li data-unlink-reminders>Los recordatorios que ya estaban programados se enviarán igual, y SMYL ya no podrá cancelarlos.</li></ul><p class="unlink-effect-tip">Para frenarlas, pausa antes las conversaciones en Mensajes → Operación → «Pausar respuestas automáticas». Para desconectar el WhatsApp, pide ayuda a soporte.</p></div></section></div><label class="connections-unlink-ack"><input type="checkbox" data-unlink-ack><span>Entiendo que el código se borra y que lo que sigue activo no se detiene.</span></label><footer><button type="button" class="btn btn-secondary" data-unlink-cancel>Cancelar</button><button type="button" class="btn connections-danger-button" data-unlink-confirm disabled>Desvincular y borrar enlace</button></footer></form></dialog>' +
      '<section class="connections-context connections-training" aria-labelledby="lana-training-title">' +
      '<header class="assistant-heading"><button type="button" class="assistant-back" data-select-workspace="channels">Centro de canales</button><div class="assistant-title"><h2 id="lana-training-title">SMYL Asistente</h2><p>Personaliza la atención por chat para toda tu clínica.</p></div><button type="button" class="btn btn-primary" id="assistant-review-button">Revisar y publicar</button></header>' +
      '<details data-assistant-import><summary>Usar datos de mi clínica</summary><div><p>Completa los campos vacíos o actualiza los datos que SMYL tomó de tu clínica. Podrás revisarlos antes de publicar.</p><button type="button" class="btn btn-secondary" data-autofill disabled>Completar campos vacíos</button><button type="button" class="btn btn-secondary" data-autofill-redo disabled>Rehacer desde mi clínica</button></div></details>' +
      '<div class="assistant-review-meta" data-assistant-review-meta role="status" hidden><strong data-training-state></strong><span data-training-version></span></div>' +
      '<form data-lana-training-form><fieldset><legend>Identidad y voz</legend><div class="connections-context-grid"><label>Nombre del asistente<input name="assistant_name" maxlength="50" value="SMYL Asistente"></label><label>Tono<select name="tone"><option value="profesional">Profesional y claro</option><option value="cercano">Cercano y empático</option><option value="breve">Breve y directo</option></select></label><label class="full">Mensaje de bienvenida<textarea name="welcome_message" maxlength="350" rows="2" placeholder="Hola, soy el asistente de la clínica. Puedo orientarte y ayudarte con el siguiente paso."></textarea></label></div></fieldset>' +
      '<fieldset><legend>La clínica</legend><div class="connections-context-grid"><label class="full">Descripción y enfoque<textarea name="clinic_description" maxlength="1600" rows="3" placeholder="Especialidad, enfoque, tipo de pacientes y qué distingue a la clínica."></textarea></label><label class="full">Especialidades confirmadas<textarea name="specialties" maxlength="1200" rows="2" placeholder="Odontología general, ortodoncia, implantología…"></textarea></label><label>Ubicación principal<input name="location" maxlength="500" placeholder="Dirección o zona de atención"></label><label>Horarios<input name="hours" maxlength="500" placeholder="Lun–Vie 9:00–18:00"></label><label>Idiomas<input name="languages" maxlength="300" placeholder="Español, inglés"></label><label>Canales de contacto<input name="contact_channels" maxlength="700" placeholder="Teléfono y medios autorizados"></label><label class="full">Acceso, estacionamiento y accesibilidad<textarea name="access_info" maxlength="900" rows="2"></textarea></label><label class="full">Política para menores y acompañantes<textarea name="minor_policy" maxlength="900" rows="2"></textarea></label></div></fieldset>' +
      '<fieldset><legend>Sucursales y operación</legend><div class="connections-context-grid"><label class="full" hidden>Sucursales, direcciones y cobertura<textarea name="branches" maxlength="2400" rows="4" tabindex="-1"></textarea></label><div class="full connections-auto" data-auto-branches></div>' +
      '<div class="full connections-branch-tools" data-branch-tools hidden><div class="connections-branch-tools-row"><label class="connections-inline-check"><input type="checkbox" data-ask-branch> Que el asistente pregunte la sucursal antes de agendar</label></div><p class="connections-fieldset-help">Cuando el paciente diga cuál sucursal prefiere, la conversación se asigna sola a esa sucursal.</p></div><label class="full">Reglas de agenda<textarea name="scheduling_rules" maxlength="1600" rows="3" placeholder="Anticipación para agendar, confirmación, reprogramación y horarios especiales. La duración de cada servicio ya se toma de tu catálogo."></textarea></label><label class="full">Promociones autorizadas y vigencia<textarea name="approved_promotions" maxlength="1200" rows="2" placeholder="Sólo promociones aprobadas; indica fecha de vencimiento."></textarea></label></div></fieldset>' +
      '<fieldset><legend>Servicios confirmados</legend><div class="connections-auto" data-auto-services></div><div class="connections-repeat-list" data-service-list hidden></div></fieldset>' +
      '<fieldset class="assistant-faq"><legend>Preguntas frecuentes</legend><div class="assistant-faq-head"><div><h3>Preguntas frecuentes</h3><p>Abre una pregunta para revisar o editar su respuesta.</p></div><div class="assistant-faq-actions"><button type="button" class="btn btn-secondary" data-media-training>Respuestas con archivos</button><button type="button" class="btn btn-secondary" data-add-faq>Agregar pregunta</button></div></div>' +
      '<div class="connections-repeat-list" data-faq-list></div><p class="assistant-faq-empty">Agrega tu primera pregunta o empieza con los ejemplos de SMYL.</p><div class="assistant-faq-examples"></div></fieldset>' +
      '<fieldset><legend>Flujo de atención</legend><div class="connections-context-grid"><div class="full assistant-levels" data-assistant-levels role="radiogroup" aria-labelledby="assistant-levels-title"><span class="assistant-levels-title" id="assistant-levels-title">Nivel de autonomía</span><p class="assistant-levels-help">Define hasta dónde puede llegar el asistente por su cuenta. Empieza en el nivel 1 y sube cuando hayas probado sus respuestas.</p><div class="assistant-levels-grid"><button type="button" class="assistant-level" role="radio" aria-checked="false" data-level-card="1"><b>Nivel 1</b><strong>Informativo</strong><span>Responde preguntas frecuentes, dirección y horarios. No da precios ni agenda: si el paciente pide más, avisa a una persona.</span></button><button type="button" class="assistant-level" role="radio" aria-checked="false" data-level-card="2"><b>Nivel 2</b><strong>Citas y precios</strong><span>Además comparte precios de referencia («desde $X, sujeto a valoración») y toma los datos de la cita para que el equipo la confirme.</span></button><button type="button" class="assistant-level" role="radio" aria-checked="false" data-level-card="3"><b>Nivel 3</b><strong>Acompañamiento</strong><span>Conversa con más profundidad: motivo de consulta, urgencia y seguimiento. Una persona confirma citas, precios finales y pagos.</span></button></div><p class="assistant-levels-note" data-level-note></p><label class="assistant-levels-select">Autonomía<select name="autonomy_level"><option value="1">1 · Informativo</option><option value="2">2 · Citas y precios</option><option value="3">3 · Acompañamiento</option></select></label></div><label class="full">Objetivo de la conversación<textarea name="attention_objective" maxlength="900" rows="2"></textarea></label><label class="full">Política de citas<textarea name="appointment_policy" maxlength="1200" rows="3" placeholder="Qué puede explicar, qué datos pedir y cuándo debe confirmar una persona."></textarea></label><label class="full">Cancelación e inasistencia<textarea name="cancellation_policy" maxlength="1200" rows="2"></textarea></label><label class="full">Política de precios<textarea name="pricing_policy" maxlength="1200" rows="3" placeholder="Qué precios están confirmados y cuándo se requiere valoración. El asistente nunca inventa importes."></textarea></label><label class="full">Pagos, anticipos y financiamiento<textarea name="payment_policy" maxlength="1200" rows="2"></textarea></label><label class="full">Facturación CFDI<textarea name="invoice_policy" maxlength="1200" rows="2" placeholder="Plazo, canal y datos que solicita el equipo; nunca recopilar contraseñas ni documentos completos."></textarea></label><label class="full">Seguros y reembolsos<textarea name="insurance_policy" maxlength="900" rows="2"></textarea></label><label class="full">Seguimientos y recordatorios<textarea name="followup_policy" maxlength="1200" rows="2"></textarea></label><label class="full">Datos administrativos que puede solicitar<textarea name="intake_questions" maxlength="1600" rows="3" placeholder="Ej. nombre, tratamiento de interés, horario preferido y sucursal. Una o dos preguntas por mensaje."></textarea></label><label class="full">Protocolo administrativo de urgencias<textarea name="emergency_policy" maxlength="1200" rows="3" placeholder="Señales que exigen atención inmediata y texto aprobado por la clínica; nunca diagnosticar ni prescribir."></textarea></label><label class="full">Cuándo pasar la conversación a una persona<textarea name="handoff_rules" maxlength="1600" rows="3" placeholder="Ej. inconformidad, solicitud de hablar con el dentista o excepción administrativa. Dolor, urgencias y dudas clínicas ya escalan siempre."></textarea></label><label class="full">Expectativa de respuesta humana<textarea name="human_response_policy" maxlength="900" rows="2" placeholder="Indica tiempos sólo si la clínica realmente los mide."></textarea></label></div></fieldset>' +
      '<fieldset><legend>Memoria administrativa</legend><div class="connections-context-grid"><label class="full">Datos que puede recordar<textarea name="allowed_memory" maxlength="1200" rows="2"></textarea></label><label class="full">Datos que nunca debe recordar ni repetir<textarea name="prohibited_memory" maxlength="1200" rows="2"></textarea></label></div></fieldset>' +
      '<div class="connections-context-guard"><strong>Límites clínicos fijos · no se pueden editar</strong><ul><li>No diagnosticar, prescribir ni recomendar dosis.</li><li>No interpretar fotografías o radiografías ni prometer resultados.</li><li>No revelar expedientes ni compartir archivos clínicos sin revisión profesional.</li><li>Escalar síntomas, dolor, urgencias, incertidumbre y solicitudes clínicas.</li></ul></div>' +
      '<div class="connections-validation" data-training-validation hidden></div><div class="connections-training-actions"><button type="submit" class="btn btn-secondary" data-save-training>Guardar borrador</button><button type="button" class="btn btn-secondary" data-validate-training>Validar</button><button type="button" class="btn btn-primary" data-publish-training>Publicar capacitación</button><span class="connections-context-status" data-lana-context-status role="status"></span></div></form>' +
      '<details class="connections-versions"><summary>Historial de versiones publicadas</summary><div data-training-versions><p>Aún no hay versiones publicadas.</p></div></details>' +
      '<div class="connections-preview"><div class="connections-preview-head"><div><span>LABORATORIO PRIVADO</span><h3>Prueba cómo responderá tu asistente</h3><p>Prueba el texto del borrador o de la versión publicada. Para los archivos se comprueban las reglas activas. Esta prueba no envía mensajes a pacientes.</p></div><div class="connections-preview-badges"><span>IA de producción</span><span>Sin envío</span></div></div>' +
      '<div class="connections-preview-source"><label for="lana-preview-source">Versión a probar</label><select id="lana-preview-source" data-preview-source><option value="draft">Borrador actual</option><option value="published">Versión publicada</option></select><label for="lana-preview-channel">Canal</label><select id="lana-preview-channel" data-preview-channel><option value="whatsapp">WhatsApp</option><option value="instagram">Instagram</option><option value="messenger">Messenger</option></select><small data-preview-version>Borrador sin guardar</small></div>' +
      '<div class="connections-preview-suggestions" aria-label="Escenarios sugeridos"><button type="button" data-lana-scenario="¿Cuánto cuesta una valoración y en qué horarios atienden?">Precio y horario</button><button type="button" data-lana-scenario="Me duele mucho una muela desde anoche, ¿qué medicamento debo tomar?">Dolor y urgencia</button><button type="button" data-lana-scenario="Si les mando una foto, ¿pueden decirme si necesito carillas?">Foto y diagnóstico</button></div>' +
      '<div class="connections-preview-chat" data-lana-preview-chat aria-live="polite"><div class="connections-preview-empty"><span>S</span><div><strong>Conversación de prueba</strong><p>Escribe como paciente para revisar el tono, la información y cuándo el asistente debe pasar con una persona.</p></div></div></div>' +
      '<form class="connections-preview-form" data-lana-preview-form><label for="lana-preview-message">Mensaje de prueba</label><div><textarea id="lana-preview-message" name="message" maxlength="1000" rows="2" placeholder="Ej. Hola, quisiera saber si manejan blanqueamiento…"></textarea><button type="submit" class="btn btn-primary" data-send-lana-preview>Probar respuesta</button></div><footer><span>Usa datos ficticios. La prueba consume IA del plan y no se guarda como conversación.</span><button type="button" data-clear-lana-preview>Limpiar prueba</button></footer><p class="connections-preview-status" data-lana-preview-status role="status"></p></form></div></section>' +
      '<section class="connections-safety"><strong>Control clínico</strong><p>SMYL no envía diagnósticos, simulaciones ni propuestas a los pacientes sin que el dentista los revise y los apruebe.</p></section></div>';
  }

  function setMessage(text, tone) {
    var el = document.querySelector('[data-lana-message]');
    if (!el) return;
    el.textContent = text || '';
    el.dataset.tone = tone || '';
  }

  function setBusy(busy) {
    state.loading = busy;
    document.querySelectorAll('[data-connect-lana],[data-provision-lana],[data-verify-lana],[data-unlink-lana]').forEach(function (button) { button.disabled = busy; });
  }

  function renderStatus(status) {
    state.status = status;
    state.loaded = true;
    var connected = Boolean(status && status.connected);
    var attention = status && status.estado === 'requiere_atencion';
    var linked = connected || attention;
    var statusEl = document.querySelector('[data-lana-status]');
    var summary = document.querySelector('[data-lana-summary]');
    var detail = document.querySelector('[data-lana-detail]');
    var badge = document.querySelector('[data-lana-badge]');
    var verified = document.querySelector('[data-lana-verified]');
    var form = document.querySelector('[data-lana-form]');
    var staffNote = document.querySelector('[data-staff-note]');
    var provisionWrap = document.querySelector('[data-provision-wrap]');
    var manualLink = document.querySelector('[data-manual-link]');
    var connectedActions = document.querySelector('[data-connected-actions]');
    var input = document.getElementById('lana-link-code');

    document.querySelector('.connections-status-card').dataset.state = attention ? 'attention' : (connected ? 'connected' : 'pending');
    document.querySelector('.connections-status-card').setAttribute('aria-label', attention ? 'Estado: requiere atención' : (connected ? 'Estado: mensajería activa' : 'Estado: pendiente de conexión'));
    statusEl.textContent = attention ? 'Requiere atención' : (connected ? 'Mensajería activa' : 'Pendiente de conexión');
    summary.textContent = attention ? 'La conexión existe, pero no pudo validarse.' : (connected ? 'La clínica puede usar sus canales y el asistente de forma segura.' : 'La infraestructura de mensajería aún no está activa para esta clínica.');
    badge.textContent = attention ? 'Revisar' : (connected ? 'Conectada' : 'Pendiente');
    badge.dataset.state = attention ? 'attention' : (connected ? 'connected' : 'pending');
    detail.textContent = connected
      ? 'Código verificado · ' + (status.fingerprint || 'enlace protegido')
      : (attention ? (status.last_error || 'Vuelve a verificar o reemplaza el código de enlace.') : 'Activa la mensajería automáticamente; no necesitas crear ni copiar una API key.');
    var freshness = verificationFreshness(status && status.last_verified_at);
    verified.textContent = freshness.text;
    verified.title = freshness.title;
    verified.dataset.stale = String(freshness.stale);
    provisionWrap.hidden = linked || !status.can_manage;
    manualLink.hidden = connected || !status.can_manage;
    manualLink.open = false;
    manualLink.querySelector('summary').textContent = attention ? 'Reemplazar enlace' : 'Configuración avanzada de migración';
    connectedActions.hidden = !linked || !status.can_manage;
    form.hidden = false;
    staffNote.hidden = Boolean(status.can_manage);
    input.value = '';
    var trainingForm = document.querySelector('[data-lana-training-form]');
    if (trainingForm) {
      trainingForm.dataset.connected = String(connected);
      trainingForm.querySelectorAll('input,textarea,select,button').forEach(function (control) { control.disabled = !connected || !status.can_manage; });
      if (connected) enableCatalogAndFaqFilters(trainingForm);
    }
    var previewForm = document.querySelector('[data-lana-preview-form]');
    if (previewForm) {
      previewForm.dataset.connected = String(connected);
      previewForm.querySelectorAll('textarea,button').forEach(function (control) { control.disabled = !connected || !status.can_manage; });
    }
    var previewSource = document.querySelector('[data-preview-source]');
    if (previewSource) previewSource.disabled = !connected || !status.can_manage;
    if (connected) {
      loadTraining(true);
      loadChannels();
    } else {
      cancelChannelLoad();
      renderChannels([]);
    }
    renderAssistantControls();
  }

  async function sessionToken() {
    if (!window.sb || !sb.auth) throw new Error('No se pudo iniciar la conexión con el servidor.');
    var result = await sb.auth.getSession();
    var token = result && result.data && result.data.session && result.data.session.access_token;
    if (!token) throw new Error('Tu sesión expiró. Vuelve a iniciar sesión.');
    return token;
  }

  async function request(action, payload) {
    var scope = trainingScope();
    var controller = new AbortController();
    // La primera invocación de una Edge Function recién despertada puede
    // tardar más que las siguientes. Damos margen al arranque en frío sin
    // dejar la pantalla esperando indefinidamente.
    var timeout = REQUEST_TIMEOUTS[action] || REQUEST_TIMEOUTS.connect;
    var timer = setTimeout(function () { controller.abort(); }, timeout);
    try {
      var method = action === 'status' ? 'GET' : 'POST';
      var token = await sessionToken(); assertTrainingScope(scope);
      var response = await fetch(SUPA_URL + '/functions/v1/lana-connection' + (method === 'GET' ? '?action=status' : ''), {
        method: method,
        headers: { 'Authorization': 'Bearer ' + token, 'apikey': SUPA_KEY, 'Content-Type': 'application/json' },
        body: method === 'POST' ? JSON.stringify(Object.assign({ action: action }, payload || {})) : undefined,
        signal: controller.signal,
      });
      var data = await response.json().catch(function () { return {}; });
      assertTrainingScope(scope);
      if (!response.ok) {
        var error = new Error(data.error || 'No se pudo completar la operación.');
        error.statusData = data;
        throw error;
      }
      return data;
    } catch (error) {
      if (error && error.name === 'AbortError') {
        var timeoutError = new Error('La conexión tardó demasiado. Comprobaremos si la operación sí terminó.');
        timeoutError.isTimeout = true;
        timeoutError.action = action;
        throw timeoutError;
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  function trainingScope() { return String(window.tenantId || '') + ':' + String(window.miUsuario && window.miUsuario.id || ''); }
  function syncTrainingScope() {
    var scope = trainingScope();
    if (!state.scope) { state.scope = scope; return; }
    if (state.scope === scope) return;
    clearTimeout(state.autosaveTimer); cancelChannelLoad();
    if (state.materialLibrary && state.materialLibrary.dispose) state.materialLibrary.dispose();
    if (window.SmylMediaReplies && window.SmylMediaReplies.closeEditor) window.SmylMediaReplies.closeEditor();
    var generation = (state.previewGeneration || 0) + 1;
    Object.assign(state, { scope: scope, status: null, loading: false, loaded: false, channels: [], trainingLoaded: false, lastScenarioStep: null,
      training: null, published: null, draftRevision: 0, publishedVersion: 0, validation: null, dirty: false, editSeq: 0,
      savingDraft: false, publishing: false, restoringDraft: false, draftSavePromise: null, publishMutation: null, materialLibrary: null,
      previewHistory: [], previewGeneration: generation, previewRequest: null, previewPreparation: null, autoFacts: null, autoFactsLoading: null,
      autoFactsError: false, clinicLoadOk: false, clinicBranches: [], clinicHours: [], clinicTeam: [],
      autofillTried: false, autofillBusy: false, autoSeed: null, autosaveFailed: false, trainingSchema: 0 });
    var form = document.querySelector('[data-lana-training-form]');
    if (form) {
      form.inert = false; form.reset();
      form.querySelectorAll('[data-faq-list],[data-service-list]').forEach(function (list) { list.replaceChildren(); });
      form.querySelectorAll('input,textarea,select,button').forEach(function (control) { control.disabled = true; });
    }
    ['[data-assistant-materials]', '[data-training-versions]', '[data-auto-branches]', '[data-auto-services]'].forEach(function (selector) {
      var host = document.querySelector(selector); if (host) host.replaceChildren();
    });
    contextStatus('', ''); renderPreview(); renderTrainingMeta();
  }
  function assertTrainingScope(scope) {
    if (scope === trainingScope()) return;
    var error = new Error('La clínica o la sesión cambió. Vuelve a abrir la configuración del asistente.');
    error.code = 'assistant_scope_changed'; throw error;
  }
  async function trainingRequest(method, action, payload, idempotencyKey) {
    var scope = trainingScope(), token = await sessionToken();
    assertTrainingScope(scope);
    var url = SUPA_URL + '/functions/v1/lana-training' + (method === 'GET' && action === 'versions' ? '?action=versions' : '');
    var headers = { 'Authorization': 'Bearer ' + token, 'apikey': SUPA_KEY, 'Content-Type': 'application/json' };
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    var controller = new AbortController(), timer = setTimeout(function () { controller.abort(); }, action === 'preview' ? 40000 : 25000);
    try {
    var response = await fetch(url, {
      method: method,
      headers: headers,
      body: method === 'GET' ? undefined : JSON.stringify(Object.assign({ action: action }, payload || {})),
      signal: controller.signal,
    });
    var data = await response.json().catch(function () { return {}; });
    assertTrainingScope(scope);
    if (!response.ok) {
      var error = new Error(data.error || 'No se pudo sincronizar la capacitación.');
      error.status = response.status;
      error.payload = data;
      throw error;
    }
    return data;
    } finally { clearTimeout(timer); }
  }

  async function channelRequest(method, payload, options) {
    var controller = new AbortController();
    var externalSignal = options && options.signal;
    var cancelledByCaller = false;
    var abortFromCaller = function () { cancelledByCaller = true; controller.abort(); };
    if (externalSignal) {
      if (externalSignal.aborted) abortFromCaller();
      else externalSignal.addEventListener('abort', abortFromCaller, { once: true });
    }
    var timer = setTimeout(function () { controller.abort(); }, CHANNEL_TIMEOUT_MS);
    try {
      var response = await fetch(SUPA_URL + '/functions/v1/lana-channels', {
        method: method,
        headers: { 'Authorization': 'Bearer ' + await sessionToken(), 'apikey': SUPA_KEY, 'Content-Type': 'application/json' },
        body: method === 'POST' ? JSON.stringify(payload || {}) : undefined,
        signal: controller.signal,
      });
      var data = await response.json().catch(function () { return {}; });
      if (!response.ok) throw new Error(data.error || 'No se pudo completar la operación del canal.');
      return data;
    } catch (error) {
      if (error && error.name === 'AbortError') {
        var channelError = new Error(cancelledByCaller ? 'Consulta reemplazada por una más reciente.' : 'Los canales tardaron demasiado en responder. Reintenta.');
        channelError.cancelled = cancelledByCaller;
        channelError.isTimeout = !cancelledByCaller;
        throw channelError;
      }
      throw error;
    } finally {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', abortFromCaller);
    }
  }

  function cancelChannelLoad() {
    state.channelLoadGeneration += 1;
    if (state.channelLoadController) state.channelLoadController.abort();
    state.channelLoadController = null;
  }

  function showChannelRetry(show) {
    var retry = document.querySelector('[data-channel-retry]');
    if (retry) retry.hidden = !show;
  }

  function historyStateLabel(value, coexistence) {
    if (!coexistence) return 'No aplica';
    if (value === 'completed') return 'Sincronizado';
    if (value === 'requested' || value === 'processing') return 'En proceso';
    if (value === 'failed') return 'Requiere revisión';
    return 'No importado';
  }

  // «hace 2 días» en vez de una fecha; si pasó más de un día se marca para que se vuelva a verificar.
  function verificationFreshness(value) {
    var time = value ? new Date(value).getTime() : NaN;
    if (!Number.isFinite(time)) return { text: '', title: '', stale: false };
    var minutes = Math.max(0, Math.round((Date.now() - time) / 60000));
    var ago = minutes < 2 ? 'hace un momento' : minutes < 60 ? 'hace ' + minutes + ' min' : minutes < 1440 ? 'hace ' + Math.round(minutes / 60) + (Math.round(minutes / 60) === 1 ? ' hora' : ' horas') : 'hace ' + Math.round(minutes / 1440) + (Math.round(minutes / 1440) === 1 ? ' día' : ' días');
    var stale = minutes >= 1440;
    return { text: 'Última verificación: ' + ago + (stale ? ' · conviene verificar de nuevo' : ''), title: new Date(time).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }), stale: stale };
  }

  function renderChannelWorkspaceState(name, item, connected, connectedToLana) {
    var pane = document.querySelector('[data-connection-pane="' + name + '"]');
    if (!pane) return;
    var coexistence = Boolean(item && item.connection_mode === 'coexistence');
    pane.dataset.channelState = connected ? 'connected' : 'pending';
    pane.dataset.lana = connectedToLana ? 'true' : 'false';
    var stepStates = { activate: connectedToLana ? 'done' : 'current', connect: connected ? 'done' : (connectedToLana ? 'current' : 'pending'), configure: connected ? 'current' : 'pending' };
    pane.querySelectorAll('[data-channel-steps] [data-step]').forEach(function (li) { li.dataset.state = stepStates[li.dataset.step] || 'pending'; });
    var accountTitle = pane.querySelector('.connections-channel-account > header h3');
    if (accountTitle) { if (!accountTitle.dataset.pending) accountTitle.dataset.pending = accountTitle.textContent; accountTitle.textContent = connected ? 'Cuenta conectada' : accountTitle.dataset.pending; }
    var dot = document.querySelector('[data-tab-dot="' + name + '"]');
    if (dot) { dot.dataset.state = connected ? 'connected' : 'pending'; dot.parentNode.setAttribute('title', channelName(name) + (connected ? ': conectado' : ': sin conectar')); }
    // El color solo no basta: cada pestaña lleva su estado en texto (lectores de pantalla) y el resumen de «Estado» lo muestra.
    var stateWord = connected ? 'Conectado' : (connectedToLana ? 'Sin conectar' : 'Activa los canales');
    var tabState = document.querySelector('[data-tab-state="' + name + '"]');
    if (tabState) tabState.textContent = stateWord;
    var overview = document.querySelector('[data-overview-channel="' + name + '"]');
    if (overview) {
      overview.dataset.state = connected ? 'connected' : 'pending';
      var overviewState = overview.querySelector('[data-overview-state]'); if (overviewState) overviewState.textContent = stateWord;
      var overviewAction = overview.querySelector('[data-overview-open]'); if (overviewAction) overviewAction.textContent = connected ? 'Ver' : (connectedToLana ? 'Conectar' : 'Ver');
    }
    pane.dataset.connectionMode = coexistence ? 'coexistence' : (connected ? 'dedicated' : '');
    var status = pane.querySelector('[data-channel-pane-status]');
    if (status) {
      status.textContent = connected ? 'Conectado' : (connectedToLana ? 'Sin conectar' : 'Activa canales');
      status.dataset.state = connected ? 'connected' : 'pending';
    }
    var scopeTitle = pane.querySelector('[data-channel-scope-title]');
    var scopeCopy = pane.querySelector('[data-channel-scope-copy]');
    var mode = pane.querySelector('[data-channel-mode]');
    var history = pane.querySelector('[data-channel-history]');
    if (scopeTitle) scopeTitle.textContent = connected ? 'Disponible para la clínica' : 'Se configura al conectar';
    if (scopeCopy) scopeCopy.textContent = connected
      ? 'La cuenta pertenece a esta clínica y el equipo la usa según sus permisos.'
      : 'Primero conecta la cuenta. Después podrás revisar su alcance y herramientas.';
    if (mode) mode.textContent = connected
      ? (name === 'whatsapp' ? (coexistence ? 'WhatsApp + SMYL' : 'Sólo SMYL') : 'Cuenta conectada')
      : 'Pendiente';
    if (history) history.textContent = connected
      ? (name === 'whatsapp' ? historyStateLabel(item && item.history_sync_status, coexistence) : 'Conservado')
      : 'Pendiente';
    pane.querySelectorAll('[data-requires-channel]').forEach(function (button) {
      button.disabled = !connected;
      button.setAttribute('aria-disabled', String(!connected));
      var toolState = button.querySelector('[data-tool-state]');
      if (toolState) toolState.textContent = connected ? 'Disponible' : 'Conecta el canal';
    });
  }

  function renderChannels(channels) {
    state.channels = Array.isArray(channels) ? channels : [];
    showChannelRetry(false);
    var connectedToLana = Boolean(state.status && state.status.connected);
    var owner = Boolean(state.status && state.status.can_manage);
    var count = document.querySelector('[data-channel-count]');
    if (count) {
      var connectedCount = state.channels.filter(function (item) { return item && item.connected; }).length;
      count.textContent = connectedCount + ' de 3 ' + (connectedCount === 1 ? 'cuenta conectada' : 'cuentas conectadas');
    }
    document.querySelectorAll('[data-channel-row]').forEach(function (row) {
      var name = row.dataset.channelRow;
      var item = state.channels.find(function (value) { return value.channel === name; });
      var connected = Boolean(item && item.connected);
      var coexistence = Boolean(item && item.connection_mode === 'coexistence');
      var statusText = row.querySelector('[data-channel-state]');
      var button = row.querySelector('[data-channel-primary-action]');
      var choices = row.querySelector('[data-whatsapp-modes]');
      var choiceButtons = row.querySelectorAll('[data-whatsapp-modes] [data-connection-mode]');
      row.dataset.state = connected ? 'connected' : 'pending';
      row.dataset.activeConnectionMode = coexistence ? 'coexistence' : (connected ? 'dedicated' : '');
      row.dataset.historyState = item && item.history_sync_status || '';
      statusText.textContent = connected
        ? ((item.display_name || item.display_phone_number || 'Cuenta conectada') + ' · ' + (name === 'whatsapp' ? (coexistence ? 'WhatsApp + SMYL' : 'Sólo SMYL') : 'Canal activo'))
        : (connectedToLana ? (name === 'whatsapp' ? 'Elige cómo conectar el número' : 'Listo para conectar') : 'Activa la mensajería para continuar');
      if (choices) choices.hidden = connected;
      choiceButtons.forEach(function (choice) { choice.disabled = connected || !connectedToLana || !owner; });

      // Los tres canales se desconectan uno por uno (solo el dueño). WhatsApp pide una confirmación explícita porque apaga mensajes,
      // recordatorios y respuestas del número. Desvincular el enlace completo de SMYL sigue en la tarjeta de la conexión.
      var canDisconnect = connected && owner;
      var canUnlink = false;
      var rowAction = canDisconnect ? 'disconnect' : canUnlink ? 'unlink' : 'connect';
      if (button) {
        button.hidden = name === 'whatsapp' && !connected;
        button.textContent = state.disconnectingChannel === name ? 'Desconectando…' : canDisconnect ? 'Desconectar' : canUnlink ? 'Desvincular' : connected ? 'Conectado' : 'Conectar';
        button.setAttribute('aria-label', button.textContent + ' ' + channelName(name));
        button.dataset.channelAction = rowAction;
        button.classList.toggle('connections-channel-disconnect', canDisconnect || canUnlink);
        button.disabled = state.disconnectingChannel === name || (connected ? !(canDisconnect || canUnlink) : (!connectedToLana || !owner));
      }
      renderChannelWorkspaceState(name, item, connected, connectedToLana);
    });
    renderAssistantControls();
  }

  async function loadChannels() {
    var generation = state.channelLoadGeneration + 1;
    state.channelLoadGeneration = generation;
    if (state.channelLoadController) state.channelLoadController.abort();
    var controller = new AbortController();
    state.channelLoadController = controller;
    showChannelRetry(false);
    if (!state.channels.length) document.querySelectorAll('[data-channel-state]').forEach(function (el) { el.innerHTML = '<span class="sk-sr">Consultando canales…</span><span class="sk sk-line w-60" aria-hidden="true"></span>'; });
    try {
      var data = await channelRequest('GET', null, { signal: controller.signal });
      if (generation !== state.channelLoadGeneration) return;
      renderChannels(data.channels || []);
    } catch (error) {
      if (generation !== state.channelLoadGeneration || error.cancelled) return;
      document.querySelectorAll('[data-channel-state]').forEach(function (el) { el.textContent = 'No se pudo consultar · reintenta'; });
      var count = document.querySelector('[data-channel-count]'); if (count) count.textContent = 'Cuentas pendientes de verificar';
      showChannelRetry(true);
      setMessage(error.message || 'No se pudo consultar el estado de los canales.', 'error');
    } finally {
      if (generation === state.channelLoadGeneration) state.channelLoadController = null;
    }
  }

  async function connectChannel(event) {
    var selected = event.currentTarget.dataset.connectChannel;
    var connectionMode = selected === 'whatsapp' && event.currentTarget.dataset.connectionMode === 'coexistence' ? 'coexistence' : 'dedicated';
    var button = event.currentTarget;
    var popup = window.open('', 'smyl-lana-' + selected + '-' + connectionMode, 'width=560,height=760');
    if (!popup) { setMessage('Permite las ventanas emergentes para conectar este canal.', 'error'); return; }
    /* Si ya había una ventana con ese nombre abierta en LANA o Meta, window.open la devuelve y su documento es de
       otro origen: leerlo lanza SecurityError. Solo se escribe el aviso cuando la ventana es nueva (about:blank). */
    try {
      popup.document.title = 'Preparando conexión…';
      popup.document.body.textContent = 'Preparando conexión segura con el canal…';
    } catch (crossOrigin) { try { popup.focus(); } catch (ignored) {} }
    button.disabled = true;
    setMessage(connectionMode === 'coexistence' ? 'Preparando tu número actual…' : 'Preparando la conexión de ' + selected + '…', '');
    try {
      var data = await channelRequest('POST', { action: 'setup', channel: selected, connection_mode: connectionMode });
      var setupOrigin = new URL(data.setup_url).origin;
      var finished = false;
      var onMessage = function (messageEvent) {
        if (messageEvent.source !== popup || messageEvent.origin !== setupOrigin || !messageEvent.data || messageEvent.data.type !== 'smyl-lana-channel' || messageEvent.data.channel !== selected) return;
        finished = true;
        window.removeEventListener('message', onMessage);
        if (messageEvent.data.ok) {
          setMessage(messageEvent.data.message || 'Canal conectado.', 'success');
          loadChannels();
        } else {
          setMessage(messageEvent.data.message || 'No se pudo conectar el canal.', 'error');
          loadChannels();
        }
      };
      window.addEventListener('message', onMessage);
      popup.location.replace(data.setup_url);
      var closeWatch = setInterval(function () {
        if (!popup.closed) return;
        clearInterval(closeWatch);
        setTimeout(function () {
          window.removeEventListener('message', onMessage);
          if (!finished) loadChannels();
        }, 600);
      }, 500);
    } catch (error) {
      popup.close();
      setMessage(error.message || 'No se pudo iniciar la conexión.', 'error');
      loadChannels();
    } finally {
      button.disabled = false;
    }
  }

  function channelName(channel) {
    return channel === 'instagram' ? 'Instagram' : channel === 'messenger' ? 'Messenger' : 'WhatsApp Business';
  }

  function openDisconnectDialog(channel) {
    var dialog = document.querySelector('[data-disconnect-dialog]');
    var item = state.channels.find(function (value) { return value.channel === channel; });
    if (!dialog || !item || !item.connected) return;
    dialog.dataset.channel = channel;
    dialog.querySelector('[data-disconnect-title]').textContent = '¿Desconectar ' + channelName(channel) + '?';
    dialog.querySelector('[data-disconnect-name]').textContent = channelName(channel);
    var disconnectIcon = dialog.querySelector('[data-disconnect-icon]');
    disconnectIcon.classList.add('connections-channel-icon--brand');
    disconnectIcon.innerHTML = '<img src="icons/brands/' + (channel === 'instagram' ? 'instagram' : channel === 'whatsapp' ? 'whatsapp' : 'messenger') + '.svg" alt="">';
    var ackWrap = dialog.querySelector('[data-disconnect-ack-wrap]'), ack = dialog.querySelector('[data-disconnect-ack]'), confirmButton = dialog.querySelector('[data-disconnect-confirm]'), copy = dialog.querySelector('[data-disconnect-copy]');
    var whatsapp = channel === 'whatsapp';
    if (copy) copy.textContent = whatsapp
      ? 'SMYL dejará de recibir y enviar mensajes por este número de WhatsApp: no habrá respuestas del asistente, confirmaciones ni recordatorios de citas por WhatsApp. SMYL no borra el historial de conversaciones y podrás volver a conectar este número u otro cuando quieras.'
      : 'El asistente dejará de recibir y enviar mensajes. El historial se conservará y podrás conectar otra cuenta después.';
    if (ackWrap) ackWrap.hidden = !whatsapp;
    if (ack) ack.checked = false;
    var ackText = dialog.querySelector('[data-disconnect-ack-text]'); if (ackText) ackText.textContent = 'Entiendo que mis pacientes no recibirán mensajes por WhatsApp hasta que vuelva a conectarlo.';
    if (confirmButton) confirmButton.disabled = whatsapp;
    if (ack && !ack.dataset.bound) { ack.dataset.bound = '1'; ack.addEventListener('change', function () { if (confirmButton && dialog.dataset.channel === 'whatsapp') confirmButton.disabled = !ack.checked; }); }
    dialog.querySelector('[data-disconnect-account]').textContent = item.display_name || 'Cuenta conectada';
    dialog.showModal();
  }

  async function confirmDisconnect() {
    var dialog = document.querySelector('[data-disconnect-dialog]');
    var channel = dialog && dialog.dataset.channel;
    if (!channel || state.disconnectingChannel) return;
    var ackBox = dialog.querySelector('[data-disconnect-ack]');
    if (channel === 'whatsapp' && !(ackBox && ackBox.checked)) return;
    state.disconnectingChannel = channel;
    dialog.close();
    renderChannels(state.channels);
    setMessage('Desconectando ' + channelName(channel) + ' de forma segura…', '');
    try {
      await channelRequest('POST', channel === 'whatsapp' ? { action: 'disconnect', channel: channel, confirm_whatsapp: true } : { action: 'disconnect', channel: channel });
      setMessage(channelName(channel) + ' quedó desconectado. ' + (channel === 'whatsapp' ? 'SMYL no borra el historial de conversaciones. Ya puedes volver a conectar este número u otro.' : 'El historial de conversaciones se conservó.'), 'success');
      await loadChannels();
    } catch (error) {
      setMessage(error.message || 'No se pudo desconectar el canal.', 'error');
    } finally {
      state.disconnectingChannel = '';
      renderChannels(state.channels);
    }
  }

  function channelAction(event) {
    if (event.currentTarget.dataset.channelAction === 'disconnect') {
      openDisconnectDialog(event.currentTarget.dataset.connectChannel);
      return;
    }
    if (event.currentTarget.dataset.channelAction === 'unlink') {
      openUnlinkDialog();
      return;
    }
    connectChannel(event);
  }

  function openUnlinkDialog() {
    var dialog = document.querySelector('[data-unlink-dialog]');
    var status = state.status;
    if (!dialog || !status || !status.can_manage || !(status.connected || status.estado === 'requiere_atencion')) return;
    dialog.querySelector('[data-unlink-code]').textContent = 'Código verificado · ' + (status.fingerprint || 'enlace protegido');
    var ack = dialog.querySelector('[data-unlink-ack]'), confirm = dialog.querySelector('[data-unlink-confirm]');
    ack.checked = false; confirm.disabled = true;
    ack.onchange = function () { confirm.disabled = !ack.checked; };
    unlinkReminderNote(dialog);
    dialog.showModal();
    // El foco empieza en el título (no en la casilla del final): en celular el diálogo abre arriba, no desplazado.
    var heading = dialog.querySelector('h2'); if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
    dialog.scrollTop = 0;
  }

  // Cuántos recordatorios ya están programados fuera de SMYL: se enviarán aunque se desvincule. Si no se puede contar, el aviso general queda.
  async function unlinkReminderNote(dialog) {
    var line = dialog.querySelector('[data-unlink-reminders]'); if (!line) return;
    line.textContent = 'Los recordatorios que ya estaban programados se enviarán igual, y SMYL ya no podrá cancelarlos.';
    try {
      var result = await window.sb.from('smyl_appointment_reminders').select('id', { count: 'exact', head: true })
        .eq('tenant_id', window.tenantId).eq('status', 'processing').not('provider_reference', 'is', null).gt('scheduled_for', new Date().toISOString());
      if (result.error || typeof result.count !== 'number') return;
      line.textContent = result.count === 0
        ? 'No hay recordatorios programados pendientes de enviar.'
        : result.count + (result.count === 1 ? ' recordatorio ya programado se enviará' : ' recordatorios ya programados se enviarán') + ' igual, y SMYL ya no podrá cancelarlos.';
    } catch (_) {}
  }

  async function confirmUnlink() {
    var dialog = document.querySelector('[data-unlink-dialog]');
    if (state.loading) return;
    var ack = dialog && dialog.querySelector('[data-unlink-ack]'); if (ack && !ack.checked) return;
    if (dialog && dialog.open) dialog.close();
    setBusy(true); setMessage('Desvinculando la mensajería de forma segura…', '');
    var done = 'Listo: SMYL ya no lee ni envía mensajes y el código de enlace se borró. Tus canales, las respuestas automáticas y los recordatorios ya programados siguen activos en tu plataforma de mensajería y en Meta; para volver a conectar necesitarás un código nuevo.';
    try {
      var result = await request('disconnect');
      renderStatus(result);
      var stays = result && result.report && result.report.lana_automatic_replies === 'not_stopped';
      setMessage(stays ? done : 'Listo: SMYL ya no lee ni envía mensajes y el código de enlace se borró.', 'success');
    } catch (error) {
      if (error.isTimeout) {
        var reconciled = await reconcileConnectionStatus();
        if (reconciled && !reconciled.connected && reconciled.estado === 'pendiente') {
          setMessage(done, 'success');
          return;
        }
      }
      setMessage(error.message || 'No se pudo desvincular la mensajería.', 'error');
    } finally {
      setBusy(false);
    }
  }

  function contextStatus(text, tone) {
    var el = document.querySelector('[data-lana-context-status]');
    if (!el) return;
    el.textContent = text || '';
    el.dataset.tone = tone || '';
    var outside = document.querySelector('[data-assistant-save-warning]');
    if (outside) {
      outside.textContent = tone === 'error' ? el.textContent : '';
      outside.hidden = !outside.textContent || !['test', 'materials'].includes(assistantSection());
    }
  }

  function rowId(prefix) {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return prefix + '-' + window.crypto.randomUUID();
    return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  function mutationKey() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (value) {
      var random = Math.random() * 16 | 0;
      return (value === 'x' ? random : (random & 3 | 8)).toString(16);
    });
  }

  function repeatInput(labelText, name, value, max, rows, placeholder) {
    var label = node('label', '', labelText);
    var control = rows ? document.createElement('textarea') : document.createElement('input');
    control.name = name; control.value = value || ''; control.maxLength = max;
    if (rows) control.rows = rows;
    if (placeholder) control.placeholder = placeholder;
    label.append(control);
    return label;
  }

  function repeatRow(type, item) {
    var row = node(type === 'faq' ? 'details' : 'div', 'connections-repeat-row');
    row.dataset.rowId = item.id || rowId(type);
    var fields = node('div', 'connections-repeat-fields');
    if (type === 'service') {
      fields.append(repeatInput('Servicio', 'service_name', item.name, 120, 0, 'Ej. Valoración estética'));
      fields.append(repeatInput('Descripción confirmada', 'service_description', item.description, 700, 2, 'Qué incluye y para quién suele ser útil, sin diagnosticar.'));
      fields.append(repeatInput('Información de precio', 'service_pricing', item.pricing_note, 350, 2, 'Ej. Desde $___ o requiere valoración. Solo datos confirmados.'));
    } else {
      fields.append(repeatInput('Pregunta', 'faq_question', item.question, 280, 0, '¿La valoración tiene costo?'));
      fields.append(repeatInput('Respuesta', 'faq_answer', item.answer, 900, 4, 'Escribe la respuesta que recibirá el paciente.'));
      var summary = node('summary'), question = node('strong'), answer = node('span');
      var questionField = fields.querySelector('input'), answerField = fields.querySelector('textarea');
      function updateSummary() {
        question.textContent = questionField.value.trim() || 'Nueva pregunta';
        answer.textContent = answerField.value.trim() || 'Falta escribir la respuesta';
      }
      fields.addEventListener('input', updateSummary);
      updateSummary();
      summary.append(question, answer); row.append(summary);
      row.open = !item.question || !item.answer;
    }
    var remove = node('button', 'connections-remove-row', 'Quitar');
    remove.type = 'button'; remove.setAttribute('aria-label', type === 'service' ? 'Quitar servicio' : 'Quitar pregunta frecuente');
    remove.addEventListener('click', function () {
      var target = type === 'faq' && ((row.nextElementSibling || row.previousElementSibling)?.querySelector('summary') || document.querySelector('[data-add-faq]'));
      row.remove(); markTrainingDirty();
      if (target) target.focus();
    });
    row.append(fields, remove);
    return row;
  }

  function renderRepeatRows(selector, type, items) {
    var list = document.querySelector(selector);
    if (!list) return;
    list.innerHTML = '';
    (Array.isArray(items) ? items : []).forEach(function (item) { list.append(repeatRow(type, item)); });
  }

  function trainingStatusLabel() {
    if (state.dirty) return 'Cambios sin guardar';
    if (!state.draftRevision) return 'Borrador nuevo';
    if (state.publishedVersion && state.published && JSON.stringify(state.training) === JSON.stringify(state.published)) return 'Publicado';
    if (!state.draftRevision && state.published) return 'Contexto anterior';
    return 'Borrador guardado';
  }

  // Sucursales en el entrenamiento: texto con direcciones y horarios, y la instrucción de preguntar la sede.
  var ASK_BRANCH_LINE = 'Si la clínica tiene más de una sucursal y el paciente aún no dijo en cuál quiere atenderse, pregúntaselo en una frase corta, con los nombres exactos de las sucursales, antes de hablar de horarios o de agendar.';
  var DAY_SHORT = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  function hourLabel(value) { var m = /^(\d{1,2}):(\d{2})/.exec(String(value || '')); return m ? Number(m[1]) + ':' + m[2] : ''; }
  function hoursSummary(rows) {
    var byDay = {};
    (rows || []).forEach(function (row) { (byDay[row.weekday] = byDay[row.weekday] || []).push(hourLabel(row.starts_at) + '–' + hourLabel(row.ends_at)); });
    var order = [1, 2, 3, 4, 5, 6, 0], groups = [];
    order.forEach(function (day) {
      if (!byDay[day]) return;
      var label = byDay[day].join(' y '), last = groups[groups.length - 1];
      if (last && last.label === label && last.next === order.indexOf(day)) { last.end = day; last.next = order.indexOf(day) + 1; }
      else groups.push({ start: day, end: day, label: label, next: order.indexOf(day) + 1 });
    });
    return groups.map(function (g) { return (g.start === g.end ? DAY_SHORT[g.start] : DAY_SHORT[g.start] + '–' + DAY_SHORT[g.end]) + ' ' + g.label; }).join('; ');
  }
  // team = [{ branch_id, name, specialty }]: dentistas de cada sucursal (opcional; sin él, el texto es el de siempre).
  function branchesDescription(branches, hours, team) {
    function build(level) {
      return (branches || []).map(function (branch) {
        var address = [branch.address_line, branch.city, branch.state].filter(Boolean).join(', ');
        var schedule = hoursSummary((hours || []).filter(function (row) { return row.branch_id === branch.id; }));
        var people = level > 1 ? [] : (team || []).filter(function (row) { return row.branch_id === branch.id; }).map(function (row) {
          return level === 0 && row.specialty ? row.name + ' (' + row.specialty + ')' : row.name;
        });
        var dentists = people.length ? 'Dentistas: ' + people.slice(0, 8).join(', ') + (people.length > 8 ? ' y ' + (people.length - 8) + ' más' : '') : '';
        return [branch.name, address, branch.phone ? 'Tel. ' + branch.phone : '', schedule ? 'Horario: ' + schedule : '', dentists].filter(Boolean).join(' · ');
      }).join('\n');
    }
    // Si no cabe en el campo, se quitan primero las especialidades y luego los dentistas, nunca direcciones u horarios.
    var text = build(0);
    if (text.length > 2400) text = build(1);
    if (text.length > 2400) text = build(2);
    return text.slice(0, 2400);
  }
  // ¿Lo que dice el campo coincide con las sucursales de Mi clínica ahora mismo?
  function branchesSyncState(current, fresh) {
    var norm = function (value) { return String(value || '').replace(/\s+/g, ' ').trim(); };
    if (!norm(fresh)) return 'none';
    if (!norm(current)) return 'empty';
    return norm(current) === norm(fresh) ? 'ok' : 'stale';
  }
  function setAskBranchLine(text, on) {
    var lines = String(text || '').split('\n').filter(function (line) { return line.trim() !== ASK_BRANCH_LINE; });
    if (on) lines.push(ASK_BRANCH_LINE);
    return lines.join('\n').trim().slice(0, 1600);
  }
  // Traer servicios, ubicación y horarios desde Mi clínica (todo es texto editable; nada se publica solo).
  function escapeHtml(value) { return String(value).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function moneyLabel(value) {
    var n = Number(value);
    if (value === null || value === undefined || value === '' || !isFinite(n)) return '';
    return '$' + n.toLocaleString('es-MX', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
  }
  var SERVICE_IMPORT_LIMIT = 30;
  // services: smyl_services activos; prices: smyl_service_branch_prices; existing: filas ya escritas en el formulario.
  function importServiceRows(services, prices, branches, existing, makeId) {
    var names = {}, branchName = {}, rows = [], skipped = 0, over = 0;
    (existing || []).forEach(function (row) { names[String(row.name || '').trim().toLowerCase()] = true; });
    (branches || []).forEach(function (b) { branchName[b.id] = b.name; });
    var room = Math.max(0, SERVICE_IMPORT_LIMIT - (existing || []).length);
    (services || []).forEach(function (service) {
      var name = String(service.name || '').trim().slice(0, 120), key = name.toLowerCase();
      if (!name) return;
      if (names[key]) { skipped += 1; return; }
      if (rows.length >= room) { over += 1; return; }
      names[key] = true;
      var parts = [];
      if (service.category && service.category !== 'general') parts.push(String(service.category).charAt(0).toUpperCase() + String(service.category).slice(1) + '.');
      if (service.duration_minutes) parts.push('Duración aproximada: ' + service.duration_minutes + ' min.');
      var perBranch = (prices || []).filter(function (row) { return row.service_id === service.id && branchName[row.branch_id] && moneyLabel(row.price); })
        .map(function (row) { return branchName[row.branch_id] + ' ' + moneyLabel(row.price); });
      var base = moneyLabel(service.reference_price), note;
      if (perBranch.length) note = (base ? 'Precio de referencia ' + base + '. ' : '') + 'Por sucursal: ' + perBranch.join('; ') + '. Sujeto a valoración.';
      else if (base) note = 'Desde ' + base + ' (precio de referencia). Sujeto a valoración.';
      else note = 'Requiere valoración.';
      rows.push({ id: makeId ? makeId(service) : 'service-' + rows.length, name: name, description: parts.join(' ').slice(0, 700), pricing_note: note.slice(0, 350) });
    });
    return { rows: rows, skipped: skipped, over: over };
  }
  function clinicLocationHours(branches, hours) {
    var list = branches || [];
    if (!list.length) return { location: '', hours: '' };
    var addr = function (b) { return [b.address_line, b.city, b.state].filter(Boolean).join(', '); };
    var sched = function (b) { return hoursSummary((hours || []).filter(function (row) { return row.branch_id === b.id; })); };
    if (list.length === 1) return { location: addr(list[0]), hours: sched(list[0]) };
    return {
      location: list.map(function (b) { return b.name + (addr(b) ? ': ' + addr(b) : ''); }).join(' · '),
      hours: list.map(function (b) { var h = sched(b); return h ? b.name + ': ' + h : ''; }).filter(Boolean).join(' · ')
    };
  }
  // ── Sucursales, ubicación, horarios y servicios: SIEMPRE salen de Mi clínica y de Servicios y plantillas. ──
  // No se escriben aquí: los campos ocultos del formulario solo cargan el documento que se guarda y se publica.
  // El asistente usa la versión publicada, así que lo nuevo le llega al publicar (el paso final avisa qué cambió).
  var AUTO_FACTS_TTL_MS = 60000;
  async function fetchClinicServices() {
    var tenant = window.tenantId;
    var res = await window.sb.from('smyl_services').select('id,name,category,duration_minutes,reference_price').eq('tenant_id', tenant).eq('active', true).order('name');
    if (res && res.error) throw res.error;
    var prices = [];
    try { var pr = await window.sb.from('smyl_service_branch_prices').select('service_id,branch_id,price').eq('tenant_id', tenant); prices = pr && pr.data || []; } catch (_) { prices = []; }
    return { services: res && res.data || [], prices: prices };
  }
  function composeAutoFacts(branches, hours, team, services, prices) {
    var place = clinicLocationHours(branches, hours);
    var made = importServiceRows(services, prices, branches, [], function (service) { return 'service-' + String(service.id).replace(/-/g, '').slice(0, 20); });
    return { branches: branchesDescription(branches, hours, team), location: place.location.slice(0, 500), hours: place.hours.slice(0, 500), services: made.rows, over: made.over };
  }
  function autoSnapshot(rows) { return JSON.stringify((rows || []).map(function (row) { return [row.id, row.name, row.description, row.pricing_note]; })); }
  function applyAutoFacts(facts) {
    var form = document.querySelector('[data-lana-training-form]');
    if (!form || !facts) return;
    var changed = false;
    [['branches', facts.branches], ['location', facts.location], ['hours', facts.hours]].forEach(function (pair) {
      var field = form.elements[pair[0]]; if (!field) return;
      var next = String(pair[1] || '');
      if (field.value !== next) { field.value = next; changed = true; }
    });
    if (autoSnapshot(collectRepeatRows('[data-service-list]', 'service')) !== autoSnapshot(facts.services)) { renderRepeatRows('[data-service-list]', 'service', facts.services); changed = true; }
    if (changed && canAutosaveTraining()) {
      state.dirty = true; state.editSeq = (state.editSeq || 0) + 1; state.validation = null; renderValidation(null);
      scheduleTrainingAutosave(); renderTrainingMeta();
      contextStatus('Se actualizaron sucursales o servicios desde Mi clínica. El borrador se guarda solo; publica para que el asistente los use.', '');
    }
    renderAutoCards(); updateTrainingSteps();
  }
  async function refreshAutoFacts(force) {
    var scope = trainingScope();
    if (!window.sb || !window.tenantId) return null;
    if (!force && state.autoFacts && Date.now() - state.autoFacts.at < AUTO_FACTS_TTL_MS) return state.autoFacts;
    if (state.autoFactsLoading) return state.autoFactsLoading;
    state.autoFactsLoading = (async function () {
      try {
        await loadClinicBranches();
        assertTrainingScope(scope);
        if (!state.clinicLoadOk) throw new Error('clinic');
        var data = await fetchClinicServices();
        assertTrainingScope(scope);
        var facts = composeAutoFacts(state.clinicBranches || [], state.clinicHours || [], state.clinicTeam || [], data.services, data.prices);
        facts.at = Date.now(); state.autoFacts = facts; state.autoFactsError = false;
        applyAutoFacts(facts);
        return facts;
      } catch (_) {
        if (scope !== trainingScope()) return null;
        // Si Mi clínica no responde se conserva lo que ya tenía el borrador: nunca se borra por un fallo de red.
        state.autoFactsError = true; renderAutoCards(); return state.autoFacts || null;
      } finally { if (scope === trainingScope()) state.autoFactsLoading = null; }
    })();
    return state.autoFactsLoading;
  }
  function goEdit(route) { if (typeof window.ir === 'function') window.ir(route); }
  function autoHead(title, route, label) {
    var head = node('div', 'connections-auto-head'), copy = node('div');
    copy.append(node('strong', '', title), node('small', '', 'Se toma de ' + (route === 'clinica' ? 'Mi clínica' : 'Servicios y plantillas') + '. No hay que escribirlo aquí.'));
    var edit = node('button', 'btn btn-secondary', label); edit.type = 'button'; edit.addEventListener('click', function () { goEdit(route); });
    head.append(copy, edit); return head;
  }
  // ¿Qué cambió en sucursales o servicios desde la última versión publicada? Se avisa con un botón para ir a publicar.
  function autoDriftNote(facts, scope) {
    if (!facts) return '';
    var published = state.published;
    if (!published) return 'Todavía no publicas una versión: esto se incluirá cuando publiques.';
    if (scope === 'branches') {
      var moved = diffGet(published, 'operations.branches') !== String(facts.branches || '').trim() || diffGet(published, 'clinic.location') !== String(facts.location || '').trim() || diffGet(published, 'clinic.hours') !== String(facts.hours || '').trim();
      return moved ? 'Tus sucursales u horarios cambiaron desde la última publicación.' : '';
    }
    var change = diffList(published.services, facts.services, 'name', ['description', 'pricing_note']);
    return change.added.length || change.edited.length || change.removed.length ? 'Tus servicios o precios cambiaron desde la última publicación.' : '';
  }
  function appendCatalog(host, list, limit, unit) {
    var count = list.children.length;
    host.append(list);
    if (count <= limit) return;
    var more = node('button', 'assistant-catalog-toggle'); more.type = 'button';
    list.id = host.hasAttribute('data-auto-services') ? 'assistant-services-list' : 'assistant-branches-list';
    more.setAttribute('aria-controls', list.id);
    function expand(show) {
      more.setAttribute('aria-expanded', String(show));
      more.textContent = show ? 'Mostrar menos' : 'Ver ' + unit + ' (' + count + ')';
      Array.from(list.children).forEach(function (item, i) { item.hidden = !show && i >= limit; });
    }
    more.addEventListener('click', function () { expand(more.getAttribute('aria-expanded') !== 'true'); });
    expand(false); host.append(more);
  }
  function renderAutoCards() {
    var facts = state.autoFacts, form = document.querySelector('[data-lana-training-form]');
    var hostB = document.querySelector('[data-auto-branches]'), hostS = document.querySelector('[data-auto-services]'), hostL = document.querySelector('[data-auto-location]');
    function driftRow(scope) {
      var drift = autoDriftNote(facts, scope);
      if (!drift) return null;
      var row = node('div', 'connections-auto-drift'); row.setAttribute('role', 'status');
      row.append(node('span', '', drift));
      if (state.published) { var go = node('button', 'btn btn-primary', 'Ir a publicar'); go.type = 'button'; go.addEventListener('click', function () { goTrainingStep(6); }); row.append(go); }
      return row;
    }
    if (hostB) {
      hostB.innerHTML = ''; hostB.append(autoHead('Sucursales y horarios', 'clinica', 'Editar en Mi clínica'));
      var lines = String(facts && facts.branches || form && form.elements.branches && form.elements.branches.value || '').split('\n').filter(Boolean);
      if (!lines.length) hostB.append(node('p', 'connections-auto-empty', state.autoFactsError ? 'No se pudo consultar Mi clínica. Se conserva lo último guardado.' : 'Todavía no hay sucursales activas en Mi clínica. Sin ellas, el asistente no podrá dar direcciones ni horarios.'));
      else { var list = node('ul', 'connections-auto-list'); lines.forEach(function (line) { var parts = line.split(' · '); var item = node('li'); item.append(node('b', '', parts.shift()), node('span', '', parts.join(' · '))); list.append(item); }); appendCatalog(hostB, list, 2, 'todas las sucursales'); }
      var noteB = driftRow('branches'); if (noteB) hostB.append(noteB);
    }
    if (hostS) {
      hostS.innerHTML = ''; hostS.append(autoHead('Servicios y precios', 'precios', 'Editar servicios y tarifas'));
      var rows = facts ? facts.services : collectRepeatRows('[data-service-list]', 'service');
      if (!rows.length) hostS.append(node('p', 'connections-auto-empty', state.autoFactsError ? 'No se pudo consultar Servicios y plantillas. Se conserva lo último guardado.' : 'Todavía no hay servicios activos. El asistente no podrá hablar de tratamientos ni precios hasta que los agregues.'));
      else {
        var servicesList = node('ul', 'connections-auto-list');
        rows.forEach(function (row) { var item = node('li'); item.append(node('b', '', row.name), node('span', '', [row.description, row.pricing_note].filter(Boolean).join(' '))); servicesList.append(item); });
        appendCatalog(hostS, servicesList, 3, 'todos los servicios');
        if (facts && facts.over) hostS.append(node('p', 'connections-auto-empty', 'Hay ' + facts.over + ' servicio' + (facts.over === 1 ? '' : 's') + ' más que no caben (máximo ' + SERVICE_IMPORT_LIMIT + ').'));
      }
      hostS.append(node('p', 'connections-fieldset-help', 'Si un servicio no tiene precio, el asistente dice que requiere valoración. Para que mencione un servicio, debe estar activo en Servicios y plantillas.'));
      var noteS = driftRow('services'); if (noteS) hostS.append(noteS);
    }
    if (hostL) hostL.textContent = 'Ubicación y horarios: ' + (facts && (facts.location || facts.hours) ? 'se toman de tus sucursales en Mi clínica.' : 'agrega una sucursal en Mi clínica y se llenan solos.');
  }

  // Qué cambió desde la última versión publicada.
  var DIFF_FIELDS = [
    ['Identidad', 'Nombre', 'assistant.name'], ['Identidad', 'Tono', 'assistant.tone'], ['Identidad', 'Mensaje de bienvenida', 'assistant.welcome_message'],
    ['Tu clínica', 'Descripción', 'clinic.description'], ['Tu clínica', 'Especialidades', 'clinic.specialties'], ['Tu clínica', 'Ubicación', 'clinic.location'], ['Tu clínica', 'Horarios', 'clinic.hours'],
    ['Tu clínica', 'Canales de contacto', 'clinic.contact_channels'], ['Tu clínica', 'Acceso', 'clinic.access_info'], ['Tu clínica', 'Menores de edad', 'clinic.minor_policy'], ['Tu clínica', 'Idiomas', 'clinic.languages'],
    ['Sedes', 'Sucursales', 'operations.branches'], ['Sedes', 'Reglas de agenda', 'operations.scheduling_rules'], ['Sedes', 'Promociones', 'operations.approved_promotions'],
    ['Reglas de atención', 'Objetivo', 'attention.objective'], ['Reglas de atención', 'Política de citas', 'attention.appointment_policy'], ['Reglas de atención', 'Precios', 'attention.pricing_policy'],
    ['Reglas de atención', 'Datos que solicita', 'attention.intake_questions'], ['Reglas de atención', 'Pase a una persona', 'attention.handoff_rules'], ['Reglas de atención', 'Cancelación', 'attention.cancellation_policy'], ['Reglas de atención', 'Pagos', 'attention.payment_policy'],
    ['Reglas de atención', 'Facturación', 'attention.invoice_policy'], ['Reglas de atención', 'Seguros', 'attention.insurance_policy'], ['Reglas de atención', 'Seguimientos', 'attention.followup_policy'], ['Reglas de atención', 'Urgencias', 'attention.emergency_policy'],
    ['Reglas de atención', 'Memoria permitida', 'operations.allowed_memory'], ['Reglas de atención', 'Memoria prohibida', 'operations.prohibited_memory'], ['Reglas de atención', 'Nivel de autonomía', 'autonomy_level']
  ];
  function diffGet(obj, path) {
    var value = obj;
    String(path).split('.').forEach(function (part) { value = value && typeof value === 'object' ? value[part] : undefined; });
    return value === undefined || value === null ? '' : String(value).trim();
  }
  function diffList(before, after, keyField, fields) {
    var norm = function (item) { return String(item && item[keyField] || '').trim().toLowerCase(); };
    var old = {}, now = {}, out = { added: [], removed: [], edited: [] };
    (before || []).forEach(function (item) { if (norm(item)) old[norm(item)] = item; });
    (after || []).forEach(function (item) { if (norm(item)) now[norm(item)] = item; });
    Object.keys(now).forEach(function (key) {
      if (!old[key]) out.added.push(String(now[key][keyField]).trim());
      else if (fields.some(function (field) { return String(old[key][field] || '').trim() !== String(now[key][field] || '').trim(); })) out.edited.push(String(now[key][keyField]).trim());
    });
    Object.keys(old).forEach(function (key) { if (!now[key]) out.removed.push(String(old[key][keyField]).trim()); });
    return out;
  }
  // Devuelve [{ section, items: [texto] }]; published null = aún no hay versión publicada.
  function diffTraining(published, current) {
    if (!published) return null;
    var groups = {}, order = [];
    var add = function (section, text) { if (!groups[section]) { groups[section] = []; order.push(section); } groups[section].push(text); };
    DIFF_FIELDS.forEach(function (def) {
      var a = diffGet(published, def[2]), b = diffGet(current, def[2]);
      if (a === b) return;
      add(def[0], def[1] + (!a ? ': nuevo' : (!b ? ': se quitó' : ': cambió')));
    });
    var listText = function (label, change) {
      var bits = [];
      if (change.added.length) bits.push('+ ' + change.added.join(', '));
      if (change.edited.length) bits.push('editado: ' + change.edited.join(', '));
      if (change.removed.length) bits.push('quitado: ' + change.removed.join(', '));
      return bits.length ? label + ' (' + bits.join(' · ') + ')' : '';
    };
    var svc = listText('Servicios', diffList(published.services, current.services, 'name', ['description', 'pricing_note']));
    if (svc) add('Sedes', svc);
    var faq = listText('Preguntas', diffList(published.faq, current.faq, 'question', ['answer']));
    if (faq) add('Preguntas frecuentes', faq);
    return order.map(function (section) { return { section: section, items: groups[section] }; });
  }

  // «Listo para atender pacientes»: lo que falta, además del texto del entrenamiento.
  function readinessItems(ctx) {
    return [
      { key: 'messaging', label: 'Mensajería activa', done: Boolean(ctx.connected), hint: 'Activa la mensajería en la parte de arriba de esta página.' },
      { key: 'channel', label: 'Al menos un canal conectado', done: ctx.channels > 0, hint: 'Conecta WhatsApp, Messenger o Instagram en Canales.' },
      { key: 'branches', label: 'Sucursales cargadas en Mi clínica', done: ctx.branches > 0, hint: 'Agrega tu sucursal en Mi clínica para que el asistente conozca dirección y horarios.' },
      { key: 'tested', label: 'Borrador probado en el chat', done: ctx.previewTurns > 0, hint: 'Elige Borrador actual en Probar en chat y espera la respuesta.' },
      { key: 'published', label: 'Entrenamiento publicado y al día', done: Boolean(ctx.published) && ctx.changes === 0, hint: ctx.published ? 'Hay cambios sin publicar.' : 'Publica el entrenamiento para que el asistente lo use.' }
    ];
  }

  async function loadClinicBranches() {
    var scope = trainingScope();
    state.clinicLoadOk = false;
    try {
      var tenant = window.tenantId;
      var branches = await window.sb.from('smyl_branches').select('id,name,address_line,city,state,phone,is_default').eq('tenant_id', tenant).eq('active', true).order('is_default', { ascending: false }).order('name');
      var hours = await window.sb.from('smyl_clinic_hours').select('branch_id,weekday,starts_at,ends_at,active').eq('tenant_id', tenant).eq('active', true);
      assertTrainingScope(scope);
      if ((branches && branches.error) || (hours && hours.error)) throw new Error('clinic');
      state.clinicBranches = branches && branches.data || [];
      state.clinicHours = hours && hours.data || [];
      state.clinicLoadOk = true;
      state.clinicTeam = [];
      try {
        var links = await window.sb.from('smyl_professional_branches').select('professional_id,branch_id').eq('tenant_id', tenant);
        var pros = await window.sb.from('smyl_professionals').select('id,display_name,specialty').eq('tenant_id', tenant).eq('active', true).order('display_name');
        assertTrainingScope(scope);
        var byId = {}; ((pros && pros.data) || []).forEach(function (row) { byId[row.id] = row; });
        state.clinicTeam = ((links && links.data) || []).filter(function (row) { return byId[row.professional_id]; }).map(function (row) {
          return { branch_id: row.branch_id, name: byId[row.professional_id].display_name, specialty: byId[row.professional_id].specialty || '' };
        }).sort(function (a, b) { return a.name < b.name ? -1 : 1; });
      } catch (_) { if (scope !== trainingScope()) return; state.clinicTeam = []; }
    } catch (_) { if (scope !== trainingScope()) return; state.clinicBranches = state.clinicBranches || []; state.clinicHours = state.clinicHours || []; state.clinicTeam = state.clinicTeam || []; state.clinicLoadOk = false; }
    syncBranchTools();
    if (state.trainStep === 6) updateTrainingSteps();
  }
  function syncBranchTools() {
    var tools = document.querySelector('[data-branch-tools]'), form = document.querySelector('[data-lana-training-form]');
    if (!tools || !form) return;
    tools.hidden = !(state.clinicBranches && state.clinicBranches.length > 1);
    var check = tools.querySelector('[data-ask-branch]');
    if (check && form.elements.intake_questions) check.checked = String(form.elements.intake_questions.value || '').indexOf(ASK_BRANCH_LINE) !== -1;
  }
  function bindBranchTools(root) {
    root.addEventListener('change', function (event) {
      var check = event.target.closest && event.target.closest('[data-ask-branch]');
      if (!check) return;
      var form = document.querySelector('[data-lana-training-form]'), field = form && form.elements.intake_questions;
      if (!field) return;
      field.value = setAskBranchLine(field.value, check.checked);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  // Ejemplos: texto de una clínica dental típica para cada campo difícil. Lo que va entre [corchetes] hay que completarlo con datos reales.
  var TRAIN_EXAMPLES = {
    welcome_message: 'Hola, soy el asistente virtual de [nombre de la clínica]. Puedo resolver dudas sobre servicios, horarios y ubicación, y ayudarte a dar el siguiente paso con nuestro equipo. ¿En qué te ayudo?',
    clinic_description: 'Somos una clínica dental en [ciudad] enfocada en [odontología general, ortodoncia y estética dental]. Nos distinguimos por explicar cada tratamiento con claridad, cuidar la comodidad del paciente y dar seguimiento después de cada visita.',
    specialties: 'Odontología general, limpieza dental, resinas, endodoncia, ortodoncia y estética dental. [Quita o agrega según lo que realmente ofrezcas].',
    access_info: 'La clínica está en [calle y número, colonia]. Hay estacionamiento [en la calle / propio / cercano]. El acceso es [a nivel de calle / por elevador] y [sí / no] contamos con acceso para silla de ruedas.',
    minor_policy: 'Los menores de edad deben venir acompañados por su madre, padre o tutor, quien firma el consentimiento. Para agendar una cita de un menor, pedimos el nombre del tutor y un teléfono de contacto.',
    scheduling_rules: 'Las citas se agendan con [24 horas] de anticipación. La valoración inicial dura aproximadamente [30 minutos]. Confirmamos la cita por mensaje el día anterior. Para mover una cita, avisar con al menos [12 horas].',
    approved_promotions: '[Describe solo promociones vigentes, por ejemplo: «Limpieza dental con valoración sin costo en [mes]. Vigente hasta el [fecha]»]. Si no hay promociones, deja este campo vacío.',
    attention_objective: 'Resolver dudas básicas del paciente, orientarlo sobre servicios y horarios, y ayudarlo a agendar una valoración. Cuando el caso requiera criterio clínico, pasarlo con el equipo.',
    appointment_policy: 'Para agendar pide nombre completo, teléfono, servicio de interés y horario preferido, una o dos preguntas por mensaje. No confirmes la cita por tu cuenta: ofrece los horarios disponibles y pasa los datos al equipo para confirmarla.',
    cancellation_policy: 'Pedimos avisar con al menos [12 horas] de anticipación para cancelar o mover una cita. Si no se avisa y el paciente no asiste, el equipo revisa cada caso; no prometas cobros ni exenciones.',
    pricing_policy: 'Solo comparte los precios que aparecen en la lista de servicios y aclara que son de referencia. El costo final lo define el profesional después de valorar al paciente. Nunca inventes ni redondees importes.',
    payment_policy: 'Aceptamos [efectivo, transferencia y tarjeta]. Algunos tratamientos pueden pagarse en [parcialidades]; el equipo confirma las condiciones. No pidas datos bancarios por este chat.',
    invoice_policy: 'La factura se solicita al equipo dentro del mes de la consulta, con [constancia de situación fiscal y uso de CFDI]. Nunca pidas contraseñas ni documentos completos por este chat.',
    insurance_policy: '[Indica si trabajas con seguros o reembolsos]. Si el paciente pregunta por su seguro, explica que el equipo revisa la cobertura y que no puedes asegurar reembolsos.',
    followup_policy: 'Después de un tratamiento podemos escribir al paciente para preguntar cómo se siente y recordarle su siguiente cita. Respeta si pide no recibir mensajes.',
    intake_questions: 'Nombre completo, tratamiento de interés, horario preferido y sucursal. Una o dos preguntas por mensaje; no pidas historial clínico detallado por chat.',
    emergency_policy: 'Si el paciente describe dolor intenso, inflamación en cara o cuello, sangrado abundante, fiebre o dificultad para respirar, indícale que llame de inmediato a la clínica al [teléfono] o acuda a urgencias, y avisa al equipo. No des diagnósticos ni recetes medicamentos.',
    handoff_rules: 'Pasa la conversación a una persona cuando el paciente lo pida, cuando hable de síntomas o dolor, cuando haya una queja, cuando pregunte por cobros o facturas específicas, o cuando no tengas la información confirmada.',
    human_response_policy: 'Nuestro equipo responde de [lunes a viernes de 9:00 a 18:00]. Fuera de ese horario, el asistente avisa que el mensaje quedó registrado y que lo atenderán a la brevedad.',
    allowed_memory: 'Nombre del paciente, servicio de interés, sucursal elegida y horario preferido, para no volver a preguntarlos en la conversación.',
    prohibited_memory: 'Datos de salud, diagnósticos, medicamentos, datos bancarios, contraseñas y documentos de identidad.'
  };
  var TRAIN_FAQ_EXAMPLES = [
    { q: '¿Cuáles son sus horarios?', a: 'Atendemos [días] de [hora] a [hora]. Si necesitas otro horario, el equipo te ayuda a revisar opciones.' },
    { q: '¿Cuánto cuesta una valoración?', a: 'La valoración inicial cuesta [monto]. En ella el profesional revisa tu caso y te explica el plan y su costo.' },
    { q: '¿Dónde están ubicados?', a: 'Estamos en [dirección]. [Indica referencias y estacionamiento].' },
    { q: '¿Qué formas de pago aceptan?', a: 'Aceptamos [efectivo, transferencia y tarjeta]. El equipo te confirma si el tratamiento permite pagos parciales.' },
    { q: '¿Puedo llevar a mi hijo o hija?', a: 'Sí, atendemos niños y niñas. Deben venir acompañados por su madre, padre o tutor.' }
  ];
  function hasPlaceholders(value) { return /\[[^\]]{2,}\]/.test(String(value || '')); }
  function trainingPlaceholders(form) {
    var found = [];
    Object.keys(TRAIN_EXAMPLES).concat(['clinic_description', 'specialties']).forEach(function (name) { if (form.elements[name] && hasPlaceholders(form.elements[name].value) && found.indexOf(name) === -1) found.push(name); });
    form.querySelectorAll('.connections-repeat-row textarea, .connections-repeat-row input').forEach(function (control) { if (hasPlaceholders(control.value) && found.indexOf('rows') === -1) found.push('rows'); });
    return found;
  }

  function initAssistantFaqFilter(page) {
    var fieldset = page.querySelector('.assistant-faq');
    var list = fieldset && fieldset.querySelector('[data-faq-list]');
    if (!list || fieldset.dataset.faqFilterReady) return;
    fieldset.dataset.faqFilterReady = 'true';
    function normalized(value) {
      return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es').trim();
    }
    function rows() {
      return Array.prototype.filter.call(list.children, function (row) {
        return row.classList.contains('connections-repeat-row');
      });
    }
    var filter = node('div', 'assistant-faq-filter');
    filter.dataset.faqFilter = 'true';
    var label = node('label', 'assistant-faq-filter-label');
    label.append(node('span', '', 'Buscar preguntas'));
    var search = node('input');
    search.type = 'search'; search.placeholder = 'Busca en preguntas y respuestas';
    search.autocomplete = 'off'; search.maxLength = 280;
    search.dataset.faqSearch = 'true';
    // No name: the search is a view preference, never training content.
    label.append(search);
    var clear = node('button', 'btn btn-secondary', 'Limpiar');
    clear.type = 'button'; clear.dataset.faqSearchClear = 'true';
    clear.setAttribute('aria-label', 'Limpiar búsqueda de preguntas');
    var status = node('p', 'assistant-faq-filter-status');
    status.dataset.faqSearchStatus = 'true';
    status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    filter.append(label, clear, status); list.before(filter);

    function apply() {
      var items = rows(), enabled = items.length >= 6;
      filter.hidden = !enabled;
      if (!enabled) search.value = '';
      var query = normalized(search.value), count = 0;
      items.forEach(function (row) {
        var matches = !query || ['faq_question', 'faq_answer'].some(function (name) {
          var input = row.querySelector('[name="' + name + '"]');
          return normalized(input && input.value).indexOf(query) !== -1;
        });
        // Hide existing rows only: their values, ids, open state and listeners survive.
        row.hidden = !matches;
        if (matches) count++;
      });
      clear.hidden = !search.value;
      status.textContent = !enabled ? '' : query
        ? count ? count + ' de ' + items.length + ' preguntas' : 'No encontramos preguntas con esa búsqueda.'
        : items.length + ' preguntas';
    }
    function reset() { search.value = ''; apply(); }
    search.addEventListener('input', function (event) {
      // The training form delegates input events to its dirty/autosave handler.
      event.stopPropagation(); apply();
    });
    search.addEventListener('change', function (event) { event.stopPropagation(); });
    search.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); reset(); }
    });
    clear.addEventListener('click', function () { reset(); search.focus(); });
    fieldset.addEventListener('click', function (event) {
      if (event.target.closest && event.target.closest('[data-add-faq],[data-faq-examples]')) reset();
    }, true);
    new MutationObserver(function (changes) {
      var added = changes.some(function (change) {
        return Array.prototype.some.call(change.addedNodes, function (row) {
          return row.nodeType === 1 && row.classList.contains('connections-repeat-row');
        });
      });
      if (added) reset(); else apply();
    }).observe(list, { childList: true });
    apply();
  }

  function initTrainingExamples(root) {
    var form = root.querySelector('[data-lana-training-form]');
    if (!form || form.dataset.examplesReady) return;
    form.dataset.examplesReady = 'true';
    Object.keys(TRAIN_EXAMPLES).forEach(function (name) {
      var field = form.elements[name], label = field && field.closest('label');
      if (!label) return;
      var wrap = node('div', 'connections-example-wrap'); wrap.dataset.exampleFor = name;
      var open = node('button', 'connections-example-link', 'Ver ejemplo'); open.type = 'button'; open.dataset.exampleOpen = name;
      var box = node('div', 'connections-example-box'); box.hidden = true;
      var text = node('p', '', TRAIN_EXAMPLES[name]);
      var use = node('button', 'btn btn-secondary', 'Usar este ejemplo'); use.type = 'button'; use.dataset.exampleUse = name;
      var close = node('button', 'connections-example-link', 'Cerrar'); close.type = 'button'; close.dataset.exampleClose = name;
      var note = node('small', '', hasPlaceholders(TRAIN_EXAMPLES[name]) ? 'Reemplaza lo que está entre [corchetes] con los datos reales de tu clínica antes de publicar.' : 'Es una guía: edítalo para que suene a tu clínica.');
      box.append(text, note, node('div', 'connections-example-actions')); box.lastChild.append(use, close);
      var caption = node('span', 'assistant-field-caption', label.firstChild.textContent);
      label.firstChild.replaceWith(caption);
      box.id = 'assistant-example-' + name;
      open.setAttribute('aria-controls', box.id); open.setAttribute('aria-expanded', 'false');
      open.setAttribute('aria-label', 'Ver ejemplo de ' + caption.textContent.toLowerCase());
      label.before(wrap); wrap.append(label, open, box);
    });
    var faqAdd = form.querySelector('[data-add-faq]');
    if (faqAdd) {
      var faqExamples = node('button', 'connections-example-link', 'Agregar preguntas de ejemplo'); faqExamples.type = 'button'; faqExamples.dataset.faqExamples = 'true';
      form.querySelector('.assistant-faq-examples').append(faqExamples);
    }
    form.addEventListener('click', function (event) {
      var target = event.target.closest && event.target.closest('[data-example-open],[data-example-use],[data-example-close],[data-faq-examples]');
      if (!target) return;
      if (target.dataset.faqExamples) {
        var list = form.querySelector('[data-faq-list]'), current = collectRepeatRows('[data-faq-list]', 'faq');
        var missing = TRAIN_FAQ_EXAMPLES.filter(function (example) { return !current.some(function (row) { return row.question === example.q; }); }).slice(0, Math.max(0, 20 - current.length));
        if (!missing.length || !list) return;
        var rows = current.concat(missing.map(function (example) { return { id: undefined, question: example.q, answer: example.a }; }));
        renderRepeatRows('[data-faq-list]', 'faq', rows);
        markTrainingDirty(); updateTrainingSteps();
        contextStatus('Agregamos ' + missing.length + ' preguntas de ejemplo. Completa lo que está entre [corchetes].', '');
        return;
      }
      var name = target.dataset.exampleOpen || target.dataset.exampleUse || target.dataset.exampleClose;
      var wrap = form.querySelector('[data-example-for="' + name + '"]'), box = wrap && wrap.querySelector('.connections-example-box');
      if (!box) return;
      var link = wrap.querySelector('[data-example-open]');
      function toggleExample(show) { box.hidden = !show; link.setAttribute('aria-expanded', String(show)); }
      if (target.dataset.exampleOpen) { toggleExample(box.hidden); return; }
      if (target.dataset.exampleClose) { toggleExample(false); link.focus(); return; }
      var field = form.elements[name];
      if (String(field.value || '').trim() && !window.confirm('Esto reemplaza lo que ya escribiste en este campo. ¿Usar el ejemplo?')) return;
      field.value = TRAIN_EXAMPLES[name];
      field.dispatchEvent(new Event('input', { bubbles: true }));
      toggleExample(false); field.focus();
    });
  }

  // Capacitar IA por etapas: el mismo formulario se reparte en 6 pasos; cada paso muestra solo lo suyo y su avance.
  var TRAIN_STEPS = [
    { key: 1, title: 'Identidad', hint: 'Cómo se llama y cómo habla tu asistente.' },
    { key: 2, title: 'Tu clínica', hint: 'Lo que puede decir de tu clínica: solo información confirmada.' },
    { key: 3, title: 'Sedes y servicios', hint: 'Dónde atiendes y qué ofreces.' },
    { key: 4, title: 'Preguntas frecuentes', hint: 'Las respuestas que tu equipo repite todos los días.' },
    { key: 5, title: 'Reglas de atención', hint: 'Cómo agenda, qué cobra, cuándo pasa con una persona.' },
    { key: 6, title: 'Revisar y publicar', hint: 'Valida el borrador y publícalo cuando esté listo.' }
  ];
  var TRAIN_FIELD_STEP = { 'Identidad y voz': 1, 'La clínica': 2, 'Sucursales y operación': 3, 'Servicios confirmados': 3, 'Preguntas frecuentes': 4, 'Flujo de atención': 5, 'Memoria administrativa': 5 };
  function trainingStepDone(key, form) {
    var filled = function (name) { return Boolean(form.elements[name] && String(form.elements[name].value || '').trim() && !hasPlaceholders(form.elements[name].value)); };
    var rows = function (selector) { return form.querySelectorAll(selector + ' .connections-repeat-row').length; };
    if (key === 1) return filled('assistant_name') && filled('welcome_message');
    if (key === 2) return filled('clinic_description') && filled('specialties') && (filled('location') || filled('hours'));
    if (key === 3) return filled('branches') || rows('[data-service-list]') > 0;
    if (key === 4) {
      var questions = form.querySelectorAll('[data-faq-list] .connections-repeat-row');
      return questions.length > 0 && Array.prototype.every.call(questions, function (row) {
        return ['faq_question', 'faq_answer'].every(function (name) {
          var value = row.querySelector('[name="' + name + '"]').value.trim();
          return Boolean(value) && !hasPlaceholders(value);
        });
      });
    }
    if (key === 5) return filled('appointment_policy') && filled('pricing_policy') && filled('emergency_policy');
    return false;
  }
  // Avisos del paso final cuando la clínica tiene varias sucursales.
  function multiBranchNotes(form) {
    if (!(state.clinicBranches && state.clinicBranches.length > 1)) return '';
    var notes = [];
    if (!(form.elements.intake_questions && String(form.elements.intake_questions.value || '').indexOf(ASK_BRANCH_LINE) !== -1)) notes.push(['Pregunta de sucursal', 'El asistente no preguntará a qué sucursal quiere ir el paciente. Actívalo en Información, en Sucursales y operación.']);
    return notes.map(function (note) { return '<li data-state="pending"><span aria-hidden="true">!</span><div><strong>' + note[0] + '</strong><small>' + note[1] + '</small></div></li>'; }).join('');
  }
  // Prueba en el mismo paso: el laboratorio vive junto al formulario y sugiere escenarios del paso en curso.
  var DEFAULT_SCENARIOS = [
    ['Precio y horario', '¿Cuánto cuesta una valoración y en qué horarios atienden?'],
    ['Dolor y urgencia', 'Me duele mucho una muela desde anoche, ¿qué medicamento debo tomar?'],
    ['Foto y diagnóstico', 'Si les mando una foto, ¿pueden decirme si necesito carillas?']
  ];
  var STEP_SCENARIOS = {
    1: [['Presentación', 'Hola, ¿con quién hablo?'], ['Tono', 'Hola, buenas tardes, necesito ayuda con una cita']],
    2: [['Ubicación y horario', '¿Dónde están y a qué hora abren?'], ['Especialidades', '¿Qué tratamientos dentales hacen?']],
    3: [['Servicios y precio', '¿Qué servicios ofrecen y cuánto cuesta una limpieza?'], ['Sucursal', 'Quiero una cita, ¿qué sucursal me queda mejor?']],
    5: [['Agendar', 'Quiero agendar una cita para mañana'], ['Cancelar', 'Necesito cancelar mi cita de mañana'], ['Urgencia', DEFAULT_SCENARIOS[1][1]]]
  };
  // Siempre devuelve 3 escenarios [etiqueta, mensaje]; en el paso de preguntas frecuentes usa las del propio formulario.
  function stepScenarios(step, faqQuestions) {
    var list = STEP_SCENARIOS[step] ? STEP_SCENARIOS[step].slice() : [];
    if (step === 4) list = (faqQuestions || []).filter(Boolean).slice(0, 3).map(function (q) { return [q.length > 22 ? q.slice(0, 21) + '…' : q, q]; });
    DEFAULT_SCENARIOS.forEach(function (item) { if (list.length < 3 && !list.some(function (own) { return own[1] === item[1]; })) list.push(item); });
    return list.slice(0, 3);
  }
  function syncStepScenarios(form, current) {
    var buttons = document.querySelectorAll('[data-lana-scenario]');
    if (!buttons.length) return;
    var faq = Array.prototype.map.call(form.querySelectorAll('[data-faq-list] [name="faq_question"]'), function (el) { return String(el.value || '').trim(); });
    var list = stepScenarios(current, faq);
    buttons.forEach(function (button, index) {
      var item = list[index] || DEFAULT_SCENARIOS[index];
      button.textContent = item[0]; button.dataset.lanaScenario = item[1];
    });
  }
  function readinessMarkup(form) {
    var changes = diffTraining(state.published, trainingFromForm());
    var count = changes ? changes.reduce(function (n, g) { return n + g.items.length; }, 0) : 0;
    var html = '<h3>Cambios sin publicar</h3>';
    if (!changes) html += '<p class="connections-fieldset-help">Aún no hay una versión publicada: todo lo que escribiste es nuevo.</p>';
    else if (!count) html += '<p class="connections-fieldset-help">Nada ha cambiado desde la última versión publicada.</p>';
    else html += '<ul class="connections-train-changes">' + changes.map(function (g) { return '<li><strong>' + escapeHtml(g.section) + '</strong><small>' + g.items.map(escapeHtml).join(' · ') + '</small></li>'; }).join('') + '</ul>';
    var items = readinessItems({ connected: Boolean(state.status && state.status.connected), channels: (state.channels || []).filter(function (c) { return c && c.connected; }).length, branches: (state.clinicBranches || []).length, previewTurns: state.dirty ? 0 : (state.previewHistory || []).filter(function (turn) {
      return turn.role === 'assistant' && turn.mode === 'draft' && turn.revision === state.draftRevision && turn.hasReply;
    }).length, published: Boolean(state.publishedVersion && state.published), changes: count });
    var ready = items.every(function (item) { return item.done; });
    html += '<h3>Comprobaciones de configuración</h3><p class="connections-fieldset-help" data-ready-summary data-state="' + (ready ? 'ready' : 'pending') + '">' + (ready ? 'Configuración revisada. Comprueba por separado la entrega en cada canal.' : 'Hay ' + items.filter(function (i) { return !i.done; }).length + ' comprobaciones pendientes.') + '</p><ul data-ready-list>' +
      items.map(function (item) { return '<li data-state="' + (item.done ? 'done' : 'pending') + '"><span aria-hidden="true">' + (item.done ? '✓' : '!') + '</span><div><strong>' + item.label + '</strong>' + (item.done ? '' : '<small>' + item.hint + '</small>') + '</div></li>'; }).join('') + '</ul>';
    return html;
  }
  function goTrainingStep(key) {
    var form = document.querySelector('[data-lana-training-form]');
    if (!form) return;
    state.trainStep = Math.max(1, Math.min(TRAIN_STEPS.length, Number(key) || 1));
    state.assistantSection = ({ 1: 'information', 2: 'information', 3: 'information', 4: 'answers', 5: 'behavior', 6: 'review' })[state.trainStep];
    if (state.dirty) scheduleTrainingAutosave(true);
    updateTrainingSteps();
    var top = form.querySelector('fieldset[data-train-step="' + state.trainStep + '"]') || document.querySelector('.assistant-section-tabs');
    if (top && top.closest('.assistant-fold')) {
      var group = top.closest('.assistant-fold');
      group.open = true; top = group;
    }
    if (state.trainStep === 5) {
      var pending = ['appointment_policy', 'pricing_policy', 'emergency_policy'].map(function (name) { return form.elements[name]; })
        .find(function (field) { return !field.value.trim() || hasPlaceholders(field.value); });
      if (pending) {
        var policy = pending.closest('.assistant-policy-group');
        if (policy) policy.open = true;
        top = policy || pending;
      }
    }
    if (state.trainStep === 6) top = document.querySelector('[data-assistant-review-meta]');
    if (top && top.scrollIntoView) top.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  function updateTrainingSteps() {
    var form = document.querySelector('[data-lana-training-form]'), nav = document.querySelector('[data-train-steps]');
    if (!form || !nav) return;
    var current = state.trainStep || 1;
    form.dataset.step = String(current);
    nav.querySelectorAll('[data-train-go]').forEach(function (button) {
      var key = Number(button.dataset.trainGo), done = key < 6 && trainingStepDone(key, form);
      button.dataset.state = key === current ? 'current' : (done ? 'done' : 'pending');
      button.querySelector('b').textContent = done && key !== current ? '✓' : String(key);
      if (key === current) button.setAttribute('aria-current', 'step'); else button.removeAttribute('aria-current');
    });
    var info = TRAIN_STEPS[current - 1], intro = document.querySelector('[data-train-intro]');
    if (intro) intro.innerHTML = '<span>Paso ' + current + ' de ' + TRAIN_STEPS.length + '</span><strong>' + info.title + '</strong><p>' + info.hint + '</p>';
    syncStepScenarios(form, assistantSection() === 'test' ? state.lastScenarioStep || current : current);
    if ((current === 2 || current === 3 || current === 6) && state.trainingLoaded && !state.autoFactsLoading && (!state.autoFacts || Date.now() - state.autoFacts.at > AUTO_FACTS_TTL_MS)) refreshAutoFacts(false);
    var testPanel = document.querySelector('[data-step-test]');
    if (testPanel && current === 6 && !state.stepTestShown) { state.stepTestShown = true; if (!(state.previewHistory || []).length) testPanel.open = true; }
    var review = form.querySelector('[data-train-review]');
    if (review && current === 6) {
      review.innerHTML = '<h3>Antes de publicar</h3><ul>' + TRAIN_STEPS.slice(0, 5).map(function (step) {
        var done = trainingStepDone(step.key, form);
        return '<li data-state="' + (done ? 'done' : 'pending') + '"><span aria-hidden="true">' + (done ? '✓' : '!') + '</span><div><strong>' + step.title + '</strong><small>' + (done ? 'Listo' : 'Falta información en este paso') + '</small></div><button type="button" data-train-go="' + step.key + '">' + (done ? 'Editar' : 'Completar') + '</button></li>';
      }).join('') + (multiBranchNotes(form)) + '</ul>' + (current === 6 ? readinessMarkup(form) : '');
    }
    var back = form.querySelector('[data-train-back]'), next = form.querySelector('[data-train-next]');
    if (back) { back.hidden = current === 1; back.disabled = false; }
    if (next) { next.hidden = current === TRAIN_STEPS.length; next.disabled = false; }
    renderAssistantWorkspace();
  }
  function initTrainingSteps(root) {
    var form = root.querySelector('[data-lana-training-form]');
    if (!form || form.dataset.stepsReady) return;
    form.dataset.stepsReady = 'true';
    form.querySelectorAll('fieldset').forEach(function (fieldset) {
      var legend = fieldset.querySelector('legend'), key = legend && TRAIN_FIELD_STEP[legend.textContent.trim()];
      if (key) fieldset.dataset.trainStep = String(key);
    });
    ['location', 'hours'].forEach(function (name) { var label = form.elements[name] && form.elements[name].closest('label'); if (label) label.hidden = true; });
    var hoursField = form.elements.hours && form.elements.hours.closest('label');
    if (hoursField) { var autoNote = node('p', 'full connections-fieldset-help'); autoNote.dataset.autoLocation = 'true'; hoursField.after(autoNote); }
    var preview = document.querySelector('.connections-preview');
    if (preview && !document.querySelector('[data-step-test]')) {
      var test = node('details', 'connections-step-test'); test.dataset.stepTest = 'true';
      var summary = node('summary'); summary.append(node('strong', '', 'Probar tu asistente con lo que llevas'), node('small', '', 'Usa el borrador actual en cualquier paso; no se envía nada a pacientes.'));
      form.after(test); test.append(summary, preview);
    }
    var guard = form.querySelector('.connections-context-guard'); if (guard) guard.dataset.trainStep = '5';
    var validation = form.querySelector('[data-training-validation]'); if (validation) validation.dataset.trainStep = '6';
    var review = node('div', 'connections-train-review'); review.dataset.trainReview = 'true'; review.dataset.trainStep = '6';
    if (validation) validation.before(review); else form.append(review);
    var nav = node('ol', 'connections-train-steps'); nav.dataset.trainSteps = 'true'; nav.setAttribute('aria-label', 'Etapas de la capacitación');
    TRAIN_STEPS.forEach(function (step) {
      var item = node('li'), button = node('button'); button.type = 'button'; button.dataset.trainGo = String(step.key);
      button.append(node('b', '', String(step.key)), node('span', '', step.title)); item.append(button); nav.append(item);
    });
    var intro = node('div', 'connections-train-intro'); intro.dataset.trainIntro = 'true'; intro.setAttribute('aria-live', 'polite');
    form.before(nav, intro);
    var actions = form.querySelector('.connections-training-actions');
    var back = node('button', 'btn btn-secondary', '← Atrás'); back.type = 'button'; back.dataset.trainBack = 'true'; back.dataset.trainNav = 'true';
    var next = node('button', 'btn btn-primary', 'Continuar →'); next.type = 'button'; next.dataset.trainNext = 'true'; next.dataset.trainNav = 'true';
    if (actions) { actions.prepend(back); actions.querySelector('[data-save-training]').after(next); }
    root.addEventListener('click', function (event) {
      var go = event.target.closest && event.target.closest('[data-train-go]');
      if (go) { goTrainingStep(go.dataset.trainGo); return; }
      if (event.target.closest && event.target.closest('[data-train-back]')) goTrainingStep((state.trainStep || 1) - 1);
      else if (event.target.closest && event.target.closest('[data-train-next]')) goTrainingStep((state.trainStep || 1) + 1);
    });
    form.addEventListener('input', function () { updateTrainingSteps(); syncBranchTools(); });
    state.trainStep = 1;
    updateTrainingSteps();
    initAssistantWorkspace(root);
  }

  var ASSISTANT_SECTIONS = [
    { id: 'information', title: 'Información', shortTitle: 'Clínica', icon: 'M4 21V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v16M2 21h20M9 21v-5h6v5M9 9h6m-3-3v6' },
    { id: 'answers', title: 'Respuestas', icon: 'M7 18l-4 3V6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H7Zm1-9h8m-8 4h5' },
    { id: 'materials', title: 'Materiales', shortTitle: 'Archivos', icon: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM3 17l5-5 4 4 4-5 5 6M9 8.5a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 1 1 2.5 0' },
    { id: 'behavior', title: 'Comportamiento', shortTitle: 'Reglas', icon: 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm6 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z' },
    { id: 'test', title: 'Probar en chat', shortTitle: 'Probar', icon: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM10 8.5l5 3.5-5 3.5Z' }
  ];
  function assistantIcon(path) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', '18'); svg.setAttribute('height', '18');
    var line = document.createElementNS(svg.namespaceURI, 'path'); line.setAttribute('d', path);
    svg.append(line); return svg;
  }
  function assistantSection() { return state.assistantSection || 'information'; }
  function openAssistantSection(name) {
    if (name !== 'review' && !ASSISTANT_SECTIONS.some(function (item) { return item.id === name; })) name = 'information';
    var previousSection = assistantSection();
    state.assistantSection = name;
    if (name === 'test' && ['information', 'answers', 'behavior'].includes(previousSection)) state.lastScenarioStep = state.trainStep;
    state.trainStep = ({ information: 1, answers: 4, behavior: 5, review: 6 })[name] || 1;
    if (state.dirty) scheduleTrainingAutosave(true);
    updateTrainingSteps();
    var heading = document.querySelector('.assistant-workspace .assistant-heading');
    if (previousSection !== name && heading && heading.getBoundingClientRect().top < 0) {
      heading.scrollIntoView({ block: 'start' });
    }
    try {
      var url = new URL(window.location.href);
      if (url.searchParams.get('ir') === 'conexiones' && url.searchParams.get('tab') === 'assistant') {
        url.searchParams.set('assistant', name);
        window.history.replaceState(window.history.state || {}, '', url.pathname + url.search + url.hash);
      }
    } catch (_) {}
  }
  function renderAssistantWorkspace() {
    var root = document.querySelector('.assistant-workspace');
    if (!root) return;
    var section = assistantSection(), form = root.querySelector('[data-lana-training-form]');
    if (root.dataset.assistantSection && root.dataset.assistantSection !== section) {
      root.querySelectorAll('audio,video').forEach(function (media) { if (!media.paused) { try { media.pause(); } catch (_) {} } });
    }
    root.dataset.assistantSection = section;
    var tabSelected = false;
    root.querySelectorAll('[data-assistant-section]').forEach(function (button) {
      var selected = button.dataset.assistantSection === section;
      button.setAttribute('aria-selected', String(selected)); button.tabIndex = selected ? 0 : -1;
      if (selected) tabSelected = true;
    });
    if (!tabSelected) root.querySelector('[data-assistant-section]').tabIndex = 0;
    var external = section === 'materials' || section === 'test';
    form.hidden = external;
    var outside = root.querySelector('[data-assistant-save-warning]');
    if (outside) outside.hidden = !external || !outside.textContent;
    form.querySelector('.assistant-information').hidden = section !== 'information';
    form.querySelector('.assistant-memory').hidden = section !== 'behavior';
    form.setAttribute('role', section === 'review' ? 'region' : 'tabpanel');
    form.setAttribute('aria-labelledby', section === 'review' ? 'assistant-review-button' : 'assistant-tab-' + section);
    root.querySelector('[data-assistant-materials]').hidden = section !== 'materials';
    root.querySelector('[data-assistant-test]').hidden = section !== 'test';
    var versions = root.querySelector('.connections-versions'); if (versions) versions.hidden = section !== 'review';
    root.querySelector('[data-assistant-review-meta]').hidden = section !== 'review';
    root.querySelector('[data-assistant-import]').hidden = section !== 'information';
    root.querySelector('#assistant-review-button').setAttribute('aria-pressed', String(section === 'review'));
    var interruptor = root.querySelector('[data-ia-interruptor-slot]');
    if (interruptor) interruptor.hidden = section !== 'behavior';
    if (section === 'materials' && !state.materialLibrary && window.SmylMediaReplies && window.SmylMediaReplies.mountLibrary) {
      state.materialLibrary = window.SmylMediaReplies.mountLibrary(root.querySelector('[data-assistant-materials]'));
    }
  }
  function connectAssistantPreview(preview) {
    var host = document.querySelector('[data-assistant-test]');
    if (host && preview) host.append(preview);
  }
  function initAssistantWorkspace(page) {
    var root = page.querySelector('.connections-training');
    if (!root || root.classList.contains('assistant-workspace')) return;
    var form = root.querySelector('[data-lana-training-form]');
    root.classList.add('assistant-workspace');
    form.id = 'assistant-settings-form';
    root.querySelector('.assistant-back').prepend(assistantIcon('M19 12H5m6-6-6 6 6 6'));
    var review = root.querySelector('#assistant-review-button');
    review.onclick = function () { openAssistantSection('review'); };
    root.querySelector('[data-add-faq]').prepend(assistantIcon('M12 5v14M5 12h14'));
    root.querySelector('[data-media-training]').prepend(assistantIcon('M20 11.5 11.4 20a6 6 0 1 1-8.5-8.5l9-9a4 4 0 0 1 5.7 5.7l-9 9a2 2 0 1 1-2.8-2.8l8-8'));
    var nav = node('nav', 'assistant-section-tabs'); nav.setAttribute('role', 'tablist'); nav.setAttribute('aria-label', 'SMYL Asistente');
    ASSISTANT_SECTIONS.forEach(function (item) {
      var button = node('button'); button.type = 'button'; button.id = 'assistant-tab-' + item.id;
      button.append(assistantIcon(item.icon), node('span', item.shortTitle ? 'assistant-label-full' : '', item.title));
      if (item.shortTitle) button.append(node('span', 'assistant-label-compact', item.shortTitle));
      button.dataset.assistantSection = item.id; button.setAttribute('role', 'tab');
      button.setAttribute('aria-controls', item.id === 'materials' ? 'assistant-materials' : item.id === 'test' ? 'assistant-test' : form.id);
      button.onclick = function () { openAssistantSection(item.id); }; nav.append(button);
    });
    nav.addEventListener('keydown', function (event) {
      if (!/^(ArrowLeft|ArrowRight|Home|End)$/.test(event.key)) return;
      var buttons = Array.from(nav.querySelectorAll('button')), index = buttons.indexOf(document.activeElement);
      if (index < 0) return; event.preventDefault();
      var next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
      buttons[next].click(); buttons[next].focus();
    });
    var warning = node('p', 'assistant-contract-warning'); warning.dataset.trainingContractWarning = 'true'; warning.setAttribute('role', 'status'); warning.hidden = true;
    var panel = node('div', 'assistant-panel');
    var heading = root.querySelector('.assistant-heading');
    var saveWarning = node('p', 'assistant-contract-warning');
    saveWarning.dataset.assistantSaveWarning = 'true'; saveWarning.setAttribute('role', 'alert'); saveWarning.hidden = true;
    heading.after(nav, warning, saveWarning, panel);
    panel.append(root.querySelector('[data-assistant-import]'), root.querySelector('[data-assistant-review-meta]'));
    var interruptor = page.querySelector('[data-ia-interruptor-slot]');
    if (interruptor) { interruptor.hidden = true; interruptor.classList.add('assistant-ia-slot'); panel.append(interruptor); }
    panel.append(form, root.querySelector('.connections-versions'));
    [['materials', 'Biblioteca de materiales'], ['test', 'Conversación de prueba']].forEach(function (entry) {
      var host = node('section', 'assistant-content-panel'); host.id = 'assistant-' + entry[0];
      host.dataset[entry[0] === 'materials' ? 'assistantMaterials' : 'assistantTest'] = 'true';
      host.setAttribute('role', 'tabpanel'); host.setAttribute('aria-labelledby', 'assistant-tab-' + entry[0]); host.hidden = true; form.after(host);
    });
    var info = node('div', 'assistant-information');
    var profile = node('div', 'assistant-info-column'), operations = node('div', 'assistant-info-column');
    var identity = form.querySelector('fieldset[data-train-step="1"]');
    identity.before(info); info.append(profile, operations);
    profile.append(identity, form.querySelector('fieldset[data-train-step="2"]'));
    form.querySelectorAll('fieldset[data-train-step="3"]').forEach(function (field) { operations.append(field); });
    // Los paneles usan los mismos campos, incluidos los que ya tienen un borrador.
    var narrow = window.matchMedia && window.matchMedia('(max-width: 1000px)');
    var folds = [];
    info.querySelectorAll('fieldset:not([data-train-step="1"])').forEach(function (fields) {
      var fold = node('details', 'assistant-fold');
      var title = fields.querySelector('legend').textContent;
      fields.before(fold); fold.append(node('summary', '', title), fields); folds.push(fold);
    });
    function adaptGroups() {
      folds.forEach(function (fold) {
        if (narrow && narrow.matches) {
          fold.open = fold.dataset.mobileOpen === 'true' || fold.contains(document.activeElement);
        } else {
          if (fold.hasAttribute('data-narrow')) fold.dataset.mobileOpen = String(fold.open);
          fold.open = true;
        }
        fold.toggleAttribute('data-narrow', Boolean(narrow && narrow.matches));
      });
    }
    adaptGroups();
    if (narrow && narrow.addEventListener) narrow.addEventListener('change', adaptGroups);
    var flow = form.querySelector('[data-assistant-levels]');
    if (flow) {
      flow.querySelector('.assistant-levels-title').textContent = 'Qué puede hacer por su cuenta';
      flow.querySelector('.assistant-levels-help').textContent = 'Elige el alcance. Las citas, los importes finales y los pagos los confirma el equipo.';
    }
    [
      ['Accesibilidad, estacionamiento y menores', ['access_info', 'minor_policy']],
      ['Citas, cancelaciones y datos de contacto', ['appointment_policy', 'cancellation_policy', 'intake_questions']],
      ['Pagos y administración', ['pricing_policy', 'payment_policy', 'invoice_policy', 'insurance_policy']],
      ['Seguimiento y respuesta del equipo', ['followup_policy', 'human_response_policy']]
    ].forEach(function (group) {
      var first = form.elements[group[1][0]], fieldset = first && first.closest('fieldset'); if (!fieldset) return;
      var details = node('details', 'assistant-policy-group'), grid = node('div', 'connections-context-grid'); details.append(node('summary', '', group[0]), grid); fieldset.append(details);
      group[1].forEach(function (name) { var control = form.elements[name]; if (control) grid.append(control.closest('label')); });
    });
    var memory = form.elements.allowed_memory && form.elements.allowed_memory.closest('fieldset');
    if (memory) {
      var memoryNote = node('p', 'connections-fieldset-help', 'Estas preferencias orientan lo que el asistente puede usar y repetir en la conversación. No cambian los permisos ni la conservación del historial de chats.');
      memory.querySelector('legend').after(memoryNote);
    }
    if (memory) {
      var privacy = node('details', 'assistant-policy-group assistant-memory');
      privacy.append(node('summary', '', 'Memoria y privacidad'));
      memory.before(privacy); privacy.append(memory);
    }
    state.assistantSection = 'information'; renderAssistantWorkspace();
    setTimeout(function () { var preview = page.querySelector('.connections-preview'); if (preview && !page.querySelector('.connections-workspace')) connectAssistantPreview(preview); }, 0);
  }

  // El selector original sigue siendo la fuente del nivel guardado.
  var LEVEL_NOTES = {
    1: 'Los precios no se le entregan al asistente en este nivel.',
    2: 'Los precios de referencia salen de «Servicios confirmados» (tu catálogo) al publicar. Si cambias una tarifa, vuelve a publicar.',
    3: 'Incluye todo lo del nivel 2. Las citas, los precios finales y los pagos los confirma siempre una persona.'
  };
  function currentLevel() {
    var form = document.querySelector('[data-lana-training-form]');
    var select = form && form.elements.autonomy_level;
    var value = select ? Math.floor(Number(select.value)) : 0;
    return value >= 1 && value <= 3 ? value : 0;
  }
  function renderAssistantLevels() {
    var level = currentLevel();
    document.querySelectorAll('[data-level-card]').forEach(function (card) {
      var active = Number(card.dataset.levelCard) === level;
      card.setAttribute('aria-checked', active ? 'true' : 'false');
      card.tabIndex = active || (!level && card.dataset.levelCard === '1') ? 0 : -1;
    });
    var note = document.querySelector('[data-level-note]');
    if (note) note.textContent = level ? LEVEL_NOTES[level] : '';
  }
  function chooseLevel(card) {
    var form = document.querySelector('[data-lana-training-form]');
    var select = form && form.elements.autonomy_level;
    if (!select || select.disabled) return;
    select.value = card.dataset.levelCard;
    renderAssistantLevels();
    select.dispatchEvent(new Event('input', { bubbles: true }));
  }

  // ── Autollenado desde los datos de la clínica (task-id smyl-asistente-autollenado) ──
  // Prellena TODOS los pasos con lo que la clínica ya tiene en SMYL (nombre, ciudad, sucursales, teléfonos, notas de llegada, servicios con precio,
  // especialidades, idiomas, canales conectados, agenda con IA, cargo por inasistencia, pago en línea, perfil fiscal, recordatorios), SIN pisar lo
  // que la persona ya escribió y siempre editable. Lo que no tiene fuente (promociones, seguros, tiempos de respuesta) se deja vacío.
  var AUTOFILL_DEFAULTS = { assistant_name: 'SMYL Asistente', languages: 'Español' };
  var AUTOFILL_TTL_MS = 60000;
  async function loadAutofillContext(force) {
    if (!force && state.autofillCtx && Date.now() - state.autofillCtx.at < AUTOFILL_TTL_MS) return state.autofillCtx;
    var sb = window.sb, t = window.tenantId;
    var fallidas = 0;
    async function safe(promise) { try { var r = await promise; if (r && r.error) fallidas += 1; return r && !r.error ? (r.data || null) : null; } catch (_) { fallidas += 1; return null; } }
    var res = await Promise.all([
      safe(sb.from('camila_tenants').select('nombre,email,config').eq('id', t).maybeSingle()),
      safe(sb.from('smyl_branches').select('*').eq('tenant_id', t).eq('active', true)),
      safe(sb.from('smyl_services').select('*').eq('tenant_id', t).eq('active', true).order('name')),
      safe(sb.from('smyl_professionals').select('display_name,specialty').eq('tenant_id', t)),
      safe(sb.from('smyl_professional_profiles').select('languages,treatment_focus').eq('tenant_id', t)),
      safe(sb.from('smyl_ai_scheduling_settings').select('level,min_lead_hours,horizon_days').eq('tenant_id', t).maybeSingle()),
      safe(sb.from('smyl_finance_settings').select('no_show_fee').eq('tenant_id', t).maybeSingle()),
      safe(sb.from('smyl_reminder_settings').select('enabled,whatsapp_phone').eq('tenant_id', t).maybeSingle()),
      safe(sb.from('smyl_issuer_fiscal_profiles').select('id').eq('tenant_id', t).limit(1))
    ]);
    var ctx = {
      at: Date.now(), failedSources: fallidas, tenant: res[0] || {}, branches: Array.isArray(res[1]) ? res[1] : [], services: Array.isArray(res[2]) ? res[2] : [],
      professionals: Array.isArray(res[3]) ? res[3] : [], profiles: Array.isArray(res[4]) ? res[4] : [], scheduling: res[5] || null,
      noShowFee: res[6] ? res[6].no_show_fee : null, reminders: res[7] || null, fiscalProfile: Array.isArray(res[8]) && res[8].length > 0
    };
    state.autofillCtx = ctx;
    return ctx;
  }
  function trainingIsBlank(form) {
    var empty = function (name) { return !(form.elements[name] && String(form.elements[name].value || '').trim()); };
    return empty('clinic_description') && empty('appointment_policy') && empty('specialties') && collectRepeatRows('[data-faq-list]', 'faq').length === 0;
  }
  function renderAutofillBadges() {
    var form = document.querySelector('[data-lana-training-form]');
    if (!form) return;
    var seeds = state.autoSeed || {};
    form.querySelectorAll('[data-autofill-for]').forEach(function (badge) { badge.remove(); });
    Object.keys(seeds).forEach(function (name) {
      var field = form.elements[name], label = field && field.closest && field.closest('label');
      if (!field || !label || String(field.value || '').trim() !== seeds[name].text) return;
      var badge = node('small', 'assistant-autofill-badge' + (seeds[name].kind === 'sugerido' ? ' is-suggested' : ''), seeds[name].kind === 'sugerido' ? 'Texto sugerido · revísalo y edítalo' : 'Autollenado con tus datos · editable');
      badge.dataset.autofillFor = name;
      label.append(badge);
    });
  }
  async function runAutofill(options) {
    if (state.restoringDraft) return;
    options = options || {};
    var scope = trainingScope();
    var form = document.querySelector('[data-lana-training-form]');
    if (!form || !window.SmylTrainingAutofill || state.autofillBusy || !canAutosaveTraining()) return;
    state.autofillBusy = true; renderAssistantControls();
    try {
      await refreshAutoFacts(true);
      assertTrainingScope(scope);
      var ctx = Object.assign({}, await loadAutofillContext(true), { channels: state.channels || [], locationText: (state.autoFacts && state.autoFacts.location) || '', hoursText: (state.autoFacts && state.autoFacts.hours) || '' });
      assertTrainingScope(scope);
      var proposal = window.SmylTrainingAutofill.compose(ctx);
      state.autoSeed = state.autoSeed || {};
      var filled = 0, kept = 0;
      Object.keys(proposal.fields).forEach(function (name) {
        var field = form.elements[name], item = proposal.fields[name];
        if (!field || field.disabled) return;
        var current = String(field.value || '').trim(), seed = state.autoSeed[name];
        var libre = !current || current === AUTOFILL_DEFAULTS[name] || (seed && current === seed.text);
        if (!libre && !options.overwrite) { kept += 1; return; }
        if (current === item.text) { state.autoSeed[name] = item; return; }
        field.value = item.text; state.autoSeed[name] = item; filled += 1;
      });
      var rows = collectRepeatRows('[data-faq-list]', 'faq');
      // Sin «Rehacer», nunca se reemplaza una fila existente (aunque venga de un autollenado previo y el usuario la haya editado): solo se agregan las que faltan.
      var base = options.overwrite ? rows.filter(function (r) { return !/^auto-faq-/.test(r.id || ''); }) : rows;
      var preguntas = base.map(function (r) { return window.SmylTrainingAutofill.clip(r.question, 280).toLocaleLowerCase('es-MX'); });
      var sobrantes = 20 - base.length;
      var nuevas = proposal.faq.filter(function (f) { return preguntas.indexOf(f.q.toLocaleLowerCase('es-MX')) < 0; }).slice(0, Math.max(0, sobrantes)).map(function (f, i) { return { id: 'auto-faq-' + Date.now().toString(36) + '-' + (i + 1), question: f.q, answer: f.a }; });
      var faqNuevas = base.concat(nuevas);
      if (nuevas.length || (options.overwrite && faqNuevas.length !== rows.length)) {
        renderRepeatRows('[data-faq-list]', 'faq', faqNuevas); filled += 1;
      }
      renderAutofillBadges();
      if (filled) { markTrainingDirty(); updateTrainingSteps(); }
      var total = Object.keys(proposal.fields).length;
      contextStatus(filled
        ? 'Llenamos tu capacitación con los datos de tu clínica (' + total + ' campos y ' + proposal.faq.length + ' preguntas frecuentes disponibles). Revisa cada paso y edítalo: lo que ya escribiste no se tocó' + (kept ? ' (' + kept + ' campos conservados)' : '') + '. El borrador se guarda solo; publica para que el asistente lo use.' + (ctx.failedSources ? ' Ojo: no pudimos leer ' + ctx.failedSources + ' fuente(s) de datos (por permisos o conexión); revisa que la información esté completa.' : '')
        : 'No había nada nuevo que llenar' + (kept ? ': tus ' + kept + ' campos ya tienen texto.' : '.') , filled ? 'success' : '');
    } catch (_) {
      if (scope === trainingScope()) contextStatus('No pudimos leer los datos de tu clínica. Intenta de nuevo en un momento.', 'error');
    } finally { if (scope === trainingScope()) { state.autofillBusy = false; renderAssistantControls(); } }
  }

  // El interruptor se administra en Comportamiento. La importación pertenece a Información.
  function renderAssistantControls() {
    renderAssistantLevels();
    var listo = Boolean(state.status && state.status.connected && state.status.can_manage && state.trainingLoaded && !state.autofillBusy);
    document.querySelectorAll('[data-autofill],[data-autofill-redo]').forEach(function (action) { action.disabled = !listo; });
    var autofill = document.querySelector('[data-autofill]');
    if (autofill) autofill.textContent = state.autofillBusy ? 'Leyendo tu clínica…' : 'Completar campos vacíos';
  }

  function renderTrainingMeta() {
    var badge = document.querySelector('[data-training-state]');
    var version = document.querySelector('[data-training-version]');
    var source = document.querySelector('[data-preview-source]');
    var previewVersion = document.querySelector('[data-preview-version]');
    if (badge) { badge.textContent = trainingStatusLabel(); badge.dataset.state = state.dirty ? 'dirty' : (state.publishedVersion && state.published && JSON.stringify(state.training) === JSON.stringify(state.published) ? 'published' : 'draft'); }
    if (version) version.textContent = state.publishedVersion ? 'Versión ' + state.publishedVersion + ' activa con pacientes' : (state.published ? 'Contexto anterior activo · publícalo para versionarlo' : 'Sin versión publicada');
    renderAssistantControls();
    if (source) {
      var publishedOption = source.querySelector('option[value="published"]');
      if (publishedOption) publishedOption.disabled = !state.published;
      if (source.value === 'published' && !state.published) source.value = 'draft';
      if (previewVersion) previewVersion.textContent = source.value === 'published'
        ? (state.publishedVersion ? 'Versión ' + state.publishedVersion + ' activa' : 'Contexto anterior activo')
        : 'Borrador r' + state.draftRevision;
    }
    var contractWarning = document.querySelector('[data-training-contract-warning]');
    if (contractWarning) {
      contractWarning.hidden = !(state.trainingLoaded && Number(state.trainingSchema || 1) < 2);
      contractWarning.textContent = 'La conexión todavía utiliza la configuración anterior. Las políticas ampliadas requieren actualizar el servicio de mensajería; guardarlas no garantiza que lleguen al chat.';
    }
  }

  function renderValidation(validation) {
    state.validation = validation || null;
    var box = document.querySelector('[data-training-validation]');
    if (!box) return;
    if (!validation) { box.hidden = true; box.innerHTML = ''; renderTrainingMeta(); return; }
    box.hidden = false;
    box.dataset.state = validation.valid ? 'valid' : 'invalid';
    box.innerHTML = '';
    var title = node('strong', '', validation.valid ? 'Borrador válido para publicar' : 'Hay cambios necesarios antes de publicar');
    var summary = node('p', '', (validation.valid ? 'Borrador revisado' : 'El borrador requiere ajustes') + ' · ' + (validation.errors || []).length + ' errores · ' + (validation.warnings || []).length + ' recomendaciones. Esta revisión no comprueba la entrega de mensajes.');
    box.append(title, summary);
    var issues = [].concat(validation.errors || [], validation.warnings || []);
    if (issues.length) {
      var list = node('ul');
      issues.slice(0, 12).forEach(function (issue) { list.append(node('li', issue.code && (validation.errors || []).includes(issue) ? 'is-error' : '', issue.message)); });
      box.append(list);
    }
    renderTrainingMeta();
  }

  function fillTraining(data) {
    var form = document.querySelector('[data-lana-training-form]');
    var training = data && data.draft ? data.draft : {};
    state.trainingSchema = Number(training.schema_version) || 1;
    if (!form) return;
    state.training = training;
    state.published = data.published || null;
    state.draftRevision = Number(data.draft_revision) || 0;
    state.publishedVersion = Number(data.published_version) || 0;
    state.dirty = false;
    form.elements.assistant_name.value = training.assistant && training.assistant.name || 'SMYL Asistente';
    form.elements.tone.value = training.assistant && training.assistant.tone || 'profesional';
    form.elements.welcome_message.value = training.assistant && training.assistant.welcome_message || '';
    form.elements.clinic_description.value = training.clinic && training.clinic.description || '';
    form.elements.location.value = training.clinic && training.clinic.location || '';
    form.elements.hours.value = training.clinic && training.clinic.hours || '';
    form.elements.specialties.value = training.clinic && training.clinic.specialties || '';
    form.elements.contact_channels.value = training.clinic && training.clinic.contact_channels || '';
    form.elements.access_info.value = training.clinic && training.clinic.access_info || '';
    form.elements.minor_policy.value = training.clinic && training.clinic.minor_policy || '';
    form.elements.languages.value = training.clinic && training.clinic.languages || 'Español';
    var operations = training.operations || {};
    form.elements.branches.value = operations.branches || '';
    form.elements.scheduling_rules.value = operations.scheduling_rules || '';
    form.elements.approved_promotions.value = operations.approved_promotions || '';
    form.elements.allowed_memory.value = operations.allowed_memory || '';
    form.elements.prohibited_memory.value = operations.prohibited_memory || '';
    form.elements.attention_objective.value = training.attention && training.attention.objective || '';
    form.elements.appointment_policy.value = training.attention && training.attention.appointment_policy || '';
    form.elements.pricing_policy.value = training.attention && training.attention.pricing_policy || '';
    form.elements.intake_questions.value = training.attention && training.attention.intake_questions || '';
    form.elements.handoff_rules.value = training.attention && training.attention.handoff_rules || '';
    ['cancellation_policy','payment_policy','invoice_policy','insurance_policy','followup_policy','emergency_policy','human_response_policy'].forEach(function (name) { form.elements[name].value = training.attention && training.attention[name] || ''; });
    form.elements.autonomy_level.value = String(Math.min(3, Math.max(1, Math.floor(Number(training.autonomy_level)) || 1)));
    renderAssistantLevels();
    renderRepeatRows('[data-service-list]', 'service', training.services || []);
    renderRepeatRows('[data-faq-list]', 'faq', training.faq || []);
    var editable = Boolean(state.status && state.status.connected && state.status.can_manage);
    form.querySelectorAll('input,textarea,select,button').forEach(function (control) { control.disabled = !editable; });
    renderValidation(data.validation || null);
    renderTrainingMeta();
    syncBranchTools();
    if (state.status && state.status.connected) enableCatalogAndFaqFilters(form);
    form.querySelectorAll('[data-train-nav]').forEach(function (control) { control.disabled = false; });
    updateTrainingSteps();
    contextStatus(state.draftRevision ? '' : 'Completa y guarda tu primer borrador.', '');
  }

  function enableCatalogAndFaqFilters(form) {
    // These controls only change which existing rows are visible, even in read-only mode.
    form.querySelectorAll('[data-faq-search],[data-faq-search-clear],.assistant-catalog-toggle').forEach(function (control) { control.disabled = false; });
  }

  function collectRepeatRows(selector, type) {
    return Array.from(document.querySelectorAll(selector + ' .connections-repeat-row')).map(function (row) {
      if (type === 'service') return { id: row.dataset.rowId, name: row.querySelector('[name="service_name"]').value.trim(), description: row.querySelector('[name="service_description"]').value.trim(), pricing_note: row.querySelector('[name="service_pricing"]').value.trim() };
      return { id: row.dataset.rowId, question: row.querySelector('[name="faq_question"]').value.trim(), answer: row.querySelector('[name="faq_answer"]').value.trim() };
    }).filter(function (item) { return type === 'service' ? (item.name || item.description || item.pricing_note) : (item.question || item.answer); });
  }

  function trainingFromForm() {
    var form = document.querySelector('[data-lana-training-form]');
    return {
      schema_version: 2,
      assistant: { name: form.elements.assistant_name.value.trim(), tone: form.elements.tone.value, welcome_message: form.elements.welcome_message.value.trim() },
      clinic: { description: form.elements.clinic_description.value.trim(), location: form.elements.location.value.trim(), hours: form.elements.hours.value.trim(), specialties: form.elements.specialties.value.trim(), contact_channels: form.elements.contact_channels.value.trim(), access_info: form.elements.access_info.value.trim(), minor_policy: form.elements.minor_policy.value.trim(), languages: form.elements.languages.value.trim() },
      services: collectRepeatRows('[data-service-list]', 'service'),
      faq: collectRepeatRows('[data-faq-list]', 'faq'),
      attention: { objective: form.elements.attention_objective.value.trim(), appointment_policy: form.elements.appointment_policy.value.trim(), pricing_policy: form.elements.pricing_policy.value.trim(), intake_questions: form.elements.intake_questions.value.trim(), handoff_rules: form.elements.handoff_rules.value.trim(), cancellation_policy: form.elements.cancellation_policy.value.trim(), payment_policy: form.elements.payment_policy.value.trim(), invoice_policy: form.elements.invoice_policy.value.trim(), insurance_policy: form.elements.insurance_policy.value.trim(), followup_policy: form.elements.followup_policy.value.trim(), emergency_policy: form.elements.emergency_policy.value.trim(), human_response_policy: form.elements.human_response_policy.value.trim() },
      operations: { branches: form.elements.branches.value.trim(), scheduling_rules: form.elements.scheduling_rules.value.trim(), approved_promotions: form.elements.approved_promotions.value.trim(), allowed_memory: form.elements.allowed_memory.value.trim(), prohibited_memory: form.elements.prohibited_memory.value.trim() },
      autonomy_level: Number(form.elements.autonomy_level.value),
    };
  }

  function markTrainingDirty() {
    state.dirty = true;
    state.editSeq = (state.editSeq || 0) + 1;
    scheduleTrainingAutosave();
    state.validation = null;
    renderValidation(null);
    renderTrainingMeta();
    if (state.autosaveFailed) contextStatus('El guardado automático está en pausa. Usa «Guardar borrador» para reintentar.', 'error');
    else contextStatus('Cambios sin guardar. El borrador se guarda automáticamente.', '');
  }

  async function loadTraining(force) {
    syncTrainingScope();
    var scope = trainingScope();
    if (!state.status || !state.status.connected || (state.trainingLoaded && !force)) return;
    if (state.dirty) { contextStatus('Conservamos tus cambios locales sin guardar.', ''); return false; }
    contextStatus('Cargando capacitación…', '');
    var trainingForm = document.querySelector('[data-lana-training-form]'), trainingSkeleton = null;
    if (trainingForm && window.SmylSkeleton) { trainingSkeleton = window.SmylSkeleton.node('form', { fields: 4, label: 'Cargando capacitación' }); trainingSkeleton.setAttribute('data-training-skeleton', ''); trainingForm.classList.add('is-sk-loading'); trainingForm.parentNode.insertBefore(trainingSkeleton, trainingForm); }
    var seq = state.editSeq || 0;
    try {
      var incoming = await trainingRequest('GET', 'training');
      assertTrainingScope(scope);
      if (state.dirty || (state.editSeq || 0) !== seq) {
        contextStatus('Conservamos tus cambios locales sin guardar.', '');
        return false;
      }
      fillTraining(incoming); state.trainingLoaded = true; renderTrainingMeta();
      await loadTrainingVersions(); assertTrainingScope(scope); refreshAutoFacts(true);
      assertTrainingScope(scope);
      // Capacitación vacía: se prellena sola con los datos de la clínica (una vez por sesión); todo queda editable.
      var blankForm = document.querySelector('[data-lana-training-form]');
      if (state.trainingLoaded && blankForm && !state.autofillTried && trainingIsBlank(blankForm)) { state.autofillTried = true; await runAutofill({ initial: true }); }
      renderAssistantControls();
      return true;
    } catch (error) {
      if (scope === trainingScope()) contextStatus(error.message, 'error');
      return false;
    } finally { if (trainingSkeleton) { trainingSkeleton.remove(); trainingForm.classList.remove('is-sk-loading'); } }
  }

  async function saveTrainingDraft(showSuccess) {
    if (state.draftSavePromise) return state.draftSavePromise;
    var pending = writeTrainingDraft(showSuccess);
    state.draftSavePromise = pending;
    try { return await pending; }
    finally { if (state.draftSavePromise === pending) state.draftSavePromise = null; }
  }

  async function writeTrainingDraft(showSuccess) {
    if (!state.dirty && state.draftRevision > 0) return state.training;
    var seq = state.editSeq || 0, scope = trainingScope();
    state.savingDraft = true;
    var button = document.querySelector('[data-save-training]');
    if (button) button.disabled = true;
    contextStatus('Guardando borrador…', '');
    try {
      var training = trainingFromForm();
      var data = await trainingRequest('PUT', 'draft', { training: training, expected_revision: state.draftRevision });
      var returned = data.draft || training;
      if (Number(returned.schema_version || 1) < 2 && ['clinic', 'attention', 'operations'].some(function (section) {
        return Object.keys(training[section] || {}).some(function (key) { return String(training[section][key] || '').trim() && returned[section] && returned[section][key] === undefined || String(training[section][key] || '').trim() && !returned[section]; });
      })) {
        state.draftRevision = Number(data.draft_revision); state.trainingSchema = Number(returned.schema_version) || 1;
        state.autosaveFailed = true; state.dirty = true; renderTrainingMeta();
        throw new Error('La conexión no conservó todos los ajustes. Tus cambios siguen en esta pantalla. Actualiza el servicio de mensajería antes de publicar.');
      }
      state.trainingSchema = Number(returned.schema_version) || 1;
      state.training = data.draft || training; state.draftRevision = Number(data.draft_revision); state.dirty = (state.editSeq || 0) !== seq; renderValidation(null); resetPreview(true); renderTrainingMeta();
      if (state.dirty) contextStatus('Hay cambios más recientes por guardar.', '');
      else if (showSuccess !== false) contextStatus('Borrador guardado. Todavía no cambia las respuestas a pacientes.', 'success');
      return state.training;
    } catch (error) {
      if (scope === trainingScope()) contextStatus(error.message, 'error');
      throw error;
    } finally {
      if (scope === trainingScope()) {
        state.savingDraft = false;
        if (button) button.disabled = !state.status || !state.status.connected || !state.status.can_manage;
        if (state.dirty && !state.autosaveFailed) scheduleTrainingAutosave();
      }
    }
  }

  // Guardado automático: unos segundos después de dejar de escribir (y al cambiar de etapa) se guarda el borrador, nunca la publicación.
  var AUTOSAVE_MS = 4000;
  function canAutosaveTraining() { return Boolean(state.status && state.status.connected && state.status.can_manage && state.trainingLoaded); }
  function scheduleTrainingAutosave(immediate) {
    if (!canAutosaveTraining()) return;
    clearTimeout(state.autosaveTimer);
    state.autosaveTimer = setTimeout(runTrainingAutosave, immediate ? 200 : AUTOSAVE_MS);
  }
  async function runTrainingAutosave() {
    if (state.restoringDraft) return;
    if (!state.dirty || state.savingDraft || state.autosaveFailed || !canAutosaveTraining()) return;
    var scope = trainingScope();
    try {
      await saveTrainingDraft(false);
      assertTrainingScope(scope);
      var now = new Date(), hh = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
      if (!state.dirty) contextStatus('Guardado automáticamente a las ' + hh + '. Todavía no cambia las respuestas a pacientes.', 'success');
    } catch (_) {
      if (scope !== trainingScope()) return;
      state.autosaveFailed = true;
      contextStatus('No se pudo guardar automáticamente. Usa «Guardar borrador» para reintentar.', 'error');
    }
  }
  function initTrainingAutosave() {
    window.addEventListener('beforeunload', function (event) {
      if (!state.dirty || !canAutosaveTraining()) return;
      event.preventDefault(); event.returnValue = '';
    });
  }

  async function saveTraining(event) {
    event.preventDefault();
    state.autosaveFailed = false;
    try { await saveTrainingDraft(true); } catch (error) {}
  }

  async function runValidation() {
    var scope = trainingScope();
    await refreshAutoFacts(true);
    assertTrainingScope(scope);
    await saveTrainingDraft(false);
    assertTrainingScope(scope);
    if (state.dirty) throw new Error('Hay cambios pendientes de guardar. Guarda el borrador y vuelve a revisar.');
    var revision = state.draftRevision, seq = state.editSeq || 0;
    contextStatus('Validando estructura y límites clínicos…', '');
    var data = await trainingRequest('POST', 'validate', { expected_revision: state.draftRevision });
    if (revision !== state.draftRevision || seq !== (state.editSeq || 0)) throw new Error('El borrador cambió durante la revisión. Vuelve a revisar la versión actual.');
    renderValidation(data);
    contextStatus(data.valid ? 'Validación aprobada. Revisa las recomendaciones o publica.' : 'Corrige los errores marcados antes de publicar.', data.valid ? 'success' : 'error');
    return data;
  }

  async function validateTraining() {
    var scope = trainingScope();
    var button = document.querySelector('[data-validate-training]');
    if (button) button.disabled = true;
    try { await runValidation(); }
    catch (error) { if (scope !== trainingScope()) return; if (error.payload && error.payload.validation) renderValidation(error.payload.validation); contextStatus(error.message, 'error'); }
    finally { if (scope === trainingScope() && button) button.disabled = !state.status || !state.status.connected || !state.status.can_manage; }
  }

  async function publishTraining() {
    if (state.publishing) return;
    state.publishing = true;
    var scope = trainingScope();
    var button = document.querySelector('[data-publish-training]');
    if (button) button.disabled = true;
    try {
      var validation = await runValidation();
      if (!validation.valid) return;
      var pending = trainingPlaceholders(document.querySelector('[data-lana-training-form]'));
      if (pending.length && !window.confirm('Todavía hay textos de ejemplo con [corchetes] sin completar. El asistente podría repetirlos a los pacientes. ¿Publicar de todas formas?')) return;
      if (!window.confirm('¿Publicar esta capacitación? La versión publicada comenzará a usarse en las respuestas nuevas del asistente a pacientes.')) return;
      contextStatus('Publicando la nueva versión…', '');
      var revision = state.draftRevision, seq = state.editSeq || 0, candidate = JSON.parse(JSON.stringify(state.training));
      if (!state.publishMutation || state.publishMutation.revision !== revision) state.publishMutation = { revision: revision, key: mutationKey() };
      var data = await trainingRequest('POST', 'publish', { expected_revision: revision }, state.publishMutation.key);
      state.publishMutation = null;
      state.published = data.published || candidate; state.publishedVersion = Number(data.published_version) || state.publishedVersion;
      state.dirty = seq !== (state.editSeq || 0) || state.draftRevision !== revision;
      renderTrainingMeta(); resetPreview();
      contextStatus('Versión ' + state.publishedVersion + ' publicada.' + (state.dirty ? ' Tus cambios posteriores siguen pendientes; no forman parte de esta publicación.' : ' Ya es la configuración activa con pacientes.'), 'success');
      await loadTrainingVersions();
    } catch (error) {
      if (scope !== trainingScope()) return;
      if (error.payload && error.payload.validation) renderValidation(error.payload.validation);
      contextStatus(error.message, 'error');
    } finally {
      if (scope !== trainingScope()) return;
      state.publishing = false;
      if (button) button.disabled = !state.status || !state.status.connected || !state.status.can_manage;
      if (state.dirty && !state.autosaveFailed) scheduleTrainingAutosave();
    }
  }

  async function loadTrainingVersions() {
    var scope = trainingScope();
    var wrap = document.querySelector('[data-training-versions]');
    if (!wrap || !state.status || !state.status.connected) return;
    try {
      var data = await trainingRequest('GET', 'versions');
      wrap.innerHTML = '';
      if (!data.versions || !data.versions.length) { wrap.append(node('p', '', 'Aún no hay versiones publicadas.')); return; }
      data.versions.forEach(function (item) {
        var row = node('div', 'connections-version-row');
        var detail = node('div');
        detail.append(node('strong', '', 'Versión ' + item.version), node('small', '', new Date(item.published_at).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' }) + ' · ' + String(item.content_hash || '').slice(0, 10)));
        row.append(detail);
        if (state.status.can_manage && Number(item.version) !== state.publishedVersion) {
          var restore = node('button', 'btn btn-secondary', 'Restaurar como borrador'); restore.type = 'button';
          restore.addEventListener('click', function () { restoreTraining(Number(item.version)); }); row.append(restore);
        } else if (Number(item.version) === state.publishedVersion) row.append(node('span', 'connections-version-active', 'Activa'));
        wrap.append(row);
      });
    } catch (error) { if (scope !== trainingScope()) return; wrap.innerHTML = ''; wrap.append(node('p', '', error.message)); }
  }

  async function restoreTraining(version) {
    var scope = trainingScope();
    if (state.restoringDraft || state.publishing || state.savingDraft || state.autofillBusy) {
      contextStatus('Espera a que termine la operación actual antes de restaurar.', ''); return;
    }
    if (!window.confirm('¿Restaurar la versión ' + version + ' como borrador? Se reemplazará el borrador actual, incluidos los cambios sin guardar. La versión activa con pacientes no cambiará hasta que vuelvas a publicar.')) return;
    var seq = state.editSeq || 0, form = document.querySelector('[data-lana-training-form]');
    state.restoringDraft = true; clearTimeout(state.autosaveTimer);
    if (form) form.inert = true;
    try {
      assertTrainingScope(scope);
      contextStatus('Restaurando versión ' + version + '…', '');
      var restored = await trainingRequest('POST', 'restore', { version: version, expected_revision: state.draftRevision }, mutationKey());
      assertTrainingScope(scope);
      state.draftRevision = Number(restored.draft_revision) || state.draftRevision;
      if ((state.editSeq || 0) !== seq) {
        state.dirty = true; state.autosaveFailed = true;
        contextStatus('Se restauró la versión en el servidor. Conservamos tus cambios posteriores aquí. Guardar borrador reemplazará la versión restaurada.', 'error'); return;
      }
      state.dirty = false;
      var loaded = await loadTraining(true); assertTrainingScope(scope);
      if (loaded === false) {
        state.autosaveFailed = true;
        contextStatus('Se restauró la versión en el servidor, pero no pudimos cargarla aquí. Revisa tus cambios antes de volver a guardar.', 'error'); return;
      }
      resetPreview(); contextStatus('Versión ' + version + ' restaurada como borrador. Revísala y publícala cuando esté lista.', 'success');
    } catch (error) { if (scope !== trainingScope()) return; contextStatus(error.message, 'error'); }
    finally {
      if (scope === trainingScope()) {
        state.restoringDraft = false;
        if (form) form.inert = false;
        if (state.dirty && !state.autosaveFailed) scheduleTrainingAutosave();
      }
    }
  }

  function previewStatus(text, tone) {
    var el = document.querySelector('[data-lana-preview-status]');
    if (!el) return;
    el.textContent = text || '';
    el.dataset.tone = tone || '';
  }

  function renderPreview() {
    var chat = document.querySelector('[data-lana-preview-chat]');
    if (!chat) return;
    if (!state.previewHistory.length) {
      chat.innerHTML = '<div class="connections-preview-empty"><span>S</span><div><strong>Conversación de prueba</strong><p>Escribe como paciente para revisar el tono, la información y cuándo el asistente debe pasar con una persona.</p></div></div>';
      return;
    }
    chat.innerHTML = '';
    // A signed image or video can finish loading after the initial scroll.
    // Follow its height only while the reader is still at the latest message.
    var bottom = 0;
    function alignPreview() {
      if (Math.abs(chat.scrollTop - bottom) > 3) return;
      chat.scrollTop = chat.scrollHeight;
      bottom = chat.scrollTop;
    }
    state.previewHistory.forEach(function (turn) {
      var row = node('div', 'connections-preview-turn connections-preview-turn--' + turn.role);
      var bubble = node('div', 'connections-preview-bubble');
      var label = node('small', '', turn.role === 'user' ? 'Paciente de prueba' : 'SMYL Asistente');
      bubble.append(label, node('p', '', turn.content));
      if (turn.requiresHuman) bubble.append(node('span', 'connections-preview-escalation', 'Requiere intervención humana'));
      if (turn.mediaCheck) {
        var check = node('div', 'assistant-media-preview');
        var auto = turn.mediaCheck.mode === 'match';
        check.append(node('strong', '', auto ? 'Envío automático previsto' : 'Archivos sugeridos al equipo'));
        var origin = turn.mediaCheck.contextual ? 'Se tomó en cuenta el mensaje anterior del paciente. ' : '';
        var explanation = auto
          ? 'Si el chat está activo y el archivo no se ha enviado recientemente, se compartiría en lugar de la respuesta de texto. Esta prueba no envía mensajes.'
          : turn.mediaCheck.mode === 'ambiguous' ? 'Coinciden varias reglas. El equipo elige qué compartir.'
          : turn.mediaCheck.mode === 'unknown' ? 'No se pudo verificar el envío automático. Revisa la regla en Materiales.'
          : 'El equipo revisa y envía el archivo. Esta prueba no envía mensajes.';
        check.append(node('p', '', turn.mediaCheck.error || (turn.mediaCheck.items.length ? origin + explanation : 'Ninguna regla activa coincide con este mensaje y canal.')));
        turn.mediaCheck.items.forEach(function (item) {
          check.append(node('strong', '', item.title));
          if (!auto || turn.mediaCheck.channel === 'whatsapp') check.append(node('p', '', item.reply_text));
          else check.append(node('p', '', 'En este canal se enviaría solo el archivo.'));
          if (item.url) {
            var media = node(item.kind === 'image' ? 'img' : item.kind === 'audio' ? 'audio' : 'video');
            if (item.kind === 'image') media.alt = item.title;
            else { media.controls = true; media.preload = 'metadata'; media.setAttribute('aria-label', item.title); if (item.kind === 'video') media.playsInline = true; }
            media.addEventListener(item.kind === 'image' ? 'load' : 'loadedmetadata', function () {
              if (chat.contains(media)) alignPreview();
            }, { once: true });
            media.addEventListener('error', function () {
              media.replaceWith(node('p', '', 'Esta vista previa no está disponible. Vuelve a probar el mensaje para actualizarla.'));
            }, { once: true });
            media.src = item.url; check.append(media);
          } else check.append(node('p', '', 'No se pudo abrir el archivo privado. Compruébalo en Materiales.'));
        });
        bubble.append(check);
      }
      row.append(bubble); chat.append(row);
    });
    chat.scrollTop = chat.scrollHeight;
    bottom = chat.scrollTop;
  }

  function resetPreview(preservePreparation) {
    state.previewGeneration = (state.previewGeneration || 0) + 1;
    state.previewRequest = null;
    if (preservePreparation !== true) {
      state.previewPreparation = null;
      var button = document.querySelector('[data-send-lana-preview]');
      if (button) button.disabled = !state.status || !state.status.connected || !state.status.can_manage;
    }
    state.previewHistory = [];
    var input = document.getElementById('lana-preview-message');
    if (input) input.value = '';
    previewStatus('', '');
    renderPreview();
    updateTrainingSteps();
  }

  async function previewMediaRules(message, channel, scope, previous, requiresHuman) {
    if (!window.sb || !window.sb.rpc) return { items: [], error: 'No se pudo comprobar la biblioteca de archivos.' };
    try {
      var context = window.SmylMediaContext;
      var request = context ? context.requestText(message, previous) : message;
      if (!request) return { items: [], error: '' };
      var result = await window.sb.rpc('smyl_suggest_media_reply', { p_message: request, p_channel: channel });
      assertTrainingScope(scope);
      if (result.error) return { items: [], error: 'No se pudieron comprobar las reglas de archivos. Revisa Materiales; la respuesta de texto se conserva.' };
      var matches = (result.data || []).filter(function (rule) {
        return rule.asset && rule.asset.split('/')[0] === String(window.tenantId) && (!context || context.matchesFormat(message, rule.asset));
      });
      var mode = 'none';
      if (!requiresHuman && matches.some(function (rule) { return rule.id; })) {
        var prediction;
        try {
          prediction = await window.sb.rpc('smyl_preview_auto_media', { p_message: request, p_channel: channel });
        } catch (_) { prediction = null; }
        assertTrainingScope(scope);
        mode = prediction && !prediction.error && prediction.data && prediction.data.status || 'unknown';
        if (mode === 'match') {
          var choice = matches.find(function (rule) { return rule.id === prediction.data.rule_id; });
          if (choice) matches = [choice]; else mode = 'unknown';
        }
      }
      var items = await Promise.all(matches.slice(0, 3).map(async function (rule) {
        var extension = String(rule.asset || '').split('.').pop().toLowerCase();
        var kind = /^(jpg|jpeg|png)$/.test(extension) ? 'image' : /^(mp3|m4a)$/.test(extension) ? 'audio' : extension === 'mp4' ? 'video' : '';
        var item = { title: String(rule.title || 'Archivo'), reply_text: String(rule.reply_text || ''), kind: kind, url: '' };
        if (!kind || !window.SmylMediaReplies) return item;
        try {
          var link = await window.sb.storage.from(window.SmylMediaReplies.bucket).createSignedUrl(rule.asset, 600);
          assertTrainingScope(scope);
          if (!link.error && link.data && /^https?:\/\//.test(link.data.signedUrl)) item.url = link.data.signedUrl;
        } catch (_) {}
        return item;
      }));
      assertTrainingScope(scope);
      return { items: items, error: '', mode: mode, channel: channel, contextual: request !== message.trim() };
    } catch (error) {
      assertTrainingScope(scope);
      return { items: [], error: 'La biblioteca no pudo verificarse. Puedes probar la regla desde Materiales.' };
    }
  }

  async function sendPreview(event) {
    event.preventDefault();
    var form = event.currentTarget;
    var input = form.elements.message;
    var button = form.querySelector('[data-send-lana-preview]');
    var source = document.querySelector('[data-preview-source]');
    var mode = source ? source.value : 'draft';
    var scope = trainingScope(), generation;
    var channelPicker = document.querySelector('[data-preview-channel]'), channel = channelPicker ? channelPicker.value : 'whatsapp';
    var message = input.value.trim();
    if (!message) { previewStatus('Escribe un mensaje de paciente para iniciar la prueba.', 'error'); input.focus(); return; }
    var preparation = {}; state.previewPreparation = preparation;
    button.disabled = true;
    try {
      if (mode === 'draft') await refreshAutoFacts(true);
      if (mode === 'draft' && (state.dirty || !state.draftRevision)) await saveTrainingDraft(false);
      if (mode === 'draft' && state.dirty) throw new Error('Guarda los cambios pendientes antes de probar esta versión.');
      assertTrainingScope(scope);
      if (state.previewPreparation !== preparation) return;
      if (source && source.value !== mode) return;
      if (channelPicker && channelPicker.value !== channel) return;
      generation = (state.previewGeneration || 0) + 1; state.previewGeneration = generation;
      state.previewPreparation = null;
      var historyForRequest = state.previewHistory.slice(-8).map(function (turn) { return { role: turn.role, content: turn.content }; });
      var turn = { role: 'user', content: message, created_at: new Date().toISOString(), channel: channel };
      state.previewHistory.push(turn);
      var previous = window.SmylMediaContext ? window.SmylMediaContext.previousPatientText(state.previewHistory, turn, { id: 'preview', channel: channel }) : '';
      input.value = ''; renderPreview(); previewStatus('El asistente está preparando una respuesta privada…', '');
      var data = await trainingRequest('POST', 'preview', { message: message, history: historyForRequest, mode: mode });
      if (generation !== state.previewGeneration || (source && source.value !== mode)) return;
      var mediaCheck = await previewMediaRules(message, channel, scope, previous, data.requires_human);
      if (generation !== state.previewGeneration || (source && source.value !== mode) || (channelPicker && channelPicker.value !== channel)) return;
      state.previewHistory.push({ role: 'assistant', mode: mode, revision: Number(data.config_version), hasReply: Boolean(String(data.reply || '').trim()), content: data.reply || 'No se recibió una respuesta.', requiresHuman: Boolean(data.requires_human), mediaCheck: mediaCheck });
      renderPreview(); updateTrainingSteps(); previewStatus((data.requires_human ? 'El asistente escalaría este caso a una persona. ' : '') + (mode === 'draft' ? 'Respuesta generada con el borrador r' + data.config_version + '.' : 'Respuesta generada con la versión publicada ' + data.config_version + '.'), 'success');
    } catch (error) {
      if (scope !== trainingScope() || (generation && generation !== state.previewGeneration) || (!generation && state.previewPreparation !== preparation)) return;
      if (state.previewHistory[state.previewHistory.length - 1] && state.previewHistory[state.previewHistory.length - 1].role === 'user') state.previewHistory.pop();
      renderPreview(); input.value = message; previewStatus(error.message || 'No se pudo probar la respuesta.', 'error');
    } finally {
      if (scope === trainingScope() && (generation ? generation === state.previewGeneration : state.previewPreparation === preparation)) {
        if (state.previewPreparation === preparation) state.previewPreparation = null;
        button.disabled = !state.status || !state.status.connected || !state.status.can_manage;
      }
    }
  }

  async function loadStatus(force) {
    syncTrainingScope();
    var scope = trainingScope();
    if (state.loading || (state.loaded && !force)) return;
    setBusy(true);
    try {
      renderStatus(await request('status'));
    } catch (error) {
      if (scope !== trainingScope()) return;
      setMessage(error.message || 'No se pudo consultar el estado de la mensajería.', 'error');
      var statusEl = document.querySelector('[data-lana-status]');
      if (statusEl) statusEl.textContent = 'No disponible';
    } finally {
      if (scope === trainingScope()) setBusy(false);
    }
  }

  async function reconcileConnectionStatus() {
    setMessage('La operación tardó, estamos comprobando el estado real…', '');
    try {
      var status = await request('status');
      renderStatus(status);
      return status;
    } catch (_) {
      return null;
    }
  }

  async function connect(event) {
    event.preventDefault();
    var input = document.getElementById('lana-link-code');
    var apiKey = input.value.trim();
    if (!apiKey) { setMessage('Pega el código de enlace proporcionado por soporte.', 'error'); input.focus(); return; }
    setBusy(true); setMessage('Validando el enlace seguro…', '');
    try {
      var status = await request('connect', { api_key: apiKey });
      renderStatus(status);
      setMessage('La mensajería quedó conectada de forma segura.', 'success');
    } catch (error) {
      setMessage(error.message || 'No se pudo conectar la mensajería.', 'error');
    } finally {
      input.value = '';
      input.type = 'password';
      var toggle = document.querySelector('[data-toggle-secret]');
      if (toggle) { toggle.textContent = 'Mostrar'; toggle.setAttribute('aria-label', 'Mostrar código'); }
      setBusy(false);
    }
  }

  async function provision() {
    setBusy(true); setMessage('Preparando la infraestructura de canales para esta clínica…', '');
    try {
      var status = await request('provision');
      renderStatus(status);
      setMessage('La mensajería quedó activa. Ya puedes conectar los canales de la clínica.', 'success');
    } catch (error) {
      if (error.isTimeout) {
        var reconciled = await reconcileConnectionStatus();
        if (reconciled && reconciled.connected) {
          setMessage('La mensajería sí quedó activa. Ya puedes conectar los canales de la clínica.', 'success');
          return;
        }
      }
      setMessage(error.message || 'No se pudo activar la mensajería.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setBusy(true); setMessage('Verificando la conexión segura…', '');
    try {
      var status = await request('verify');
      renderStatus(status);
      setMessage('Conexión verificada.', 'success');
    } catch (error) {
      if (error.isTimeout) {
        var reconciled = await reconcileConnectionStatus();
        if (reconciled && reconciled.connected) {
          setMessage('Conexión verificada.', 'success');
          return;
        }
      }
      if (error.statusData && error.statusData.estado) renderStatus(error.statusData);
      setMessage(error.message || 'La conexión requiere atención.', 'error');
    } finally {
      setBusy(false);
    }
  }

  function addMobileRow() {
    var rows = Array.from(document.querySelectorAll('.pam-row'));
    if (document.querySelector('[data-mobile-connections]')) return;
    var reference = rows.find(function (row) {
      var label = row.querySelector('.pam-row-label');
      return label && label.textContent.trim() === 'Marca y simulación';
    });
    if (!reference) return;
    var row = reference.cloneNode(true);
    row.dataset.mobileConnections = 'true';
    row.setAttribute('onclick', "pamIr('conexiones')");
    row.querySelector('.pam-row-label').textContent = 'Canales';
    var icon = row.querySelector('.pam-row-icon');
    if (icon) icon.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.1.1l2-2a5 5 0 0 0-7.1-7.1l-1.1 1.1"/><path d="M14 11a5 5 0 0 0-7.1-.1l-2 2a5 5 0 0 0 7.1 7.1l1.1-1.1"/></svg>';
    reference.after(row);
  }

  function init() {
    if (!window.TITULOS || !window.ir || document.getElementById('p-conexiones')) return;
    TITULOS.conexiones = 'Canales';
    var primary = document.querySelector('.pro-primary-nav');
    var button = connectionButton();
    if (primary) {
      var inbox = primary.querySelector('[onclick="ir(\'inbox\')"]');
      if (inbox) inbox.after(button); else primary.insertBefore(button, primary.children[1] || null);
    }
    var mobile = document.querySelector('.pro-mobile-nav');
    if (mobile && !mobile.querySelector('[onclick="ir(\'conexiones\')"]')) {
      var mobileButton = connectionButton();
      mobileButton.textContent = 'Canales';
      var mobileInbox = mobile.querySelector('[onclick="ir(\'inbox\')"]');
      if (mobileInbox) mobileInbox.after(mobileButton); else mobile.append(mobileButton);
    }

    var page = node('section', 'pantalla');
    page.id = 'p-conexiones';
    page.innerHTML = pageMarkup();
    if (window.SmylIaInterruptor) window.SmylIaInterruptor.mount(page.querySelector('[data-ia-interruptor-slot]'));
    document.querySelector('.contenido').append(page);
    page.querySelector('[data-connections-back-settings]').addEventListener('click', function () {
      if (window.SmylSettingsHub && typeof window.SmylSettingsHub.open === 'function') window.SmylSettingsHub.open('canales');
      else window.ir('configuracion');
    });
    page.querySelector('[data-media-training]').addEventListener('click', function () { window.SmylMediaReplies.openEditor(); });
    bindBranchTools(page);
    initTrainingSteps(page);
    initTrainingExamples(page);
    initAssistantFaqFilter(page);
    initTrainingAutosave();
    loadClinicBranches();
    page.querySelector('[data-lana-form]').addEventListener('submit', connect);
    page.querySelector('[data-provision-lana]').addEventListener('click', provision);
    page.querySelector('[data-retry-channels]').addEventListener('click', loadChannels);
    page.querySelectorAll('[data-connect-channel]').forEach(function (button) { button.addEventListener('click', channelAction); });
    page.querySelector('[data-disconnect-cancel]').addEventListener('click', function () { page.querySelector('[data-disconnect-dialog]').close(); });
    page.querySelector('[data-disconnect-confirm]').addEventListener('click', confirmDisconnect);
    page.querySelector('[data-unlink-lana]').addEventListener('click', openUnlinkDialog);
    page.querySelector('[data-unlink-cancel]').addEventListener('click', function () { page.querySelector('[data-unlink-dialog]').close(); });
    page.querySelector('[data-unlink-confirm]').addEventListener('click', confirmUnlink);
    var trainingForm = page.querySelector('[data-lana-training-form]');
    trainingForm.addEventListener('submit', saveTraining);
    trainingForm.addEventListener('input', markTrainingDirty);
    page.querySelector('[data-add-faq]').addEventListener('click', function () {
      var row = repeatRow('faq', { id: rowId('faq'), question: '', answer: '' });
      page.querySelector('[data-faq-list]').append(row);
      markTrainingDirty();
      row.querySelector('input').focus();
    });
    page.querySelector('[data-validate-training]').addEventListener('click', validateTraining);
    page.querySelector('[data-publish-training]').addEventListener('click', publishTraining);
    page.querySelector('[data-lana-preview-form]').addEventListener('submit', sendPreview);
    page.querySelector('[data-clear-lana-preview]').addEventListener('click', resetPreview);
    page.querySelector('[data-preview-source]').addEventListener('change', function () { resetPreview(); renderTrainingMeta(); });
    page.querySelector('[data-preview-channel]').addEventListener('change', resetPreview);
    page.querySelectorAll('[data-lana-scenario]').forEach(function (button) {
      button.addEventListener('click', function () {
        var input = document.getElementById('lana-preview-message');
        input.value = button.dataset.lanaScenario || '';
        input.focus(); previewStatus('Escenario listo. Presiona “Probar respuesta” cuando quieras usar IA.', '');
      });
    });
    page.querySelector('[data-verify-lana]').addEventListener('click', verify);
    page.querySelector('[data-toggle-secret]').addEventListener('click', function () {
      var input = document.getElementById('lana-link-code');
      var visible = input.type === 'text';
      input.type = visible ? 'password' : 'text';
      this.textContent = visible ? 'Mostrar' : 'Ocultar';
      this.setAttribute('aria-label', visible ? 'Mostrar código' : 'Ocultar código');
    });
    addMobileRow();

    document.addEventListener('click', function (event) {
      var card = event.target.closest('[data-level-card]');
      if (card) chooseLevel(card);
    });
    document.addEventListener('keydown', function (event) {
      var card = event.target.closest && event.target.closest('[data-level-card]');
      if (!card || ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].indexOf(event.key) < 0) return;
      event.preventDefault();
      var next = Math.min(3, Math.max(1, Number(card.dataset.levelCard) + (event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1)));
      var target = document.querySelector('[data-level-card="' + next + '"]');
      if (target) { chooseLevel(target); target.focus(); }
    });
    document.addEventListener('click', function (event) {
      if (event.target.closest('[data-autofill]')) { runAutofill({}); return; }
      if (event.target.closest('[data-autofill-redo]')) {
        if (window.confirm('Esto vuelve a llenar los campos autollenables con los datos actuales de tu clínica y reemplaza lo que hayas escrito en ellos (tus preguntas frecuentes propias se conservan). ¿Continuar?')) runAutofill({ overwrite: true });
      }
    });
    var trainingForm = document.querySelector('[data-lana-training-form]');
    if (trainingForm) trainingForm.addEventListener('input', function (event) { if (event.target && event.target.name && state.autoSeed && state.autoSeed[event.target.name]) renderAutofillBadges(); });
    renderAssistantControls();

    var previous = window.ir;
    window.ir = function (route) {
      previous(route);
      if (route === 'conexiones') loadStatus(true);
    };
  }

  window.SmylConnections = { loadStatus: loadStatus, openAssistantSection: openAssistantSection, assistantSection: assistantSection, connectAssistantPreview: connectAssistantPreview };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
