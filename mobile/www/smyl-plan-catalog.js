/* SMYL · Servicios y planes → pestaña «Planes».
 * Lista los planes tipo (los de la clínica y los del sistema), y permite crear, editar, duplicar y borrar los de la clínica.
 * Cada paso es un servicio del catálogo; el precio nunca se guarda: se calcula con el catálogo vigente.
 * Los permisos los decide la base de datos (smyl_plan_template_*); aquí solo se muestra lo que se puede hacer. */
(function () {
  'use strict';
  var PT = window.SmylPlanTemplates;
  if (!PT) return;
  var host = null, ctx = null, state = { loading: false, error: '', items: [], canCreate: false, canManage: false };

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function btn(text, fn, cls) { var b = el('button', cls || 'catalog-plan-btn', text); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function money(v) { return Number(v).toLocaleString('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 }); }
  function priceOf(id) { return ctx && typeof ctx.prices === 'function' ? ctx.prices(id) : null; }
  function serviceOf(id) { return (ctx.services || []).filter(function (s) { return s.id === id; })[0] || null; }
  function activeServices() { return (ctx.services || []).filter(function (s) { return s.active && s.name; }); }
  function rpc(name, args) {
    return window.sb.rpc(name, args).then(function (r) { if (r && r.error) throw r.error; return r ? r.data : null; });
  }
  function friendly(e) { return (e && e.message) || 'No se pudo completar. Revisa tu conexión e intenta de nuevo.'; }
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
      // Sin la migración o sin permiso de lectura: se siguen mostrando los del sistema.
      state.items = []; state.canCreate = false; state.error = /does not exist|PGRST202|42883/.test(String(e && (e.code || e.message))) ? 'Los planes de tu clínica estarán disponibles en cuanto se active la actualización.' : friendly(e);
    }
    state.loading = false; render();
  }

  function summary(template) {
    var res = PT.resolve(template, ctx.services);
    var steps = res.steps.filter(function (st) { return st.service; }).map(function (st) { return { service_id: st.service.id, teeth: st.teeth }; });
    return { res: res, total: PT.totalOf(steps, ctx.services, priceOf) };
  }

  function card(template) {
    var s = summary(template), c = el('article', 'catalog-plan-card');
    var head = el('div', 'catalog-plan-head'); var title = el('h3', '', template.title);
    head.append(title, el('span', 'catalog-plan-badge' + (template.custom ? ' is-custom' : ''), template.custom ? (template.mine ? 'Tuyo' : 'De tu clínica') : 'Del sistema'));
    c.append(head);
    if (template.blurb) c.append(el('p', 'catalog-plan-blurb', template.blurb));
    var ol = el('ol', 'catalog-plan-steps');
    s.res.steps.forEach(function (st) {
      var li = el('li', st.service ? '' : 'is-missing');
      li.append(el('span', '', st.label + (st.teeth.length ? ' · piezas ' + st.teeth.join(', ') : '') + (st.service ? '' : ' · falta en tu catálogo')));
      if (st.service) { var p = priceOf(st.service.id); li.append(el('small', '', p == null ? 'Sin precio' : money(p) + (st.service.pricing_mode === 'per_tooth' && !st.teeth.length ? ' / pieza' : ''))); }
      ol.append(li);
    });
    c.append(ol);
    var foot = el('div', 'catalog-plan-foot');
    foot.append(el('strong', 'catalog-plan-total' + (s.res.items.length ? '' : ' is-none'), s.res.items.length ? (s.total.complete ? '' : 'Desde ') + money(s.total.total) : 'Faltan servicios en tu catálogo'));
    var actions = el('div', 'catalog-plan-actions');
    if (template.custom && template.canEdit) {
      actions.append(btn('Editar', function () { openEditor(template); }), btn('Duplicar', function () { openEditor(template, true); }), btn('Borrar', function () { remove(template); }, 'catalog-plan-btn is-danger'));
    } else if (state.canCreate) {
      actions.append(btn('Duplicar', function () { openEditor(template, true); }));
    }
    foot.append(actions); c.append(foot);
    return c;
  }

  function render() {
    if (!host) return;
    host.replaceChildren();
    var top = el('div', 'catalog-plans-top');
    top.append(el('p', '', 'Secuencias de servicios para armar el plan de un paciente con un toque. Los precios salen siempre del catálogo.'));
    if (state.canCreate) top.append(btn('+ Plan nuevo', function () { openEditor(null); }, 'btn btn-primary'));
    host.append(top);
    if (state.error) { var note = el('div', 'catalog-notice', state.error); note.dataset.tone = 'info'; host.append(note); }
    if (state.loading) { host.append(el('p', 'catalog-plans-empty', 'Cargando planes…')); return; }
    var own = state.items.map(PT.fromRow);
    var s1 = el('section', 'catalog-plans-section'); s1.append(el('h2', '', 'De tu clínica'));
    if (own.length) { var g1 = el('div', 'catalog-plans-grid'); own.forEach(function (t) { g1.append(card(t)); }); s1.append(g1); }
    else s1.append(el('p', 'catalog-plans-empty', state.canCreate ? 'Todavía no tienes planes propios. Crea el primero con «+ Plan nuevo» o duplica uno del sistema para ajustarlo.' : 'Tu clínica todavía no tiene planes propios.'));
    host.append(s1);
    var s2 = el('section', 'catalog-plans-section'); s2.append(el('h2', '', 'Del sistema'));
    var g2 = el('div', 'catalog-plans-grid'); PT.TEMPLATES.forEach(function (t) { g2.append(card(t)); }); s2.append(g2); host.append(s2);
  }

  async function remove(template) {
    if (!window.confirm('¿Borrar el plan «' + template.title + '»?\n\nLos planes de pacientes que ya lo usaron no cambian.')) return;
    try { await rpc('smyl_plan_template_delete', { p_id: template.rowId }); await load(); } catch (e) { window.alert(friendly(e)); }
  }

  // ── Editor ────────────────────────────────────────────────────────────────────────────────────────────────
  function openEditor(template, duplicate) {
    var rowId = template && template.custom && !duplicate ? template.rowId : crypto.randomUUID();
    var steps = [];
    if (template) {
      var res = PT.resolve(template, ctx.services);
      res.steps.forEach(function (st) { if (st.service) steps.push({ service_id: st.service.id, teeth: st.teeth.slice() }); });
    }
    var dlg = el('dialog', 'catalog-dialog catalog-plan-dialog'), form = el('form'); form.method = 'dialog'; form.noValidate = true;
    var title = template && !duplicate ? 'Editar plan' : duplicate ? 'Duplicar plan' : 'Plan nuevo';
    form.append(el('h2', '', title));
    var nameBox = el('label', 'catalog-plan-field'); nameBox.append(el('span', '', 'Nombre'));
    var name = el('input'); name.type = 'text'; name.maxLength = 80; name.placeholder = 'Ej. Ortodoncia completa';
    name.value = template ? (duplicate ? (template.title + ' (mi versión)').slice(0, 80) : template.title) : '';
    nameBox.append(name);
    var descBox = el('label', 'catalog-plan-field'); descBox.append(el('span', '', 'Descripción · opcional'));
    var desc = el('input'); desc.type = 'text'; desc.maxLength = 240; desc.placeholder = 'Para qué casos sirve'; desc.value = template ? template.blurb || '' : '';
    descBox.append(desc);
    form.append(nameBox, descBox);
    var listHead = el('div', 'catalog-plan-listhead'); listHead.append(el('b', '', 'Servicios del plan, en orden'));
    var list = el('div', 'catalog-plan-editlist'), totalLine = el('p', 'catalog-plan-edit-total'), feedback = el('p', 'catalog-plan-feedback'); feedback.setAttribute('role', 'alert');
    var picker = el('div', 'catalog-plan-picker'), search = el('input'); search.type = 'search'; search.placeholder = 'Buscar servicio para agregar: limpieza, resina, brackets…'; search.setAttribute('aria-label', 'Buscar servicio');
    var results = el('div', 'catalog-plan-results'); picker.append(search, results);

    function drawTotal() {
      var t = PT.totalOf(steps, ctx.services, priceOf);
      totalLine.textContent = steps.length ? 'Total estimado: ' + (t.complete ? '' : 'desde ') + money(t.total) + ' · ' + steps.length + (steps.length === 1 ? ' servicio' : ' servicios') : 'Agrega al menos un servicio.';
    }
    function drawList() {
      list.replaceChildren();
      steps.forEach(function (st, i) {
        var sv = serviceOf(st.service_id), row = el('div', 'catalog-plan-editrow');
        var info = el('div', 'catalog-plan-editinfo'); info.append(el('b', '', sv ? (sv.patient_name || sv.name) : 'Servicio no disponible'));
        var p = sv ? priceOf(sv.id) : null; info.append(el('small', '', p == null ? 'Sin precio' : money(p) + (sv.pricing_mode === 'per_tooth' ? ' por pieza' : '')));
        var teeth = el('input', 'catalog-plan-teeth'); teeth.type = 'text'; teeth.placeholder = 'Piezas · opcional (ej. 13 12 11)'; teeth.value = st.teeth.join(' '); teeth.setAttribute('aria-label', 'Piezas de ' + (sv ? sv.name : 'este paso'));
        teeth.addEventListener('change', function () { st.teeth = parseTeeth(teeth.value); teeth.value = st.teeth.join(' '); drawTotal(); });
        var ctl = el('div', 'catalog-plan-editctl');
        var up = btn('↑', function () { if (i > 0) { steps.splice(i - 1, 0, steps.splice(i, 1)[0]); redraw(); } }, 'catalog-plan-move'); up.setAttribute('aria-label', 'Subir'); up.disabled = i === 0;
        var down = btn('↓', function () { if (i < steps.length - 1) { steps.splice(i + 1, 0, steps.splice(i, 1)[0]); redraw(); } }, 'catalog-plan-move'); down.setAttribute('aria-label', 'Bajar'); down.disabled = i === steps.length - 1;
        var del = btn('✕', function () { steps.splice(i, 1); redraw(); }, 'catalog-plan-move'); del.setAttribute('aria-label', 'Quitar este servicio');
        ctl.append(up, down, del);
        row.append(el('span', 'catalog-plan-num', String(i + 1)), info, teeth, ctl); list.append(row);
      });
    }
    function drawResults() {
      results.replaceChildren();
      var term = search.value.trim().toLocaleLowerCase('es-MX');
      if (!term) { results.hidden = true; return; }
      results.hidden = false;
      var shown = activeServices().filter(function (s) { return (s.name + ' ' + (s.patient_name || '')).toLocaleLowerCase('es-MX').includes(term); }).slice(0, 8);
      if (!shown.length) { results.append(el('p', 'catalog-plan-noresults', 'Ningún servicio activo coincide.')); return; }
      shown.forEach(function (s) {
        var p = priceOf(s.id), b = el('button', 'catalog-plan-result'); b.type = 'button';
        b.append(el('b', '', s.patient_name || s.name), el('small', '', p == null ? 'Sin precio' : money(p)));
        b.addEventListener('click', function () {
          if (steps.length >= 20) { feedback.textContent = 'Un plan lleva hasta 20 servicios.'; return; }
          feedback.textContent = ''; steps.push({ service_id: s.id, teeth: [] }); search.value = ''; redraw(); search.focus();
        });
        results.append(b);
      });
    }
    function redraw() { drawList(); drawTotal(); drawResults(); }
    search.addEventListener('input', drawResults);
    form.append(listHead, list, picker, totalLine, feedback);
    var actions = el('div', 'catalog-plan-dialogactions');
    var cancel = btn('Cancelar', function () { dlg.close(); }, 'btn btn-secondary');
    var save = btn('Guardar plan', async function () {
      feedback.textContent = '';
      if (name.value.trim().length < 2) { feedback.textContent = 'Ponle un nombre al plan.'; name.focus(); return; }
      if (!steps.length) { feedback.textContent = 'Agrega al menos un servicio.'; search.focus(); return; }
      save.disabled = true; save.textContent = 'Guardando…';
      try {
        await rpc('smyl_plan_template_save', { p_id: rowId, p_name: name.value.trim(), p_description: desc.value.trim(), p_steps: steps.map(function (x) { return { service_id: x.service_id, teeth: x.teeth }; }) });
        dlg.close(); await load();
      } catch (e) { feedback.textContent = friendly(e); save.disabled = false; save.textContent = 'Guardar plan'; }
    }, 'btn btn-primary');
    actions.append(cancel, save); form.append(actions); dlg.append(form); document.body.append(dlg);
    dlg.addEventListener('close', function () { dlg.remove(); });
    redraw(); dlg.showModal(); name.focus();
  }

  window.SmylPlanCatalog = Object.freeze({
    mount: function (node, context) { host = node; ctx = context; load(); },
    // Para el botón «Plan tipo» del plan de un paciente.
    list: async function () { var data = await rpc('smyl_plan_templates_list'); return (data && data.items) || []; },
    save: function (id, name, description, steps) { return rpc('smyl_plan_template_save', { p_id: id, p_name: name, p_description: description, p_steps: steps }); }
  });
})();
