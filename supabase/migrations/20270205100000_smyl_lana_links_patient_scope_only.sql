-- SMYL · Vínculo chat ↔ paciente: la lectura vuelve a exigir el alcance sobre el paciente.
--
-- Por qué: 20261027130000_smyl_patient_timeline_v2 dejó una sola regla de lectura con alcance
-- (`*_scoped_read`: messages.read Y smyl_can_access_patient(…,'messages')). Después,
-- 20261030110000_smyl_membership_reads_to_permissions volvió a crear `camila_lana_handoffs_read` y
-- `camila_lana_clinical_links_read`, que solo piden messages.read. Las reglas permisivas se suman (OR):
-- cualquiera con permiso de mensajes que viera el chat leía a qué paciente está ligado, aunque su
-- alcance no incluyera a ese paciente. (La regla restrictiva `smyl_chat_assignment_guard` sigue igual.)
--
-- Qué hace: quita esas dos reglas amplias y deja (re)creadas, con la misma definición, las reglas con
-- alcance, para que ninguna tabla se quede sin lectura. No toca datos, funciones ni escrituras.
-- Las Edge Functions leen con service_role y no se ven afectadas.
-- Idempotente: se puede volver a correr.
begin;

do $$
begin
  if to_regclass('public.camila_lana_handoffs') is not null then
    drop policy if exists camila_lana_handoffs_scoped_read on public.camila_lana_handoffs;
    create policy camila_lana_handoffs_scoped_read on public.camila_lana_handoffs
      for select to authenticated using (
        public.smyl_has_permission(tenant_id,'messages.read')
        and public.smyl_can_access_patient(tenant_id,patient_id,'messages')
      );
    drop policy if exists camila_lana_handoffs_read on public.camila_lana_handoffs;
  end if;

  if to_regclass('public.camila_lana_clinical_links') is not null then
    drop policy if exists camila_lana_clinical_links_scoped_read on public.camila_lana_clinical_links;
    create policy camila_lana_clinical_links_scoped_read on public.camila_lana_clinical_links
      for select to authenticated using (
        public.smyl_has_permission(tenant_id,'messages.read')
        and public.smyl_can_access_patient(tenant_id,patient_id,'messages')
      );
    drop policy if exists camila_lana_clinical_links_read on public.camila_lana_clinical_links;
  end if;
end;
$$;

commit;
