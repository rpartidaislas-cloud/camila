/* SMYL · Servicios y plantillas → pestaña «Plantillas de tratamiento».
 * Los modelos SMYL se personalizan creando una copia de la clínica. Las plantillas de
 * la clínica se editan con control de revisión y se retiran de forma reversible.
 * El precio nunca se guarda: se calcula con el catálogo y la sede vigentes. */
(function () {
  'use strict';
  var PT = window.SmylPlanTemplates;
  if (!PT) return;
  var host = null, ctx = null;
  var state = { loading: false, error: '', items: [], canCreate: false, canManage: false, query: '', show: 'active' };

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function btn(text, fn, cls) { var b = el('button', cls || 'catalog-plan-btn', text); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function money(v) { return Number(v).toLocaleString('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 }); }
  function priceOf(id) { return ctx && typeof ctx.prices === 'function' ? ctx.prices(id) : null; }
  function serviceOf(id) { return (ctx.services || []).filter(function (s) { return s.id === id; })[0] || null; }
  function activeServices() { return (ctx.services || []).filter(function (s) { return s.active && s.name; }); }
  function rpc(name, args) { return window.sb.rpc(name, args).then(function (r) { if (r && r.error) throw r.error; return r ? r.data : null; }); }
  function friendly(e) { return (e && e.message) || 'No se pudo completar. Revisa tu conexión e intenta de nuevo.'; }
  function shortDate(v) { if (!v) return ''; try { return new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(v)); } catch (_) { return ''; } }
  function parseTeeth(text) {
    var seen = {}, out = [];
    (String(text || '').match(/[1-8][1-8]/g) || []).forEach(function (t) { if (/^([1-4][1-8]|[5-8][1-5])$/.test(t) && !seen[t]) { seen[t] = true; out.push(t); } });
    return out;
  }

  async function load() {
    state.loading = true; state.error = ''; render();
    try {
      var data = await rpc('smyl_plan_templates_list');
      state.items = (data && data.items) || []; state.canCreate = !!(data && data.can_create); state.canManage = !!(data && data.can_manage);
    } catch (e) {
      state.items = []; state.canCreate = false;
      state.error = /does not exist|PGRST202|42883/.test(String(e && (e.code || e.message))) ? 'Las plantillas de tu clínica estarán disponibles en cuanto se active la actualización.' : friendly(e);
    }
    state.loading = false; render();
  }

  function summary(template) {
    var res = PT.resolve(template, ctx.services);
    var steps = res.steps.filter(function (st) { return st.service; }).map(function (st) { return { service_id: st.service.id, teeth: st.teeth }; });
    var total = PT.totalOf(steps, ctx.services, priceOf), unpriced = 0, minutes = 0;
    res.steps.forEach(function (st) { if (st.service) { if (priceOf(st.service.id) == null) unpriced++; minutes += Number(st.service.duration_minutes || 0); } });
    return { res: res, total: total, unpriced: unpriced, minutes: minutes };
  }
  function statusOf(template, sum) {
    if (template.archived) return { tone: 'off', label: 'Archivada' };
    if (sum.res.missing.length) return { tone: 'warn', label: sum.res.missing.length + (sum.res.missing.length === 1 ? ' servicio faltante' : ' servicios faltantes') };
    if (sum.unpriced) return { tone: 'warn', label: sum.unpriced + (sum.unpriced === 1 ? ' servicio sin precio' : ' servicios sin precio') };
    return { tone: 'ok', label: 'Lista para usar' };
  }
  function matches(template) {
    if (state.show === 'archived' && !template.archived) return false;
    if (state.show !== 'archived' && template.archived) return false;
    var q = state.query.trim().toLocaleLowerCase('es-MX');
    if (!q) return true;
    return (template.title + ' ' + (template.blurb || '')).toLocaleLowerCase('es-MX').includes(q);
  }

  function card(template) {
    var s = summary(template), status = statusOf(template, s), c = el('article', 'catalog-plan-card');
    c.dataset.state = status.tone;
    var head = el('div', 'catalog-plan-head'), titleBox = el('div', 'catalog-plan-title');
    titleBox.append(el('h3', '', template.title));
    if (template.custom && template.updatedAt) titleBox.append(el('small', '', 'Actualizada ' + shortDate(template.updatedAt)));
    head.append(titleBox, el('span', 'catalog-plan-badge' + (template.custom ? ' is-custom' : ''), template.custom ? (template.mine ? 'Tu plantilla' : 'De la clínica') : 'Biblioteca SMYL'));
    c.append(head);
    if (template.blurb) c.append(el('p', 'catalog-plan-blurb', template.blurb));
    var facts = el('div', 'catalog-plan-facts');
    facts.append(el('span', 'catalog-plan-status is-' + status.tone, status.label), el('span', '', template.steps.length + (template.steps.length === 1 ? ' servicio' : ' servicios')));
    if (s.minutes) facts.append(el('span', '', s.minutes + ' min aprox.'));
    c.append(facts);
    var ol = el('ol', 'catalog-plan-steps');
    s.res.steps.forEach(function (st) {
      var li = el('li', st.service ? '' : 'is-missing');
      li.append(el('span', '', st.label + (st.teeth.length ? ' · piezas ' + st.teeth.join(', ') : '') + (st.service ? '' : ' · falta en tu catálogo')));
      if (st.service) { var p = priceOf(st.service.id); li.append(el('small', '', p == null ? 'Sin precio' : money(p) + (st.service.pricing_mode === 'per_tooth' && !st.teeth.length ? ' / pieza' : ''))); }
      ol.append(li);
    });
    c.append(ol);
    var foot = el('div', 'catalog-plan-foot');
    var amount = s.res.items.length ? (s.total.complete ? '' : 'Desde ') + money(s.total.total) : 'Importe por completar';
    var total = el('div', 'catalog-plan-total' + (s.res.items.length ? '' : ' is-none'));
    total.append(el('small', '', 'Estimado vigente'), el('strong', '', amount)); foot.append(total);
    var actions = el('div', 'catalog-plan-actions');
    if (template.custom && template.canEdit) {
      if (!template.archived) actions.append(btn('Editar', function () { openEditor(template); }, 'catalog-plan-btn is-primary'));
      actions.append(btn(template.archived ? 'Restaurar' : 'Archivar', function () { archive(template, !template.archived); }, template.archived ? 'catalog-plan-btn' : 'catalog-plan-btn is-quiet'));
      if (!template.archived) actions.append(btn('Duplicar', function () { openEditor(template, true); }, 'catalog-plan-btn is-quiet'));
    } else if (!template.custom && state.canCreate) {
      actions.append(btn('Personalizar', function () { openEditor(template, true); }, 'catalog-plan-btn is-primary'));
    }
    foot.append(actions); c.append(foot);
    return c;
  }

  function renderToolbar() {
    var bar = el('div', 'catalog-plans-toolbar');
    var search = el('label', 'catalog-plans-search'); search.append(el('span', '', 'Buscar plantilla'));
    var input = el('input'); input.type = 'search'; input.placeholder = 'Ortodoncia, implante, limpieza…'; input.value = state.query;
    input.addEventListener('input', function () { state.query = input.value; renderLists(); }); search.append(input); bar.append(search);
    var filters = el('div', 'catalog-plans-filters'); filters.setAttribute('role', 'group'); filters.setAttribute('aria-label', 'Estado de las plantillas');
    [['active', 'Activas'], ['archived', 'Archivadas']].forEach(function (x) { var b = btn(x[1], function () { state.show = x[0]; render(); }, 'catalog-plan-filter'); b.setAttribute('aria-pressed', String(state.show === x[0])); filters.append(b); });
    bar.append(filters); return bar;
  }
  function renderLists() {
    if (!host) return;
    var area = host.querySelector('#catalog-plans-lists'); if (!area) return;
    area.replaceChildren();
    var own = state.items.map(PT.fromRow).filter(matches);
    var s1 = el('section', 'catalog-plans-section'); var h1 = el('header', 'catalog-plans-sectionhead');
    h1.append(el('div', '', state.show === 'archived' ? 'Archivadas' : 'Plantillas de mi clínica'), el('span', '', String(own.length))); s1.append(h1);
    if (own.length) { var g1 = el('div', 'catalog-plans-grid'); own.forEach(function (t) { g1.append(card(t)); }); s1.append(g1); }
    else s1.append(el('div', 'catalog-plans-empty', state.show === 'archived' ? 'No tienes plantillas archivadas.' : state.query ? 'No encontramos plantillas de tu clínica con esa búsqueda.' : state.canCreate ? 'Crea tu primera plantilla o personaliza una de la biblioteca SMYL.' : 'Tu clínica todavía no tiene plantillas propias.'));
    area.append(s1);
    if (state.show === 'active') {
      var system = PT.TEMPLATES.filter(matches), s2 = el('section', 'catalog-plans-section is-library'), h2 = el('header', 'catalog-plans-sectionhead');
      h2.append(el('div', '', 'Biblioteca SMYL'), el('span', '', String(system.length))); s2.append(h2);
      s2.append(el('p', 'catalog-plans-librarycopy', 'Modelos protegidos para empezar rápido. Personalízalos para convertirlos en plantillas de tu clínica.'));
      if (system.length) { var g2 = el('div', 'catalog-plans-grid'); system.forEach(function (t) { g2.append(card(t)); }); s2.append(g2); }
      else s2.append(el('div', 'catalog-plans-empty', 'No encontramos modelos con esa búsqueda.'));
      area.append(s2);
    }
  }

  function render() {
    if (!host) return;
    host.replaceChildren();
    var top = el('div', 'catalog-plans-top'), copy = el('div', 'catalog-plans-intro');
    copy.append(el('span', 'catalog-plans-kicker', 'PLANTILLAS DE TRATAMIENTO'), el('h2', '', 'Planes reutilizables, sin duplicar precios'), el('p', '', 'Ordena servicios una sola vez y aplícalos al plan de cada paciente. Los importes siempre se calculan con el catálogo vigente.'));
    top.append(copy); if (state.canCreate) top.append(btn('+ Nueva plantilla', function () { openEditor(null); }, 'btn btn-primary')); host.append(top);
    if (state.error) { var note = el('div', 'catalog-notice', state.error); note.dataset.tone = 'info'; host.append(note); }
    if (state.loading) { host.append(el('p', 'catalog-plans-empty', 'Preparando plantillas…')); return; }
    host.append(renderToolbar()); var lists = el('div'); lists.id = 'catalog-plans-lists'; host.append(lists); renderLists();
  }

  async function archive(template, archived) {
    var action = archived ? 'archivar' : 'restaurar';
    if (archived && !window.confirm('¿Archivar «' + template.title + '»?\n\nDejará de aparecer entre las plantillas activas, pero los pacientes que ya la usaron no cambiarán.')) return;
    try { await rpc('smyl_plan_template_archive', { p_id: template.rowId, p_archived: archived }); await load(); }
    catch (e) { window.alert('No se pudo ' + action + ': ' + friendly(e)); }
  }

  function openEditor(template, duplicate) {
    var editing = !!(template && template.custom && !duplicate), rowId = editing ? template.rowId : crypto.randomUUID(), initialRevision = editing ? template.revision : null;
    var steps = [], dirty = false;
    if (template) { PT.resolve(template, ctx.services).steps.forEach(function (st) { if (st.service) steps.push({ service_id: st.service.id, teeth: st.teeth.slice() }); }); }
    var dlg = el('dialog', 'catalog-dialog catalog-plan-dialog'), form = el('form'); form.method = 'dialog'; form.noValidate = true;
    var head = el('header', 'catalog-plan-dialoghead'), headCopy = el('div');
    headCopy.append(el('span', 'catalog-plans-kicker', editing ? 'PLANTILLA DE LA CLÍNICA' : 'NUEVA PLANTILLA'), el('h2', '', editing ? 'Editar plantilla' : duplicate ? 'Personalizar plantilla' : 'Nueva plantilla'), el('p', '', editing ? 'Los cambios se usarán únicamente en planes futuros.' : 'Crea una secuencia reutilizable; después podrás ajustarla para cada paciente.'));
    var close = btn('Cerrar', requestClose, 'catalog-plan-close'); close.setAttribute('aria-label', 'Cerrar editor'); head.append(headCopy, close); form.append(head);
    var body = el('div', 'catalog-plan-dialogbody'), main = el('div', 'catalog-plan-builder'), side = el('aside', 'catalog-plan-summary');
    var identity = el('section', 'catalog-plan-editorsection'); identity.append(el('h3', '', '1. Información básica'));
    var nameBox = el('label', 'catalog-plan-field'); nameBox.append(el('span', '', 'Nombre de la plantilla'));
    var name = el('input'); name.type = 'text'; name.maxLength = 80; name.placeholder = 'Ej. Ortodoncia completa'; name.required = true;
    name.value = template ? (duplicate ? (template.title + ' (mi versión)').slice(0, 80) : template.title) : ''; nameBox.append(name);
    var descBox = el('label', 'catalog-plan-field'); descBox.append(el('span', '', 'Descripción breve · opcional'));
    var desc = el('textarea'); desc.maxLength = 240; desc.rows = 2; desc.placeholder = 'Para qué casos sirve y qué objetivo tiene'; desc.value = template ? template.blurb || '' : ''; descBox.append(desc);
    identity.append(nameBox, descBox); main.append(identity);
    var sequence = el('section', 'catalog-plan-editorsection'); var seqHead = el('div', 'catalog-plan-listhead');
    seqHead.append(el('div', '', '2. Secuencia de servicios'), el('span', '', 'Usa las flechas para acomodar el orden clínico.'));
    var list = el('div', 'catalog-plan-editlist'), feedback = el('p', 'catalog-plan-feedback'); feedback.setAttribute('role', 'alert');
    var picker = el('div', 'catalog-plan-picker'), searchLabel = el('label'); searchLabel.append(el('span', '', 'Agregar servicio del catálogo'));
    var search = el('input'); search.type = 'search'; search.placeholder = 'Buscar limpieza, resina, brackets…'; search.setAttribute('aria-label', 'Buscar servicio');
    var results = el('div', 'catalog-plan-results'); searchLabel.append(search); picker.append(searchLabel, results); sequence.append(seqHead, list, picker, feedback); main.append(sequence);
    body.append(main, side); form.append(body);
    var actions = el('footer', 'catalog-plan-dialogactions'), cancel = btn('Cancelar', requestClose, 'btn btn-secondary');
    var save = btn(editing ? 'Guardar cambios' : 'Guardar plantilla', saveTemplate, 'btn btn-primary'); actions.append(cancel, save); form.append(actions); dlg.append(form); document.body.append(dlg);

    function markDirty() { dirty = true; }
    function requestClose() { if (!dirty || window.confirm('Tienes cambios sin guardar. ¿Quieres salir?')) dlg.close(); }
    dlg.addEventListener('cancel', function (e) { if (dirty) { e.preventDefault(); requestClose(); } });
    name.addEventListener('input', markDirty); desc.addEventListener('input', markDirty);
    function totals() {
      var t = PT.totalOf(steps, ctx.services, priceOf), minutes = 0, missingPrice = 0;
      steps.forEach(function (st) { var sv = serviceOf(st.service_id); if (!sv) return; minutes += Number(sv.duration_minutes || 0); if (priceOf(sv.id) == null) missingPrice++; });
      return { amount: t.total, complete: t.complete, minutes: minutes, missingPrice: missingPrice };
    }
    function drawSummary() {
      side.replaceChildren(); var t = totals();
      side.append(el('span', 'catalog-plans-kicker', 'RESUMEN'), el('h3', '', name.value.trim() || 'Nueva plantilla'));
      var metrics = el('div', 'catalog-plan-summarymetrics'), a = el('div'), b = el('div'), c = el('div');
      a.append(el('span', '', 'Servicios'), el('strong', '', String(steps.length))); b.append(el('span', '', 'Duración'), el('strong', '', t.minutes ? t.minutes + ' min' : 'Por calcular'));
      c.append(el('span', '', 'Importe estimado'), el('strong', '', steps.length ? (t.complete ? '' : 'Desde ') + money(t.amount) : '$0')); metrics.append(a, b, c); side.append(metrics);
      if (t.missingPrice) side.append(el('p', 'catalog-plan-summarywarn', t.missingPrice + (t.missingPrice === 1 ? ' servicio todavía no tiene precio.' : ' servicios todavía no tienen precio.')));
      side.append(el('p', 'catalog-plan-summarynote', 'Los precios se consultan en vivo. Editar esta plantilla no cambia planes ni cotizaciones anteriores.'));
      if (editing && template.updatedAt) side.append(el('small', 'catalog-plan-updated', 'Última actualización: ' + shortDate(template.updatedAt)));
    }
    function drawList() {
      list.replaceChildren(); if (!steps.length) list.append(el('div', 'catalog-plan-edit-empty', 'Agrega el primer servicio para construir la secuencia.'));
      steps.forEach(function (st, i) {
        var sv = serviceOf(st.service_id), row = el('article', 'catalog-plan-editrow'), info = el('div', 'catalog-plan-editinfo');
        info.append(el('b', '', sv ? (sv.patient_name || sv.name) : 'Servicio no disponible'));
        var p = sv ? priceOf(sv.id) : null, meta = [p == null ? 'Sin precio' : money(p) + (sv && sv.pricing_mode === 'per_tooth' ? ' por pieza' : '')];
        if (sv && sv.duration_minutes) meta.push(sv.duration_minutes + ' min'); info.append(el('small', '', meta.join(' · ')));
        var teethBox = el('label', 'catalog-plan-teethbox'); teethBox.append(el('span', '', 'Piezas predeterminadas · opcional'));
        var teeth = el('input', 'catalog-plan-teeth'); teeth.type = 'text'; teeth.placeholder = 'Ej. 13 12 11 21 22 23'; teeth.value = st.teeth.join(' '); teeth.setAttribute('aria-label', 'Piezas predeterminadas de ' + (sv ? sv.name : 'este paso'));
        teeth.addEventListener('change', function () { st.teeth = parseTeeth(teeth.value); teeth.value = st.teeth.join(' '); markDirty(); drawSummary(); }); teethBox.append(teeth);
        var ctl = el('div', 'catalog-plan-editctl');
        var up = btn('↑', function () { if (i > 0) { steps.splice(i - 1, 0, steps.splice(i, 1)[0]); markDirty(); redraw(); } }, 'catalog-plan-move'); up.setAttribute('aria-label', 'Subir ' + (sv ? sv.name : 'servicio')); up.disabled = i === 0;
        var down = btn('↓', function () { if (i < steps.length - 1) { steps.splice(i + 1, 0, steps.splice(i, 1)[0]); markDirty(); redraw(); } }, 'catalog-plan-move'); down.setAttribute('aria-label', 'Bajar ' + (sv ? sv.name : 'servicio')); down.disabled = i === steps.length - 1;
        var del = btn('Quitar', function () { steps.splice(i, 1); markDirty(); redraw(); }, 'catalog-plan-remove'); ctl.append(up, down, del);
        row.append(el('span', 'catalog-plan-num', String(i + 1)), info, teethBox, ctl); list.append(row);
      });
    }
    function drawResults() {
      results.replaceChildren(); var term = search.value.trim().toLocaleLowerCase('es-MX');
      if (!term) { results.hidden = true; return; } results.hidden = false;
      var shown = activeServices().filter(function (s) { return (s.name + ' ' + (s.patient_name || '')).toLocaleLowerCase('es-MX').includes(term); }).slice(0, 8);
      if (!shown.length) { results.append(el('p', 'catalog-plan-noresults', 'Ningún servicio activo coincide. Créalo primero en la pestaña Servicios.')); return; }
      shown.forEach(function (s) { var p = priceOf(s.id), b = el('button', 'catalog-plan-result'); b.type = 'button'; b.append(el('span', '', s.patient_name || s.name), el('small', '', (p == null ? 'Sin precio' : money(p)) + (s.duration_minutes ? ' · ' + s.duration_minutes + ' min' : '')));
        b.addEventListener('click', function () { if (steps.length >= 20) { feedback.textContent = 'Una plantilla lleva hasta 20 servicios.'; return; } feedback.textContent = ''; steps.push({ service_id: s.id, teeth: [] }); search.value = ''; markDirty(); redraw(); search.focus(); }); results.append(b); });
    }
    function redraw() { drawList(); drawSummary(); drawResults(); }
    search.addEventListener('input', drawResults); name.addEventListener('input', drawSummary);
    async function saveTemplate() {
      feedback.textContent = '';
      if (name.value.trim().length < 2) { feedback.textContent = 'Ponle un nombre de al menos dos caracteres.'; name.focus(); return; }
      if (!steps.length) { feedback.textContent = 'Agrega al menos un servicio.'; search.focus(); return; }
      save.disabled = true; save.textContent = 'Guardando…';
      try {
        await rpc('smyl_plan_template_save', { p_id: rowId, p_name: name.value.trim(), p_description: desc.value.trim(), p_steps: steps.map(function (x) { return { service_id: x.service_id, teeth: x.teeth }; }), p_expected_revision: initialRevision });
        dirty = false; dlg.close(); await load();
      } catch (e) { feedback.textContent = friendly(e); save.disabled = false; save.textContent = editing ? 'Guardar cambios' : 'Guardar plantilla'; }
    }
    dlg.addEventListener('close', function () { dlg.remove(); }); redraw(); dlg.showModal(); name.focus();
  }

  window.SmylPlanCatalog = Object.freeze({
    mount: function (node, context) { host = node; ctx = context; load(); },
    list: async function () { var data = await rpc('smyl_plan_templates_list'); return ((data && data.items) || []).filter(function (x) { return !x.archived_at; }); },
    save: function (id, name, description, steps) { return rpc('smyl_plan_template_save', { p_id: id, p_name: name, p_description: description, p_steps: steps, p_expected_revision: null }); }
  });
})();
