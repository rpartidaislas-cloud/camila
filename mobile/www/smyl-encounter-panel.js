/* SMYL · Panel «Atenciones» dentro de Consulta (Ficha 360).
 * Muestra las atenciones del paciente y, al abrir una, sus bloques (clínico, evidencia, recetas, inventario, cobros). Cada bloque llega
 * del servidor con su propio permiso: uno sin acceso dice «Sin acceso», nunca «0». Lo histórico sin atención se lista aparte.
 * Todo texto del servidor se pinta con textContent. Si la migración no está aplicada, el panel se oculta y la ficha sigue igual. */
(function (root, factory) { var api = factory(); if (typeof module === 'object' && module.exports) module.exports = api; else root.SmylEncounterPanel = api; })(globalThis, function () {
  'use strict';
  var SOURCE = { legacy: 'Anterior (sin registrar como consulta)', appointment: 'Con cita', walk_in: 'Sin cita', consulta: 'Desde Consultorio', tratamiento: 'Desde Tratamiento', legacy: 'Histórica' };
  var NOTE = { initial: 'Nota inicial', progress: 'Evolución', procedure: 'Procedimiento', postoperative: 'Postoperatorio', emergency: 'Urgencia', consultation: 'Interconsulta' };
  var MOVEMENT = { consumption: 'Consumo', waste: 'Merma', transfer: 'Traspaso', receipt: 'Entrada', adjustment_in: 'Ajuste (+)', adjustment_out: 'Ajuste (−)', reversal: 'Reverso' };
  var KIND = { allergy_records: 'Alergia', condition_records: 'Condición', medication_records: 'Medicamento', family_notes: 'Antecedentes familiares', soft_tissue: 'Tejidos blandos', tmj: 'ATM', other: 'Otros' };
  var ORIGIN = { professional: 'persona', dictation: 'dictado', ai: 'IA' };
  var POLICY = { self_confirm: 'Quien propone un cambio puede confirmarlo él mismo, con una confirmación explícita que queda registrada.', double_review: 'Siempre otra persona con permiso de aprobación debe confirmar.' };
  var open = {}; // `${tenant}:${patient}` → id de la consulta abierta (para ligar el procedimiento que se registre)

  var EVIDENCE_KIND = { radiograph: 'Radiografía', photograph: 'Fotografía', document: 'Documento' };
  function day(v) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '')); if (!m) return ''; try { return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }); } catch (e) { return ''; } }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function money(v) { return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 }).format(Number(v) || 0); }
  function when(v) { try { return new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(v)); } catch (e) { return ''; } }

  /* Función pura: del resumen del servidor a bloques listos para pintar. `restricted` nunca se confunde con «vacío». */
  function blocks(ov) {
    var o = ov || {}, out = [], c = o.clinical || {}, ev = o.evidence || {}, rx = o.prescriptions || {}, inv = o.inventory || {}, fin = o.finance || {};
    function block(key, title, d, fn) { out.push(d.restricted ? { key: key, title: title, restricted: true, lines: ['Sin acceso a este bloque'] } : { key: key, title: title, restricted: false, lines: fn(d) }); }
    block('clinical', 'Clínico', c, function (d) {
      var lines = [], notes = d.notes || [], perf = d.performances || [], signed = notes.filter(function (n) { return n.status === 'signed'; }).length;
      lines.push(notes.length ? plural(notes.length, 'nota', 'notas') + ' (' + signed + ' firmada' + (signed === 1 ? '' : 's') + ')' : 'Sin notas en esta atención');
      notes.forEach(function (n) {
        var ctx = n.status === 'signed' && (n.history_revision != null || n.background_revision != null) ? ' · con historia v' + (n.history_revision == null ? '—' : n.history_revision) + ' y antecedentes v' + (n.background_revision == null ? '—' : n.background_revision) : '';
        lines.push((NOTE[n.note_type] || 'Nota') + ' · ' + (n.status === 'signed' ? 'firmada' : 'borrador') + ctx);
      });
      perf.forEach(function (p) { lines.push('Realizado: ' + (p.sites && p.sites.length ? p.sites.join(', ') : 'procedimiento') + (p.kind === 'legacy_execution' ? ' (histórico)' : '')); });
      return lines;
    });
    block('evidence', 'Evidencia', ev, function (d) {
      var links = d.links || [], lines = links.map(function (l) { return (l.name || 'Estudio') + (l.context_type === 'procedure_execution' ? ' · del procedimiento' : l.context_type === 'encounter' ? ' · capturado en la consulta' : ' · de la nota'); });
      /* Fase 3: lo ligado a la atención desde Imágenes y estudios (vínculo, no copia). Una fuente que ya no existe se dice, no se oculta. */
      (o.encounter_evidence && o.encounter_evidence.items || []).forEach(function (x) {
        if (!x.available) { lines.push('Evidencia ligada no disponible (archivada o reemplazada)'); return; }
        lines.push([EVIDENCE_KIND[x.kind] || 'Archivo', x.label || '', x.date ? day(x.date) : ''].filter(Boolean).join(' · '));
      });
      return lines.length ? lines : ['Sin estudios ligados'];
    });
    block('prescriptions', 'Recetas', rx, function (d) {
      if (d.linked_by === 'none') return ['Sin cita: no hay receta que asociar'];
      var items = d.items || []; return items.length ? items.map(function (r) { return 'Folio ' + r.folio + (r.status === 'voided' ? ' (anulada)' : ''); }) : ['Sin recetas de esta consulta'];
    });
    block('inventory', 'Inventario', inv, function (d) {
      if (d.linked_by === 'none') return ['Sin cita: no hay consumo que asociar'];
      var items = d.items || []; return items.length ? [plural(items.length, 'movimiento', 'movimientos') + ': ' + items.map(function (m) { return MOVEMENT[m.movement_type] || 'Movimiento'; }).join(', ')] : ['Sin consumos de esta consulta'];
    });
    block('finance', 'Cobros', fin, function (d) {
      if (d.linked_by === 'none') return ['Sin cita: no hay cargos que asociar'];
      return [Number(d.charges) ? plural(Number(d.charges), 'cargo', 'cargos') + ' · ' + money(d.total) : 'Sin cargos de esta cita'];
    });
    return out;
  }

  /* Una propuesta en una línea legible; nunca HTML. */
  function proposalText(p) {
    var d = p.payload || {}, what = p.op === 'append_text' ? (d.text || '') : (d.substance || d.name || '');
    var extra = p.op === 'add_record' ? [d.reaction, d.dose, d.frequency, d.status].filter(Boolean).join(' · ') : '';
    return (KIND[p.field] || 'Cambio') + ': ' + what + (extra ? ' (' + extra + ')' : '');
  }
  function uuid() { try { if (globalThis.crypto && globalThis.crypto.randomUUID) return globalThis.crypto.randomUUID(); } catch (e) {} return '00000000-0000-4000-8000-' + String(Date.now()).padStart(12, '0').slice(-12); }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  async function rpc(sb, name, args) { var r = await sb.rpc(name, args); if (r && r.error) throw r.error; return r ? r.data : null; }

  /* Datos compartidos: una sola lectura por paciente para las tres vistas (hoy, historial y antecedentes). */
  var cache = {}, mounted = {};
  function loadData(sb, ctx) {
    var k = ctx.tenant + ':' + ctx.patient, c = cache[k];
    if (c && Date.now() - c.at < 2500) return c.p;
    var p = (async function () {
      var data = await rpc(sb, 'smyl_patient_encounters', { p_patient_id: ctx.patient, p_limit: 20 }), props = [];
      try { var pr = await sb.from('smyl_history_proposals').select('id,field,op,payload,origin,proposed_by,proposed_at').eq('tenant_id', ctx.tenant).eq('patient_id', ctx.patient).eq('status', 'proposed').order('proposed_at', { ascending: false }).limit(20); props = (pr && pr.data) || []; } catch (e) { props = []; }
      var policy = null;
      try { policy = await rpc(sb, 'smyl_get_clinical_policy', {}); } catch (e) { policy = null; } // sin migración: se usa la regla anterior del servidor
      return { data: data, props: props, policy: policy };
    })();
    cache[k] = { at: Date.now(), p: p };
    p.catch(function () { delete cache[k]; });
    return p;
  }
  /* Tras cualquier cambio se vuelven a leer y a pintar las tres vistas, para que «hoy», el historial y los antecedentes no se contradigan. */
  async function repaintAll(key) {
    delete cache[key];
    mounted[key] = (mounted[key] || []).filter(function (m) { return m.host.isConnected; });
    for (var i = 0; i < mounted[key].length; i++) await mounted[key][i].paint();
  }
  function hideHost(host) { var w = host.closest && host.closest('[data-p360-hideable]'); (w || host).hidden = true; }
  function showHost(host) { var w = host.closest && host.closest('[data-p360-hideable]'); (w || host).hidden = false; }

  /* ctx: {tenant, patient, canWrite, canApprove, actor, mode: 'today' | 'history' | 'proposals', sb?, onReviewProposals?} */
  async function mount(host, ctx) {
    if (!host || !ctx || !ctx.patient) return;
    var sb = ctx.sb || globalThis.sb, key = ctx.tenant + ':' + ctx.patient, mode = ctx.mode || 'history', seq = (host._encSeq = (host._encSeq || 0) + 1);
    var note = el('p', 'p360-readonly'); note.setAttribute('role', 'status');
    async function paint() {
      var loaded;
      try { loaded = await loadData(sb, ctx); }
      catch (e) { hideHost(host); return; } // sin migración o sin permiso: la ficha sigue como estaba
      var data = loaded && loaded.data, props = (loaded && loaded.props) || [], policy = (loaded && loaded.policy) || null;
      if (host._encSeq !== seq || !data) return;
      showHost(host); host.replaceChildren();
      note = el('p', 'p360-readonly'); note.setAttribute('role', 'status');
      var legacy = data.legacy || [], closedNoRecord = data.closed_without_record || [], encs = data.encounters || [], without = data.without_encounter || [], current = encs.filter(function (e) { return e.status === 'open'; })[0];
      if (current) open[key] = current.id; else delete open[key];
      var again = function () { return repaintAll(key); };
      if (mode === 'today') return paintToday();
      if (mode === 'proposals') return paintProposals();
      return paintHistory();

      /* Estado de la consulta de hoy y aviso de cambios pendientes (la tarjeta con los botones la arma la Ficha). */
      function paintToday() {
        var line = el('div', 'p360-today-line');
        if (current) {
          line.append(el('span', 'p360-today-dot'), el('span', '', 'Consulta abierta · ' + when(current.opened_at) + ' · ' + plural(Number(current.notes) || 0, 'nota', 'notas')));
          if (ctx.canWrite) { var close = el('button', 'p360-enc-linkbtn', 'Terminar consulta'); close.type = 'button'; close.dataset.encWrapUp = ''; close.onclick = function () { openWrapUp(sb, ctx, current, again); }; line.append(close); }
        } else {
          line.append(el('span', 'p360-today-dot is-off'), el('span', '', 'Sin consulta abierta · se abre sola al guardar la primera nota o procedimiento'));
          if (ctx.canWrite) {
            var add = el('button', 'p360-enc-linkbtn', 'Abrir consulta de hoy'); add.type = 'button';
            add.onclick = async function () { add.disabled = true; try { var E = globalThis.SmylEncounters; var enc = E && await E.open({ patientId: ctx.patient, source: 'consulta' }); if (!enc) throw new Error('No se pudo abrir la consulta. Si tienes varias sucursales, ábrela desde una cita.'); await again(); } catch (e) { add.disabled = false; note.textContent = (e && e.message) || 'No se pudo abrir la consulta.'; } };
            line.append(add);
          }
        }
        host.append(line);
        if (props.length) {
          var warn = el('div', 'p360-today-warn'); warn.append(el('span', '', plural(props.length, 'cambio propuesto', 'cambios propuestos') + ' a los antecedentes por confirmar (aún no son parte de la historia).'));
          if (ctx.onReviewProposals) { var go = el('button', 'p360-enc-linkbtn', 'Revisar'); go.type = 'button'; go.onclick = function () { ctx.onReviewProposals(); }; warn.append(go); }
          host.append(warn);
        }
        host.append(note);
      }

      /* Antecedentes propuestos (vive en Historia clínica). */
      function paintProposals() {
        var notify = function () { if (ctx.onProposals) { try { ctx.onProposals(props.length); } catch (e) {} } };
        /* Sin nada por confirmar la sección no existe; solo aparece al proponer («Más → Proponer cambio») o si hay propuestas. */
        if (!props.length && !host._proposing) { hideHost(host); notify(); return; }
        var section = el('section', 'p360-enc-props'), ptitle = el('h3', '', props.length ? plural(props.length, 'cambio por confirmar', 'cambios por confirmar') : 'Proponer un cambio');
        ptitle.id = 'p360-hc-proposals-t';
        section.append(ptitle);
        if (props.length) section.append(el('p', 'p360-readonly', 'Aún no son parte de la historia: una persona con permiso de aprobación debe confirmarlos.'));
        var why = el('details', 'p360-enc-why'); why.append(el('summary', '', '¿Qué es esto?'),
          el('p', 'p360-readonly', 'Nada cambia en los antecedentes hasta que una persona con permiso de aprobación lo confirme. Lo que sale de un dictado o de IA también necesita esa confirmación. El origen que se muestra es el declarado al proponer; no cambia quién puede confirmar.'));
        if (policy && policy.history_proposal_review) {
          var rule = el('p', 'p360-enc-rule'); rule.append(el('strong', '', 'Regla de la clínica: '), document.createTextNode(POLICY[policy.history_proposal_review] || ''));
          if (policy.can_manage) {
            var other = policy.history_proposal_review === 'self_confirm' ? 'double_review' : 'self_confirm', sw = el('button', 'p360-enc-linkbtn', other === 'double_review' ? 'Exigir siempre a otra persona' : 'Permitir confirmar lo propio'); sw.type = 'button';
            sw.onclick = async function () { sw.disabled = true; try { await rpc(sb, 'smyl_set_clinical_policy', { p_history_proposal_review: other }); await again(); } catch (err) { sw.disabled = false; note.textContent = (err && err.message) || 'No se pudo cambiar la regla.'; } };
            rule.append(' ', sw);
          }
          why.append(rule);
        }
        section.append(why);
        props.forEach(function (p) {
          var line = el('div', 'p360-enc-prop'), mine = !!(ctx.actor && p.proposed_by === ctx.actor);
          line.append(el('span', '', proposalText(p) + ' — origen declarado: ' + (ORIGIN[p.origin] || '—') + (mine ? ' (tuya)' : '')));
          var acts = el('span', 'p360-enc-actions');
          function act(label, fn) { var b = el('button', '', label); b.type = 'button'; b.onclick = async function () { b.disabled = true; try { await fn(); await again(); } catch (err) { b.disabled = false; note.textContent = (err && err.message) || 'No se pudo completar la acción.'; } }; acts.append(b); }
          if (ctx.canApprove) {
            var blocked = mine && policy && policy.history_proposal_review === 'double_review';
            if (blocked) acts.append(el('small', '', 'Necesita a otra persona'));
            else act('Confirmar', function () {
              var args = { p_id: p.id, p_decision: 'confirm', p_note: '' };
              if (mine && policy) {
                if (!globalThis.confirm('Vas a confirmar un cambio que tú mismo propusiste. Quedará registrado como auto-confirmado. ¿Continuar?')) return Promise.resolve();
                args.p_acknowledge_self = true;
              }
              return rpc(sb, 'smyl_decide_history_proposal', args);
            });
            act('Rechazar', function () { return rpc(sb, 'smyl_decide_history_proposal', { p_id: p.id, p_decision: 'reject', p_note: '' }); });
          }
          if (mine) act('Retirar', function () { return rpc(sb, 'smyl_withdraw_history_proposal', { p_id: p.id }); });
          line.append(acts); section.append(line);
        });
        if (ctx.canWrite && host._proposing) {
          var form = el('div', 'p360-enc-link'), kind = el('select'), input = el('input'), send = el('button', '', 'Proponer'); send.type = 'button';
          kind.setAttribute('aria-label', 'Tipo de antecedente'); [['allergy_records', 'Alergia'], ['condition_records', 'Condición'], ['medication_records', 'Medicamento']].forEach(function (k) { var o = el('option', '', k[1]); o.value = k[0]; kind.append(o); });
          input.type = 'text'; input.maxLength = 120; input.placeholder = 'Ej. Penicilina'; input.setAttribute('aria-label', 'Qué se propone agregar');
          send.onclick = async function () {
            var v = String(input.value || '').trim(); if (!v) { note.textContent = 'Escribe qué se propone agregar.'; return; }
            send.disabled = true;
            try { host._proposing = false; await rpc(sb, 'smyl_propose_history_change', { p_patient_id: ctx.patient, p_source_note_id: null, p_target: 'history', p_op: 'add_record', p_field: kind.value, p_payload: kind.value === 'allergy_records' ? { substance: v } : { name: v }, p_origin: 'professional', p_idempotency_key: uuid(), p_encounter_id: open[key] || null }); await again(); }
            catch (err) { send.disabled = false; note.textContent = (err && err.message) || 'No se pudo proponer el cambio.'; }
          };
          form.append(kind, input, send); section.append(form);
          var cancel = el('button', 'p360-enc-linkbtn', 'Cancelar'); cancel.type = 'button'; cancel.onclick = function () { host._proposing = false; again(); }; section.append(cancel);
        }
        host.append(section, note); notify();
      }

      /* Historial de consultas (plegado en la Ficha): reales, anteriores, citas sin registro y notas sin consulta. */
      function paintHistory() {
        var card = el('div', 'p360-enc-list');
        if (!encs.length && !legacy.length) card.append(el('div', 'p360-empty', 'Todavía no hay consultas registradas.'));
        else if (!encs.filter(function (e) { return e.has_content !== false || e.status === 'open'; }).length && !legacy.length) card.append(el('div', 'p360-empty', 'Todavía no hay consultas con registros.'));
        var shown = encs.filter(function (e) { return e.has_content !== false || e.status === 'open'; }), hiddenEmpty = encs.length - shown.length;
        shown.forEach(function (e) { card.append(row(e)); });
        legacy.forEach(function (g) { card.append(row({ virtual: true, id: null, appointment_id: g.appointment_id, opened_at: g.starts_at, source: 'legacy', status: 'closed', notes: g.notes })); });
        host.append(note, card);
        if (hiddenEmpty) {
          var ed = el('details', 'p360-enc-legacy'); ed.append(el('summary', '', 'Consultas sin registros (' + hiddenEmpty + ')'), el('p', 'p360-readonly', 'Se abrieron pero no tienen notas, procedimientos, recetas, consumos ni estudios. Se conservan; solo no se muestran en la lista.'));
          encs.filter(function (e) { return e.has_content === false && e.status !== 'open'; }).forEach(function (e) { ed.append(el('div', 'p360-enc-line', when(e.opened_at) + ' · ' + (SOURCE[e.source] || 'Consulta'))); });
          host.append(ed);
        }
        if (closedNoRecord.length) {
          var cd = el('details', 'p360-enc-legacy'); cd.append(el('summary', '', 'Citas cerradas sin registro clínico (' + closedNoRecord.length + ')'), el('p', 'p360-readonly', 'La cita quedó como terminada, pero no hay nota ni consulta. No se convierten en procedimientos realizados: si ocurrió algo clínico, abre una consulta desde esa cita.'));
          closedNoRecord.forEach(function (c) { cd.append(el('div', 'p360-enc-line', when(c.starts_at))); });
          host.append(cd);
        }
      if (ctx.canApprove) {
        var rd = el('details', 'p360-enc-legacy'), rbody = el('div'); rd.append(el('summary', '', 'Estado de los datos anteriores (equipo clínico)'), rbody);
        rd.ontoggle = async function () {
          if (!rd.open || rd.dataset.loaded) return; rbody.replaceChildren(el('p', 'p360-readonly', 'Cargando…'));
          try {
            var r = await rpc(sb, 'smyl_consulta_migration_report', {}); rd.dataset.loaded = '1'; rbody.replaceChildren();
            [['Notas', r.notes.total + ' (' + r.notes.signed + ' firmadas, ' + r.notes.draft + ' borradores)'], ['Notas sin consulta', String(r.notes.without_encounter)],
             ['Procedimientos firmados sin ejecución', String(r.notes.signed_procedure_without_execution)], ['Cirugías firmadas sin consentimiento en la nota', String(r.notes.signed_surgery_without_consent)],
             ['Borradores de procedimiento con datos inválidos', String(r.notes.draft_procedure_with_invalid_block)], ['Citas terminadas sin nota', String(r.appointments.completed_without_note)],
             ['Citas ligadas a un concepto sin realización firmada (bajan del avance)', String(r.appointments.completed_linked_to_concept_without_performance)],
             ['Realizaciones (firmadas / históricas)', r.performances.performed + ' / ' + r.performances.legacy_execution], ['Consultas (abiertas / total)', r.encounters.open + ' / ' + r.encounters.total], ['Propuestas de antecedentes pendientes', String(r.proposals_pending)]
            ].forEach(function (f) { rbody.append(el('div', 'p360-enc-line', f[0] + ': ' + f[1])); });
          } catch (err) { rbody.replaceChildren(el('p', 'p360-readonly', (err && err.message) || 'No se pudo cargar el informe.')); }
        };
        host.append(rd);
      }
        if (without.length) {
          var det = el('details', 'p360-enc-legacy'), sum = el('summary', '', 'Sin consulta asociada (' + without.length + ')');
          det.append(sum, el('p', 'p360-readonly', 'Notas anteriores que no se registraron dentro de una consulta. Siguen siendo válidas; solo no están agrupadas.'));
          without.forEach(function (n) { det.append(el('div', 'p360-enc-line', (NOTE[n.note_type] || 'Nota') + ' · ' + (n.status === 'signed' ? 'firmada' : 'borrador') + ' · ' + when(n.created_at))); });
          host.append(det);
        }
      }
      function row(e) {
        var art = el('article', 'p360-enc'), top = el('div', 'p360-enc-top'), label = el('div');
        label.append(el('strong', '', when(e.opened_at)), el('small', '', ' · ' + (SOURCE[e.source] || 'Consulta') + ' · ' + (e.status === 'open' ? 'Abierta' : 'Cerrada') + ' · ' + plural(Number(e.notes) || 0, 'nota', 'notas')));
        var actions = el('div', 'p360-enc-actions'), see = el('button', '', 'Ver'); see.type = 'button'; see.setAttribute('aria-expanded', 'false'); actions.append(see);
        if (ctx.canWrite && e.status === 'open') {
          var close = el('button', '', 'Cerrar consulta'); close.type = 'button';
          close.onclick = async function () { close.disabled = true; try { await rpc(sb, 'smyl_close_encounter', { p_encounter_id: e.id }); if (globalThis.SmylEncounters) globalThis.SmylEncounters.forgetKey(ctx.patient, e.appointment_id || null); await again(); } catch (err) { close.disabled = false; note.textContent = (err && err.message) || 'No se pudo cerrar la consulta.'; } };
          actions.append(close);
        }
        top.append(label, actions); art.append(top);
        var body = el('div', 'p360-enc-body'); body.hidden = true; art.append(body);
        var studies = null;
        async function loadBody() {
          body.replaceChildren(el('p', 'p360-readonly', 'Cargando…'));
          try {
            var ov = await (e.virtual ? rpc(sb, 'smyl_appointment_clinical_overview', { p_patient_id: ctx.patient, p_appointment_id: e.appointment_id }) : rpc(sb, 'smyl_encounter_overview', { p_encounter_id: e.id }));
            // Fase 3: evidencia ligada desde Imágenes y estudios. Sin la migración o sin bloque de evidencia, el panel sigue igual.
            if (!e.virtual && ov && !(ov.evidence && ov.evidence.restricted)) { try { var linked = await rpc(sb, 'smyl_encounter_evidence_summary', { p_encounter_id: e.id }); if (linked) ov = Object.assign({}, ov, { encounter_evidence: linked }); } catch (err) { /* opcional */ } }
            body.replaceChildren(); body.dataset.loaded = '1';
            blocks(ov).forEach(function (b) {
              var s = el('section', 'p360-enc-block'); if (b.restricted) s.dataset.restricted = 'true'; s.append(el('h3', '', b.title)); b.lines.forEach(function (l) { s.append(el('p', '', l)); });
              if (b.key === 'clinical' && ctx.canWrite) ((ov.clinical && ov.clinical.performances) || []).forEach(function (p) { s.append(linkStudy(p)); });
              body.append(s);
            });
          } catch (err) { body.replaceChildren(el('p', 'p360-readonly', (err && err.message) || 'No se pudo cargar la consulta.')); }
        }
        /* Liga un estudio ya subido a la realización: es un vínculo, no se duplica el archivo. */
        function linkStudy(p) {
          var wrap = el('div', 'p360-enc-link'), btn = el('button', '', 'Ligar estudio a ' + (p.sites && p.sites.length ? p.sites.join(', ') : 'este procedimiento')); btn.type = 'button';
          btn.onclick = async function () {
            btn.disabled = true;
            try {
              if (!studies) { var r = await sb.from('smyl_clinical_evidence_studies').select('id,display_name,status').eq('tenant_id', ctx.tenant).eq('patient_id', ctx.patient).in('status', ['draft', 'ready', 'under_review']).order('created_at', { ascending: false }).limit(30); if (r && r.error) throw r.error; studies = r.data || []; }
              if (!studies.length) { btn.textContent = 'No hay estudios disponibles para ligar'; return; }
              var sel = el('select'); sel.setAttribute('aria-label', 'Estudio a ligar'); studies.forEach(function (x) { var o = el('option', '', x.display_name || 'Estudio'); o.value = x.id; sel.append(o); });
              var ok = el('button', '', 'Ligar'); ok.type = 'button';
              ok.onclick = async function () { ok.disabled = true; try { await rpc(sb, 'smyl_link_procedure_evidence_v1', { p_execution_id: p.execution_id, p_study_id: sel.value, p_relationship: 'supports' }); await loadBody(); } catch (err) { ok.disabled = false; note.textContent = (err && err.message) || 'No se pudo ligar el estudio.'; } };
              wrap.replaceChildren(sel, ok);
            } catch (err) { btn.disabled = false; note.textContent = (err && err.message) || 'No se pudieron leer los estudios.'; }
          };
          wrap.append(btn); return wrap;
        }
        see.onclick = async function () {
          var show = body.hidden; body.hidden = !show; see.setAttribute('aria-expanded', String(show)); see.textContent = show ? 'Ocultar' : 'Ver';
          if (show && !body.dataset.loaded) await loadBody();
        };
        return art;
      }
    }
    (mounted[key] = mounted[key] || []).push({ host: host, paint: paint });
    await paint();
  }
  /* «Terminar consulta»: la lista corta que se revisa antes de cerrar (nota, procedimiento, cobro, siguiente cita). Función pura para poder probarla.
   * ov = smyl_encounter_overview (o null si no se pudo leer); x = {account: {due} | null, financeKnown, nextAppointment: texto | null, hasNext}.
   * No bloquea: cada fila dice qué falta; terminar se permite aunque falte algo. Un bloque sin permiso dice «Sin acceso». */
  function wrapUpItems(ov, x) {
    x = x || {}; var items = [];
    if (!ov) return [{ key: 'error', state: 'info', title: 'No se pudo revisar la consulta', detail: 'Puedes terminarla de todos modos.' }];
    var clinical = ov.clinical || {}, notes = clinical.notes || [], perf = clinical.performances || [], drafts = notes.filter(function (n) { return n.status === 'draft'; }).length;
    if (!notes.length) items.push({ key: 'note', state: 'todo', title: 'Sin nota en esta consulta', detail: 'Escribe la nota de lo que hiciste hoy.', action: 'note' });
    else if (drafts) items.push({ key: 'note', state: 'todo', title: plural(drafts, 'nota sin firmar', 'notas sin firmar'), detail: 'Se queda como borrador en «Por terminar» hasta que la firmes.', action: 'drafts' });
    else items.push({ key: 'note', state: 'done', title: notes.length === 1 ? 'Nota firmada' : plural(notes.length, 'nota firmada', 'notas firmadas') });
    if (perf.length) items.push({ key: 'procedure', state: 'done', title: plural(perf.length, 'procedimiento registrado', 'procedimientos registrados') });
    else items.push({ key: 'procedure', state: 'todo', title: 'Sin procedimientos registrados', detail: 'Si hoy no hubo procedimiento, no hace falta.', action: 'procedure' });
    var fin = ov.finance || {};
    if (fin.restricted) items.push({ key: 'charge', state: 'locked', title: 'Cobro', detail: 'Sin acceso' });
    else if (x.account && Number(x.account.due) > 0) items.push({ key: 'charge', state: 'todo', title: 'Cobrar ' + money(x.account.due), detail: 'Saldo pendiente del paciente.', action: 'charge' });
    else if (x.account) items.push({ key: 'charge', state: 'done', title: 'Sin saldo pendiente' });
    else items.push({ key: 'charge', state: 'info', title: 'Cobro', detail: 'Revisa el saldo en el Resumen del paciente.' });
    if (x.hasNext === false) items.push({ key: 'next', state: 'todo', title: 'Sin próxima cita', detail: 'Agenda la siguiente cita si el tratamiento sigue.', action: 'schedule' });
    else if (x.nextAppointment) items.push({ key: 'next', state: 'done', title: 'Próxima cita: ' + x.nextAppointment });
    return items;
  }
  async function openWrapUp(sb, ctx, current, done) {
    var doc = globalThis.document, dlg = el('dialog', 'p360-wrap'), title = el('h2', '', 'Antes de terminar'), list = el('ul', 'p360-wrap-list'), status = el('p', 'p360-readonly');
    title.id = 'p360-wrap-title'; dlg.setAttribute('aria-labelledby', title.id); status.setAttribute('role', 'status');
    var head = el('div', 'p360-wrap-head'); head.append(el('span', 'p360-wrap-eyebrow', 'Consulta de hoy · ' + when(current.opened_at)), title, el('p', '', 'Revisa estas cosas. Lo que falte lo puedes hacer ahora.'));
    list.append(el('li', 'p360-wrap-loading', 'Revisando la consulta…'));
    var foot = el('div', 'p360-wrap-foot'), hint = el('small', '', 'Puedes terminar aunque falte algo.'), stay = el('button', 'btn btn-secondary', 'Seguir en la consulta'), finish = el('button', 'btn btn-primary', 'Terminar consulta');
    stay.type = 'button'; finish.type = 'button'; foot.append(hint, stay, finish);
    dlg.append(head, list, status, foot); doc.body.append(dlg);
    var closed = false, closeDlg = function () { if (closed) return; closed = true; try { if (dlg.open && dlg.close) dlg.close(); } catch (e) {} dlg.remove(); };
    dlg.addEventListener('close', closeDlg); dlg.addEventListener('click', function (e) { if (e.target === dlg) closeDlg(); });
    stay.onclick = closeDlg;
    finish.onclick = async function () {
      finish.disabled = true; stay.disabled = true; status.textContent = '';
      try { await rpc(sb, 'smyl_close_encounter', { p_encounter_id: current.id }); if (globalThis.SmylEncounters) globalThis.SmylEncounters.forgetKey(ctx.patient, current.appointment_id || null); closeDlg(); await done(); }
      catch (err) { finish.disabled = false; stay.disabled = false; status.textContent = (err && err.message) || 'No se pudo terminar la consulta.'; }
    };
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
    finish.focus();
    var ov = null; try { ov = await rpc(sb, 'smyl_encounter_overview', { p_encounter_id: current.id }); } catch (e) { ov = null; }
    if (closed) return;
    var extra = {};
    try { extra.account = typeof ctx.account === 'function' ? ctx.account() : null; } catch (e) { extra.account = null; }
    try { if (typeof ctx.nextAppointment === 'function') { extra.nextAppointment = ctx.nextAppointment(); extra.hasNext = !!extra.nextAppointment; } } catch (e) {}
    var ACTIONS = { note: ['Escribir nota', ctx.onNewNote], drafts: ['Ir a la nota', ctx.onOpenDrafts], procedure: ['Registrar procedimiento', ctx.onNewProcedure], charge: ['Cobrar', ctx.onCharge], schedule: ['Agendar', ctx.onSchedule] };
    list.replaceChildren();
    wrapUpItems(ov, extra).forEach(function (it) {
      var li = el('li', 'p360-wrap-item'); li.dataset.state = it.state; li.dataset.key = it.key;
      var mark = el('span', 'p360-wrap-mark', it.state === 'done' ? '✓' : ''); mark.setAttribute('aria-hidden', 'true');
      var txt = el('div', 'p360-wrap-text'); txt.append(el('strong', '', it.title)); if (it.detail) txt.append(el('small', '', it.detail));
      li.append(mark, txt);
      var a = it.action && ACTIONS[it.action];
      if (a && typeof a[1] === 'function' && ctx.canWrite !== false) { var b = el('button', 'btn btn-secondary', a[0]); b.type = 'button'; b.onclick = function () { closeDlg(); a[1](); }; li.append(b); }
      list.append(li);
    });
  }
  function openEncounterId(tenant, patient) { return open[tenant + ':' + patient] || null; }
  return { mount: mount, repaint: function (tenant, patient) { return repaintAll(tenant + ':' + patient); }, startProposing: function (tenant, patient) { (mounted[tenant + ':' + patient] || []).forEach(function (m) { if (m.host && m.host.hasAttribute('data-p360-proposals')) m.host._proposing = true; }); return repaintAll(tenant + ':' + patient); }, blocks: blocks, wrapUpItems: wrapUpItems, openEncounterId: openEncounterId, proposalText: proposalText, ORIGIN: ORIGIN };
});
