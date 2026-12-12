/* SMYL · Inventario: ficha de producto, preparación guiada y cambio de controles.
 * Se apoya en lo que ya existe en smyl-inventory.js (estado, RPC, diálogos y flujos de compra, recepción, conteo y consumo);
 * no duplica reglas: solo reúne la información por producto y ofrece las acciones en contexto. */
(function () {
  'use strict';
  var c = null;
  function init(adapter) { c = adapter; }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (ch) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]; }); }
  function item(id) { return c.state.items.find(function (x) { return x.id === id; }); }
  function stockOf(id) { return c.state.snapshot.filter(function (r) { return r.item_id === id; }).reduce(function (sum, r) { return sum + Number(r.on_hand || 0); }, 0); }
  function controlsText(it) { return [it.track_lot ? 'Lote' : '', it.track_expiry ? 'Caducidad' : '', it.track_serial ? 'Serie' : '', it.requires_patient_trace ? 'Paciente' : ''].filter(Boolean); }

  // ── Cambiar controles sin duplicar el producto ────────────────────────────────────────────────────────────────
  function openControls(itemId) {
    var it = item(itemId); if (!it || !c.state.canManage) return;
    var stock = stockOf(itemId), hasUndated = c.state.lots.some(function (l) { return l.item_id === itemId && !l.expires_on && Number(l.on_hand) > 0; });
    var d = c.dialog('<form class="inventory-controls-form"><h2>Controles de ' + esc(it.name) + '</h2>'
      + '<p>Decide cómo se controla este producto. <b>No necesitas crear otro producto</b>: lo que ya tiene en existencia se conserva y queda registrado en el historial.</p>'
      + '<label class="check"><input type="checkbox" name="lot"' + (it.track_lot ? ' checked' : '') + '> Controlar por lote</label>'
      + '<label class="check"><input type="checkbox" name="expiry"' + (it.track_expiry ? ' checked' : '') + '> Controlar caducidad <small>(exige lote)</small></label>'
      + '<label class="check"><input type="checkbox" name="serial"' + (it.track_serial ? ' checked' : '') + '> Número de serie <small>(una pieza por serie)</small></label>'
      + '<label class="check"><input type="checkbox" name="trace"' + (it.requires_patient_trace ? ' checked' : '') + '> Trazabilidad por paciente <small>(el consumo exige paciente)</small></label>'
      + '<div class="inventory-form-grid" data-lot-defaults hidden><label>Lote para lo que ya hay<input name="lotCode" maxlength="100" value="INICIAL"></label><label data-expiry-field hidden>Caducidad de esas existencias<input name="expires" type="date"></label></div>'
      + '<p class="inventory-controls-note" data-note role="status"></p>'
      + '<p class="inventory-form-error" role="alert" data-dialog-error hidden></p>'
      + '<div class="inventory-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary">Guardar controles</button></div></form>');
    var form = d.querySelector('form'), note = form.querySelector('[data-note]');
    function sync() {
      var lot = form.elements.lot.checked, exp = form.elements.expiry.checked, ser = form.elements.serial.checked, trace = form.elements.trace.checked;
      if ((exp || ser || trace) && !lot) { form.elements.lot.checked = true; lot = true; }
      var enablingLot = lot && !it.track_lot && stock > 0, enablingExpiry = exp && (!it.track_expiry) && (stock > 0 || hasUndated);
      form.querySelector('[data-lot-defaults]').hidden = !enablingLot && !enablingExpiry;
      form.querySelector('[data-expiry-field]').hidden = !(exp && (enablingLot || enablingExpiry));
      form.elements.expires.required = !form.querySelector('[data-expiry-field]').hidden;
      var msgs = [];
      if (stock > 0 && ser && !it.track_serial) msgs.push('Con existencias no se puede activar la serie: da de baja lo que hay y vuelve a recibirlo pieza por pieza.');
      if (stock > 0 && it.track_lot && !lot) msgs.push('Para quitar el control de lote el producto debe estar en cero.');
      if (stock > 0 && it.track_serial && !ser) msgs.push('Para quitar la serie el producto debe estar en cero.');
      if (enablingLot) msgs.push('Las ' + c.fmt(stock) + ' ' + esc(it.unit) + ' que ya hay se asignarán al lote indicado, con un movimiento visible en el historial.');
      note.innerHTML = msgs.map(esc).join('<br>');
    }
    form.addEventListener('change', sync); sync();
    form.onsubmit = c.once(form, async function () {
      var payload = { track_lot: form.elements.lot.checked, track_expiry: form.elements.expiry.checked, track_serial: form.elements.serial.checked, requires_patient_trace: form.elements.trace.checked };
      if (!form.querySelector('[data-lot-defaults]').hidden) { payload.default_lot_code = form.elements.lotCode.value.trim() || 'INICIAL'; if (form.elements.expires.value) payload.default_expires_on = form.elements.expires.value; }
      try { await c.rpc('smyl_set_inventory_item_controls', { p_item_id: itemId, p_controls: payload }); c.close(); await c.reload('Controles actualizados. El producto y su historial se conservan.'); }
      catch (err) { c.notify(c.error(err), 'error'); }
    });
  }

  // ── Ficha de producto ────────────────────────────────────────────────────────────────────────────────────────
  function lastPurchase(itemId) {
    var best = null;
    c.state.orderLines.forEach(function (l) {
      if (l.item_id !== itemId || l.unit_cost == null || !(Number(l.received_quantity) > 0)) return;
      var o = c.by(c.state.orders, l.purchase_order_id), when = o && (o.received_at || o.ordered_at);
      if (!best || (when && when > best.when)) best = { cost: Number(l.unit_cost), when: when };
    });
    return best;
  }
  function pendingOrders(itemId) {
    return c.state.orderLines.filter(function (l) { return l.item_id === itemId && Number(l.received_quantity) < Number(l.ordered_quantity); }).map(function (l) { return { line: l, order: c.by(c.state.orders, l.purchase_order_id) }; })
      .filter(function (x) { return x.order && (x.order.status === 'ordered' || x.order.status === 'partially_received'); });
  }
  async function openProduct(itemId) {
    var it = item(itemId); if (!it) return;
    var rows = c.state.snapshot.filter(function (r) { return r.item_id === itemId; }), lots = c.state.lots.filter(function (l) { return l.item_id === itemId; });
    var mode = c.reorderMode(), pending = pendingOrders(itemId), last = lastPurchase(itemId);
    var supplierRows = [], seen = {};
    function addSupplier(id, price, tag) { if (!id || seen[id]) return; var s = c.by(c.state.suppliers, id); if (!s || s.active === false) return; seen[id] = 1; supplierRows.push({ name: s.name, price: price, tag: tag }); }
    var links = (c.state.supplierItems || []).filter(function (l) { return l.item_id === itemId; });
    var pref = links.find(function (l) { return l.supplier_id === it.preferred_supplier_id; });
    addSupplier(it.preferred_supplier_id, pref ? pref.unit_cost : null, 'Habitual');
    links.forEach(function (l) { addSupplier(l.supplier_id, l.unit_cost, 'Alternativa'); });
    var low = rows.filter(function (r) { return r.below_minimum && c.suggestedPurchase(r) > 0; });
    var html = '<div class="inventory-ficha"><header><div><span class="pro-eyebrow">' + esc([it.sku, it.category].filter(Boolean).join(' · ')) + '</span><h2>' + esc(it.name) + '</h2>'
      + '<p>' + (controlsText(it).length ? 'Controles: ' + esc(controlsText(it).join(' · ')) : 'Sin controles de lote, caducidad o serie') + (it.barcode ? ' · Código ' + esc(it.barcode) : '') + '</p></div></header>'
      + '<div class="inventory-ficha-actions" role="group" aria-label="Acciones del producto">'
      + (low.length && mode.canOrder ? '<button type="button" class="btn btn-primary" data-act="reorder">' + (mode.canRequest ? 'Solicitar al centro' : 'Reponer') + '</button>' : '')
      + (pending.length && c.state.canReceive !== false && c.state.canManage ? '<button type="button" class="btn btn-secondary" data-act="receive">Recibir pedido</button>' : '')
      + (c.state.canConsume ? '<button type="button" class="btn btn-secondary" data-act="use">Registrar uso</button>' : '')
      + (c.state.canConsume && it.usage_mode === 'container' && window.SmylInventory && window.SmylInventory.finishItem ? '<button type="button" class="btn btn-secondary" data-act="finished">Se terminó un envase</button>' : '')
      + (c.state.canConsume && window.SmylInventory && window.SmylInventory.depletedItem ? '<button type="button" class="btn btn-secondary" data-act="depleted">Ya no hay más</button>' : '')
      + (c.state.canManage ? '<button type="button" class="btn btn-secondary" data-act="min">Mínimos</button><button type="button" class="btn btn-secondary" data-act="edit">Editar</button><button type="button" class="btn btn-secondary" data-act="controls">Controles</button>' : '') + '</div>'
      + '<section><h3>Existencias</h3>' + (rows.length ? '<table class="inventory-table"><thead><tr><th>Ubicación</th><th>Utilizable</th><th>Total</th><th>Mínimo</th></tr></thead><tbody>' + rows.map(function (r) {
        var exp = c.expiredQty(r); return '<tr><td>' + esc(r.location_name) + '</td><td>' + c.fmt(c.usableQty(r)) + ' ' + esc(r.unit) + (r.below_minimum ? ' <b class="inventory-shortage">Por reponer</b>' : '') + '</td><td>' + c.fmt(r.on_hand) + (exp > 0 ? ' <small class="inventory-expired-note">' + c.fmt(exp) + ' vencidas</small>' : '') + '</td><td>' + (Number(r.minimum_quantity) > 0 ? c.fmt(r.minimum_quantity) : '<small>Sin definir</small>') + '</td></tr>';
      }).join('') + '</tbody></table>' : '<p>Este producto aún no tiene existencias en ninguna ubicación.</p>') + '</section>'
      + '<section data-ficha-forecast class="inventory-ficha-forecast" hidden></section>'
      + (lots.length ? '<section><h3>Lotes</h3><ul class="inventory-ficha-list">' + lots.filter(function (l) { return Number(l.on_hand) > 0; }).map(function (l) {
        var loc = c.by(c.state.locations, l.location_id), expired = l.expires_on && new Date(l.expires_on + 'T23:59:59') < new Date();
        return '<li><span>' + esc([l.lot_code || 'Lote', l.serial_number && 'serie ' + l.serial_number].filter(Boolean).join(' · ')) + '<small>' + esc(loc ? loc.name : '') + '</small></span><span>' + c.fmt(l.on_hand) + (l.expires_on ? ' · ' + (expired ? '<b class="inventory-expired-note">venció ' : 'vence ') + esc(c.date(l.expires_on)) + (expired ? '</b>' : '') : '') + '</span></li>';
      }).join('') + '</ul></section>' : '')
      + '<section><h3>Proveedores y precios</h3>' + (supplierRows.length ? '<ul class="inventory-ficha-list">' + supplierRows.map(function (s) { return '<li><span>' + esc(s.name) + '<small>' + s.tag + '</small></span><span>' + (s.price != null ? c.money(s.price) + ' <small>precio del proveedor</small>' : '<small>sin precio capturado</small>') + '</span></li>'; }).join('') + '</ul>' : '<p>Sin proveedor vinculado.</p>')
      + '<dl class="inventory-ficha-costs"><div><dt>Precio de referencia</dt><dd>' + (it.reference_cost != null ? c.money(it.reference_cost) : '—') + '</dd></div><div><dt>Última compra</dt><dd>' + (last ? c.money(last.cost) : '—') + '</dd></div><div><dt>Costo histórico</dt><dd>' + (c.referenceCosts()[itemId] != null ? c.money(c.referenceCosts()[itemId]) : '—') + '</dd></div></dl></section>'
      + (pending.length ? '<section><h3>Pedidos pendientes</h3><ul class="inventory-ficha-list">' + pending.map(function (p) { var s = c.by(c.state.suppliers, p.order.supplier_id); return '<li><span>' + esc(p.order.reference || 'Pedido') + '<small>' + esc(s ? s.name : '') + ' · ' + esc(c.orderStatus(p.order.status)) + '</small></span><span>' + c.fmt(Number(p.line.ordered_quantity) - Number(p.line.received_quantity)) + ' por recibir</span></li>'; }).join('') + '</ul></section>' : '')
      + '<section><h3>Últimos movimientos</h3><div data-ficha-moves><p role="status">Cargando…</p></div></section>'
      + '<div class="inventory-actions"><button type="button" class="btn btn-secondary" data-close>Cerrar</button></div></div>';
    var d = c.dialog(html); d.dataset.plain = '1';
    function act(name, fn) { var b = d.querySelector('[data-act="' + name + '"]'); if (b) b.onclick = fn; }
    var firstLow = low[0];
    act('reorder', function () { d.close(); c.startReorder(firstLow); });
    act('receive', function () { d.close(); c.openReceive(pending[0].order); });
    act('use', function () { d.close(); c.openUse({ itemId: itemId }); });
    // «Se terminó» y «Ya no hay más»: sin capturar cantidades. «Ya no hay más» pide confirmación porque deja la existencia en cero.
    function quick(name, run, confirmText) {
      act(name, async function () {
        var b = d.querySelector('[data-act="' + name + '"]');
        if (confirmText && !(await c.confirm({ title: '¿Ya no hay ' + it.name + '?', text: confirmText, confirm: 'Sí, ya no hay' }))) return;
        if (b) b.disabled = true;
        try { await run(itemId); d.close(); } catch (e) { c.notify(c.error(e), 'error'); if (b) b.disabled = false; }
      });
    }
    // Cuándo se acaba y cuánto rinde un envase (solo productos que duran varios pacientes; sale de los «Se terminó» ya registrados).
    if (it.usage_mode === 'container' && window.SmylInventory && window.SmylInventory.forecastFor) {
      window.SmylInventory.forecastFor(itemId).then(function (r) {
        var host = d.querySelector('[data-ficha-forecast]'); if (!host || !r) return;
        var f = r.forecast, html = '';
        if (f.state === 'ok') html = '<strong>' + esc(f.text) + '</strong><small>' + esc(f.detail) + '</small>';
        else if (f.state === 'few') html = '<small>Aún no hay suficientes datos para estimar cuándo se acaba. Se calcula solo con cada «Se terminó».</small>';
        else if (f.state === 'out') html = '<strong>Ya no hay</strong>';
        if (r.yield) html += '<small>Cada envase rinde cerca de ' + r.yield + (r.yield === 1 ? ' cita.' : ' citas.') + '</small>';
        if (html) { host.innerHTML = '<h3>Cuándo se acaba</h3>' + html; host.hidden = false; }
      }).catch(function () { /* sin estimación: no estorba */ });
    }
    quick('finished', function (id) { return window.SmylInventory.finishItem(id); });
    quick('depleted', function (id) { return window.SmylInventory.depletedItem(id); }, 'Se dejará en cero lo que hay registrado y quedará en el historial como «Se agotó».');
    act('min', function () { d.close(); c.openReorder(itemId, (rows[0] || {}).location_id || ''); });
    act('edit', function () { d.close(); c.openItem(itemId); });
    act('controls', function () { d.close(); openControls(itemId); });
    try {
      var moves = await c.rpc('smyl_inventory_movements_page', { p_search: null, p_types: null, p_location_id: null, p_item_id: itemId, p_patient_id: null, p_from: null, p_to: null, p_limit: 8, p_offset: 0 }) || [];
      var host = d.querySelector('[data-ficha-moves]'); if (!host) return;
      host.innerHTML = moves.length ? '<ul class="inventory-ficha-list">' + moves.map(function (m) {
        var line = (m.lines || []).find(function (l) { return l.item_id === itemId; }) || {};
        return '<li><span>' + esc(c.types[m.movement_type] || m.movement_type) + (m.reversed ? ' · Corregido' : '') + '<small>' + esc(c.date(m.occurred_at)) + ' · ' + esc(m.reason) + '</small></span><span>' + (line.quantity != null ? c.fmt(line.quantity) + ' ' + esc(line.unit || '') : '') + '</span></li>';
      }).join('') + '</ul>' : '<p>Sin movimientos registrados.</p>';
    } catch (e) {
      var h2 = d.querySelector('[data-ficha-moves]'); if (h2) h2.innerHTML = '<p>No se pudo consultar el historial de este producto. Inténtalo de nuevo.</p>';
    }
  }

  // ── Preparación guiada ───────────────────────────────────────────────────────────────────────────────────────
  function readiness() {
    var s = c.state, items = s.items.filter(function (x) { return x.active !== false; }), locs = s.locations.filter(function (x) { return x.active !== false; });
    var withMin = new Set(s.reorders.filter(function (r) { return Number(r.minimum_quantity) > 0; }).map(function (r) { return r.item_id; }));
    var withoutMin = items.filter(function (x) { return !withMin.has(x.id); });
    var stocked = s.snapshot.some(function (r) { return Number(r.on_hand) > 0; });
    var suppliers = s.suppliers.filter(function (x) { return x.active !== false; });
    var linked = new Set((s.supplierItems || []).map(function (l) { return l.item_id; }).concat(items.filter(function (x) { return x.preferred_supplier_id; }).map(function (x) { return x.id; })));
    return {
      steps: [
        { key: 'locations', title: 'Almacenes', done: locs.length > 0, detail: locs.length ? locs.length + (locs.length === 1 ? ' almacén activo' : ' almacenes activos') : 'Crea el lugar donde guardas el material.', action: 'Agregar almacén', run: 'location' },
        { key: 'items', title: 'Productos', done: items.length > 0, detail: items.length ? items.length + ' en el catálogo' : 'Agrega tus productos uno por uno o impórtalos desde Excel.', action: 'Importar CSV', run: 'import', alt: 'Agregar producto', altRun: 'item' },
        { key: 'stock', title: 'Existencias', done: stocked, detail: stocked ? 'Hay existencias registradas' : 'Registra cuánto tienes hoy (al crear el producto, al importar o con un conteo).', action: 'Hacer conteo físico', run: 'count' },
        { key: 'minimums', title: 'Mínimos', done: items.length > 0 && withoutMin.length === 0, detail: items.length ? (items.length - withoutMin.length) + ' de ' + items.length + ' productos con mínimo' : 'Define cuándo avisar que falta material.', action: withoutMin.length ? 'Definir el siguiente mínimo' : '', run: 'minimum', target: withoutMin[0] },
        { key: 'suppliers', title: 'Proveedores', done: suppliers.length > 0 && items.length > 0 && items.every(function (x) { return linked.has(x.id); }), detail: suppliers.length ? linked.size + ' de ' + items.length + ' productos con proveedor' : 'Agrega a quién le compras para preparar pedidos.', action: suppliers.length ? 'Vincular proveedores' : 'Agregar proveedor', run: suppliers.length ? 'catalog' : 'supplier' }
      ], withoutMin: withoutMin.length, items: items.length
    };
  }
  function renderReadiness() {
    var host = document.getElementById('inventory-readiness'); if (!host) return;
    if (!c.state.canManage || !c.state.loaded) { host.innerHTML = ''; return; }
    var r = readiness(), done = r.steps.filter(function (x) { return x.done; }).length;
    if (done === r.steps.length) { host.innerHTML = ''; return; }
    host.innerHTML = '<details class="inventory-readiness"' + (done < 3 ? ' open' : '') + '><summary><span>Preparación del inventario</span><b>' + done + ' de ' + r.steps.length + '</b></summary>'
      + '<p>Con estos pasos las alertas de «Por reponer» y los pedidos sugeridos funcionan de verdad. Mientras falten mínimos, un «0» no significa que todo esté abastecido.</p><ol>'
      + r.steps.map(function (x) { return '<li data-done="' + x.done + '"><span class="inventory-readiness-mark" aria-hidden="true">' + (x.done ? '✓' : '') + '</span><div><strong>' + esc(x.title) + '</strong><small>' + esc(x.detail) + '</small></div>' + (!x.done || x.key === 'minimums' && x.action ? '<span class="inventory-readiness-actions"><button type="button" class="btn btn-secondary btn-sm" data-ready="' + x.run + '"' + (x.target ? ' data-target="' + esc(x.target.id) + '"' : '') + '>' + esc(x.action) + '</button>' + (x.alt ? '<button type="button" class="inventory-link" data-ready="' + x.altRun + '">' + esc(x.alt) + '</button>' : '') + '</span>' : '') + '</li>'; }).join('') + '</ol></details>';
    host.querySelectorAll('[data-ready]').forEach(function (b) {
      b.onclick = function () {
        var run = b.dataset.ready;
        if (run === 'location') c.openLocation(); else if (run === 'import') c.openImport(); else if (run === 'item') c.openItem(); else if (run === 'count') { c.selectSection('movements'); document.getElementById('inventory-count').click(); }
        else if (run === 'minimum') { var t = b.dataset.target, row = c.state.snapshot.find(function (x) { return x.item_id === t; }); c.openReorder(t, row ? row.location_id : ''); }
        else if (run === 'supplier') c.openSupplier(); else if (run === 'catalog') c.selectSection('suppliers');
      };
    });
  }

  // ── Qué consultorio y almacén se está viendo ───────────────────────────────────────────────────────────────────
  function activeBranchId() {
    var scope = window.SmylBranchScope; if (!scope || !scope.get) return '';
    var v = scope.get(); return v && v !== 'all' && scope.branches && scope.branches().length > 1 ? v : '';
  }
  function renderContext() {
    var host = document.getElementById('inventory-context'); if (!host) return;
    var s = c.state, branch = activeBranchId(), loc = c.by(s.locations, s.location);
    var branchName = function (id) { var b = c.by(s.branches, id); return b ? b.name : ''; };
    var text;
    if (loc) text = 'Viendo solo <b>' + esc(loc.name) + '</b>' + (branchName(loc.branch_id) ? ' · ' + esc(branchName(loc.branch_id)) : '') + '.';
    else if (branch && !s.allBranches) text = 'Viendo los almacenes de <b>' + esc(branchName(branch)) + '</b>, el consultorio activo en SMYL.';
    else text = 'Viendo <b>todos los almacenes</b>' + (s.branches.length > 1 ? ' de todos los consultorios' : '') + '.';
    var toggle = '';
    if (!loc && branch) toggle = s.allBranches ? '<button type="button" class="inventory-link" data-ctx="mine">Solo mi consultorio</button>' : '<button type="button" class="inventory-link" data-ctx="all">Ver todos los consultorios</button>';
    host.innerHTML = '<p>' + text + ' ' + toggle + '</p>';
    var b = host.querySelector('[data-ctx]');
    if (b) b.onclick = function () { s.allBranches = b.dataset.ctx === 'all'; c.render(); };
  }
  window.SmylInventoryUx = Object.freeze({ init: init, openProduct: openProduct, openControls: openControls, renderReadiness: renderReadiness, renderContext: renderContext, readiness: function () { return readiness(); }, activeBranchId: activeBranchId });
})();
