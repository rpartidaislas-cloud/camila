// ARCHIVO GENERADO por scripts/bundle-edge-function.mjs — no lo edites a mano.
// Es supabase/functions/smyl-platform/index.ts con sus archivos de _shared incluidos,
// para pegarlo en el editor de Edge Functions del panel de Supabase.
import { createClient } from "npm:@supabase/supabase-js@2";

// ── _shared/openpay-plans.mjs ──
const { PLAN_KEYS, PERIODOS, PLANES_SMYL, openpayBase, resolverPlan, planDeOpenpay, estadoSuscripcion, vencimientoConGracia, basicValido } = (() => {
// SMYL · Catálogo de planes de suscripción y utilidades puras de Openpay.
// Fuente única del precio: el navegador NUNCA manda precio ni plan_id; solo plan_key + periodo.
// Sin Deno ni red, para poder probarlo con Node. (Parámetros sin desestructurar: el empaquetador anota tipos.)

const PLAN_KEYS = ['esencial', 'profesional', 'premium'];
const PERIODOS = ['mensual', 'anual'];

const PLANES_SMYL = [
  { plan_key: 'esencial', periodo: 'mensual', name: 'SMYL Esencial mensual', amount: 299, repeat_unit: 'month' },
  { plan_key: 'esencial', periodo: 'anual', name: 'SMYL Esencial anual', amount: 2990, repeat_unit: 'year' },
  { plan_key: 'profesional', periodo: 'mensual', name: 'SMYL Profesional mensual', amount: 899, repeat_unit: 'month' },
  { plan_key: 'profesional', periodo: 'anual', name: 'SMYL Profesional anual', amount: 8990, repeat_unit: 'year' },
  { plan_key: 'premium', periodo: 'mensual', name: 'SMYL Premium mensual', amount: 1499, repeat_unit: 'month' },
  // Openpay limita cada cobro de un plan a $10,000: el anual de Premium ($14,990) se cobra en 2 pagos semestrales que suman lo mismo.
  { plan_key: 'premium', periodo: 'anual', name: 'SMYL Premium anual (2 pagos semestrales)', amount: 7495, repeat_every: 6, repeat_unit: 'month', total_anual: 14990 },
];

function openpayBase(env: any) {
  return env === 'production' ? 'https://api.openpay.mx/v1' : 'https://sandbox-api.openpay.mx/v1';
}

// Plan pedido por el cliente → definición del servidor, o null si no existe.
function resolverPlan(planKey: any, periodo: any) {
  if (typeof planKey !== 'string' || typeof periodo !== 'string') return null;
  return PLANES_SMYL.find((item) => item.plan_key === planKey && item.periodo === periodo) || null;
}

// Plan de SMYL al que corresponde un plan_id de Openpay, según la tabla smyl_billing_plans (filas {plan_key, periodo, openpay_plan_id}).
function planDeOpenpay(openpayPlanId: any, filas: any) {
  if (!openpayPlanId || !Array.isArray(filas)) return null;
  const fila = filas.find((item) => item.openpay_plan_id === openpayPlanId);
  return fila ? { plan_key: fila.plan_key, periodo: fila.periodo } : null;
}

// Estado de SMYL a partir del estado de la suscripción en Openpay.
function estadoSuscripcion(openpayStatus: any) {
  const estado = String(openpayStatus || '').toLowerCase();
  if (estado === 'active' || estado === 'trial') return 'active';
  if (estado === 'past_due' || estado === 'unpaid') return 'past_due';
  if (estado === 'cancelled' || estado === 'canceled') return 'cancelled';
  return 'unknown';
}

// Fecha de vencimiento del acceso: el fin del periodo pagado (+ 3 días de gracia). Entrada/salida ISO.
function vencimientoConGracia(periodEndIso: any, dias: any) {
  const fin = new Date(periodEndIso);
  if (Number.isNaN(fin.getTime())) return null;
  const gracia = Number.isFinite(dias) ? dias : 3;
  return new Date(fin.getTime() + gracia * 86400000).toISOString();
}

// Los webhooks de Openpay no van firmados: se autentican con usuario y contraseña (HTTP Basic) que SMYL define al darlos de alta.
function basicValido(headerAuthorization: any, usuario: any, contrasena: any) {
  if (!usuario || !contrasena || !headerAuthorization) return false;
  const m = /^Basic\s+(.+)$/i.exec(String(headerAuthorization));
  if (!m) return false;
  let decoded = '';
  try { decoded = atob(m[1]); } catch { return false; }
  const esperado = usuario + ':' + contrasena;
  if (decoded.length !== esperado.length) return false;
  let diff = 0;
  for (let i = 0; i < esperado.length; i += 1) diff |= decoded.charCodeAt(i) ^ esperado.charCodeAt(i);
  return diff === 0;
}

return { PLAN_KEYS, PERIODOS, PLANES_SMYL, openpayBase, resolverPlan, planDeOpenpay, estadoSuscripcion, vencimientoConGracia, basicValido };
})();

// ── _shared/migration-sentinels.mjs ──
const { SENTINELAS, planificar } = (() => {
// Cómo comprobar que una migración YA está aplicada en producción aunque no figure en supabase_migrations.schema_migrations
// (se aplicó con el SQL Editor o con un workflow cuyo registro final falló). Sólo se registran las que se comprueban.
//   sentinel: consulta SQL que devuelve una fila con { ok: boolean }.
//   reapply : la migración sólo redefine funciones con CREATE OR REPLACE (o es idempotente por diseño): es seguro volver a
//             aplicarla y así garantizar su estado final antes de registrarla.
const proc = (name) => `exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = '${name}')`;

const SENTINELAS = {
  '20261022130000': { reapply: true },
  '20261022140000': { sentinel: "select to_regclass('public.smyl_public_assistant_conversations') is not null as ok" },
  '20261024090000': { sentinel: "select to_regclass('public.smyl_checkout_sessions') is not null as ok" },
  '20261027120000': { reapply: true }, // sólo create or replace function (idempotente: any, según su propia cabecera)
  '20261030100000': { reapply: true },
  '20261030110000': { sentinel: "select not exists(select 1 from pg_policies where schemaname = 'public' and policyname in ('camila_conv_select_miembros','camila_conv_update_miembros','camila_msg_select_miembros','camila_lana_handoffs_read','camila_lana_clinical_links_read','mila_sessions_select_miembros','mila_recordings_select_miembros','mila_transcripts_select_miembros','mila_notes_select_miembros','mila_confirmations_select_miembros','mila_tool_calls_select_miembros') and coalesce(qual, '') like '%camila_es_miembro%') as ok" },
  '20261031120000': { sentinel: `select (to_regclass('public.smyl_ai_usage_log') is not null and ${proc('smyl_ai_usage_summary')}) as ok` },
  '20261031130000': { reapply: true },
  '20261031140000': { reapply: true },
  '20261101120000': { sentinel: "select coalesce((select pg_get_constraintdef(c.oid) like '%radiograph_toothmap%' from pg_constraint c where c.conname = 'smyl_ai_usage_log_feature_check' and c.conrelid = to_regclass('public.smyl_ai_usage_log')), false) as ok" },
  '20261106100000': { sentinel: "select exists(select 1 from pg_trigger t where t.tgrelid = 'public.smyl_roles'::regclass and t.tgname = 'smyl_seed_role_scopes_after_role' and not t.tgisinternal) as ok" },
  '20261106110000': { sentinel: "select exists(select 1 from pg_policies where schemaname = 'public' and tablename = 'camila_pacientes' and policyname = 'pacientes_read' and qual like '%smyl_tenants_with_permission%') as ok" },
  '20261106120000': { sentinel: `select ${proc('smyl_compact_audit_events')} as ok` },
  '20261106130000': { sentinel: "select (exists(select 1 from pg_constraint where conname = 'smyl_appointments_no_professional_overlap') and exists(select 1 from pg_constraint where conname = 'smyl_appointments_no_room_overlap')) as ok" },
  '20261108100000': { sentinel: `select (to_regclass('public.smyl_collection_reminders') is not null and to_regclass('public.smyl_collection_prefs') is not null and ${proc('smyl_log_collection_reminder')} and ${proc('smyl_set_collection_pref')}) as ok` },
  '20261108110000': { sentinel: "select exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_post_charge' and p.prosrc like '%v_snapshot%') as ok" },
  '20261116190000': { sentinel: `select (exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_proposals' and column_name = 'branch_id') and ${proc('smyl_save_proposal_v3')}) as ok` },
  '20261116160000': { sentinel: `select (to_regclass('public.smyl_service_branch_prices') is not null and ${proc('smyl_set_service_branch_price')}) as ok` },
  '20261116100000': { sentinel: "select (to_regclass('public.smyl_conversation_branches') is not null) as ok" },
  '20261114150000': { sentinel: `select ${proc('smyl_inventory_last_movements')} as ok` },
  '20261114140000': { sentinel: `select ((select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'smyl_inventory_items' and column_name in ('reference_cost','package_label','package_quantity','preferred_supplier_id')) = 4 and ${proc('smyl_register_initial_stock')} and ${proc('smyl_inventory_consumption_report')} and ${proc('smyl_inventory_consumption_totals')}) as ok` },
  '20261114130000': { sentinel: `select (to_regclass('public.smyl_proposal_followups') is not null and ${proc('smyl_log_proposal_followup')}) as ok` },
  '20261106140000': { sentinel: `select (to_regclass('public.smyl_client_errors') is not null and ${proc('smyl_report_client_error')}) as ok` },
  '20261117150000': { sentinel: "select (to_regclass('public.smyl_cfdi_stamp_events') is not null and exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_cfdi_drafts' and column_name = 'provider_invoice_id')) as ok" },
  '20261117170000': { sentinel: "select exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_cfdi_drafts' and column_name = 'cancellation_status') as ok" },
  '20261118120000': { sentinel: "select exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_professionals' and column_name = 'phone') as ok" },
  '20261118130000': { sentinel: `select (to_regclass('public.smyl_schedule_rules') is not null and ${proc('smyl_set_professional_travel_margin')} and ${proc('smyl_professional_travel_conflicts')}) as ok` },
  '20261118100000': { sentinel: "select exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_cfdi_drafts' and column_name = 'last_emailed_at') as ok" },
  '20261122090000': { reapply: true }, // solo create index if not exists (idempotente por diseño)
  '20261123100000': { sentinel: "select (to_regclass('public.smyl_data_rights_requests') is not null and to_regclass('public.smyl_patient_privacy_events') is not null and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_export_patient_data')) as ok" },
  '20261124100000': { sentinel: "select (to_regclass('public.smyl_consent_links') is not null and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_consent_link_sign')) as ok" },
  '20261124200000': { sentinel: "select (to_regclass('public.smyl_privacy_settings') is not null and to_regclass('public.smyl_consent_dispatches') is not null and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_privacy_dispatch_claim')) as ok" },
  '20261126211000': { sentinel: `select (exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_informed_consents' and column_name = 'revoked_auth_method') and ${proc('smyl_issue_prescription_core_20261125')} and ${proc('smyl_void_prescription_core_20261125')} and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_revoke_informed_consent' and p.prosrc like '%smyl_recent_auth_method%')) as ok` },
  '20261126220000': { sentinel: `select (to_regclass('public.smyl_orthodontic_cases') is not null and to_regclass('public.smyl_orthodontic_case_versions') is not null and to_regclass('public.smyl_orthodontic_controls') is not null and ${proc('smyl_get_orthodontic_case')} and ${proc('smyl_create_orthodontic_control')} and ${proc('smyl_transition_orthodontic_phase')} and ${proc('smyl_activate_orthodontic_case')}) as ok` },
  '20261128140000': { sentinel: `select (exists(select 1 from information_schema.columns where table_schema='public' and table_name='smyl_proposals' and column_name='treatment_id' and udt_name='uuid') and to_regclass('public.smyl_proposal_decisions') is not null and to_regclass('public.smyl_proposal_decision_items') is not null and to_regclass('public.smyl_treatment_plan_carries') is not null and to_regclass('public.smyl_treatment_transition_requests') is not null and ${proc('smyl_save_clinical_plan_v3')} and ${proc('smyl_save_proposal_v4')} and ${proc('smyl_record_proposal_decision_v1')} and ${proc('smyl_post_proposal_decision_charges_v1')} and ${proc('smyl_transition_treatment_v1')}) as ok` },
  '20261128150000': { sentinel: `select (to_regclass('public.smyl_procedure_executions') is not null and ${proc('smyl_sync_procedure_executions_v1')} and ${proc('smyl_create_procedure_note_v1')} and ${proc('smyl_set_procedure_execution_status_v1')} and ${proc('smyl_link_procedure_evidence_v1')}) as ok` },
  '20261203200000': { sentinel: `select (to_regclass('public.smyl_inventory_count_runs') is not null and to_regclass('public.smyl_inventory_import_runs') is not null and to_regclass('public.smyl_appointment_material_declarations') is not null and ${proc('smyl_post_inventory_count')} and ${proc('smyl_set_inventory_item_controls')} and ${proc('smyl_import_inventory_items')} and ${proc('smyl_inventory_movements_page')} and ${proc('smyl_inventory_appointment_material')} and ${proc('smyl_declare_no_material')} and ${proc('smyl_inventory_operation_status')} and ${proc('smyl_inventory_serial_guard')} and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_inventory_snapshot' and pg_get_function_result(p.oid) like '%usable_on_hand%')) as ok` },
  '20261214100000': { sentinel: `select (to_regclass('public.smyl_patient_branch_shares') is not null and ${proc('smyl_is_global_actor')} and ${proc('smyl_patient_in_my_branches')} and ${proc('smyl_share_patient_with_branch')} and ${proc('smyl_transfer_patient_branch')} and ${proc('smyl_patient_branch_guard')} and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_effective_scope' and pg_get_functiondef(p.oid) like '%branches.all%')) as ok` },
  '20261214200000': { sentinel: `select (${proc('smyl_actor_in_branch')} and ${proc('smyl_my_branch_ids')} and ${proc('smyl_guard_branch_write')} and ${proc('smyl_guard_patient_write')} and exists(select 1 from pg_trigger t where t.tgname='smyl_branch_guard' and not t.tgisinternal) and ${proc('smyl_executive_dashboard_unscoped')}) as ok` },
  '20261217100000': { sentinel: `select (${proc('smyl_tenant_active')} and ${proc('smyl_tenant_member_can_read')} and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_current_tenant' and p.prosrc like '%smyl_tenant_active%') and exists(select 1 from pg_policies where schemaname = 'public' and tablename = 'camila_tenants' and policyname = 'camila_tenants_select_propia') and ${proc('smyl_member_of_other_tenant')} and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_case_owner' and p.prosrc like '%smyl_tenant_active%')) as ok` },
  '20270127100000': { sentinel: `select (${proc('smyl_actor_is_global_explicit')} and ${proc('smyl_actor_branch_ids_explicit')} and ${proc('smyl_actor_in_branch_explicit')} and ${proc('smyl_actor_patient_in_branches_explicit')} and exists(select 1 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='smyl_actor_is_global_explicit' and p.prosrc like '%smyl_tenant_active%') and exists(select 1 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='smyl_lana_patient_candidates' and pg_get_function_identity_arguments(p.oid) like '%p_actor%')) as ok` },
  '20270127110000': { sentinel: `select (exists(select 1 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='smyl_guard_branch_write' and pg_get_functiondef(p.oid) like '%pg_trigger_depth%' and pg_get_functiondef(p.oid) like '%v_clinical%' and pg_get_functiondef(p.oid) like '%is distinct from v_old%') and exists(select 1 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='smyl_guard_patient_write' and pg_get_functiondef(p.oid) like '%pg_trigger_depth%') and (select count(*) from pg_trigger t where t.tgname='smyl_branch_guard' and not t.tgisinternal) >= 20 and exists(select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid where t.tgname='smyl_branch_guard' and c.relname='smyl_encounters' and not t.tgisinternal and position('patient' in encode(t.tgargs,'escape')) > 0) and exists(select 1 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='smyl_waitlist_add' and pg_get_functiondef(p.oid) like '%de otra sucursal.%')) as ok` },
  '20270202110000': { sentinel: `select (exists(select 1 from pg_policies where schemaname='public' and tablename='camila_casos' and policyname='camila_casos_scope_read') and ${proc('smyl_proposal_photo_path_allowed')} and ${proc('smyl_case_visible')} and ${proc('smyl_actor_case_visible_explicit')} and exists(select 1 from pg_trigger t where t.tgname='smyl_camila_casos_guard' and not t.tgisinternal) and exists(select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='proposal_photos_permission_read' and qual like '%smyl_proposal_photo_path_allowed%')) as ok` },
  '20270131100000': { sentinel: `select (to_regclass('public.smyl_patient_access_log') is not null and ${proc('smyl_log_patient_access')} and ${proc('smyl_cross_branch_access_report')}) as ok` },
  '20270130100000': { sentinel: `select (${proc('smyl_set_patient_branch')} and exists(select 1 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='smyl_patient_branch_guard' and pg_get_functiondef(p.oid) like '%smyl.assign_patient_branch%')) as ok` },
  '20270129120000': { sentinel: `select (to_regclass('public.smyl_patient_branch_backfill_log') is not null and ${proc('smyl_patient_branch_backfill_preview')} and ${proc('smyl_patient_branch_backfill_apply')} and ${proc('smyl_patient_branch_backfill_rows')} and exists(select 1 from pg_trigger t where t.tgname='smyl_patient_branch_default' and not t.tgisinternal)) as ok` },
  '20270128120000': { sentinel: `select (${proc('smyl_professional_branch_remove_guard')} and exists(select 1 from pg_trigger t where t.tgname='smyl_professional_branch_remove_guard' and not t.tgisinternal) and exists(select 1 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='smyl_can_access_schedule_row' and pg_get_functiondef(p.oid) like '%smyl_my_branch_ids%') and exists(select 1 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='smyl_validate_service_appointment_slot' and pg_get_functiondef(p.oid) like '%b.branch_id=p_branch_id and p_room_id is not null%') and exists(select 1 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='smyl_schedule_free_slots' and pg_get_functiondef(p.oid) !~ 'bl\\.branch_id = p_branch_id\\s+and bl\\.professional_id') and exists(select 1 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='smyl_inbox_available_slots_v2' and pg_get_functiondef(p.oid) !~ 'bl\\.branch_id=c\\.branch_id\\s+and bl\\.professional_id')) as ok` },
  '20261203100000': { sentinel: `select (exists(select 1 from information_schema.columns where table_schema='public' and table_name='camila_pacientes' and column_name='ciclo_vida') and exists(select 1 from information_schema.columns where table_schema='public' and table_name='camila_pacientes' and column_name='convertido_at') and ${proc('smyl_promote_prospect')} and ${proc('smyl_promote_prospect_on_attendance')} and ${proc('smyl_patient_lifecycle_guard')}) as ok` },
  '20261205100000': { sentinel: `select (${proc('smyl_procedure_block_issue')} and ${proc('smyl_procedure_block_valid')} and ${proc('smyl_note_procedure_guard')} and exists(select 1 from pg_trigger t where t.tgrelid = 'public.smyl_clinical_notes'::regclass and t.tgname = 'smyl_note_procedure_guard' and not t.tgisinternal)) as ok` },
  '20261205110000': { sentinel: `select (to_regclass('public.smyl_procedure_performances') is not null and ${proc('smyl_project_procedure_performance')} and ${proc('smyl_procedure_performance_guard')} and exists(select 1 from pg_trigger t where t.tgrelid = 'public.smyl_procedure_executions'::regclass and t.tgname = 'smyl_project_procedure_performance' and not t.tgisinternal)) as ok` },
  '20261205120000': { sentinel: `select (to_regclass('public.smyl_encounters') is not null and ${proc('smyl_open_encounter')} and ${proc('smyl_close_encounter')} and ${proc('smyl_find_open_encounter')} and ${proc('smyl_link_note_to_encounter')} and exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_clinical_notes' and column_name = 'encounter_id')) as ok` },
  '20261205130000': { sentinel: `select (${proc('smyl_encounter_overview')} and ${proc('smyl_patient_encounters')}) as ok` },
  '20261205140000': { sentinel: `select (to_regclass('public.smyl_note_context_refs') is not null and ${proc('smyl_link_prescription_to_encounter')} and ${proc('smyl_capture_note_context')} and exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_prescriptions' and column_name = 'encounter_id') and exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_inventory_movements' and column_name = 'encounter_id')) as ok` },
  '20261205150000': { sentinel: `select (to_regclass('public.smyl_history_proposals') is not null and ${proc('smyl_propose_history_change')} and ${proc('smyl_decide_history_proposal')} and ${proc('smyl_withdraw_history_proposal')}) as ok` },
  '20261205160000': { sentinel: `select (${proc('smyl_appointment_clinical_overview')} and ${proc('smyl_consulta_migration_report')}) as ok` },
  '20261205170000': { sentinel: `select (${proc('smyl_ensure_encounter')} and ${proc('smyl_encounter_has_content')}) as ok` },
  '20261205180000': { sentinel: `select (${proc('smyl_procedure_block_draft_issue')} and ${proc('smyl_update_procedure_note')}) as ok` },
  '20261205190000': { sentinel: `select (to_regclass('public.smyl_clinical_policies') is not null and ${proc('smyl_get_clinical_policy')} and ${proc('smyl_set_clinical_policy')} and exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_history_proposals' and column_name = 'self_confirmed')) as ok` },
  '20261206100000': { sentinel: `select (exists(select 1 from information_schema.columns where table_schema='public' and table_name='smyl_reminder_settings' and column_name='quote_enabled') and exists(select 1 from information_schema.columns where table_schema='public' and table_name='smyl_reminder_settings' and column_name='quote_since') and to_regclass('public.smyl_quote_followup_messages') is not null and ${proc('smyl_quote_followup_waiting')} and ${proc('smyl_claim_quote_followups')}) as ok` },
  '20261206100500': { sentinel: `select (exists(select 1 from information_schema.columns where table_schema='public' and table_name='smyl_plan_templates' and column_name='revision') and exists(select 1 from information_schema.columns where table_schema='public' and table_name='smyl_plan_templates' and column_name='archived_at') and ${proc('smyl_plan_template_archive')}) as ok` },
  '20261206110000': { sentinel: `select (to_regclass('public.smyl_encounter_evidence_links') is not null and ${proc('smyl_set_encounter_evidence')} and exists(select 1 from pg_trigger t where t.tgrelid = to_regclass('public.smyl_encounter_evidence_links') and t.tgname = 'smyl_encounter_evidence_link_guard' and not t.tgisinternal)) as ok` },
  '20261206120000': { sentinel: `select ${proc('smyl_encounter_evidence_summary')} as ok` },
  '20261216100000': { sentinel: `select (to_regclass('public.smyl_simulation_consents') is not null and to_regclass('public.smyl_simulation_generations') is not null and ${proc('smyl_record_simulation_consent')} and ${proc('smyl_simulation_generation_feedback')} and ${proc('smyl_simulation_cost_summary')} and ${proc('smyl_simulation_generations_guard')}) as ok` },
  '20261217112000': { sentinel: `select exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_record_simulation_consent' and p.prosrc like '%sim-consent-v2%') as ok` },
  '20261217101000': { sentinel: `select (exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_simulation_generations' and column_name = 'analysis') and exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_simulation_generations' and column_name = 'analysis_request_id') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_simulation_cost_summary' and p.prosrc like '%analyze_smile_case_v1%')) as ok` },
  '20261218100000': { sentinel: `select (exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_simulation_generations' and column_name = 'verdict') and exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_simulation_generations' and column_name = 'verification') and exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_simulation_generations' and column_name = 'parent_request_id') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_simulation_cost_summary' and p.prosrc like '%verify_smile_result_v1%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_simulation_generations_guard' and p.prosrc like '%verification%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_simulation_generation_feedback' and p.prosrc like '%rechazado%')) as ok` },
  '20261219100000': { sentinel: `select exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_save_patient_case' and p.prosrc like '%whitening%') as ok` },
  '20261221100000': { sentinel: `select (to_regclass('public.smyl_oral_exam_records') is not null and ${proc('smyl_add_oral_exam_record')} and exists(select 1 from pg_trigger t where t.tgrelid = 'public.smyl_oral_exam_records'::regclass and t.tgname = 'smyl_oral_exam_records_immutable' and not t.tgisinternal)) as ok` },
  '20261230100000': { sentinel: `select exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_save_dental_record' and p.prosrc like '%[5-8][1-5]%' and p.prosrc like '%dentition%') as ok` },
  '20261231100000': { sentinel: `select (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('smyl_save_clinical_plan_v2', 'smyl_save_proposal_v2') and p.prosrc like '%[5-8][1-5]%') = 2 as ok` },
  '20270101100000': { sentinel: `select (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('smyl_save_photo_review', 'smyl_validate_photo_analysis', 'smyl_validate_radiograph_review', 'smyl_store_clinical_photo_ai_analysis') and p.prosrc like '%[5-8][1-5]%') = 4 and (select p.prosrc like '%mark->>''tooth'' !~ ''^([1-4][1-8]|[5-8][1-5])$''%' from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_save_dental_record') as ok` },
  '20270102100000': { sentinel: `select (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('smyl_save_clinical_plan_v2', 'smyl_save_proposal_v2') and p.prosrc like '%smyl_can_access_patient(p_tenant_id,p_patient_id,''clinical'')%' and p.prosrc like '%[5-8][1-5]%') = 2 as ok` },
  '20270102110000': { sentinel: `select (to_regclass('public.smyl_interview_intakes') is not null and exists(select 1 from pg_class c where c.oid = 'public.smyl_interview_intakes'::regclass and c.relrowsecurity) and ${proc('smyl_interview_intake_create')} and ${proc('smyl_interview_intake_list')} and ${proc('smyl_interview_intake_revoke')} and ${proc('smyl_interview_intake_pair')} and ${proc('smyl_interview_intake_contact')} and ${proc('smyl_interview_intake_consent')} and ${proc('smyl_interview_intake_submit')} and ${proc('smyl_purge_expired_interview_intakes')} and exists(select 1 from pg_trigger t where t.tgrelid = 'public.smyl_interview_intakes'::regclass and t.tgname = 'smyl_interview_intakes_audit' and not t.tgisinternal)) as ok` },
  '20270103100000': { sentinel: `select (${proc('smyl_interview_intake_get')} and ${proc('smyl_interview_intake_accept')} and ${proc('smyl_interview_intake_reject')} and ${proc('smyl_interview_intake_release')} and ${proc('smyl_interview_intake_matches')} and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_audit_interview_intake' and p.prosrc like '%linked_patient_id%' and p.prosrc like '%purged_at%')) as ok` },
  '20270104100000': { sentinel: `select (exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_interview_intakes' and column_name = 'voice') and exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_interview_intakes' and column_name = 'voice_transcript') and exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_interview_intakes' and column_name = 'voice_alerts') and ${proc('smyl_interview_intake_voice_consent')} and ${proc('smyl_interview_intake_voice_start')} and ${proc('smyl_interview_intake_voice_turn')} and ${proc('smyl_interview_intake_voice_alert')} and ${proc('smyl_interview_intake_voice_end')} and ${proc('smyl_interview_intake_voice_finish')} and ${proc('smyl_interview_intake_voice_provider')} and ${proc('smyl_interview_intake_voice_tts_check')} and exists(select 1 from pg_trigger t where t.tgrelid = 'public.smyl_interview_intakes'::regclass and t.tgname = 'smyl_interview_intakes_voice_wipe' and not t.tgisinternal) and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_pair' and p.prosrc like '%used_seconds%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_voice_tts_check' and p.pronargs = 3) and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_purge_expired_interview_intakes' and p.prosrc like '%voice_transcript%')) as ok` },
  '20270105100000': { sentinel: `select (${proc('smyl_interview_intake_voice_suspend')} and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_voice_start' and p.pronargs = 5) and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_voice_start' and p.pronargs = 4)) as ok` },
  '20270106100000': { sentinel: `select (exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_interview_intakes' and column_name = 'voice_review') and ${proc('smyl_interview_intake_voice_review')} and ${proc('smyl_interview_intake_voice_review_get')} and ${proc('smyl_interview_intake_voice_confirm')} and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_voice_wipe' and p.prosrc like '%voice_review%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_guard' and p.prosrc like '%voice_review%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_purge_expired_interview_intakes' and p.prosrc like '%voice_review%')) as ok` },
  '20270107110000': { sentinel: `select (exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_interview_intakes' and column_name = 'urgent_alert') and exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_interview_intakes' and column_name = 'urgent_ack_at') and ${proc('smyl_interview_intake_urgent_list')} and ${proc('smyl_interview_intake_urgent_ack')} and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_voice_alert' and p.prosrc like '%urgent_alert%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_voice_wipe' and p.prosrc like '%urgent_alert%')) as ok` },
  '20261220110000': { sentinel: `select (to_regclass('public.smyl_fx_history') is not null and ${proc('smyl_fx_status')} and exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_cost_settings' and column_name = 'fx_updated_at') and exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_cost_settings' and column_name = 'fx_rate_date') and exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_cost_settings' and column_name = 'fx_source')) as ok` },
  '20261220100000': { sentinel: "select coalesce((select pg_get_constraintdef(c.oid) like '%patient_import%' from pg_constraint c where c.conname = 'smyl_ai_usage_log_feature_check' and c.conrelid = to_regclass('public.smyl_ai_usage_log')), false) as ok" },
  '20261222100000': { sentinel: "select coalesce((select pg_get_constraintdef(c.oid) like '%mila_tts%' from pg_constraint c where c.conname = 'smyl_ai_usage_log_feature_check' and c.conrelid = to_regclass('public.smyl_ai_usage_log')), false) as ok" },
  '20261215100000': { reapply: true }, // solo create or replace de una función (idempotente por diseño)
  '20261217110000': { sentinel: `select (to_regclass('public.smyl_platform_leads') is not null and to_regclass('public.smyl_platform_audit') is not null and ${proc('smyl_platform_clinics')} and ${proc('smyl_platform_set_tenant_active')} and ${proc('smyl_platform_leads_list')} and ${proc('smyl_platform_lead_save')} and exists(select 1 from pg_trigger t where t.tgrelid = 'public.smyl_platform_audit'::regclass and t.tgname = 'smyl_platform_audit_no_change' and not t.tgisinternal)) as ok` },
  '20261228100000': { sentinel: `select (exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'camila_tenants' and column_name = 'is_internal') and exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'camila_tenants' and column_name = 'internal_marked_at') and ${proc('smyl_platform_set_tenant_internal')} and exists(select 1 from pg_constraint c where c.conname = 'smyl_platform_audit_action_check' and c.conrelid = 'public.smyl_platform_audit'::regclass and pg_get_constraintdef(c.oid) like '%clinic_mark_internal%')) as ok` },
  '20261229100000': { sentinel: `select (exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_bootstrap_clinic' and p.pronargs = 2) and exists(select 1 from pg_policies where schemaname = 'public' and tablename = 'mila_sessions' and policyname = 'mila_sessions_select_miembros' and qual like '%smyl_is_global_actor%') and exists(select 1 from pg_trigger where tgname = 'smyl_patient_care_team_audit')) as ok` },
  '20261229110000': { sentinel: `select (exists(select 1 from pg_policies where schemaname = 'public' and tablename = 'smyl_payment_plans' and policyname = 'smyl_payment_plans_read' and qual like '%smyl_can_access_finance_patient%') and exists(select 1 from pg_policies where schemaname = 'public' and tablename = 'smyl_waitlist_entries' and policyname = 'smyl_waitlist_entries_read' and qual like '%smyl_can_access_schedule_row%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_finance_account_balances' and pg_get_functiondef(p.oid) like '%smyl_can_access_finance_patient%')) as ok` },
  '20261229120000': { sentinel: `select (exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_inventory_lot_stock' and pg_get_functiondef(p.oid) like '%smyl_inventory_location_visible%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_executive_dashboard' and pg_get_functiondef(p.oid) like '%v_set%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_inventory_consumption_report' and pg_get_functiondef(p.oid) like '%inventory.costs%')) as ok` },
  '20261229130000': { sentinel: `select (exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_compliance_overview' and pg_get_functiondef(p.oid) like '%smyl_actor_in_branch%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_daily_sanitation_overview' and pg_get_functiondef(p.oid) like '%smyl_actor_in_branch%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_appointment_quote_candidates' and pg_get_functiondef(p.oid) like '%smyl_can_access_schedule_row%')) as ok` },
  '20261231200000': { sentinel: `select (${proc('smyl_platform_lead_from_tenant')} and exists(select 1 from pg_trigger t where t.tgrelid = 'public.camila_tenants'::regclass and t.tgname = 'smyl_platform_lead_from_tenant' and not t.tgisinternal)) as ok` },
  '20270107100000': { sentinel: `select (${proc('smyl_platform_set_tenant_expiry')} and ${proc('smyl_platform_set_tenant_plan')} and ${proc('smyl_platform_set_storage_limit')} and ${proc('smyl_platform_note_add')} and ${proc('smyl_platform_clinic_detail')} and to_regclass('public.smyl_platform_notes') is not null and exists(select 1 from pg_constraint c where c.conname = 'smyl_platform_audit_action_check' and c.conrelid = 'public.smyl_platform_audit'::regclass and pg_get_constraintdef(c.oid) like '%clinic_set_plan%') and exists(select 1 from pg_trigger where tgname = 'smyl_platform_notes_no_change' and not tgisinternal) and exists(select 1 from pg_trigger where tgname = 'smyl_platform_notes_no_truncate' and not tgisinternal)) as ok` },
  '20270108100000': { sentinel: `select (${proc('smyl_platform_clinic_owner')} and ${proc('smyl_platform_lead_for_invite')} and ${proc('smyl_platform_log_action')} and exists(select 1 from pg_constraint c where c.conname = 'smyl_platform_audit_action_check' and c.conrelid = 'public.smyl_platform_audit'::regclass and pg_get_constraintdef(c.oid) like '%lead_invite%')) as ok` },
  '20270109100000': { sentinel: `select (${proc('smyl_platform_check_sentinels')} and ${proc('smyl_platform_client_errors_summary')}) as ok` },
  '20270110100000': { sentinel: `select (exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_interview_intakes' and column_name = 'followup_ok_at') and exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_interview_intakes' and column_name = 'followup_done_at') and ${proc('smyl_interview_intake_followup')} and ${proc('smyl_interview_intake_unfinished_list')} and ${proc('smyl_interview_intake_followup_done')}) as ok` },
  '20270112100000': { sentinel: `select (${proc('smyl_interview_intake_screen_tts_check')}) as ok` },
  '20270118100000': { sentinel: `select (${proc('smyl_post_consulta_charges')} and exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_finance_charges' and column_name = 'origin') and exists(select 1 from pg_indexes where schemaname = 'public' and indexname = 'smyl_finance_charges_consulta_once_idx') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_guard_finance_scope_write' and p.prosrc like '%smyl.consulta_charge%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_post_consulta_charges' and p.prosrc like '%manual_charges_present%')) as ok` },
  '20270113100000': { sentinel: `select (${proc('smyl_interview_intake_voice_profile')}) as ok` },
  '20270114100000': { sentinel: `select (${proc('smyl_interview_intake_metrics')}) as ok` },
  '20270115100000': { sentinel: `select (exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_voice_start' and p.pronargs = 5 and p.prosrc like '%smyl:datos-por-voz%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_voice_tts_check' and p.prosrc like '%smyl:datos-por-voz%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_unfinished_list' and p.prosrc like '%smyl:datos-por-voz%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_metrics' and p.prosrc like '%smyl:datos-por-voz%')) as ok` },
  '20270116100000': { sentinel: `select (exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_voice_wipe' and p.prosrc like '%smyl:urgencia-se-conserva%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_revoke' and p.prosrc like '%smyl:urgencia-se-conserva%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_reject' and p.prosrc like '%smyl:urgencia-se-conserva%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_release' and p.prosrc like '%smyl:urgencia-se-conserva%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_pair' and p.prosrc like '%smyl:urgencia-se-conserva%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_purge_expired_interview_intakes' and p.prosrc like '%smyl:urgencia-se-conserva%')) as ok` },
  '20270117100000': { sentinel: `select exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_voice_exempt' and p.pronargs = 3 and p.prosrc like '%smyl:voz-cuentas-de-prueba%') as ok` },
  '20270118110000': { sentinel: `select exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_unfinished_list' and p.prosrc like '%smyl:recordatorio-whatsapp%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_followup_reminded' and p.pronargs = 1) as ok` },
  '20270124100000': { sentinel: `select (exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_collection_reminders' and column_name = 'request_key') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_log_collection_reminder' and p.pronargs = 4 and p.prosrc like '%smyl:cobro-idempotente%')) as ok` },
  '20270122100000': { sentinel: `select (exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_services' and column_name = 'consulta_tipo') and exists(select 1 from pg_constraint where conname = 'smyl_services_consulta_tipo_check' and conrelid = 'public.smyl_services'::regclass)) as ok` },
  '20270129110000': { sentinel: "select coalesce((select pg_get_constraintdef(c.oid) like '%material_suggest%' from pg_constraint c where c.conname = 'smyl_ai_usage_log_feature_check' and c.conrelid = to_regclass('public.smyl_ai_usage_log')), false) as ok" },
  '20270129100000': { sentinel: `select exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_service_material_usual' and p.pronargs = 2 and p.prosecdef) as ok` },
  '20270128110000': { sentinel: `select (exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_services' and column_name = 'consulta_defaults' and data_type = 'jsonb') and exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_services' and column_name = 'next_visit_days' and data_type = 'integer') and exists(select 1 from pg_constraint where conname = 'smyl_services_consulta_defaults_check' and conrelid = 'public.smyl_services'::regclass) and exists(select 1 from pg_constraint where conname = 'smyl_services_next_visit_days_check' and conrelid = 'public.smyl_services'::regclass)) as ok` },
  '20270123110000': { sentinel: `select (to_regclass('public.smyl_aftercare_protocols') is not null and to_regclass('public.smyl_aftercare_jobs') is not null and to_regclass('public.smyl_aftercare_replies') is not null and ${proc('smyl_aftercare')} and ${proc('smyl_aftercare_worker')} and ${proc('smyl_aftercare_asset')} and ${proc('smyl_aftercare_target')}) as ok` },
  // El bloque que programa el cron va en la misma transacción que la función: si la función existe, el programador quedó.
  '20270123111000': { sentinel: `select exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_aftercare_tick' and p.pronargs = 0 and p.prosrc like '%/functions/v1/lana-aftercare%') as ok` },
  '20270123120000': { sentinel: `select exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'smyl_services' and column_name = 'en_consulta' and data_type = 'boolean' and is_nullable = 'NO') as ok` },
  '20270126100000': { sentinel: `select (exists(select 1 from information_schema.tables where table_schema = 'public' and table_name = 'smyl_service_categories') and exists(select 1 from pg_policies where schemaname = 'public' and tablename = 'smyl_service_categories' and policyname = 'smyl_service_categories_manage') and exists(select 1 from pg_trigger where tgname = 'smyl_service_categories_guard_bd' and tgrelid = 'public.smyl_service_categories'::regclass)) as ok` },
  '20270119100000': { sentinel: "select exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_platform_client_errors_summary' and p.prosrc like '%smyl:errores-con-contexto%') as ok" },
  '20270119110000': { sentinel: `select exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_metrics' and p.pronargs = 1 and p.prosrc like '%smyl:medir-recordatorios%') as ok` },
  '20270124110000': { sentinel: `select (to_regclass('public.smyl_aftercare_trials') is not null and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_aftercare_trial' and p.prosrc like '%smyl:ensayo-posconsulta%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_aftercare_trial_redeem' and p.prosrc like '%smyl:ensayo-posconsulta%')) as ok` },
  '20270126110000': { sentinel: `select (to_regclass('public.smyl_gmail_connection_branches') is not null and exists(select 1 from information_schema.columns where table_schema='public' and table_name='smyl_gmail_connections' and column_name='google_subject') and exists(select 1 from information_schema.columns where table_schema='public' and table_name='smyl_gmail_deliveries' and column_name='connection_id') and ${proc('smyl_gmail_save_connection_settings')} and exists(select 1 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='smyl_gmail_claim_delivery' and p.pronargs=7)) as ok` },
  '20270125100000': { sentinel: `select (to_regclass('public.smyl_platform_settings') is not null and ${proc('smyl_platform_support_get')} and ${proc('smyl_platform_support_set')} and ${proc('smyl_support_contact')} and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_platform_log_action' and p.prosrc like '%platform_support_set%')) as ok` },
  '20270204100000': { sentinel: `select (exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_patient_pending' and p.pronargs = 1 and p.prosrc like '%smyl:mila-pendiente-ficha%') and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_interview_intake_patient_done' and p.pronargs = 2 and p.prosrc like '%smyl:mila-pendiente-ficha%')) as ok` },
  '20270120100000': { sentinel: `select ${proc('smyl_platform_clinic_activity')} as ok` },
  '20270111100000': { sentinel: "select exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_decide_history_proposal' and pg_get_functiondef(p.oid) like '%smyl:conserva-lista-corta%') as ok" },
  '20261202110000': { reapply: true }, // solo create or replace de una función (idempotente por diseño)
  '20261202100000': { reapply: true }, // solo create or replace de una función (idempotente por diseño)
  '20270201100000': { sentinel: `select (to_regclass('public.smyl_appointment_procedures') is not null and exists(select 1 from information_schema.columns where table_schema='public' and table_name='smyl_appointment_procedures' and column_name='quote_link_created') and ${proc('smyl_link_appointment_procedure')} and ${proc('smyl_unlink_appointment_procedure')} and ${proc('smyl_appointment_procedure')} and ${proc('smyl_patient_procedure_appointments')}) as ok` },
  '20270202100000': { sentinel: `select exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_consulta_tooth_evidence' and p.pronargs = 2 and p.prosecdef) as ok` },
  '20270203100000': { sentinel: `select (to_regclass('public.smyl_dental_study_teeth') is not null and to_regclass('public.smyl_dental_study_teeth_versions') is not null and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_set_dental_study_teeth' and p.pronargs = 3 and p.prosecdef) and exists(select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'smyl_consulta_tooth_evidence' and p.prosrc like '%smyl_dental_study_teeth%')) as ok` },
  '20270203120000': { sentinel: `select (exists(select 1 from information_schema.columns where table_schema='public' and table_name='smyl_inventory_items' and column_name='usage_mode') and exists(select 1 from pg_constraint where conname='smyl_inventory_items_usage_mode_check') and exists(select 1 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname='smyl_create_inventory_item' and pg_get_functiondef(p.oid) like '%usage_mode%')) as ok` },
  '20270205100000': { sentinel: `select (to_regclass('public.smyl_interview_intake_photos') is not null and exists(select 1 from pg_class c where c.oid = 'public.smyl_interview_intake_photos'::regclass and c.relrowsecurity) and exists(select 1 from storage.buckets b where b.id = 'smyl-intake-photos') and ${proc('smyl_interview_intake_photo_reserve')} and ${proc('smyl_interview_intake_photo_uploaded')} and ${proc('smyl_interview_intake_photo_remove')} and ${proc('smyl_interview_intake_photo_list_public')} and ${proc('smyl_interview_intake_photos')} and ${proc('smyl_interview_intake_photo_readable')} and ${proc('smyl_interview_intake_photo_cleanup_candidates')} and ${proc('smyl_interview_intake_photo_mark_deleted')} and exists(select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'smyl_intake_photos_read')) as ok` },
};

// Decide qué hacer con cada versión pendiente. `resultadoSentinela(version)` devuelve true/false (ya consultado).
function planificar(pendientes: any, resultadoSentinela: any) {
  const acciones = [];
  for (const v of pendientes) {
    const regla = SENTINELAS[v];
    if (!regla) acciones.push({ version: v, accion: 'desconocida' });
    else if (regla.reapply) acciones.push({ version: v, accion: 'reaplicar_y_registrar' });
    else acciones.push({ version: v, accion: resultadoSentinela(v) ? 'registrar' : 'no_aplicada' });
  }
  return acciones;
}

return { SENTINELAS, planificar };
})();

// ── _shared/smyl-platform-core.mjs ──
const { CONTRACT_VERSION, MAX_BODY_BYTES, RENEWS_SOON_DAYS, MIN_SECRET_LENGTH, LEAD_ETAPAS, LEAD_ORIGENES, LEAD_FIELDS, MAX_EXPIRY_DAYS, MAX_STORAGE_GB, MAX_NOTE_LENGTH, MAX_ERRORS_DAYS, DEFAULT_ERRORS_DAYS, HEALTH_NOTE, PLATFORM_SECRETS, safeEqual, classifyClinic, monthlyPriceMxn, enrichClinics, validateLead, normalizeSupportWhatsapp, maskEmail, mapDbError, manejar } = (() => {
// SMYL · Consola de la plataforma: núcleo puro (sin Deno ni red) de la Edge Function `smyl-platform`.
// Contrato: docs/SMYL_PLATFORM_CONSOLE_CONTRACT.md. Lo llama SOLO el servidor de LANA con un secreto compartido; nunca el navegador.
// Nunca devuelve datos de pacientes, contenido clínico, chats, secretos ni configuración: solo la clínica como cliente y conteos.
// (Parámetros sin desestructurar: el empaquetador anota tipos.)

const CONTRACT_VERSION = 1;
const MAX_BODY_BYTES = 32 * 1024;
const RENEWS_SOON_DAYS = 5;
const MIN_SECRET_LENGTH = 32;
const LEAD_ETAPAS = ["nuevo", "contactado", "demo", "prueba", "convertido", "descartado"];
const LEAD_ORIGENES = ["sitio", "whatsapp", "referido", "registro", "otro"];
const LEAD_FIELDS = ["nombre", "clinica", "telefono", "email", "ciudad", "origen", "etapa", "siguiente_accion", "demo_at", "notas", "tenant_id"];
const LEAD_LIMITS = { nombre: 120, clinica: 160, telefono: 30, email: 200, ciudad: 120, siguiente_accion: 300, notas: 2000 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DAY = 86400000;
const MAX_EXPIRY_DAYS = 400;
const MAX_STORAGE_GB = 10240;
const MAX_NOTE_LENGTH = 2000;
const MAX_ERRORS_DAYS = 30;
const DEFAULT_ERRORS_DAYS = 7;
const HEALTH_NOTE = "Solo se comprueban las migraciones con sentinel registrado; las demás no se pueden verificar desde aquí.";

// Secretos y credenciales de las Edge Functions (lista estática; solo se informa si están configurados, nunca su valor).
// Regla: credenciales de proveedores y secretos propios (claves API, tokens, contraseñas, cifrado —incluida la llave anterior
// SMYL_LANA_ENCRYPTION_KEY_PREVIOUS—, webhooks, crons).
// Excluidos: SUPABASE_*/SB_* (los pone la plataforma), límites (*_LIMIT, *_CAP, *_ATTEMPTS, *_TIMEOUT_MS), modelos, voces y banderas
// (*_MODEL, *_ENABLED, *_ENFORCED, *_REQUIRE_*), URLs y hosts permitidos (APP_URL, *_URL, *_HOSTS), versiones y precios de planes.
const PLATFORM_SECRETS = [
  { name: "SMYL_PLATFORM_ADMIN_SECRET", area: "consola" },
  { name: "OPENAI_API_KEY", area: "ia" },
  { name: "ANTHROPIC_API_KEY", area: "ia" },
  { name: "CLAUDE_API_KEY", area: "ia" },
  { name: "GEMINI_API_KEY", area: "ia" },
  { name: "ELEVENLABS_API_KEY", area: "voz" },
  { name: "TURNSTILE_SECRET_KEY", area: "seguridad" },
  { name: "OPENPAY_MERCHANT_ID", area: "cobro" },
  { name: "OPENPAY_PRIVATE_KEY", area: "cobro" },
  { name: "OPENPAY_PUBLIC_KEY", area: "cobro" },
  { name: "OPENPAY_WEBHOOK_USER", area: "cobro" },
  { name: "OPENPAY_WEBHOOK_PASSWORD", area: "cobro" },
  { name: "STRIPE_SECRET_KEY", area: "cobro" },
  { name: "STRIPE_WEBHOOK_SECRET", area: "cobro" },
  { name: "STRIPE_CONSUMABLES_WEBHOOK_SECRET", area: "cobro" },
  { name: "FACTURAPI_USER_KEY", area: "facturacion" },
  { name: "FACTURAPI_ENCRYPTION_KEY", area: "facturacion" },
  { name: "BANXICO_TOKEN", area: "tipo_de_cambio" },
  { name: "SMYL_FX_CRON_SECRET", area: "tipo_de_cambio" },
  { name: "SMYL_REMINDERS_CRON_SECRET", area: "recordatorios" },
  { name: "GOOGLE_CALENDAR_CLIENT_ID", area: "calendario" },
  { name: "GOOGLE_CALENDAR_CLIENT_SECRET", area: "calendario" },
  { name: "GOOGLE_CALENDAR_SYNC_SECRET", area: "calendario" },
  { name: "GOOGLE_CALENDAR_TOKEN_ENCRYPTION_KEY", area: "calendario" },
  { name: "GOOGLE_GMAIL_CLIENT_ID", area: "correo" },
  { name: "GOOGLE_GMAIL_CLIENT_SECRET", area: "correo" },
  { name: "GOOGLE_GMAIL_TOKEN_ENCRYPTION_KEY", area: "correo" },
  { name: "LANA_API_KEY", area: "lana" },
  { name: "LANA_WEBHOOK_SECRET", area: "lana" },
  { name: "SMYL_LANA_PLATFORM_SECRET", area: "lana" },
  { name: "SMYL_LANA_SCHEDULING_SECRET", area: "lana" },
  { name: "SMYL_LANA_ENCRYPTION_KEY", area: "lana" },
  { name: "SMYL_LANA_ENCRYPTION_KEY_PREVIOUS", area: "lana" },
  { name: "SMYL_MUSE_WEBHOOK_SECRET", area: "muse" },
  { name: "SMYL_MUSE_WORKER_SECRET", area: "muse" },
  { name: "SMYL_NEGOTIATION_WEBHOOK_SECRET", area: "negociacion" },
  { name: "META_APP_SECRET", area: "meta" },
  { name: "META_TOKEN", area: "meta" },
  { name: "META_WEBHOOK_VERIFY_TOKEN", area: "meta" },
  { name: "RADIOGRAPH_DENTAL_API_KEY", area: "radiografia" },
  { name: "RADIOGRAPH_QC_API_KEY", area: "radiografia" },
];

// Comparación de secretos que no se corta en el primer byte distinto.
function safeEqual(a: any, b: any) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const x = enc.encode(a), y = enc.encode(b);
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i += 1) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

// ---------------------------------------------------------------------------------------------------------------------
// Segmento comercial de una clínica.
//   inactive/suspended : activo = false (suspensión administrativa; manda sobre todo lo demás).
//                        billing_active_while_suspended = true si aun suspendida tiene suscripción de producción active/past_due (Openpay sigue cobrando).
//   active             : suscripción de PRODUCCIÓN en estado active o past_due. payment_state: failed_grace (past_due),
//                        cancels_at_period_end (cancelará al cerrar el periodo), renews_soon (próximo cobro en 0..5 días, fecha UTC), ok.
//   inactive/expired   : sin suscripción que pague y vence_en ANTERIOR a ahora.
//   trial              : sin suscripción Openpay de producción activa y no vencida (prueba real, pago manual, Stripe heredado, canceladas con periodo vigente). Sandbox no cuenta como pago.
//   internal           : clínica marcada como interna / de prueba (internal = true). Manda sobre todo lo demás, no cuenta en totales ni MRR.
function classifyClinic(clinic: any, now: any) {
  const at = now instanceof Date ? now : new Date(now);
  if (clinic && clinic.internal === true) {
    const bi = clinic.billing;
    const payingInternal = !!(bi && bi.environment === "production" && (bi.status === "active" || bi.status === "past_due"));
    return { segment: "internal", reason: null, payment_state: null, billing_active_while_suspended: clinic.activo === false && payingInternal };
  }
  const b = clinic ? clinic.billing : null;
  const paying = !!(b && b.environment === "production" && (b.status === "active" || b.status === "past_due"));
  if (!clinic || clinic.activo === false) return { segment: "inactive", reason: "suspended", payment_state: null, billing_active_while_suspended: paying };
  if (paying) {
    if (b.status === "past_due") return { segment: "active", reason: null, payment_state: "failed_grace", billing_active_while_suspended: false };
    if (b.cancel_at_period_end === true) return { segment: "active", reason: null, payment_state: "cancels_at_period_end", billing_active_while_suspended: false };
    const next = typeof b.next_charge_date === "string" ? Date.parse(b.next_charge_date.slice(0, 10) + "T00:00:00Z") : NaN;
    const today = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate());
    const days = (next - today) / DAY;
    return { segment: "active", reason: null, payment_state: days >= 0 && days <= RENEWS_SOON_DAYS ? "renews_soon" : "ok", billing_active_while_suspended: false };
  }
  const vence = clinic.vence_en ? Date.parse(clinic.vence_en) : NaN;
  if (Number.isFinite(vence) && vence < at.getTime()) return { segment: "inactive", reason: "expired", payment_state: null, billing_active_while_suspended: false };
  return { segment: "trial", reason: null, payment_state: null, billing_active_while_suspended: false };
}

// MRR estimado en MXN: precio mensual del plan; anual = total anual / 12. Solo clínicas del segmento «active».
// Es una ESTIMACIÓN por precio de catálogo (no hay historial de cobros): no incluye descuentos, impuestos ni cobros reales.
function monthlyPriceMxn(billing: any) {
  const plan = billing ? resolverPlan(billing.plan_key, billing.periodo) : null;
  if (!plan) return null;
  const total = plan.periodo === "anual" ? (plan.total_anual ?? plan.amount) / 12 : plan.amount;
  return Math.round(total * 100) / 100;
}

function enrichClinics(clinics: any, now: any) {
  const list = Array.isArray(clinics) ? clinics : [];
  const totals = { active: 0, inactive: 0, trial: 0, suspended: 0, expired: 0, internal: 0 };
  let mrr = 0, unpriced = 0;
  const out = list.map((c) => {
    const k = classifyClinic(c, now);
    if (k.segment === "internal") {
      totals.internal += 1;
      return { ...c, internal: true, segment: k.segment, segment_reason: k.reason, payment_state: k.payment_state, billing_active_while_suspended: k.billing_active_while_suspended };
    }
    totals[k.segment] += 1;
    if (k.reason === "suspended") totals.suspended += 1;
    if (k.reason === "expired") totals.expired += 1;
    if (k.segment === "active") {
      const price = monthlyPriceMxn(c.billing);
      if (price === null) unpriced += 1; else mrr += price;
    }
    return { ...c, internal: false, segment: k.segment, segment_reason: k.reason, payment_state: k.payment_state, billing_active_while_suspended: k.billing_active_while_suspended };
  });
  return { clinics: out, totals, mrr_mxn: Math.round(mrr * 100) / 100, mrr_estimate: true, mrr_unpriced: unpriced };
}

// ---------------------------------------------------------------------------------------------------------------------
// Prospecto: lista blanca, tipos, enums y formato básico. Devuelve { ok, lead } o { ok:false, message }.
function validateLead(input: any) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, message: "Los datos del prospecto no son válidos." };
  const lead = {};
  if (input.id !== undefined && input.id !== null && input.id !== "") {
    if (typeof input.id !== "string" || !UUID.test(input.id)) return { ok: false, message: "El identificador del prospecto no es válido." };
    lead.id = input.id.toLowerCase();
  }
  for (const key of LEAD_FIELDS) {
    if (!(key in input)) continue;
    const raw = input[key];
    if (key === "tenant_id") {
      if (raw === null || raw === "") { lead.tenant_id = null; continue; }
      if (typeof raw !== "string" || !UUID.test(raw)) return { ok: false, message: "La clínica vinculada no es válida." };
      lead.tenant_id = raw.toLowerCase();
    } else if (key === "demo_at") {
      if (raw === null || raw === "") { lead.demo_at = null; continue; }
      if (typeof raw !== "string" || Number.isNaN(Date.parse(raw))) return { ok: false, message: "La fecha de la demo no es válida." };
      lead.demo_at = new Date(raw).toISOString();
    } else {
      if (raw === null || raw === undefined) { if (key === "nombre" || key === "origen" || key === "etapa") return { ok: false, message: `Falta ${key}.` }; lead[key] = ""; continue; }
      if (typeof raw !== "string") return { ok: false, message: `El campo ${key} debe ser texto.` };
      const value = raw.trim();
      if (LEAD_LIMITS[key] && value.length > LEAD_LIMITS[key]) return { ok: false, message: `El campo ${key} admite hasta ${LEAD_LIMITS[key]} caracteres.` };
      lead[key] = key === "email" ? value.toLowerCase() : value;
    }
  }
  if ("nombre" in lead && !lead.nombre) return { ok: false, message: "El nombre del contacto es obligatorio." };
  if ("etapa" in lead && !LEAD_ETAPAS.includes(lead.etapa)) return { ok: false, message: "La etapa no es válida." };
  if ("origen" in lead && !LEAD_ORIGENES.includes(lead.origen)) return { ok: false, message: "El origen no es válido." };
  if (lead.email && !EMAIL.test(lead.email)) return { ok: false, message: "El correo no es válido." };
  if (lead.telefono && (!/^[0-9+()\-.\s]+$/.test(lead.telefono) || lead.telefono.replace(/\D/g, "").length < 7)) return { ok: false, message: "El teléfono no es válido." };
  if (!lead.id) {
    if (!lead.nombre) return { ok: false, message: "El nombre del contacto es obligatorio." };
    if (!lead.telefono && !lead.email) return { ok: false, message: "Indica al menos un teléfono o un correo." };
  }
  return { ok: true, lead };
}

// WhatsApp de soporte: null o vacío borra; 10 dígitos → prefijo 52 (México); 11 a 15 se conservan; otra cosa → undefined (inválido).
function normalizeSupportWhatsapp(value: any) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return undefined;
  if (value.trim() === "") return null;
  const digits = value.replace(/\D/g, "");
  if (digits.length === 10) return "52" + digits;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return undefined;
}

// ---------------------------------------------------------------------------------------------------------------------
// Acciones que dependen de una migración posterior al contrato base: si falta la función, 503 migration_pending.
const MIGRATION_BY_ACTION = { "platform.health": "20270109100000", "platform.errors": "20270109100000", "clinic.activity": "20270120100000", "platform.support.get": "20270125100000", "platform.support.set": "20270125100000" };
const reply = (status, body) => ({ status, body: { ...body, contract_version: CONTRACT_VERSION } });
const fail = (status, code, error) => reply(status, { error, code });

// Correo enmascarado para respuestas y bitácora: «r***@d***.com». Nunca se guarda ni se devuelve el correo completo.
function maskEmail(email: any) {
  const v = typeof email === "string" ? email.trim() : "";
  const at = v.lastIndexOf("@");
  if (at < 1 || at === v.length - 1) return "***";
  const local = v.slice(0, at), domain = v.slice(at + 1);
  const dot = domain.lastIndexOf(".");
  const tld = dot > 0 && dot < domain.length - 1 ? domain.slice(dot) : "";
  return `${local[0]}***@${domain[0]}***${tld}`;
}

// Códigos de PostgreSQL → respuesta fija. Nunca se devuelve el texto del error de la base.
function mapDbError(error: any) {
  const code = String(error?.code || "");
  if (code === "22023") return fail(400, "invalid_request", "La solicitud no es válida.");
  if (code === "P0002") return fail(404, "not_found", "No se encontró la clínica o el prospecto.");
  if (code === "23505") return fail(409, "duplicate", "Ya existe un prospecto activo con ese correo.");
  if (code === "23514" || code === "22P02" || code === "22007" || code === "23502" || code === "22001") return fail(400, "invalid_lead", "Los datos del prospecto no son válidos.");
  return fail(500, "internal_error", "No se pudo completar la solicitud.");
}

// req: { method, header(name) → string|null, readBody() → Promise<string>, secret, now, deps: { rpc(name, args) → Promise<data>, billing?: { configured, cancel(tenantId), resume(tenantId) }, auth?: { sendRecovery(email), inviteUser(email, { nombre }) → { user_id } }, env?: { has(name) → boolean } } }
async function manejar(req: any) {
  if (req.method !== "POST") return fail(405, "method_not_allowed", "Método no permitido.");
  if (typeof req.secret !== "string" || req.secret.length < MIN_SECRET_LENGTH) return fail(503, "not_configured", "La consola de la plataforma no está configurada.");
  const auth = req.header("Authorization") || "";
  const m = /^Bearer\s+(\S+)$/i.exec(auth);
  if (!m || !safeEqual(m[1], req.secret)) return fail(401, "unauthorized", "No autorizado.");
  if (req.header("X-SMYL-Platform-Version") !== String(CONTRACT_VERSION)) return fail(400, "unsupported_version", "Versión del contrato no soportada.");
  const actor = (req.header("X-SMYL-Platform-Actor") || "").trim();
  if (actor.length < 1 || actor.length > 200) return fail(400, "invalid_actor", "Falta quién realiza la acción (X-SMYL-Platform-Actor, 1 a 200 caracteres).");
  // El cuerpo se lee solo después de autenticar. readBody() cuenta BYTES y lanza { tooLarge: true } al pasar el tope.
  let raw;
  try { raw = await req.readBody(); } catch (error) { return error?.tooLarge ? fail(413, "too_large", "La solicitud es demasiado grande.") : fail(400, "invalid_request", "No se pudo leer la solicitud."); }
  if (typeof raw !== "string" || new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return fail(413, "too_large", "La solicitud es demasiado grande.");
  let body;
  try { body = JSON.parse(raw); } catch { return fail(400, "invalid_json", "El cuerpo no es JSON válido."); }
  if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.action !== "string") return fail(400, "invalid_request", "Falta la acción.");
  const rpc = req.deps.rpc;
  try {
    switch (body.action) {
      case "clinics.list": {
        const data = await rpc("smyl_platform_clinics", {});
        return reply(200, enrichClinics(data, req.now));
      }
      case "clinic.suspend":
      case "clinic.reactivate": {
        if (typeof body.tenant_id !== "string" || !UUID.test(body.tenant_id)) return fail(400, "invalid_request", "El identificador de la clínica no es válido.");
        const motivo = typeof body.motivo === "string" ? body.motivo.trim() : "";
        if (motivo.length < 3 || motivo.length > 500) return fail(400, "invalid_motivo", "El motivo debe tener entre 3 y 500 caracteres.");
        const data = await rpc("smyl_platform_set_tenant_active", { p_tenant: body.tenant_id.toLowerCase(), p_activo: body.action === "clinic.reactivate", p_motivo: motivo, p_actor: actor });
        return reply(200, { ok: true, ...(data || {}) });
      }
      case "clinic.mark_internal":
      case "clinic.unmark_internal": {
        if (typeof body.tenant_id !== "string" || !UUID.test(body.tenant_id)) return fail(400, "invalid_request", "El identificador de la clínica no es válido.");
        const motivo = typeof body.motivo === "string" ? body.motivo.trim() : "";
        if (motivo.length < 3 || motivo.length > 500) return fail(400, "invalid_motivo", "El motivo debe tener entre 3 y 500 caracteres.");
        const data = await rpc("smyl_platform_set_tenant_internal", { p_tenant: body.tenant_id.toLowerCase(), p_internal: body.action === "clinic.mark_internal", p_motivo: motivo, p_actor: actor });
        return reply(200, { ok: true, ...(data || {}) });
      }
      case "clinic.detail": {
        if (typeof body.tenant_id !== "string" || !UUID.test(body.tenant_id)) return fail(400, "invalid_request", "El identificador de la clínica no es válido.");
        const data = await rpc("smyl_platform_clinic_detail", { p_tenant: body.tenant_id.toLowerCase() });
        return reply(200, { clinic: data });
      }
      case "clinic.activity": {
        if (typeof body.tenant_id !== "string" || !UUID.test(body.tenant_id)) return fail(400, "invalid_request", "El identificador de la clínica no es válido.");
        const activity = await rpc("smyl_platform_clinic_activity", { p_tenant: body.tenant_id.toLowerCase() });
        return reply(200, { activity, monthly_price_mxn: monthlyPriceMxn(activity?.billing) });
      }
      case "clinic.set_expiry": {
        if (typeof body.tenant_id !== "string" || !UUID.test(body.tenant_id)) return fail(400, "invalid_request", "El identificador de la clínica no es válido.");
        const motivo = typeof body.motivo === "string" ? body.motivo.trim() : "";
        if (motivo.length < 3 || motivo.length > 500) return fail(400, "invalid_motivo", "El motivo debe tener entre 3 y 500 caracteres.");
        // Solo ISO 8601 con hora y zona (Z o ±hh:mm): una fecha sin zona sería ambigua.
        const raw = typeof body.vence_en === "string" ? body.vence_en.trim() : "";
        const ms = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i.test(raw) ? Date.parse(raw) : NaN;
        // V8 acepta «2027-02-31» y lo corre al mes siguiente: se exige que el día exista en el calendario.
        const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
        const realDay = !!ymd && new Date(Date.UTC(+ymd[1], +ymd[2] - 1, +ymd[3])).getUTCDate() === +ymd[3];
        const now = (req.now instanceof Date ? req.now : new Date(req.now)).getTime();
        if (!realDay || !Number.isFinite(ms) || ms <= now || ms > now + MAX_EXPIRY_DAYS * DAY) return fail(400, "invalid_expiry", "El vencimiento debe ser una fecha ISO 8601 con hora y zona, posterior a ahora y de máximo 400 días.");
        const data = await rpc("smyl_platform_set_tenant_expiry", { p_tenant: body.tenant_id.toLowerCase(), p_vence_en: new Date(ms).toISOString(), p_motivo: motivo, p_actor: actor });
        return reply(200, { ok: true, ...(data || {}) });
      }
      case "clinic.set_plan": {
        if (typeof body.tenant_id !== "string" || !UUID.test(body.tenant_id)) return fail(400, "invalid_request", "El identificador de la clínica no es válido.");
        const motivo = typeof body.motivo === "string" ? body.motivo.trim() : "";
        if (motivo.length < 3 || motivo.length > 500) return fail(400, "invalid_motivo", "El motivo debe tener entre 3 y 500 caracteres.");
        if (typeof body.plan !== "string" || !PLAN_KEYS.includes(body.plan)) return fail(400, "invalid_plan", "El plan debe ser esencial, profesional o premium.");
        const data = await rpc("smyl_platform_set_tenant_plan", { p_tenant: body.tenant_id.toLowerCase(), p_plan: body.plan, p_motivo: motivo, p_actor: actor });
        return reply(200, { ok: true, ...(data || {}) });
      }
      case "clinic.set_storage_limit": {
        if (typeof body.tenant_id !== "string" || !UUID.test(body.tenant_id)) return fail(400, "invalid_request", "El identificador de la clínica no es válido.");
        const motivo = typeof body.motivo === "string" ? body.motivo.trim() : "";
        if (motivo.length < 3 || motivo.length > 500) return fail(400, "invalid_motivo", "El motivo debe tener entre 3 y 500 caracteres.");
        const gb = body.limit_gb;
        if (gb !== null && (typeof gb !== "number" || !Number.isFinite(gb) || gb <= 0 || gb > MAX_STORAGE_GB)) return fail(400, "invalid_storage_limit", "El límite debe ser un número de GB mayor que 0 y de máximo 10240, o null para quitarlo.");
        const bytes = gb === null ? null : Math.round(gb * 1024 ** 3);
        if (bytes !== null && bytes < 1) return fail(400, "invalid_storage_limit", "El límite debe ser un número de GB mayor que 0 y de máximo 10240, o null para quitarlo.");
        const data = await rpc("smyl_platform_set_storage_limit", { p_tenant: body.tenant_id.toLowerCase(), p_limit_bytes: bytes, p_motivo: motivo, p_actor: actor });
        return reply(200, { ok: true, ...(data || {}) });
      }
      case "clinic.note_add": {
        if (typeof body.tenant_id !== "string" || !UUID.test(body.tenant_id)) return fail(400, "invalid_request", "El identificador de la clínica no es válido.");
        const nota = typeof body.nota === "string" ? body.nota.trim() : "";
        if (nota.length < 1 || nota.length > MAX_NOTE_LENGTH) return fail(400, "invalid_note", "La nota debe tener entre 1 y 2000 caracteres.");
        const data = await rpc("smyl_platform_note_add", { p_tenant: body.tenant_id.toLowerCase(), p_nota: nota, p_actor: actor });
        return reply(200, { note: data });
      }
      case "leads.list": {
        const data = await rpc("smyl_platform_leads_list", {});
        return reply(200, { leads: Array.isArray(data) ? data : [] });
      }
      case "lead.save": {
        const v = validateLead(body.lead);
        if (!v.ok) return fail(400, "invalid_lead", v.message);
        const data = await rpc("smyl_platform_lead_save", { p_lead: v.lead, p_actor: actor });
        return reply(200, { lead: data });
      }
      case "clinic.cancel_renewal":
      case "clinic.resume_renewal": {
        if (typeof body.tenant_id !== "string" || !UUID.test(body.tenant_id)) return fail(400, "invalid_request", "El identificador de la clínica no es válido.");
        const motivo = typeof body.motivo === "string" ? body.motivo.trim() : "";
        if (motivo.length < 3 || motivo.length > 500) return fail(400, "invalid_motivo", "El motivo debe tener entre 3 y 500 caracteres.");
        const billing = req.deps.billing;
        if (!billing || billing.configured !== true) return fail(503, "billing_not_configured", "El cobro con Openpay no está configurado.");
        const tenant = body.tenant_id.toLowerCase();
        const cancel = body.action === "clinic.cancel_renewal";
        await rpc("smyl_platform_clinic_owner", { p_tenant: tenant }); // P0002 → 404 antes de tocar Openpay
        let result;
        try { result = cancel ? await billing.cancel(tenant) : await billing.resume(tenant); }
        catch (error) {
          if (error?.code === "sin_suscripcion") return fail(404, "no_subscription", "La clínica no tiene suscripción activa.");
          return fail(502, "billing_error", "No se pudo completar la operación con el cobro. Intenta de nuevo.");
        }
        const flag = typeof result?.cancel_at_period_end === "boolean" ? result.cancel_at_period_end : cancel;
        const out = { ok: true, cancel_at_period_end: flag };
        for (const k of ["status", "period_end_date", "next_charge_date"]) if (result && result[k] !== undefined && result[k] !== null) out[k] = result[k];
        // El cobro ya cambió: si la bitácora falla no se devuelve error (reintentar repetiría la operación), se avisa.
        try { await rpc("smyl_platform_log_action", { p_action: cancel ? "clinic_cancel_renewal" : "clinic_resume_renewal", p_tenant: tenant, p_lead: null, p_motivo: motivo, p_actor: actor, p_after: { cancel_at_period_end: flag } }); }
        catch { out.audit_logged = false; }
        return reply(200, out);
      }
      case "clinic.send_access": {
        if (typeof body.tenant_id !== "string" || !UUID.test(body.tenant_id)) return fail(400, "invalid_request", "El identificador de la clínica no es válido.");
        const motivo = typeof body.motivo === "string" ? body.motivo.trim() : "";
        if (motivo.length < 3 || motivo.length > 500) return fail(400, "invalid_motivo", "El motivo debe tener entre 3 y 500 caracteres.");
        const tenant = body.tenant_id.toLowerCase();
        const owner = await rpc("smyl_platform_clinic_owner", { p_tenant: tenant });
        const email = typeof owner?.email === "string" ? owner.email.trim() : "";
        if (!email || email.toLowerCase().endsWith(".invalid")) return fail(409, "no_owner_email", "La clínica no tiene un correo del titular al que enviar el acceso.");
        if (!req.deps.auth) return fail(503, "not_configured", "El envío de correos no está configurado.");
        try { await req.deps.auth.sendRecovery(email); }
        catch { return fail(502, "auth_error", "No se pudo enviar el correo de acceso. Intenta de nuevo."); }
        const sent_to = maskEmail(email);
        const out = { ok: true, sent_to };
        try { await rpc("smyl_platform_log_action", { p_action: "clinic_send_access", p_tenant: tenant, p_lead: null, p_motivo: motivo, p_actor: actor, p_after: { sent_to } }); }
        catch { out.audit_logged = false; }
        return reply(200, out);
      }
      case "lead.invite": {
        if (typeof body.lead_id !== "string" || !UUID.test(body.lead_id)) return fail(400, "invalid_request", "El identificador del prospecto no es válido.");
        const motivo = typeof body.motivo === "string" ? body.motivo.trim() : "";
        if (motivo.length < 3 || motivo.length > 500) return fail(400, "invalid_motivo", "El motivo debe tener entre 3 y 500 caracteres.");
        const leadId = body.lead_id.toLowerCase();
        let lead;
        try { lead = await rpc("smyl_platform_lead_for_invite", { p_lead: leadId }); }
        catch (error) {
          // P0001: el prospecto existe pero no se puede invitar (ya tiene clínica, descartado/convertido, o sin correo válido).
          if (error?.code === "P0001") return fail(409, "lead_not_invitable", "El prospecto no se puede invitar: ya tiene clínica, está descartado o no tiene un correo válido.");
          // 23505: el correo ya tiene usuario en SMYL (titular, personal o invitación de personal sin aceptar).
          if (error?.code === "23505") return fail(409, "email_registered", "Ese correo ya tiene una cuenta en SMYL.");
          throw error;
        }
        const email = typeof lead?.email === "string" ? lead.email.trim() : "";
        if (!email) return fail(409, "lead_not_invitable", "El prospecto no se puede invitar: ya tiene clínica, está descartado o no tiene un correo válido.");
        if (!req.deps.auth) return fail(503, "not_configured", "El envío de correos no está configurado.");
        let invited;
        try { invited = await req.deps.auth.inviteUser(email, { nombre: String(lead.clinica || lead.nombre || "").trim() }); }
        catch (error) {
          if (error?.code === "already_registered") return fail(409, "email_registered", "Ese correo ya tiene una cuenta en SMYL.");
          return fail(502, "auth_error", "No se pudo enviar la invitación. Intenta de nuevo.");
        }
        let tenantId = typeof invited?.user_id === "string" && UUID.test(invited.user_id) ? invited.user_id.toLowerCase() : null;
        // Solo es clínica si el alta realmente creó camila_tenants con ese id; si no, no se reporta ni se audita como clínica.
        if (tenantId) { try { await rpc("smyl_platform_clinic_owner", { p_tenant: tenantId }); } catch { tenantId = null; } }
        const out = { ok: true, tenant_id: tenantId };
        try { await rpc("smyl_platform_log_action", { p_action: "lead_invite", p_tenant: tenantId, p_lead: leadId, p_motivo: motivo, p_actor: actor, p_after: { invited: true } }); }
        catch { out.audit_logged = false; }
        return reply(200, out);
      }
      case "platform.health": {
        const checks = Object.keys(SENTINELAS).filter((v) => SENTINELAS[v] && typeof SENTINELAS[v].sentinel === "string").sort().map((v) => ({ version: v, sql: SENTINELAS[v].sentinel }));
        const data = await rpc("smyl_platform_check_sentinels", { p_checks: checks });
        const byVersion = new Map((Array.isArray(data) ? data : []).map((r) => [r?.version, r?.status]));
        const items = checks.map((c) => {
          const st = byVersion.get(c.version);
          return { version: c.version, status: st === "applied" || st === "pending" || st === "invalid" ? st : "error", reapply: SENTINELAS[c.version].reapply === true };
        });
        const count = (k) => items.filter((i) => i.status === k).length;
        const env = req.deps.env && typeof req.deps.env.has === "function" ? req.deps.env : null;
        const secrets = PLATFORM_SECRETS.map((x) => ({ name: x.name, area: x.area, configured: env ? env.has(x.name) === true : null }));
        return reply(200, { migrations: { checked: items.length, applied: count("applied"), pending: count("pending"), errors: count("error"), invalid: count("invalid"), items }, secrets, notes: [HEALTH_NOTE] });
      }
      case "platform.errors": {
        let days = DEFAULT_ERRORS_DAYS;
        if (body.days !== undefined && body.days !== null) {
          if (typeof body.days !== "number" || !Number.isInteger(body.days) || body.days < 1 || body.days > MAX_ERRORS_DAYS) return fail(400, "invalid_days", "Los días deben ser un entero de 1 a 30.");
          days = body.days;
        }
        const data = await rpc("smyl_platform_client_errors_summary", { p_days: days });
        return reply(200, { ...(data || {}) });
      }
      case "platform.support.get": {
        const data = await rpc("smyl_platform_support_get", {});
        return reply(200, { whatsapp: typeof data?.whatsapp === "string" && data.whatsapp ? data.whatsapp : null, updated_at: data?.updated_at ?? null });
      }
      case "platform.support.set": {
        const motivo = typeof body.motivo === "string" ? body.motivo.trim() : "";
        if (motivo.length < 3 || motivo.length > 500) return fail(400, "invalid_motivo", "El motivo debe tener entre 3 y 500 caracteres.");
        const whatsapp = Object.hasOwn(body, "whatsapp") ? normalizeSupportWhatsapp(body.whatsapp) : undefined; // sin la clave no se borra nada
        if (whatsapp === undefined) return fail(400, "invalid_whatsapp", "El número debe tener 10 dígitos (México) o de 11 a 15 con la lada del país.");
        await rpc("smyl_platform_support_set", { p_whatsapp: whatsapp, p_actor: actor });
        const out = { ok: true, whatsapp };
        try { await rpc("smyl_platform_log_action", { p_action: "platform_support_set", p_tenant: null, p_lead: null, p_motivo: motivo, p_actor: actor, p_after: { whatsapp } }); }
        catch { out.audit_logged = false; }
        return reply(200, out);
      }
      default:
        return fail(400, "unknown_action", "Acción desconocida.");
    }
  } catch (error) {
    // Función inexistente (42883 en Postgres, PGRST202 en PostgREST): la migración todavía no se aplicó.
    const pendingVersion = Object.hasOwn(MIGRATION_BY_ACTION, body.action) ? MIGRATION_BY_ACTION[body.action] : undefined;
    if (pendingVersion && (error?.code === "42883" || error?.code === "PGRST202")) return fail(503, "migration_pending", `La migración ${pendingVersion} no está aplicada.`);
    return mapDbError(error);
  }
}

return { CONTRACT_VERSION, MAX_BODY_BYTES, RENEWS_SOON_DAYS, MIN_SECRET_LENGTH, LEAD_ETAPAS, LEAD_ORIGENES, LEAD_FIELDS, MAX_EXPIRY_DAYS, MAX_STORAGE_GB, MAX_NOTE_LENGTH, MAX_ERRORS_DAYS, DEFAULT_ERRORS_DAYS, HEALTH_NOTE, PLATFORM_SECRETS, safeEqual, classifyClinic, monthlyPriceMxn, enrichClinics, validateLead, normalizeSupportWhatsapp, maskEmail, mapDbError, manejar };
})();

// ── _shared/openpay-billing-core.mjs ──
const { LIMITE_DIAGNOSTICOS, DIAS_GRACIA, BillingError, createBilling } = (() => {
// SMYL · Lógica de suscripciones con Openpay (sin Deno ni red propia: todo entra por `deps`, para probarla con Node).
//
// deps = {
//   op(method, path, body) -> Promise<{ status:number, data:object }>   // llamada a la API de Openpay con la llave privada del servidor
//   store: {                                                             // base de datos (service role)
//     planId(planKey, periodo) -> openpay_plan_id | null
//     planFilas() -> [{plan_key, periodo, openpay_plan_id}]
//     customer(tenantId) -> {openpay_customer_id, card_id, card_brand, card_last4} | null
//     saveCustomer(tenantId, row)
//     subscription(tenantId) -> {openpay_subscription_id, plan_key, periodo, status, ...} | null
//     saveSubscription(tenantId, row)
//     tenantByCustomer(openpayCustomerId) -> tenantId | null
//     recordEvent(key, type, tenantId) -> boolean   // true si es nuevo (idempotencia del webhook)
//     applyToTenant(tenantId, patch)
//   },
//   now() -> Date
// }
// Los parámetros son objetos simples, sin desestructurar en la firma (el empaquetador del panel de Supabase anota tipos).

// Límites de diagnósticos vigentes en el servidor mientras no existan los entitlements nuevos (tokens, GB, timbres).
const LIMITE_DIAGNOSTICOS = { esencial: 15, profesional: 40, premium: 100 };
const DIAS_GRACIA = 3;

const ERRORES_TARJETA = {
  3001: 'El banco rechazó la tarjeta. Prueba con otra.',
  3002: 'La tarjeta está vencida.',
  3003: 'La tarjeta no tiene fondos suficientes.',
  3004: 'La tarjeta fue reportada como perdida o robada.',
  3005: 'El banco la marcó como sospechosa. Usa otra tarjeta.',
  3006: 'La operación no está permitida para esta tarjeta.',
  3009: 'La tarjeta fue reportada como perdida.',
  3010: 'El banco restringió la tarjeta.',
  3011: 'El banco pidió retener la tarjeta.',
  2004: 'El número de tarjeta no es válido.',
  2005: 'La fecha de vencimiento no es válida.',
  2006: 'Falta el código de seguridad de la tarjeta.',
};

class BillingError extends Error {
  constructor(message, code, http) { super(message); this.code = code || 'billing_error'; this.http = http || 400; }
}

function errorDeOpenpay(response: any, fallback: any) {
  const data = response && response.data ? response.data : {};
  const mapped = ERRORES_TARJETA[Number(data.error_code)];
  return new BillingError(mapped || fallback, 'openpay_' + (data.error_code || response.status), mapped ? 402 : 502);
}

function fechaDia(value: any) {
  if (!value) return null;
  const text = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

function createBilling(deps: any) {
  const op = deps.op, store = deps.store, now = deps.now || function () { return new Date(); };

  async function ensureCustomer(input: any) {
    const current = await store.customer(input.tenantId);
    if (current && current.openpay_customer_id) return current;
    const created = await op('POST', '/customers', {
      name: String(input.name || 'Clínica').slice(0, 100), last_name: 'SMYL',
      email: input.email, external_id: input.tenantId, requires_account: false,
    });
    if (created.status >= 300 || !created.data.id) throw errorDeOpenpay(created, 'No se pudo crear tu cuenta de pago.');
    const row = { openpay_customer_id: created.data.id, card_id: null, card_brand: null, card_last4: null };
    await store.saveCustomer(input.tenantId, row);
    return row;
  }

  async function addCard(customerId: any, tokenId: any, deviceSessionId: any) {
    const card = await op('POST', '/customers/' + customerId + '/cards', { token_id: tokenId, device_session_id: deviceSessionId });
    if (card.status >= 300 || !card.data.id) throw errorDeOpenpay(card, 'No se pudo guardar la tarjeta.');
    const number = String(card.data.card_number || '');
    return { card_id: card.data.id, card_brand: card.data.brand || null, card_last4: number.slice(-4) || null };
  }

  // Estado de la suscripción en Openpay → fila de SMYL.
  function filaDeSuscripcion(remote: any, keep: any) {
    const plan = keep && keep.plan_key ? { plan_key: keep.plan_key, periodo: keep.periodo } : null;
    return {
      openpay_subscription_id: remote.id,
      plan_key: plan ? plan.plan_key : null, periodo: plan ? plan.periodo : null,
      status: estadoSuscripcion(remote.status),
      cancel_at_period_end: Boolean(remote.cancel_at_period_end),
      next_charge_date: fechaDia(remote.charge_date),
      period_end_date: fechaDia(remote.period_end_date),
    };
  }

  async function applyAccess(tenantId: any, row: any, resetUsage: any) {
    const patch = {};
    if (row.plan_key && PLAN_KEYS.indexOf(row.plan_key) >= 0 && row.status !== 'cancelled') {
      patch.plan = row.plan_key;
      patch.limite_diagnosticos = LIMITE_DIAGNOSTICOS[row.plan_key];
    }
    const hasta = row.next_charge_date ? vencimientoConGracia(row.next_charge_date + 'T23:59:59Z', DIAS_GRACIA) : null;
    // El cobro NUNCA escribe `activo`: ese interruptor es solo de la suspensión administrativa (la decide el dueño de la
    // plataforma). Una clínica sin pago queda «vencida» por `vence_en` y conserva el acceso a sus datos para consultar,
    // exportar y renovar; un pago tampoco puede deshacer una suspensión administrativa.
    if (row.status === 'active') {
      if (hasta) patch.vence_en = hasta;
      if (resetUsage) patch.diagnosticos_usados = 0;
    } else if (row.status === 'past_due') {
      // Cobro fallido: el acceso de pago dura hasta el próximo cobro + gracia; pasada la gracia la clínica queda vencida.
      if (hasta) patch.vence_en = hasta;
    } else if (row.status === 'cancelled') {
      // Cancelada: conserva el acceso de pago hasta el final del periodo ya pagado.
      if (row.period_end_date) patch.vence_en = new Date(row.period_end_date + 'T23:59:59Z').toISOString();
    }
    if (Object.keys(patch).length) await store.applyToTenant(tenantId, patch);
    return patch;
  }

  const api = {
    // Contrata o cambia de plan. El plan_id sale del servidor; el navegador solo manda plan_key + periodo + token de tarjeta.
    async subscribe(input) {
      const plan = resolverPlan(input.planKey, input.periodo);
      if (!plan) throw new BillingError('Plan no válido.', 'plan_invalido', 400);
      const planId = await store.planId(plan.plan_key, plan.periodo);
      if (!planId) throw new BillingError('Este plan todavía no está disponible para contratar.', 'plan_no_configurado', 503);
      if (!input.tokenId || !input.deviceSessionId) throw new BillingError('Faltan los datos de la tarjeta.', 'tarjeta_incompleta', 400);

      const previous = await store.subscription(input.tenantId);
      if (previous && previous.status === 'active' && previous.plan_key === plan.plan_key && previous.periodo === plan.periodo && !previous.cancel_at_period_end) {
        throw new BillingError('Ya tienes este plan activo.', 'ya_contratado', 409);
      }
      const customer = await ensureCustomer(input);
      const card = await addCard(customer.openpay_customer_id, input.tokenId, input.deviceSessionId);
      await store.saveCustomer(input.tenantId, { openpay_customer_id: customer.openpay_customer_id, card_id: card.card_id, card_brand: card.card_brand, card_last4: card.card_last4 });

      // La suscripción nueva cobra de inmediato; si el banco la rechaza, no cambia nada.
      const created = await op('POST', '/customers/' + customer.openpay_customer_id + '/subscriptions', { plan_id: planId, card_id: card.card_id });
      if (created.status >= 300 || !created.data.id) throw errorDeOpenpay(created, 'No se pudo cobrar el plan. Intenta de nuevo.');

      // Al cambiar de plan se cancela la suscripción anterior (sin prorrata: el plan nuevo cobra completo desde hoy).
      if (previous && previous.openpay_subscription_id && previous.status !== 'cancelled') {
        await op('DELETE', '/customers/' + customer.openpay_customer_id + '/subscriptions/' + previous.openpay_subscription_id);
      }
      const row = filaDeSuscripcion(created.data, { plan_key: plan.plan_key, periodo: plan.periodo });
      await store.saveSubscription(input.tenantId, row);
      await applyAccess(input.tenantId, row, true);
      return { ok: true, plan_key: plan.plan_key, periodo: plan.periodo, status: row.status, next_charge_date: row.next_charge_date, card_last4: card.card_last4 };
    },

    // Reconsulta Openpay (fuente de verdad) y deja a la clínica con el estado correcto.
    async sync(tenantId) {
      const current = await store.subscription(tenantId);
      const customer = await store.customer(tenantId);
      if (!current || !customer) return { ok: true, status: 'none' };
      const remote = await op('GET', '/customers/' + customer.openpay_customer_id + '/subscriptions/' + current.openpay_subscription_id);
      if (remote.status >= 300 || !remote.data.id) throw new BillingError('No se pudo consultar tu suscripción.', 'consulta_fallida', 502);
      const row = filaDeSuscripcion(remote.data, current);
      await store.saveSubscription(tenantId, row);
      await applyAccess(tenantId, row, false);
      return { ok: true, status: row.status, cancel_at_period_end: row.cancel_at_period_end, next_charge_date: row.next_charge_date };
    },

    // Cancelar = dejar de renovar; el acceso sigue hasta el final del periodo ya pagado.
    async cancel(tenantId) {
      const current = await store.subscription(tenantId), customer = await store.customer(tenantId);
      if (!current || !customer || current.status === 'cancelled') throw new BillingError('No tienes una suscripción activa.', 'sin_suscripcion', 404);
      const done = await op('PUT', '/customers/' + customer.openpay_customer_id + '/subscriptions/' + current.openpay_subscription_id, { cancel_at_period_end: true });
      if (done.status >= 300) throw errorDeOpenpay(done, 'No se pudo cancelar. Intenta de nuevo.');
      return api.sync(tenantId);
    },

    async resume(tenantId) {
      const current = await store.subscription(tenantId), customer = await store.customer(tenantId);
      if (!current || !customer || current.status === 'cancelled') throw new BillingError('Esta suscripción ya terminó: elige un plan para contratar de nuevo.', 'terminada', 409);
      const done = await op('PUT', '/customers/' + customer.openpay_customer_id + '/subscriptions/' + current.openpay_subscription_id, { cancel_at_period_end: false });
      if (done.status >= 300) throw errorDeOpenpay(done, 'No se pudo reactivar. Intenta de nuevo.');
      return api.sync(tenantId);
    },

    async changeCard(input) {
      const current = await store.subscription(input.tenantId), customer = await store.customer(input.tenantId);
      if (!current || !customer) throw new BillingError('Aún no tienes una suscripción.', 'sin_suscripcion', 404);
      if (!input.tokenId || !input.deviceSessionId) throw new BillingError('Faltan los datos de la tarjeta.', 'tarjeta_incompleta', 400);
      const card = await addCard(customer.openpay_customer_id, input.tokenId, input.deviceSessionId);
      const done = await op('PUT', '/customers/' + customer.openpay_customer_id + '/subscriptions/' + current.openpay_subscription_id, { card_id: card.card_id });
      if (done.status >= 300) throw errorDeOpenpay(done, 'No se pudo cambiar la tarjeta.');
      await store.saveCustomer(input.tenantId, { openpay_customer_id: customer.openpay_customer_id, card_id: card.card_id, card_brand: card.card_brand, card_last4: card.card_last4 });
      return { ok: true, card_last4: card.card_last4, card_brand: card.card_brand };
    },

    // Aviso de Openpay: nunca se confía en el contenido; solo identifica a la clínica y se reconsulta la API.
    async handleWebhook(event) {
      const type = String(event && event.type || '').slice(0, 80);
      if (type === 'verification') return { ok: true, verification: true };
      const tx = event && event.transaction ? event.transaction : {};
      const customerId = String(tx.customer_id || '');
      const eventKey = type + ':' + String(tx.id || (event && event.event_date) || '');
      if (!customerId) return { ok: true, ignored: 'sin_cliente' };
      const tenantId = await store.tenantByCustomer(customerId);
      if (!tenantId) return { ok: true, ignored: 'cliente_desconocido' }; // p. ej. cobros de pacientes de LANA en el mismo comercio
      const isNew = await store.recordEvent(eventKey, type, tenantId);
      if (!isNew) return { ok: true, duplicate: true };
      return api.sync(tenantId);
    },

    async summary(tenantId) {
      const sub = await store.subscription(tenantId), customer = await store.customer(tenantId);
      if (!sub) return { has_subscription: false };
      return {
        has_subscription: true, plan_key: sub.plan_key, periodo: sub.periodo, status: sub.status,
        cancel_at_period_end: Boolean(sub.cancel_at_period_end), next_charge_date: sub.next_charge_date,
        card_brand: customer ? customer.card_brand : null, card_last4: customer ? customer.card_last4 : null,
      };
    },
  };
  return api;
}

return { LIMITE_DIAGNOSTICOS, DIAS_GRACIA, BillingError, createBilling };
})();

// ── _shared/openpay-runtime.ts ──
const { OPENPAY_ENV, OPENPAY_PUBLIC_KEY, OPENPAY_MERCHANT_ID, openpayConfigured, billing, billingAdmin, billingStore } = (() => {
// SMYL · Piezas de Deno para las suscripciones con Openpay: llamada a la API y acceso a la base (rol de servicio).
// La lógica de cobro vive en openpay-billing-core.mjs (pura, con pruebas); aquí solo se conecta a Openpay y a Supabase.
//
// Secrets de la función (Project Settings → Edge Functions → Secrets):
//   OPENPAY_MERCHANT_ID, OPENPAY_PRIVATE_KEY (sk_…, SOLO servidor), OPENPAY_PUBLIC_KEY (pk_…, se entrega al navegador),
//   OPENPAY_ENV = sandbox | production, y para el aviso de pagos OPENPAY_WEBHOOK_USER / OPENPAY_WEBHOOK_PASSWORD.

const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);

const OPENPAY_ENV = Deno.env.get("OPENPAY_ENV") === "production" ? "production" : "sandbox";
const MERCHANT = Deno.env.get("OPENPAY_MERCHANT_ID") || "";
const PRIVATE_KEY = Deno.env.get("OPENPAY_PRIVATE_KEY") || "";
const OPENPAY_PUBLIC_KEY = Deno.env.get("OPENPAY_PUBLIC_KEY") || "";
const OPENPAY_MERCHANT_ID = MERCHANT;

function openpayConfigured(): boolean {
  return Boolean(MERCHANT && PRIVATE_KEY && OPENPAY_PUBLIC_KEY);
}

// deno-lint-ignore no-explicit-any
type Json = Record<string, any>;

async function op(method: string, path: string, body?: unknown): Promise<{ status: number; data: Json }> {
  const response = await fetch(`${openpayBase(OPENPAY_ENV)}/${MERCHANT}${path}`, {
    method,
    headers: { Authorization: "Basic " + btoa(PRIVATE_KEY + ":"), "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(25000),
  });
  const raw = await response.text();
  let data: Json = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = {}; }
  return { status: response.status, data };
}

const store = {
  async planId(planKey: string, periodo: string): Promise<string | null> {
    const { data } = await admin.from("smyl_billing_plans").select("openpay_plan_id")
      .eq("plan_key", planKey).eq("periodo", periodo).eq("environment", OPENPAY_ENV).maybeSingle();
    return data?.openpay_plan_id || null;
  },
  async planFilas(): Promise<Json[]> {
    const { data } = await admin.from("smyl_billing_plans").select("plan_key,periodo,openpay_plan_id").eq("environment", OPENPAY_ENV);
    return data || [];
  },
  async customer(tenantId: string): Promise<Json | null> {
    const { data } = await admin.from("smyl_billing_customers").select("openpay_customer_id,card_id,card_brand,card_last4")
      .eq("tenant_id", tenantId).eq("environment", OPENPAY_ENV).maybeSingle();
    return data || null;
  },
  async saveCustomer(tenantId: string, row: Json): Promise<void> {
    const { error } = await admin.from("smyl_billing_customers").upsert(
      { tenant_id: tenantId, environment: OPENPAY_ENV, ...row, updated_at: new Date().toISOString() }, { onConflict: "tenant_id,environment" });
    if (error) throw new Error("No se pudo guardar tu cuenta de pago.");
  },
  async subscription(tenantId: string): Promise<Json | null> {
    const { data } = await admin.from("smyl_billing_subscriptions")
      .select("openpay_subscription_id,plan_key,periodo,status,cancel_at_period_end,next_charge_date,period_end_date")
      .eq("tenant_id", tenantId).eq("environment", OPENPAY_ENV).maybeSingle();
    return data || null;
  },
  async saveSubscription(tenantId: string, row: Json): Promise<void> {
    const { error } = await admin.from("smyl_billing_subscriptions").upsert(
      { tenant_id: tenantId, environment: OPENPAY_ENV, ...row, updated_at: new Date().toISOString() }, { onConflict: "tenant_id,environment" });
    if (error) throw new Error("No se pudo guardar tu suscripción.");
  },
  async tenantByCustomer(openpayCustomerId: string): Promise<string | null> {
    const { data } = await admin.from("smyl_billing_customers").select("tenant_id")
      .eq("environment", OPENPAY_ENV).eq("openpay_customer_id", openpayCustomerId).maybeSingle();
    return data?.tenant_id || null;
  },
  async recordEvent(key: string, type: string, tenantId: string | null): Promise<boolean> {
    const { error } = await admin.from("smyl_billing_events").insert({ event_key: key, environment: OPENPAY_ENV, event_type: type, tenant_id: tenantId });
    if (!error) return true;
    if ((error as Json).code === "23505") return false; // ya procesado
    throw new Error("No se pudo registrar el aviso de pago.");
  },
  async applyToTenant(tenantId: string, patch: Json): Promise<void> {
    const { error } = await admin.from("camila_tenants").update(patch).eq("id", tenantId);
    if (error) throw new Error("No se pudo actualizar tu plan.");
  },
};

const billing = createBilling({ op, store, now: () => new Date() });

return { OPENPAY_ENV, OPENPAY_PUBLIC_KEY, OPENPAY_MERCHANT_ID, openpayConfigured, billing, billingAdmin: admin, billingStore: store };
})();

// ── smyl-platform/index.ts ──
// Consola de la plataforma: API privada SERVIDOR A SERVIDOR para que el dueño de SMYL (consola de LANA) vea todas las clínicas
// como clientes y actúe sobre ellas (suspender / reactivar, prospectos). Contrato: docs/SMYL_PLATFORM_CONSOLE_CONTRACT.md.
// Autenticación: `Authorization: Bearer <SMYL_PLATFORM_ADMIN_SECRET>` (verify_jwt=false en config.toml). No es para navegadores:
// no hay CORS (ni respuesta a OPTIONS). Nunca devuelve datos de pacientes, chats, secretos ni configuración.
// La lógica vive en _shared/smyl-platform-core.mjs (pura y probada); aquí solo se conecta con la base de datos.

const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const SECRET = (Deno.env.get("SMYL_PLATFORM_ADMIN_SECRET") || "").trim();
const APP_URL = Deno.env.get("APP_URL") || "https://app.smyldesign.ai";
const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);

const deps = {
  // Solo dice si un secreto está configurado; nunca expone su valor.
  env: { has: (name: string) => Boolean((Deno.env.get(name) || "").trim()) },
  rpc: async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await admin.rpc(name, args);
    if (error) {
      console.error("[smyl-platform]", name, error.code);
      throw Object.assign(new Error("db_error"), { code: error.code });
    }
    return data;
  },
  // Cobro: la autorización la da el secreto de la consola; billing.cancel/resume no revisan dueño.
  billing: {
    configured: openpayConfigured(),
    cancel: (tenantId: string) => billing.cancel(tenantId),
    resume: (tenantId: string) => billing.resume(tenantId),
  },
  // Correo de Supabase Auth. Nunca se registran correos ni enlaces: solo códigos.
  auth: {
    sendRecovery: async (email: string) => {
      const { error } = await admin.auth.resetPasswordForEmail(email, { redirectTo: `${APP_URL}/app.html?recovery=1` });
      if (error) {
        console.error("[smyl-platform] sendRecovery", (error as { code?: string }).code || (error as { status?: number }).status);
        throw new Error("auth_error");
      }
    },
    inviteUser: async (email: string, meta: { nombre: string }) => {
      const { data, error } = await admin.auth.admin.inviteUserByEmail(email, { data: { nombre: meta.nombre }, redirectTo: `${APP_URL}/app.html?invite=1` });
      if (error) {
        const e = error as { code?: string; status?: number; message?: string };
        console.error("[smyl-platform] inviteUser", e.code || e.status);
        if (e.code === "email_exists" || /already been registered/i.test(e.message || "")) throw Object.assign(new Error("already_registered"), { code: "already_registered" });
        throw new Error("auth_error");
      }
      return { user_id: data?.user?.id || null };
    },
  },
};

// Lee el cuerpo contando BYTES y se rinde al pasar el tope; solo se invoca después de autenticar.
async function readBody(req: Request): Promise<string> {
  const tooLarge = () => Object.assign(new Error("too_large"), { tooLarge: true });
  const declared = Number(req.headers.get("Content-Length") || 0);
  if (declared > MAX_BODY_BYTES) throw tooLarge();
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) { await reader.cancel().catch(() => {}); throw tooLarge(); }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}

Deno.serve(async (req: Request): Promise<Response> => {
  const send = (status: number, body: Record<string, unknown>) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  try {
    const result = await manejar({ method: req.method, header: (n: string) => req.headers.get(n), readBody: () => readBody(req), secret: SECRET, now: new Date(), deps });
    return send(result.status, result.body);
  } catch (error) {
    console.error("[smyl-platform]", (error as Error)?.message);
    return send(500, { error: "No se pudo completar la solicitud.", code: "internal_error" });
  }
});
