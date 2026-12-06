(function () {
  'use strict';

  var FALLBACK_TIMEZONE = 'America/Mexico_City';
  var WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  function timezone(value) {
    var candidate = String(value || FALLBACK_TIMEZONE);
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: candidate }).format(new Date());
      return candidate;
    } catch (_) {
      return FALLBACK_TIMEZONE;
    }
  }

  function parts(value, zone) {
    var result = {};
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone(zone),
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(new Date(value)).forEach(function (part) {
      if (part.type !== 'literal') result[part.type] = part.value;
    });
    return result;
  }

  function dayKey(value, zone) {
    var p = parts(value, zone);
    return p.year + '-' + p.month + '-' + p.day;
  }

  function addDays(key, amount) {
    var fields = String(key).split('-').map(Number);
    var date = new Date(Date.UTC(fields[0], fields[1] - 1, fields[2] + Number(amount || 0), 12));
    return date.getUTCFullYear() + '-' + String(date.getUTCMonth() + 1).padStart(2, '0') + '-' + String(date.getUTCDate()).padStart(2, '0');
  }

  function weekday(key) {
    var fields = String(key).split('-').map(Number);
    return new Date(Date.UTC(fields[0], fields[1] - 1, fields[2], 12)).getUTCDay();
  }

  function instant(key, hour, minute, zone) {
    var fields = String(key).split('-').map(Number);
    var target = Date.UTC(fields[0], fields[1] - 1, fields[2], Number(hour || 0), Number(minute || 0), 0);
    var guess = target;
    for (var attempt = 0; attempt < 3; attempt += 1) {
      var p = parts(new Date(guess), zone);
      var represented = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second || 0));
      guess += target - represented;
    }
    return new Date(guess);
  }

  function startOfDay(key, zone) {
    return instant(key, 0, 0, zone);
  }

  function toInputValue(value, zone) {
    var p = parts(value, zone);
    return p.year + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute;
  }

  function fromInputValue(value, zone) {
    var match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(String(value || ''));
    if (!match) return new Date(NaN);
    var expected = match[1] + 'T' + match[2] + ':' + match[3];
    var result = instant(match[1], Number(match[2]), Number(match[3]), zone);
    // En el salto de horario estacional existen horas locales que nunca ocurren.
    // No las recorremos silenciosamente: el formulario debe pedir otra hora.
    return toInputValue(result, zone) === expected ? result : new Date(NaN);
  }

  function format(value, zone, options) {
    return new Intl.DateTimeFormat('es-MX', Object.assign({ timeZone: timezone(zone) }, options || {})).format(new Date(value));
  }

  window.SmylScheduleClock = Object.freeze({
    fallbackTimezone: FALLBACK_TIMEZONE,
    timezone: timezone,
    parts: parts,
    dayKey: dayKey,
    todayKey: function (zone) { return dayKey(new Date(), zone); },
    addDays: addDays,
    weekday: weekday,
    instant: instant,
    startOfDay: startOfDay,
    toInputValue: toInputValue,
    fromInputValue: fromInputValue,
    format: format,
    weekdayNames: WEEKDAYS.slice()
  });
})();
