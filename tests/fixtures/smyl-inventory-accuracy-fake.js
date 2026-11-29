/* Sólo la vista de prueba (datos ficticios, sin red). Extiende el servidor simulado de compras con las RPC de exactitud. */
(function () {
  const acc = window.__acc = { movements: [], posts: [], counts: [], keys: new Set(), loseNext: false, statusFails: false, countConflict: null, snapshotFails: false, historyCalls: [], imports: [], declared: [], appointmentState: {} };
  const inner = window.sb.rpc;
  const ids = () => window.__inventoryIDs;
  function history() {
    const rows = [];
    for (let i = 0; i < 130; i += 1) rows.push({ id: '20000000-0000-4000-8000-' + String(i).padStart(12, '0'), movement_type: i % 5 === 0 ? 'consumption' : 'adjustment_in', source_location_id: i % 5 === 0 ? ids().L : null, destination_location_id: i % 5 === 0 ? null : ids().L, patient_id: null, appointment_id: null, professional_id: null, reason: 'Movimiento de prueba ' + i, occurred_at: new Date(Date.now() - i * 3600000).toISOString(), reversal_of: null, reversed: i === 10, lines: [{ item_id: ids().I, item_name: 'Guantes de nitrilo medianos', unit: 'pieza', lot_id: null, lot_code: null, serial_number: null, quantity: i + 1 }] });
    return rows;
  }
  window.sb.rpc = async function (name, p) {
    if (name === 'smyl_inventory_snapshot') {
      if (acc.snapshotFails) { window.__inventoryCalls.push({ rpc: name }); return { data: null, error: { message: 'Failed to fetch', code: '' } }; }
      const r = await inner(name, p);
      r.data = (r.data || []).map((row) => {
        const expired = row.item_id === ids().I2 && row.location_id === ids().L ? 2 : 0;
        return Object.assign({}, row, { expired_on_hand: expired, usable_on_hand: Math.max(Number(row.on_hand) - expired, 0), below_minimum: row.item_id === ids().I2 && expired ? true : row.below_minimum });
      });
      return r;
    }
    if (name === 'smyl_post_inventory_movement') {
      acc.posts.push(structuredClone(p));
      const known = acc.keys.has(p.p_idempotency_key);
      if (!known) { acc.keys.add(p.p_idempotency_key); acc.movements.push({ id: p.p_id, key: p.p_idempotency_key, type: p.p_movement_type, lines: p.p_lines }); }
      if (acc.loseNext) { acc.loseNext = false; return { data: null, error: { message: 'Failed to fetch' } }; }
      return { data: p.p_id, error: null };
    }
    if (name === 'smyl_inventory_operation_status') {
      if (acc.statusFails) return { data: null, error: { message: 'Failed to fetch' } };
      return { data: acc.keys.has(p.p_idempotency_key) ? { found: true, kind: 'movement', id: 'x' } : { found: false }, error: null };
    }
    if (name === 'smyl_post_inventory_count') {
      acc.counts.push(structuredClone(p));
      if (acc.countConflict) return { data: null, error: { code: '40001', hint: 'count_conflict', message: 'El inventario cambió mientras contabas.', details: JSON.stringify(acc.countConflict) } };
      if (acc.keys.has(p.p_idempotency_key)) return { data: { ok: true, replayed: true, adjustments: 0 }, error: null };
      acc.keys.add(p.p_idempotency_key);
      return { data: { ok: true, replayed: false, adjustments: p.p_lines.filter((l) => l.counted !== l.expected).length }, error: null };
    }
    if (name === 'smyl_inventory_movements_page') {
      acc.historyCalls.push(structuredClone(p));
      let rows = history();
      if (p.p_search) rows = rows.filter((r) => r.reason.toLowerCase().includes(String(p.p_search).toLowerCase()));
      if (p.p_types) rows = rows.filter((r) => p.p_types.includes(r.movement_type));
      const total = rows.length;
      return { data: rows.slice(p.p_offset, p.p_offset + p.p_limit).map((r) => Object.assign({ total_count: total }, r)), error: null };
    }
    if (name === 'smyl_inventory_appointment_material') {
      return { data: (p.p_appointment_ids || []).map((id) => Object.assign({ appointment_id: id, live_count: 0, reversed_count: 0, declared_none: false }, acc.appointmentState[id] || {})), error: null };
    }
    if (name === 'smyl_declare_no_material') { acc.declared.push(p.p_appointment_id); return { data: { ok: true }, error: null }; }
    if (name === 'smyl_import_inventory_items') { acc.imports.push(structuredClone(p)); return { data: { ok: true, replayed: false, items: p.p_rows.length }, error: null }; }
    if (name === 'smyl_set_inventory_item_controls') { acc.controls = structuredClone(p); return { data: { ok: true }, error: null }; }
    return inner(name, p);
  };
})();
