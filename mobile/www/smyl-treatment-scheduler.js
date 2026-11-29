/* SMYL · Citas del tratamiento: propone una cita por cada concepto aceptado y cargado de una cotización.
 * Se abre desde «Iniciar tratamiento» (Cobros y caja). Reutiliza los RPC de la Agenda: los horarios libres salen de
 * smyl_schedule_free_slots (horario del dentista, bloqueos, citas y sala), cada cita se crea con smyl_create_appointment
 * (que vuelve a validar todo en el servidor) y se liga a su concepto con smyl_link_appointment_quote_item.
 * Nada se agenda sin que la persona lo confirme, y lo que falle se queda en la lista para reintentarlo. */
(function () {
  'use strict';

  var GAPS = [[0, 'El mismo día si cabe'], [3, 'Cada 3 días'], [7, 'Cada semana'], [14, 'Cada 2 semanas'], [30, 'Cada mes']];
  var SEARCH_DAYS = 60;
  var state = null;

  function esc(value) { return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
  function rpc(name, args) {
    return Promise.resolve(window.sb.rpc(name, args)).then(function (res) { if (res && res.error) throw res.error; return res ? res.data : null; });
  }
  function select(table, columns, filters) {
    var query = window.sb.from(table).select(columns).eq('tenant_id', window.tenantId);
    (filters || []).forEach(function (f) { query = f[2] === 'in' ? query.in(f[0], f[1]) : query.eq(f[0], f[1]); });
    return Promise.resolve(query).then(function (res) { if (res && res.error) throw res.error; return (res && res.data) || []; });
  }
  function message(error) {
    var text = String(error && (error.message || error.error_description) || 'No se pudo completar la operación.');
    if (/traslapa|reservado|ya tiene|bloqueado|23P01|exclusion|no_overlap/i.test(text)) return 'Ese horario ya no está disponible.';
    if (/fuera del horario|disponibilidad/i.test(text)) return 'Está fuera del horario del dentista.';
    if (/permission|42501|permiso/i.test(text)) return 'Tu rol no permite agendar citas.';
    return text.slice(0, 160);
  }
  function localInput(date) { var d = new Date(date); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); }
  function dayLabel(date) { return new Intl.DateTimeFormat('es-MX', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(date); }
  function startOfDay(value) { var d = new Date(value); d.setHours(0, 0, 0, 0); return d; }
  function addDays(value, days) { var d = new Date(value); d.setDate(d.getDate() + days); return d; }
  function uuid() { return window.crypto && crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, function (c) { return (c ^ (Math.random() * 16) >> (c / 4)).toString(16); }); }

  function eligible(professional, serviceId, branchId) {
    var assigned = state.professionalServices.filter(function (x) { return x.professional_id === professional.id; });
    var canService = !assigned.length || assigned.some(function (x) { return x.service_id === serviceId; });
    var canBranch = !branchId || state.professionalBranches.some(function (x) { return x.professional_id === professional.id && x.branch_id === branchId; });
    return canService && canBranch;
  }
  function professionalsFor(row) { return state.professionals.filter(function (p) { return eligible(p, row.service.id, state.branchId); }); }

  function dialogEl() {
    var d = document.getElementById('treatment-scheduler-dialog');
    if (!d) { d = document.createElement('dialog'); d.id = 'treatment-scheduler-dialog'; d.className = 'treatment-scheduler-dialog'; document.body.append(d); }
    return d;
  }

  function render() {
    var d = dialogEl();
    var done = state.rows.filter(function (r) { return r.status === 'done'; }).length;
    var pending = state.rows.filter(function (r) { return r.include && r.status !== 'done'; });
    var ready = pending.filter(function (r) { return r.start; }).length;
    var branch = state.branches.find(function (b) { return b.id === state.branchId; });
    d.innerHTML = '<form class="treatment-scheduler" novalidate><header><span>CITAS DEL TRATAMIENTO</span><h2>' + esc(state.patientName || 'Paciente') + '</h2>'
      + '<p>Una cita por cada concepto aceptado. Elige con quién y cuándo, o deja que SMYL proponga el primer hueco libre de cada dentista. <strong>Nada se agenda hasta que confirmes.</strong></p></header>'
      + '<div class="treatment-scheduler-controls"><label>Sucursal<select name="branch">' + state.branches.map(function (b) { return '<option value="' + esc(b.id) + '"' + (b.id === state.branchId ? ' selected' : '') + '>' + esc(b.name) + '</option>'; }).join('') + '</select></label>'
      + '<label>Empezar el<input name="from" type="date" min="' + esc(localInput(new Date()).slice(0, 10)) + '" value="' + esc(state.from) + '"></label>'
      + '<label>Separar las citas<select name="gap">' + GAPS.map(function (g) { return '<option value="' + g[0] + '"' + (g[0] === state.gap ? ' selected' : '') + '>' + g[1] + '</option>'; }).join('') + '</select></label>'
      + '<button type="button" class="btn btn-secondary" data-propose' + (state.busy ? ' disabled' : '') + '>Proponer horarios</button></div>'
      + '<ol class="treatment-scheduler-rows">' + state.rows.map(function (r, i) {
        var pros = professionalsFor(r);
        if (r.status === 'done') return '<li data-state="done"><div><strong>✓ ' + esc(r.label) + '</strong><small>Agendada · ' + esc(dayLabel(r.start)) + ' · ' + esc(r.professionalName) + (r.linkNote ? ' · ' + esc(r.linkNote) : '') + '</small></div></li>';
        return '<li data-state="' + (r.error ? 'error' : r.start ? 'ready' : 'open') + '"><label class="treatment-scheduler-pick"><input type="checkbox" data-include="' + i + '"' + (r.include ? ' checked' : '') + '><span><strong>' + esc(r.label) + '</strong><small>' + (r.service.duration_minutes ? esc(r.service.duration_minutes) + ' min' : 'Duración por definir') + '</small></span></label>'
          + '<div class="treatment-scheduler-fields"><label>Con<select data-pro="' + i + '">' + (pros.length ? '' : '<option value="">Nadie disponible en esta sucursal</option>') + pros.map(function (p) { return '<option value="' + esc(p.id) + '"' + (p.id === r.professionalId ? ' selected' : '') + '>' + esc(p.display_name) + '</option>'; }).join('') + '</select></label>'
          + '<label>Fecha y hora<input type="datetime-local" data-start="' + i + '" value="' + (r.start ? esc(localInput(r.start)) : '') + '"></label></div>'
          + (r.error ? '<p class="treatment-scheduler-error" role="alert">' + esc(r.error) + '</p>' : r.start ? '<p class="treatment-scheduler-when">' + esc(dayLabel(r.start)) + '</p>' : '') + '</li>';
      }).join('') + '</ol>'
      + (state.skipped.length ? '<p class="treatment-scheduler-note">Sin servicio del catálogo (se agendan desde la Agenda): ' + esc(state.skipped.join(', ')) + '.</p>' : '')
      + '<p class="treatment-scheduler-status" role="status">' + esc(state.status || (branch ? '' : 'No hay sucursales activas.')) + '</p>'
      + '<div class="treatment-scheduler-actions"><button type="button" data-close>' + (done ? 'Terminar' : 'Cancelar') + '</button>' + (done ? '<button type="button" class="btn btn-secondary" data-go-agenda>Ver Agenda</button>' : '')
      + '<button type="submit" class="btn btn-primary"' + (state.busy || !ready ? ' disabled' : '') + '>' + (ready ? 'Agendar ' + ready + (ready === 1 ? ' cita' : ' citas') : 'Agendar') + '</button></div></form>';
    wire(d);
  }

  function wire(d) {
    var form = d.querySelector('form');
    d.querySelector('[data-close]').onclick = function () { d.close(); };
    var go = d.querySelector('[data-go-agenda]'); if (go) go.onclick = function () { d.close(); if (typeof window.ir === 'function') window.ir('agenda'); };
    form.elements.branch.onchange = function () { state.branchId = form.elements.branch.value; state.rows.forEach(function (r) { if (r.status !== 'done') { r.start = null; r.professionalId = firstPro(r); r.error = ''; } }); state.status = ''; render(); };
    form.elements.from.onchange = function () { state.from = form.elements.from.value || state.from; };
    form.elements.gap.onchange = function () { state.gap = Number(form.elements.gap.value) || 0; };
    d.querySelector('[data-propose]').onclick = propose;
    d.querySelectorAll('[data-include]').forEach(function (box) { box.onchange = function () { state.rows[+box.dataset.include].include = box.checked; render(); }; });
    d.querySelectorAll('[data-pro]').forEach(function (sel) { sel.onchange = function () { var r = state.rows[+sel.dataset.pro]; r.professionalId = sel.value; r.start = null; r.error = ''; render(); }; });
    d.querySelectorAll('[data-start]').forEach(function (input) { input.onchange = function () { var r = state.rows[+input.dataset.start]; r.start = input.value ? new Date(input.value) : null; r.error = ''; render(); }; });
    form.onsubmit = function (event) { event.preventDefault(); book(); };
  }

  function firstPro(row) { var list = professionalsFor(row); return list.length ? list[0].id : ''; }

  // Primer hueco libre de cada concepto, en orden, respetando la separación elegida.
  async function propose() {
    if (state.busy) return;
    state.busy = true; state.status = 'Buscando horarios libres…'; render();
    var cursor = startOfDay(state.from ? new Date(state.from + 'T00:00') : addDays(new Date(), 1));
    var found = 0;
    try {
      for (var i = 0; i < state.rows.length; i += 1) {
        var r = state.rows[i];
        if (r.status === 'done' || !r.include) continue;
        r.error = ''; r.start = null;
        if (!r.professionalId) { r.error = 'Elige con quién será.'; continue; }
        var rows = await rpc('smyl_schedule_free_slots', {
          p_service_id: r.service.id, p_from: cursor.toISOString(), p_to: addDays(cursor, SEARCH_DAYS).toISOString(), p_branch_id: state.branchId,
          p_professional_id: r.professionalId, p_room_id: null, p_extra_minutes: 0, p_exclude_appointment_id: null, p_limit: 1,
        });
        var slot = rows && rows[0];
        if (!slot) { r.error = 'No hay horarios libres en los próximos ' + SEARCH_DAYS + ' días. Elige otro dentista o ponlo a mano.'; continue; }
        r.start = new Date(slot.slot_start); r.roomId = slot.slot_room_id || null; found += 1;
        // La siguiente cita no se propone antes de esta: mismo día después de que termine, o N días después.
        cursor = state.gap === 0 ? new Date(slot.slot_end) : addDays(startOfDay(r.start), state.gap);
      }
      state.status = found ? 'Revisa los horarios y confirma. Puedes cambiar cualquiera a mano.' : 'No se encontró ningún horario libre.';
    } catch (error) { state.status = message(error); }
    state.busy = false; render();
  }

  async function book() {
    if (state.busy) return;
    var todo = state.rows.filter(function (r) { return r.include && r.status !== 'done' && r.start; });
    if (!todo.length) return;
    state.busy = true; state.status = 'Agendando…'; render();
    var ok = 0, failed = 0;
    for (var i = 0; i < todo.length; i += 1) {
      var r = todo[i];
      var id = r.appointmentId || (r.appointmentId = uuid());
      try {
        await rpc('smyl_create_appointment', {
          p_id: id, p_patient_id: state.patientId, p_professional_id: r.professionalId, p_service_id: r.service.id, p_branch_id: state.branchId,
          p_room_id: r.roomId || null, p_starts_at: r.start.toISOString(), p_notes: ('Parte del tratamiento: ' + r.label).slice(0, 300), p_source: 'accepted_proposal',
        });
      } catch (error) {
        // Un reintento con el mismo id no duplica: si la cita ya existe, se sigue con el enlace.
        if (!/duplicate|already exists|23505|ya existe/i.test(String(error && error.message))) { r.error = message(error); failed += 1; continue; }
      }
      r.status = 'done'; r.error = ''; r.professionalName = (state.professionals.find(function (p) { return p.id === r.professionalId; }) || {}).display_name || '';
      try { await rpc('smyl_link_appointment_quote_item', { p_appointment_id: id, p_proposal_id: r.proposalId, p_item_id: r.itemId }); }
      catch (_) { r.linkNote = 'no se ligó al concepto: lígala desde la cita'; }
      ok += 1;
    }
    state.busy = false;
    state.status = (ok ? ok + (ok === 1 ? ' cita agendada.' : ' citas agendadas.') : '') + (failed ? ' ' + failed + (failed === 1 ? ' no se pudo agendar: revisa su horario.' : ' no se pudieron agendar: revisa sus horarios.') : '');
    render();
    if (ok) {
      try { if (window.SmylSchedule && typeof window.SmylSchedule.reload === 'function') window.SmylSchedule.reload(); } catch (_) {}
      try { window.dispatchEvent(new CustomEvent('smyl:finance-updated')); } catch (_) {}
    }
  }

  /* options: { patientId, patientName, branchId, concepts:[{item_id, proposal_id, label, service_id}] } */
  async function open(options) {
    options = options || {};
    if (!window.sb || !window.tenantId || !options.patientId) return;
    var concepts = (options.concepts || []).filter(function (c) { return c && c.item_id && c.proposal_id; });
    if (!concepts.length) { window.alert('Este tratamiento no tiene conceptos cargados para agendar.'); return; }
    var d = dialogEl();
    d.innerHTML = '<div class="treatment-scheduler"><p class="treatment-scheduler-status" role="status">Preparando la agenda del tratamiento…</p></div>';
    if (!d.open) d.showModal();
    try {
      var serviceIds = concepts.map(function (c) { return c.service_id; }).filter(Boolean);
      var loaded = await Promise.all([
        select('smyl_branches', 'id,name,timezone,is_default,active', []),
        select('smyl_professionals', 'id,display_name,active', []),
        select('smyl_professional_services', 'professional_id,service_id', []),
        select('smyl_professional_branches', 'professional_id,branch_id', []),
        serviceIds.length ? select('smyl_services', 'id,name,patient_name,duration_minutes,active', [['id', serviceIds, 'in']]) : Promise.resolve([]),
      ]);
      var branches = loaded[0].filter(function (b) { return b.active; });
      state = {
        patientId: options.patientId, patientName: options.patientName || '', branches: branches,
        professionals: loaded[1].filter(function (p) { return p.active; }), professionalServices: loaded[2], professionalBranches: loaded[3],
        branchId: (branches.find(function (b) { return b.id === options.branchId; }) || branches.find(function (b) { return b.is_default; }) || branches[0] || {}).id || '',
        from: localInput(addDays(new Date(), 1)).slice(0, 10), gap: 7, rows: [], skipped: [], busy: false, status: '',
      };
      concepts.forEach(function (c) {
        var service = loaded[4].find(function (s) { return s.id === c.service_id && s.active; });
        if (!service) { state.skipped.push(c.label || 'Concepto'); return; }
        var row = { itemId: c.item_id, proposalId: c.proposal_id, label: String(c.label || service.patient_name || service.name).slice(0, 120), service: service, include: true, start: null, roomId: null, error: '', status: '', professionalId: '' };
        row.professionalId = firstPro(row);
        state.rows.push(row);
      });
      if (!state.rows.length) { d.close(); window.alert('Ninguno de los conceptos aceptados tiene un servicio activo del catálogo para agendar. Agéndalos desde la Agenda.'); return; }
      render();
    } catch (error) {
      d.innerHTML = '<div class="treatment-scheduler"><p class="treatment-scheduler-error" role="alert">' + esc(message(error)) + '</p><div class="treatment-scheduler-actions"><button type="button" data-close>Cerrar</button></div></div>';
      d.querySelector('[data-close]').onclick = function () { d.close(); };
    }
  }

  window.SmylTreatmentScheduler = Object.freeze({ open: open });
})();
