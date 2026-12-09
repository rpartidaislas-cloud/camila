-- SMYL · Sugerencia de material con IA (función material-suggest): cada sugerencia queda medida en el registro de consumo y sujeta a topes diario y mensual por clínica.
-- Solo amplía la lista de funciones permitidas (conserva todos los valores anteriores); no cambia datos ni permisos. No se guarda el inventario ni el texto enviado. Idempotente.
begin;
alter table public.smyl_ai_usage_log drop constraint if exists smyl_ai_usage_log_feature_check;
alter table public.smyl_ai_usage_log add constraint smyl_ai_usage_log_feature_check
  check (feature in ('radiograph_analysis', 'radiograph_toothmap', 'clinical_photo_analysis',
                     'mila_history_interview', 'mila_exam_dictation', 'cloud_classify', 'fiscal_extract',
                     'compliance_assistant', 'patient_import', 'mila_tts', 'material_suggest'));
commit;
