/* SMYL · Atención (encounter): el «hoy, en este consultorio, con este paciente».
 * Envoltorio fino sobre las RPC `smyl_open_encounter`, `smyl_find_open_encounter`, `smyl_close_encounter` y
 * `smyl_link_note_to_encounter`. Todo es de mejor esfuerzo: si la migración aún no está aplicada o la persona no tiene permiso,
 * devuelve null y la pantalla sigue funcionando como antes (la atención nunca bloquea una visita). */
(function (root, factory) { var api = factory(); if (typeof module === 'object' && module.exports) module.exports = api; else root.SmylEncounters = api; })(globalThis, function () {
  'use strict';
  var PREFIX = 'smyl_enc_key:';
  function uuid() {
    try { if (globalThis.crypto && globalThis.crypto.randomUUID) return globalThis.crypto.randomUUID(); } catch (e) {}
    return 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
  }
  /* La clave de idempotencia dura lo que dura la pestaña para ese paciente/cita: recargar no abre otra atención. */
  function keyFor(patientId, appointmentId, store) {
    var id = PREFIX + patientId + ':' + (appointmentId || 'walkin'), s = store || (globalThis.sessionStorage || null);
    try { var saved = s && s.getItem(id); if (saved) return saved; } catch (e) {}
    var key = uuid();
    try { if (s) s.setItem(id, key); } catch (e) {}
    return key;
  }
  function forgetKey(patientId, appointmentId, store) {
    var s = store || (globalThis.sessionStorage || null);
    try { if (s) s.removeItem(PREFIX + patientId + ':' + (appointmentId || 'walkin')); } catch (e) {}
  }
  function client(sb) { return sb || globalThis.sb; }
  async function call(sb, name, args) {
    var c = client(sb); if (!c || typeof c.rpc !== 'function') return null;
    try {
      var r = await c.rpc(name, args);
      if (!r || r.error) return null;
      return r.data || null;
    } catch (e) { return null; }
  }
  /* options: {patientId, appointmentId?, branchId?, source?} → atención abierta o null */
  function open(options, sb) {
    var o = options || {}; if (!o.patientId) return Promise.resolve(null);
    return call(sb, 'smyl_open_encounter', { p_patient_id: o.patientId, p_appointment_id: o.appointmentId || null, p_branch_id: o.branchId || null, p_idempotency_key: keyFor(o.patientId, o.appointmentId || null), p_source: o.source || 'walk_in' });
  }
  function find(patientId, appointmentId, sb) { return patientId ? call(sb, 'smyl_find_open_encounter', { p_patient_id: patientId, p_appointment_id: appointmentId || null }) : Promise.resolve(null); }
  async function close(encounter, sb) {
    if (!encounter || !encounter.id) return null;
    var row = await call(sb, 'smyl_close_encounter', { p_encounter_id: encounter.id });
    if (row) forgetKey(encounter.patient_id, encounter.appointment_id);
    return row;
  }
  function link(noteId, encounterId, sb) { return noteId && encounterId ? call(sb, 'smyl_link_note_to_encounter', { p_note_id: noteId, p_encounter_id: encounterId }) : Promise.resolve(null); }
  /* Revisión profesional fase 2: la Atención abierta del paciente y la evidencia ligada (fuente + id). Lanza si falla
     (sin migración o sin permiso), para que quien llama distinga «no disponible» de «sin atención». */
  async function openWithEvidence(tenant, patient, sb) {
    var c = client(sb); if (!c || typeof c.from !== 'function' || !tenant || !patient) throw new Error('Atenciones no disponibles.');
    var open = await c.from('smyl_encounters').select('id,status,opened_at').eq('tenant_id', tenant).eq('patient_id', patient).eq('status', 'open').order('opened_at', { ascending: false }).limit(1);
    if (!open || open.error) throw (open && open.error) || new Error('Atenciones no disponibles.');
    var row = Array.isArray(open.data) ? open.data[0] : null;
    if (!row || !row.id) return { encounter: null, links: [] };
    var links = await c.from('smyl_encounter_evidence_links').select('source_type,source_id').eq('tenant_id', tenant).eq('encounter_id', row.id).is('revoked_at', null);
    if (!links || links.error) throw (links && links.error) || new Error('Atenciones no disponibles.');
    return { encounter: { id: String(row.id), openedAt: row.opened_at || '' }, links: (links.data || []).map(function (l) { return { type: l.source_type, id: String(l.source_id) }; }) };
  }
  async function setEvidence(encounterId, sourceType, sourceId, active, sb) {
    var c = client(sb); if (!c || typeof c.rpc !== 'function') throw new Error('Atenciones no disponibles.');
    var r = await c.rpc('smyl_set_encounter_evidence', { p_encounter_id: encounterId, p_source_type: sourceType, p_source_id: sourceId, p_active: active !== false });
    if (!r || r.error) throw new Error((r && r.error && r.error.message) || 'No se pudo actualizar la atención.');
    return r.data || null;
  }
  return { open: open, find: find, close: close, link: link, keyFor: keyFor, forgetKey: forgetKey, openWithEvidence: openWithEvidence, setEvidence: setEvidence };
});
