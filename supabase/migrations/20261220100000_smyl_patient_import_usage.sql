-- SMYL · Importar expedientes físicos: la lectura de las hojas escaneadas con IA (función patient-import-extract) queda medida en el registro de consumo
-- (y sujeta a topes diario y mensual por clínica). Solo amplía la lista de funciones permitidas; no cambia datos ni permisos. Idempotente.
begin;
alter table public.smyl_ai_usage_log drop constraint if exists smyl_ai_usage_log_feature_check;
alter table public.smyl_ai_usage_log add constraint smyl_ai_usage_log_feature_check
  check (feature in ('radiograph_analysis', 'radiograph_toothmap', 'clinical_photo_analysis',
                     'mila_history_interview', 'mila_exam_dictation', 'cloud_classify', 'fiscal_extract',
                     'compliance_assistant', 'patient_import'));
commit;
