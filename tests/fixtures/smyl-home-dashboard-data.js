/* Deterministic browser fixture. All patient names and amounts are fictitious. */
(function () {
  'use strict';
  const scenario = new URLSearchParams(location.search).get('scenario') || 'work';
  const clinician = scenario === 'clinician';
  const messagesOnly = scenario === 'messages-only' || scenario === 'chat-only';
  const denied = scenario === 'no-permissions';
  const owner = !clinician && !messagesOnly && !denied;
  const at = (hour, minute) => { const value = new Date(); value.setHours(hour, minute, 0, 0); return value.toISOString(); };
  const day = offset => { const value = new Date(); value.setDate(value.getDate() + offset); return value.toISOString().slice(0, 10); };
  const clone = value => JSON.parse(JSON.stringify(value));
  const qa = window.__homeQA = {
    scenario, calls: {}, pending: 0, writes: 0, latency: 12,
    failures: { chats: scenario === 'chat-error', reportCurrent: scenario === 'month-partial', reportPrevious: false, patientsCount: false },
    rows: {},
    setStatus(id, status) { const item = this.rows.smyl_appointments.find(row => row.id === id); if (item) item.status = status; },
  };
  qa.minuteCallbacks = [];
  const nativeInterval = window.setInterval.bind(window);
  window.setInterval = function (callback, delay, ...args) {
    if (delay === 60000 && typeof callback === 'function') qa.minuteCallbacks.push(() => callback(...args));
    return nativeInterval(callback, delay, ...args);
  };
  const count = name => { qa.calls[name] = (qa.calls[name] || 0) + 1; };
  const delayed = value => new Promise(resolve => { qa.pending++; setTimeout(() => { qa.pending--; resolve(value); }, qa.latency); });
  const permissions = owner ? ['schedule.read', 'schedule.manage', 'patients.read', 'finance.read', 'reports.read', 'messages.read']
    : clinician ? ['schedule.read', 'patients.read'] : messagesOnly ? ['messages.read'] : [];
  const rows = qa.rows;
  rows.smyl_appointments = [
    { id: 'past', patient_id: 'p0', professional_id: 'pro1', service_id: 's1', starts_at: at(8, 0), ends_at: at(8, 30), status: 'completed' },
    { id: 'arrived', patient_id: 'p1', professional_id: 'pro1', service_id: 's1', starts_at: at(9, 0), ends_at: at(10, 0), status: 'arrived' },
    { id: 'active', patient_id: 'p2', professional_id: 'pro1', service_id: 's2', starts_at: at(9, 30), ends_at: at(10, 30), status: 'in_progress' },
    { id: 'next', patient_id: 'p3', professional_id: 'pro2', service_id: 's2', starts_at: at(11, 0), ends_at: at(12, 0), status: 'confirmed' },
    { id: 'later', patient_id: 'p4', professional_id: 'pro2', service_id: 's1', starts_at: at(16, 0), ends_at: at(17, 0), status: 'confirmed' },
    { id: 'cancelled', patient_id: 'p5', professional_id: 'pro1', service_id: 's1', starts_at: at(15, 0), ends_at: at(16, 0), status: 'cancelled' },
  ].map(row => ({ ...row, branch_id: 'branch1' }));
  if (scenario === 'empty') rows.smyl_appointments = [];
  if (scenario === 'arrived') qa.setStatus('active', 'completed');
  if (scenario === 'upcoming') { qa.setStatus('active', 'completed'); qa.setStatus('arrived', 'completed'); }
  rows.smyl_appointment_requests = scenario === 'empty' ? [] : [{ id: 'r1', patient_id: 'p5', requested_start: at(17, 30), status: 'pending' }];
  rows.camila_pacientes = [
    ['p0', 'Paciente', 'Terminado'], ['p1', 'Paciente', 'En espera'], ['p2', 'Paciente', 'En consulta'],
    ['p3', 'Paciente', 'Próximo'], ['p4', 'Paciente', 'Tarde'], ['p5', 'Paciente', 'Solicitud'],
  ].map(([id, nombre, apellido]) => ({ id, nombre, apellido, branch_id: 'branch1', created_at: day(-1) + 'T18:00:00Z' }));
  if (scenario === 'empty') rows.camila_pacientes = [];
  rows.smyl_services = [{ id: 's1', name: 'Valoración dental', active: true }, { id: 's2', name: 'Limpieza preventiva', active: true }];
  rows.smyl_member_roles = denied ? [] : [{ role_id: 'role1' }];
  rows.smyl_professionals = denied || messagesOnly ? [] : [{ id: 'pro1', active: true }];
  rows.smyl_role_permissions = permissions.map(permission_key => ({ permission_key }));
  rows.smyl_clinic_hours = [{ active: true }];
  rows.smyl_reminder_settings = [{ enabled: false }];
  rows.smyl_branches = [{ id: 'branch1', name: 'Clínica Sonrisa Centro', active: true }];
  const chats = [
    { id: 'c1', contact_name: 'Paciente de ejemplo', channel: 'whatsapp', needs_human: true, unread_count: 2, last_message: 'Necesito confirmar mi cita.', last_message_at: at(9, 55) },
    { id: 'c2', contact_name: 'Paciente de muestra', channel: 'instagram', needs_human: false, unread_count: 1, last_message: '¿Tienen horario por la tarde?', last_message_at: at(9, 35) },
    { id: 'c3', contact_name: 'Conversación resuelta', channel: 'messenger', needs_human: false, unread_count: 0, last_message: 'Gracias por la información.', last_message_at: at(9, 15) },
  ];
  function builder(table) {
    let head = false, single = false, limit = Infinity;
    const filters = [];
    const api = {
      select(columns, options) { head = !!(options && options.head); return api; },
      eq(key, value) { if (key !== 'tenant_id' && key !== 'user_id') filters.push(row => !(key in row) || row[key] === value); return api; },
      gte(key, value) { filters.push(row => !(key in row) || row[key] >= value); return api; },
      lt(key, value) { filters.push(row => !(key in row) || row[key] < value); return api; },
      in(key, values) { filters.push(row => !(key in row) || values.includes(row[key])); return api; },
      order() { return api; }, or() { return api; }, limit(value) { limit = value; return api; },
      maybeSingle() { single = true; return api; },
      insert() { qa.writes++; throw new Error('Unexpected write in dashboard'); },
      update() { qa.writes++; throw new Error('Unexpected write in dashboard'); },
      delete() { qa.writes++; throw new Error('Unexpected write in dashboard'); },
      then(resolve, reject) {
        count(table + (head ? ':count' : ':rows'));
        let records = clone(rows[table] || []).filter(row => filters.every(filter => filter(row))).slice(0, limit);
        const error = head && table === 'camila_pacientes' && qa.failures.patientsCount ? { message: 'Count temporarily unavailable' } : null;
        return delayed({ data: head ? null : single ? records[0] || null : records, count: head ? records.length : null, error }).then(resolve, reject);
      },
    };
    return api;
  }
  window.tenantId = '00000000-0000-0000-0000-000000000001';
  window.tenantData = { nombre: 'Clínica Sonrisa', config: { consultorio: 'Clínica Sonrisa Centro' } };
  window.miRolEquipo = owner ? 'dueño' : clinician ? 'profesional' : 'administrativo';
  document.documentElement.dataset.smylChatAccess = clinician || denied ? 'none' : messagesOnly ? 'agent' : 'coordinator';
  window.TITULOS = {};
  window.ir = route => { document.body.dataset.route = route; document.getElementById('p-dashboard').classList.toggle('activa', route === 'dashboard'); };
  window.abrirModalPaciente = () => { document.body.dataset.patientCreate = 'true'; };
  window.sbTimeout = value => value;
  window.SmylSchedule = { forPatient: id => { document.body.dataset.appointmentPatient = id; }, focusAppointment: appointment => { qa.focusedAppointment = clone(appointment); document.body.dataset.focusedAppointment = typeof appointment === 'string' ? appointment : appointment.id || ''; } };
  window.SmylBranchScope = { effectiveId: () => 'branch1', scopeLabel: () => 'Sucursal Centro', whenReady: () => Promise.resolve(), isGlobal: () => owner };
  window.sb = {
    from: builder,
    auth: { getUser: async () => ({ data: { user: { id: 'qa' } } }), getSession: async () => ({ data: { session: { access_token: 'fixture' } } }) },
    functions: { invoke: async () => ({ data: { templates: [] } }) },
    rpc(name, args) {
      count('rpc:' + name);
      if (name !== 'smyl_executive_dashboard') return delayed({ data: {}, error: null });
      const previous = args.p_from.slice(0, 7) !== day(0).slice(0, 7);
      if (previous ? qa.failures.reportPrevious : qa.failures.reportCurrent) return delayed({ data: null, error: { message: 'Report temporarily unavailable' } });
      const empty = scenario === 'empty';
      const dailyValues = scenario === 'chart-null-edges' ? [null, 2500, 0, -250, 4000, null]
        : scenario === 'chart-gaps' ? [1000, null, 0, -250, 4000, 5950] : [1000, 2500, 0, 5000, 4000, 5950];
      return delayed({ data: {
        capabilities: { finance: owner, schedule: owner || clinician, inventory: false },
        metrics: { collected: owner ? (empty ? 0 : previous ? 12000 : dailyValues.reduce((sum, value) => sum + (value || 0), 0)) : null, outstanding: owner ? (empty ? 0 : 4300) : null,
          completed: owner || clinician ? (empty ? 0 : 12) : null, no_show: owner || clinician ? (empty ? 0 : 1) : null, attendance_rate: owner || clinician ? (empty ? 0 : 92) : null },
        daily: owner ? [5, 4, 3, 2, 1, 0].map((offset, index) => ({ day: day(-offset), collected: empty ? 0 : dailyValues[index], appointments: empty ? 0 : index + 1 })) : [],
      }, error: null });
    },
  };
  window.SUPA_URL = 'https://fixture.invalid'; window.SUPA_KEY = 'fixture';
  window.fetch = async () => ({ ok: true, json: async () => ({ channels: [] }) });
  window.SmylLanaAttention = { getSummary: () => ({ loaded: true, total: scenario === 'empty' ? 0 : 2, unread: scenario === 'empty' ? 0 : 3, linked: 1 }) };
  window.SmylTaskCenter = { getTasks: () => !owner || scenario === 'empty' ? [] : [
    { source: 'Agenda', owner: 'Equipo clínico', title: '2 pacientes en clínica', detail: 'Ya llegaron o están en consulta.', action: 'Abrir agenda', route: 'agenda', rank: 1 },
    { source: 'Mensajes', owner: 'Atención al paciente', title: '2 conversaciones requieren respuesta', detail: 'Prioriza las que solicitaron atención.', action: 'Abrir mensajes', route: 'inbox', rank: 2 },
    { source: 'Agenda', owner: 'Recepción', title: '1 cita por confirmar', detail: 'El paciente espera respuesta.', action: 'Revisar', route: 'agenda', rank: 1 },
    { source: 'Mensajes', owner: 'Administración', title: '1 aviso sin enviar', detail: 'Revisa la conexión del canal.', action: 'Ver diagnóstico', route: 'inbox', open: 'operations', rank: 2 },
  ] };
  window.SmylInbox = {
    canAccess: () => !clinician && !denied,
    async fetchRecent() { count('chats'); await delayed(null); if (qa.failures.chats) throw new Error('Inbox temporarily unavailable'); return scenario === 'empty' ? [] : clone(chats); },
    buildAvatar(item) { const node = document.createElement('span'); node.className = 'smyl-inbox-avatar'; node.textContent = item.contact_name.charAt(0); return node; },
    timeLabel: () => 'hoy', channelLabel: channel => ({ whatsapp: 'WhatsApp', instagram: 'Instagram', messenger: 'Messenger' })[channel],
    open: id => { document.body.dataset.chat = id; },
  };
})();
