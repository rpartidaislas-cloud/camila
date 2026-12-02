/* Plan y consumo · «Consumo de simulaciones» para quien administra la clínica.
   Lee la función smyl_simulation_cost_summary(p_from, p_to) (solo con permiso clinic.manage) y, aparte, smyl_fx_status() para la línea del tipo de cambio. No muestra pacientes ni imágenes:
   la función solo devuelve conteos y costos por mes y tipo. Todo el texto de pantalla se escribe con textContent.
   El costo es una estimación con la tarifa registrada; nunca se muestra como factura. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.SmylSimConsumption = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  var KINDS = { imagen: 'Imágenes generadas', analisis: 'Análisis previos de la foto', verificacion: 'Verificaciones del resultado' };
  var KIND_ORDER = ['imagen', 'analisis', 'verificacion'];
  var RANGES = [['mes', 'Este mes'], ['30', 'Últimos 30 días'], ['90', 'Últimos 90 días']];
  var TEXT = {
    title: 'Consumo de simulaciones', eyebrow: 'MEDICIÓN REAL', range: 'Periodo', loading: 'Leyendo el consumo…',
    denied: 'Sin acceso', deniedNote: 'Solo quien administra la clínica puede ver el consumo de simulaciones.',
    failed: 'No pudimos leer el consumo. Revisa tu conexión e inténtalo de nuevo.', retry: 'Reintentar',
    unavailable: 'El consumo de simulaciones todavía no está activado en tu cuenta.',
    empty: 'No hay simulaciones en este periodo.', legend: 'Estimado; no es una factura',
    missingPrice: 'Falta el precio', total: 'Total estimado del periodo',
    fxStale: 'Tipo de cambio sin actualizar', fxNever: 'Tipo de cambio sin actualizar automáticamente',
    note: 'Cuenta imágenes generadas, análisis de la foto antes de simular y verificaciones del resultado. No incluye datos de pacientes ni imágenes.'
  };

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  // Rango de fechas (hora local de quien consulta): este mes, o los últimos 30 / 90 días contando hoy.
  function rangeFor(key, now) {
    var today = now instanceof Date ? now : new Date();
    var to = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    var from = key === 'mes' ? new Date(to.getFullYear(), to.getMonth(), 1) : new Date(to.getFullYear(), to.getMonth(), to.getDate() - ((key === '90' ? 90 : 30) - 1));
    return { from: ymd(from), to: ymd(to) };
  }
  var STALE_DAYS = 3;
  function rate(value) { return '$' + Number(value).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 4 }); }
  function daysText(n) { return n === 0 ? 'hoy' : 'hace ' + n + (n === 1 ? ' día' : ' días'); }
  // Línea del tipo de cambio a partir de la fila de smyl_fx_status(). Solo el dólar usado en el cálculo: no se muestra el margen ni el valor puro.
  // null = no mostrar nada (sin tipo de cambio, «Falta el precio» ya lo explica).
  function fxLine(row) {
    if (!row || row.effective_mxn === null || row.effective_mxn === undefined || !isFinite(Number(row.effective_mxn)) || Number(row.effective_mxn) <= 0) return null;
    var age = row.age_days === null || row.age_days === undefined || !isFinite(Number(row.age_days)) ? null : Math.max(0, Math.floor(Number(row.age_days)));
    var base = 'Dólar usado para el cálculo: ' + rate(row.effective_mxn) + ' MXN';
    if (age === null || age > STALE_DAYS) return { warn: true, text: (age === null ? TEXT.fxNever : TEXT.fxStale + ' ' + daysText(age)) + ' · ' + base };
    return { warn: false, text: base + ' · actualizado ' + daysText(age) + (row.fx_source === 'banxico_fix' ? ' · Banxico FIX' : '') };
  }
  var num = function (v) { var n = Number(v); return isFinite(n) ? n : 0; };

  // Une las filas del servidor (mes · tipo · proveedor · modelo) en una fila por mes y tipo.
  // Si falta el precio de cualquier fila del grupo, el costo del grupo es null («Falta el precio»), nunca 0.
  function aggregate(rows) {
    var groups = {}, list = [];
    (Array.isArray(rows) ? rows : []).forEach(function (row) {
      if (!row || !KINDS[row.kind] || typeof row.month !== 'string') return;
      var key = row.month + '|' + row.kind, g = groups[key];
      if (!g) { g = groups[key] = { month: row.month, kind: row.kind, generations: 0, accepted: 0, discarded: 0, verdictAccepted: 0, verdictReview: 0, verdictRejected: 0, cost: 0 }; list.push(g); }
      g.generations += num(row.generations); g.accepted += num(row.accepted); g.discarded += num(row.discarded);
      g.verdictAccepted += num(row.verdict_accepted); g.verdictReview += num(row.verdict_review); g.verdictRejected += num(row.verdict_rejected);
      if (row.cost_mxn == null || !isFinite(Number(row.cost_mxn))) g.cost = null; else if (g.cost !== null) g.cost += Number(row.cost_mxn);
    });
    list.sort(function (a, b) { return a.month < b.month ? 1 : a.month > b.month ? -1 : KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind); });
    return list;
  }
  function totalCost(groups) {
    var sum = 0;
    for (var i = 0; i < groups.length; i += 1) { if (groups[i].cost === null) return null; sum += groups[i].cost; }
    return sum;
  }
  function money(value) { return value === null || value === undefined ? TEXT.missingPrice : '$' + Number(value).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' MXN'; }
  function monthLabel(month) {
    var d = new Date(month + 'T00:00:00Z');
    return isNaN(d.getTime()) ? month : d.toLocaleDateString('es-MX', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  }
  var count = function (n) { return Number(n).toLocaleString('es-MX'); };
  function verdicts(g) {
    return g.kind === 'verificacion' ? 'Aceptable ' + count(g.verdictAccepted) + ' · Requiere revisión ' + count(g.verdictReview) + ' · Rechazado ' + count(g.verdictRejected) : '—';
  }
  // Clasifica el error de la función: sin permiso, función aún no instalada u otro (red, etc.).
  function errorKind(error) {
    var code = String(error && error.code || ''), text = String(error && error.message || '');
    if (code === '42501' || /permiso|permission|not allowed/i.test(text)) return 'denied';
    if (code === 'PGRST202' || code === '42883') return 'unavailable';
    return 'failed';
  }


  // box: contenedor de la tarjeta; rpc(nombre, argumentos) → Promise<{data, error}>; null si no hay sesión/cliente.
  function mount(box, rpc, options) {
    if (!box || box.getAttribute('data-sim-usage-mounted') === '1') return;
    box.setAttribute('data-sim-usage-mounted', '1');
    var doc = box.ownerDocument;
    function make(tag, cls, text) { var el = doc.createElement(tag); if (cls) el.className = cls; if (text != null) el.textContent = text; return el; }
    var now = options && options.now ? options.now : function () { return new Date(); };
    var body = make('div', 'usage-sim-body'), select = make('select'), ticket = 0;
    select.id = 'sim-usage-range';
    RANGES.forEach(function (r) { var o = make('option', '', r[1]); o.value = r[0]; select.append(o); });
    var label = make('label', '', TEXT.range); label.setAttribute('for', select.id);
    var filter = make('div', 'usage-filter-group'); filter.append(label, select);
    var head = make('div', 'usage-ai-measure-head'); head.append(make('span', 'usage-eyebrow', TEXT.eyebrow), make('h3', '', TEXT.title));
    var toolbar = make('div', 'usage-sim-toolbar'); toolbar.append(filter);
    var fx = make('p', 'usage-ai-measure-note'); fx.hidden = true; fx.setAttribute('data-sim-fx', '1');
    box.replaceChildren(head, toolbar, fx, body);
    body.setAttribute('role', 'status'); body.setAttribute('aria-live', 'polite');

    function message(text, extra) {
      var p = make('p', 'usage-ai-measure-empty', text);
      body.replaceChildren(p);
      if (extra) body.append(extra);
    }
    function show(rows) {
      var groups = aggregate(rows);
      if (!groups.length) { message(TEXT.empty); return; }
      var frag = [], month = null, table = null;
      groups.forEach(function (g) {
        if (g.month !== month) {
          month = g.month; frag.push(make('h4', 'usage-sim-month', monthLabel(month)));
          table = make('table', 'usage-sim-table');
          var tr = make('tr');
          ['Tipo', 'Generaciones', 'Aceptadas', 'Descartadas', 'Veredictos', 'Costo estimado'].forEach(function (h) { var th = make('th', '', h); th.scope = 'col'; tr.append(th); });
          var thead = make('thead'); thead.append(tr); table.append(thead, make('tbody'));
          frag.push(table);
        }
        var row = make('tr');
        [[KINDS[g.kind], 'Tipo'], [count(g.generations), 'Generaciones'], [count(g.accepted), 'Aceptadas'], [count(g.discarded), 'Descartadas'], [verdicts(g), 'Veredictos'], [money(g.cost), 'Costo estimado']].forEach(function (c, i) {
          var td = make(i === 0 ? 'th' : 'td', g.cost === null && i === 5 ? 'usage-sim-missing' : '', c[0]); td.setAttribute('data-label', c[1]); if (i === 0) td.scope = 'row'; row.append(td);
        });
        table.tBodies[0].append(row);
      });
      var total = totalCost(groups), summary = make('p', 'usage-sim-total');
      summary.append(make('span', '', TEXT.total), make('strong', total === null ? 'usage-sim-missing' : '', money(total)));
      body.replaceChildren.apply(body, frag.concat([summary, make('p', 'usage-ai-measure-note', TEXT.legend + '. ' + TEXT.note)]));
    }
    // Tipo de cambio: si no hay permiso, falla o la función aún no existe, la línea simplemente no aparece; la tarjeta no se rompe.
    function loadFx() {
      var call;
      if (typeof rpc !== 'function') return;
      try { call = Promise.resolve(rpc('smyl_fx_status', {})); } catch (error) { return; }
      call.then(function (result) {
        if (!result || result.error) return;
        var row = Array.isArray(result.data) ? result.data[0] : result.data, line = fxLine(row);
        if (!line) return;
        fx.textContent = line.text; fx.className = 'usage-ai-measure-note' + (line.warn ? ' usage-sim-missing' : ''); fx.hidden = false;
      }).catch(function () { /* sin línea */ });
    }
    function load() {
      var mine = ++ticket;
      if (typeof rpc !== 'function') { message(TEXT.unavailable); return; }
      message(TEXT.loading);
      var range = rangeFor(select.value, now()), call;
      try { call = Promise.resolve(rpc('smyl_simulation_cost_summary', { p_from: range.from, p_to: range.to })); } catch (error) { call = Promise.reject(error); }
      call.then(function (result) {
        if (mine !== ticket) return;
        if (result && result.error) throw result.error;
        if (!result || !Array.isArray(result.data)) throw new Error('Respuesta incompleta');
        show(result.data);
      }).catch(function (error) {
        if (mine !== ticket) return;
        var kind = errorKind(error);
        if (kind === 'denied') { message(TEXT.denied); body.append(make('p', 'usage-ai-measure-note', TEXT.deniedNote)); }
        else if (kind === 'unavailable') message(TEXT.unavailable);
        else { var retry = make('button', 'usage-button usage-button-secondary', TEXT.retry); retry.type = 'button'; retry.addEventListener('click', load); message(TEXT.failed, retry); }
      });
    }
    select.addEventListener('change', load);
    load();
    loadFx();
  }
  return { mount: mount, aggregate: aggregate, totalCost: totalCost, rangeFor: rangeFor, fxLine: fxLine, money: money, errorKind: errorKind, TEXT: TEXT, KINDS: KINDS };
});
