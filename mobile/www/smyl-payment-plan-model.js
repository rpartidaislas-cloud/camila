/* SMYL · Plan de pagos: calendario de parcialidades sobre los cargos de una cotización aceptada.
 * Módulo puro (sin red ni DOM). Todo en centavos enteros. `schedule` es la vista previa y refleja lo que calcula la base de datos
 * (smyl_payment_plan_save): anticipo opcional el día de hoy (parcialidad 0) y N parcialidades iguales; la última absorbe los centavos.
 * `status` compara lo pagado en los cargos del lote con lo acumulado del calendario, así los pagos del flujo normal cuentan solos. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SmylPaymentPlan = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var FREQUENCIES = { weekly: 'Cada semana', biweekly: 'Cada 15 días', monthly: 'Cada mes' };
  var MAX_COUNT = 24;

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function iso(y, m, d) { return y + '-' + pad(m) + '-' + pad(d); }
  function parse(value) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
    return m ? { y: +m[1], m: +m[2], d: +m[3] } : null;
  }
  function daysIn(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function addDays(value, days) {
    var p = parse(value); if (!p) return '';
    var t = new Date(Date.UTC(p.y, p.m - 1, p.d + days));
    return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }
  // Igual que PostgreSQL: se suma al mes de la fecha original y, si ese mes es más corto, cae en su último día.
  function addMonths(value, months) {
    var p = parse(value); if (!p) return '';
    var index = p.y * 12 + (p.m - 1) + months, y = Math.floor(index / 12), m = index - y * 12 + 1;
    return iso(y, m, Math.min(p.d, daysIn(y, m)));
  }
  function dueOn(firstDue, frequency, k) {
    return frequency === 'weekly' ? addDays(firstDue, 7 * k) : frequency === 'biweekly' ? addDays(firstDue, 14 * k) : addMonths(firstDue, k);
  }

  /* → { ok, error, items:[{n,due_on,cents}], restCents }. totalCents y downCents en centavos; today = AAAA-MM-DD. */
  function schedule(input) {
    input = input || {};
    var total = Math.round(Number(input.totalCents) || 0), down = Math.round(Number(input.downCents) || 0), count = Math.floor(Number(input.count) || 0);
    var frequency = FREQUENCIES[input.frequency] ? input.frequency : '', first = String(input.firstDue || ''), today = String(input.today || '');
    var fail = function (error) { return { ok: false, error: error, items: [], restCents: 0 }; };
    if (!(total > 0)) return fail('El tratamiento no tiene un total para repartir.');
    if (count < 1 || count > MAX_COUNT) return fail('Elige de 1 a ' + MAX_COUNT + ' parcialidades.');
    if (!frequency) return fail('Elige cada cuánto se paga.');
    if (!parse(first)) return fail('Elige la fecha de la primera parcialidad.');
    if (today && first < today) return fail('La primera parcialidad no puede ser anterior a hoy.');
    if (down < 0 || down >= total) return fail('El anticipo debe ser menor al total del tratamiento.');
    var rest = total - down, each = Math.floor(rest / count);
    if (each < 100) return fail('Cada parcialidad debe ser de al menos $1.00: baja el número de pagos.');
    var items = [];
    if (down > 0) items.push({ n: 0, due_on: today || first, cents: down });
    for (var n = 1; n <= count; n += 1) items.push({ n: n, due_on: dueOn(first, frequency, n - 1), cents: n === count ? rest - each * (count - 1) : each });
    return { ok: true, error: '', items: items, restCents: rest };
  }

  /* installments: [{n,due_on,amount}] (amount en pesos, como llega de la base). paidCents: lo pagado en los cargos del lote.
   * → { items:[{n,due_on,cents,state,remaining}], paid, total, next, overdue }. Estados: paid · partial · overdue · upcoming. */
  function status(installments, paidCents, today) {
    var rows = (installments || []).map(function (row) { return { n: Number(row.n), due_on: String(row.due_on), cents: Math.round(Number(row.amount) * 100) }; })
      .sort(function (a, b) { return a.n - b.n; });
    var paid = Math.max(0, Math.round(Number(paidCents) || 0)), cumulative = 0, total = 0, next = null, overdue = 0;
    var items = rows.map(function (row) {
      var before = cumulative; cumulative += row.cents; total += row.cents;
      var state = paid >= cumulative ? 'paid' : row.due_on < today ? 'overdue' : 'upcoming';
      var remaining = state === 'paid' ? 0 : cumulative - Math.max(paid, before);
      if (state !== 'paid' && paid > before) state = row.due_on < today ? 'overdue' : 'partial';
      var item = { n: row.n, due_on: row.due_on, cents: row.cents, state: state, remaining: remaining };
      if (state !== 'paid' && !next) next = item;
      if (state === 'overdue') overdue += 1;
      return item;
    });
    return { items: items, paid: Math.min(paid, total), total: total, next: next, overdue: overdue };
  }

  return Object.freeze({ FREQUENCIES: FREQUENCIES, MAX_COUNT: MAX_COUNT, schedule: schedule, status: status, addMonths: addMonths, addDays: addDays });
});
