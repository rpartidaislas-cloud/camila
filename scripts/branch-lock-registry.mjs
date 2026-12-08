// Registro de candados por sucursal. Cada tabla que tenga una columna de sucursal DEBE aparecer aquí.
// La prueba tests/branch-locks-registry.test.mjs lee las migraciones y falla si:
//   · aparece una tabla con sucursal que no está registrada (hay que decidir su candado), o
//   · una entrada registrada ya no existe, o declara un candado que las migraciones no contienen.
//
// lock:
//   'guard'   trigger smyl_guard_branch_write (revisa la sucursal anterior y la nueva, también en funciones definer)
//             y, si procede, política restrictiva de lectura. Ver migración 20261214200000.
//   'policy'  la tabla tiene sus propias políticas por sucursal (se comprueba que existan en las migraciones).
//   'trigger' un trigger propio valida la sucursal (se comprueba por nombre en las migraciones).
//   'exempt'  no necesita candado de usuario; `reason` explica por qué (mínimo 25 caracteres).
//   'pending' trabajo conocido sin cerrar; exige `phase`. El tope MAX_PENDING impide que la lista crezca en silencio.
export const MAX_PENDING = 1;

export const BRANCH_TABLES = {
  // Agenda y configuración operativa
  smyl_appointments: { lock: 'guard' },
  smyl_schedule_blocks: { lock: 'guard' },
  smyl_professional_hours: { lock: 'guard' },
  smyl_clinic_hours: { lock: 'guard' },
  smyl_rooms: { lock: 'guard' },
  smyl_appointment_requests: { lock: 'guard', note: 'columna preferred_branch_id; la lectura ya usa smyl_can_access_schedule_row' },
  smyl_waitlist_entries: { lock: 'guard' },
  smyl_service_branch_prices: { lock: 'guard' },
  // Finanzas
  smyl_finance_charges: { lock: 'guard' },
  smyl_finance_payments: { lock: 'guard' },
  smyl_finance_refunds: { lock: 'guard', note: 'columna refund_branch_id' },
  smyl_cash_sessions: { lock: 'guard' },
  smyl_payment_links: { lock: 'guard' },
  smyl_proposals: { lock: 'guard' },
  smyl_proposal_charge_batches: { lock: 'guard' },
  // Clínica
  smyl_prescriptions: { lock: 'guard' },
  smyl_encounters: { lock: 'guard' },
  smyl_procedure_executions: { lock: 'guard' },
  smyl_procedure_performances: { lock: 'guard' },
  smyl_appointment_negotiation_proposals: { lock: 'guard' },
  // Bioseguridad
  smyl_sterilization_logs: { lock: 'guard' },
  smyl_rpbi_logs: { lock: 'guard' },
  smyl_sanitation_assets: { lock: 'guard' },
  smyl_sanitation_logs: { lock: 'guard' },
  // Equipo e invitaciones
  smyl_staff_invitations: { lock: 'policy', note: 'lectura restrictiva por sucursal (20261214200000); las invitaciones se crean con la llave de servicio' },
  smyl_member_branches: { lock: 'policy' },
  smyl_professional_branches: { lock: 'policy' },
  // Pacientes
  camila_pacientes: { lock: 'policy', note: 'smyl_can_access_patient + trigger smyl_patient_branch_guard (20261214100000)' },
  smyl_patient_branch_shares: { lock: 'policy' },
  // Mensajería
  smyl_conversation_branches: { lock: 'trigger', trigger: 'smyl_chat_route_lock', note: 'ruta del chat validada por trigger (20261118150000); la lectura pasa por smyl_chat_visible' },
  smyl_chat_appointment_ticks: { lock: 'exempt', reason: 'Sin acceso directo para usuarios: solo la escriben funciones del chat que ya filtran con smyl_chat_visible.' },
  smyl_chat_pipeline_reopenings: { lock: 'exempt', reason: 'Acceso revocado a todos los roles; solo funciones del chat con visibilidad por sucursal.' },
  smyl_gmail_connection_branches: { lock: 'exempt', reason: 'Acceso revocado a navegador; solo service_role y smyl_gmail_save_connection_settings, que exige messages.manage y alcance global.' },
  smyl_gmail_deliveries: { lock: 'exempt', reason: 'Acceso revocado a navegador; la función de envío valida messages.respond y la sucursal del paciente o propuesta antes de registrar.' },
  smyl_aftercare_protocols: { lock: 'exempt', reason: 'Acceso revocado a todos los roles (20270123110000). Solo escribe el propietario vía smyl_aftercare(save). La leen smyl_aftercare (note/enqueue, con clinical.read y smyl_can_access_patient, filtrada por la sucursal de la cita) y smyl_aftercare_worker (service_role). branch_id es el filtro de aplicación del protocolo.' },
  smyl_interview_intakes: { lock: 'exempt', reason: 'Acceso revocado a anon y authenticated; solo las funciones smyl_interview_intake_* la tocan y filtran con smyl_branch_access.' },
  // Inventario (modelo propio con sede central)
  smyl_inventory_locations: { lock: 'policy', note: 'políticas restrictivas de inventario (20261211100000)' },
  smyl_supply_requests: { lock: 'policy', note: 'smyl_inventory_request_access' },
  smyl_purchase_batches: { lock: 'pending', phase: '2B/inventario', reason: 'La lectura solo mira el permiso. Falta decidir cómo la ve la sede central antes de restringirla por sucursal.' }
};

// Funciones SECURITY DEFINER de lectura sin parámetro de alcance: deben ser el envoltorio de 20261214200000.
export const WRAPPED_FUNCTIONS = [
  'smyl_executive_dashboard', 'smyl_treatment_operations', 'smyl_finance_account_balances',
  'smyl_appointment_billing', 'smyl_inventory_lot_stock', 'smyl_inventory_last_movements'
];
