/* SMYL · Inventario simple (fase 1): alta de producto en una pantalla y catálogo inicial.
 * La regla: el dentista no controla cuánto se usa por paciente. Dice cómo se usa el producto:
 *   piece     Se gasta completo cada vez (guantes, agujas, cartuchos de anestesia). Se cuenta por pieza.
 *   container Dura varios pacientes (resina, adhesivo, gel). Se cuenta por envase, nunca por gramo.
 *   tool      Instrumental que no se gasta (fresas, espejos).
 * Parte pura (sugerencia por nombre, unidad, aviso, catálogo inicial): se prueba en Node. Parte de pantalla: campos simples del alta y
 * el diálogo «Productos típicos». El formulario completo sigue existiendo dentro de «Más opciones»; aquí no se duplican reglas. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SmylInventorySimple = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MODES = [
    { id: 'piece', title: 'Se gasta completo', example: 'guantes, agujas, cartuchos de anestesia', unit: 'pieza', counted: 'piezas' },
    { id: 'container', title: 'Dura varios pacientes', example: 'resina, adhesivo, gel, cemento', unit: 'envase', counted: 'envases' },
    { id: 'tool', title: 'Instrumental que no se gasta', example: 'fresas, espejos, exploradores', unit: 'pieza', counted: 'piezas' }
  ];
  var CATEGORIES = ['material', 'medicamento', 'implante', 'instrumental', 'esterilización', 'oficina'];

  function norm(text) { return String(text == null ? '' : text).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim(); }
  function words(list) { return new RegExp('\\b(' + list.join('|') + ')(s|es)?\\b'); }
  var TOOL = words(['fresa', 'espejo', 'explorador', 'pinza', 'cureta', 'lima', 'sonda', 'elevador', 'forceps', 'mango de bisturi', 'cucharilla', 'instrumental']);
  var CONTAINER = words(['resina', 'composite', 'adhesivo', 'bond', 'primer', 'gel', 'cemento', 'ionomero', 'silicona', 'acido grabador', 'grabador', 'barniz', 'pasta', 'irrigante', 'hipoclorito', 'sellador', 'blanqueador', 'alginato', 'yeso', 'acrilico', 'pegamento', 'solucion', 'enjuague']);
  var PIECE = words(['guante', 'cubrebocas', 'mascarilla', 'aguja', 'cartucho', 'anestesia', 'gasa', 'algodon', 'eyector', 'microbrush', 'matri(?:z|ce)', 'cuna', 'babero', 'campo', 'hilo', 'tira', 'disco', 'bolsa', 'vaso', 'punta']);

  // Sugerencia por el nombre; null si no se reconoce (entonces se queda lo que el usuario eligió).
  function suggestMode(name) {
    var text = norm(name);
    if (text.length < 3) return null;
    if (TOOL.test(text)) return 'tool';
    if (CONTAINER.test(text)) return 'container';
    if (PIECE.test(text)) return 'piece';
    return null;
  }
  function modeInfo(id) { return MODES.filter(function (m) { return m.id === id; })[0] || MODES[0]; }
  function unitFor(id) { return modeInfo(id).unit; }
  // Un solo número para avisar: el objetivo de reposición se calcula (el doble del aviso).
  function targetFor(alertAt) { var n = Number(alertAt); return n > 0 ? n * 2 : 0; }
  // «1,5» o «1.5» → 1.5; vacío → null; inválido → NaN.
  function parseCount(text) {
    var t = String(text == null ? '' : text).trim().replace(',', '.');
    if (t === '') return null;
    return /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
  }

  // Catálogo inicial: materiales típicos de una clínica dental, ya clasificados. El usuario marca lo que tiene.
  var STARTER = [
    ['Guantes de nitrilo', 'piece', 'material'], ['Cubrebocas', 'piece', 'material'], ['Agujas dentales', 'piece', 'material'],
    ['Cartuchos de anestesia', 'piece', 'medicamento'], ['Eyectores de saliva', 'piece', 'material'], ['Rollos de algodón', 'piece', 'material'],
    ['Gasas', 'piece', 'material'], ['Baberos desechables', 'piece', 'material'], ['Vasos desechables', 'piece', 'oficina'],
    ['Microbrush', 'piece', 'material'], ['Matrices', 'piece', 'material'], ['Cuñas', 'piece', 'material'],
    ['Tiras de pulir', 'piece', 'material'], ['Discos de pulir', 'piece', 'material'], ['Hilo dental', 'piece', 'material'],
    ['Bolsas de esterilización', 'piece', 'esterilización'],
    ['Resina compuesta', 'container', 'material'], ['Adhesivo', 'container', 'material'], ['Ácido grabador', 'container', 'material'],
    ['Ionómero de vidrio', 'container', 'material'], ['Cemento de resina', 'container', 'material'], ['Silicona de impresión', 'container', 'material'],
    ['Alginato', 'container', 'material'], ['Pasta profiláctica', 'container', 'material'], ['Barniz de flúor', 'container', 'medicamento'],
    ['Hipoclorito de sodio', 'container', 'medicamento'], ['Gel blanqueador', 'container', 'material'],
    ['Fresas de diamante', 'tool', 'instrumental'], ['Fresas de carburo', 'tool', 'instrumental'], ['Espejos dentales', 'tool', 'instrumental'],
    ['Exploradores', 'tool', 'instrumental']
  ].map(function (r) { return { name: r[0], mode: r[1], category: r[2] }; });

  // Motivos fijos: así se reconocen los eventos «se terminó» y «se agotó» en el libro de movimientos (el rendimiento automático los usará).
  var FINISH_REASON = 'Se terminó un envase';
  var DEPLETED_REASON = 'Se agotó: ya no hay más';
  var AUTO_REASON = 'Descuento automático del kit';
  function num(v) { var n = Number(v); return Number.isFinite(n) ? n : 0; }
  // Existencia total de un producto sumando ubicaciones (filas de smyl_inventory_snapshot).
  function totalOnHand(snapshot, itemId) {
    return (snapshot || []).filter(function (r) { return r.item_id === itemId; }).reduce(function (sum, r) { return sum + num(r.on_hand); }, 0);
  }
  // La ubicación con más existencia: de ahí sale el envase que se terminó. null si no hay existencia.
  function pickStockRow(snapshot, itemId) {
    var rows = (snapshot || []).filter(function (r) { return r.item_id === itemId && num(r.on_hand) > 0; });
    rows.sort(function (a, b) { return num(b.on_hand) - num(a.on_hand); });
    return rows[0] || null;
  }
  // Lote vigente con existencia suficiente, el que caduca primero; null si no hay (los lotes caducados no se consumen).
  function pickLot(lots, itemId, locationId, qty, today) {
    var base = today || new Date().toISOString().slice(0, 10);
    var list = (lots || []).filter(function (l) {
      return l.item_id === itemId && l.location_id === locationId && num(l.on_hand) >= qty && (!l.expires_on || String(l.expires_on).slice(0, 10) >= base);
    });
    list.sort(function (a, b) { return String(a.expires_on || '9999-12-31').localeCompare(String(b.expires_on || '9999-12-31')); });
    return list[0] || null;
  }
  // Líneas para dejar en cero un producto en una ubicación (una por lote con existencia, o una sola sin lote).
  function zeroLines(item, row, lots) {
    if (!item.track_lot) return [{ item_id: item.id, lot_id: null, quantity: num(row.on_hand), unit_cost: null }];
    return (lots || []).filter(function (l) { return l.item_id === item.id && l.location_id === row.location_id && num(l.on_hand) > 0; })
      .map(function (l) { return { item_id: item.id, lot_id: l.lot_id, quantity: num(l.on_hand), unit_cost: null }; });
  }
  function quedanText(total, mode) { var m = modeInfo(mode); var n = Math.round(total * 1000) / 1000; return 'Quedan ' + n + ' ' + (n === 1 ? m.counted.replace(/s$/, '') : m.counted); }

  // ── Fase 3: cuándo se acaba y cuánto rinde un envase ───────────────────────────────────────────────────────────
  // Todo sale de los «Se terminó» ya registrados: no hace falta capturar nada más. Con pocos datos no se inventa una cifra.
  var DAY = 86400000, FORECAST_DAYS = 56, MIN_CONTAINERS = 2, MIN_SPAN_DAYS = 14;
  // Eventos «Se terminó» a partir de las filas de smyl_inventory_movements_page; lo corregido (reversa) no cuenta.
  function finishEvents(rows) {
    var out = [];
    (rows || []).forEach(function (m) {
      if (!m || m.reason !== FINISH_REASON || m.reversed || m.reversal_of) return;
      (m.lines || []).forEach(function (l) { out.push({ item_id: l.item_id, at: m.occurred_at, qty: num(l.quantity) }); });
    });
    return out;
  }
  function weeksText(w) {
    if (w < 1) return 'en menos de una semana';
    if (w < 1.5) return 'en una semana';
    if (w > 26) return 'en más de 6 meses';
    return 'en unas ' + Math.round(w) + ' semanas';
  }
  // opts: { events, itemId, stock, now, createdAt }. state: 'ok' (hay estimación), 'few' (faltan datos), 'out' (ya no hay).
  function forecast(opts) {
    var now = opts.now != null ? opts.now : Date.now(), start = now - FORECAST_DAYS * DAY;
    var created = Date.parse(opts.createdAt || '') || 0, begin = Math.max(start, created || start);
    var spanDays = Math.max(0, (now - begin) / DAY);
    var containers = (opts.events || []).filter(function (e) { var at = Date.parse(e.at); return e.item_id === opts.itemId && at >= begin && at <= now; })
      .reduce(function (sum, e) { return sum + num(e.qty); }, 0);
    var base = { containers: containers, spanDays: Math.round(spanDays) };
    if (num(opts.stock) <= 0) return Object.assign(base, { state: 'out', text: 'Ya no hay', short: true });
    if (containers < MIN_CONTAINERS || spanDays < MIN_SPAN_DAYS) return Object.assign(base, { state: 'few', text: '', short: false });
    var perWeek = containers / (spanDays / 7), weeks = num(opts.stock) / perWeek;
    var use = perWeek >= 1 ? 'Usas cerca de ' + (Math.round(perWeek * 10) / 10) + ' envases por semana' : 'Usas 1 envase cada ' + Math.round(7 / perWeek) + ' días';
    return Object.assign(base, { state: 'ok', perWeek: perWeek, weeksLeft: weeks, short: weeks <= 4, text: 'Se acaba ' + weeksText(weeks), detail: use + ' (' + (Math.round(containers * 10) / 10) + (containers === 1 ? ' envase' : ' envases') + ' en ' + Math.round(spanDays / 7) + ' semanas)' });
  }
  // Citas por envase: citas terminadas cuyo tratamiento usa el producto, entre envases terminados. Pide datos suficientes.
  function yieldPerContainer(uses, containers) {
    if (num(containers) < MIN_CONTAINERS || num(uses) < 5) return null;
    return Math.max(1, Math.round(num(uses) / num(containers)));
  }

  // ── Fase 4: descuento automático del kit al terminar la cita ───────────────────────────────────────
  // Solo cuando TODO el kit se gasta completo (piezas), sin lote, caducidad, serie ni trazabilidad, hay una sola ubicación
  // activa y alcanza la existencia. Si algo no cuadra no se descuenta nada y la persona registra el material como siempre.
  function autoKitPlan(o) {
    var kit = (o && o.kit) || [], items = (o && o.items) || [], locs = ((o && o.locations) || []).filter(function (l) { return l.active !== false; });
    if (!kit.length) return { ok: false, reason: 'sin_kit' };
    if (locs.length !== 1) return { ok: false, reason: 'ubicaciones' };
    var loc = locs[0].id, lines = [], seen = {};
    for (var i = 0; i < kit.length; i += 1) {
      var k = kit[i], item = items.filter(function (x) { return x.id === k.item_id; })[0], qty = num(k.expected_quantity != null ? k.expected_quantity : k.quantity);
      if (!item || item.active === false) return { ok: false, reason: 'producto' };
      if (item.usage_mode !== 'piece') return { ok: false, reason: 'no_completo' };
      if (item.track_lot || item.track_expiry || item.track_serial || item.requires_patient_trace) return { ok: false, reason: 'controles' };
      if (!(qty > 0) || seen[item.id]) return { ok: false, reason: 'cantidad' };
      seen[item.id] = true;
      var row = ((o && o.snapshot) || []).filter(function (r) { return r.item_id === item.id && r.location_id === loc; })[0];
      var have = row ? (row.usable_on_hand != null ? num(row.usable_on_hand) : num(row.on_hand)) : 0;
      if (have < qty) return { ok: false, reason: 'existencia' };
      lines.push({ item_id: item.id, lot_id: null, quantity: qty, unit_cost: null });
    }
    return { ok: true, location_id: loc, lines: lines };
  }

  // ── Fase 5: conteo rápido semanal ─────────────────────────────────────────────────────────────────
  // Una cifra por producto («cuántas hay ahora»). Solo productos sin lote ni caducidad; el instrumental y lo que se cuenta con lote van en el conteo completo.
  var COUNT_EVERY_DAYS = 7;
  function quickCountRows(o) {
    var items = (o && o.items) || [], lots = (o && o.lots) || [], loc = o && o.locationId, out = [];
    items.forEach(function (it) {
      if (!it || it.active === false || it.usage_mode === 'tool' || it.track_lot || it.track_expiry || it.track_serial) return;
      var row = lots.filter(function (r) { return r.item_id === it.id && r.location_id === loc && !r.lot_id; })[0];
      if (!row) return;
      out.push({ item_id: it.id, name: it.name, mode: it.usage_mode || 'piece', system: num(row.on_hand) });
    });
    out.sort(function (a, b) { return String(a.name).localeCompare(String(b.name), 'es'); });
    return out;
  }
  // Líneas para smyl_post_inventory_count: solo lo que cambió respecto al sistema; vacío = no se cuenta.
  function quickCountLines(rows, counts) {
    var lines = [];
    (rows || []).forEach(function (r) {
      var n = parseCount(counts && counts[r.item_id]);
      if (n == null || !Number.isFinite(n) || n < 0 || Math.abs(n - r.system) < 0.0005) return;
      lines.push({ item_id: r.item_id, lot_id: null, counted: n, expected: r.system });
    });
    return lines;
  }
  function countDue(lastAt, now) {
    var t = lastAt ? Date.parse(lastAt) : NaN, base = now == null ? Date.now() : now;
    if (!Number.isFinite(t)) return { due: true, never: true, days: null };
    var days = Math.floor((base - t) / 86400000);
    return { due: days >= COUNT_EVERY_DAYS, never: false, days: days };
  }
  function countDueText(d) { return d.never ? 'Aún no has contado tu inventario.' : d.days <= 0 ? 'Contaste hoy.' : d.days === 1 ? 'Contaste ayer.' : 'Hace ' + d.days + ' días que no cuentas.'; }

  var api = { quickCountRows: quickCountRows, quickCountLines: quickCountLines, countDue: countDue, countDueText: countDueText, COUNT_EVERY_DAYS: COUNT_EVERY_DAYS, autoKitPlan: autoKitPlan, AUTO_REASON: AUTO_REASON, finishEvents: finishEvents, forecast: forecast, yieldPerContainer: yieldPerContainer, FORECAST_DAYS: FORECAST_DAYS, FINISH_REASON: FINISH_REASON, DEPLETED_REASON: DEPLETED_REASON, totalOnHand: totalOnHand, pickStockRow: pickStockRow, pickLot: pickLot, zeroLines: zeroLines, quedanText: quedanText, MODES: MODES, CATEGORIES: CATEGORIES, STARTER: STARTER, suggestMode: suggestMode, modeInfo: modeInfo, unitFor: unitFor, targetFor: targetFor, parseCount: parseCount, norm: norm };
  if (typeof document === 'undefined') return api;

  // ───────────────────────── Pantalla ─────────────────────────
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (ch) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]; }); }

  // Campos simples que van arriba del alta: nombre, cómo se usa, cuántos tienes y cuándo avisar.
  api.topHtml = function () {
    return '<section class="wide inventory-simple" data-simple>'
      + '<label class="wide"><span class="smyl-field-label">¿Qué producto es?</span><input name="simpleName" maxlength="160" autocomplete="off" placeholder="Resina compuesta A2" required></label>'
      + '<fieldset class="wide inventory-modes"><legend>¿Cómo se usa?</legend>'
      + MODES.map(function (m, i) {
        return '<label class="inventory-mode"><input type="radio" name="usageMode" value="' + m.id + '"' + (i === 0 ? ' checked' : '') + '><span><strong>' + esc(m.title) + '</strong><small>' + esc(m.example) + '</small></span></label>';
      }).join('')
      + '<p class="inventory-mode-hint" data-mode-hint hidden></p></fieldset>'
      + '<div class="wide inventory-simple-counts"><label><span class="smyl-field-label">¿Cuántos tienes? <span class="inventory-optional" data-have-unit>piezas</span></span><input name="have" type="text" inputmode="decimal" placeholder="0" autocomplete="off"></label>'
      + '<label data-alert-wrap><span class="smyl-field-label">Avísame cuando queden <span class="inventory-optional" data-alert-unit>piezas</span></span><input name="alertAt" type="text" inputmode="decimal" placeholder="0" autocomplete="off"></label></div>'
      + '</section>';
  };

  // Conecta los campos simples con el formulario completo (que queda en «Más opciones»): el nombre, la unidad, la existencia inicial y el mínimo/objetivo
  // se rellenan solos; la validación y el guardado son los del formulario de siempre.
  // hooks: { syncUnitText(), syncControls() } del formulario completo.
  api.bindSimple = function (f, hooks) {
    var nameIn = f.elements.simpleName, nameReal = f.elements.name, unit = f.elements.unit, have = f.elements.have, alertAt = f.elements.alertAt;
    var radios = Array.prototype.slice.call(f.querySelectorAll('input[name="usageMode"]'));
    var hint = f.querySelector('[data-mode-hint]'), alertWrap = f.querySelector('[data-alert-wrap]'), touched = false;
    ['name', 'unit', 'min', 'target', 'hasStock', 'stockQty'].forEach(function (key) { var label = f.elements[key] && f.elements[key].closest('label'); if (label) label.hidden = true; });
    function mode() { var r = radios.filter(function (x) { return x.checked; })[0]; return r ? r.value : 'piece'; }
    function apply() {
      var m = modeInfo(mode());
      unit.value = m.unit;
      f.querySelector('[data-have-unit]').textContent = m.counted; f.querySelector('[data-alert-unit]').textContent = m.counted;
      alertWrap.hidden = m.id === 'tool';
      if (hooks && hooks.syncUnitText) hooks.syncUnitText();
    }
    nameIn.addEventListener('input', function () {
      nameReal.value = nameIn.value;
      if (!touched) {
        var s = suggestMode(nameIn.value);
        if (s) { radios.forEach(function (r) { r.checked = r.value === s; }); hint.textContent = 'Sugerido por el nombre: ' + modeInfo(s).title.toLowerCase() + '. Cámbialo si no es así.'; hint.hidden = false; }
        else hint.hidden = true;
      }
      apply();
    });
    radios.forEach(function (r) { r.addEventListener('change', function () { touched = true; hint.hidden = true; apply(); }); });
    have.addEventListener('input', function () {
      f.elements.stockQty.value = have.value;
      var n = parseCount(have.value);
      f.elements.hasStock.checked = n != null && n > 0;
      if (hooks && hooks.syncControls) hooks.syncControls();
    });
    function sync() {
      nameReal.value = nameIn.value; f.elements.stockQty.value = have.value;
      var n = parseCount(have.value); f.elements.hasStock.checked = n != null && n > 0;
      var a = mode() === 'tool' ? null : parseCount(alertAt.value);
      f.elements.min.value = a && a > 0 ? String(a) : ''; f.elements.target.value = a && a > 0 ? String(targetFor(a)) : '';
      if (hooks && hooks.syncControls) hooks.syncControls();
    }
    f.addEventListener('submit', sync, true);
    apply();
    return { mode: mode, sync: sync };
  };

  // Diálogo «Productos típicos»: marcar lo que se tiene y crearlos de una vez. ctx: { state, dialog, close, rpc, reload, notify, error, location() }
  api.openStarter = function (ctx) {
    var s = ctx.state, loc = ctx.location(), existing = {};
    s.items.forEach(function (it) { existing[norm(it.name)] = true; });
    var rows = STARTER.filter(function (p) { return !existing[norm(p.name)]; });
    if (!rows.length) { ctx.notify('Ya tienes en el catálogo todos los productos típicos.'); return; }
    if (!loc) { ctx.notify('Crea primero un almacén para guardar los productos.', 'error'); return; }
    var groups = MODES.map(function (m) {
      var list = rows.filter(function (p) { return p.mode === m.id; });
      if (!list.length) return '';
      return '<section class="inventory-starter-group"><h3>' + esc(m.title) + '</h3><p>' + esc(m.example) + '</p>'
        + list.map(function (p) {
          var i = rows.indexOf(p);
          return '<div class="inventory-starter-row"><label class="check"><input type="checkbox" data-pick="' + i + '"> ' + esc(p.name) + '</label>'
            + '<input type="text" inputmode="decimal" data-have="' + i + '" placeholder="Tengo" aria-label="Cuántos ' + esc(m.counted) + ' de ' + esc(p.name) + ' tienes" disabled><span class="inventory-optional">' + esc(m.counted) + '</span></div>';
        }).join('') + '</section>';
    }).join('');
    var d = ctx.dialog('<form class="inventory-starter" novalidate><h2>Productos típicos</h2><p>Marca los que usas en tu clínica y, si quieres, cuántos tienes. Podrás cambiar todo después; el costo, el proveedor y el aviso de reposición se agregan cuando quieras.</p>'
      + '<div class="inventory-starter-list">' + groups + '</div><p class="inventory-form-error" role="alert" data-form-error hidden></p>'
      + '<div class="inventory-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary" data-go disabled>Agregar</button></div></form>');
    var f = d.querySelector('form'), go = f.querySelector('[data-go]'), saving = false;
    function picked() { return Array.prototype.slice.call(f.querySelectorAll('[data-pick]')).filter(function (c) { return c.checked; }).map(function (c) { return Number(c.dataset.pick); }); }
    function sync() { var n = picked().length; go.disabled = !n || saving; go.textContent = n ? 'Agregar ' + n + (n === 1 ? ' producto' : ' productos') : 'Agregar'; }
    f.addEventListener('change', function (e) { var c = e.target.closest('[data-pick]'); if (c) { f.querySelector('[data-have="' + c.dataset.pick + '"]').disabled = !c.checked; sync(); } });
    function fail(text) { var e = f.querySelector('[data-form-error]'); e.textContent = text; e.hidden = !text; }
    f.onsubmit = async function (event) {
      event.preventDefault(); if (saving) return; fail('');
      var chosen = picked().map(function (i) { return { p: rows[i], n: parseCount(f.querySelector('[data-have="' + i + '"]').value) }; });
      if (chosen.some(function (c) { return Number.isNaN(c.n) || (c.n != null && c.n <= 0); })) return fail('Revisa las cantidades: deben ser números mayores a cero.');
      if (chosen.some(function (c) { return c.n != null; }) && !s.canAdjust) return fail('Necesitas permiso para ajustar inventario al registrar existencias. Agrega los productos sin cantidad.');
      saving = true; sync(); var done = 0;
      try {
        for (var k = 0; k < chosen.length; k += 1) {
          var c = chosen[k];
          await ctx.rpc('smyl_create_inventory_item', {
            p_id: crypto.randomUUID(),
            p_item: { sku: 'INS-' + crypto.randomUUID().slice(0, 8).toUpperCase(), name: c.p.name, category: c.p.category, unit: unitFor(c.p.mode), usage_mode: c.p.mode, track_lot: false, track_expiry: false, track_serial: false, requires_patient_trace: false, barcode: '', reference_cost: null, package_label: '', package_quantity: null, preferred_supplier_id: null },
            p_setup: { location_id: loc, quantity: c.n, minimum: 0, target: 0, lot_code: '', expires_on: null }
          });
          done += 1;
        }
        ctx.close(); await ctx.reload(done + (done === 1 ? ' producto agregado.' : ' productos agregados.'));
      } catch (err) {
        saving = false; sync();
        if (done) { ctx.close(); await ctx.reload(); ctx.notify('Se agregaron ' + done + ' y falló el siguiente: ' + ctx.error(err), 'error'); }
        else fail(ctx.error(err));
      }
    };
    return d;
  };

  // Diálogo «Se acabó un producto» (tarjeta de Consultorio): buscar el producto y avisar que se terminó un envase o que ya no hay.
  // Usa su propio <dialog> en <body>: el del inventario vive dentro de una pantalla que puede estar oculta.
  // ctx: { state, notify, error, finish(itemId), depleted(itemId), order(itemId), canOrder() }
  api.openRanOut = function (ctx) {
    var old = document.getElementById('inventory-ranout'); if (old) old.remove();
    var d = document.createElement('dialog'); d.id = 'inventory-ranout'; d.className = 'inventory-dialog inventory-ranout';
    d.setAttribute('aria-labelledby', 'inventory-ranout-title');
    document.body.append(d);
    d.addEventListener('close', function () { d.remove(); });
    d.addEventListener('click', function (e) { if (e.target === d) d.close(); });
    function items() { return ctx.state.items.filter(function (x) { return x.active !== false; }); }
    function head(title) { return '<header class="inventory-ranout-head"><h2 id="inventory-ranout-title">' + esc(title) + '</h2><button type="button" class="inventory-ranout-x" data-x aria-label="Cerrar">×</button></header>'; }
    function bindX() { var x = d.querySelector('[data-x]'); if (x) x.onclick = function () { d.close(); }; }
    function list(term) {
      var t = norm(term);
      var rows = items().filter(function (x) { return !t || norm(x.name).indexOf(t) !== -1; })
        .sort(function (a, b) { return ((b.usage_mode === 'container') - (a.usage_mode === 'container')) || a.name.localeCompare(b.name, 'es'); }).slice(0, 40);
      return rows.length ? rows.map(function (x) {
        var total = totalOnHand(ctx.state.snapshot, x.id);
        return '<button type="button" class="inventory-ranout-row" data-item="' + esc(x.id) + '"><strong>' + esc(x.name) + '</strong><small>' + esc(quedanText(total, x.usage_mode)) + '</small></button>';
      }).join('') : '<p class="inventory-ranout-empty">No encontramos ese producto. Agrégalo desde Inventario.</p>';
    }
    function home() {
      d.innerHTML = head('Se acabó un producto') + '<label class="inventory-ranout-search"><span class="smyl-field-label">¿Cuál es?</span><input type="search" data-q placeholder="Buscar producto" autocomplete="off" aria-label="Buscar producto"></label><div class="inventory-ranout-list" data-list>' + list('') + '</div>';
      bindX();
      var input = d.querySelector('[data-q]'), host = d.querySelector('[data-list]');
      function bindRows() { Array.prototype.forEach.call(host.querySelectorAll('[data-item]'), function (b) { b.onclick = function () { detail(b.dataset.item); }; }); }
      input.addEventListener('input', function () { host.innerHTML = list(input.value); bindRows(); });
      bindRows();
    }
    function detail(itemId, done) {
      var it = items().filter(function (x) { return x.id === itemId; })[0]; if (!it) return home();
      var total = totalOnHand(ctx.state.snapshot, itemId), container = it.usage_mode === 'container';
      d.innerHTML = head(it.name) + '<p class="inventory-ranout-now" role="status">' + esc(quedanText(total, it.usage_mode)) + '</p>'
        + (done ? '<p class="inventory-ranout-done" role="status">' + esc(done) + '</p>' : '')
        + '<div class="inventory-ranout-actions">'
        + (container && total >= 1 ? '<button type="button" class="btn btn-primary" data-finish>Abrí uno nuevo<small>Se terminó este envase</small></button>' : '')
        + '<button type="button" class="btn btn-secondary" data-depleted>Ya no hay más<small>Se acabó y hay que pedirlo</small></button>'
        + (done && ctx.canOrder() ? '<button type="button" class="btn btn-secondary" data-order>Pedirlo ahora</button>' : '')
        + '<button type="button" class="inventory-ranout-back" data-back>← Otro producto</button></div><p class="inventory-form-error" role="alert" data-err hidden></p>';
      bindX();
      var err = d.querySelector('[data-err]');
      function fail(e) { err.textContent = ctx.error(e); err.hidden = false; }
      function busy(on) { Array.prototype.forEach.call(d.querySelectorAll('.inventory-ranout-actions button'), function (b) { b.disabled = on; }); }
      d.querySelector('[data-back]').onclick = home;
      var fin = d.querySelector('[data-finish]');
      if (fin) fin.onclick = async function () { err.hidden = true; busy(true); try { var r = await ctx.finish(itemId); detail(itemId, r.message); } catch (e) { busy(false); fail(e); } };
      var dep = d.querySelector('[data-depleted]'), armed = false;
      dep.onclick = async function () {
        err.hidden = true;
        if (!armed && total > 0) { armed = true; dep.innerHTML = 'Toca otra vez para confirmar<small>Se dejará en cero lo que hay registrado</small>'; return; }
        busy(true);
        try { var r = await ctx.depleted(itemId); detail(itemId, r.message); } catch (e) { busy(false); armed = false; fail(e); }
      };
      var ord = d.querySelector('[data-order]'); if (ord) ord.onclick = function () { d.close(); ctx.order(itemId); };
    }
    home(); d.showModal();
    var q = d.querySelector('[data-q]'); if (q) setTimeout(function () { q.focus(); }, 0);
    return d;
  };

  return api;
});
