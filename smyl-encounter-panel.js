/* SMYL · Panel «Atenciones» dentro de Consulta (Ficha 360).
 * Muestra las atenciones del paciente y, al abrir una, sus bloques (clínico, evidencia, recetas, inventario, cobros). Cada bloque llega
 * del servidor con su propio permiso: uno sin acceso dice «Sin acceso», nunca «0». Lo histórico sin atención se lista aparte.
 * Todo texto del servidor se pinta con textContent. Si la migración no está aplicada, el panel se oculta y la ficha sigue igual. */
(function (root, factory) { var api = factory(); if (typeof module === 'object' && module.exports) module.exports = api; else root.SmylEncounterPanel = api; })(globalThis, function () {
  'use strict';
  var SOURCE = { appointment: 'Con cita', walk_in: 'Sin cita', consulta: 'Desde Consultorio', tratamiento: 'Desde Tratamiento', legacy: 'Histórica' };
  var NOTE = { initial: 'Nota inicial', progress: 'Evolución', procedure: 'Procedimiento', postoperative: 'Postoperatorio', emergency: 'Urgencia', consultation: 'Interconsulta' };
  var MOVEMENT = { consumption: 'Consumo', waste: 'Merma', transfer: 'Traspaso', receipt: 'Entrada', adjustment_in: 'Ajuste (+)', adjustment_out: 'Ajuste (−)', reversal: 'Reverso' };
  var open = {}; // `${tenant}:${patient}` → id de la atención abierta (para ligar el procedimiento que se registre)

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
      var links = d.links || [];
      return links.length ? links.map(function (l) { return (l.name || 'Estudio') + (l.context_type === 'procedure_execution' ? ' · del procedimiento' : ' · de la nota'); }) : ['Sin estudios ligados'];
    });
    block('prescriptions', 'Recetas', rx, function (d) {
      if (d.linked_by === 'none') return ['Sin cita: no hay receta que asociar'];
      var items = d.items || []; return items.length ? items.map(function (r) { return 'Folio ' + r.folio + (r.status === 'voided' ? ' (anulada)' : ''); }) : ['Sin recetas de esta atención'];
    });
    block('inventory', 'Inventario', inv, function (d) {
      if (d.linked_by === 'none') return ['Sin cita: no hay consumo que asociar'];
      var items = d.items || []; return items.length ? [plural(items.length, 'movimiento', 'movimientos') + ': ' + items.map(function (m) { return MOVEMENT[m.movement_type] || 'Movimiento'; }).join(', ')] : ['Sin consumos de esta atención'];
    });
    block('finance', 'Cobros', fin, function (d) {
      if (d.linked_by === 'none') return ['Sin cita: no hay cargos que asociar'];
      return [Number(d.charges) ? plural(Number(d.charges), 'cargo', 'cargos') + ' · ' + money(d.total) : 'Sin cargos de esta cita'];
    });
    return out;
  }

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  async function rpc(sb, name, args) { var r = await sb.rpc(name, args); if (r && r.error) throw r.error; return r ? r.data : null; }

  /* ctx: {tenant, patient, canWrite, sb?} */
  async function mount(host, ctx) {
    if (!host || !ctx || !ctx.patient) return;
    var sb = ctx.sb || globalThis.sb, key = ctx.tenant + ':' + ctx.patient, seq = (host._encSeq = (host._encSeq || 0) + 1);
    async function paint() {
      var data;
      try { data = await rpc(sb, 'smyl_patient_encounters', { p_patient_id: ctx.patient, p_limit: 20 }); }
      catch (e) { host.hidden = true; return; } // sin migración o sin permiso: la ficha sigue como estaba
      if (host._encSeq !== seq || !data) return;
      host.hidden = false; host.replaceChildren();
      var encs = data.encounters || [], without = data.without_encounter || [], current = encs.filter(function (e) { return e.status === 'open'; })[0];
      if (current) open[key] = current.id; else delete open[key];
      var head = el('div', 'p360-section-head'), title = el('div'); title.append(el('span', '', 'ATENCIONES'), el('h2', '', 'Atenciones del paciente'), el('p', '', 'Cada atención reúne lo que pasó ese día. Los datos de otros módulos se muestran solo si tu rol los permite.'));
      head.append(title);
      if (ctx.canWrite && !current) {
        var add = el('button', 'btn btn-primary', 'Abrir atención de hoy'); add.type = 'button';
        add.onclick = async function () {
          add.disabled = true;
          try { var E = globalThis.SmylEncounters; var enc = E && await E.open({ patientId: ctx.patient, source: 'consulta' }); if (!enc) throw new Error('No se pudo abrir la atención. Si tienes varias sucursales, ábrela desde una cita.'); await paint(); }
          catch (e) { add.disabled = false; note.textContent = (e && e.message) || 'No se pudo abrir la atención.'; }
        };
        head.append(add);
      }
      var note = el('p', 'p360-readonly'); note.setAttribute('role', 'status');
      var card = el('div', 'p360-enc-list');
      if (!encs.length) card.append(el('div', 'p360-empty', 'Todavía no hay atenciones registradas.'));
      encs.forEach(function (e) { card.append(row(e)); });
      host.append(head, note, card);
      if (without.length) {
        var det = el('details', 'p360-enc-legacy'), sum = el('summary', '', 'Sin atención asociada (' + without.length + ')');
        det.append(sum, el('p', 'p360-readonly', 'Notas anteriores que no se registraron dentro de una atención. Siguen siendo válidas; solo no están agrupadas.'));
        without.forEach(function (n) { det.append(el('div', 'p360-enc-line', (NOTE[n.note_type] || 'Nota') + ' · ' + (n.status === 'signed' ? 'firmada' : 'borrador') + ' · ' + when(n.created_at))); });
        host.append(det);
      }
      function row(e) {
        var art = el('article', 'p360-enc'), top = el('div', 'p360-enc-top'), label = el('div');
        label.append(el('strong', '', when(e.opened_at)), el('small', '', ' · ' + (SOURCE[e.source] || 'Atención') + ' · ' + (e.status === 'open' ? 'Abierta' : 'Cerrada') + ' · ' + plural(Number(e.notes) || 0, 'nota', 'notas')));
        var actions = el('div', 'p360-enc-actions'), see = el('button', '', 'Ver'); see.type = 'button'; see.setAttribute('aria-expanded', 'false'); actions.append(see);
        if (ctx.canWrite && e.status === 'open') {
          var close = el('button', '', 'Cerrar atención'); close.type = 'button';
          close.onclick = async function () { close.disabled = true; try { await rpc(sb, 'smyl_close_encounter', { p_encounter_id: e.id }); if (globalThis.SmylEncounters) globalThis.SmylEncounters.forgetKey(ctx.patient, e.appointment_id || null); await paint(); } catch (err) { close.disabled = false; note.textContent = (err && err.message) || 'No se pudo cerrar la atención.'; } };
          actions.append(close);
        }
        top.append(label, actions); art.append(top);
        var body = el('div', 'p360-enc-body'); body.hidden = true; art.append(body);
        var studies = null;
        async function loadBody() {
          body.replaceChildren(el('p', 'p360-readonly', 'Cargando…'));
          try {
            var ov = await rpc(sb, 'smyl_encounter_overview', { p_encounter_id: e.id }); body.replaceChildren(); body.dataset.loaded = '1';
            blocks(ov).forEach(function (b) {
              var s = el('section', 'p360-enc-block'); if (b.restricted) s.dataset.restricted = 'true'; s.append(el('h3', '', b.title)); b.lines.forEach(function (l) { s.append(el('p', '', l)); });
              if (b.key === 'clinical' && ctx.canWrite) ((ov.clinical && ov.clinical.performances) || []).forEach(function (p) { s.append(linkStudy(p)); });
              body.append(s);
            });
          } catch (err) { body.replaceChildren(el('p', 'p360-readonly', (err && err.message) || 'No se pudo cargar la atención.')); }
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
    await paint();
  }
  function openEncounterId(tenant, patient) { return open[tenant + ':' + patient] || null; }
  return { mount: mount, blocks: blocks, openEncounterId: openEncounterId };
});
